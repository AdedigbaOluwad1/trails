import { EmptyState } from '~/components/ui/empty-state';
import { EvidenceChip } from '~/components/ui/evidence-chip';
import { toolIcon, toolLabel } from '~/lib/case-view';
import type { EvidenceItem, TraceStepRow } from '~/api/types';
import { inertText } from '~/lib/model-text';

interface EvidencePanelProps {
  evidence: readonly EvidenceItem[];
  steps: readonly TraceStepRow[];
  onJump: (stepId: string) => void;
}

export function EvidencePanel({ evidence, steps, onJump }: EvidencePanelProps) {
  if (evidence.length === 0) {
    return (
      <EmptyState
        icon="trace.ledger"
        title="No evidence yet"
        description="Cited evidence appears once the agent has made a recommendation."
        className="py-8"
      />
    );
  }
  return (
    <ul className="flex flex-col gap-4">
      {evidence.map((item) => {
        const step = steps.find((candidate) => candidate.id === item.tool_call_id);
        return (
          <li key={item.tool_call_id + item.claim} className="flex flex-col gap-2">
            <EvidenceChip
              icon={toolIcon(step?.tool_name ?? null)}
              label={toolLabel(step?.tool_name ?? null)}
              stepId={item.tool_call_id}
              onClick={() => onJump(item.tool_call_id)}
              className="w-fit"
            />
            <p className="text-small text-text-2">{inertText(item.claim)}</p>
          </li>
        );
      })}
    </ul>
  );
}
