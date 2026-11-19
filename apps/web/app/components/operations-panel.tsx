import type { Operations, Share } from '~/api/generated/model';
import { cn } from '~/lib/cn';

function shareText(share: Share, small: number): { value: string; note: string } {
  if (share.value === null || share.whole === 0) {
    return { value: 'None yet', note: 'No cases in this period' };
  }
  const value = `${Math.round(share.value * 100)}%`;
  const note = `${share.part} of ${share.whole}`;
  return share.whole < small
    ? { value, note: `${note}. Too few cases to read as a trend` }
    : { value, note };
}

function Tile({
  label,
  value,
  note,
  tone = 'neutral',
}: {
  label: string;
  value: string;
  note: string;
  tone?: 'neutral' | 'warning' | 'danger';
}) {
  return (
    <div className="flex flex-col gap-1 rounded-lg border border-border bg-surface p-5 shadow-card">
      <span className="text-small text-text-2">{label}</span>
      <span
        className={cn(
          'tabular text-h2',
          tone === 'danger' && 'text-danger',
          tone === 'warning' && 'text-warning',
        )}
      >
        {value}
      </span>
      <span className="text-caption text-text-3">{note}</span>
    </div>
  );
}

export function OperationsPanel({
  operations,
  medianLabel,
}: {
  operations: Operations;
  medianLabel: string;
}) {
  const { backlog, deadlines } = operations;
  const small = operations.small_sample_below;
  const late = shareText(deadlines.resolved_late, small);
  const clean = shareText(operations.resolved_without_escalation, small);
  const overturned = shareText(operations.auto_resolved_overturned, small);
  return (
    <section aria-labelledby="operations-heading" className="flex flex-col gap-3">
      <h2 id="operations-heading" className="text-h3">
        Operations
      </h2>
      <div className="grid grid-cols-5 gap-4 max-xl:grid-cols-3 max-md:grid-cols-1">
        <Tile
          label="Open backlog"
          value={backlog.total.toLocaleString('en-NG')}
          note={`${backlog.under_1h} under an hour · ${backlog.from_1h_to_24h} today · ${backlog.from_1d_to_3d} 1 to 3 days · ${backlog.over_3d} older`}
          tone={backlog.over_3d > 0 ? 'warning' : 'neutral'}
        />
        <Tile
          label="Past their deadline"
          value={deadlines.overdue_open.toLocaleString('en-NG')}
          note={`${deadlines.due_later_today} more due before midnight. ${late.value === 'None yet' ? 'No closed cases yet' : `${late.value} of closed cases were late (${late.note})`}`}
          tone={deadlines.overdue_open > 0 ? 'danger' : 'neutral'}
        />
        <Tile
          label="Median time to resolve"
          value={medianLabel}
          note="From case opened to decided"
        />
        <Tile label="Resolved without escalation" value={clean.value} note={clean.note} />
        <Tile
          label="Auto-resolved, later overturned"
          value={overturned.value}
          note={overturned.note}
          tone={(operations.auto_resolved_overturned.value ?? 0) > 0 ? 'warning' : 'neutral'}
        />
      </div>
    </section>
  );
}
