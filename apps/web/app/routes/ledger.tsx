import { useState } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import {
  getCaseProof,
  useGetLedgerStatus,
  useListLedgerBlocks,
  useVerifyLedger,
} from '~/api/generated/ledger/ledger';
import type { LedgerAnchor, LedgerBreak } from '~/api/generated/model';
import { ApiError } from '~/api/errors';
import { AppIcon } from '~/components/app-icon';
import { BREAK_FLAG } from '~/mocks/handlers';
import { Banner } from '~/components/ui/banner';
import { Button } from '~/components/ui/button';
import { ErrorCard } from '~/components/ui/error-card';
import { Field, Input } from '~/components/ui/field';
import { PageHeader } from '~/components/ui/page-header';
import { RelativeTime } from '~/components/ui/relative-time';
import { SectionCard } from '~/components/ui/section-card';
import { SkeletonCard } from '~/components/ui/skeleton';
import { shortId } from '~/lib/format';
import { cn } from '~/lib/cn';
import { usePermissions } from '~/lib/use-permissions';

export function meta() {
  return [{ title: 'Ledger · trails' }];
}

const ANCHOR_KIND_LABELS: Record<LedgerAnchor['kind'], string> = {
  webhook: 'Your webhook',
  write_once_storage: 'Write-once storage',
  public_timestamp: 'Public timestamp',
};

const ANCHOR_STATUS_STYLES: Record<LedgerAnchor['status'], string> = {
  pending: 'bg-surface-3 text-text-2',
  sent: 'bg-info-soft text-info',
  confirmed: 'bg-success-soft text-success',
  failed: 'bg-danger-soft text-danger',
};

const BREAK_REASON_LABELS: Record<NonNullable<LedgerBreak>['reason'], string> = {
  entry_hash_mismatch: 'An entry was changed after it was written',
  case_chain_broken: "A case's chain of entries is broken",
  workspace_chain_broken: "The workspace's chain of entries is broken",
  timestamp_backwards: 'An entry is dated before the one it follows',
  missing_entry: 'An entry is missing',
  merkle_root_mismatch: 'A block does not match its entries',
  block_link_broken: 'A block does not link to the one before it',
  signature_invalid: 'A block signature is not valid',
  anchor_mismatch: 'An anchor does not match the ledger',
};

function BreakBanner({ item }: { item: NonNullable<LedgerBreak> }) {
  return (
    <Banner variant="danger" title="The ledger failed verification">
      <p>
        First broken entry: <span className="font-mono">#{item.ws_seq}</span>
        {item.entry_id ? (
          <>
            {' '}
            (<span className="font-mono">{item.entry_id}</span>)
          </>
        ) : null}
        . {BREAK_REASON_LABELS[item.reason]}.
      </p>
      <p className="mt-1">{item.detail}</p>
      {item.case_id ? (
        <p className="mt-1">
          Affected case:{' '}
          <Link to={`/dashboard/cases/${item.case_id}`} className="font-mono underline">
            {item.case_id}
          </Link>
        </p>
      ) : null}
      <p className="mt-1">Do not rely on records after this entry until it is explained.</p>
    </Banner>
  );
}

function ProofDownload() {
  const [caseId, setCaseId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const download = async () => {
    setBusy(true);
    setError(null);
    try {
      const bundle = await getCaseProof(caseId.trim());
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' }),
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = `proof-${caseId.trim()}.json`;
      link.click();
      URL.revokeObjectURL(url);
      toast.success('Proof bundle downloaded.');
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'The proof could not be downloaded.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <SectionCard
      title="Proof bundle"
      description="Everything needed to check one case offline: its entries, inclusion proofs, blocks and anchors."
    >
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (caseId.trim()) void download();
        }}
      >
        <Field label="Case id" error={error ?? undefined}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              invalid={invalid}
              className="w-64 font-mono"
              placeholder="cas_1001"
              value={caseId}
              onChange={(e) => setCaseId(e.target.value)}
            />
          )}
        </Field>
        <Button
          type="submit"
          variant="secondary"
          loading={busy}
          loadingLabel="Preparing…"
          disabled={caseId.trim() === ''}
        >
          <AppIcon name="common.download" size={16} />
          Download
        </Button>
      </form>
    </SectionCard>
  );
}

export default function Ledger() {
  const permissions = usePermissions();
  const status = useGetLedgerStatus({ query: { refetchInterval: 30_000 } });
  const blocks = useListLedgerBlocks();
  const verify = useVerifyLedger(undefined, { query: { enabled: false } });
  const [ran, setRan] = useState(false);

  const result = ran ? verify.data : undefined;
  const failedWithoutDetail = status.data?.last_verification_ok === false && !result;
  const verifying = verify.isFetching;

  const runVerify = async () => {
    setRan(true);
    await verify.refetch();
    void status.refetch();
  };

  if (status.isError) {
    return (
      <>
        <PageHeader title="Ledger" />
        <ErrorCard
          message={
            status.error instanceof ApiError
              ? status.error.message
              : 'The ledger status could not be loaded.'
          }
          onRetry={() => void status.refetch()}
          retrying={status.isFetching}
        />
      </>
    );
  }

  const data = status.data;
  const ok = result ? result.ok : data?.last_verification_ok;

  return (
    <>
      <PageHeader
        title="Ledger"
        subtitle="The tamper-evident record of everything the agent did and every decision a person made."
        actions={
          permissions.has('ledger.verify') ? (
            <Button
              variant="primary"
              loading={verifying}
              loadingLabel="Verifying…"
              onClick={() => void runVerify()}
            >
              <AppIcon name="nav.ledger" size={16} />
              Verify now
            </Button>
          ) : undefined
        }
      />

      {verify.isError ? (
        <Banner variant="danger" className="mb-6">
          {verify.error instanceof ApiError ? verify.error.message : 'Verification could not run.'}
        </Banner>
      ) : null}
      <div aria-live="polite" className="mb-6 flex flex-col gap-4">
        {result?.first_break ? <BreakBanner item={result.first_break} /> : null}
        {failedWithoutDetail ? (
          <Banner variant="danger" title="The last verification failed">
            Run it again to find the first broken entry.
          </Banner>
        ) : null}
        {result?.ok ? (
          <Banner variant="success" title="Verified">
            Checked {result.entries_checked} entries, {result.blocks_checked} blocks and{' '}
            {result.anchors_checked} anchors.
          </Banner>
        ) : null}
      </div>

      {!data ? (
        <SkeletonCard className="h-48" />
      ) : (
        <div className="grid grid-cols-2 gap-6 max-lg:grid-cols-1">
          <SectionCard title="Verification">
            <dl className="grid grid-cols-[9rem_1fr] gap-y-3 text-small">
              <dt className="text-text-3">Status</dt>
              <dd
                className={cn(
                  'font-medium',
                  ok === true && 'text-success',
                  ok === false && 'text-danger',
                  ok === null || ok === undefined ? 'text-text-2' : '',
                )}
              >
                {ok === true ? 'Verified' : ok === false ? 'Failed' : 'Not verified yet'}
              </dd>
              <dt className="text-text-3">Last verified</dt>
              <dd>
                {data.last_verified_at ? <RelativeTime at={data.last_verified_at} /> : 'Never'}
              </dd>
              <dt className="text-text-3">Latest entry</dt>
              <dd className="tabular">#{data.head_ws_seq}</dd>
              <dt className="text-text-3">Head hash</dt>
              <dd className="font-mono text-code">
                {data.head_hash ? shortId(data.head_hash) : '—'}
              </dd>
              <dt className="text-text-3">Not yet sealed</dt>
              <dd className="tabular">{data.unsealed_entries} entries</dd>
            </dl>
          </SectionCard>

          <SectionCard title="Last sealed block">
            {data.last_block ? (
              <dl className="grid grid-cols-[9rem_1fr] gap-y-3 text-small">
                <dt className="text-text-3">Block</dt>
                <dd className="tabular">#{data.last_block.block_no}</dd>
                <dt className="text-text-3">Entries</dt>
                <dd className="tabular">
                  {data.last_block.first_ws_seq} to {data.last_block.last_ws_seq} (
                  {data.last_block.entry_count})
                </dd>
                <dt className="text-text-3">Sealed</dt>
                <dd>
                  <RelativeTime at={data.last_block.sealed_at} />
                </dd>
                <dt className="text-text-3">Signed with</dt>
                <dd>
                  {data.last_block.signing_algorithm}, key{' '}
                  <span className="font-mono">{data.last_block.signing_key_id}</span>
                </dd>
                <dt className="text-text-3">Block hash</dt>
                <dd className="font-mono text-code">{shortId(data.last_block.hash)}</dd>
              </dl>
            ) : (
              <p className="text-small text-text-2">Nothing has been sealed yet.</p>
            )}
          </SectionCard>

          <SectionCard
            title="Anchors"
            description="Where the ledger's head was last published outside this system."
            className="col-span-2 max-lg:col-span-1"
          >
            {data.last_anchor_by_kind.length === 0 ? (
              <p className="text-small text-text-2">No anchor has been sent yet.</p>
            ) : (
              <ul className="flex flex-col divide-y divide-border">
                {data.last_anchor_by_kind.map((anchor) => (
                  <li
                    key={anchor.id}
                    className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3 text-small"
                  >
                    <span className="w-44 font-medium">{ANCHOR_KIND_LABELS[anchor.kind]}</span>
                    <span
                      className={cn(
                        'rounded-full px-2.5 py-0.5 text-caption',
                        ANCHOR_STATUS_STYLES[anchor.status],
                      )}
                    >
                      {anchor.status}
                    </span>
                    <span className="font-mono text-code text-text-2">
                      {anchor.reference ?? 'no reference yet'}
                    </span>
                    {anchor.detail ? <span className="text-danger">{anchor.detail}</span> : null}
                    <RelativeTime at={anchor.created_at} className="ml-auto text-text-3" />
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>
        </div>
      )}

      {permissions.has('proof.download') ? (
        <div className="mt-6">
          <ProofDownload />
        </div>
      ) : null}

      <SectionCard title="Blocks" className="mt-6">
        {blocks.isPending ? (
          <p className="text-small text-text-2">Loading blocks…</p>
        ) : blocks.isError ? (
          <p className="text-small text-danger">Blocks could not be loaded.</p>
        ) : blocks.data.items.length === 0 ? (
          <p className="text-small text-text-2">No blocks yet.</p>
        ) : (
          <table className="w-full text-left text-small">
            <caption className="sr-only">Sealed blocks</caption>
            <thead className="text-caption text-text-3">
              <tr>
                <th scope="col" className="py-2 font-medium">
                  Block
                </th>
                <th scope="col" className="py-2 font-medium">
                  Entries
                </th>
                <th scope="col" className="py-2 font-medium">
                  Merkle root
                </th>
                <th scope="col" className="py-2 font-medium">
                  Sealed
                </th>
              </tr>
            </thead>
            <tbody>
              {blocks.data.items
                .filter((block): block is NonNullable<typeof block> => block !== null)
                .map((block) => (
                  <tr key={block.id} className="border-t border-border">
                    <td className="tabular py-2">#{block.block_no}</td>
                    <td className="tabular py-2">
                      {block.first_ws_seq} to {block.last_ws_seq}
                    </td>
                    <td className="py-2 font-mono text-code">{shortId(block.merkle_root)}</td>
                    <td className="py-2">
                      <RelativeTime at={block.sealed_at} />
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        )}
      </SectionCard>

      {import.meta.env.VITE_MOCK === '1' ? (
        <div className="mt-6 rounded-lg border border-dashed border-border-strong p-4 text-small text-text-2">
          <p className="mb-2 text-caption text-text-3">Mock data only</p>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              const next = window.localStorage.getItem(BREAK_FLAG) === '1' ? '0' : '1';
              window.localStorage.setItem(BREAK_FLAG, next);
              void status.refetch();
              toast(
                next === '1'
                  ? 'The mock ledger is now broken. Verify to see it.'
                  : 'The mock ledger is intact again.',
              );
            }}
          >
            Toggle a mock break
          </Button>
        </div>
      ) : null}
    </>
  );
}
