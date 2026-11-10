import { chargebackResponsePack, paymentNotCreditedPack } from './disputePacks';
import { failedWithdrawalPack } from './failedWithdrawal';

export const PACKS = [failedWithdrawalPack, paymentNotCreditedPack, chargebackResponsePack];

export function findPack(key: string) {
  return PACKS.find((pack) => pack.key === key);
}
