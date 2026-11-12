import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router';
import { toast } from 'sonner';
import { getListCaseTypesQueryKey } from '~/api/generated/case-types/case-types';
import { useListConnections } from '~/api/generated/connections/connections';
import type { PackSummary } from '~/api/generated/model';
import { useImportPack } from '~/api/generated/packs/packs';
import { ApiError } from '~/api/errors';
import { Banner } from '~/components/ui/banner';
import { Button } from '~/components/ui/button';
import { Dialog } from '~/components/ui/dialog';
import { Field, Input } from '~/components/ui/field';
import { importPackBody, probeSampleFrom } from './import-pack-body';
import { Select } from '~/components/ui/select';
import { paths } from '~/lib/paths';

interface ImportPackDialogProps {
  pack: PackSummary | null;
  onClose: () => void;
}

export function ImportPackDialog({ pack, onClose }: ImportPackDialogProps) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const connections = useListConnections();
  const importPack = useImportPack();
  const [connection, setConnection] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  const items = connections.data?.items ?? [];
  const needsConnection = Boolean(pack?.connection_key);
  const ready = pack !== null && (!needsConnection || connection !== '');
  const probeFields = pack?.probe_fields ?? [];
  const anyValue = Object.values(values).some((value) => value.trim() !== '');
  const checksOn = pack ? probeSampleFrom(probeFields, values) !== null : false;

  const close = () => {
    setConnection('');
    setValues({});
    setError(null);
    onClose();
  };

  const submit = () => {
    if (!pack) return;
    setError(null);
    importPack.mutate(
      {
        key: pack.key,
        data: importPackBody(pack, connection, values),
      },
      {
        onSuccess: (done) => {
          void client.invalidateQueries({ queryKey: getListCaseTypesQueryKey() });
          void client.invalidateQueries();
          toast.success(`${pack.name} is ready.`);
          close();
          void navigate(paths.caseType(done.case_type_id));
        },
        onError: (c) =>
          setError(c instanceof ApiError ? c.message : 'The pack could not be imported.'),
      },
    );
  };

  return (
    <Dialog
      open={pack !== null}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title={pack ? `Use ${pack.name}` : 'Use a pack'}
      description={pack?.description}
      actions={
        <>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={importPack.isPending}
            disabled={!ready || (anyValue && !checksOn)}
            onClick={submit}
          >
            {pack?.imported ? 'Publish a new version' : 'Import pack'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {error ? <Banner variant="danger">{error}</Banner> : null}
        {pack?.imported ? (
          <Banner variant="warning">
            This pack is already in your workspace. Importing it publishes a new version of its case
            type and tools.
          </Banner>
        ) : null}
        <p className="text-small text-text-2">
          This adds the case type and its {pack?.tool_count}{' '}
          {pack?.tool_count === 1 ? 'tool' : 'tools'}. You can change everything afterwards.
        </p>
        {needsConnection ? (
          connections.isLoading ? (
            <p className="text-small text-text-3">Loading connections…</p>
          ) : items.length === 0 ? (
            <Banner variant="warning">
              The pack's tools call an outside system, so they need a connection to it.{' '}
              <Link to={paths.connections} className="underline underline-offset-4">
                Create a connection
              </Link>{' '}
              first, then come back.
            </Banner>
          ) : (
            <Field
              label="Connection for the pack's tools"
              hint="The system these tools will call. Its host allow-list and credential apply."
            >
              {({ id, describedBy }) => (
                <Select
                  id={id}
                  aria-describedby={describedBy}
                  className="w-full"
                  value={connection}
                  onChange={(e) => setConnection(e.target.value)}
                >
                  <option value="">Choose a connection</option>
                  {items.map((item) => (
                    <option key={item.id} value={item.name}>
                      {item.name} ({item.base_url})
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          )
        ) : null}
        {probeFields.length > 0 ? (
          <fieldset className="flex flex-col gap-3">
            <legend className="text-small font-medium">Check values</legend>
            <p className="text-small text-text-2">
              Real values the scheduled check calls the tools with, such as a transaction that
              exists in the connected system. Fill in all of them to check the pack's tools on a
              schedule, or leave them empty and add them to each tool later.
            </p>
            {probeFields.map((field) => (
              <Field
                key={field.name}
                label={field.name}
                hint={field.type === 'string' ? undefined : field.type}
                error={
                  anyValue && (values[field.name] ?? '').trim() === ''
                    ? 'Fill in every value, or clear them all.'
                    : undefined
                }
              >
                {({ id, describedBy, invalid }) => (
                  <Input
                    id={id}
                    aria-describedby={describedBy}
                    invalid={invalid}
                    className="font-mono"
                    value={values[field.name] ?? ''}
                    onChange={(e) => setValues({ ...values, [field.name]: e.target.value })}
                  />
                )}
              </Field>
            ))}
            <p className="text-small text-text-3" aria-live="polite">
              {checksOn
                ? 'Checks will run every 5 minutes.'
                : 'The tools will not be checked until each has its check values.'}
            </p>
          </fieldset>
        ) : null}
      </div>
    </Dialog>
  );
}
