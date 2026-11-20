import { useEffect, useState } from 'react';
import type { CaseSupportView } from '~/api/generated/model';
import { AppIcon } from '~/components/app-icon';
import { Button } from '~/components/ui/button';
import { Textarea } from '~/components/ui/field';
import { PageHeader } from '~/components/ui/page-header';
import { RelativeTime } from '~/components/ui/relative-time';
import { SectionCard } from '~/components/ui/section-card';
import { SlaRing } from '~/components/ui/sla-ring';
import { formatAbsolute, shortRef } from '~/lib/format';
import { inertText } from '~/lib/model-text';
import { NoteForm, NotesList } from './notes';

const CLOSED = new Set(['resolved', 'rejected']);

function ReplyDraft({ draft }: { draft: string }) {
  const safe = inertText(draft);
  const [text, setText] = useState(safe);
  const [copied, setCopied] = useState(false);

  useEffect(() => setText(safe), [safe]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1400);
    return () => window.clearTimeout(timer);
  }, [copied]);

  return (
    <div className="flex flex-col gap-3">
      <Textarea
        aria-label="Reply to the customer"
        value={text}
        onChange={(event) => setText(event.target.value)}
        className="min-h-32"
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          onClick={async () => {
            await navigator.clipboard.writeText(text);
            setCopied(true);
          }}
        >
          <AppIcon name={copied ? 'common.check' : 'common.copy'} size={16} />
          {copied ? 'Copied' : 'Copy reply'}
        </Button>
        {text !== safe ? (
          <Button size="sm" variant="ghost" onClick={() => setText(safe)}>
            Reset
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export function SupportCaseView({ view }: { view: CaseSupportView }) {
  const closed = CLOSED.has(view.state);
  const overdue = !closed && view.due_at < Date.now();
  return (
    <>
      <PageHeader
        back={{ to: '/dashboard/cases', label: 'Back to cases' }}
        title={view.external_ref ? shortRef(view.external_ref) : view.id}
        subtitle={view.case_type_name}
      />
      <div className="grid grid-cols-[2fr_1fr] gap-6 max-lg:grid-cols-1">
        <div className="flex flex-col gap-6">
          <SectionCard title="Where this case is">
            <p className="text-body text-text">{view.status_text}</p>
          </SectionCard>
          <SectionCard
            title="What to tell the customer"
            description="Drafted from the case details. Edit it if you need to, then copy it into your reply."
          >
            <ReplyDraft draft={view.reply_draft} />
          </SectionCard>
        </div>
        <div className="flex flex-col gap-6">
          <SectionCard title="Next step">
            <dl className="grid grid-cols-[5rem_1fr] gap-y-2 text-small">
              <dt className="text-text-3">What</dt>
              <dd>{view.next_step}</dd>
              <dt className="text-text-3">Who</dt>
              <dd>{view.owner}</dd>
            </dl>
          </SectionCard>
          <SectionCard title="Deadline">
            <div className="flex flex-col gap-3 text-small">
              {closed ? (
                <p className="text-text-2">
                  Closed {view.resolved_at ? <RelativeTime at={view.resolved_at} /> : null}
                </p>
              ) : (
                <div className="flex items-center gap-3">
                  <SlaRing dueAt={view.due_at} startedAt={view.created_at} />
                  <span className="text-text-2">Due {formatAbsolute(view.due_at)}</span>
                </div>
              )}
              {overdue ? (
                <p className="text-danger">
                  This is past its deadline. Tell the customer it has been escalated and ask your
                  team lead to chase it.
                </p>
              ) : null}
              <p className="text-text-3">
                Opened <RelativeTime at={view.created_at} />
              </p>
            </div>
          </SectionCard>
        </div>
      </div>
      <SectionCard title="Notes" description="Visible to staff on this case." className="mt-6">
        <div className="flex flex-col gap-4">
          <NotesList notes={view.notes} />
          <NoteForm caseId={view.id} />
        </div>
      </SectionCard>
    </>
  );
}
