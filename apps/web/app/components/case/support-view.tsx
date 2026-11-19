import type { CaseSupportView } from '~/api/generated/model';
import { PageHeader } from '~/components/ui/page-header';
import { RelativeTime } from '~/components/ui/relative-time';
import { SectionCard } from '~/components/ui/section-card';
import { StatusPill } from '~/components/ui/status-pill';
import { NoteForm } from './notes';
import { inertText } from '~/lib/model-text';

export function SupportCaseView({ view }: { view: CaseSupportView }) {
  return (
    <>
      <PageHeader
        back={{ to: '/dashboard/cases', label: 'Back to cases' }}
        title={view.external_ref ?? view.id}
        subtitle={view.case_type_name}
      />
      <div className="grid grid-cols-[2fr_1fr] gap-6 max-lg:grid-cols-1">
        <SectionCard title="What to tell the customer">
          <div className="flex flex-col gap-4 text-small">
            <div className="flex items-center gap-3">
              <StatusPill status={view.state} />
              <span className="text-text-2">
                {view.outcome ? `Outcome: ${view.outcome.replaceAll('_', ' ')}` : 'No outcome yet'}
              </span>
            </div>
            {view.message_to_requester ? (
              <blockquote className="border-l-4 border-border-strong pl-4 text-body">
                {inertText(view.message_to_requester)}
              </blockquote>
            ) : (
              <p className="text-text-2">There is no message for the customer yet.</p>
            )}
          </div>
        </SectionCard>
        <SectionCard title="Deadline">
          <dl className="grid grid-cols-[6rem_1fr] gap-y-2 text-small">
            <dt className="text-text-3">Due</dt>
            <dd>
              <RelativeTime at={view.due_at} />
            </dd>
            <dt className="text-text-3">Opened</dt>
            <dd>
              <RelativeTime at={view.created_at} />
            </dd>
            {view.resolved_at ? (
              <>
                <dt className="text-text-3">Resolved</dt>
                <dd>
                  <RelativeTime at={view.resolved_at} />
                </dd>
              </>
            ) : null}
          </dl>
        </SectionCard>
      </div>
      <SectionCard title="Add a note" description="Visible to staff on this case." className="mt-6">
        <NoteForm caseId={view.id} />
      </SectionCard>
    </>
  );
}
