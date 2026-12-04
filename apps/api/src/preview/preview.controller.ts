import {
  Body,
  Controller,
  Get,
  Headers,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
type BodySchema = Extract<
  Parameters<typeof ApiBody>[0],
  { schema: unknown }
>['schema'];
import type { Request, Response } from 'express';
import { z } from 'zod';
import {
  authorizeSchema,
  fundingSchema,
  loginSchema,
  reviewSchema,
} from '@starter/contracts';
import { PreviewService } from './preview.service.js';
import { SessionService } from '../auth/session.service.js';

/** Local application routes. This controller is registered only by the preview composition root. */
@ApiTags('Synthetic preview')
@Controller('api')
export class PreviewController {
  constructor(
    @Inject(PreviewService) private readonly preview: PreviewService,
    @Inject(SessionService) private readonly sessions: SessionService,
  ) {}

  /** Explicit mode selection prevents a failed sandbox request from falling back to preview. */
  @Get('runtime')
  runtime() {
    return { mode: 'preview' as const, starter: 'sps' as const };
  }

  /** Reads only safe preview identity and CSRF state. */
  @Get('auth/session')
  @ApiOperation({ summary: 'Read safe preview session and CSRF projection' })
  session(@Req() req: Request) {
    return this.sessions.projection(req.headers.cookie);
  }

  /** Rotates the synthetic browser session after strict actor validation. */
  @Post('preview/login')
  @ApiBody({
    schema: z.toJSONSchema(loginSchema, {
      target: 'openapi-3.0',
    }) as BodySchema,
  })
  @ApiOperation({
    summary: 'Select a synthetic preview actor; this is not SSO',
  })
  login(
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader(
      'Set-Cookie',
      this.sessions.login(loginSchema.parse(body).actor, req.headers.cookie),
    );
    return { ok: true };
  }

  /** Revokes this exact fixture session after server-side CSRF validation. */
  @Post('auth/logout')
  logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.sessions.actor(req);
    res.setHeader('Set-Cookie', this.sessions.logout(req.headers.cookie));
    return { ok: true };
  }

  /** Resolves wallet ownership solely from the opaque server session. */
  @Get('wallets')
  wallet(@Req() req: Request) {
    return this.preview.wallet(this.sessions.actor(req));
  }

  /** Creates one capped synthetic funding operation per member/idempotency key. */
  @Post('funding')
  @ApiBody({
    schema: z.toJSONSchema(fundingSchema, {
      target: 'openapi-3.0',
    }) as BodySchema,
  })
  funding(
    @Req() req: Request,
    @Body() body: unknown,
    @Headers('idempotency-key') key: string,
  ) {
    return this.preview.fund(
      this.sessions.actor(req),
      fundingSchema.parse(body).amount,
      key ?? '',
    );
  }

  /** Freezes the current member’s exact payment intent; grants no signing authority. */
  @Post('payments/review')
  @ApiBody({
    schema: z.toJSONSchema(reviewSchema, {
      target: 'openapi-3.0',
    }) as BodySchema,
  })
  review(@Req() req: Request, @Body() body: unknown) {
    return this.preview.review(
      this.sessions.actor(req),
      reviewSchema.parse(body),
    );
  }

  /** Simulates only the unchanged owned review; never issues provider proof or a real signature. */
  @Post('preview/authorize')
  @ApiBody({
    schema: z.toJSONSchema(authorizeSchema, {
      target: 'openapi-3.0',
    }) as BodySchema,
  })
  @ApiOperation({
    summary:
      'Simulate authorization of a frozen review; no real proof or signature',
  })
  authorize(
    @Req() req: Request,
    @Body() body: unknown,
    @Headers('idempotency-key') key: string,
  ) {
    return this.preview.authorize(
      this.sessions.actor(req),
      authorizeSchema.parse(body),
      key ?? '',
    );
  }

  /** Paginates authorized member activity; a cursor never grants resource access. */
  @Get('activity')
  activity(@Req() req: Request, @Query('cursor') cursor?: string) {
    return this.preview.activity(
      this.sessions.actor(req),
      cursor ? z.uuid().parse(cursor) : undefined,
    );
  }

  /** Authorizes resource ownership before returning a safe operation projection. */
  @Get('operations/:id')
  operation(@Req() req: Request, @Param('id') id: string) {
    return this.preview.detail(this.sessions.actor(req), z.uuid().parse(id));
  }
}
