import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import pg from 'pg';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  XKOVAMemberBffClient,
  readXKOVAMemberCookie,
  type StoredXKOVAMemberSession,
} from '@xkova/sdk/member-bff';
import { RecordCipher } from '../../apps/api/src/persistence/cipher.js';
import { HelperStore } from '../../apps/api/src/persistence/helper-store.js';
import { createSandboxApp } from '../../apps/api/src/sandbox/app.js';
import { SESSION_VALIDATION_TTL_MS } from '../../apps/api/src/sandbox/member-auth.js';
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
  vi.restoreAllMocks();
  await app?.close();
  app = undefined;
});
afterAll(() => pool.end());
type Upstream = ReturnType<typeof oidcUpstream>;
type Server = ReturnType<NonNullable<typeof app>['getHttpServer']>;
async function start(upstream: Upstream, fetchImpl = upstream.fetchImpl) {
  app = await createSandboxApp(upstream.settings, undefined, { fetchImpl });
  await app.listen(0, '127.0.0.1');
  return app.getHttpServer();
}
function cookies(result: request.Response) {
  const value = result.headers['set-cookie'] as unknown;
  return (Array.isArray(value) ? (value as string[]) : [String(value ?? '')])
    .filter(Boolean)
    .map((item) => item.split(';')[0]!)
    .join('; ');
}
async function login(server: Server, upstream: Upstream, provider: string) {
  const begin = await request(server)
    .post(`/api/auth/${provider}/start`)
    .set('Origin', upstream.settings.origin)
    .send({})
    .expect(201);
  const callback = await request(server)
    .get(upstream.callback(begin.body.authorizationUrl))
    .set('Cookie', cookies(begin))
    .expect(303);
  const cookie = cookies(callback)
    .split('; ')
    .filter((item) => item.split('=')[0]!.endsWith('-sandbox'))
    .join('; ');
  const session = await request(server)
    .get('/api/live/session')
    .set('Cookie', cookie)
    .expect(200);
  const wallets = await request(server)
    .get('/api/live/wallets')
    .set('Cookie', cookie)
    .expect(200);
  return {
    cookie,
    csrf: session.body.csrf as string,
    holder: session.body.accountHolderId as string,
    walletId: wallets.body.wallets[0].id as string,
  };
}
type Actor = Awaited<ReturnType<typeof login>>;
function post(
  server: Server,
  upstream: Upstream,
  actor: Actor,
  path: string,
  body: object = {},
) {
  return request(server)
    .post('/api' + path)
    .set('Origin', upstream.settings.origin)
    .set('Cookie', actor.cookie)
    .set('X-CSRF-Token', actor.csrf)
    .send(body);
}
function sessionStore(upstream: Upstream) {
  return new HelperStore<StoredXKOVAMemberSession<{ provider: string }>>(
    pool,
    `${upstream.settings.starter}:sandbox:sessions`,
    new RecordCipher(
      'current',
      new Map([['current', upstream.settings.encryptionKey]]),
    ),
  );
}
function reference(upstream: Upstream, actor: Actor) {
  return readXKOVAMemberCookie(
    actor.cookie,
    `__Host-${upstream.settings.starter}-sandbox`,
  )!;
}
const reads = [
  '/api/live/session',
  '/api/live/profile',
  '/api/live/wallets',
  '/api/live/balances',
  '/api/live/activity',
  '/api/live/catalog',
  '/api/live/readiness',
  '/api/live/workspace',
];

describe('starter pool and session-lock regressions (PostgreSQL + synthetic upstream; not live evidence)', () => {
  it('serves a burst of authenticated reads for one member with a slow session endpoint without exhausting the pool', async () => {
    const upstream = oidcUpstream(databaseUrl),
      server = await start(upstream),
      member = await login(server, upstream, 'auth0');
    // Expire the reuse window so the burst performs a genuine slow validation.
    await new Promise((resolve) =>
      setTimeout(resolve, SESSION_VALIDATION_TTL_MS + 100),
    );
    upstream.controls.sessionDelayMs = 1500;
    const checks = upstream.observed.sessionChecks;
    const started = Date.now();
    const results = await Promise.all(
      [...reads, ...reads].map((route) =>
        request(server).get(route).set('Cookie', member.cookie),
      ),
    );
    const elapsed = Date.now() - started;
    expect(results.map((result) => result.status)).toEqual(
      results.map(() => 200),
    );
    expect(results[0]!.body).toMatchObject({
      signedIn: true,
      accountHolderId: member.holder,
    });
    // One shared validation for the whole burst, not one queued per request. Each readiness and
    // workspace read adds one session-status read for action readiness.
    expect(upstream.observed.sessionChecks - checks).toBe(5);
    expect(elapsed).toBeLessThan(8000);
  });

  it('refuses logout replay immediately and honors upstream revocation within the validation window', async () => {
    const upstream = oidcUpstream(databaseUrl),
      server = await start(upstream);
    const member = await login(server, upstream, 'auth0');
    await request(server)
      .get('/api/live/profile')
      .set('Cookie', member.cookie)
      .expect(200);
    await post(server, upstream, member, '/live/logout').expect(201);
    // Replay inside the reuse window is still refused: the local session record is gone.
    await request(server)
      .get('/api/live/profile')
      .set('Cookie', member.cookie)
      .expect(401);
    expect(
      (
        await request(server)
          .get('/api/live/session')
          .set('Cookie', member.cookie)
          .expect(200)
      ).body,
    ).toEqual({ signedIn: false });

    const other = await login(server, upstream, 'cognito');
    await request(server)
      .get('/api/live/profile')
      .set('Cookie', other.cookie)
      .expect(200);
    const store = sessionStore(upstream),
      ref = reference(upstream, other);
    const stored = (await store.get(ref))!;
    const registration = upstream.settings.providers.find(
      (p) => p.id === 'cognito',
    )!;
    await new XKOVAMemberBffClient({
      baseUrl: upstream.settings.apiUrl,
      apiKey: registration.apiKey,
      publishableKey: registration.publishableKey,
      fetchImpl: upstream.fetchImpl,
    }).signOutExactSession(stored.sessionId);
    await new Promise((resolve) =>
      setTimeout(resolve, SESSION_VALIDATION_TTL_MS + 200),
    );
    // An upstream-revoked session ends here: 401 SESSION_ENDED with a cleared cookie, record deleted.
    const ended = await request(server)
      .get('/api/live/session')
      .set('Cookie', other.cookie)
      .expect(401);
    expect(ended.body.code).toBe('SESSION_ENDED');
    expect(
      (ended.headers['set-cookie'] as unknown as string[]).join(';'),
    ).toMatch(/Max-Age=0/);
    expect(await store.get(ref)).toBeNull();
    expect(
      (
        await request(server)
          .get('/api/live/session')
          .set('Cookie', other.cookie)
          .expect(200)
      ).body,
    ).toEqual({ signedIn: false });
  });

  it('maps a local lock timeout to a retryable 503 and logs one bounded structured line', async () => {
    const upstream = oidcUpstream(databaseUrl),
      server = await start(upstream),
      member = await login(server, upstream, 'auth0');
    const lines: string[] = [];
    const write = process.stderr.write.bind(process.stderr);
    vi.spyOn(process.stderr, 'write').mockImplementation(((
      chunk: string | Uint8Array,
      ...rest: unknown[]
    ) => {
      lines.push(String(chunk));
      return (write as (...args: unknown[]) => boolean)(chunk, ...rest);
    }) as typeof process.stderr.write);
    const holder = await pool.connect();
    try {
      await holder.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [
        JSON.stringify([
          `${upstream.settings.starter}:sandbox:sessions`,
          reference(upstream, member),
        ]),
      ]);
      // Server SDK alpha.19 validates an unexpired session outside the store's exclusive
      // section, so an ordinary read no longer waits on the lock.
      await request(server)
        .get('/api/live/profile')
        .set('Cookie', member.cookie)
        .expect(200);
      // Logout still serializes on the session record and meets the held lock.
      const busy = await post(server, upstream, member, '/live/logout').expect(
        503,
      );
      expect(busy.body.code).toBe('LOCAL_STATE_BUSY');
      expect(busy.body.message).not.toMatch(/upstream/i);
      expect(busy.headers['retry-after']).toBe('2');
    } finally {
      await holder.query('SELECT pg_advisory_unlock_all()');
      holder.release();
    }
    const logged = lines
      .filter((line) => line.includes('"request_failed"'))
      .map((line) => JSON.parse(line));
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({
      event: 'request_failed',
      method: 'POST',
      route: '/api/live/logout',
      status: 503,
      failure: 'local',
      errorClass: 'DatabaseError',
      code: '55P03',
    });
    const text = lines.join('');
    expect(text).not.toContain(reference(upstream, member));
    expect(text).not.toMatch(/xkv_test_|fixture-refresh|fixture-only|csrf/i);
    await request(server)
      .get('/api/live/profile')
      .set('Cookie', member.cookie)
      .expect(200);
  });

  it('holds no lock or connection during product upstream reads; only payment and funding creation stay fenced', async () => {
    const upstream = oidcUpstream(databaseUrl);
    let observe = false;
    const held: Record<string, number> = {};
    const productRead =
      /^\/v1\/(chains\/available|workspace-tokens|account-holders\/self\/(wallets|wallet-readiness|sandbox-banking-context|payments\/[^/]+\/recovery)|payments\/[^/]+|funding-requests\/[^/]+)$/;
    const fetchImpl: typeof fetch = async (input, options) => {
      const url = new URL(String(input));
      if (
        observe &&
        url.origin === upstream.settings.apiUrl &&
        productRead.test(url.pathname)
      ) {
        const locks = await pool.query(
          "SELECT count(*)::int AS n FROM pg_locks WHERE locktype='advisory' AND granted",
        );
        const name = url.pathname.replace(/[0-9a-f-]{36}/g, ':id');
        held[name] = Math.max(held[name] ?? 0, locks.rows[0].n);
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      return upstream.fetchImpl(input, options);
    };
    const { createMemberActionReference } = await import('@xkova/browser');
    const server = await start(upstream, fetchImpl),
      member = await login(server, upstream, 'auth0');
    observe = true;

    const saved = await post(server, upstream, member, '/live/reviews', {
      reference: createMemberActionReference(),
      walletId: member.walletId,
      assetId: upstream.assetId,
      recipientAddress: '0x' + '2'.repeat(40),
      amount: '1.00',
      memo: 'Pool regression',
    }).expect(201);
    const prepared = await post(
      server,
      upstream,
      member,
      `/live/reviews/${saved.body.reference}/prepare`,
      { digest: saved.body.digest },
    ).expect(201);
    expect(prepared.body.payment.status).toBe('pending_sign');
    await request(server)
      .get(`/api/live/reviews/${saved.body.reference}`)
      .set('Cookie', member.cookie)
      .expect(200);
    const fundingReference = randomUUID();
    await post(server, upstream, member, '/live/funding', {
      reference: fundingReference,
      walletId: member.walletId,
      assetId: upstream.assetId,
      amount: '10.00',
    }).expect(201);
    const funding = await request(server)
      .get(`/api/live/funding/${fundingReference}`)
      .set('Cookie', member.cookie)
      .expect(200);
    expect(funding.body.state).toBe('settled');
    expect(funding.body.transactionHash).toBe(`0x${'d'.repeat(64)}`);

    // Every product read path was exercised and none ran while any advisory lock was held.
    expect(Object.keys(held).sort()).toEqual([
      '/v1/account-holders/self/payments/:id/recovery',
      '/v1/account-holders/self/sandbox-banking-context',
      '/v1/account-holders/self/wallet-readiness',
      '/v1/chains/available',
      '/v1/funding-requests/:id',
      '/v1/payments/:id',
      '/v1/payments/quote',
      '/v1/payments/simulate',
      '/v1/workspace-tokens',
    ]);
    expect(held).toEqual(
      Object.fromEntries(Object.keys(held).map((name) => [name, 0])),
    );
    // Creation fences are unchanged: exactly one payment and one funding identity.
    expect(new Set(upstream.observed.paymentKeys).size).toBe(1);
    expect(upstream.observed.fundingKeys).toEqual([
      `sps-funding-${fundingReference}`,
    ]);
  });

  it('serializes concurrent funding requests for one member to a single upstream creation', async () => {
    const upstream = oidcUpstream(databaseUrl),
      server = await start(upstream),
      member = await login(server, upstream, 'auth0');
    const body = {
      reference: randomUUID(),
      walletId: member.walletId,
      assetId: upstream.assetId,
      amount: '10.00',
    };
    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        post(server, upstream, member, '/live/funding', body),
      ),
    );
    expect(results.map((result) => result.status)).toEqual(
      results.map(() => 201),
    );
    expect(upstream.observed.fundingKeys).toEqual([
      `sps-funding-${body.reference}`,
    ]);
    expect(upstream.fundings.size).toBe(1);
  });
});
