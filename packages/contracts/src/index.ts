import { z } from 'zod';

/** Preview identities are synthetic aliases, never external provider subjects. */
export const actorSchema = z.enum(['alice', 'bob']);
export type Actor = z.infer<typeof actorSchema>;
/** Strict schemas reject browser-selected authority and unexpected fields. */
export const loginSchema = z.object({ actor: actorSchema }).strict();
/** Decimal text is converted to catalog base units by the server. */
export const amountSchema = z.string().regex(/^(0|[1-9]\d{0,12})(\.\d{1,6})?$/);
export const fundingSchema = z.object({ amount: amountSchema }).strict();
/** Outcomes are fixture controls available only in the isolated preview. */
export const scenarioSchema = z.enum([
  'confirmed',
  'review',
  'blocked',
  'failed',
  'unknown',
]);
export const reviewSchema = z
  .object({
    recipient: actorSchema,
    amount: amountSchema,
    scenario: scenarioSchema,
  })
  .strict();
export const authorizeSchema = z
  .object({ reviewId: z.uuid(), digest: z.string().regex(/^[a-f0-9]{64}$/) })
  .strict();
export const operationSchema = z.object({
  id: z.uuid(),
  kind: z.enum(['funding', 'payment']),
  amount: z.string(),
  fee: z.string(),
  sender: actorSchema,
  recipient: actorSchema,
  status: z.enum([
    'pending',
    'confirmed',
    'review',
    'blocked',
    'failed',
    'unknown',
  ]),
  createdAt: z.string(),
  updatedAt: z.string(),
  note: z.string(),
});
export type Operation = z.infer<typeof operationSchema>;
export const paymentReviewSchema = z.object({
  id: z.uuid(),
  digest: z.string(),
  amount: z.string(),
  fee: z.string(),
  total: z.string(),
  recipient: actorSchema,
  expiresAt: z.string(),
  scenario: scenarioSchema,
  asset: z.literal('DEMO_USDC'),
  network: z.literal('Preview network'),
});
export type PaymentReview = z.infer<typeof paymentReviewSchema>;
export const sessionSchema = z.discriminatedUnion('signedIn', [
  z.object({ signedIn: z.literal(false) }),
  z.object({
    signedIn: z.literal(true),
    actor: actorSchema,
    displayName: z.string(),
    csrf: z.string(),
    expiresAt: z.string(),
    mode: z.literal('preview'),
  }),
]);
export type Session = z.infer<typeof sessionSchema>;
export const walletSchema = z.object({
  owner: actorSchema,
  address: z.string(),
  network: z.literal('Preview network'),
  asset: z.literal('DEMO_USDC'),
  decimals: z.literal(6),
  balance: z.string(),
  available: z.string(),
  readiness: z.literal('synthetic_ready'),
});
export type Wallet = z.infer<typeof walletSchema>;
export const activitySchema = z.object({
  items: z.array(operationSchema),
  nextCursor: z.string().nullable(),
});
export const errorSchema = z.object({
  code: z.string(),
  message: z.string(),
  requestId: z.string(),
});

/**
 * Member identity provider slots. `auth0` and `cognito` are the tested providers; `oidc` is one slot for any
 * other OpenID Connect provider that meets the same checks (see docs/providers/oidc.md). Not tested.
 */
export const memberProviderIdSchema = z.enum(['auth0', 'cognito', 'oidc']);
export type MemberProviderId = z.infer<typeof memberProviderIdSchema>;

/** Runtime mode is authoritative; unknown/error responses must never choose preview. */
export const runtimeSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('preview'), starter: z.literal('sps') }).strict(),
  z
    .object({
      mode: z.literal('sandbox'),
      starter: z.literal('sps'),
      providers: z.array(memberProviderIdSchema).min(1).max(3),
      identity: z.literal('member'),
      /** Exact HTTPS origin the server validated at startup; the browser trusts the server's allowlist. */
      apiOrigin: z.url().refine((value) => {
        const url = new URL(value);
        return url.protocol === 'https:' && url.origin === value;
      }, 'Expected an exact HTTPS origin'),
      workspaceId: z.uuid(),
      staffIntegration: z.literal('unavailable-public-contract'),
      realSigning: z.literal('not-certified'),
    })
    .strict(),
]);
export type Runtime = z.infer<typeof runtimeSchema>;
/** Only safe member state and a CSRF token cross this boundary; the application credential is an HttpOnly cookie. */
export const liveSessionSchema = z.discriminatedUnion('signedIn', [
  z.object({ signedIn: z.literal(false) }).strict(),
  z
    .object({
      signedIn: z.literal(true),
      provider: memberProviderIdSchema,
      accountHolderId: z.string().min(1).max(128),
      expiresAt: z.iso.datetime(),
      csrf: z.string().min(20),
      authority: z.literal('member'),
    })
    .strict(),
]);
export type LiveSession = z.infer<typeof liveSessionSchema>;
export const liveProfileSchema = z
  .object({
    accountHolderId: z.string().min(1).max(128),
    state: z.string().min(1).max(100),
    merchantRole: z.string().min(1).max(100),
  })
  .strict();
export const liveWalletSchema = z
  .object({
    id: z.string().min(1).max(128),
    address: z.string().max(256),
    chainId: z.string().min(1).max(100),
    state: z.enum(['active', 'decommissioned']),
    monitoringStatus: z.enum([
      'pending_live',
      'catching_up',
      'ready',
      'halted',
    ]),
  })
  .strict();
export const liveWalletsSchema = z
  .object({ wallets: z.array(liveWalletSchema) })
  .strict();

export * from './sandbox.js';
