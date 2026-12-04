import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import supertest from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../../apps/api/src/app.js';

const origin = 'https://localhost:3443';
let app: INestApplication;
let cookie: string;
let csrf: string;
beforeAll(async () => {
  app = await createApp({ origin });
  await app.listen(0, '127.0.0.1');
  const login = await supertest(app.getHttpServer())
    .post('/api/preview/login')
    .set('Origin', origin)
    .send({ actor: 'alice' })
    .expect(201);
  cookie = (login.headers['set-cookie'] as unknown as string[])[0]!.split(
    ';',
  )[0]!;
  csrf = (
    await supertest(app.getHttpServer())
      .get('/api/auth/session')
      .set('Cookie', cookie)
  ).body.csrf;
});
afterAll(async () => {
  await app.close();
});

describe('T05/T06/T17 application session boundaries', () => {
  it('uses host-only secure opaque cookies and safe browser projections', async () => {
    const login = await supertest(app.getHttpServer())
      .post('/api/preview/login')
      .set('Origin', origin)
      .send({ actor: 'bob' })
      .expect(201);
    const header = (login.headers['set-cookie'] as unknown as string[])[0]!;
    for (const attribute of [
      '__Host-',
      'Secure',
      'HttpOnly',
      'SameSite=Strict',
      'Path=/',
    ])
      expect(header).toContain(attribute);
    expect(header).not.toContain('Domain=');
    const response = await supertest(app.getHttpServer())
      .get('/api/auth/session')
      .set('Cookie', cookie)
      .expect(200);
    expect(Object.keys(response.body).sort()).toEqual([
      'actor',
      'csrf',
      'displayName',
      'expiresAt',
      'mode',
      'signedIn',
    ]);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['content-security-policy']).toContain(
      "connect-src 'self'",
    );
  });
  it('rejects absent sessions, cross-origin mutations, missing/wrong CSRF and browser authority selectors', async () => {
    await supertest(app.getHttpServer()).get('/api/wallets').expect(401);
    await supertest(app.getHttpServer())
      .post('/api/funding')
      .set('Origin', 'https://evil.example')
      .set('Cookie', cookie)
      .send({ amount: '1' })
      .expect(403);
    await supertest(app.getHttpServer())
      .post('/api/funding')
      .set('Origin', origin)
      .set('Cookie', cookie)
      .send({ amount: '1' })
      .expect(403);
    await supertest(app.getHttpServer())
      .post('/api/funding')
      .set('Origin', origin)
      .set('Cookie', cookie)
      .set('X-CSRF-Token', 'invalid')
      .send({ amount: '1' })
      .expect(403);
    await supertest(app.getHttpServer())
      .post('/api/funding')
      .set('Origin', origin)
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrf)
      .send({ amount: '1', accountHolderId: 'bob' })
      .expect(400);
  });
  it('deduplicates actual HTTP retries and denies another member the funding detail', async () => {
    const call = () =>
      supertest(app.getHttpServer())
        .post('/api/funding')
        .set('Origin', origin)
        .set('Cookie', cookie)
        .set('X-CSRF-Token', csrf)
        .set('Idempotency-Key', 'api-funding-attempt-1')
        .send({ amount: '12.123456' });
    const [a, b] = await Promise.all([call(), call()]);
    expect(a.status).toBe(201);
    expect(a.body.id).toBe(b.body.id);
    const login = await supertest(app.getHttpServer())
      .post('/api/preview/login')
      .set('Origin', origin)
      .send({ actor: 'bob' });
    const bobCookie = (
      login.headers['set-cookie'] as unknown as string[]
    )[0]!.split(';')[0]!;
    await supertest(app.getHttpServer())
      .get(`/api/operations/${a.body.id}`)
      .set('Cookie', bobCookie)
      .expect(404);
    await supertest(app.getHttpServer())
      .get(`/api/activity?cursor=${a.body.id}`)
      .set('Cookie', bobCookie)
      .expect(400);
  });
  it('bounds request bodies and returns safe errors without echoing input', async () => {
    const response = await supertest(app.getHttpServer())
      .post('/api/funding')
      .set('Origin', origin)
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ unexpected: 'SPS_SECRET_SENTINEL'.repeat(2000) }))
      .expect(413);
    expect(JSON.stringify(response.body)).not.toContain('SPS_SECRET_SENTINEL');
    await supertest(app.getHttpServer())
      .post('/api/funding')
      .set('Origin', origin)
      .set('Content-Type', 'application/json')
      .send('{not-json')
      .expect(400);
  });
  it('preview completes without upstream calls and logout revokes the exact cookie', async () => {
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('Preview must never access upstreams'));
    try {
      await supertest(app.getHttpServer())
        .get('/api/wallets')
        .set('Cookie', cookie)
        .expect(200);
      await supertest(app.getHttpServer())
        .post('/api/auth/logout')
        .set('Origin', origin)
        .set('Cookie', cookie)
        .set('X-CSRF-Token', csrf)
        .send({})
        .expect(201);
      await supertest(app.getHttpServer())
        .get('/api/wallets')
        .set('Cookie', cookie)
        .expect(401);
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      fetch.mockRestore();
    }
  });
});
