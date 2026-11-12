import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { getListCasesQueryKey, useCreateCase } from '~/api/generated/cases/cases';
import { ApiError } from '~/api/errors';
import { useCaseTypeOptions, useIntakeFields } from '~/components/intake/use-intake-fields';
import { Banner } from '~/components/ui/banner';
import { Button } from '~/components/ui/button';
import { Dialog } from '~/components/ui/dialog';
import { Field, Input } from '~/components/ui/field';
import { Select } from '~/components/ui/select';
import { buildIntake, type NewCaseValues } from '~/lib/new-case';
import { paths } from '~/lib/paths';

interface NewCaseDialogProps {
  open: boolean;
  onClose: () => void;
}

const newKey = () => `ui-${crypto.randomUUID()}`;

export function NewCaseDialog({ open, onClose }: NewCaseDialogProps) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const caseTypes = useCaseTypeOptions();
  const [caseTypeId, setCaseTypeId] = useState('');
  const [values, setValues] = useState<NewCaseValues>({});
  const [reference, setReference] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [key, setKey] = useState(newKey);

  const create = useCreateCase({ request: { headers: { 'idempotency-key': key } } });
  const selected = caseTypes.items.find((item) => item.id === caseTypeId);
  const { fields, isLoading } = useIntakeFields(caseTypeId || undefined);
  const built = useMemo(() => buildIntake(fields, values), [fields, values]);
  const errors = showErrors ? built.errors : {};

  const close = () => {
    setCaseTypeId('');
    setValues({});
    setReference('');
    setShowErrors(false);
    setError(null);
    setKey(newKey());
    onClose();
  };

  const submit = () => {
    if (!selected) return;
    setShowErrors(true);
    if (Object.keys(built.errors).length > 0) return;
    setError(null);
    create.mutate(
      {
        data: {
          case_type: selected.key,
          ...(reference.trim() ? { external_ref: reference.trim() } : {}),
          intake: built.intake,
        },
      },
      {
        onSuccess: (created) => {
          void client.invalidateQueries({ queryKey: getListCasesQueryKey() });
          toast.success(created.created ? 'Case opened.' : 'That case already exists.');
          close();
          void navigate(paths.case(created.id));
        },
        onError: (c) => {
          setKey(newKey());
          setError(c instanceof ApiError ? c.message : 'The case could not be opened.');
        },
      },
    );
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title="New case"
      description="Open a case by hand. The agent starts investigating as soon as it is created."
      size="lg"
      actions={
        <>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={create.isPending}
            disabled={!selected}
            onClick={submit}
          >
            Open case
          </Button>
        </>
      }
    >
      <div className="flex max-h-[60vh] flex-col gap-4 overflow-y-auto pr-1">
        {error ? <Banner variant="danger">{error}</Banner> : null}
        <div className="grid grid-cols-2 gap-4 max-md:grid-cols-1">
          <Field label="Case type">
            {({ id }) => (
              <Select
                id={id}
                className="w-full"
                value={caseTypeId}
                onChange={(e) => {
                  setCaseTypeId(e.target.value);
                  setValues({});
                  setShowErrors(false);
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
          <Field label="Your reference" hint="Optional. Shown instead of the case id.">
            {({ id, describedBy }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                maxLength={120}
                value={reference}
                onChange={(e) => setReference(e.target.value)}
              />
            )}
          </Field>
        </div>
        {selected && isLoading ? <p className="text-small text-text-3">Loading fields…</p> : null}
        {selected && !isLoading && fields.length > 0 ? (
          <ul className="grid grid-cols-2 gap-x-4 gap-y-3 max-md:grid-cols-1">
            {fields.map((field) => {
              const hint = field.type === 'money_minor' ? 'Amount in naira.' : undefined;
              const value = values[field.key] ?? '';
              const set = (next: string) =>
                setValues((current) => ({ ...current, [field.key]: next }));
              return (
                <li key={field.key}>
                  <Field
                    label={field.required === false ? `${field.label} (optional)` : field.label}
                    hint={hint}
                    error={errors[field.key]}
                  >
                    {({ id, describedBy, invalid }) =>
                      field.type === 'enum' || field.type === 'boolean' ? (
                        <Select
                          id={id}
                          aria-describedby={describedBy}
                          className="w-full"
                          value={value}
                          onChange={(e) => set(e.target.value)}
                        >
                          {field.type === 'boolean' ? (
                            <>
                              <option value="false">No</option>
                              <option value="true">Yes</option>
                            </>
                          ) : (
                            <>
                              <option value="">Choose</option>
                              {(field.enum ?? []).map((option) => (
                                <option key={option}>{option}</option>
                              ))}
                            </>
                          )}
                        </Select>
                      ) : (
                        <Input
                          id={id}
                          aria-describedby={describedBy}
                          invalid={invalid}
                          type={field.type === 'date' ? 'date' : 'text'}
                          inputMode={
                            field.type === 'integer'
                              ? 'numeric'
                              : field.type === 'money_minor'
                                ? 'decimal'
                                : undefined
                          }
                          value={value}
                          onChange={(e) => set(e.target.value)}
                        />
                      )
                    }
                  </Field>
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>
    </Dialog>
  );
}
