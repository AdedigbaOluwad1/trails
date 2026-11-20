import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useListConnections } from '~/api/generated/connections/connections';
import {
  getGetToolQueryKey,
  getListToolsQueryKey,
  useCreateTool,
  useGetTool,
  usePublishToolVersion,
} from '~/api/generated/tools/tools';
import { ApiError } from '~/api/errors';
import { AppIcon } from '~/components/app-icon';
import { Banner } from '~/components/ui/banner';
import { Button, buttonStyles } from '~/components/ui/button';
import { ErrorCard } from '~/components/ui/error-card';
import { Field, Input, Textarea } from '~/components/ui/field';
import { PageHeader } from '~/components/ui/page-header';
import { SectionCard } from '~/components/ui/section-card';
import { Select } from '~/components/ui/select';
import { SkeletonCard } from '~/components/ui/skeleton';
import { CurlImport } from '~/components/tools/curl-import';
import {
  FIELD_KINDS,
  buildDefinition,
  emptyForm,
  formFromDefinition,
  probeNamesOf,
  type FieldRow,
  type FormErrors,
  type InputRow,
  type QueryRow,
  type ToolForm,
} from '~/lib/tool-form';

export function meta() {
  return [{ title: 'Tool · trails' }];
}

const MASKS: FieldRow['mask'][] = ['none', 'email', 'phone', 'account', 'last4', 'name', 'full'];
const TYPES: InputRow['type'][] = ['string', 'integer', 'number', 'boolean'];

function blankInput(): InputRow {
  return {
    name: '',
    type: 'string',
    description: '',
    source: 'case',
    bindValue: 'case.',
    enumValues: '',
    pattern: '',
    maxLength: '',
  };
}

function blankQuery(): QueryRow {
  return { name: '', source: 'const', value: '', constKind: 'string' };
}

export default function ToolFormRoute() {
  const { id } = useParams();
  const editing = id !== undefined;
  const navigate = useNavigate();
  const client = useQueryClient();
  const existing = useGetTool(id ?? '', { query: { enabled: editing } });
  const connections = useListConnections();
  const create = useCreateTool();
  const publish = usePublishToolVersion();
  const [form, setForm] = useState<ToolForm>(emptyForm);
  const [errors, setErrors] = useState<FormErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(!editing);

  useEffect(() => {
    if (existing.data && !loaded) {
      setForm(formFromDefinition(existing.data.current.definition));
      setLoaded(true);
    }
  }, [existing.data, loaded]);

  const set = <K extends keyof ToolForm>(key: K, value: ToolForm[K]) =>
    setForm((current) => ({ ...current, [key]: value }));
  const setInput = (index: number, patch: Partial<InputRow>) =>
    set(
      'inputs',
      form.inputs.map((row, i) => (i === index ? { ...row, ...patch } : row)),
    );
  const setField = (index: number, patch: Partial<FieldRow>) =>
    set(
      'fields',
      form.fields.map((row, i) => (i === index ? { ...row, ...patch } : row)),
    );

  const setQuery = (index: number, patch: Partial<QueryRow>) =>
    set(
      'query',
      form.query.map((row, i) => (i === index ? { ...row, ...patch } : row)),
    );
  const setProbe = (name: string, value: string) =>
    setForm((current) => ({ ...current, probe: { ...current.probe, [name]: value } }));

  const pending = create.isPending || publish.isPending;

  const submit = () => {
    setServerError(null);
    const { definition, errors: found } = buildDefinition(form);
    setErrors(found);
    if (!definition) return;
    const onError = (caught: unknown) =>
      setServerError(caught instanceof ApiError ? caught.message : 'The tool could not be saved.');
    if (editing && id) {
      publish.mutate(
        { id, data: { definition } },
        {
          onSuccess: () => {
            void client.invalidateQueries({ queryKey: getGetToolQueryKey(id) });
            void client.invalidateQueries({ queryKey: getListToolsQueryKey() });
            toast.success('Saved as a new version.');
            navigate(`/dashboard/tools/${id}`);
          },
          onError,
        },
      );
      return;
    }
    create.mutate(
      { data: { definition } },
      {
        onSuccess: (created) => {
          void client.invalidateQueries({ queryKey: getListToolsQueryKey() });
          toast.success('Tool created.');
          navigate(`/dashboard/tools/${created.id}`);
        },
        onError,
      },
    );
  };

  if (editing && existing.isError) {
    return (
      <ErrorCard
        title="This tool did not load"
        message={existing.error.message}
        onRetry={() => void existing.refetch()}
      />
    );
  }
  if (editing && !loaded) return <SkeletonCard className="h-96" />;

  const probeNames = probeNamesOf(form);

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      className="flex flex-col gap-6"
    >
      <PageHeader
        back={
          editing && id
            ? { to: `/dashboard/tools/${id}`, label: 'Back to the tool' }
            : { to: '/dashboard/tools', label: 'Back to tools' }
        }
        title={editing ? `Edit ${form.name}` : 'New tool'}
        subtitle={
          editing
            ? 'Saving publishes a new version. Past decisions keep the version they used.'
            : 'A read-only GET call the agent may make.'
        }
      />
      {editing ? null : <CurlImport onApply={setForm} />}
      {serverError ? <Banner variant="danger">{serverError}</Banner> : null}
      {Object.keys(errors).length > 0 ? (
        <Banner variant="danger" title="Fix these before saving">
          {Object.keys(errors).length} fields need attention.
        </Banner>
      ) : null}

      <SectionCard title="Basics">
        <div className="grid grid-cols-2 gap-4 max-md:grid-cols-1">
          <Field label="Name" hint="Lowercase with underscores." error={errors.name}>
            {({ id: fid, describedBy, invalid }) => (
              <Input
                id={fid}
                aria-describedby={describedBy}
                invalid={invalid}
                value={form.name}
                disabled={editing}
                onChange={(e) => set('name', e.target.value)}
              />
            )}
          </Field>
          <Field label="Connection" error={errors.connection}>
            {({ id: fid, describedBy, invalid }) => (
              <Select
                id={fid}
                aria-describedby={describedBy}
                aria-invalid={invalid || undefined}
                value={form.connection}
                onChange={(e) => set('connection', e.target.value)}
                className="w-full"
              >
                <option value="">Choose…</option>
                {(connections.data?.items ?? []).map((c) => (
                  <option key={c.id} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <div className="col-span-2 max-md:col-span-1">
            <Field label="Description" error={errors.description}>
              {({ id: fid, describedBy, invalid }) => (
                <Textarea
                  id={fid}
                  aria-describedby={describedBy}
                  invalid={invalid}
                  value={form.description}
                  onChange={(e) => set('description', e.target.value)}
                />
              )}
            </Field>
          </div>
          <div className="col-span-2 max-md:col-span-1">
            <Field label="Path" hint="GET only. Use {input_name} placeholders." error={errors.path}>
              {({ id: fid, describedBy, invalid }) => (
                <Input
                  id={fid}
                  aria-describedby={describedBy}
                  invalid={invalid}
                  className="font-mono"
                  value={form.path}
                  onChange={(e) => set('path', e.target.value)}
                />
              )}
            </Field>
          </div>
        </div>
      </SectionCard>

      <SectionCard
        title="Query parameters"
        description="Parameters added after the path, such as ?customer=…. Values can come from the case, a fixed value, or one of the inputs below."
        action={
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => set('query', [...form.query, blankQuery()])}
          >
            <AppIcon name="common.plus" size={16} />
            Add parameter
          </Button>
        }
      >
        {form.query.length === 0 ? (
          <p className="text-small text-text-2">This tool sends no query parameters.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {form.query.map((row, index) => (
              <li
                key={index}
                className="grid grid-cols-[1fr_12rem_1fr_auto] items-start gap-3 max-md:grid-cols-1"
              >
                <Field label="Parameter" error={errors[`query.${index}.name`]}>
                  {({ id: fid, describedBy, invalid }) => (
                    <Input
                      id={fid}
                      aria-describedby={describedBy}
                      invalid={invalid}
                      className="font-mono"
                      value={row.name}
                      onChange={(e) => setQuery(index, { name: e.target.value })}
                    />
                  )}
                </Field>
                <Field label="Value comes from">
                  {({ id: fid }) => (
                    <Select
                      id={fid}
                      value={row.source}
                      onChange={(e) =>
                        setQuery(index, { source: e.target.value as QueryRow['source'] })
                      }
                      className="w-full"
                    >
                      <option value="case">A case field</option>
                      <option value="const">A fixed value</option>
                      <option value="input">An input</option>
                    </Select>
                  )}
                </Field>
                <Field
                  label={
                    row.source === 'case'
                      ? 'Case field'
                      : row.source === 'input'
                        ? 'Input'
                        : 'Value'
                  }
                  error={errors[`query.${index}.value`]}
                >
                  {({ id: fid, describedBy, invalid }) => (
                    <Input
                      id={fid}
                      aria-describedby={describedBy}
                      invalid={invalid}
                      value={row.value}
                      onChange={(e) => setQuery(index, { value: e.target.value })}
                    />
                  )}
                </Field>
                <Button
                  type="button"
                  variant="ghost"
                  className="mt-5.5 max-md:mt-0"
                  onClick={() =>
                    set(
                      'query',
                      form.query.filter((_, i) => i !== index),
                    )
                  }
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      <SectionCard
        title="Inputs"
        action={
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => set('inputs', [...form.inputs, blankInput()])}
          >
            <AppIcon name="common.plus" size={16} />
            Add input
          </Button>
        }
      >
        {form.inputs.length === 0 ? (
          <p className="text-small text-text-2">This tool takes no input.</p>
        ) : (
          <ul className="flex flex-col gap-4">
            {form.inputs.map((row, index) => (
              <li
                key={index}
                className="grid grid-cols-4 gap-3 rounded-md border border-border p-3 max-md:grid-cols-1"
              >
                <Field label="Name" error={errors[`inputs.${index}.name`]}>
                  {({ id: fid, describedBy, invalid }) => (
                    <Input
                      id={fid}
                      aria-describedby={describedBy}
                      invalid={invalid}
                      value={row.name}
                      onChange={(e) => setInput(index, { name: e.target.value })}
                    />
                  )}
                </Field>
                <Field label="Type">
                  {({ id: fid }) => (
                    <Select
                      id={fid}
                      value={row.type}
                      onChange={(e) =>
                        setInput(index, { type: e.target.value as InputRow['type'] })
                      }
                      className="w-full"
                    >
                      {TYPES.map((t) => (
                        <option key={t}>{t}</option>
                      ))}
                    </Select>
                  )}
                </Field>
                <Field label="Value comes from">
                  {({ id: fid }) => (
                    <Select
                      id={fid}
                      value={row.source}
                      onChange={(e) =>
                        setInput(index, { source: e.target.value as InputRow['source'] })
                      }
                      className="w-full"
                    >
                      <option value="case">A case field</option>
                      <option value="const">A fixed value</option>
                      <option value="model">The model</option>
                    </Select>
                  )}
                </Field>
                {row.source === 'model' ? (
                  <Field
                    label="Allowed values"
                    hint="Comma separated"
                    error={errors[`inputs.${index}.enum`]}
                  >
                    {({ id: fid, describedBy, invalid }) => (
                      <Input
                        id={fid}
                        aria-describedby={describedBy}
                        invalid={invalid}
                        value={row.enumValues}
                        onChange={(e) => setInput(index, { enumValues: e.target.value })}
                      />
                    )}
                  </Field>
                ) : (
                  <Field
                    label={row.source === 'case' ? 'Case field' : 'Value'}
                    error={errors[`inputs.${index}.bind`]}
                  >
                    {({ id: fid, describedBy, invalid }) => (
                      <Input
                        id={fid}
                        aria-describedby={describedBy}
                        invalid={invalid}
                        value={row.bindValue}
                        onChange={(e) => setInput(index, { bindValue: e.target.value })}
                      />
                    )}
                  </Field>
                )}
                <Field label="Description" error={errors[`inputs.${index}.description`]}>
                  {({ id: fid, describedBy }) => (
                    <Input
                      id={fid}
                      aria-describedby={describedBy}
                      value={row.description}
                      onChange={(e) => setInput(index, { description: e.target.value })}
                    />
                  )}
                </Field>
                {row.type === 'string' ? (
                  <>
                    <Field
                      label="Pattern"
                      hint="Optional regular expression"
                      error={errors[`inputs.${index}.pattern`]}
                    >
                      {({ id: fid, describedBy, invalid }) => (
                        <Input
                          id={fid}
                          aria-describedby={describedBy}
                          invalid={invalid}
                          className="font-mono"
                          value={row.pattern}
                          onChange={(e) => setInput(index, { pattern: e.target.value })}
                        />
                      )}
                    </Field>
                    <Field label="Max length" error={errors[`inputs.${index}.maxLength`]}>
                      {({ id: fid, describedBy, invalid }) => (
                        <Input
                          id={fid}
                          aria-describedby={describedBy}
                          invalid={invalid}
                          inputMode="numeric"
                          value={row.maxLength}
                          onChange={(e) => setInput(index, { maxLength: e.target.value })}
                        />
                      )}
                    </Field>
                  </>
                ) : null}
                <div className="flex items-start">
                  <Button
                    type="button"
                    variant="ghost"
                    className="mt-5.5 max-md:mt-0"
                    onClick={() =>
                      set(
                        'inputs',
                        form.inputs.filter((_, i) => i !== index),
                      )
                    }
                  >
                    Remove
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      <SectionCard title="Response" description="Only the fields listed here reach the model.">
        <div className="flex flex-col gap-4">
          <Field
            label="Sample response"
            hint="Paste a real response with sensitive values removed."
            error={errors.example}
          >
            {({ id: fid, describedBy, invalid }) => (
              <Textarea
                id={fid}
                aria-describedby={describedBy}
                invalid={invalid}
                className="min-h-40 font-mono"
                value={form.example}
                onChange={(e) => set('example', e.target.value)}
              />
            )}
          </Field>
          <div className="grid grid-cols-2 gap-4 max-md:grid-cols-1">
            <Field
              label="Largest response (bytes)"
              hint="Bigger responses are rejected."
              error={errors.maxBytes}
            >
              {({ id: fid, describedBy, invalid }) => (
                <Input
                  id={fid}
                  aria-describedby={describedBy}
                  invalid={invalid}
                  inputMode="numeric"
                  value={form.maxBytes}
                  onChange={(e) => set('maxBytes', e.target.value)}
                />
              )}
            </Field>
            <Field
              label="Cache for (seconds)"
              hint="0 means every call goes to the system."
              error={errors.cacheSeconds}
            >
              {({ id: fid, describedBy, invalid }) => (
                <Input
                  id={fid}
                  aria-describedby={describedBy}
                  invalid={invalid}
                  inputMode="numeric"
                  value={form.cacheSeconds}
                  onChange={(e) => set('cacheSeconds', e.target.value)}
                />
              )}
            </Field>
          </div>
          {errors.fields ? (
            <p role="alert" className="text-small text-danger">
              {errors.fields}
            </p>
          ) : null}
          <ul className="flex flex-col gap-3">
            {form.fields.map((row, index) => (
              <li
                key={index}
                className="grid grid-cols-[1fr_2fr_1.25fr_9rem_9rem_auto] items-start gap-3 max-md:grid-cols-1"
              >
                <Field label="Path" error={errors[`fields.${index}.path`]}>
                  {({ id: fid, describedBy, invalid }) => (
                    <Input
                      id={fid}
                      aria-describedby={describedBy}
                      invalid={invalid}
                      className="font-mono"
                      value={row.path}
                      onChange={(e) => setField(index, { path: e.target.value })}
                    />
                  )}
                </Field>
                <Field label="Meaning" error={errors[`fields.${index}.meaning`]}>
                  {({ id: fid, describedBy, invalid }) => (
                    <Input
                      id={fid}
                      aria-describedby={describedBy}
                      invalid={invalid}
                      value={row.meaning}
                      onChange={(e) => setField(index, { meaning: e.target.value })}
                    />
                  )}
                </Field>
                <Field label="Label for analysts">
                  {({ id: fid }) => (
                    <Input
                      id={fid}
                      placeholder="Same as the meaning"
                      value={row.label}
                      onChange={(e) => setField(index, { label: e.target.value })}
                    />
                  )}
                </Field>
                <Field label="Mask">
                  {({ id: fid }) => (
                    <Select
                      id={fid}
                      value={row.mask}
                      onChange={(e) =>
                        setField(index, { mask: e.target.value as FieldRow['mask'] })
                      }
                      className="w-full"
                    >
                      {MASKS.map((m) => (
                        <option key={m}>{m}</option>
                      ))}
                    </Select>
                  )}
                </Field>
                <Field label="Kind">
                  {({ id: fid }) => (
                    <Select
                      id={fid}
                      value={row.kind}
                      onChange={(e) =>
                        setField(index, { kind: e.target.value as FieldRow['kind'] })
                      }
                      className="w-full"
                    >
                      <option value="none">Any</option>
                      {FIELD_KINDS.map((k) => (
                        <option key={k} value={k}>
                          {k}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
                <Button
                  type="button"
                  variant="ghost"
                  className="mt-5.5 max-md:mt-0"
                  onClick={() =>
                    set(
                      'fields',
                      form.fields.filter((_, i) => i !== index),
                    )
                  }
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
              onClick={() =>
                set('fields', [
                  ...form.fields,
                  { path: '', meaning: '', label: '', mask: 'none', kind: 'none' },
                ])
              }
            >
              <AppIcon name="common.plus" size={16} />
              Add field
            </Button>
          </div>
        </div>
      </SectionCard>

      <SectionCard title="Limits and checks">
        <div className="grid grid-cols-3 gap-4 max-md:grid-cols-1">
          <Field label="Timeout (ms)" error={errors.timeoutMs}>
            {({ id: fid, describedBy, invalid }) => (
              <Input
                id={fid}
                aria-describedby={describedBy}
                invalid={invalid}
                inputMode="numeric"
                value={form.timeoutMs}
                onChange={(e) => set('timeoutMs', e.target.value)}
              />
            )}
          </Field>
          <Field label="Calls per minute" error={errors.perMinute}>
            {({ id: fid, describedBy, invalid }) => (
              <Input
                id={fid}
                aria-describedby={describedBy}
                invalid={invalid}
                inputMode="numeric"
                value={form.perMinute}
                onChange={(e) => set('perMinute', e.target.value)}
              />
            )}
          </Field>
          <Field label="Check every (seconds)" error={errors.probeIntervalSeconds}>
            {({ id: fid, describedBy, invalid }) => (
              <Input
                id={fid}
                aria-describedby={describedBy}
                invalid={invalid}
                inputMode="numeric"
                value={form.probeIntervalSeconds}
                onChange={(e) => set('probeIntervalSeconds', e.target.value)}
              />
            )}
          </Field>
        </div>
        <div className="mt-5 flex flex-col gap-3">
          <div>
            <h3 className="text-h4">Check values</h3>
            <p className="text-small text-text-3">
              {probeNames.length === 0
                ? 'This tool has no inputs, so the scheduled check can call it as is.'
                : 'Real values the scheduled check uses to call the tool. Fill in all of them to turn checks on; leave any blank and the tool is not checked.'}
            </p>
          </div>
          {probeNames.length > 0 ? (
            <div className="grid grid-cols-2 gap-4 max-md:grid-cols-1">
              {probeNames.map((item) => (
                <Field key={item.name} label={item.name} hint={item.type}>
                  {({ id: fid, describedBy }) => (
                    <Input
                      id={fid}
                      aria-describedby={describedBy}
                      className="font-mono"
                      value={form.probe[item.name] ?? ''}
                      onChange={(e) => setProbe(item.name, e.target.value)}
                    />
                  )}
                </Field>
              ))}
            </div>
          ) : null}
        </div>
      </SectionCard>

      <div className="flex items-center gap-3">
        <Button type="submit" variant="primary" loading={pending} loadingLabel="Saving…">
          {editing ? 'Publish new version' : 'Create tool'}
        </Button>
        <Link
          to={editing && id ? `/dashboard/tools/${id}` : '/dashboard/tools'}
          className={buttonStyles({ variant: 'ghost' })}
        >
          Cancel
        </Link>
      </div>
    </form>
  );
}
