import { chargebackResponsePack, paymentNotCreditedPack } from './disputePacks';
import { failedWithdrawalPack } from './failedWithdrawal';
import { ledgerTransferPack } from './ledgerTransfer';
import { onchainDepositPack, onchainWithdrawalPack } from './onchain';

export const PACKS = [
  failedWithdrawalPack,
  paymentNotCreditedPack,
  chargebackResponsePack,
  onchainDepositPack,
  onchainWithdrawalPack,
  ledgerTransferPack,
];

export function findPack(key: string) {
  return PACKS.find((pack) => pack.key === key);
}
