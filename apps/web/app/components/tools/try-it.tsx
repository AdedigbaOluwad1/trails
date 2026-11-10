import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTestTool, getGetToolQueryKey, getListToolsQueryKey } from '~/api/generated/tools/tools';
import type { ToolDefinition, ToolTestResult } from '~/api/generated/model';
import { ApiError } from '~/api/errors';
import { Banner } from '~/components/ui/banner';
import { Button } from '~/components/ui/button';
import { Field, Input } from '~/components/ui/field';
import { SectionCard } from '~/components/ui/section-card';

type Scalar = string | number | boolean;

export function sampleInputsOf(definition: ToolDefinition): string[] {
  return Object.entries(definition.inputs)
    .filter(([, input]) => input.bind === undefined)
    .map(([name]) => name);
}

export function TryIt({ toolId, definition }: { toolId: string; definition: ToolDefinition }) {
  const client = useQueryClient();
  const test = useTestTool();
  const names = Object.keys(definition.inputs);
  const probe = definition.health?.probe_input ?? {};
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(names.map((name) => [name, String(probe[name] ?? '')])),
  );
  const [result, setResult] = useState<ToolTestResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const missing = names.filter((name) => (values[name] ?? '').trim() === '');

  const run = () => {
    setError(null);
    const input: Record<string, Scalar> = {};
    for (const name of names) {
      const raw = (values[name] ?? '').trim();
      const type = definition.inputs[name]?.type;
      input[name] = type === 'integer' || type === 'number' ? Number(raw) : raw;
    }
    test.mutate(
      { id: toolId, data: { input } },
      {
        onSuccess: (data) => {
          setResult(data);
          void client.invalidateQueries({ queryKey: getGetToolQueryKey(toolId) });
          void client.invalidateQueries({ queryKey: getListToolsQueryKey() });
        },
        onError: (caught) => {
          setResult(null);
          setError(caught instanceof ApiError ? caught.message : 'The test could not run.');
        },
      },
    );
  };

  return (
    <SectionCard
      title="Try it"
      description="Runs the tool once against the live connection. Values marked as sensitive stay masked."
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (missing.length === 0) run();
        }}
      >
        {names.length === 0 ? (
          <p className="text-small text-text-2">This tool takes no input.</p>
        ) : (
          <div className="grid grid-cols-2 gap-4 max-md:grid-cols-1">
            {names.map((name) => (
              <Field key={name} label={name} hint={definition.inputs[name]?.description}>
                {({ id, describedBy, invalid }) => (
                  <Input
                    id={id}
                    aria-describedby={describedBy}
                    invalid={invalid}
                    value={values[name] ?? ''}
                    onChange={(event) => setValues({ ...values, [name]: event.target.value })}
                  />
                )}
              </Field>
            ))}
          </div>
        )}
        <div>
          <Button
            type="submit"
            variant="primary"
            loading={test.isPending}
            loadingLabel="Running…"
            disabled={missing.length > 0}
          >
            Run test
          </Button>
        </div>
      </form>

      <div aria-live="polite" className="mt-4 flex flex-col gap-3">
        {error ? <Banner variant="danger">{error}</Banner> : null}
        {result ? (
          <>
            {result.ok && result.drift.length === 0 ? (
              <Banner variant="success" title="Passed">
                Responded {result.status} in {result.latency_ms} ms ({result.bytes} bytes).
              </Banner>
            ) : result.ok ? (
              <Banner variant="warning" title="Responded, but the shape has drifted">
                <ul className="list-disc pl-5">
                  {result.drift.map((item) => (
                    <li key={item.path}>
                      <span className="font-mono">{item.path}</span>: {item.problem}
                    </li>
                  ))}
                </ul>
              </Banner>
            ) : (
              <Banner variant="danger" title="Failed">
                {result.error ?? 'The call failed.'} Took {result.latency_ms} ms.
              </Banner>
            )}
            {result.masked_response !== null ? (
              <pre className="max-h-72 overflow-auto rounded-md border border-border bg-surface-2 p-3 font-mono text-code">
                {JSON.stringify(result.masked_response, null, 2)}
              </pre>
            ) : null}
          </>
        ) : null}
      </div>
    </SectionCard>
  );
}
