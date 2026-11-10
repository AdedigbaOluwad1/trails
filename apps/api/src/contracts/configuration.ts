import { z } from '@hono/zod-openapi';
import {
  importPackBodySchema,
  importPackResultSchema,
  packSummarySchema,
} from '../schemas/caseTypes';
import { idPathParam, kebabKey } from '../schemas/primitives';
import { simulateBodySchema, simulationResultSchema } from '../schemas/simulator';
import {
  importCurlBodySchema,
  importCurlResultSchema,
  toolTestBodySchema,
  toolTestResultSchema,
} from '../schemas/tools';
import { define, itemsOf } from './define';

const toolId = idPathParam('tol_01J9Z');
const caseTypeId = idPathParam('ct_01J9Z');
const packKey = z.object({
  key: kebabKey.openapi({ param: { name: 'key', in: 'path' }, example: 'failed-withdrawal' }),
});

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
  define({
    id: 'simulateCaseTypeRules',
    method: 'post',
    path: '/case-types/{id}/simulate',
    tag: 'Case types',
    summary: 'Replay a draft rule set over past investigations',
    task: 'K12',
    permission: 'simulator.run',
    params: caseTypeId,
    body: simulateBodySchema,
    ok: simulationResultSchema,
    errors: [404],
  }),
  define({
    id: 'listPacks',
    method: 'get',
    path: '/packs',
    tag: 'Packs',
    summary: 'Packs that can be imported',
    task: 'K09',
    permission: 'case_types.manage',
    ok: itemsOf(packSummarySchema, 'PackList'),
  }),
  define({
    id: 'importPack',
    method: 'post',
    path: '/packs/{key}/import',
    tag: 'Packs',
    summary: 'Import a pack: its tools and its case type',
    task: 'K09',
    permission: 'case_types.manage',
    params: packKey,
    body: importPackBodySchema,
    ok: importPackResultSchema,
    status: 201,
    errors: [404, 409],
  }),
];
