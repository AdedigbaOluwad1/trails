import { copyFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
copyFileSync(resolve(here, '../../api/openapi.json'), resolve(here, '../openapi.json'));
console.log('Copied apps/api/openapi.json to apps/docs/openapi.json');
