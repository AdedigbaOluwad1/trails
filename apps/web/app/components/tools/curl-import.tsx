import { useState } from 'react';
import { useListConnections } from '~/api/generated/connections/connections';
import { useImportToolFromCurl } from '~/api/generated/tools/tools';
import type { ImportCurlResult } from '~/api/generated/model';
import { ApiError } from '~/api/errors';
import { AppIcon } from '~/components/app-icon';
import { Banner } from '~/components/ui/banner';
import { Button } from '~/components/ui/button';
import { Field, Input, Textarea } from '~/components/ui/field';
import { SectionCard } from '~/components/ui/section-card';
import { Select } from '~/components/ui/select';
import {
  curlSecretWarnings,
  sampleInputFrom,
  sampleRowsProblem,
  type SampleRow,
} from '~/lib/curl-import';
import { formFromDefinition, type ToolForm } from '~/lib/tool-form';

interface CurlImportProps {
  onApply: (form: ToolForm) => void;
}

export function CurlImport({ onApply }: CurlImportProps) {
  const connections = useListConnections();
  const draft = useImportToolFromCurl();
  const [open, setOpen] = useState(false);
  const [curl, setCurl] = useState('');
  const [connection, setConnection] = useState('');
  const [rows, setRows] = useState<SampleRow[]>([{ name: '', value: '' }]);
  const [result, setResult] = useState<ImportCurlResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const secretWarnings = curlSecretWarnings(curl);
  const rowsProblem = sampleRowsProblem(rows);
  const ready = curl.trim().length >= 10 && connection !== '' && rowsProblem === null;
  const items = connections.data?.items ?? [];

  const setRow = (index: number, patch: Partial<SampleRow>) =>
    setRows((current) => current.map((row, i) => (i === index ? { ...row, ...patch } : row)));

  const read = () => {
    setError(null);
    setResult(null);
    draft.mutate(
      { data: { curl: curl.trim(), connection, sample_input: sampleInputFrom(rows) } },
      {
        onSuccess: setResult,
        onError: (caught) =>
          setError(caught instanceof ApiError ? caught.message : 'The command could not be read.'),
      },
    );
  };

  const apply = () => {
    if (!result) return;
    const form = formFromDefinition(result.draft);
    const masks = new Map(result.suggested_masks.map((item) => [item.path, item.mask]));
    form.fields = form.fields.map((field) => ({
      ...field,
      mask: masks.get(field.path) ?? field.mask,
    }));
    onApply(form);
    setOpen(false);
    setResult(null);
  };

  if (!open) {
    return (
      <div className="flex items-center justify-between gap-4 rounded-lg border border-border bg-surface px-5 py-4 shadow-card">
        <div className="flex flex-col gap-0.5">
          <h2 className="text-h3">Start from a curl command</h2>
          <p className="text-small text-text-3">
            Paste a GET call from the provider's docs and trails drafts the tool for you.
          </p>
        </div>
        <Button type="button" variant="secondary" onClick={() => setOpen(true)}>
          <AppIcon name="common.plus" size={16} />
          Import from curl
        </Button>
      </div>
    );
  }

  return (
    <SectionCard
      title="Import from curl"
      description="trails makes one sample call through the connection, reads the response and drafts the tool. You can change everything before saving."
      action={
        <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>
          Close
        </Button>
      }
    >
      <div className="flex flex-col gap-5">
        {error ? <Banner variant="danger">{error}</Banner> : null}
        <Field
          label="curl command"
          hint="GET only. The URL must be on the connection's host."
          error={undefined}
        >
          {({ id, describedBy }) => (
            <Textarea
              id={id}
              aria-describedby={describedBy}
              className="min-h-28 font-mono"
              placeholder="curl https://api.example.com/v1/transactions/TX-1001"
              value={curl}
              onChange={(e) => setCurl(e.target.value)}
            />
          )}
        </Field>
        {secretWarnings.length > 0 ? (
          <Banner variant="warning" title="This command looks like it carries a credential">
            <ul className="list-disc pl-5">
              {secretWarnings.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </Banner>
        ) : null}
        <Field label="Connection" hint="The system the call goes to.">
          {({ id, describedBy }) => (
            <Select
              id={id}
              aria-describedby={describedBy}
              className="w-full"
              value={connection}
              onChange={(e) => setConnection(e.target.value)}
            >
              <option value="">Choose a connection</option>
              {items.map((item) => (
                <option key={item.id} value={item.name}>
                  {item.name} ({item.base_url})
                </option>
              ))}
            </Select>
          )}
        </Field>

        <section aria-labelledby="curl-samples-heading" className="flex flex-col gap-3">
          <div>
            <h3 id="curl-samples-heading" className="text-h4">
              Values that change
            </h3>
            <p className="text-small text-text-3">
              Name any value in the URL that differs between cases, such as the transaction id, and
              repeat it exactly as it appears. Each becomes an input.
            </p>
          </div>
          {rowsProblem ? <p className="text-small text-danger">{rowsProblem}</p> : null}
          <ul className="flex flex-col gap-3">
            {rows.map((row, index) => (
              <li
                key={index}
                className="grid grid-cols-[1fr_1fr_auto] items-start gap-3 max-md:grid-cols-1"
              >
                <Field label="Input name">
                  {({ id, describedBy }) => (
                    <Input
                      id={id}
                      aria-describedby={describedBy}
                      className="font-mono"
                      placeholder="transaction_id"
                      value={row.name}
                      onChange={(e) => setRow(index, { name: e.target.value })}
                    />
                  )}
                </Field>
                <Field label="Value in the command">
                  {({ id, describedBy }) => (
                    <Input
                      id={id}
                      aria-describedby={describedBy}
                      className="font-mono"
                      placeholder="TX-1001"
                      value={row.value}
                      onChange={(e) => setRow(index, { value: e.target.value })}
                    />
                  )}
                </Field>
                <Button
                  type="button"
                  variant="ghost"
                  className="mt-5.5 max-md:mt-0"
                  disabled={rows.length === 1}
                  onClick={() => setRows((current) => current.filter((_, i) => i !== index))}
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
          <div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setRows((current) => [...current, { name: '', value: '' }])}
            >
              <AppIcon name="common.plus" size={16} />
              Add value
            </Button>
          </div>
        </section>

        <div>
          <Button
            type="button"
            variant="primary"
            loading={draft.isPending}
            loadingLabel="Reading…"
            disabled={!ready}
            onClick={read}
          >
            Read the command
          </Button>
        </div>

        {result ? (
          <div className="flex flex-col gap-3" aria-live="polite">
            {result.warnings.length > 0 ? (
              <Banner variant="warning" title="Check these">
                <ul className="list-disc pl-5">
                  {result.warnings.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </Banner>
            ) : null}
            <div className="rounded-md border border-border bg-surface-2 p-4 text-small">
              <p className="font-mono text-code">
                {result.draft.request.method} {result.draft.request.path}
              </p>
              {Object.keys(result.draft.request.query ?? {}).length > 0 ? (
                <p className="mt-2 text-text-2">
                  Query:{' '}
                  {Object.entries(result.draft.request.query ?? {})
                    .map(([name, binding]) =>
                      'input' in binding
                        ? `${name} from input ${binding.input}`
                        : 'from' in binding
                          ? `${name} from ${binding.from}`
                          : `${name}=${String(binding.const)}`,
                    )
                    .join(', ')}
                </p>
              ) : null}
              <p className="mt-2 text-text-2">
                Inputs:{' '}
                {Object.keys(result.draft.inputs).length === 0
                  ? 'none'
                  : Object.keys(result.draft.inputs).join(', ')}
              </p>
              <p className="mt-2 text-text-2">
                {result.draft.response.fields.length} response{' '}
                {result.draft.response.fields.length === 1 ? 'field' : 'fields'} found
                {result.suggested_masks.length > 0
                  ? `, ${result.suggested_masks.length} suggested for masking`
                  : ''}
                .
              </p>
            </div>
            <div className="flex items-center gap-3">
              <Button type="button" variant="primary" onClick={apply}>
                Use this draft
              </Button>
              <p className="text-small text-text-3">
                It fills the form below. Nothing is saved until you create the tool.
              </p>
            </div>
          </div>
        ) : null}
      </div>
    </SectionCard>
  );
}
