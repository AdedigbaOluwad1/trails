import type { ActionDefinition, CaseTypeDefinition } from '~/api/generated/model';
import { AppIcon } from '~/components/app-icon';
import { Button } from '~/components/ui/button';
import { Checkbox } from '~/components/ui/checkbox';
import { Field, Input } from '~/components/ui/field';
import { Select } from '~/components/ui/select';
import { INTERNAL_OPERATIONS, newAction } from '~/lib/case-type-form';

type Binding = Extract<ActionDefinition, { kind: 'external' }>['params'][string];
type External = Extract<ActionDefinition, { kind: 'external' }>;
type Internal = Extract<ActionDefinition, { kind: 'internal' }>;

type Mode = 'case' | 'tool' | 'action' | 'text' | 'number' | 'boolean';

const MODE_LABELS: Record<Mode, string> = {
  case: 'A case field',
  tool: 'A tool result',
  action: 'The action id',
  text: 'Fixed text',
  number: 'Fixed number',
  boolean: 'Fixed yes or no',
};

const OPERATION_LABELS: Record<Internal['operation'], string> = {
  escalate: 'Escalate the case',
  reject: 'Reject the case',
  close: 'Close the case',
  assign: 'Assign the case',
  note: 'Add a note',
  inquiry: 'Ask an outside party (set in the pack file)',
};

function modeOf(binding: Binding): Mode {
  if ('from' in binding) {
    if (binding.from === 'action.id') return 'action';
    return binding.from.startsWith('tool.') ? 'tool' : 'case';
  }
  if (typeof binding.const === 'number') return 'number';
  if (typeof binding.const === 'boolean') return 'boolean';
  return 'text';
}

function valueOf(binding: Binding): string {
  return 'from' in binding ? binding.from : binding.const === null ? '' : String(binding.const);
}

function bindingFor(mode: Mode, value: string): Binding {
  switch (mode) {
    case 'case':
      return { from: value.startsWith('case.') ? value : 'case.' };
    case 'tool':
      return { from: value.startsWith('tool.') ? value : 'tool.' };
    case 'action':
      return { from: 'action.id' };
    case 'number':
      return { const: value.trim() === '' || Number.isNaN(Number(value)) ? 0 : Number(value) };
    case 'boolean':
      return { const: value === 'true' };
    default:
      return { const: value };
  }
}

interface ActionsEditorProps {
  draft: CaseTypeDefinition;
  errors: Record<string, string>;
  webhookNames: readonly string[];
  facts: readonly string[];
  onChange: (actions: ActionDefinition[]) => void;
}

export function ActionsEditor({
  draft,
  errors,
  webhookNames,
  facts,
  onChange,
}: ActionsEditorProps) {
  const actions = draft.actions ?? [];
  const outcomes = draft.outcomes;
  const update = (index: number, next: ActionDefinition) =>
    onChange(actions.map((a, i) => (i === index ? next : a)));
  const listId = 'action-binding-facts';

  return (
    <div className="flex flex-col gap-4">
      <p className="text-small text-text-2">
        An action is what trails does once the agent has chosen an outcome. It hangs off one
        outcome: when a case reaches that outcome, the action is proposed. External actions send a
        signed webhook to a system you own, and by default wait for a person to approve. Internal
        actions change the case itself.
      </p>
      <datalist id={listId}>
        {facts
          .filter((f) => f.startsWith('case.') || f.startsWith('tool.'))
          .map((f) => (
            <option key={f} value={f} />
          ))}
      </datalist>
      {actions.length === 0 ? (
        <p className="rounded-md border border-dashed border-border p-4 text-small text-text-3">
          No actions yet. Without one, an outcome is recorded but nothing is sent.
        </p>
      ) : null}
      {actions.map((action, i) => {
        const at = `actions.${i}`;
        return (
          <section
            key={i}
            aria-label={`Action ${action.key || i + 1}`}
            className="rounded-lg border border-border bg-surface shadow-card"
          >
            <header className="flex items-center justify-between gap-4 border-b border-border px-5 py-3">
              <h3 className="text-h4">
                {action.key || `Action ${i + 1}`}{' '}
                <span className="text-small font-normal text-text-3">
                  {action.kind === 'external' ? 'sends a webhook' : 'changes the case'}
                </span>
              </h3>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => onChange(actions.filter((_, n) => n !== i))}
              >
                Remove
              </Button>
            </header>
            <div className="flex flex-col gap-4 p-5">
              <div className="grid grid-cols-3 gap-3 max-md:grid-cols-1">
                <Field label="Key" error={errors[`${at}.key`]}>
                  {({ id, describedBy, invalid }) => (
                    <Input
                      id={id}
                      aria-describedby={describedBy}
                      invalid={invalid}
                      className="font-mono"
                      value={action.key}
                      onChange={(e) => update(i, { ...action, key: e.target.value })}
                    />
                  )}
                </Field>
                <Field
                  label="Runs when the outcome is"
                  hint="The action is proposed when a case reaches this outcome."
                  error={errors[`${at}.on_outcome`]}
                >
                  {({ id, describedBy, invalid }) => (
                    <Select
                      id={id}
                      aria-describedby={describedBy}
                      aria-invalid={invalid || undefined}
                      className="w-full"
                      value={action.on_outcome}
                      onChange={(e) => update(i, { ...action, on_outcome: e.target.value })}
                    >
                      {outcomes.some((o) => o.key === action.on_outcome) ? null : (
                        <option value={action.on_outcome}>{action.on_outcome || 'Choose'}</option>
                      )}
                      {outcomes.map((o) => (
                        <option key={o.key} value={o.key}>
                          {o.label || o.key}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
                <Field label="What it does">
                  {({ id }) => (
                    <Select
                      id={id}
                      className="w-full"
                      value={action.kind === 'external' ? 'external' : action.operation}
                      onChange={(e) => {
                        const value = e.target.value;
                        if (value === 'external') {
                          if (action.kind === 'external') return;
                          update(i, {
                            ...newAction('external', action.on_outcome),
                            key: action.key,
                            description: action.description,
                          });
                          return;
                        }
                        update(
                          i,
                          action.kind === 'internal'
                            ? { ...action, operation: value as Internal['operation'] }
                            : ({
                                ...newAction('internal', action.on_outcome),
                                key: action.key,
                                description: action.description,
                                operation: value as Internal['operation'],
                              } as Internal),
                        );
                      }}
                    >
                      <option value="external">Send a webhook</option>
                      {action.kind === 'internal' && action.operation === 'inquiry' ? (
                        <option value="inquiry">{OPERATION_LABELS.inquiry}</option>
                      ) : null}
                      {INTERNAL_OPERATIONS.map((op) => (
                        <option key={op} value={op}>
                          {OPERATION_LABELS[op]}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
              </div>
              <Field label="Description" error={errors[`${at}.description`]}>
                {({ id, describedBy, invalid }) => (
                  <Input
                    id={id}
                    aria-describedby={describedBy}
                    invalid={invalid}
                    value={action.description ?? ''}
                    onChange={(e) =>
                      update(i, { ...action, description: e.target.value || undefined })
                    }
                  />
                )}
              </Field>
              <label className="flex items-center gap-2 text-small">
                <Checkbox
                  checked={action.requires_approval ?? action.kind === 'external'}
                  onCheckedChange={(checked) =>
                    update(i, { ...action, requires_approval: checked })
                  }
                />
                A person must approve it before it runs
              </label>
              {action.kind === 'external' ? (
                <ExternalFields
                  action={action}
                  at={at}
                  errors={errors}
                  tools={draft.tools.map((t) => t.name)}
                  webhookNames={webhookNames}
                  listId={listId}
                  onChange={(next) => update(i, next)}
                />
              ) : null}
            </div>
          </section>
        );
      })}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          onClick={() => onChange([...actions, newAction('external', outcomes[0]?.key ?? '')])}
        >
          <AppIcon name="common.plus" size={16} />
          Add webhook action
        </Button>
        <Button
          variant="secondary"
          onClick={() => onChange([...actions, newAction('internal', outcomes[0]?.key ?? '')])}
        >
          <AppIcon name="common.plus" size={16} />
          Add case action
        </Button>
      </div>
    </div>
  );
}

interface ExternalFieldsProps {
  action: External;
  at: string;
  errors: Record<string, string>;
  tools: readonly string[];
  webhookNames: readonly string[];
  listId: string;
  onChange: (next: External) => void;
}

function ExternalFields({
  action,
  at,
  errors,
  tools,
  webhookNames,
  listId,
  onChange,
}: ExternalFieldsProps) {
  const params = Object.entries(action.params);
  const setParams = (next: [string, Binding][]) =>
    onChange({ ...action, params: Object.fromEntries(next) });
  const confirm = action.confirm_with;

  return (
    <>
      <Field
        label="Webhook endpoint"
        hint="The name of an endpoint in Settings, Webhooks. Its signing secret is used."
        error={errors[`${at}.endpoint`]}
      >
        {({ id, describedBy, invalid }) => (
          <>
            <Input
              id={id}
              aria-describedby={describedBy}
              invalid={invalid}
              list={`${id}-endpoints`}
              className="font-mono"
              value={action.delivery.endpoint}
              onChange={(e) =>
                onChange({ ...action, delivery: { type: 'webhook', endpoint: e.target.value } })
              }
            />
            <datalist id={`${id}-endpoints`}>
              {webhookNames.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </>
        )}
      </Field>

      <section aria-label="What is sent" className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h4 className="text-h4">What is sent</h4>
            <p className="text-small text-text-3">
              Each parameter is filled from the case, a tool result or a fixed value.
            </p>
          </div>
          <Button
            size="sm"
            variant="secondary"
            onClick={() =>
              setParams([...params, [`param_${params.length + 1}`, { from: 'case.' }]])
            }
          >
            <AppIcon name="common.plus" size={16} />
            Add parameter
          </Button>
        </div>
        {params.length === 0 ? (
          <p className="text-small text-text-3">
            No parameters. The receiver gets the action id and case id only.
          </p>
        ) : null}
        <ul className="flex flex-col gap-3">
          {params.map(([name, binding], p) => {
            const mode = modeOf(binding);
            const replace = (nextName: string, nextBinding: Binding) =>
              setParams(params.map((entry, n) => (n === p ? [nextName, nextBinding] : entry)));
            return (
              <li
                key={p}
                className="grid grid-cols-[1fr_11rem_1.4fr_auto] items-start gap-3 max-md:grid-cols-1"
              >
                <Field label="Parameter" error={errors[`${at}.params.${name}`]}>
                  {({ id, describedBy, invalid }) => (
                    <Input
                      id={id}
                      aria-describedby={describedBy}
                      invalid={invalid}
                      className="font-mono"
                      value={name}
                      onChange={(e) => replace(e.target.value, binding)}
                    />
                  )}
                </Field>
                <Field label="Filled from">
                  {({ id }) => (
                    <Select
                      id={id}
                      className="w-full"
                      value={mode}
                      onChange={(e) => replace(name, bindingFor(e.target.value as Mode, ''))}
                    >
                      {(Object.keys(MODE_LABELS) as Mode[]).map((m) => (
                        <option key={m} value={m}>
                          {MODE_LABELS[m]}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
                <Field label="Value">
                  {({ id }) =>
                    mode === 'action' ? (
                      <Input id={id} disabled value="action.id" className="font-mono" readOnly />
                    ) : mode === 'boolean' ? (
                      <Select
                        id={id}
                        className="w-full"
                        value={valueOf(binding) === 'true' ? 'true' : 'false'}
                        onChange={(e) => replace(name, bindingFor('boolean', e.target.value))}
                      >
                        <option value="true">Yes</option>
                        <option value="false">No</option>
                      </Select>
                    ) : (
                      <Input
                        id={id}
                        list={mode === 'case' || mode === 'tool' ? listId : undefined}
                        className={mode === 'case' || mode === 'tool' ? 'font-mono' : undefined}
                        inputMode={mode === 'number' ? 'numeric' : undefined}
                        value={valueOf(binding)}
                        onChange={(e) => replace(name, bindingFor(mode, e.target.value))}
                      />
                    )
                  }
                </Field>
                <Button
                  variant="ghost"
                  className="mt-5.5 max-md:mt-0"
                  onClick={() => setParams(params.filter((_, n) => n !== p))}
                >
                  Remove
                </Button>
              </li>
            );
          })}
        </ul>
      </section>

      <section aria-label="Limits and checks" className="flex flex-col gap-3">
        <h4 className="text-h4">Limits and checks</h4>
        <Field
          label="Largest amount it may send (kobo)"
          hint="Optional. 250000 kobo is 2,500 naira. Larger amounts are blocked."
          error={errors[`${at}.max_amount_minor`]}
        >
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              invalid={invalid}
              inputMode="numeric"
              className="w-48"
              value={action.max_amount_minor === undefined ? '' : String(action.max_amount_minor)}
              onChange={(e) =>
                onChange({
                  ...action,
                  max_amount_minor:
                    e.target.value.trim() === '' ? undefined : Number(e.target.value),
                })
              }
            />
          )}
        </Field>
        <label className="flex items-center gap-2 text-small">
          <Checkbox
            checked={confirm !== undefined}
            onCheckedChange={(checked) =>
              onChange({
                ...action,
                confirm_with: checked
                  ? { tool: tools[0] ?? '', expect: { path: '', eq: '' } }
                  : undefined,
              })
            }
          />
          Check with a tool right before it runs
        </label>
        {confirm ? (
          <div className="grid grid-cols-3 gap-3 max-md:grid-cols-1">
            <Field label="Tool" error={errors[`${at}.confirm_tool`]}>
              {({ id, describedBy, invalid }) => (
                <Select
                  id={id}
                  aria-describedby={describedBy}
                  aria-invalid={invalid || undefined}
                  className="w-full"
                  value={confirm.tool}
                  onChange={(e) =>
                    onChange({ ...action, confirm_with: { ...confirm, tool: e.target.value } })
                  }
                >
                  {tools.includes(confirm.tool) ? null : (
                    <option value={confirm.tool}>{confirm.tool || 'Choose a tool'}</option>
                  )}
                  {tools.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Field in its result" error={errors[`${at}.confirm_path`]}>
              {({ id, describedBy, invalid }) => (
                <Input
                  id={id}
                  aria-describedby={describedBy}
                  invalid={invalid}
                  className="font-mono"
                  value={confirm.expect.path}
                  onChange={(e) =>
                    onChange({
                      ...action,
                      confirm_with: {
                        ...confirm,
                        expect: { ...confirm.expect, path: e.target.value },
                      },
                    })
                  }
                />
              )}
            </Field>
            <Field label="Must equal">
              {({ id }) => (
                <Input
                  id={id}
                  value={String(confirm.expect.eq ?? '')}
                  onChange={(e) =>
                    onChange({
                      ...action,
                      confirm_with: {
                        ...confirm,
                        expect: { ...confirm.expect, eq: e.target.value },
                      },
                    })
                  }
                />
              )}
            </Field>
          </div>
        ) : null}
      </section>
    </>
  );
}
