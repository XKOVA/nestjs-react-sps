import { describe, it, expect } from 'vitest';
import { PreviewService } from '../../apps/api/src/preview/preview.service.js';
import {
  parseCanonicalUnits,
  parseUnits,
  formatUnits,
} from '../../apps/api/src/payments/amount.js';
import { loadConfig } from '../../apps/api/src/config/config.js';
import { RecordCipher } from '../../apps/api/src/persistence/cipher.js';
import { randomBytes } from 'node:crypto';

describe('T08 exact amount handling', () => {
  it.each([
    '0',
    '-1',
    '1e3',
    '1.0000001',
    'NaN',
    ' 1',
    '01',
    '.1',
    '9999999999999999999',
  ])('rejects %s', (value) => expect(() => parseUnits(value)).toThrow());
  it('preserves the smallest unit without binary arithmetic', () => {
    expect(parseUnits('0.000001')).toBe(1n);
    expect(formatUnits(parseUnits('123456.123456'))).toBe('123456.123456');
  });
  it('reads zero-padded canonical decimals while rejecting nonzero excess precision', () => {
    expect(parseCanonicalUnits('1.000000000000000000', 6)).toBe(1000000n);
    expect(parseCanonicalUnits('0.000001000000000000', 6)).toBe(1n);
    expect(() => parseCanonicalUnits('1.000000100000000000', 6)).toThrow();
    expect(() => parseUnits('1.000000000000000000', 6)).toThrow();
  });
});
describe('T06/T09/T10/T11 synthetic intent integrity', () => {
  it('enforces exact owner, immutable digest, expiry and retry identity', () => {
    let time = Date.now();
    const service = new PreviewService(() => time);
    const review = service.review('alice', {
      recipient: 'bob',
      amount: '10',
      scenario: 'confirmed',
    });
    expect(() =>
      service.authorize(
        'bob',
        { reviewId: review.id, digest: review.digest },
        'attempt-key-long-1',
      ),
    ).toThrow('Review not found');
    expect(() =>
      service.authorize(
        'alice',
        { reviewId: review.id, digest: 'changed' },
        'attempt-key-long-1',
      ),
    ).toThrow('Reviewed intent changed');
    const op = service.authorize(
      'alice',
      { reviewId: review.id, digest: review.digest },
      'attempt-key-long-1',
    );
    expect(
      service.authorize(
        'alice',
        { reviewId: review.id, digest: review.digest },
        'attempt-key-long-1',
      ).id,
    ).toBe(op.id);
    expect(
      service.authorize(
        'alice',
        { reviewId: review.id, digest: review.digest },
        'attempt-key-long-2',
      ).id,
    ).toBe(op.id);
    expect(service.wallet('alice').available).toBe('89.750000');
    const expired = service.review('alice', {
      recipient: 'bob',
      amount: '1',
      scenario: 'confirmed',
    });
    time += 300_001;
    expect(() =>
      service.authorize(
        'alice',
        { reviewId: expired.id, digest: expired.digest },
        'attempt-key-long-3',
      ),
    ).toThrow('Review expired');
    expect(service.wallet('bob').balance).toBe('35.000000');
  });
  it('prevents concurrent reviews from overspending at submission', () => {
    const service = new PreviewService();
    const a = service.review('alice', {
      recipient: 'bob',
      amount: '90',
      scenario: 'review',
    });
    const b = service.review('alice', {
      recipient: 'bob',
      amount: '90',
      scenario: 'confirmed',
    });
    service.authorize(
      'alice',
      { reviewId: a.id, digest: a.digest },
      'attempt-key-long-a',
    );
    expect(() =>
      service.authorize(
        'alice',
        { reviewId: b.id, digest: b.digest },
        'attempt-key-long-b',
      ),
    ).toThrow('Available funds changed');
  });
  it('funding retries never duplicate; unauthorized detail and altered input fail', () => {
    const service = new PreviewService();
    const op = service.fund('alice', '100', 'funding-key-long-1');
    expect(service.fund('alice', '100.0', 'funding-key-long-1').id).toBe(op.id);
    expect(() => service.fund('alice', '200', 'funding-key-long-1')).toThrow(
      'Idempotency key',
    );
    expect(() => service.detail('bob', op.id)).toThrow('Operation not found');
    expect(() => service.fund('alice', '1001', 'funding-key-long-2')).toThrow(
      'capped',
    );
  });
});
describe('T06/T20 activity scope and pagination', () => {
  it('paginates only the current member and enforces the run funding cap', () => {
    const service = new PreviewService();
    for (let i = 0; i < 10; i++)
      service.fund('alice', '1000', `funding-page-attempt-${i}`);
    const first = service.activity('alice');
    expect(first.items).toHaveLength(5);
    const second = service.activity('alice', first.nextCursor!);
    expect(second.items).toHaveLength(5);
    expect(second.nextCursor).toBeNull();
    expect(
      new Set([...first.items, ...second.items].map((op) => op.id)).size,
    ).toBe(10);
    expect(service.activity('bob').items).toEqual([]);
    expect(() => service.activity('bob', first.nextCursor!)).toThrow(
      'Invalid activity cursor',
    );
    expect(() => service.fund('alice', '1', 'funding-page-exhausted')).toThrow(
      'allowance exhausted',
    );
  });
});

describe('T12/T13/T16 synthetic asynchronous outcomes', () => {
  it.each(['confirmed', 'review', 'blocked', 'failed', 'unknown'] as const)(
    'never treats %s as a different outcome',
    (scenario) => {
      let time = Date.now();
      const service = new PreviewService(() => time);
      const review = service.review('alice', {
        recipient: 'bob',
        amount: '1',
        scenario,
      });
      const op = service.authorize(
        'alice',
        { reviewId: review.id, digest: review.digest },
        'scenario-key-long',
      );
      expect(op.status).toBe('pending');
      time += 501;
      expect(service.detail('alice', op.id).status).toBe(scenario);
      expect(service.wallet('bob').balance).toBe(
        scenario === 'confirmed' ? '26.000000' : '25.000000',
      );
    },
  );
});
describe('T18/T22 configuration isolation', () => {
  it('defaults to preview and refuses injected credentials or production', () => {
    expect(loadConfig({}).mode).toBe('preview');
    expect(() => loadConfig({ XKOVA_API_KEY: 'example' })).toThrow(
      'Preview refuses',
    );
    expect(() => loadConfig({ APP_MODE: 'production' })).toThrow();
    expect(() =>
      loadConfig({ APP_MODE: 'sandbox', XKOVA_API_KEY: 'xkv_live_fixture' }),
    ).toThrow('sandbox API keys');
    expect(() =>
      loadConfig({
        APP_MODE: 'sandbox',
        XKOVA_API_URL: 'https://api.xkova.com',
      }),
    ).toThrow('sandbox URL');
    expect(() => loadConfig({ APP_MODE: 'sandbox' })).toThrow(
      'member-enrollment',
    );
    expect(() =>
      loadConfig({ APP_ORIGIN: 'https://localhost:3443/path' }),
    ).toThrow('exact HTTPS');
  });
});
describe('T19 authenticated encryption and rotation', () => {
  it('detects tampering, wrong binding, missing keys; re-encrypts with a new active key', () => {
    const oldKey = randomBytes(32),
      newKey = randomBytes(32);
    const old = new RecordCipher('old', new Map([['old', oldKey]]));
    const rotated = new RecordCipher(
      'new',
      new Map([
        ['old', oldKey],
        ['new', newKey],
      ]),
    );
    const record = old.encrypt(
      { refreshToken: 'synthetic-confidential' },
      'sessions/alice',
    );
    expect(JSON.stringify(record)).not.toContain('synthetic-confidential');
    expect(() => rotated.decrypt(record, 'sessions/bob')).toThrow();
    expect(() =>
      rotated.decrypt(
        { ...record, tag: randomBytes(16).toString('base64') },
        'sessions/alice',
      ),
    ).toThrow();
    const next = rotated.encrypt(
      rotated.decrypt(record, 'sessions/alice'),
      'sessions/alice',
    );
    expect(next.keyId).toBe('new');
    expect(() =>
      new RecordCipher('new', new Map([['new', newKey]])).decrypt(
        record,
        'sessions/alice',
      ),
    ).toThrow('unavailable');
  });
});
