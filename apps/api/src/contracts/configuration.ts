import { idPathParam } from '../schemas/primitives';
import {
  importCurlBodySchema,
  importCurlResultSchema,
  toolTestBodySchema,
  toolTestResultSchema,
} from '../schemas/tools';
import { define } from './define';

const toolId = idPathParam('tol_01J9Z');

export const configurationContracts = [
  define({
    id: 'importToolFromCurl',
    method: 'post',
    path: '/tools/import-curl',
    tag: 'Tools',
    summary: 'Draft a tool from a cURL command and a sample call',
    task: 'K13',
    permission: 'tools.manage',
    body: importCurlBodySchema,
    ok: importCurlResultSchema,
  }),
  define({
    id: 'testTool',
    method: 'post',
    path: '/tools/{id}/test',
    tag: 'Tools',
    summary: 'Run a tool once with a sample input',
    task: 'K13',
    permission: 'tools.manage',
    params: toolId,
    body: toolTestBodySchema,
    ok: toolTestResultSchema,
    errors: [404, 429],
  }),
];
