import { chargebackResponsePack, paymentNotCreditedPack } from './disputePacks';
import { failedWithdrawalPack } from './failedWithdrawal';
import { issuedCardPack } from './issuedCard';
import { ledgerTransferPack } from './ledgerTransfer';
import { onchainDepositPack, onchainWithdrawalPack } from './onchain';

export const PACKS = [
  failedWithdrawalPack,
  paymentNotCreditedPack,
  chargebackResponsePack,
  onchainDepositPack,
  onchainWithdrawalPack,
  ledgerTransferPack,
  issuedCardPack,
];

export function findPack(key: string) {
  return PACKS.find((pack) => pack.key === key);
}
