import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  getGetCaseTypeQueryKey,
  getListCaseTypesQueryKey,
  useGetCaseType,
  usePublishCaseTypeVersion,
} from '~/api/generated/case-types/case-types';
import { useListTools, getGetToolQueryOptions } from '~/api/generated/tools/tools';
import { useListWebhooks } from '~/api/generated/settings/settings';
import type {
  ActionDefinition,
  CaseTypeDefinition,
  IntakeField,
  IntakeSchemaCurrency,
  OutcomeDefinition,
  Rule,
} from '~/api/generated/model';
import { CURRENCIES } from '@trails/shared';
import { ApiError } from '~/api/errors';
import { AppIcon } from '~/components/app-icon';
import { ActionsEditor } from '~/components/case-types/actions-editor';
import { IntakeFieldExtras } from '~/components/case-types/intake-field-extras';
import { ExpressionEditor } from '~/components/rules/expression-editor';
import { PublishDialog } from '~/components/rules/publish-dialog';
import { Banner } from '~/components/ui/banner';
import { Button, buttonStyles } from '~/components/ui/button';
import { Checkbox } from '~/components/ui/checkbox';
import { ErrorCard } from '~/components/ui/error-card';
import { Field, Input, Textarea } from '~/components/ui/field';
import { PageHeader } from '~/components/ui/page-header';
import { RelativeTime } from '~/components/ui/relative-time';
import { SectionCard } from '~/components/ui/section-card';
import { Select } from '~/components/ui/select';
import { SkeletonCard } from '~/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '~/components/ui/tabs';
import { factsFor, validateDefinition } from '~/lib/case-type-form';
import { clearDraft, loadDraft, saveDraft } from '~/lib/draft-storage';
import { newLeaf } from '~/lib/rules';

export function meta() {
  return [{ title: 'Case type · trails' }];
}

const FIELD_TYPES: IntakeField['type'][] = [
  'string',
  'integer',
  'money_minor',
  'boolean',
  'date',
  'enum',
];

function clone(def: CaseTypeDefinition): CaseTypeDefinition {
  return structuredClone(def);
}

export default function CaseTypeDetail() {
  const { id = '' } = useParams();
  const client = useQueryClient();
  const detail = useGetCaseType(id);
  const tools = useListTools();
  const toolVersions = useMemo(() => tools.data?.items ?? [], [tools.data]);
  const publish = usePublishCaseTypeVersion();
  const [draft, setDraft] = useState<CaseTypeDefinition | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [publishError, setPublishError] = useState<string | null>(null);
  const [restored, setRestored] = useState(false);
  const webhooks = useListWebhooks();
  const webhookNames = useMemo(
    () => (webhooks.data?.items ?? []).map((hook) => hook.name),
    [webhooks.data],
  );

  const published = detail.data?.current?.definition ?? null;
  const versionId = detail.data?.current?.id ?? '';
  const loadedFor = useRef('');

  useEffect(() => {
    if (!published || draft) return;
    const stored = loadDraft(id, versionId);
    if (stored && JSON.stringify(stored) !== JSON.stringify(published)) {
      setDraft(stored);
      setRestored(true);
    } else {
      setDraft(clone(published));
    }
    loadedFor.current = `${id}:${versionId}`;
  }, [published, draft, id, versionId]);

  useEffect(() => {
    if (!draft || !published || loadedFor.current !== `${id}:${versionId}`) return;
    if (JSON.stringify(draft) === JSON.stringify(published)) clearDraft(id, versionId);
    else saveDraft(id, versionId, draft);
  }, [draft, published, id, versionId]);

  const toolQueries = useQueries({
    queries: (draft?.tools ?? []).map((ref) => {
      const summary = (tools.data?.items ?? []).find((t) => t.name === ref.name);
      return {
        ...getGetToolQueryOptions(summary?.id ?? ''),
        enabled: Boolean(summary),
      };
    }),
  });
  const toolDefinitions = useMemo(
    () =>
      toolQueries.flatMap((q) => (q.data?.current?.definition ? [q.data.current.definition] : [])),
    [toolQueries],
  );

  const errors = useMemo(() => (draft ? validateDefinition(draft) : {}), [draft]);
  const dirty = draft && published ? JSON.stringify(draft) !== JSON.stringify(published) : false;
  const rulesChanged =
    draft && published
      ? JSON.stringify([draft.rules, draft.default]) !==
        JSON.stringify([published.rules, published.default])
      : false;

  const facts = useMemo(
    () => (draft ? factsFor(draft, toolDefinitions) : []),
    [draft, toolDefinitions],
  );

  if (detail.isError) {
    return (
      <ErrorCard
        title="This case type did not load"
        message={detail.error instanceof ApiError ? detail.error.message : 'Try again.'}
        onRetry={() => void detail.refetch()}
        action={
          <Link to="/dashboard/case-types" className={buttonStyles({ variant: 'secondary' })}>
            Back to case types
          </Link>
        }
      />
    );
  }
  if (detail.isPending || !draft || !published) {
    if (detail.data && !detail.data.current) {
      return <Banner variant="warning">This case type has no published version yet.</Banner>;
    }
    return <SkeletonCard className="h-96" />;
  }

  const set = (patch: Partial<CaseTypeDefinition>) => setDraft({ ...draft, ...patch });
  const rules: Rule[] = draft.rules ?? [];
  const errorCount = Object.keys(errors).length;
  const outcomeOptions = draft.outcomes.map((o) => o.key);

  const setField = (i: number, patch: Partial<IntakeField>) =>
    set({
      intake: {
        ...draft.intake,
        fields: draft.intake.fields.map((f, n) => (n === i ? { ...f, ...patch } : f)),
      },
    });
  const setOutcome = (i: number, patch: Partial<OutcomeDefinition>) =>
    set({ outcomes: draft.outcomes.map((o, n) => (n === i ? { ...o, ...patch } : o)) });
  const setRule = (i: number, patch: Partial<Rule>) =>
    set({ rules: rules.map((r, n) => (n === i ? { ...r, ...patch } : r)) });

  const confirmPublish = (note: string) => {
    setPublishError(null);
    publish.mutate(
      { id, data: { definition: draft, ...(note.trim() ? { note: note.trim() } : {}) } },
      {
        onSuccess: (version) => {
          void client.invalidateQueries({ queryKey: getGetCaseTypeQueryKey(id) });
          void client.invalidateQueries({ queryKey: getListCaseTypesQueryKey() });
          clearDraft(id);
          setRestored(false);
          setPublishing(false);
          setDraft(null);
          toast.success(`Published version ${version?.version ?? ''}.`);
        },
        onError: (caught) =>
          setPublishError(
            caught instanceof ApiError ? caught.message : 'The version could not be published.',
          ),
      },
    );
  };

  return (
    <>
      <PageHeader
        back={{ to: '/dashboard/case-types', label: 'Back to case types' }}
        title={detail.data.name}
        subtitle={`Version ${detail.data.current?.version ?? 0} is live. Changes below are a draft until you publish.`}
        actions={
          <>
            <Button
              variant="ghost"
              disabled={!dirty}
              onClick={() => {
                clearDraft(id, versionId);
                setRestored(false);
                setDraft(clone(published));
              }}
            >
              Discard changes
            </Button>
            <Button
              variant="primary"
              disabled={!dirty || errorCount > 0}
              onClick={() => setPublishing(true)}
            >
              Review and publish
            </Button>
          </>
        }
      />
      {restored && dirty ? (
        <Banner
          variant="info"
          title="Restored your unpublished changes"
          className="mb-6"
          onDismiss={() => setRestored(false)}
        >
          They were saved in this browser. Publish them, or choose Discard changes to go back to the
          live version.
        </Banner>
      ) : null}
      {errorCount > 0 ? (
        <Banner variant="danger" title="This draft can't be published yet" className="mb-6">
          {errorCount} {errorCount === 1 ? 'problem needs' : 'problems need'} fixing. They are
          marked in each section.
        </Banner>
      ) : null}

      <Tabs defaultValue="basics">
        <TabsList label="Case type sections">
          <TabsTrigger value="basics">Basics</TabsTrigger>
          <TabsTrigger value="intake">Intake</TabsTrigger>
          <TabsTrigger value="tools">Tools</TabsTrigger>
          <TabsTrigger value="outcomes">Outcomes</TabsTrigger>
          <TabsTrigger value="actions">Actions</TabsTrigger>
          <TabsTrigger value="rules">Rules</TabsTrigger>
          <TabsTrigger value="versions">Versions</TabsTrigger>
        </TabsList>

        <TabsContent value="basics" className="mt-6">
          <SectionCard title="Basics">
            <div className="flex flex-col gap-4">
              <Field label="Name" error={errors.name}>
                {({ id: fid, describedBy, invalid }) => (
                  <Input
                    id={fid}
                    aria-describedby={describedBy}
                    invalid={invalid}
                    value={draft.name}
                    onChange={(e) => set({ name: e.target.value })}
                  />
                )}
              </Field>
              <Field
                label="Instructions"
                hint="What the agent should check and how to decide."
                error={errors.instructions}
              >
                {({ id: fid, describedBy, invalid }) => (
                  <Textarea
                    id={fid}
                    aria-describedby={describedBy}
                    invalid={invalid}
                    className="min-h-40"
                    value={draft.instructions}
                    onChange={(e) => set({ instructions: e.target.value })}
                  />
                )}
              </Field>
              <Field label="Resolution window (hours)" error={errors.sla_hours}>
                {({ id: fid, describedBy, invalid }) => (
                  <Input
                    id={fid}
                    aria-describedby={describedBy}
                    invalid={invalid}
                    inputMode="numeric"
                    className="w-32"
                    value={String(draft.sla_hours)}
                    onChange={(e) => set({ sla_hours: Number(e.target.value) })}
                  />
                )}
              </Field>
            </div>
          </SectionCard>
        </TabsContent>

        <TabsContent value="intake" className="mt-6">
          <SectionCard
            title="Intake schema"
            description="What a case must carry when it arrives."
            action={
              <Button
                variant="secondary"
                size="sm"
                onClick={() =>
                  set({
                    intake: {
                      ...draft.intake,
                      fields: [
                        ...draft.intake.fields,
                        {
                          key: '',
                          label: '',
                          type: 'string',
                          required: true,
                          free_text: false,
                          sensitive: false,
                        },
                      ],
                    },
                  })
                }
              >
                <AppIcon name="common.plus" size={16} />
                Add field
              </Button>
            }
          >
            {errors.intake ? (
              <p role="alert" className="mb-3 text-small text-danger">
                {errors.intake}
              </p>
            ) : null}
            <div className="mb-5 grid grid-cols-2 gap-3 max-md:grid-cols-1">
              <Field
                label="Amount field"
                hint="The field that holds the amount, in minor units. Shown in the case list."
                error={errors.amount_field}
              >
                {({ id: fid, describedBy, invalid }) => (
                  <Select
                    id={fid}
                    aria-describedby={describedBy}
                    aria-invalid={invalid || undefined}
                    className="w-full"
                    value={draft.intake.amount_field ?? ''}
                    onChange={(e) =>
                      set({
                        intake: { ...draft.intake, amount_field: e.target.value || undefined },
                      })
                    }
                  >
                    <option value="">None</option>
                    {draft.intake.fields
                      .filter((f) => f.key !== '')
                      .map((f) => (
                        <option key={f.key} value={f.key}>
                          {f.label || f.key}
                        </option>
                      ))}
                  </Select>
                )}
              </Field>
              <Field
                label="Currency"
                hint="The currency of the amount field. Caps are compared in naira using the exchange rates in Settings."
              >
                {({ id: fid, describedBy }) => (
                  <Select
                    id={fid}
                    aria-describedby={describedBy}
                    className="w-full"
                    value={draft.intake.currency ?? 'NGN'}
                    onChange={(e) =>
                      set({
                        intake: {
                          ...draft.intake,
                          currency: e.target.value as IntakeSchemaCurrency,
                        },
                      })
                    }
                  >
                    {CURRENCIES.map((code) => (
                      <option key={code} value={code}>
                        {code}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field
                label="Reference field"
                hint="The field that holds the requester's own reference."
                error={errors.reference_field}
              >
                {({ id: fid, describedBy, invalid }) => (
                  <Select
                    id={fid}
                    aria-describedby={describedBy}
                    aria-invalid={invalid || undefined}
                    className="w-full"
                    value={draft.intake.reference_field ?? ''}
                    onChange={(e) =>
                      set({
                        intake: { ...draft.intake, reference_field: e.target.value || undefined },
                      })
                    }
                  >
                    <option value="">None</option>
                    {draft.intake.fields
                      .filter((f) => f.key !== '')
                      .map((f) => (
                        <option key={f.key} value={f.key}>
                          {f.label || f.key}
                        </option>
                      ))}
                  </Select>
                )}
              </Field>
            </div>
            <ul className="flex flex-col gap-3">
              {draft.intake.fields.map((field, i) => (
                <li
                  key={i}
                  className="grid grid-cols-[1fr_1fr_9rem_auto] items-start gap-3 max-md:grid-cols-1"
                >
                  <Field label="Key" error={errors[`intake.${i}.key`]}>
                    {({ id: fid, describedBy, invalid }) => (
                      <Input
                        id={fid}
                        aria-describedby={describedBy}
                        invalid={invalid}
                        className="font-mono"
                        value={field.key}
                        onChange={(e) => setField(i, { key: e.target.value })}
                      />
                    )}
                  </Field>
                  <Field label="Label" error={errors[`intake.${i}.label`]}>
                    {({ id: fid, describedBy, invalid }) => (
                      <Input
                        id={fid}
                        aria-describedby={describedBy}
                        invalid={invalid}
                        value={field.label}
                        onChange={(e) => setField(i, { label: e.target.value })}
                      />
                    )}
                  </Field>
                  <Field label="Type">
                    {({ id: fid }) => (
                      <Select
                        id={fid}
                        className="w-full"
                        value={field.type}
                        onChange={(e) =>
                          setField(i, {
                            type: e.target.value as IntakeField['type'],
                            ...(e.target.value === 'enum' ? {} : { enum: undefined }),
                          })
                        }
                      >
                        {FIELD_TYPES.map((t) => (
                          <option key={t}>{t}</option>
                        ))}
                      </Select>
                    )}
                  </Field>
                  <Button
                    variant="ghost"
                    className="mt-5.5 max-md:mt-0"
                    onClick={() =>
                      set({
                        intake: {
                          ...draft.intake,
                          fields: draft.intake.fields.filter((_, n) => n !== i),
                        },
                      })
                    }
                  >
                    Remove
                  </Button>
                  <label className="col-span-4 flex items-center gap-4 text-small max-md:col-span-1">
                    <span className="flex items-center gap-2">
                      <Checkbox
                        checked={field.required ?? true}
                        onCheckedChange={(checked) => setField(i, { required: checked })}
                      />{' '}
                      Required
                    </span>
                    <span className="flex items-center gap-2">
                      <Checkbox
                        checked={field.sensitive ?? false}
                        onCheckedChange={(checked) => setField(i, { sensitive: checked })}
                      />{' '}
                      Sensitive
                    </span>
                    <span className="flex items-center gap-2">
                      <Checkbox
                        checked={field.free_text ?? false}
                        onCheckedChange={(checked) => setField(i, { free_text: checked })}
                      />{' '}
                      Free text from the requester
                    </span>
                  </label>
                  <IntakeFieldExtras
                    key={`${i}-${field.type}`}
                    field={field}
                    at={`intake.${i}`}
                    errors={errors}
                    onChange={(patch) => setField(i, patch)}
                  />
                </li>
              ))}
            </ul>
          </SectionCard>
        </TabsContent>

        <TabsContent value="tools" className="mt-6">
          <SectionCard
            title="Tools"
            description="The calls the agent may use on this kind of case."
          >
            {errors.tools ? (
              <p role="alert" className="mb-3 text-small text-danger">
                {errors.tools}
              </p>
            ) : null}
            {tools.isPending ? (
              <p className="text-small text-text-2">Loading tools…</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {toolVersions.map((tool) => {
                  const ref = draft.tools.find((t) => t.name === tool.name);
                  return (
                    <li key={tool.id} className="flex items-center gap-4 text-small">
                      <label className="flex flex-1 items-center gap-2">
                        <Checkbox
                          checked={ref !== undefined}
                          onCheckedChange={(checked) =>
                            set({
                              tools: checked
                                ? [...draft.tools, { name: tool.name, required: true }]
                                : draft.tools.filter((t) => t.name !== tool.name),
                            })
                          }
                        />
                        <span className="font-mono">{tool.name}</span>
                        <span className="text-text-3">{tool.description}</span>
                      </label>
                      {ref ? (
                        <label className="flex items-center gap-2 text-text-2">
                          <Checkbox
                            checked={ref.required ?? true}
                            onCheckedChange={(checked) =>
                              set({
                                tools: draft.tools.map((t) =>
                                  t.name === tool.name ? { ...t, required: checked } : t,
                                ),
                              })
                            }
                          />
                          Required
                        </label>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </SectionCard>
        </TabsContent>

        <TabsContent value="outcomes" className="mt-6">
          <SectionCard
            title="Outcomes"
            description="What the agent can decide. Only outcomes marked auto-eligible may resolve without a person, and an outcome that goes against the customer always needs one."
            action={
              <Button
                variant="secondary"
                size="sm"
                onClick={() =>
                  set({
                    outcomes: [
                      ...draft.outcomes,
                      { key: '', label: '', auto_eligible: false, adverse: true },
                    ],
                  })
                }
              >
                <AppIcon name="common.plus" size={16} />
                Add outcome
              </Button>
            }
          >
            {errors.outcomes ? (
              <p role="alert" className="mb-3 text-small text-danger">
                {errors.outcomes}
              </p>
            ) : null}
            <ul className="flex flex-col gap-3">
              {draft.outcomes.map((outcome, i) => (
                <li
                  key={i}
                  className="grid grid-cols-[1fr_1fr_auto_auto_auto] items-start gap-3 max-md:grid-cols-1"
                >
                  <Field label="Key" error={errors[`outcomes.${i}.key`]}>
                    {({ id: fid, describedBy, invalid }) => (
                      <Input
                        id={fid}
                        aria-describedby={describedBy}
                        invalid={invalid}
                        className="font-mono"
                        value={outcome.key}
                        onChange={(e) => setOutcome(i, { key: e.target.value })}
                      />
                    )}
                  </Field>
                  <Field label="Label" error={errors[`outcomes.${i}.label`]}>
                    {({ id: fid, describedBy, invalid }) => (
                      <Input
                        id={fid}
                        aria-describedby={describedBy}
                        invalid={invalid}
                        value={outcome.label}
                        onChange={(e) => setOutcome(i, { label: e.target.value })}
                      />
                    )}
                  </Field>
                  <label className="mt-5.5 flex h-9 items-center gap-2 text-small max-md:mt-0">
                    <Checkbox
                      checked={outcome.auto_eligible}
                      onCheckedChange={(checked) => setOutcome(i, { auto_eligible: checked })}
                    />
                    Auto-eligible
                  </label>
                  <div className="mt-5.5 flex flex-col gap-1 max-md:mt-0">
                    <label className="flex h-9 items-center gap-2 text-small">
                      <Checkbox
                        checked={outcome.adverse ?? true}
                        onCheckedChange={(checked) => setOutcome(i, { adverse: checked })}
                      />
                      Goes against the customer
                    </label>
                    {(outcome.adverse ?? true) ? (
                      <span className="flex items-center gap-1 text-caption text-text-2">
                        <AppIcon name="trace.customer" size={16} />
                        Human decision required
                      </span>
                    ) : null}
                  </div>
                  <Button
                    variant="ghost"
                    className="mt-5.5 max-md:mt-0"
                    onClick={() => set({ outcomes: draft.outcomes.filter((_, n) => n !== i) })}
                  >
                    Remove
                  </Button>
                </li>
              ))}
            </ul>
          </SectionCard>
        </TabsContent>

        <TabsContent value="actions" className="mt-6">
          <SectionCard title="Actions" description="What trails does once an outcome is reached.">
            <ActionsEditor
              draft={draft}
              errors={errors}
              webhookNames={webhookNames}
              facts={facts}
              onChange={(actions: ActionDefinition[]) => set({ actions })}
            />
          </SectionCard>
        </TabsContent>

        <TabsContent value="rules" className="mt-6 flex flex-col gap-4">
          <p className="text-small text-text-2">
            Rules run in order. The first one that matches decides whether the case resolves itself
            or goes to a person. If none match, the default applies.
          </p>
          {rules.map((rule, i) => (
            <SectionCard
              key={i}
              title={`Rule ${i + 1}`}
              action={
                <div className="flex gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={i === 0}
                    onClick={() => set({ rules: swap(rules, i, i - 1) })}
                  >
                    Move up
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={i === rules.length - 1}
                    onClick={() => set({ rules: swap(rules, i, i + 1) })}
                  >
                    Move down
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => set({ rules: rules.filter((_, n) => n !== i) })}
                  >
                    Delete
                  </Button>
                </div>
              }
            >
              <div className="flex flex-col gap-4">
                <div className="grid grid-cols-2 gap-3 max-md:grid-cols-1">
                  <Field label="Rule id" error={errors[`rules.${i}.id`]}>
                    {({ id: fid, describedBy, invalid }) => (
                      <Input
                        id={fid}
                        aria-describedby={describedBy}
                        invalid={invalid}
                        className="font-mono"
                        value={rule.id}
                        onChange={(e) => setRule(i, { id: e.target.value })}
                      />
                    )}
                  </Field>
                  <Field label="Description">
                    {({ id: fid }) => (
                      <Input
                        id={fid}
                        value={rule.description ?? ''}
                        onChange={(e) => setRule(i, { description: e.target.value })}
                      />
                    )}
                  </Field>
                </div>
                <div>
                  <h4 className="mb-2 text-caption text-text-3">When</h4>
                  <ExpressionEditor
                    idPrefix={`rule-${i}`}
                    facts={facts}
                    value={rule.when}
                    onChange={(when) => setRule(i, { when })}
                  />
                </div>
                <div className="grid grid-cols-2 gap-3 max-md:grid-cols-1">
                  <Field label="Then">
                    {({ id: fid }) => (
                      <Select
                        id={fid}
                        className="w-full"
                        value={rule.then.disposition}
                        onChange={(e) =>
                          setRule(i, {
                            then: {
                              ...rule.then,
                              disposition: e.target.value as Rule['then']['disposition'],
                            },
                          })
                        }
                      >
                        <option value="needs_review">Send to a person</option>
                        <option value="auto_resolve">Resolve automatically</option>
                      </Select>
                    )}
                  </Field>
                  <Field label="Reason code" error={errors[`rules.${i}.reason`]}>
                    {({ id: fid, describedBy, invalid }) => (
                      <Input
                        id={fid}
                        aria-describedby={describedBy}
                        invalid={invalid}
                        className="font-mono"
                        value={rule.then.reason}
                        onChange={(e) =>
                          setRule(i, { then: { ...rule.then, reason: e.target.value } })
                        }
                      />
                    )}
                  </Field>
                </div>
              </div>
            </SectionCard>
          ))}
          <div>
            <Button
              variant="secondary"
              onClick={() =>
                set({
                  rules: [
                    ...rules,
                    {
                      id: `rule_${rules.length + 1}`,
                      when: newLeaf(),
                      then: { disposition: 'needs_review', reason: 'review_needed' },
                    },
                  ],
                })
              }
            >
              <AppIcon name="common.plus" size={16} />
              Add rule
            </Button>
          </div>
          <SectionCard title="Default" description="Applies when no rule matches.">
            <div className="grid grid-cols-2 gap-3 max-md:grid-cols-1">
              <Field label="Then">
                {({ id: fid }) => (
                  <Select
                    id={fid}
                    className="w-full"
                    value={draft.default?.disposition ?? 'needs_review'}
                    onChange={(e) =>
                      set({
                        default: {
                          reason: draft.default?.reason ?? 'no_rule_matched',
                          disposition: e.target.value as Rule['then']['disposition'],
                        },
                      })
                    }
                  >
                    <option value="needs_review">Send to a person</option>
                    <option value="auto_resolve">Resolve automatically</option>
                  </Select>
                )}
              </Field>
              <Field label="Reason code" error={errors.default_reason}>
                {({ id: fid, describedBy, invalid }) => (
                  <Input
                    id={fid}
                    aria-describedby={describedBy}
                    invalid={invalid}
                    className="font-mono"
                    value={draft.default?.reason ?? ''}
                    onChange={(e) =>
                      set({
                        default: {
                          disposition: draft.default?.disposition ?? 'needs_review',
                          reason: e.target.value,
                        },
                      })
                    }
                  />
                )}
              </Field>
            </div>
          </SectionCard>
          <p className="sr-only">{outcomeOptions.length} outcomes available</p>
        </TabsContent>

        <TabsContent value="versions" className="mt-6">
          <SectionCard title="Versions" description="Every published version is kept.">
            <ol className="flex flex-col divide-y divide-border">
              {[...detail.data.versions].reverse().map((v) => (
                <li key={v.id} className="flex items-center gap-4 py-2 text-small">
                  <span className="tabular w-10">v{v.version}</span>
                  <span className="flex-1 text-text-2">{v.published_by}</span>
                  <RelativeTime at={v.created_at} className="text-text-3" />
                </li>
              ))}
            </ol>
          </SectionCard>
        </TabsContent>
      </Tabs>

      <PublishDialog
        open={publishing}
        caseTypeId={id}
        definition={draft}
        rulesChanged={rulesChanged}
        publishing={publish.isPending}
        error={publishError}
        onCancel={() => setPublishing(false)}
        onConfirm={confirmPublish}
      />
    </>
  );
}

function swap<T>(list: T[], a: number, b: number): T[] {
  const next = [...list];
  const first = next[a] as T;
  next[a] = next[b] as T;
  next[b] = first;
  return next;
}
