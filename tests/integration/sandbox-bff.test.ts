import { XKOVAMemberBffClient } from '@xkova/sdk/member-bff';
import {
  readCommittedMemberCallback,
  dropCompletedCallbackResponse,
} from '../fixtures/member-callback.js';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import request from 'supertest';
import { createHash, createHmac } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { SandboxEvents } from '../../apps/api/src/sandbox/events.js';
import { RecordCipher } from '../../apps/api/src/persistence/cipher.js';
import { HelperStore } from '../../apps/api/src/persistence/helper-store.js';
import { createSandboxApp } from '../../apps/api/src/sandbox/app.js';
import { oidcUpstream } from '../fixtures/oidc-upstream.js';

if (!process.env.DATABASE_URL)
  throw new Error('Use the isolated npm run test:db container');
const databaseUrl = process.env.DATABASE_URL;
const pool = new pg.Pool({ connectionString: databaseUrl });
let app: Awaited<ReturnType<typeof createSandboxApp>> | undefined;
beforeAll(async () => {
  await promisify(execFile)(process.execPath, ['scripts/migrate.mjs']);
});
afterEach(async () => {
  await app?.close();
  app = undefined;
});
afterAll(() => pool.end());
async function start(upstream: ReturnType<typeof oidcUpstream>) {
  app = await createSandboxApp(upstream.settings, undefined, {
    fetchImpl: upstream.fetchImpl,
  });
  await app.listen(0, '127.0.0.1');
  return app.getHttpServer();
}
function cookieHeaders(response: request.Response): string[] {
  const value = response.headers['set-cookie'] as unknown;
  return Array.isArray(value)
    ? (value as string[])
    : typeof value === 'string'
      ? [value]
      : [];
}
function cookie(response: request.Response, suffix: string) {
  const values = cookieHeaders(response);
  const found = values?.find((value) => value.split('=')[0]!.endsWith(suffix));
  expect(found).toBeTruthy();
  return found!.split(';')[0]!;
}
async function begin(
  server: ReturnType<NonNullable<typeof app>['getHttpServer']>,
  upstream: ReturnType<typeof oidcUpstream>,
  provider = 'auth0',
) {
  const response = await request(server)
    .post(`/api/auth/${provider}/start`)
    .set('Origin', upstream.settings.origin)
    .send({})
    .expect(201);
  expect(
    new URL(response.body.authorizationUrl).searchParams.has('connection'),
  ).toBe(false);
  const flow = cookie(response, `flow-${provider}`);
  expect(cookieHeaders(response)[0]!).toMatch(/Secure/);
  expect(cookieHeaders(response)[0]!).toMatch(/HttpOnly/);
  expect(cookieHeaders(response)[0]!).toMatch(/SameSite=Lax/);
  return { flow, callback: upstream.callback(response.body.authorizationUrl) };
}

describe('T02/T03/T04 actual sandbox BFF HTTP + PostgreSQL + signed synthetic OIDC (not hosted-provider evidence)', () => {
  it.each(['auth0', 'cognito', 'oidc'] as const)(
    'keeps the original existing-member binding on normal %s callbacks and completed retries',
    async (provider) => {
      // The generic `oidc` slot runs beside both tested slots, with its own registration and member.
      const u = oidcUpstream(
        databaseUrl,
        provider === 'oidc' ? ['auth0', 'cognito', 'oidc'] : undefined,
      );
      u.controls.enrollmentCreated = false;
      const server = await start(u),
        flow = await begin(server, u, provider);
      if (provider === 'oidc')
        expect(
          (await request(server).get('/api/runtime').expect(200)).body
            .providers,
        ).toEqual(['auth0', 'cognito', 'oidc']);
      const first = await request(server)
        .get(flow.callback)
        .set('Cookie', flow.flow)
        .expect(303);
      const original = await readCommittedMemberCallback(
        pool,
        u.settings,
        provider,
        flow.callback,
      );
      const registration = u.settings.providers.find((p) => p.id === provider)!;
      expect(original.callback.enrollment).toMatchObject({
        accountHolderId: u.holders.get(provider),
        applicationId: registration.applicationId,
        applicationConfigVersion: registration.applicationConfigVersion,
        providerNamespace: registration.providerNamespace,
        subjectHash: createHash('sha256').update('same-subject').digest('hex'),
        assurance: { nonceBound: true },
      });
      expect(original.session.applicationData.subjectHash).toBe(
        original.callback.enrollment!.subjectHash,
      );
      expect(original.session.accountHolderId).toBe(
        original.callback.enrollment!.accountHolderId,
      );
      expect(
        createHash('sha256')
          .update(original.session.providerSubject)
          .digest('hex'),
      ).not.toBe(original.callback.enrollment!.subjectHash);
      const recovered = await request(server)
        .get(flow.callback)
        .set('Cookie', flow.flow)
        .expect(303);
      expect(cookie(recovered, 'sandbox')).toBe(cookie(first, 'sandbox'));
      expect(u.observed.providerExchanges).toBe(1);
      expect(u.observed.enrollments).toHaveLength(1);
      expect(
        (
          await readCommittedMemberCallback(
            pool,
            u.settings,
            provider,
            flow.callback,
          )
        ).reference,
      ).toBe(original.reference);
      const auth = new XKOVAMemberBffClient({
        baseUrl: u.settings.apiUrl,
        apiKey: registration.apiKey,
        publishableKey: registration.publishableKey,
        fetchImpl: u.fetchImpl,
      });
      await auth.signOutExactSession(original.session.sessionId);
      await expect(
        auth.getSession(original.session.sessionId),
      ).rejects.toMatchObject({
        status: 401,
        code: 'member_auth_session_revoked',
      });
    },
  );

  it.each(['auth0', 'cognito'] as const)(
    'cleans the original existing-member %s session after callback response loss and restart without a delivered cookie',
    async (provider) => {
      const u = oidcUpstream(databaseUrl);
      u.controls.enrollmentCreated = false;
      let server = await start(u);
      const flow = await begin(server, u, provider);
      let droppedStatus: number | undefined;
      server.prependOnceListener(
        'request',
        dropCompletedCallbackResponse(flow.callback, (status) => {
          droppedStatus = status;
        }),
      );
      await expect(
        request(server).get(flow.callback).set('Cookie', flow.flow),
      ).rejects.toThrow(/socket hang up|ECONNRESET|aborted/i);
      expect(droppedStatus).toBe(303);
      const original = await readCommittedMemberCallback(
        pool,
        u.settings,
        provider,
        flow.callback,
      );
      expect(original.callback.enrollment!.accountHolderId).toBe(
        original.session.accountHolderId,
      );
      expect(original.session.applicationData.subjectHash).toBe(
        original.callback.enrollment!.subjectHash,
      );
      await app!.close();
      app = undefined;
      server = await start(u);
      const registration = u.settings.providers.find((p) => p.id === provider)!;
      const auth = new XKOVAMemberBffClient({
        baseUrl: u.settings.apiUrl,
        apiKey: registration.apiKey,
        publishableKey: registration.publishableKey,
        fetchImpl: u.fetchImpl,
      });
      expect(
        (await auth.getSession(original.session.sessionId)).accountHolderId,
      ).toBe(original.callback.enrollment!.accountHolderId);
      await auth.signOutExactSession(original.session.sessionId);
      await expect(
        auth.getSession(original.session.sessionId),
      ).rejects.toMatchObject({
        status: 401,
        code: 'member_auth_session_revoked',
      });
      expect(u.observed.logouts).toContain(original.session.sessionId);
      expect(u.observed.providerExchanges).toBe(1);
      expect(u.observed.enrollments).toHaveLength(1);
      expect(
        (await request(server).get('/api/live/session').expect(200)).body,
      ).toEqual({ signedIn: false });
    },
  );

  it('never issues an application cookie when the established member differs from the verified enrollment', async () => {
    const upstream = oidcUpstream(databaseUrl);
    const server = await start(upstream);
    const flow = await begin(server, upstream);
    upstream.controls.wrongSessionHolder = true;
    const response = await request(server)
      .get(flow.callback)
      .set('Cookie', flow.flow)
      .expect(303);
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(response.headers.location).toContain('recoverable');
    expect(upstream.observed.providerExchanges).toBe(1);
    expect(upstream.observed.enrollments).toHaveLength(1);
    const projection = await request(server)
      .get('/api/live/session')
      .set('Cookie', flow.flow)
      .expect(200);
    expect(projection.body).toEqual({ signedIn: false });
  });

  it('rejects a changed registered namespace before accepting any login', async () => {
    const upstream = oidcUpstream(databaseUrl);
    // Present a changed upstream namespace while the local pin remains the original value.
    const provider = upstream.settings.providers[0]!;
    const issuer = provider.issuer;
    provider.providerNamespace = 'wrong:namespace';
    const transport = upstream.fetchImpl;
    const settings = {
      ...upstream.settings,
      providers: [
        { ...provider, providerNamespace: `oidc:${issuer}` },
        ...upstream.settings.providers.slice(1),
      ],
    };
    await expect(
      createSandboxApp(settings, undefined, { fetchImpl: transport }),
    ).rejects.toThrow('Sandbox registration or persistence preflight failed');
  });

  it('recovers staged enrollment after app restart, isolates provider namespaces and enforces CSRF/ownership/exact logout', async () => {
    const upstream = oidcUpstream(databaseUrl);
    let server = await start(upstream);
    const auth0 = await begin(server, upstream);
    await request(server).get(auth0.callback).expect(400);
    await request(server)
      .get(auth0.callback.replace('/auth0/', '/cognito/'))
      .set('Cookie', auth0.flow)
      .expect(400);
    upstream.controls.enrollmentUnavailable = true;
    const failed = await request(server)
      .get(auth0.callback)
      .set('Cookie', auth0.flow)
      .expect(303);
    expect(failed.headers.location).toContain('recoverable');
    expect(failed.headers['set-cookie']).toBeUndefined();
    expect(upstream.observed.providerExchanges).toBe(1);
    await request(server)
      .get(`${auth0.callback}-changed`)
      .set('Cookie', auth0.flow)
      .expect(400);
    await app!.close();
    app = undefined;
    upstream.controls.enrollmentUnavailable = false;
    server = await start(upstream);
    const recovered = await request(server)
      .post('/api/auth/auth0/retry')
      .set('Origin', upstream.settings.origin)
      .set('Cookie', auth0.flow)
      .send({})
      .expect(200);
    const auth0Cookie = cookie(recovered, 'sandbox');
    expect(
      cookieHeaders(recovered).find((value: string) =>
        value.startsWith(auth0Cookie),
      ),
    ).toMatch(/SameSite=Strict/);
    expect(upstream.observed.providerExchanges).toBe(1);
    expect(new Set(upstream.observed.enrollments).size).toBe(1);
    const projection = await request(server)
      .get('/api/live/session')
      .set('Cookie', auth0Cookie)
      .expect(200);
    expect(projection.body.accountHolderId).toBe(upstream.holders.get('auth0'));
    expect(JSON.stringify(projection.body)).not.toMatch(
      /same-subject|fixture-refresh|xkv_test_|proof_token|session_id/,
    );
    await request(server)
      .post('/api/live/wallets/provision')
      .set('Origin', upstream.settings.origin)
      .set('Cookie', auth0Cookie)
      .send({})
      .expect(403);
    const mutate = (route: string) =>
      request(server)
        .post(route)
        .set('Origin', upstream.settings.origin)
        .set('Cookie', auth0Cookie)
        .set('X-CSRF-Token', projection.body.csrf)
        .send({});
    await Promise.all([
      mutate('/api/live/wallets/provision').expect(201),
      mutate('/api/live/wallets/provision').expect(201),
    ]);
    expect(new Set(upstream.observed.provisioningKeys).size).toBe(1);
    await request(server)
      .get('/api/live/wallets?accountHolderId=browser-selected')
      .set('Cookie', auth0Cookie)
      .expect(400);
    await request(server)
      .post('/api/live/session/refresh')
      .set('Origin', 'https://wrong.example.test')
      .set('Cookie', auth0Cookie)
      .send({})
      .expect(403);
    await request(server)
      .get('/api/live/wallets/ea7aa582-c6ef-4f61-8f76-6ff20f915a42')
      .set('Cookie', auth0Cookie)
      .expect(404);
    const cognito = await begin(server, upstream, 'cognito');
    const cognitoResponse = await request(server)
      .get(cognito.callback)
      .set('Cookie', cognito.flow)
      .expect(303);
    const cognitoCookie = cookie(cognitoResponse, 'sandbox');
    const second = await request(server)
      .get('/api/live/session')
      .set('Cookie', cognitoCookie)
      .expect(200);
    expect(second.body.accountHolderId).toBe(upstream.holders.get('cognito'));
    expect(second.body.accountHolderId).not.toBe(
      projection.body.accountHolderId,
    );
    await request(server)
      .get(`/api/live/wallets/${upstream.walletIds.get('auth0')}`)
      .set('Cookie', cognitoCookie)
      .expect(404);
    await request(server)
      .get(`/api/live/wallets/${upstream.walletIds.get('cognito')}`)
      .set('Cookie', auth0Cookie)
      .expect(404);
    await mutate('/api/live/session/refresh').expect(201);
    expect(upstream.observed.refreshes).toBeGreaterThan(0);
    await mutate('/api/live/logout').expect(201);
    await request(server)
      .get('/api/live/profile')
      .set('Cookie', auth0Cookie)
      .expect(401);
    const replay = await request(server)
      .get(auth0.callback)
      .set('Cookie', auth0.flow)
      .expect(303);
    expect(replay.headers['set-cookie']).toBeUndefined();
    await request(server)
      .get('/api/live/profile')
      .set('Cookie', cognitoCookie)
      .expect(200);
    const encrypted = await pool.query(
      'SELECT envelope::text AS value FROM helper_records WHERE namespace LIKE $1',
      [`${upstream.settings.starter}:%`],
    );
    expect(encrypted.rows.map((row) => row.value).join('')).not.toContain(
      'same-subject',
    );
    expect(encrypted.rows.map((row) => row.value).join('')).not.toContain(
      'fixture-refresh',
    );
  });
  it('never redeems a consumed provider code again after response loss before proof staging', async () => {
    const upstream = oidcUpstream(databaseUrl),
      server = await start(upstream);
    const flow = await begin(server, upstream);
    upstream.controls.providerResponseLost = true;
    const failed = await request(server)
      .get(flow.callback)
      .set('Cookie', flow.flow)
      .expect(303);
    expect(failed.headers['set-cookie']).toBeUndefined();
    upstream.controls.providerResponseLost = false;
    await request(server)
      .get(flow.callback)
      .set('Cookie', flow.flow)
      .expect(303);
    await request(server)
      .post('/api/auth/auth0/retry')
      .set('Origin', upstream.settings.origin)
      .set('Cookie', flow.flow)
      .send({})
      .expect(400);
    expect(upstream.observed.providerExchanges).toBe(1);
    expect(upstream.observed.enrollments).toHaveLength(0);
  });
  it('does not enroll a signed but nonce-mismatched proof', async () => {
    const upstream = oidcUpstream(databaseUrl),
      server = await start(upstream);
    const flow = await begin(server, upstream);
    upstream.controls.proofNonceWrong = true;
    await request(server)
      .get(flow.callback)
      .set('Cookie', flow.flow)
      .expect(303);
    expect(upstream.observed.enrollments).toHaveLength(0);
    await request(server)
      .get('/api/live/profile')
      .set('Cookie', flow.flow)
      .expect(401);
  });
  it('handles genuine provider rejection as terminal without returning provider error details or redeeming a code', async () => {
    const upstream = oidcUpstream(databaseUrl),
      server = await start(upstream);
    const flow = await begin(server, upstream);
    const url = new URL(flow.callback, upstream.settings.origin);
    url.searchParams.delete('code');
    url.searchParams.set('error', 'access_denied');
    url.searchParams.set(
      'error_description',
      'fixture-private-provider-detail',
    );
    const result = await request(server)
      .get(url.pathname + url.search)
      .set('Cookie', flow.flow)
      .expect(303);
    expect(result.headers.location).toContain('auth=failed');
    expect(result.headers.location).not.toContain(
      'fixture-private-provider-detail',
    );
    expect(cookieHeaders(result)[0]!).toContain('Max-Age=0');
    expect(upstream.observed.providerExchanges).toBe(0);
    expect(upstream.observed.enrollments).toHaveLength(0);
  });
  it('rejects a workspace registration mismatch before accepting login', async () => {
    const upstream = oidcUpstream(databaseUrl);
    upstream.controls.wrongWorkspace = true;
    await expect(start(upstream)).rejects.toThrow('preflight failed');
    expect(upstream.observed.providerExchanges).toBe(0);
  });
  it('rejects foreign-wallet data through both list and readiness projections', async () => {
    const upstream = oidcUpstream(databaseUrl),
      server = await start(upstream);
    const flow = await begin(server, upstream);
    const result = await request(server)
      .get(flow.callback)
      .set('Cookie', flow.flow)
      .expect(303);
    const session = cookie(result, 'sandbox');
    upstream.controls.wrongWalletOwner = true;
    await request(server)
      .get('/api/live/wallets')
      .set('Cookie', session)
      .expect(403);
    await request(server)
      .get('/api/live/readiness')
      .set('Cookie', session)
      .expect(403);
  });
  it('returns bounded safe JSON errors for malformed and oversized request bodies', async () => {
    const upstream = oidcUpstream(databaseUrl),
      server = await start(upstream);
    const malformed = await request(server)
      .post('/api/auth/auth0/start')
      .set('Origin', upstream.settings.origin)
      .set('Content-Type', 'application/json')
      .send('{"fixtureSecret":really-private-fixture')
      .expect(400);
    expect(malformed.body.code).toBe('HTTP_400');
    expect(JSON.stringify(malformed.body)).not.toContain('SyntaxError');
    expect(JSON.stringify(malformed.body)).not.toContain(
      'really-private-fixture',
    );
    const oversized = await request(server)
      .post('/api/auth/auth0/start')
      .set('Origin', upstream.settings.origin)
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ unexpected: 'x'.repeat(20000) }))
      .expect(413);
    expect(oversized.body.code).toBe('HTTP_413');
  });
});

describe('T06/T08/T09/T10/T11/T16/T17 real SDK member payment/funding composition with signed provider doubles', () => {
  async function loginOn(
    server: ReturnType<NonNullable<typeof app>['getHttpServer']>,
    upstream: ReturnType<typeof oidcUpstream>,
    provider = 'auth0',
  ) {
    const flow = await begin(server, upstream, provider);
    const result = await request(server)
      .get(flow.callback)
      .set('Cookie', flow.flow)
      .expect(303);
    const memberCookie = cookie(result, 'sandbox');
    const session = await request(server)
      .get('/api/live/session')
      .set('Cookie', memberCookie)
      .expect(200);
    const wallet = await request(server)
      .get('/api/live/wallets')
      .set('Cookie', memberCookie)
      .expect(200);
    return {
      server,
      memberCookie,
      csrf: session.body.csrf as string,
      walletId: wallet.body.wallets[0].id as string,
      loginFlow: flow.flow,
    };
  }
  async function member(upstream: ReturnType<typeof oidcUpstream>) {
    return loginOn(await start(upstream), upstream);
  }
  async function logoutActor(
    actor: Awaited<ReturnType<typeof member>>,
    upstream: ReturnType<typeof oidcUpstream>,
  ) {
    await request(actor.server)
      .post('/api/live/logout')
      .set('Origin', upstream.settings.origin)
      .set('Cookie', actor.memberCookie)
      .set('X-CSRF-Token', actor.csrf)
      .send({})
      .expect(201);
  }
  async function cleanExpiredAuthority(
    upstream: ReturnType<typeof oidcUpstream>,
  ) {
    await pool.query(
      "UPDATE helper_records SET expires_at=now()-interval '1 second' WHERE namespace LIKE $1 AND expires_at IS NOT NULL",
      [`${upstream.settings.starter}%`],
    );
    await promisify(execFile)(process.execPath, ['scripts/cleanup.mjs']);
  }
  async function review(
    upstream: ReturnType<typeof oidcUpstream>,
    actor: Awaited<ReturnType<typeof member>>,
    reference?: string,
  ) {
    const { createMemberActionReference } = await import('@xkova/browser');
    return request(actor.server)
      .post('/api/live/reviews')
      .set('Origin', upstream.settings.origin)
      .set('Cookie', actor.memberCookie)
      .set('X-CSRF-Token', actor.csrf)
      .send({
        reference: reference ?? createMemberActionReference(),
        walletId: actor.walletId,
        assetId: upstream.assetId,
        recipientAddress: '0x' + '2'.repeat(40),
        amount: '1.00',
        memo: 'Synthetic payment',
      });
  }
  it('conceals inaccessible payments while keeping other upstream failures distinct', async () => {
    const upstream = oidcUpstream(databaseUrl),
      actor = await member(upstream),
      path = `/api/live/payments/${crypto.randomUUID()}`;
    for (const status of [403, 404, 503]) {
      upstream.controls.missingPaymentStatus = status;
      const result = await request(actor.server)
        .get(path)
        .set('Cookie', actor.memberCookie)
        .expect(status === 503 ? 502 : 404);
      expect(result.body).toMatchObject({ code: `HTTP_${result.status}` });
      expect(result.body).not.toHaveProperty('id');
      expect(result.body.message).not.toContain('Fixture missing');
      if (status !== 503) expect(result.body.message).toBe('Payment not found');
    }
  });

  it('projects indexed balances in display units without changing the raw balance endpoint', async () => {
    const upstream = oidcUpstream(databaseUrl),
      actor = await member(upstream);
    upstream.controls.walletBalance = '10000001';
    const workspace = await request(actor.server)
      .get('/api/live/workspace')
      .set('Cookie', actor.memberCookie)
      .expect(200);
    expect(workspace.body.balances).toEqual([
      {
        walletId: actor.walletId,
        symbol: 'dUSDC',
        tokenStandard: 'external_erc20',
        tokenId: null,
        chainId: 43113,
        balance: '10.000001',
        decimals: 6,
      },
    ]);
    const raw = await request(actor.server)
      .get('/api/live/balances')
      .set('Cookie', actor.memberCookie)
      .expect(200);
    expect(raw.body.balances[0].balance).toBe('10000001');
    upstream.controls.walletBalance = '-1';
    const negative = await request(actor.server)
      .get('/api/live/workspace')
      .set('Cookie', actor.memberCookie)
      .expect(200);
    expect(negative.body.balances[0].balance).toBe('-0.000001');
  });

  it('returns safe 409 guidance when quote, simulation or creation requires a fee schedule', async () => {
    const upstream = oidcUpstream(databaseUrl),
      actor = await member(upstream);
    const error = {
      code: 'HTTP_409',
      message:
        'Commit a fee schedule in the sandbox Console before making a payment.',
    };
    for (const operation of [
      '/payments/quote',
      '/payments/simulate',
    ] as const) {
      upstream.controls.missingFeeScheduleOn = operation;
      const refused = await review(upstream, actor);
      expect(refused.status).toBe(409);
      expect(refused.body).toEqual({ ...error, requestId: expect.any(String) });
    }
    upstream.controls.missingFeeScheduleOn = undefined;
    const saved = await review(upstream, actor);
    expect(saved.status).toBe(201);

    upstream.controls.missingFeeScheduleOn = '/payments';
    const refused = await request(actor.server)
      .post(`/api/live/reviews/${saved.body.reference}/prepare`)
      .set('Origin', upstream.settings.origin)
      .set('Cookie', actor.memberCookie)
      .set('X-CSRF-Token', actor.csrf)
      .send({ digest: saved.body.digest })
      .expect(409);
    expect(refused.body).toEqual({ ...error, requestId: expect.any(String) });
    expect(upstream.payments.size).toBe(0);
  });

  it('freezes exact units, rejects changed input and authority, fences lost creation and recovers one payment/key across restart', async () => {
    const upstream = oidcUpstream(databaseUrl),
      actor = await member(upstream);
    const saved = await review(upstream, actor);
    expect(saved.status).toBe(201);
    expect(saved.body.review.amount_units).toBe('1000000');
    const reference = saved.body.reference as string,
      digest = saved.body.digest as string;
    const repeated = await review(upstream, actor, reference);
    expect(repeated.status).toBe(201);
    expect(repeated.body.digest).toBe(digest);
    await request(actor.server)
      .post('/api/live/reviews')
      .set('Origin', upstream.settings.origin)
      .set('Cookie', actor.memberCookie)
      .set('X-CSRF-Token', actor.csrf)
      .send({
        reference,
        walletId: actor.walletId,
        assetId: upstream.assetId,
        recipientAddress: '0x' + '2'.repeat(40),
        amount: '2.00',
        memo: 'Synthetic payment',
      })
      .expect(409);
    await request(actor.server)
      .post(`/api/live/reviews/${reference}/prepare`)
      .set('Origin', upstream.settings.origin)
      .set('Cookie', actor.memberCookie)
      .send({ digest })
      .expect(403);
    upstream.controls.paymentResponseLost = true;
    await request(actor.server)
      .post(`/api/live/reviews/${reference}/prepare`)
      .set('Origin', upstream.settings.origin)
      .set('Cookie', actor.memberCookie)
      .set('X-CSRF-Token', actor.csrf)
      .send({ digest })
      .expect(502);
    expect(upstream.payments.size).toBe(1);
    const blocked = await review(upstream, actor);
    expect(blocked.status).toBe(409);
    await app!.close();
    app = undefined;
    upstream.controls.paymentResponseLost = false;
    actor.server = await start(upstream);
    const recovered = await request(actor.server)
      .post(`/api/live/reviews/${reference}/prepare`)
      .set('Origin', upstream.settings.origin)
      .set('Cookie', actor.memberCookie)
      .set('X-CSRF-Token', actor.csrf)
      .send({ digest })
      .expect(201);
    expect(upstream.payments.size).toBe(1);
    expect([...upstream.payments.values()][0]?.display_type).toBe('p2p_send');
    expect(new Set(upstream.observed.paymentKeys).size).toBe(1);
    expect(recovered.body.payment.status).toBe('pending_sign');
    expect(recovered.body.payment.fee).toBe('0.100000000000000000');
    const feeDigest = recovered.body.payment.digest as string;
    upstream.controls.feeChanged = true;
    await request(actor.server)
      .post(`/api/live/reviews/${reference}/authorize`)
      .set('Origin', upstream.settings.origin)
      .set('Cookie', actor.memberCookie)
      .set('X-CSRF-Token', actor.csrf)
      .send({ digest, paymentDigest: feeDigest })
      .expect(409);
    expect(upstream.observed.actionStarts).toBe(0);
    await request(actor.server)
      .get(`/api/live/reviews/${reference}`)
      .expect(401);
  });
  async function freshAction(
    upstream: ReturnType<typeof oidcUpstream>,
    actor: Awaited<ReturnType<typeof member>>,
  ) {
    const saved = await review(upstream, actor);
    expect(saved.status).toBe(201);
    const reference = saved.body.reference as string,
      digest = saved.body.digest as string;
    const prepared = await request(actor.server)
      .post(`/api/live/reviews/${reference}/prepare`)
      .set('Origin', upstream.settings.origin)
      .set('Cookie', actor.memberCookie)
      .set('X-CSRF-Token', actor.csrf)
      .send({ digest })
      .expect(201);
    const launched = await request(actor.server)
      .post(`/api/live/reviews/${reference}/authorize`)
      .set('Origin', upstream.settings.origin)
      .set('Cookie', actor.memberCookie)
      .set('X-CSRF-Token', actor.csrf)
      .send({ digest, paymentDigest: prepared.body.payment.digest })
      .expect(200);
    return {
      reference,
      authorization: new URL(launched.body.authorizationUrl),
      actionCookie: cookieHeaders(launched)[0]!.split(';')[0]!,
      callback: upstream.callback(launched.body.authorizationUrl),
    };
  }

  it.each(['auth0', 'cognito'] as const)(
    'shared callback routes %s login and fresh action independently, recovering the staged proof across restart',
    async (provider) => {
      const upstream = oidcUpstream(databaseUrl);
      upstream.settings.providers.find(
        (entry) => entry.id === provider,
      )!.actionCallbackMode = 'shared-login';
      upstream.controls.loginRedirectOnly = provider;
      const actor = await loginOn(await start(upstream), upstream, provider);
      const action = await freshAction(upstream, actor);
      expect(action.authorization.searchParams.get('redirect_uri')).toBe(
        `${upstream.settings.origin}/api/auth/${provider}/callback`,
      );
      expect(action.authorization.searchParams.get('prompt')).toBe('login');
      expect(action.authorization.searchParams.get('max_age')).toBe('60');
      upstream.controls.actionCompletionUnavailable = true;
      const interrupted = await request(actor.server)
        .get(action.callback)
        .set('Cookie', action.actionCookie)
        .expect(303);
      expect(interrupted.headers.location).toContain('action=recoverable');
      expect(interrupted.headers['set-cookie']).toBeUndefined();
      expect(upstream.observed.providerExchanges).toBe(2);
      await app!.close();
      app = undefined;
      upstream.controls.actionCompletionUnavailable = false;
      actor.server = await start(upstream);
      const completed = await request(actor.server)
        .get(action.callback)
        .set('Cookie', action.actionCookie)
        .expect(303);
      const signing = new URL(completed.headers.location!);
      expect(signing.origin).toBe('https://signing.example.test');
      expect(signing.pathname).toBe('/api/member-action/exchange');
      expect(signing.searchParams.get('code')).toBeTruthy();
      expect(signing.searchParams.get('return_to')).toBe(
        `${upstream.settings.origin}/?review=${action.reference}`,
      );
      expect(
        cookieHeaders(completed).some((value) =>
          value.startsWith(`__Host-${upstream.settings.starter}-sandbox=`),
        ),
      ).toBe(false);
      expect(upstream.observed.providerExchanges).toBe(2);
      expect(upstream.observed.enrollments).toHaveLength(1);
      await request(actor.server).get(action.callback).expect(400);
      await request(actor.server)
        .get(action.callback)
        .set('Cookie', action.actionCookie)
        .expect(303);
      expect(upstream.observed.providerExchanges).toBe(2);
      expect(upstream.observed.enrollments).toHaveLength(1);
    },
  );

  it('shared callback rejects missing, mismatched and ambiguous purpose bindings before provider exchange', async () => {
    const upstream = oidcUpstream(databaseUrl);
    upstream.settings.providers[0]!.actionCallbackMode = 'shared-login';
    const actor = await member(upstream),
      action = await freshAction(upstream, actor);
    const state = action.authorization.searchParams.get('state')!;
    const forgedLogin = `__Host-${upstream.settings.starter}-flow-auth0=${state}`;
    const changed = new URL(action.callback, upstream.settings.origin);
    changed.searchParams.set('state', `${state}-changed`);
    const duplicated = new URL(action.callback, upstream.settings.origin);
    duplicated.searchParams.append('state', state);
    await request(actor.server).get(action.callback).expect(400);
    await request(actor.server)
      .get(action.callback)
      .set('Cookie', actor.loginFlow)
      .expect(400);
    await request(actor.server)
      .get(changed.pathname + changed.search)
      .set('Cookie', action.actionCookie)
      .expect(400);
    await request(actor.server)
      .get(duplicated.pathname + duplicated.search)
      .set('Cookie', action.actionCookie)
      .expect(400);
    await request(actor.server)
      .get(action.callback.replace('/auth0/', '/cognito/'))
      .set('Cookie', action.actionCookie)
      .expect(400);
    await request(actor.server)
      .get(action.callback)
      .set('Cookie', forgedLogin)
      .expect(400);
    await request(actor.server)
      .get(action.callback)
      .set('Cookie', [action.actionCookie, forgedLogin])
      .expect(400);
    await request(actor.server)
      .get(action.callback.replace('/auth/', '/actions/'))
      .set('Cookie', action.actionCookie)
      .expect(400);
    expect(upstream.observed.providerExchanges).toBe(1);
    expect(upstream.observed.actionCompletions).toBe(0);
    expect(upstream.observed.enrollments).toHaveLength(1);
    const completed = await request(actor.server)
      .get(action.callback)
      .set('Cookie', action.actionCookie)
      .expect(303);
    expect(new URL(completed.headers.location!).origin).toBe(
      'https://signing.example.test',
    );
    expect(upstream.observed.providerExchanges).toBe(2);
    expect(upstream.observed.enrollments).toHaveLength(1);
  });

  it.each(['wrongActionSubject', 'proofNonceWrong'] as const)(
    'shared callback rejects a signed fresh proof with %s without login fallback or code replay',
    async (failure) => {
      const upstream = oidcUpstream(databaseUrl);
      upstream.settings.providers[0]!.actionCallbackMode = 'shared-login';
      const actor = await member(upstream),
        action = await freshAction(upstream, actor);
      upstream.controls[failure] = true;
      const refused = await request(actor.server)
        .get(action.callback)
        .set('Cookie', action.actionCookie)
        .expect(303);
      expect(refused.headers.location).toContain('action=failed');
      expect(refused.headers['set-cookie']).toBeUndefined();
      expect(upstream.observed.actionCompletions).toBe(0);
      expect(upstream.observed.enrollments).toHaveLength(1);
      expect(upstream.observed.providerExchanges).toBe(2);
      await request(actor.server)
        .get(action.callback)
        .set('Cookie', action.actionCookie)
        .expect(303);
      expect(upstream.observed.providerExchanges).toBe(2);
      expect(upstream.observed.actionCompletions).toBe(0);
      expect(upstream.observed.enrollments).toHaveLength(1);
    },
  );

  it('preserves the payment review when normal login lacks the passkey required for signing', async () => {
    const upstream = oidcUpstream(databaseUrl);
    upstream.settings.providers[0]!.actionCallbackMode = 'shared-login';
    upstream.controls.requireActionPasskey = true;
    const actor = await member(upstream),
      action = await freshAction(upstream, actor);
    const refused = await request(actor.server)
      .get(action.callback)
      .set('Cookie', action.actionCookie)
      .expect(303);
    const url = new URL(refused.headers.location!, upstream.settings.origin);
    expect(url.searchParams.get('action')).toBe('passkey-required');
    expect(url.searchParams.get('review')).toBeTruthy();
    expect(refused.headers['set-cookie']).toBeUndefined();
    expect(upstream.observed.actionCompletions).toBe(0);
    expect(upstream.observed.enrollments).toHaveLength(1);
    expect(upstream.observed.providerExchanges).toBe(2);
    await request(actor.server)
      .get(action.callback)
      .set('Cookie', action.actionCookie)
      .expect(303);
    expect(upstream.observed.providerExchanges).toBe(2);
  });

  it('shared callback fails closed on conflicting server purpose records without consuming the valid action', async () => {
    const upstream = oidcUpstream(databaseUrl);
    upstream.settings.providers[0]!.actionCallbackMode = 'shared-login';
    const actor = await member(upstream),
      action = await freshAction(upstream, actor);
    const state = action.authorization.searchParams.get('state')!;
    const callbacks = new HelperStore<{ expiresAt: number }>(
      pool,
      `${upstream.settings.starter}:callback-recovery`,
      new RecordCipher(
        'current',
        new Map([['current', upstream.settings.encryptionKey]]),
      ),
    );
    const key = `auth0:${createHash('sha256').update(state).digest('hex')}`;
    // Test-only conflicting purpose state: the router must refuse before reading
    // any provider proof or treating this record as a login transaction.
    await callbacks.put(key, { expiresAt: Date.now() + 60_000 });
    await request(actor.server)
      .get(action.callback)
      .set('Cookie', action.actionCookie)
      .expect(400);
    expect(upstream.observed.providerExchanges).toBe(1);
    expect(upstream.observed.actionCompletions).toBe(0);
    await callbacks.delete(key);
    const completed = await request(actor.server)
      .get(action.callback)
      .set('Cookie', action.actionCookie)
      .expect(303);
    expect(new URL(completed.headers.location!).origin).toBe(
      'https://signing.example.test',
    );
    expect(upstream.observed.enrollments).toHaveLength(1);
  });

  it('shared callback remains opt-in: default startup rejects a missing dedicated action registration', async () => {
    const upstream = oidcUpstream(databaseUrl);
    upstream.controls.loginRedirectOnly = 'auth0';
    await expect(
      createSandboxApp(upstream.settings, undefined, {
        fetchImpl: upstream.fetchImpl,
      }),
    ).rejects.toThrow('Sandbox registration or persistence preflight failed');
  });

  it('requests genuine fresh authorization for a padded canonical amount, stages the signed exact-subject proof once and recovers controlled signing handoff', async () => {
    const upstream = oidcUpstream(databaseUrl);
    upstream.controls.padCanonicalPaymentAmount = true;
    upstream.settings.providers.find(
      (provider) => provider.id === 'auth0',
    )!.actionConnection = 'Fixture-Database';
    const actor = await member(upstream),
      saved = await review(upstream, actor);
    expect(saved.status).toBe(201);
    const reference = saved.body.reference as string,
      digest = saved.body.digest as string;
    const prepared = await request(actor.server)
      .post(`/api/live/reviews/${reference}/prepare`)
      .set('Origin', upstream.settings.origin)
      .set('Cookie', actor.memberCookie)
      .set('X-CSRF-Token', actor.csrf)
      .send({ digest })
      .expect(201);
    const launched = await request(actor.server)
      .post(`/api/live/reviews/${reference}/authorize`)
      .set('Origin', upstream.settings.origin)
      .set('Cookie', actor.memberCookie)
      .set('X-CSRF-Token', actor.csrf)
      .send({ digest, paymentDigest: prepared.body.payment.digest })
      .expect(200);
    const authorization = new URL(launched.body.authorizationUrl);
    expect(authorization.searchParams.get('prompt')).toBe('login');
    expect(authorization.searchParams.get('max_age')).toBe('60');
    expect(authorization.searchParams.getAll('connection')).toEqual([
      'Fixture-Database',
    ]);
    expect(launched.body.actionToken).toBeUndefined();
    const actionCookie = cookieHeaders(launched)[0]!.split(';')[0]!,
      callback = upstream.callback(authorization.href);
    upstream.controls.actionCompletionUnavailable = true;
    const failed = await request(actor.server)
      .get(callback)
      .set('Cookie', actionCookie)
      .expect(303);
    expect(failed.headers.location).toContain('action=recoverable');
    expect(failed.headers['set-cookie']).toBeUndefined();
    expect(upstream.observed.providerExchanges).toBe(2);
    upstream.controls.actionCompletionUnavailable = false;
    const recovered = await request(actor.server)
      .post(`/api/live/reviews/${reference}/recover-authorization`)
      .set('Origin', upstream.settings.origin)
      .set('Cookie', [actor.memberCookie, actionCookie])
      .set('X-CSRF-Token', actor.csrf)
      .send({})
      .expect(200);
    const signing = new URL(recovered.body.authorizationUrl);
    expect(signing.origin).toBe('https://signing.example.test');
    expect(signing.pathname).toBe('/api/member-action/exchange');
    expect(signing.searchParams.get('code')).toBeTruthy();
    expect(signing.searchParams.get('return_to')).toBe(
      `${upstream.settings.origin}/?review=${reference}`,
    );
    expect(upstream.observed.providerExchanges).toBe(2);
  });
  it('never exchanges fresh authority for another subject and never exposes another member funding destination', async () => {
    const upstream = oidcUpstream(databaseUrl),
      actor = await member(upstream),
      saved = await review(upstream, actor);
    const reference = saved.body.reference as string,
      digest = saved.body.digest as string;
    const prepared = await request(actor.server)
      .post(`/api/live/reviews/${reference}/prepare`)
      .set('Origin', upstream.settings.origin)
      .set('Cookie', actor.memberCookie)
      .set('X-CSRF-Token', actor.csrf)
      .send({ digest })
      .expect(201);
    const launched = await request(actor.server)
      .post(`/api/live/reviews/${reference}/authorize`)
      .set('Origin', upstream.settings.origin)
      .set('Cookie', actor.memberCookie)
      .set('X-CSRF-Token', actor.csrf)
      .send({ digest, paymentDigest: prepared.body.payment.digest })
      .expect(200);
    upstream.controls.wrongActionSubject = true;
    await request(actor.server)
      .get(upstream.callback(launched.body.authorizationUrl))
      .set('Cookie', cookieHeaders(launched)[0]!.split(';')[0]!)
      .expect(303);
    expect(upstream.observed.actionCompletions).toBe(0);
    upstream.controls.wrongWalletOwner = true;
    await request(actor.server)
      .post('/api/live/funding')
      .set('Origin', upstream.settings.origin)
      .set('Cookie', actor.memberCookie)
      .set('X-CSRF-Token', actor.csrf)
      .send({
        reference: crypto.randomUUID(),
        walletId: actor.walletId,
        assetId: upstream.assetId,
        amount: '10.00',
      })
      .expect(403);
    expect(upstream.observed.fundingKeys).toHaveLength(0);
  });
  it('selects the canonical numeric EVM catalog and funds only its exact owned wallet chain', async () => {
    const upstream = oidcUpstream(databaseUrl),
      actor = await member(upstream);
    const catalog = () =>
      request(actor.server)
        .get('/api/live/catalog')
        .set('Cookie', actor.memberCookie)
        .expect(200);
    const available = await catalog();
    expect(available.body.assets).toHaveLength(1);
    expect(available.body.assets[0].chainRef).toBe('43113');
    const input = {
      reference: crypto.randomUUID(),
      walletId: actor.walletId,
      assetId: available.body.assets[0].id,
      amount: '10.00',
    };
    const fund = () =>
      request(actor.server)
        .post('/api/live/funding')
        .set('Origin', upstream.settings.origin)
        .set('Cookie', actor.memberCookie)
        .set('X-CSRF-Token', actor.csrf)
        .send(input);
    for (const invalid of [
      'eip155:43113',
      '043113',
      '43113.0',
      '1e5',
      '9007199254740992',
    ]) {
      upstream.controls.catalogChainRef = invalid;
      expect((await catalog()).body.assets).toEqual([]);
      await fund().expect(400);
    }
    upstream.controls.catalogChainRef = '43113';
    upstream.controls.walletChainRef = '84532';
    await fund().expect(400);
    expect(upstream.observed.fundingKeys).toHaveLength(0);
    upstream.controls.walletChainRef = undefined;
    await fund().expect(201);
    expect(upstream.observed.fundingChains).toEqual([
      { kind: 'evm', chain_id: 43113 },
    ]);
    expect(upstream.fundings.size).toBe(1);
  });

  it('retains funding identity after response loss and recovers only the same member-owned request', async () => {
    const upstream = oidcUpstream(databaseUrl),
      actor = await member(upstream),
      reference = crypto.randomUUID();
    upstream.controls.fundingResponseLost = true;
    await request(actor.server)
      .post('/api/live/funding')
      .set('Origin', upstream.settings.origin)
      .set('Cookie', actor.memberCookie)
      .set('X-CSRF-Token', actor.csrf)
      .send({
        reference,
        walletId: actor.walletId,
        assetId: upstream.assetId,
        amount: '10.00',
      })
      .expect(502);
    const unknown = await request(actor.server)
      .get(`/api/live/funding/${reference}`)
      .set('Cookie', actor.memberCookie)
      .expect(200);
    expect(unknown.body.state).toBe('unknown');
    expect(upstream.fundings.size).toBe(1);
    upstream.controls.fundingResponseLost = false;
    upstream.controls.walletChainRef = '84532';
    await request(actor.server)
      .post(`/api/live/funding/${reference}/recover`)
      .set('Origin', upstream.settings.origin)
      .set('Cookie', actor.memberCookie)
      .set('X-CSRF-Token', actor.csrf)
      .send({})
      .expect(400);
    expect(upstream.observed.fundingKeys).toHaveLength(1);
    upstream.controls.walletChainRef = undefined;
    const recovered = await request(actor.server)
      .post(`/api/live/funding/${reference}/recover`)
      .set('Origin', upstream.settings.origin)
      .set('Cookie', actor.memberCookie)
      .set('X-CSRF-Token', actor.csrf)
      .send({})
      .expect(201);
    expect(recovered.body.state).toBe('settled');
    expect(new Set(upstream.observed.fundingKeys).size).toBe(1);
    expect(upstream.fundings.size).toBe(1);
  });
  it('accepts signed raw payment hints durably, deduplicates, rejects tampering and reconciles authoritative current state', async () => {
    const upstream = oidcUpstream(databaseUrl);
    upstream.settings.webhookSecret = 'synthetic-endpoint-secret-no-authority';
    upstream.settings.webhookObserverApiKey = 'xkv_test_fixture_observer';
    upstream.settings.webhookTenantId = upstream.tenantId;
    const actor = await member(upstream),
      saved = await review(upstream, actor);
    const prepared = await request(actor.server)
      .post(`/api/live/reviews/${saved.body.reference}/prepare`)
      .set('Origin', upstream.settings.origin)
      .set('Cookie', actor.memberCookie)
      .set('X-CSRF-Token', actor.csrf)
      .send({ digest: saved.body.digest })
      .expect(201);
    const id = prepared.body.payment.id as string;
    const body = JSON.stringify({
      id: 'evt-synthetic-payment',
      type: 'payment.confirmed',
      version: '1',
      created_at: new Date().toISOString(),
      environment: 'sandbox',
      resource_type: 'payment',
      resource_id: id,
      actor: { type: 'system' },
      data: {
        workspace_id: upstream.settings.workspaceId,
        payment_id: id,
        status: 'confirmed',
        amount: '999999',
      },
    });
    const timestamp = Math.floor(Date.now() / 1000),
      signature = `t=${timestamp},v1=${createHmac('sha256', upstream.settings.webhookSecret).update(`${timestamp}.${body}`).digest('hex')}`;
    await request(actor.server)
      .post('/api/webhooks/xkova')
      .set('Content-Type', 'application/json')
      .set('XKOVA-Webhook-Signature', signature)
      .send(body + ' ')
      .expect(400);
    for (let attempt = 0; attempt < 2; attempt++)
      await request(actor.server)
        .post('/api/webhooks/xkova')
        .set('Content-Type', 'application/json')
        .set('XKOVA-Webhook-Signature', signature)
        .send(body)
        .expect(202);
    const scope = `${upstream.settings.starter}:${upstream.settings.workspaceId}`;
    expect(
      (
        await pool.query('SELECT count(*) FROM webhook_inbox WHERE scope=$1', [
          scope,
        ])
      ).rows[0].count,
    ).toBe('1');
    const worker = new SandboxEvents(
      upstream.settings,
      pool,
      upstream.fetchImpl,
    );
    await worker.tick();
    await worker.close();
    expect(
      (
        await pool.query(
          'SELECT processed_at FROM webhook_inbox WHERE scope=$1',
          [scope],
        )
      ).rows[0].processed_at,
    ).toBeTruthy();
    // The webhook claimed confirmation, but the real authoritative GET still reports pending_sign.
    const payment = await request(actor.server)
      .get(`/api/live/payments/${id}`)
      .set('Cookie', actor.memberCookie)
      .expect(200);
    expect(payment.body.status).toBe('pending_sign');
    const record = (
      await pool.query(
        'SELECT envelope FROM webhook_observations WHERE scope=$1',
        [`${upstream.settings.starter}:payment-observations`],
      )
    ).rows[0].envelope;
    expect(JSON.stringify(record)).not.toContain('pending_sign');
  });

  it('rejects excess precision, zero amounts and uncertified assets before any payment mutation', async () => {
    const upstream = oidcUpstream(databaseUrl),
      actor = await member(upstream),
      { createMemberActionReference } = await import('@xkova/browser');
    for (const amount of ['0', '1.0000001'])
      await request(actor.server)
        .post('/api/live/reviews')
        .set('Origin', upstream.settings.origin)
        .set('Cookie', actor.memberCookie)
        .set('X-CSRF-Token', actor.csrf)
        .send({
          reference: createMemberActionReference(),
          walletId: actor.walletId,
          assetId: upstream.assetId,
          recipientAddress: '0x' + '2'.repeat(40),
          amount,
          memo: '',
        })
        .expect(400);
    upstream.controls.uncertifiedAsset = true;
    expect((await review(upstream, actor)).status).toBe(400);
    expect(upstream.observed.paymentKeys).toHaveLength(0);
  });
  it('retains ambiguous payment and funding fences across exact logout, expired credential cleanup and fresh login while isolating other subjects/providers', async () => {
    const upstream = oidcUpstream(databaseUrl),
      alice = await member(upstream),
      saved = await review(upstream, alice),
      reference = saved.body.reference as string,
      digest = saved.body.digest as string,
      fundingReference = crypto.randomUUID();
    upstream.controls.paymentResponseLost = true;
    await request(alice.server)
      .post(`/api/live/reviews/${reference}/prepare`)
      .set('Origin', upstream.settings.origin)
      .set('Cookie', alice.memberCookie)
      .set('X-CSRF-Token', alice.csrf)
      .send({ digest })
      .expect(502);
    upstream.controls.fundingResponseLost = true;
    await request(alice.server)
      .post('/api/live/funding')
      .set('Origin', upstream.settings.origin)
      .set('Cookie', alice.memberCookie)
      .set('X-CSRF-Token', alice.csrf)
      .send({
        reference: fundingReference,
        walletId: alice.walletId,
        assetId: upstream.assetId,
        amount: '10.00',
      })
      .expect(502);
    expect(upstream.payments.size).toBe(1);
    expect(upstream.fundings.size).toBe(1);
    await logoutActor(alice, upstream);
    await cleanExpiredAuthority(upstream);
    expect(
      (
        await pool.query(
          'SELECT count(*) FROM helper_records WHERE namespace=$1 AND expires_at IS NULL',
          [`${upstream.settings.starter}:product-index`],
        )
      ).rows[0].count,
    ).toBe('1');
    const namespace = `${upstream.settings.starter}:product-index`,
      row = (
        await pool.query(
          'SELECT reference,envelope FROM helper_records WHERE namespace=$1',
          [namespace],
        )
      ).rows[0];
    const cipher = new RecordCipher(
      'current',
      new Map([['current', upstream.settings.encryptionKey]]),
    );
    const retainedIdentity = cipher.decrypt<{
      review: { creationIdempotencyKey: string };
    }>(row.envelope, JSON.stringify([namespace, row.reference]));
    expect(retainedIdentity.review.creationIdempotencyKey).toBe(
      upstream.observed.paymentKeys[0],
    );
    upstream.controls.subject = 'another-synthetic-subject';
    const other = await loginOn(alice.server, upstream);
    await request(other.server)
      .get(`/api/live/reviews/${reference}`)
      .set('Cookie', other.memberCookie)
      .expect(404);
    await request(other.server)
      .get(`/api/live/funding/${fundingReference}`)
      .set('Cookie', other.memberCookie)
      .expect(404);
    const separate = await request(other.server)
      .get('/api/live/workspace')
      .set('Cookie', other.memberCookie)
      .expect(200);
    expect(separate.body.activeReview).toBeNull();
    expect(separate.body.fundingReference).toBeNull();
    await logoutActor(other, upstream);
    upstream.controls.subject = 'same-subject';
    const fresh = await loginOn(alice.server, upstream);
    const retained = await request(fresh.server)
      .get(`/api/live/reviews/${reference}`)
      .set('Cookie', fresh.memberCookie)
      .expect(200);
    expect(retained.body.stage).toBe('unknown');
    expect(retained.body.canPrepare).toBe(false);
    expect(retained.body.payment).toBeNull();
    const funding = await request(fresh.server)
      .get(`/api/live/funding/${fundingReference}`)
      .set('Cookie', fresh.memberCookie)
      .expect(200);
    expect(funding.body.state).toBe('unknown');
    expect(funding.body.canRecover).toBe(false);
    expect((await review(upstream, fresh)).status).toBe(409);
    await request(fresh.server)
      .post(`/api/live/reviews/${reference}/prepare`)
      .set('Origin', upstream.settings.origin)
      .set('Cookie', fresh.memberCookie)
      .set('X-CSRF-Token', fresh.csrf)
      .send({ digest })
      .expect(409);
    await request(fresh.server)
      .post(`/api/live/funding/${fundingReference}/recover`)
      .set('Origin', upstream.settings.origin)
      .set('Cookie', fresh.memberCookie)
      .set('X-CSRF-Token', fresh.csrf)
      .send({})
      .expect(409);
    await request(fresh.server)
      .post('/api/live/funding')
      .set('Origin', upstream.settings.origin)
      .set('Cookie', fresh.memberCookie)
      .set('X-CSRF-Token', fresh.csrf)
      .send({
        reference: crypto.randomUUID(),
        walletId: fresh.walletId,
        assetId: upstream.assetId,
        amount: '10.00',
      })
      .expect(409);
    expect(upstream.observed.paymentKeys).toHaveLength(1);
    expect(upstream.observed.fundingKeys).toHaveLength(1);
    const cognito = await loginOn(alice.server, upstream, 'cognito');
    await request(cognito.server)
      .get(`/api/live/reviews/${reference}`)
      .set('Cookie', cognito.memberCookie)
      .expect(404);
    await request(cognito.server)
      .get(`/api/live/funding/${fundingReference}`)
      .set('Cookie', cognito.memberCookie)
      .expect(404);
  });
  it('reconciles a known payment under a fresh exact login and requests new authorization without rebinding its expired SDK intent', async () => {
    const upstream = oidcUpstream(databaseUrl),
      alice = await member(upstream),
      saved = await review(upstream, alice),
      reference = saved.body.reference as string,
      digest = saved.body.digest as string;
    const prepared = await request(alice.server)
      .post(`/api/live/reviews/${reference}/prepare`)
      .set('Origin', upstream.settings.origin)
      .set('Cookie', alice.memberCookie)
      .set('X-CSRF-Token', alice.csrf)
      .send({ digest })
      .expect(201);
    await logoutActor(alice, upstream);
    await cleanExpiredAuthority(upstream);
    const fresh = await loginOn(alice.server, upstream),
      restored = await request(fresh.server)
        .get(`/api/live/reviews/${reference}`)
        .set('Cookie', fresh.memberCookie)
        .expect(200);
    expect(restored.body.payment.id).toBe(prepared.body.payment.id);
    expect(restored.body.canPrepare).toBe(false);
    await request(fresh.server)
      .post(`/api/live/reviews/${reference}/authorize`)
      .set('Origin', upstream.settings.origin)
      .set('Cookie', fresh.memberCookie)
      .set('X-CSRF-Token', fresh.csrf)
      .send({ digest, paymentDigest: restored.body.payment.digest })
      .expect(200);
    expect(upstream.observed.actionStarts).toBe(1);
    expect(upstream.observed.paymentKeys).toHaveLength(1);
    await request(fresh.server)
      .post(`/api/live/payments/${prepared.body.payment.id}/cancel`)
      .set('Origin', upstream.settings.origin)
      .set('Cookie', fresh.memberCookie)
      .set('X-CSRF-Token', fresh.csrf)
      .send({})
      .expect(201);
    expect((await review(upstream, fresh)).status).toBe(201);
    expect(upstream.observed.paymentKeys).toHaveLength(1);
  });
});
