import { ForbiddenException } from '@nestjs/common';
import type { SandboxChainReadiness } from '@starter/contracts';
import type { XKOVAMemberResources } from '@xkova/sdk/member-bff';

type WalletReadiness = Awaited<
  ReturnType<XKOVAMemberResources['self']['walletReadiness']>
>;

/**
 * Projects the readiness `chains` entries for wallets the current member owns. The aggregate `status`
 * reads `provisioning` while any one chain lags, so a single-chain action must use its own entry.
 * An entry naming a wallet outside the member's own wallet list is dropped (treated as not ready);
 * a wallet owned by another account holder rejects the whole read.
 *
 * @throws ForbiddenException when the readiness read lists a wallet that belongs to a different account holder.
 */
export function ownedChainReadiness(
  readiness: Pick<WalletReadiness, 'wallets' | 'chains'>,
  accountHolderId: string,
): SandboxChainReadiness[] {
  if (
    readiness.wallets.some(
      (wallet) => wallet.account_holder_id !== accountHolderId,
    )
  )
    throw new ForbiddenException('Wallet ownership rejected');
  const owned = new Set(readiness.wallets.map((wallet) => wallet.id));
  return readiness.chains
    .filter((entry) => owned.has(entry.wallet_id))
    .map((entry) => ({
      walletId: entry.wallet_id,
      chainRef: entry.chain.ref,
      ready: entry.ready === true,
      monitoringStatus: entry.monitoring_status,
    }));
}
