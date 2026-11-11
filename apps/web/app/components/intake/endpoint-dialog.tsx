import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { getListIntakeEndpointsQueryKey } from '~/api/generated/intake/intake';
import { useCreateIntakeEndpoint, usePreviewIntakeMapping } from '~/api/generated/intake/intake';
import type { IntakeMappingPreview } from '~/api/generated/model';
import { ApiError } from '~/api/errors';
import { AppIcon } from '~/components/app-icon';
import { useCaseTypeOptions, useIntakeFields } from '~/components/intake/use-intake-fields';
import { Banner } from '~/components/ui/banner';
import { Button } from '~/components/ui/button';
import { Dialog } from '~/components/ui/dialog';
import { Field, Input, Textarea } from '~/components/ui/field';
import { Select } from '~/components/ui/select';

const PATH_PATTERN = /^[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+|\[\d+\])*$/;

interface Row {
  target: string;
  path: string;
  fallback: string;
}

interface EndpointDialogProps {
  open: boolean;
  onClose: () => void;
  onCreated: (secret: string) => void;
}

const messageOf = (error: unknown, fallback: string) =>
  error instanceof ApiError ? error.message : fallback;

export function EndpointDialog({ open, onClose, onCreated }: EndpointDialogProps) {
  const client = useQueryClient();
  const caseTypes = useCaseTypeOptions();
  const create = useCreateIntakeEndpoint();
  const preview = usePreviewIntakeMapping();

  const [name, setName] = useState('');
  const [caseTypeId, setCaseTypeId] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [idempotencyPath, setIdempotencyPath] = useState('');
  const [filterPath, setFilterPath] = useState('');
  const [filterEquals, setFilterEquals] = useState('');
  const [sample, setSample] = useState('');
  const [result, setResult] = useState<IntakeMappingPreview | null>(null);
  const [error, setError] = useState<string | null>(null);

  const selected = caseTypes.items.find((item) => item.id === caseTypeId);
  const { fields } = useIntakeFields(caseTypeId || undefined);

  const reset = () => {
    setName('');
    setCaseTypeId('');
    setRows([]);
    setIdempotencyPath('');
    setFilterPath('');
    setFilterEquals('');
    setSample('');
    setResult(null);
    setError(null);
  };

  const close = () => {
    reset();
    onClose();
  };

  const setRow = (index: number, patch: Partial<Row>) =>
    setRows((current) => current.map((row, i) => (i === index ? { ...row, ...patch } : row)));

  const mapping = rows.map((row) => ({
    target: row.target,
    path: row.path.trim(),
    ...(row.fallback.trim() ? { default: row.fallback.trim() } : {}),
  }));

  const pathProblem = (value: string) =>
    value.trim() !== '' && !PATH_PATTERN.test(value.trim())
      ? 'Use dots and [0] for lists, for example data.customer.email.'
      : undefined;

  const mappingValid =
    mapping.length > 0 &&
    mapping.every((row) => row.target !== '' && PATH_PATTERN.test(row.path)) &&
    pathProblem(idempotencyPath) === undefined &&
    pathProblem(filterPath) === undefined &&
    (filterPath.trim() === '') === (filterEquals.trim() === '');
  const valid = name.trim().length >= 2 && Boolean(selected) && mappingValid;

  const runPreview = () => {
    if (!selected) return;
    let payload: unknown;
    try {
      payload = JSON.parse(sample);
    } catch {
      setResult(null);
      setError('The sample payload is not valid JSON.');
      return;
    }
    if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
      setError('The sample payload must be a JSON object.');
      return;
    }
    setError(null);
    preview.mutate(
      {
        data: {
          case_type: selected.key,
          mapping,
          payload: payload as Record<string, unknown>,
        },
      },
      {
        onSuccess: setResult,
        onError: (c) => setError(messageOf(c, 'The preview could not be run.')),
      },
    );
  };

  const submit = () => {
    if (!selected) return;
    setError(null);
    create.mutate(
      {
        data: {
          name: name.trim(),
          case_type: selected.key,
          mapping,
          ...(idempotencyPath.trim() ? { idempotency_path: idempotencyPath.trim() } : {}),
          ...(filterPath.trim()
            ? { event_filter: { path: filterPath.trim(), equals: filterEquals.trim() } }
            : {}),
        },
      },
      {
        onSuccess: (created) => {
          void client.invalidateQueries({ queryKey: getListIntakeEndpointsQueryKey() });
          toast.success('Endpoint created.');
          const secret = created.signing_secret;
          close();
          onCreated(secret);
        },
        onError: (c) => setError(messageOf(c, 'The endpoint could not be created.')),
      },
    );
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title="New webhook endpoint"
      description="Give a provider a URL to post to. Each payload is mapped onto a case type's intake fields."
      size="lg"
      actions={
        <>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button variant="primary" loading={create.isPending} disabled={!valid} onClick={submit}>
            Create endpoint
          </Button>
        </>
      }
    >
      <div className="flex max-h-[60vh] flex-col gap-5 overflow-y-auto pr-1">
        {error ? <Banner variant="danger">{error}</Banner> : null}

        <div className="grid grid-cols-2 gap-4 max-md:grid-cols-1">
          <Field label="Name" hint="For example, Paystack chargebacks.">
            {({ id, describedBy }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            )}
          </Field>
          <Field label="Case type" hint="Every payload opens a case of this type.">
            {({ id, describedBy }) => (
              <Select
                id={id}
                aria-describedby={describedBy}
                className="w-full"
                value={caseTypeId}
                onChange={(e) => {
                  setCaseTypeId(e.target.value);
                  setResult(null);
                  setRows([]);
                }}
              >
                <option value="">Choose a case type</option>
                {caseTypes.items.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>

        {selected ? (
          <section aria-labelledby="mapping-heading" className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 id="mapping-heading" className="text-h4">
                  Field mapping
                </h3>
                <p className="text-small text-text-3">
                  Where each intake field lives in the provider's payload.
                </p>
              </div>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={fields.length === 0}
                  onClick={() =>
                    setRows(fields.map((field) => ({ target: field.key, path: '', fallback: '' })))
                  }
                >
                  Add every field
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={fields.length === 0}
                  onClick={() =>
                    setRows((current) => [
                      ...current,
                      {
                        target:
                          fields.find((f) => !current.some((r) => r.target === f.key))?.key ??
                          fields[0]!.key,
                        path: '',
                        fallback: '',
                      },
                    ])
                  }
                >
                  <AppIcon name="common.plus" size={16} />
                  Add mapping
                </Button>
              </div>
            </div>
            {rows.length === 0 ? (
              <p className="rounded-md border border-dashed border-border p-4 text-small text-text-3">
                No mappings yet. Add the fields this case type needs.
              </p>
            ) : (
              <ul className="flex flex-col gap-3">
                {rows.map((row, index) => (
                  <li
                    key={index}
                    className="grid grid-cols-[1fr_1.4fr_1fr_auto] items-start gap-3 max-md:grid-cols-1"
                  >
                    <Field label="Intake field">
                      {({ id }) => (
                        <Select
                          id={id}
                          className="w-full"
                          value={row.target}
                          onChange={(e) => setRow(index, { target: e.target.value })}
                        >
                          {fields.map((field) => (
                            <option key={field.key} value={field.key}>
                              {field.label} ({field.key})
                            </option>
                          ))}
                        </Select>
                      )}
                    </Field>
                    <Field label="Path in the payload" error={pathProblem(row.path)}>
                      {({ id, describedBy, invalid }) => (
                        <Input
                          id={id}
                          aria-describedby={describedBy}
                          invalid={invalid}
                          className="font-mono"
                          placeholder="data.customer.email"
                          value={row.path}
                          onChange={(e) => setRow(index, { path: e.target.value })}
                        />
                      )}
                    </Field>
                    <Field label="Default" hint="Used when the path is empty.">
                      {({ id, describedBy }) => (
                        <Input
                          id={id}
                          aria-describedby={describedBy}
                          value={row.fallback}
                          onChange={(e) => setRow(index, { fallback: e.target.value })}
                        />
                      )}
                    </Field>
                    <Button
                      variant="ghost"
                      className="mt-5.5 max-md:mt-0"
                      onClick={() => setRows((current) => current.filter((_, i) => i !== index))}
                    >
                      Remove
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ) : null}

        <section aria-labelledby="rules-heading" className="flex flex-col gap-3">
          <div>
            <h3 id="rules-heading" className="text-h4">
              Duplicates and filtering
            </h3>
            <p className="text-small text-text-3">Both are optional.</p>
          </div>
          <div className="grid grid-cols-3 gap-4 max-md:grid-cols-1">
            <Field
              label="Idempotency path"
              hint="A repeated value returns the first case."
              error={pathProblem(idempotencyPath)}
            >
              {({ id, describedBy, invalid }) => (
                <Input
                  id={id}
                  aria-describedby={describedBy}
                  invalid={invalid}
                  className="font-mono"
                  placeholder="data.id"
                  value={idempotencyPath}
                  onChange={(e) => setIdempotencyPath(e.target.value)}
                />
              )}
            </Field>
            <Field
              label="Only accept when path"
              hint="Skip events that do not match."
              error={pathProblem(filterPath)}
            >
              {({ id, describedBy, invalid }) => (
                <Input
                  id={id}
                  aria-describedby={describedBy}
                  invalid={invalid}
                  className="font-mono"
                  placeholder="event"
                  value={filterPath}
                  onChange={(e) => setFilterPath(e.target.value)}
                />
              )}
            </Field>
            <Field
              label="Equals"
              error={
                (filterPath.trim() === '') !== (filterEquals.trim() === '')
                  ? 'Set both the path and the value.'
                  : undefined
              }
            >
              {({ id, describedBy, invalid }) => (
                <Input
                  id={id}
                  aria-describedby={describedBy}
                  invalid={invalid}
                  placeholder="chargeback.created"
                  value={filterEquals}
                  onChange={(e) => setFilterEquals(e.target.value)}
                />
              )}
            </Field>
          </div>
        </section>

        {selected ? (
          <section aria-labelledby="preview-heading" className="flex flex-col gap-3">
            <div>
              <h3 id="preview-heading" className="text-h4">
                Try it with a sample
              </h3>
              <p className="text-small text-text-3">
                Paste a payload from the provider to see the case it would open. Nothing is created.
              </p>
            </div>
            <Field label="Sample payload (JSON)">
              {({ id, describedBy }) => (
                <Textarea
                  id={id}
                  aria-describedby={describedBy}
                  className="font-mono"
                  value={sample}
                  onChange={(e) => setSample(e.target.value)}
                />
              )}
            </Field>
            <div>
              <Button
                variant="secondary"
                size="sm"
                loading={preview.isPending}
                disabled={!mappingValid || sample.trim() === ''}
                onClick={runPreview}
              >
                Preview mapping
              </Button>
            </div>
            {result ? (
              <div className="flex flex-col gap-2">
                {result.errors.length > 0 ? (
                  <Banner variant="warning">
                    <ul className="list-disc pl-4">
                      {result.errors.map((item, i) => (
                        <li key={i}>
                          {item.field}: {item.message}
                        </li>
                      ))}
                    </ul>
                  </Banner>
                ) : (
                  <Banner variant="success">This payload maps to a valid case.</Banner>
                )}
                <pre className="overflow-x-auto rounded-md border border-border bg-surface-2 p-3 font-mono text-code">
                  {JSON.stringify(result.intake, null, 2)}
                </pre>
              </div>
            ) : null}
          </section>
        ) : null}
      </div>
    </Dialog>
  );
}
