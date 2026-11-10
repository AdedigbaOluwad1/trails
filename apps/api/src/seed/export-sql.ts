import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { renderSeedSql } from './sql';

const flag = process.argv.indexOf('--seed');
const seed = flag === -1 ? 1 : Number(process.argv[flag + 1]);
const target = join(import.meta.dirname, '..', '..', '.wrangler', 'seed.sql');

mkdirSync(dirname(target), { recursive: true });
const includeTeam = process.argv.includes('--with-team');
writeFileSync(
  target,
  await renderSeedSql({ seed: Number.isInteger(seed) ? seed : 1, includeTeam }),
);
console.log(`Wrote ${target}`);
