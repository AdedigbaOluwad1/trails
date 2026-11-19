import { chargebackResponsePack, paymentNotCreditedPack } from './disputePacks';
import { failedWithdrawalPack } from './failedWithdrawal';
import { onchainDepositPack, onchainWithdrawalPack } from './onchain';

export const PACKS = [
  failedWithdrawalPack,
  paymentNotCreditedPack,
  chargebackResponsePack,
  onchainDepositPack,
  onchainWithdrawalPack,
];

export function findPack(key: string) {
  return PACKS.find((pack) => pack.key === key);
}
