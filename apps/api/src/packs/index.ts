import { failedWithdrawalPack } from './failedWithdrawal';

export const PACKS = [failedWithdrawalPack];

export function findPack(key: string) {
  return PACKS.find((pack) => pack.key === key);
}
