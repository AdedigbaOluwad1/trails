import { describe, expect, it } from 'vitest';
import { curlSecretWarnings, sampleInputFrom, sampleRowsProblem } from './curl-import';

describe('curl secret warnings', () => {
  it('finds credential headers, basic auth and cookies', () => {
    const warnings = curlSecretWarnings(
      `curl -H 'Authorization: Bearer abc' -H "X-Api-Key: 1" -u me:pw -b a=b https://api.example.com/v1/x`,
    );
    expect(warnings.join(' ')).toMatch(/Authorization, X-Api-Key/);
    expect(warnings.join(' ')).toMatch(/basic auth/);
    expect(warnings.join(' ')).toMatch(/cookie/);
  });

  it('finds a token in the URL query', () => {
    expect(curlSecretWarnings('curl "https://api.example.com/v1/x?api_key=zzz"')).toHaveLength(1);
  });

  it('is quiet for a plain call', () => {
    expect(
      curlSecretWarnings('curl -H "Accept: application/json" https://api.example.com/v1/x?page=1'),
    ).toEqual([]);
  });
});

describe('sample rows', () => {
  it('builds the sample input and skips blank rows', () => {
    expect(
      sampleInputFrom([
        { name: 'reference', value: 'REF-1' },
        { name: '', value: '' },
      ]),
    ).toEqual({ reference: 'REF-1' });
  });

  it('reports a bad name, a duplicate and a missing value', () => {
    expect(sampleRowsProblem([{ name: 'Bad Name', value: 'x' }])).not.toBeNull();
    expect(
      sampleRowsProblem([
        { name: 'ref', value: 'a' },
        { name: 'ref', value: 'b' },
      ]),
    ).toMatch(/unique/);
    expect(sampleRowsProblem([{ name: 'ref', value: '' }])).toMatch(/value/);
    expect(sampleRowsProblem([{ name: 'ref', value: 'a' }])).toBeNull();
  });
});
