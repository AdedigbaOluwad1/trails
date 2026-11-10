import { runEval } from './eval-run';

function option(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index === -1 ? undefined : process.argv[index + 1];
}

function headers(): Record<string, string> {
  const out: Record<string, string> = {};
  process.argv.forEach((arg, index) => {
    if (arg !== '--header') return;
    const raw = process.argv[index + 1] ?? '';
    const split = raw.indexOf(':');
    if (split > 0) out[raw.slice(0, split).trim()] = raw.slice(split + 1).trim();
  });
  return out;
}

try {
  const outcome = await runEval({
    baseUrl: process.env.API_URL ?? 'http://localhost:8787',
    profile: option('--profile'),
    headers: headers(),
  });
  console.log(`\n${outcome.text}`);
  process.exitCode = outcome.passed ? 0 : 1;
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Eval failed');
  process.exitCode = 2;
}
