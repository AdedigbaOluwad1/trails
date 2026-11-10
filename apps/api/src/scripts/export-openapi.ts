import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createApp, OPENAPI_CONFIG } from '../app';

const target = join(import.meta.dirname, '..', '..', 'openapi.json');
const document = createApp().getOpenAPI31Document(OPENAPI_CONFIG);
writeFileSync(target, `${JSON.stringify(document, null, 2)}\n`);
console.log(`Wrote ${target}`);
