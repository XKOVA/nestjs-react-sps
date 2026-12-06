import { describe, expect, it } from 'vitest';
import { EventEmitter } from 'node:events';
import pg from 'pg';
import type { Request, Response } from 'express';
import { HttpException, type ArgumentsHost } from '@nestjs/common';
import { ZodError } from 'zod';
import { XKOVAApiError } from '@xkova/sdk';
import { XKOVAMemberIntentError } from '@xkova/sdk/member-bff';
import {
  SandboxErrors,
  LOCAL_FAILURE_MESSAGE,
  MemberSessionEndedError,
  SESSION_ENDED_MESSAGE,
  UPSTREAM_FAILURE_MESSAGE,
  UPSTREAM_UNAVAILABLE_MESSAGE,
  isClientAborted,
  trackClientAbort,
} from '../../apps/api/src/sandbox/errors.js';
import {
  KeyedMutex,
  LocalLockTimeoutError,
} from '../../apps/api/src/persistence/local-lock.js';

function run(
  error: unknown,
  endSession?: (cookie: string | undefined) => Promise<string | undefined>,
  requestOverrides: Record<string, unknown> = {},
) {
  const lines: string[] = [];
  const result: {
    status?: number;
    body?: Record<string, unknown>;
    headers: Record<string, string>;
  } = { headers: { 'X-Request-Id': 'req-1' } };
  const response = {
    getHeader: (name: string) => result.headers[name],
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
    method: 'GET',
    baseUrl: '',
    path: '/api/live/payments/secret-looking-id',
    route: { path: '/api/live/payments/:id' },
    headers: { cookie: '__Host-sps-sandbox=opaque-reference' },
    ...requestOverrides,
  };
  const host = {
    switchToHttp: () => ({
      getResponse: () => response,
      getRequest: () => request,
    }),
  } as unknown as ArgumentsHost;
  const done = new SandboxErrors((line) => lines.push(line), endSession).catch(
    error,
    host,
  );
  // The same object, so status and body written after an awaited session end are visible.
  return Object.assign(result, {
    done,
    lines: lines.map((line) => JSON.parse(line)),
  });
}

describe('sandbox error mapping and request logging', () => {
  it('maps pool connect, lock and statement timeouts to a retryable local 503', () => {
    const lock = new pg.DatabaseError(
      'canceling statement due to lock timeout',
      0,
      'error',
    );
    lock.code = '55P03';
    const statement = new pg.DatabaseError(
      'canceling statement due to statement timeout',
      0,
      'error',
    );
    statement.code = '57014';
    for (const [error, code] of [
      [
        new Error('timeout exceeded when trying to connect'),
        'pool_connect_timeout',
      ],
      [lock, '55P03'],
      [statement, '57014'],
      [new LocalLockTimeoutError(), 'local_lock_timeout'],
    ] as const) {
      const result = run(error);
      expect(result.status).toBe(503);
      expect(result.body).toMatchObject({
        code: 'LOCAL_STATE_BUSY',
        message: LOCAL_FAILURE_MESSAGE,
        requestId: 'req-1',
      });
      expect(result.headers['Retry-After']).toBe('2');
      expect(result.lines).toEqual([
        expect.objectContaining({
          event: 'request_failed',
          route: '/api/live/payments/:id',
          status: 503,
          failure: 'local',
          code,
          requestId: 'req-1',
        }),
      ]);
    }
  });
  it('keeps the upstream 502 for upstream failures and logs only the safe code and correlation id', () => {
    const result = run(
      new XKOVAApiError({
        code: 'internal_error',
        message: 'private upstream detail',
        status: 500,
        correlationId: 'corr-123',
      }),
    );
    expect(result.status).toBe(502);
    expect(result.body).toMatchObject({
      code: 'HTTP_502',
      message: UPSTREAM_FAILURE_MESSAGE,
    });
    expect(result.headers['Retry-After']).toBeUndefined();
    expect(result.lines).toEqual([
      {
        event: 'request_failed',
        method: 'GET',
        route: '/api/live/payments/:id',
        status: 502,
        failure: 'upstream',
        errorClass: 'XKOVAApiError',
        code: 'internal_error',
        upstreamStatus: 500,
        correlationId: 'corr-123',
        requestId: 'req-1',
      },
    ]);
    expect(JSON.stringify(result.lines)).not.toMatch(
      /private upstream detail|opaque-reference|secret-looking-id/,
    );
    const other = run(new Error('Cannot replace a missing helper record'));
    expect(other.status).toBe(502);
    expect(other.lines[0]).toMatchObject({ errorClass: 'Error' });
    expect(JSON.stringify(other.lines)).not.toContain('missing helper record');
  });
  it('keeps HTTP, validation and SDK action-intent statuses unchanged and logs them as request failures', () => {
    const http = run(new HttpException('Payment not found', 404));
    expect(http.status).toBe(404);
    expect(http.body).toMatchObject({
      code: 'HTTP_404',
      message: 'Payment not found',
    });
    expect(http.lines[0]).toMatchObject({ status: 404, failure: 'request' });
    const validation = run(new ZodError([]));
    expect(validation.status).toBe(400);
    expect(validation.body).toMatchObject({
      message: 'Unexpected request fields',
    });
    const intent = run(
      new XKOVAMemberIntentError('action_intent_conflict', 409),
    );
    expect(intent.status).toBe(409);
    expect(intent.body).toMatchObject({ code: 'HTTP_409' });
    expect(intent.headers['Retry-After']).toBeUndefined();
    expect(intent.lines[0]).toMatchObject({
      status: 409,
      failure: 'request',
      code: 'action_intent_conflict',
    });
  });
  it('maps an upstream member-session rejection to 401 SESSION_ENDED and ends the local session', async () => {
    const cookies: (string | undefined)[] = [];
    const result = run(
      new XKOVAApiError({
        code: 'member_auth_session_revoked',
        message: 'private upstream detail',
        status: 401,
        correlationId: 'corr-401',
      }),
      async (cookie) => {
        cookies.push(cookie);
        return '__Host-sps-sandbox=; Max-Age=0';
      },
    );
    await result.done;
    expect(cookies).toEqual(['__Host-sps-sandbox=opaque-reference']);
    expect(result.status).toBe(401);
    expect(result.body).toMatchObject({
      code: 'SESSION_ENDED',
      message: SESSION_ENDED_MESSAGE,
    });
    expect(result.headers['Set-Cookie']).toMatch(/Max-Age=0/);
    expect(result.lines[0]).toMatchObject({
      status: 401,
      failure: 'session',
      code: 'member_auth_session_revoked',
    });
    expect(JSON.stringify(result.body)).not.toMatch(
      /private upstream detail|member_auth/,
    );
    // An SDK action-intent error keeps its published status even when it is a 401.
    const intent = run(
      new XKOVAMemberIntentError('action_intent_conflict', 409),
      async () => {
        throw new Error('must not end the session');
      },
    );
    await intent.done;
    expect(intent.status).toBe(409);
  });
  it('passes a platform service_unavailable through as 503 UPSTREAM_UNAVAILABLE with a validated Retry-After', () => {
    const busy = run(
      new XKOVAApiError({
        code: 'service_unavailable',
        message: 'private upstream detail',
        status: 503,
        correlationId: 'corr-503',
        retryAfter: '7',
      }),
    );
    expect(busy.status).toBe(503);
    expect(busy.body).toMatchObject({
      code: 'UPSTREAM_UNAVAILABLE',
      message: UPSTREAM_UNAVAILABLE_MESSAGE,
    });
    expect(busy.headers['Retry-After']).toBe('7');
    const invalid = run(
      new XKOVAApiError({
        code: 'service_unavailable',
        message: 'x',
        status: 503,
        correlationId: 'corr-503',
        retryAfter: 'not-a-delay',
      }),
    );
    expect(invalid.status).toBe(503);
    expect(invalid.headers['Retry-After']).toBeUndefined();
    // Any other upstream 503 is still an unverified upstream outcome.
    const other = run(
      new XKOVAApiError({
        code: 'internal_error',
        message: 'x',
        status: 503,
        correlationId: 'corr-503',
      }),
    );
    expect(other.status).toBe(502);
  });
  it('returns a bounded 409 only for the missing committed fee schedule', () => {
    const error = {
      code: 'conflict_state',
      message: 'private upstream detail',
      status: 409,
      correlationId: 'corr-fees',
    };
    const missing = run(
      new XKOVAApiError({
        ...error,
        details: {
          reason: 'no_committed_fee_schedule',
          workspace_id: 'private-workspace',
        },
      }),
    );
    expect(missing.status).toBe(409);
    expect(missing.body).toEqual({
      code: 'HTTP_409',
      message:
        'Commit a fee schedule in the sandbox Console before making a payment.',
      requestId: 'req-1',
    });
    expect(missing.headers['Retry-After']).toBeUndefined();
    expect(JSON.stringify(missing.lines)).not.toContain('private-workspace');
    expect(run(new XKOVAApiError(error)).status).toBe(502);
    expect(
      run(
        new XKOVAApiError({
          ...error,
          details: { reason: 'another_conflict' },
        }),
      ).status,
    ).toBe(502);
  });

  it('maps a locally detected session end to 401 SESSION_ENDED, not 502, and ends the local session', async () => {
    const ended: (string | undefined)[] = [];
    const result = run(new MemberSessionEndedError(), async (cookie) => {
      ended.push(cookie);
      return '__Host-sps-sandbox=; Max-Age=0';
    });
    await result.done;
    expect(result.status).toBe(401);
    expect(result.body).toMatchObject({
      code: 'SESSION_ENDED',
      message: SESSION_ENDED_MESSAGE,
    });
    expect(result.headers['Set-Cookie']).toMatch(/Max-Age=0/);
    expect(ended).toEqual(['__Host-sps-sandbox=opaque-reference']);
    expect(result.lines[0]).toMatchObject({
      status: 401,
      failure: 'session',
      errorClass: 'MemberSessionEndedError',
      code: 'member_session_ended',
    });
  });
  it('treats a failure after the browser abandoned the request as abandoned, not an upstream 502', () => {
    const upstream = new XKOVAApiError({
      code: 'internal_error',
      message: 'private upstream detail',
      status: 500,
      correlationId: 'corr-abandoned',
    });
    for (const overrides of [
      { socket: { destroyed: true } },
      ((): Record<string, unknown> => {
        // The tracked close event: the response closed before it finished.
        const tracked = {};
        const response = Object.assign(new EventEmitter(), {
          writableFinished: false,
        });
        trackClientAbort(
          tracked as unknown as Request,
          response as unknown as Response,
        );
        response.emit('close');
        return tracked;
      })(),
    ]) {
      const result = run(upstream, undefined, overrides);
      expect(result.status).toBeUndefined();
      expect(result.body).toBeUndefined();
      expect(result.lines).toEqual([
        expect.objectContaining({
          event: 'request_abandoned',
          route: '/api/live/payments/:id',
          failure: 'client_aborted',
          code: 'internal_error',
          requestId: 'req-1',
        }),
      ]);
      expect(JSON.stringify(result.lines)).not.toMatch(
        /502|private upstream detail/,
      );
    }
    // A response that finished normally is not abandoned.
    const finished = {};
    const done = Object.assign(new EventEmitter(), { writableFinished: true });
    trackClientAbort(
      finished as unknown as Request,
      done as unknown as Response,
    );
    done.emit('close');
    expect(isClientAborted(finished as unknown as Request)).toBe(false);
  });
  it('queues same-key work in process and bounds the wait', async () => {
    const mutex = new KeyedMutex(50);
    const order: string[] = [];
    let release!: () => void;
    const first = mutex.run('a', async () => {
      order.push('first');
      await new Promise<void>((resolve) => (release = resolve));
    });
    const timedOut = mutex.run('a', async () => order.push('never'));
    const other = mutex.run('b', async () => order.push('other'));
    await expect(timedOut).rejects.toBeInstanceOf(LocalLockTimeoutError);
    await other;
    const third = mutex.run('a', async () => order.push('third'));
    release();
    await first;
    await third;
    expect(order).toEqual(['first', 'other', 'third']);
  });
});
