import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import {
  Controller,
  Get,
  HttpException,
  Module,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import {
  json,
  raw,
  static as serveStatic,
  type Request,
  type Response,
  type NextFunction,
} from 'express';
import helmet from 'helmet';
import pg from 'pg';
import { z } from 'zod';
import {
  assertXKOVAMemberRequestOrigin,
  type XKOVAMemberResources,
} from '@xkova/sdk/member-bff';
import { SandboxEvents } from './events.js';
import { SandboxProduct } from './product.js';
import { actionReferenceSchema } from '@starter/contracts';
import { ownedChainReadiness } from './readiness.js';
import { SandboxMemberAuth } from './member-auth.js';
import { originalWebhookRequest } from '../webhooks/request.js';
import { createSandboxLifecycle } from './lifecycle.js';
import { SandboxErrors, trackClientAbort } from './errors.js';
import type { SandboxSettings } from './config.js';

const empty = z.object({}).strict();
const walletId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
type MemberWallet = Awaited<
  ReturnType<XKOVAMemberResources['self']['wallets']>
>['data'][number];
/** Apply the same ownership check to list and readiness routes before projecting any wallet fields. */
function ownedWallets(wallets: MemberWallet[], accountHolderId: string) {
  if (wallets.some((wallet) => wallet.account_holder_id !== accountHolderId))
    throw new HttpException('Wallet ownership rejected', 403);
  return wallets.map((wallet) => ({
    id: wallet.id,
    address: wallet.address,
    chainId: String(wallet.chain_id),
    state: wallet.state,
    monitoringStatus: wallet.monitoring_status,
  }));
}
/** Creates a real sandbox BFF with no fixture routes or preview service instance. PostgreSQL must already be migrated. */
export async function createSandboxApp(
  settings: SandboxSettings,
  httpsOptions: { key: Buffer; cert: Buffer } | undefined,
  options: { fetchImpl?: typeof fetch } = {},
) {
  const pool = new pg.Pool({
    connectionString: settings.databaseUrl,
    max: 8,
    connectionTimeoutMillis: 5000,
    statement_timeout: 10000,
  });
  const auth = new SandboxMemberAuth(settings, pool, options.fetchImpl);
  const events = settings.webhookSecret
    ? new SandboxEvents(settings, pool, options.fetchImpl)
    : undefined;
  const lifecycle = createSandboxLifecycle({
    worker: events,
    closePool: () => pool.end(),
    intervalMs: 5000,
  });
  try {
    await events?.initialize();
    await pool.query('SELECT namespace FROM helper_records LIMIT 0');
    await auth.initialize();
  } catch {
    await lifecycle.drain();
    throw new Error(
      'Sandbox registration or persistence preflight failed; check the private configuration and migrations',
    );
  }

  const product = new SandboxProduct(auth, settings, pool, options.fetchImpl);
  @Controller('api')
  class SandboxController {
    @Get('runtime')
    runtime() {
      return {
        mode: 'sandbox',
        starter: settings.starter,
        providers: settings.providers.map((provider) => provider.id),
        identity: 'member',
        apiOrigin: settings.apiUrl,
        workspaceId: settings.workspaceId,
        staffIntegration: 'unavailable-public-contract',
        realSigning: 'not-certified',
      };
    }
    @Get('live/session')
    session(@Req() request: Request) {
      empty.parse(request.query);
      return auth.projection(request.headers.cookie);
    }
    @Post('auth/:provider/start')
    async begin(
      @Param('provider') provider: string,
      @Req() request: Request,
      @Res() response: Response,
    ) {
      empty.parse(request.body ?? {});
      const start = await auth.begin(provider, request.headers.cookie);
      response.setHeader('Set-Cookie', start.cookie);
      response.json({ authorizationUrl: start.url });
    }
    @Get('auth/:provider/callback')
    async callback(
      @Param('provider') provider: string,
      @Req() request: Request,
      @Res() response: Response,
    ) {
      const returned = await auth.completeCallback(
        provider,
        new URL(request.originalUrl, settings.origin).href,
        request.headers.cookie,
      );
      if (returned.kind === 'action') {
        if (returned.result.cookie)
          response.setHeader('Set-Cookie', returned.result.cookie);
        response.redirect(303, returned.result.url);
        return;
      }
      const result = returned.result;
      if (result.cookie)
        response.setHeader(
          'Set-Cookie',
          result.complete ? [result.cookie, result.clearedFlow] : result.cookie,
        );
      response.redirect(
        303,
        result.complete
          ? '/'
          : `/?auth=${result.recoverable ? 'recoverable' : 'failed'}&provider=${encodeURIComponent(provider)}`,
      );
    }
    @Post('auth/:provider/retry')
    async retry(
      @Param('provider') provider: string,
      @Req() request: Request,
      @Res() response: Response,
    ) {
      empty.parse(request.body ?? {});
      const result = await auth.retry(provider, request.headers.cookie);
      if (result.cookie)
        response.setHeader(
          'Set-Cookie',
          result.complete ? [result.cookie, result.clearedFlow] : result.cookie,
        );
      response
        .status(result.complete ? 200 : 503)
        .json({ complete: result.complete });
    }
    @Post('live/session/refresh')
    refresh(@Req() request: Request) {
      empty.parse(request.body ?? {});
      return auth.refresh(request);
    }
    @Post('live/logout')
    async logout(@Req() request: Request, @Res() response: Response) {
      empty.parse(request.body ?? {});
      const cookie = await auth.logout(request);
      response.setHeader('Set-Cookie', [
        cookie,
        ...settings.providers.map((provider) => auth.clearFlow(provider.id)),
      ]);
      response.json({ ok: true });
    }
    @Get('live/profile')
    async profile(@Req() request: Request) {
      empty.parse(request.query);
      const resolved = await auth.require(request);
      const profile = await resolved.resources.self.profile();
      if (profile.id !== resolved.session.accountHolderId)
        throw new HttpException('Member binding rejected', 403);
      return {
        accountHolderId: profile.id,
        state: profile.state,
        merchantRole: profile.merchant_role_state ?? 'none',
      };
    }
    @Get('live/wallets')
    async wallets(@Req() request: Request) {
      empty.parse(request.query);
      const resolved = await auth.require(request);
      const wallets = await resolved.resources.self.wallets();
      return {
        wallets: ownedWallets(wallets.data, resolved.session.accountHolderId),
      };
    }
    @Get('live/wallets/:id')
    async wallet(@Param('id') id: string, @Req() request: Request) {
      walletId.parse(id);
      const list = await this.wallets(request);
      const wallet = list.wallets.find((wallet) => wallet.id === id);
      if (!wallet) throw new HttpException('Wallet not found', 404);
      return wallet;
    }
    @Get('live/readiness')
    async readiness(@Req() request: Request) {
      empty.parse(request.query);
      const resolved = await auth.require(request);
      const wallet = await resolved.resources.self.walletReadiness();
      return {
        wallet: {
          status: wallet.status,
          wallets: ownedWallets(
            wallet.wallets,
            resolved.session.accountHolderId,
          ),
          // Gate a single-chain action on its own entry; the aggregate lags with any one chain.
          chains: ownedChainReadiness(wallet, resolved.session.accountHolderId),
        },
        action: await resolved.resources.self.actionReadiness(),
      };
    }
    @Post('live/wallets/provision')
    provision(@Req() request: Request) {
      empty.parse(request.body ?? {});
      return auth.ensureWallet(request);
    }
    @Get('live/catalog')
    async catalog(@Req() request: Request) {
      empty.parse(request.query);
      return product.catalog(await auth.require(request));
    }
    @Get('live/workspace')
    workspace(@Req() request: Request) {
      empty.parse(request.query);
      return product.workspace(request);
    }
    @Post('live/consents')
    consent(@Req() request: Request) {
      empty.parse(request.body ?? {});
      return product.consent(request);
    }
    @Post('live/reviews')
    review(@Req() request: Request) {
      return product.review(request, request.body);
    }
    @Get('live/reviews/:reference')
    reviewRead(@Param('reference') reference: string, @Req() request: Request) {
      empty.parse(request.query);
      actionReferenceSchema.parse(reference);
      return product.readReview(request, reference);
    }
    @Post('live/reviews/:reference/prepare')
    prepare(@Param('reference') reference: string, @Req() request: Request) {
      actionReferenceSchema.parse(reference);
      const body = z
        .object({ digest: z.string().regex(/^[a-f0-9]{64}$/) })
        .strict()
        .parse(request.body);
      return product.prepare(request, reference, body.digest);
    }
    @Post('live/reviews/:reference/authorize')
    async authorize(
      @Param('reference') reference: string,
      @Req() request: Request,
      @Res() response: Response,
    ) {
      actionReferenceSchema.parse(reference);
      const body = z
        .object({
          digest: z.string().regex(/^[a-f0-9]{64}$/),
          paymentDigest: z.string().regex(/^[a-f0-9]{64}$/),
        })
        .strict()
        .parse(request.body);
      const result = await product.authorize(
        request,
        reference,
        body.digest,
        body.paymentDigest,
      );
      response.setHeader('Set-Cookie', result.cookie);
      response.status(200).json({
        authorizationUrl: result.authorizationUrl,
        expiresAt: result.expiresAt,
      });
    }
    @Get('actions/:provider/callback')
    async actionCallback(
      @Param('provider') provider: string,
      @Req() request: Request,
      @Res() response: Response,
    ) {
      const result = await auth.completeAction(
        provider,
        new URL(request.originalUrl, settings.origin).href,
        request.headers.cookie,
      );
      if (result.cookie) response.setHeader('Set-Cookie', result.cookie);
      response.redirect(303, result.url);
    }
    @Post('live/reviews/:reference/recover-authorization')
    async actionRetry(
      @Param('reference') reference: string,
      @Req() request: Request,
      @Res() response: Response,
    ) {
      actionReferenceSchema.parse(reference);
      empty.parse(request.body ?? {});
      const resolved = await auth.require(request, true);
      const result = await auth.retryAction(
        resolved.session.applicationData.provider,
        reference,
        request.headers.cookie,
      );
      if (result.cookie) response.setHeader('Set-Cookie', result.cookie);
      response.status(200).json({
        authorizationUrl: new URL(result.url, settings.origin).href,
      });
    }
    @Get('live/payments/:id')
    payment(@Param('id') id: string, @Req() request: Request) {
      empty.parse(request.query);
      walletId.parse(id);
      return product.payment(request, id);
    }
    @Post('live/payments/:id/cancel')
    cancel(@Param('id') id: string, @Req() request: Request) {
      empty.parse(request.body ?? {});
      walletId.parse(id);
      return product.cancel(request, id);
    }
    @Post('live/funding')
    fund(@Req() request: Request) {
      return product.fund(request, request.body);
    }
    @Post('live/funding/:reference/recover')
    recoverFunding(
      @Param('reference') reference: string,
      @Req() request: Request,
    ) {
      empty.parse(request.body ?? {});
      z.uuid().parse(reference);
      return product.retryFunding(request, reference);
    }
    @Get('live/funding/:reference')
    funding(@Param('reference') reference: string, @Req() request: Request) {
      empty.parse(request.query);
      z.uuid().parse(reference);
      return product.funding(request, reference);
    }
    @Get('live/balances')
    async balances(@Req() request: Request) {
      empty.parse(request.query);
      const resolved = await auth.require(request);
      return resolved.resources.self.balance();
    }
    @Get('live/activity')
    async activity(@Req() request: Request) {
      const query = z
        .object({ cursor: z.string().min(1).max(2048).optional() })
        .strict()
        .parse(request.query);
      return product.activity(request, query.cursor);
    }
  }
  @Module({
    controllers: [SandboxController],
    providers: [{ provide: 'sandbox-lifecycle', useValue: lifecycle }],
  })
  class SandboxModule {}
  let app: NestExpressApplication;
  try {
    app = await NestFactory.create<NestExpressApplication>(SandboxModule, {
      logger: false,
      bodyParser: false,
      httpsOptions,
    });
  } catch {
    await lifecycle.drain();
    throw new Error('Sandbox HTTP initialization failed');
  }
  app.disable('x-powered-by');
  app.use(
    helmet({
      referrerPolicy: { policy: 'no-referrer' },
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'"],
          connectSrc: ["'self'"],
          frameSrc: ["'none'"],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
        },
      },
    }),
  );
  // This narrow raw-body ingress authenticates with the endpoint signature, not a member cookie/Origin exception elsewhere.
  app.use(
    '/api/webhooks/xkova',
    raw({ type: 'application/json', limit: '64kb', inflate: false }),
    async (request: Request, response: Response) => {
      response.setHeader('Cache-Control', 'no-store');
      if (request.method !== 'POST' || request.path !== '/' || !events) {
        response.status(404).json({
          code: 'NOT_FOUND',
          message: 'Webhook ingress is unavailable',
          requestId: randomUUID(),
        });
        return;
      }
      try {
        if (!Buffer.isBuffer(request.body))
          throw new Error('Raw JSON required');
        const original = originalWebhookRequest(request);
        await events.receive(
          original.bytes,
          original.signature,
          original.headers,
        );
        response.status(202).json({ accepted: true });
      } catch {
        response.status(400).json({
          code: 'WEBHOOK_REJECTED',
          message: 'Webhook signature or event contract rejected',
          requestId: randomUUID(),
        });
      }
    },
  );
  app.use((request: Request, response: Response, next: () => void) => {
    response.setHeader('X-Request-Id', randomUUID());
    trackClientAbort(request, response);
    if (request.path.startsWith('/api'))
      response.setHeader('Cache-Control', 'no-store');
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method)) {
      try {
        assertXKOVAMemberRequestOrigin(request.get('Origin') ?? null, [
          settings.origin,
        ]);
      } catch {
        response.status(403).json({
          code: 'ORIGIN_REJECTED',
          message: 'Use the configured application origin',
          requestId: response.getHeader('X-Request-Id'),
        });
        return;
      }
    }
    next();
  });
  app.use(json({ limit: '16kb' }));
  app.use(
    (
      error: unknown,
      _request: Request,
      response: Response,
      next: NextFunction,
    ) => {
      if (!error) {
        next();
        return;
      }
      const status = (error as { status?: number }).status === 413 ? 413 : 400;
      response.status(status).json({
        code: `HTTP_${status}`,
        message:
          status === 413 ? 'Request body too large' : 'Invalid JSON body',
        requestId: response.getHeader('X-Request-Id'),
      });
    },
  );
  app.useGlobalFilters(
    new SandboxErrors(undefined, (cookie) => auth.endSession(cookie)),
  );
  const server = app.getHttpAdapter().getInstance();
  server.get('/health/live', (_request: Request, response: Response) =>
    response.json({ status: 'ok', mode: 'sandbox' }),
  );
  server.get('/health/ready', async (_request: Request, response: Response) => {
    try {
      await pool.query('SELECT 1');
      response.json({
        status: 'ok',
        mode: 'sandbox',
        persistence: 'postgresql',
      });
    } catch {
      response.status(503).json({ status: 'unavailable', mode: 'sandbox' });
    }
  });
  const webRoot = resolve('apps/web/dist');
  server.get('/index.html', (_request: Request, response: Response) =>
    response.redirect(303, '/'),
  );
  app.use(serveStatic(webRoot, { index: false }));
  server.get('/', (_request: Request, response: Response) =>
    response.sendFile(resolve(webRoot, 'sandbox.html')),
  );
  app.close = lifecycle.wrapClose(app.close.bind(app));
  app.enableShutdownHooks();
  await lifecycle.initialize(
    () => app.init(),
    () => app.close(),
  );
  return app;
}
