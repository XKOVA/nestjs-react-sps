import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  MUTATION_TIMEOUT_MS,
  READ_TIMEOUT_MS,
  RequestFailure,
  RequestInterrupted,
  request,
} from '../../apps/web/src/api/client.js';
import {
  isInterruptedMutation,
  isSessionEnded,
  walletActionApplied,
} from '../../apps/web/src/app/mutation-recovery.js';

const ok = z.object({ ok: z.literal(true) });
/** Never settles unless the request signal aborts, like a slow upstream. */
function hangingFetch() {
  return vi.fn(
    (_input: unknown, init?: RequestInit) =>
      new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(new DOMException('aborted', 'AbortError')),
        );
      }),
  );
}

describe('sandbox web client budgets and failure types', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('gives mutations a long budget and reports an interrupted outcome, not a plain failure', async () => {
    expect(MUTATION_TIMEOUT_MS).toBeGreaterThanOrEqual(60_000);
    vi.stubGlobal('fetch', hangingFetch());
    const pending = request('/live/reviews/x/prepare', ok, { body: {} });
    const settled = vi.fn();
    pending.then(settled, settled);
    await vi.advanceTimersByTimeAsync(30_500);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(MUTATION_TIMEOUT_MS);
    const error = await pending.catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(RequestInterrupted);
    expect(error).toMatchObject({ mutation: true, reason: 'timeout' });
    expect(isInterruptedMutation(error)).toBe(true);
  });

  it('bounds reads and maps a dropped connection to an interruption', async () => {
    vi.stubGlobal('fetch', hangingFetch());
    const read = request('/live/workspace', ok).catch((reason) => reason);
    await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS + 1);
    const timedOut = await read;
    expect(timedOut).toMatchObject({ mutation: false, reason: 'timeout' });
    expect(isInterruptedMutation(timedOut)).toBe(false);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );
    const dropped = await request('/live/funding', ok, {
      body: {},
    }).catch((reason) => reason);
    expect(dropped).toBeInstanceOf(RequestInterrupted);
    expect(dropped).toMatchObject({ mutation: true, reason: 'network' });
  });

  it('keeps an external abort as an abort', async () => {
    vi.stubGlobal('fetch', hangingFetch());
    const controller = new AbortController();
    const read = request('/live/catalog', ok, {
      signal: controller.signal,
    }).catch((reason) => reason);
    controller.abort();
    const error = await read;
    expect(error).not.toBeInstanceOf(RequestInterrupted);
    expect((error as Error).name).toBe('AbortError');
  });

  it('exposes status, code and Retry-After on server failures with the same message format', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json(
          {
            code: 'UPSTREAM_UNAVAILABLE',
            message:
              'This information is temporarily unavailable. Wait before refreshing.',
            requestId: 'req-1',
          },
          { status: 503, headers: { 'Retry-After': '3' } },
        ),
      ),
    );
    const error = await request('/live/workspace', ok).catch(
      (reason) => reason,
    );
    expect(error).toBeInstanceOf(RequestFailure);
    expect(error).toMatchObject({
      status: 503,
      code: 'UPSTREAM_UNAVAILABLE',
      retryAfterMs: 3000,
      message:
        'This information is temporarily unavailable. Wait before refreshing. (req-1)',
    });
    expect(isSessionEnded(error)).toBe(false);
    expect(
      isSessionEnded(
        new RequestFailure('Your session ended. (r)', {
          status: 401,
          code: 'SESSION_ENDED',
        }),
      ),
    ).toBe(true);
  });
});

describe('wallet mutation outcome reconciliation', () => {
  it('recognizes applied consents, review, payment creation, funding and cancellation from the re-read state', () => {
    expect(
      walletActionApplied('consents', {
        workspace: { consentsCurrent: false },
      }),
    ).toBe(false);
    expect(
      walletActionApplied('consents', { workspace: { consentsCurrent: true } }),
    ).toBe(true);
    expect(walletActionApplied('review', {})).toBe(false);
    expect(
      walletActionApplied('review', { review: { payment: null } as never }),
    ).toBe(true);
    expect(
      walletActionApplied('prepare', { review: { payment: null } as never }),
    ).toBe(false);
    expect(
      walletActionApplied('prepare', {
        review: { payment: { id: 'p' } } as never,
      }),
    ).toBe(true);
    // A retained funding request with no authoritative resource is not proof of acceptance.
    expect(
      walletActionApplied('funding', {
        funding: { id: null, state: 'unknown' },
      }),
    ).toBe(false);
    expect(
      walletActionApplied('funding', {
        funding: { id: 'f', state: 'pending' },
      }),
    ).toBe(true);
    expect(
      walletActionApplied('cancel', { payment: { status: 'pending_sign' } }),
    ).toBe(false);
    expect(
      walletActionApplied('cancel', { payment: { status: 'cancelled' } }),
    ).toBe(true);
  });
});
