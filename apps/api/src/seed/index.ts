import type { Db } from '../db/client';
import { generateSeed, type SeedOptions } from './generator';
import { insertSeed } from './insert';

export { generateSeed } from './generator';
export type { SeedOptions } from './generator';

export async function seedDatabase(db: Db, options: SeedOptions = {}) {
  const data = generateSeed(options);
  await insertSeed(db, data);
  return {
    customers: data.customers.length,
    merchants: data.merchants.length,
    devices: data.devices.length,
    transactions: data.transactions.length,
    demoCases: data.demoCases.length,
    staff: data.staff.length,
  };
}
