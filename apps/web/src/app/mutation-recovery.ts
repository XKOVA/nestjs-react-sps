import type { z } from 'zod';
import type {
  sandboxFundingSchema,
  sandboxPaymentSchema,
  sandboxReviewSchema,
  sandboxWorkspaceSchema,
} from '@starter/contracts';
import { RequestFailure, RequestInterrupted } from '../api/client.js';

/**
 * Member wallet mutations whose response can be lost after the server accepted them. Recovery only
 * re-reads state; the retained reference or idempotency identity is what a deliberate retry reuses.
 */
export type WalletAction =
  'consents' | 'review' | 'prepare' | 'funding' | 'cancel';

/**
 * After an interrupted mutation, decides from the re-read state whether the operation took effect.
 * `undefined` evidence means the state could not show it (for example, a missing review). Never use
 * this to submit another operation.
 */
export function walletActionApplied(
  action: WalletAction,
  evidence: {
    workspace?: Pick<z.infer<typeof sandboxWorkspaceSchema>, 'consentsCurrent'>;
    review?: Pick<z.infer<typeof sandboxReviewSchema>, 'payment'>;
    funding?: Pick<z.infer<typeof sandboxFundingSchema>, 'id' | 'state'>;
    payment?: Pick<z.infer<typeof sandboxPaymentSchema>, 'status'>;
  },
): boolean {
  switch (action) {
    case 'consents':
      return evidence.workspace?.consentsCurrent === true;
    case 'review':
      return !!evidence.review;
    case 'prepare':
      return !!evidence.review?.payment;
    case 'funding':
      return !!evidence.funding?.id && evidence.funding.state !== 'unknown';
    case 'cancel':
      return evidence.payment?.status === 'cancelled';
  }
}

export function isInterruptedMutation(error: unknown) {
  return error instanceof RequestInterrupted && error.mutation;
}

/** The BFF ended the member session after an upstream authentication failure. */
export function isSessionEnded(error: unknown) {
  return error instanceof RequestFailure && error.status === 401;
}
