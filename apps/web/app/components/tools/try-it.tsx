import { useMemo, useState } from 'react';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import {
  getCaseType,
  getGetCaseTypeQueryKey,
  useListCaseTypes,
} from '~/api/generated/case-types/case-types';
import { useTestTool, getGetToolQueryKey, getListToolsQueryKey } from '~/api/generated/tools/tools';
import type { ToolDefinition, ToolTestResult } from '~/api/generated/model';
import { ApiError } from '~/api/errors';
import { Banner } from '~/components/ui/banner';
import { Button } from '~/components/ui/button';
import { Field, Input } from '~/components/ui/field';
import { SectionCard } from '~/components/ui/section-card';
import {
  caseFactsOf,
  coerce,
  initialValues,
  isBlank,
  modelInputsOf,
  type Scalar,
} from '~/lib/try-it';

export function TryIt({ toolId, definition }: { toolId: string; definition: ToolDefinition }) {
  const client = useQueryClient();
  const test = useTestTool();
  const caseTypes = useListCaseTypes();
  const details = useQueries({
    queries: (caseTypes.data?.items ?? [])
      .filter((item) => item.current_version_id !== null)
      .map((item) => ({
        queryKey: getGetCaseTypeQueryKey(item.id),
        queryFn: () => getCaseType(item.id),
      })),
  });

  const modelInputs = modelInputsOf(definition);
  const { facts, nested } = caseFactsOf(definition);
  const probe = definition.health?.probe_input ?? {};

  const labels = useMemo(() => {
    const found: Record<string, string> = {};
    for (const detail of details) {
      const version = detail.data?.current;
      if (!version) continue;
      if (!version.definition.tools.some((t) => t.name === definition.name)) continue;
      for (const field of version.definition.intake.fields) {
        found[field.key] ??= field.label;
      }
    }
    return found;
  }, [details, definition.name]);

  const [inputValues, setInputValues] = useState<Record<string, string>>(() =>
    initialValues(
      modelInputs.map((item) => item.name),
      probe,
    ),
  );
  const [caseValues, setCaseValues] = useState<Record<string, string>>(() =>
    initialValues(
      facts.map((item) => item.name),
      probe,
    ),
  );
  const [result, setResult] = useState<ToolTestResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const missing =
    modelInputs.some((item) => isBlank(inputValues[item.name])) ||
    facts.some((item) => isBlank(caseValues[item.name]));

  const run = () => {
    setError(null);
    const input: Record<string, Scalar> = {};
    for (const item of modelInputs)
      input[item.name] = coerce(inputValues[item.name] ?? '', item.type);
    const sampleCase: Record<string, Scalar> = {};
    for (const item of facts)
      sampleCase[item.name] = coerce(caseValues[item.name] ?? '', item.type);
    test.mutate(
      { id: toolId, data: { input, sample_case: sampleCase } },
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
        className="flex flex-col gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          if (!missing) run();
        }}
      >
        {facts.length > 0 ? (
          <section aria-labelledby="try-case-heading" className="flex flex-col gap-3">
            <div>
              <h3 id="try-case-heading" className="text-h4">
                Sample case
              </h3>
              <p className="text-small text-text-3">
                This tool reads these values from a case. Enter what a real case would carry.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-4 max-md:grid-cols-1">
              {facts.map((item) => (
                <Field
                  key={item.name}
                  label={labels[item.name] ? `${labels[item.name]} (${item.name})` : item.name}
                  hint={`case.${item.name}`}
                >
                  {({ id, describedBy }) => (
                    <Input
                      id={id}
                      aria-describedby={describedBy}
                      className="font-mono"
                      value={caseValues[item.name] ?? ''}
                      onChange={(event) =>
                        setCaseValues({ ...caseValues, [item.name]: event.target.value })
                      }
                    />
                  )}
                </Field>
              ))}
            </div>
            {nested.length > 0 ? (
              <Banner variant="warning">
                This tool also reads nested case fields ({nested.join(', ')}), which cannot be set
                here. The call may fail until they are available.
              </Banner>
            ) : null}
          </section>
        ) : null}

        {modelInputs.length > 0 ? (
          <section aria-labelledby="try-input-heading" className="flex flex-col gap-3">
            <div>
              <h3 id="try-input-heading" className="text-h4">
                Inputs the model supplies
              </h3>
              <p className="text-small text-text-3">
                The agent chooses these when it calls the tool.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-4 max-md:grid-cols-1">
              {modelInputs.map((item) => (
                <Field
                  key={item.name}
                  label={item.name}
                  hint={definition.inputs[item.name]?.description}
                >
                  {({ id, describedBy }) => (
                    <Input
                      id={id}
                      aria-describedby={describedBy}
                      value={inputValues[item.name] ?? ''}
                      onChange={(event) =>
                        setInputValues({ ...inputValues, [item.name]: event.target.value })
                      }
                    />
                  )}
                </Field>
              ))}
            </div>
          </section>
        ) : null}

        {facts.length === 0 && modelInputs.length === 0 ? (
          <p className="text-small text-text-2">This tool takes no input.</p>
        ) : null}

        <div>
          <Button
            type="submit"
            variant="primary"
            loading={test.isPending}
            loadingLabel="Running…"
            disabled={missing}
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
