import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { getListCaseTypesQueryKey, useCreateCaseType } from '~/api/generated/case-types/case-types';
import { useListTools } from '~/api/generated/tools/tools';
import { ApiError } from '~/api/errors';
import { AppIcon } from '~/components/app-icon';
import { Banner } from '~/components/ui/banner';
import { Button } from '~/components/ui/button';
import { Checkbox } from '~/components/ui/checkbox';
import { Dialog } from '~/components/ui/dialog';
import { Field, Input, Textarea } from '~/components/ui/field';
import { Select } from '~/components/ui/select';
import {
  EMPTY_DRAFT,
  NEW_FIELD_TYPES,
  buildDefinition,
  fieldKeyFromLabel,
  keyFromName,
  validateDraft,
  type CaseTypeDraft,
  type DraftField,
  type NewFieldType,
} from '~/lib/case-type-draft';
import { paths } from '~/lib/paths';

interface NewCaseTypeDialogProps {
  open: boolean;
  onClose: () => void;
}

export function NewCaseTypeDialog({ open, onClose }: NewCaseTypeDialogProps) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const tools = useListTools();
  const create = useCreateCaseType();
  const [draft, setDraft] = useState<CaseTypeDraft>(EMPTY_DRAFT);
  const [keyTouched, setKeyTouched] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const errors = validateDraft(draft);
  const shown = showErrors ? errors : {};
  const toolItems = tools.data?.items ?? [];

  const close = () => {
    setDraft(EMPTY_DRAFT);
    setKeyTouched(false);
    setShowErrors(false);
    setError(null);
    onClose();
  };

  const patch = (next: Partial<CaseTypeDraft>) => setDraft((current) => ({ ...current, ...next }));
  const setField = (index: number, next: Partial<DraftField>) =>
    patch({ fields: draft.fields.map((f, i) => (i === index ? { ...f, ...next } : f)) });

  const submit = () => {
    setShowErrors(true);
    if (Object.keys(errors).length > 0) return;
    setError(null);
    create.mutate(
      { data: { definition: buildDefinition(draft) } },
      {
        onSuccess: (created) => {
          void client.invalidateQueries({ queryKey: getListCaseTypesQueryKey() });
          toast.success('Case type created.');
          close();
          void navigate(paths.caseType(created.id));
        },
        onError: (c) =>
          setError(c instanceof ApiError ? c.message : 'The case type could not be created.'),
      },
    );
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title="New case type"
      description="Start with the essentials. You can add outcomes, actions and rules in the editor afterwards."
      size="lg"
      actions={
        <>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button variant="primary" loading={create.isPending} onClick={submit}>
            Create case type
          </Button>
        </>
      }
    >
      <div className="flex max-h-[60vh] flex-col gap-5 overflow-y-auto pr-1">
        {error ? <Banner variant="danger">{error}</Banner> : null}

        <div className="grid grid-cols-3 gap-4 max-md:grid-cols-1">
          <Field label="Name" error={shown.name}>
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                invalid={invalid}
                value={draft.name}
                onChange={(e) =>
                  patch({
                    name: e.target.value,
                    ...(keyTouched ? {} : { key: keyFromName(e.target.value) }),
                  })
                }
              />
            )}
          </Field>
          <Field label="Key" hint="Cannot be changed later." error={shown.key}>
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                invalid={invalid}
                className="font-mono"
                value={draft.key}
                onChange={(e) => {
                  setKeyTouched(true);
                  patch({ key: e.target.value });
                }}
              />
            )}
          </Field>
          <Field label="Resolution window (hours)" error={shown.slaHours}>
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                invalid={invalid}
                inputMode="numeric"
                value={draft.slaHours}
                onChange={(e) => patch({ slaHours: e.target.value })}
              />
            )}
          </Field>
        </div>

        <Field
          label="Instructions for the agent"
          hint="What to check and how to decide. Plain language."
          error={shown.instructions}
        >
          {({ id, describedBy, invalid }) => (
            <Textarea
              id={id}
              aria-describedby={describedBy}
              invalid={invalid}
              value={draft.instructions}
              onChange={(e) => patch({ instructions: e.target.value })}
            />
          )}
        </Field>

        <section aria-labelledby="new-fields-heading" className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 id="new-fields-heading" className="text-h4">
                Intake fields
              </h3>
              <p className="text-small text-text-3">What a case must carry when it is opened.</p>
            </div>
            <Button
              size="sm"
              variant="secondary"
              onClick={() =>
                patch({ fields: [...draft.fields, { key: '', label: '', type: 'string' }] })
              }
            >
              <AppIcon name="common.plus" size={16} />
              Add field
            </Button>
          </div>
          {shown.fields ? <p className="text-small text-danger">{shown.fields}</p> : null}
          <ul className="flex flex-col gap-3">
            {draft.fields.map((field, index) => (
              <li
                key={index}
                className="grid grid-cols-[1fr_1fr_9rem_auto] items-start gap-3 max-md:grid-cols-1"
              >
                <Field label="Label" error={shown[`fields.${index}.label`]}>
                  {({ id, describedBy, invalid }) => (
                    <Input
                      id={id}
                      aria-describedby={describedBy}
                      invalid={invalid}
                      value={field.label}
                      onChange={(e) => {
                        const wasDerived = field.key === fieldKeyFromLabel(field.label);
                        setField(index, {
                          label: e.target.value,
                          ...(wasDerived ? { key: fieldKeyFromLabel(e.target.value) } : {}),
                        });
                      }}
                    />
                  )}
                </Field>
                <Field label="Key" error={shown[`fields.${index}.key`]}>
                  {({ id, describedBy, invalid }) => (
                    <Input
                      id={id}
                      aria-describedby={describedBy}
                      invalid={invalid}
                      className="font-mono"
                      value={field.key}
                      onChange={(e) => setField(index, { key: e.target.value })}
                    />
                  )}
                </Field>
                <Field label="Type">
                  {({ id }) => (
                    <Select
                      id={id}
                      className="w-full"
                      value={field.type}
                      onChange={(e) => setField(index, { type: e.target.value as NewFieldType })}
                    >
                      {NEW_FIELD_TYPES.map((type) => (
                        <option key={type}>{type}</option>
                      ))}
                    </Select>
                  )}
                </Field>
                <Button
                  variant="ghost"
                  className="mt-5.5 max-md:mt-0"
                  disabled={draft.fields.length === 1}
                  onClick={() => patch({ fields: draft.fields.filter((_, i) => i !== index) })}
                >
                  Remove
                </Button>
                {field.type === 'enum' ? (
                  <div className="col-span-4 max-md:col-span-1">
                    <Field
                      label="Allowed values"
                      hint="Separate with commas."
                      error={shown[`fields.${index}.values`]}
                    >
                      {({ id, describedBy, invalid }) => (
                        <Input
                          id={id}
                          aria-describedby={describedBy}
                          invalid={invalid}
                          placeholder="duplicate, fraud, not_received"
                          value={field.values ?? ''}
                          onChange={(e) => setField(index, { values: e.target.value })}
                        />
                      )}
                    </Field>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </section>

        <fieldset className="flex flex-col gap-3">
          <legend className="mb-3 text-h4">Tools the agent may use</legend>
          {shown.tools ? <p className="text-small text-danger">{shown.tools}</p> : null}
          {tools.isLoading ? (
            <p className="text-small text-text-3">Loading tools…</p>
          ) : toolItems.length === 0 ? (
            <Banner variant="warning">
              There are no tools yet. Create a tool first, or start from a pack, which brings its
              own tools.
            </Banner>
          ) : (
            <ul className="grid grid-cols-2 gap-2 max-md:grid-cols-1">
              {toolItems.map((tool) => (
                <li key={tool.id}>
                  <label className="flex items-start gap-2 rounded-md border border-border p-3 text-small">
                    <Checkbox
                      checked={draft.tools.includes(tool.name)}
                      onCheckedChange={(checked) =>
                        patch({
                          tools: checked
                            ? [...draft.tools, tool.name]
                            : draft.tools.filter((name) => name !== tool.name),
                        })
                      }
                    />
                    <span className="flex flex-col">
                      <span className="font-mono text-code">{tool.name}</span>
                      <span className="text-text-3">{tool.description}</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </fieldset>
      </div>
    </Dialog>
  );
}
