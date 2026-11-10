import { getPlatformProxy } from 'wrangler';
import { createDb } from '../db/client';
import { customers } from '../db/schema';
import { seedDatabase } from './index';

function seedFromArgs(): number {
  const flag = process.argv.indexOf('--seed');
  const value = flag === -1 ? undefined : Number(process.argv[flag + 1]);
  return value !== undefined && Number.isInteger(value) ? value : 1;
}

const { env, dispose } = await getPlatformProxy<Env>({ configPath: 'wrangler.jsonc' });

try {
  const db = createDb(env.DB);
  const existing = await db.select().from(customers).limit(1);
  if (existing.length > 0) {
    console.log(
      'Database already has data. Delete apps/api/.wrangler/state and migrate again to reseed.',
    );
  } else {
    const summary = await seedDatabase(db, { seed: seedFromArgs() });
    console.log('Seeded', summary);
  }
} finally {
  await dispose();
}
