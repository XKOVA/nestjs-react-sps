import { z } from 'zod';

/** A review reference is a public locator; the server session remains its authority. */
export const actionReferenceSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const identifier = z.string().min(1).max(128);
const decimal = z.string().regex(/^(0|[1-9]\d{0,18})(\.\d{1,18})?$/);
export const sandboxPaymentInputSchema = z
  .object({
    reference: actionReferenceSchema,
    walletId: identifier,
    assetId: z.uuid(),
    recipientAddress: z.string().regex(/^0x[a-fA-F0-9]{40}$/),
    amount: decimal,
    memo: z.string().max(140),
  })
  .strict();
export const sandboxFundingInputSchema = z
  .object({
    reference: z.uuid(),
    walletId: identifier,
    assetId: z.uuid(),
    amount: decimal,
  })
  .strict();
export const sandboxCatalogSchema = z
  .object({
    assets: z.array(
      z
        .object({
          id: z.uuid(),
          symbol: z.string(),
          name: z.string(),
          chainRef: z.string(),
          chainId: z.string(),
          chainName: z.string(),
          decimals: z.number().int().min(0).max(18),
          funding: z.boolean(),
        })
        .strict(),
    ),
  })
  .strict();
export const sandboxPaymentSchema = z
  .object({
    digest: z.string().regex(/^[a-f0-9]{64}$/),
    id: identifier,
    status: z.string(),
    canonicalStatus: z.enum(['queued', 'pending', 'success', 'failed']),
    amount: decimal,
    netAmount: decimal,
    fee: decimal,
    recipientAddress: z.string(),
    walletId: identifier,
    assetId: z.string(),
    symbol: z.string(),
    chainRef: z.string(),
    transactionHash: z.string().nullable(),
    failureCode: z.string().nullable(),
    /** The platform's human-readable failure text, bounded for display. Never parsed. */
    failureDetail: z.string().max(500).nullable(),
    canContinue: z.boolean(),
    canCancel: z.boolean(),
    recoveryState: z.string(),
  })
  .strict();
export const sandboxReviewSchema = z
  .object({
    reference: actionReferenceSchema,
    digest: z.string(),
    expiresAt: z.iso.datetime(),
    stage: z.enum(['review', 'creating', 'prepared', 'unknown']),
    canPrepare: z.boolean(),
    recoveryNote: z.string(),
    review: z.record(z.string(), z.string()),
    payment: sandboxPaymentSchema.nullable(),
  })
  .strict();
export const sandboxFundingSchema = z
  .object({
    reference: z.uuid(),
    id: identifier.nullable(),
    state: z.string(),
    amount: decimal,
    symbol: z.string(),
    fee: z.string().nullable(),
    stablecoinAmount: z.string().nullable(),
    transactionHash: z
      .string()
      .regex(/^0x[0-9a-f]{64}$/i)
      .nullable(),
    failureCode: z.string().nullable(),
    canRecover: z.boolean(),
    recoveryNote: z.string(),
  })
  .strict();
/**
 * One member wallet's readiness on one chain. The aggregate wallet status reads `provisioning` while any
 * chain lags, so a single-chain action is gated on its own entry. Readiness never authorizes an action.
 */
export const sandboxChainReadinessSchema = z
  .object({
    walletId: z.string(),
    chainRef: z.string(),
    ready: z.boolean(),
    monitoringStatus: z.string(),
  })
  .strict();
export type SandboxChainReadiness = z.infer<typeof sandboxChainReadinessSchema>;

/** True only when the member has a ready wallet entry on exactly this chain; other chains never count. */
export function chainWalletReady(
  chains: readonly Pick<SandboxChainReadiness, 'chainRef' | 'ready'>[],
  chainRef: string,
) {
  return chains.some((entry) => entry.chainRef === chainRef && entry.ready);
}

export const sandboxWorkspaceSchema = z
  .object({
    walletStatus: z.string(),
    walletChains: z.array(sandboxChainReadinessSchema),
    actionEnabled: z.boolean(),
    actionSetup: z.string(),
    verification: z
      .object({
        required: z.boolean(),
        status: z.string(),
        url: z.url().nullable(),
      })
      .strict(),
    nextCursor: z.string().nullable(),
    consentsCurrent: z.boolean(),
    missingConsents: z.array(
      z
        .object({
          type: z.enum(['tos', 'privacy', 'marketing']),
          version: z.string(),
          url: z.url(),
        })
        .strict(),
    ),
    balances: z.array(
      z
        .object({
          walletId: z.string().nullable(),
          symbol: z.string().nullable(),
          tokenStandard: z.enum([
            'external_erc20',
            'erc20',
            'erc721',
            'erc1155',
          ]),
          tokenId: z.string().nullable(),
          chainId: z.number(),
          balance: z.string(),
          decimals: z.number().nullable(),
        })
        .strict(),
    ),
    activity: z.array(
      z
        .object({
          id: z.string(),
          status: z.string(),
          direction: z.enum(['sent', 'received']),
          amount: z.string(),
          symbol: z.string().nullable(),
          createdAt: z.string(),
          transactionHash: z.string().nullable(),
        })
        .strict(),
    ),
    activeReview: actionReferenceSchema.nullable(),
    fundingReference: z.uuid().nullable(),
    /** Display-only reads that failed upstream this time; their arrays are empty, not authoritative. */
    unavailable: z.array(z.enum(['balances', 'activity'])).optional(),
  })
  .strict();
export const sandboxActionLaunchSchema = z
  .object({ authorizationUrl: z.url(), expiresAt: z.iso.datetime() })
  .strict();
