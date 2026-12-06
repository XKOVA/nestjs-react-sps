import { describe, expect, expectTypeOf, it } from 'vitest';
import type { Pool } from 'pg';
import type { ArgumentsHost } from '@nestjs/common';
import { XKOVAApiError } from '@xkova/sdk';
import {
  XKOVAMemberSessionEndedError,
  type StoredXKOVAMemberSession,
  type XKOVAMemberResources,
} from '@xkova/sdk/member-bff';
import { chainWalletReady } from '@starter/contracts';
import { RecordCipher } from '../../apps/api/src/persistence/cipher.js';
import { createHelperStores } from '../../apps/api/src/persistence/helper-store.js';
import {
  SandboxErrors,
  WALLET_MONITORING_MESSAGE,
  isUpstreamSessionFailure,
  isWalletMonitoringNotReady,
} from '../../apps/api/src/sandbox/errors.js';
import {
  atRefreshCeiling,
  withValidatedExpiry,
} from '../../apps/api/src/sandbox/member-auth.js';
import { displayDetail } from '../../apps/api/src/sandbox/product.js';
import { ownedChainReadiness } from '../../apps/api/src/sandbox/readiness.js';

const holder = 'ah_member';
const chain = (ref: string) => ({
  ref,
  kind: 'evm' as const,
  name: `Chain ${ref}`,
  is_testnet: true,
  native_symbol: 'AVAX',
});
function wallet(id: string, ref: string, monitoring: string, owner = holder) {
  return {
    id,
    account_holder_id: owner,
    address: '0x' + '1'.repeat(40),
    chain: chain(ref),
    chain_id: ref,
    state: 'active',
    monitoring_status: monitoring,
  } as never;
}
function entry(walletId: string, ref: string, ready: boolean) {
  return {
    wallet_id: walletId,
    chain: chain(ref),
    ready,
    monitoring_status: ready ? 'ready' : 'catching_up',
  } as never;
}

describe('C1 per-chain wallet readiness', () => {
  it('gates the Fuji (43113) action on its own entry even when the aggregate reads provisioning', () => {
    const readiness = {
      status: 'provisioning',
      wallets: [
        wallet('wlt_fuji', '43113', 'ready'),
        wallet('wlt_base', '84532', 'catching_up'),
      ],
      chains: [
        entry('wlt_fuji', '43113', true),
        entry('wlt_base', '84532', false),
      ],
    };
    const chains = ownedChainReadiness(readiness, holder);
    expect(chains).toEqual([
      {
        walletId: 'wlt_fuji',
        chainRef: '43113',
        ready: true,
        monitoringStatus: 'ready',
      },
      {
        walletId: 'wlt_base',
        chainRef: '84532',
        ready: false,
        monitoringStatus: 'catching_up',
      },
    ]);
    expect(chainWalletReady(chains, '43113')).toBe(true);
    expect(chainWalletReady(chains, '84532')).toBe(false);
    // A chain with no entry is never ready, whatever the other chains say.
    expect(chainWalletReady(chains, '1')).toBe(false);
  });
  it('keeps the Fuji action closed while its own entry lags, even if another chain is ready', () => {
    const chains = ownedChainReadiness(
      {
        wallets: [
          wallet('wlt_fuji', '43113', 'catching_up'),
          wallet('wlt_base', '84532', 'ready'),
        ],
        chains: [
          entry('wlt_fuji', '43113', false),
          entry('wlt_base', '84532', true),
        ],
      },
      holder,
    );
    expect(chainWalletReady(chains, '43113')).toBe(false);
  });
  it('drops entries for wallets outside the member list and rejects a foreign wallet', () => {
    expect(
      ownedChainReadiness(
        {
          wallets: [wallet('wlt_fuji', '43113', 'ready')],
          chains: [entry('wlt_unknown', '43113', true)],
        },
        holder,
      ),
    ).toEqual([]);
    expect(() =>
      ownedChainReadiness(
        {
          wallets: [wallet('wlt_other', '43113', 'ready', 'ah_other')],
          chains: [entry('wlt_other', '43113', true)],
        },
        holder,
      ),
    ).toThrow('Wallet ownership rejected');
  });
});

function runFilter(error: unknown) {
  const result: {
    status?: number;
    body?: Record<string, unknown>;
    headers: Record<string, string>;
  } = { headers: {} };
  const response = {
    getHeader: () => 'req-1',
    setHeader: (name: string, value: string) => {
      result.headers[name] = value;
    },
    status(code: number) {
      result.status = code;
      return this;
    },
    json(body: Record<string, unknown>) {
      result.body = body;
      return this;
    },
  };
  const request = {
    method: 'POST',
    baseUrl: '',
    path: '/api/live/reviews',
    route: { path: '/api/live/reviews' },
    headers: {},
  };
  const host = {
    switchToHttp: () => ({
      getResponse: () => response,
      getRequest: () => request,
    }),
  } as unknown as ArgumentsHost;
  const lines: string[] = [];
  const done = new SandboxErrors((line) => lines.push(line)).catch(error, host);
  return Object.assign(result, { done, lines });
}

describe('C1 wallet_monitoring_not_ready refusal', () => {
  const refusal = (retryAfter?: string) =>
    new XKOVAApiError({
      code: 'wallet_monitoring_not_ready',
      message: 'private upstream detail',
      status: 503,
      correlationId: 'corr-503',
      details: {
        subject: 'fixture-wallet',
        monitoring_status: 'catching_up',
        retry_after_seconds: 5,
      },
      ...(retryAfter !== undefined ? { retryAfter } : {}),
    });
  it('maps to 503 WALLET_MONITORING_NOT_READY with a validated Retry-After and no upstream text', async () => {
    const result = runFilter(refusal('5'));
    await result.done;
    expect(isWalletMonitoringNotReady(refusal())).toBe(true);
    expect(result.status).toBe(503);
    expect(result.headers['Retry-After']).toBe('5');
    expect(result.body).toMatchObject({
      code: 'WALLET_MONITORING_NOT_READY',
      message: WALLET_MONITORING_MESSAGE,
    });
    expect(JSON.stringify(result.body)).not.toMatch(/private upstream/);
    // The SDK uses the published detail when the header is invalid.
    const malformed = runFilter(refusal('soon'));
    await malformed.done;
    expect(malformed.headers['Retry-After']).toBe('5');
  });
  it('is not a session end and is not the generic service_unavailable case', () => {
    expect(isUpstreamSessionFailure(refusal())).toBe(false);
  });
});

describe('C2 member session end and refresh ceiling', () => {
  it('classifies the SDK terminal error and terminal codes, but not principal or server failures', () => {
    expect(
      isUpstreamSessionFailure(
        new XKOVAMemberSessionEndedError('XKOVA member refresh ended'),
      ),
    ).toBe(true);
    for (const code of [
      'member_auth_session_revoked',
      'member_auth_refresh_replay_detected',
      'member_auth_token_expired',
    ])
      expect(
        isUpstreamSessionFailure(
          new XKOVAApiError({
            code,
            message: 'x',
            status: 401,
            correlationId: 'c',
          }),
        ),
      ).toBe(true);
    for (const [code, status] of [
      ['invalid_api_key', 401],
      ['internal_error', 500],
      ['service_unavailable', 503],
    ] as const)
      expect(
        isUpstreamSessionFailure(
          new XKOVAApiError({ code, message: 'x', status, correlationId: 'c' }),
        ),
      ).toBe(false);
  });
  it('honors a persisted refresh ceiling until the session expires', () => {
    const now = 1_000_000;
    expect(
      atRefreshCeiling(
        { expiresAt: now + 30_000, refreshCeilingExpiresAt: now + 30_000 },
        now,
      ),
    ).toBe(true);
    // Sub-second clock noise against the ceiling is not an extension.
    expect(
      atRefreshCeiling(
        { expiresAt: now + 30_500, refreshCeilingExpiresAt: now + 30_000 },
        now,
      ),
    ).toBe(true);
    // A later expiry (a real extension) reopens refresh; so does no ceiling or an expired session.
    expect(
      atRefreshCeiling(
        { expiresAt: now + 90_000, refreshCeilingExpiresAt: now + 30_000 },
        now,
      ),
    ).toBe(false);
    expect(atRefreshCeiling({ expiresAt: now + 30_000 }, now)).toBe(false);
    expect(
      atRefreshCeiling({ expiresAt: now, refreshCeilingExpiresAt: now }, now),
    ).toBe(false);
  });
  it('keeps the ceiling on the validated expiry when validation does not extend the session', () => {
    const record = {
      expiresAt: 50_000,
      refreshCeilingExpiresAt: 50_000,
      sessionId: 's',
    };
    expect(withValidatedExpiry(record, 49_400)).toEqual({
      expiresAt: 49_400,
      refreshCeilingExpiresAt: 49_400,
      sessionId: 's',
    });
    // An extension leaves the old ceiling behind, so refresh is allowed again.
    expect(withValidatedExpiry(record, 120_000)).toEqual({
      expiresAt: 120_000,
      refreshCeilingExpiresAt: 50_000,
      sessionId: 's',
    });
    // No ceiling: only the expiry changes.
    expect(withValidatedExpiry({ expiresAt: 1 }, 2)).toEqual({ expiresAt: 2 });
  });
  it('persists refreshCeilingExpiresAt through the encrypted PostgreSQL session store', async () => {
    const rows = new Map<string, { envelope: unknown; expires: Date | null }>();
    const pool = {
      async query(sql: string, params: unknown[]) {
        const key = `${params[0]}|${params[1]}`;
        if (sql.startsWith('INSERT')) {
          rows.set(key, {
            envelope: params[2],
            expires: params[3] as Date | null,
          });
          return { rowCount: 1, rows: [] };
        }
        if (sql.startsWith('UPDATE')) {
          if (!rows.has(key)) return { rowCount: 0, rows: [] };
          rows.set(key, {
            envelope: params[2],
            expires: params[3] as Date | null,
          });
          return { rowCount: 1, rows: [] };
        }
        if (sql.startsWith('SELECT')) {
          const row = rows.get(key);
          return row
            ? { rowCount: 1, rows: [{ envelope: row.envelope }] }
            : { rowCount: 0, rows: [] };
        }
        throw new Error(`unexpected SQL ${sql}`);
      },
    } as unknown as Pool;
    const cipher = new RecordCipher('k', new Map([['k', Buffer.alloc(32, 7)]]));
    const { sessionStore } = createHelperStores<{ provider: 'auth0' }>(
      pool,
      cipher,
    );
    const expiresAt = Date.now() + 60_000;
    const session: StoredXKOVAMemberSession<{ provider: 'auth0' }> = {
      sessionId: 'mses_1',
      refreshToken: 'synthetic-refresh',
      accountHolderId: holder,
      providerSubject: 'synthetic-subject',
      expiresAt,
      applicationExpiresAt: expiresAt + 3_600_000,
      applicationData: { provider: 'auth0' },
    };
    await sessionStore.put('ref-1', session);
    await sessionStore.replace('ref-1', {
      ...session,
      refreshCeilingExpiresAt: expiresAt,
    });
    const read = await sessionStore.get('ref-1');
    expect(read?.refreshCeilingExpiresAt).toBe(expiresAt);
    expect(read?.expiresAt).toBe(expiresAt);
    // The envelope is encrypted: the field is not stored in clear text.
    expect(JSON.stringify(rows.get('sessions|ref-1')?.envelope)).not.toMatch(
      /refreshCeilingExpiresAt|synthetic-refresh/,
    );
  });
});

describe('C6 payment failure detail', () => {
  it('shows the platform text bounded and without control characters, or null', () => {
    expect(displayDetail(null)).toBeNull();
    expect(displayDetail(undefined)).toBeNull();
    expect(displayDetail('   ')).toBeNull();
    expect(
      displayDetail('Simulation reverted:\ninsufficient balance\u0007'),
    ).toBe('Simulation reverted: insufficient balance');
    const long = displayDetail('x'.repeat(900))!;
    expect(long.length).toBe(500);
  });
});

type QuoteInput = Parameters<XKOVAMemberResources['payments']['quote']>[0];
type SimulateInput = Parameters<
  XKOVAMemberResources['payments']['simulate']
>[0];

describe('C6 payment input typing', () => {
  it('still sends gross_amount, which alpha.19 types as optional beside opt-in net_amount', () => {
    const preview = {
      account_holder_id: holder,
      from_wallet_id: 'wlt_fuji',
      to_address: '0x' + '2'.repeat(40),
      token_deployment_id: '00000000-0000-4000-8000-000000000000',
      gross_amount: '1000000',
      chain_ref: '43113',
      channel: 'end_user_web' as const,
      memo: null,
    };
    expectTypeOf(preview).toExtend<QuoteInput>();
    expectTypeOf(preview).toExtend<SimulateInput>();
    expectTypeOf<QuoteInput['gross_amount']>().toEqualTypeOf<
      string | undefined
    >();
    // The starter does not adopt net_amount: no request it builds carries one.
    expect('net_amount' in preview).toBe(false);
  });
});
