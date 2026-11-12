import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  getListConnectionsQueryKey,
  useCreateConnection,
  useDeleteConnection,
  useListConnections,
  useSetConnectionSecret,
  useTestConnection,
  useUpdateConnection,
} from '~/api/generated/connections/connections';
import type { Connection, CreateConnectionBody } from '~/api/generated/model';
import { ApiError } from '~/api/errors';
import { AppIcon } from '~/components/app-icon';
import { SecretField } from '~/components/connections/secret-field';
import { Banner } from '~/components/ui/banner';
import { Button } from '~/components/ui/button';
import { Dialog } from '~/components/ui/dialog';
import { EmptyState } from '~/components/ui/empty-state';
import { ErrorCard } from '~/components/ui/error-card';
import { Field, Input } from '~/components/ui/field';
import { PageHeader } from '~/components/ui/page-header';
import { RelativeTime } from '~/components/ui/relative-time';
import { Select } from '~/components/ui/select';
import { SkeletonCard } from '~/components/ui/skeleton';

export function meta() {
  return [{ title: 'Connections · trails' }];
}

const AUTH_LABELS: Record<Connection['auth_type'], string> = {
  none: 'No authentication',
  bearer: 'Bearer token',
  api_key_header: 'API key in a header',
  basic: 'Basic (user:password)',
};

const NAME = /^[a-z][a-z0-9-]{1,63}$/;
const TEST_PATH = /^\/[A-Za-z0-9._~!$&'()*+,;=:@%/-]*$/;
const HOST = /^(?:[a-z0-9-]+\.)+[a-z]{2,}$/;

function messageOf(error: unknown, fallback: string) {
  return error instanceof ApiError ? error.message : fallback;
}

function parseHosts(raw: string) {
  return raw
    .split(/[\s,]+/)
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);
}

function CreateDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const client = useQueryClient();
  const create = useCreateConnection();
  const [name, setName] = useState('');
  const [baseUrl, setBaseUrl] = useState('https://');
  const [testPath, setTestPath] = useState('');
  const [hosts, setHosts] = useState('');
  const [authType, setAuthType] = useState<Connection['auth_type']>('bearer');
  const [header, setHeader] = useState('');
  const [secret, setSecret] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);

  const reset = () => {
    setName('');
    setBaseUrl('https://');
    setTestPath('');
    setHosts('');
    setAuthType('bearer');
    setHeader('');
    setSecret('');
    setErrors({});
    setServerError(null);
  };

  const submit = () => {
    const found: Record<string, string> = {};
    const list = parseHosts(hosts);
    if (!NAME.test(name)) found.name = 'Use lowercase letters, digits and hyphens.';
    if (!baseUrl.startsWith('https://') || baseUrl.length < 12) found.baseUrl = 'Use an https URL.';
    if (list.length === 0 || list.some((host) => !HOST.test(host))) {
      found.hosts = 'Enter host names such as api.example.com, separated by commas.';
    }
    if (testPath !== '' && !TEST_PATH.test(testPath)) {
      found.testPath = 'Start with a slash, for example /health.';
    }
    if (authType === 'api_key_header' && !/^[A-Za-z0-9-]{1,60}$/.test(header)) {
      found.header = 'Name the header that carries the key.';
    }
    if (authType !== 'none' && secret === '')
      found.secret = 'Add the credential for this auth type.';
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    const body: CreateConnectionBody = {
      name,
      base_url: baseUrl,
      allowed_hosts: list,
      auth_type: authType,
      ...(testPath !== '' ? { test_path: testPath } : {}),
      ...(authType === 'api_key_header' ? { auth_header_name: header } : {}),
      ...(authType !== 'none' ? { secret } : {}),
    };
    create.mutate(
      { data: body },
      {
        onSuccess: () => {
          setSecret('');
          void client.invalidateQueries({ queryKey: getListConnectionsQueryKey() });
          toast.success('Connection added.');
          reset();
          onClose();
        },
        onError: (caught) =>
          setServerError(messageOf(caught, 'The connection could not be saved.')),
      },
    );
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          reset();
          onClose();
        }
      }}
      title="Add a connection"
      description="Where tools send their calls. The secret is stored encrypted and can never be read back."
      size="lg"
      actions={
        <>
          <Button
            variant="ghost"
            onClick={() => {
              reset();
              onClose();
            }}
          >
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={create.isPending}
            loadingLabel="Saving…"
            onClick={submit}
          >
            Add connection
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {serverError ? <Banner variant="danger">{serverError}</Banner> : null}
        <Field label="Name" hint="Tools refer to this name." error={errors.name}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              invalid={invalid}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          )}
        </Field>
        <Field label="Base URL" error={errors.baseUrl}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              invalid={invalid}
              className="font-mono"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
            />
          )}
        </Field>
        <Field
          label="Test path"
          hint="Optional. What Test calls, such as /health. Leave empty to call the base URL."
          error={errors.testPath}
        >
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              invalid={invalid}
              className="font-mono"
              value={testPath}
              onChange={(e) => setTestPath(e.target.value)}
            />
          )}
        </Field>
        <Field
          label="Allowed hosts"
          hint="Calls to any other host are refused."
          error={errors.hosts}
        >
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              invalid={invalid}
              className="font-mono"
              value={hosts}
              onChange={(e) => setHosts(e.target.value)}
            />
          )}
        </Field>
        <Field label="Authentication">
          {({ id }) => (
            <Select
              id={id}
              className="w-full"
              value={authType}
              onChange={(e) => setAuthType(e.target.value as Connection['auth_type'])}
            >
              {(Object.keys(AUTH_LABELS) as Connection['auth_type'][]).map((type) => (
                <option key={type} value={type}>
                  {AUTH_LABELS[type]}
                </option>
              ))}
            </Select>
          )}
        </Field>
        {authType === 'api_key_header' ? (
          <Field label="Header name" error={errors.header}>
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                invalid={invalid}
                value={header}
                onChange={(e) => setHeader(e.target.value)}
              />
            )}
          </Field>
        ) : null}
        {authType !== 'none' ? (
          <Field
            label="Secret"
            hint="Shown once, here. It is never displayed again."
            error={errors.secret}
          >
            {({ id, describedBy, invalid }) => (
              <SecretField
                id={id}
                describedBy={describedBy}
                invalid={invalid}
                value={secret}
                onChange={setSecret}
              />
            )}
          </Field>
        ) : null}
      </div>
    </Dialog>
  );
}

function RotateDialog({
  connection,
  onClose,
}: {
  connection: Connection | null;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const set = useSetConnectionSecret();
  const [secret, setSecret] = useState('');
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    setSecret('');
    setError(null);
    onClose();
  };

  return (
    <Dialog
      open={connection !== null}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title={connection?.has_secret ? 'Rotate the secret' : 'Set the secret'}
      description="Enter the new value. The current one is replaced and is never shown."
      actions={
        <>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={set.isPending}
            loadingLabel="Saving…"
            disabled={secret === ''}
            onClick={() => {
              if (!connection) return;
              set.mutate(
                { id: connection.id, data: { secret } },
                {
                  onSuccess: () => {
                    void client.invalidateQueries({ queryKey: getListConnectionsQueryKey() });
                    toast.success('Secret updated.');
                    close();
                  },
                  onError: (caught) =>
                    setError(messageOf(caught, 'The secret could not be saved.')),
                },
              );
            }}
          >
            Save secret
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {error ? <Banner variant="danger">{error}</Banner> : null}
        <Field label="New secret">
          {({ id, describedBy }) => (
            <SecretField id={id} describedBy={describedBy} value={secret} onChange={setSecret} />
          )}
        </Field>
      </div>
    </Dialog>
  );
}

function EditDialog({
  connection,
  onClose,
}: {
  connection: Connection | null;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const update = useUpdateConnection();
  const [name, setName] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [testPath, setTestPath] = useState('');
  const [hosts, setHosts] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [loadedId, setLoadedId] = useState<string | null>(null);

  if (connection && connection.id !== loadedId) {
    setLoadedId(connection.id);
    setName(connection.name);
    setBaseUrl(connection.base_url);
    setTestPath(connection.test_path ?? '');
    setHosts(connection.allowed_hosts.join(', '));
    setErrors({});
    setServerError(null);
  }

  const close = () => {
    setLoadedId(null);
    onClose();
  };

  const submit = () => {
    if (!connection) return;
    const found: Record<string, string> = {};
    const list = parseHosts(hosts);
    if (!NAME.test(name)) found.name = 'Use lowercase letters, digits and hyphens.';
    if (!baseUrl.startsWith('https://') || baseUrl.length < 12) found.baseUrl = 'Use an https URL.';
    if (list.length === 0 || list.some((host) => !HOST.test(host))) {
      found.hosts = 'Enter host names such as api.example.com, separated by commas.';
    }
    if (testPath !== '' && !TEST_PATH.test(testPath)) {
      found.testPath = 'Start with a slash, for example /health.';
    }
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    update.mutate(
      {
        id: connection.id,
        data: {
          ...(name !== connection.name ? { name } : {}),
          base_url: baseUrl,
          test_path: testPath === '' ? null : testPath,
          allowed_hosts: list,
        },
      },
      {
        onSuccess: () => {
          void client.invalidateQueries({ queryKey: getListConnectionsQueryKey() });
          toast.success('Connection updated.');
          close();
        },
        onError: (caught) =>
          setServerError(messageOf(caught, 'The connection could not be saved.')),
      },
    );
  };

  return (
    <Dialog
      open={connection !== null}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title="Edit connection"
      description="A connection can be renamed only while no tool uses it."
      size="lg"
      actions={
        <>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={update.isPending}
            loadingLabel="Saving…"
            onClick={submit}
          >
            Save changes
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {serverError ? <Banner variant="danger">{serverError}</Banner> : null}
        <Field label="Name" error={errors.name}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              invalid={invalid}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          )}
        </Field>
        <Field label="Base URL" error={errors.baseUrl}>
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              invalid={invalid}
              className="font-mono"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
            />
          )}
        </Field>
        <Field
          label="Test path"
          hint="Optional. What Test calls, such as /health."
          error={errors.testPath}
        >
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              invalid={invalid}
              className="font-mono"
              value={testPath}
              onChange={(e) => setTestPath(e.target.value)}
            />
          )}
        </Field>
        <Field
          label="Allowed hosts"
          hint="Calls to any other host are refused."
          error={errors.hosts}
        >
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              invalid={invalid}
              className="font-mono"
              value={hosts}
              onChange={(e) => setHosts(e.target.value)}
            />
          )}
        </Field>
      </div>
    </Dialog>
  );
}

function DeleteDialog({
  connection,
  onClose,
}: {
  connection: Connection | null;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const remove = useDeleteConnection();
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    setError(null);
    onClose();
  };

  return (
    <Dialog
      open={connection !== null}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title="Delete this connection?"
      description={
        connection
          ? `${connection.name} and its stored secret are removed. This cannot be undone.`
          : ''
      }
      actions={
        <>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            loading={remove.isPending}
            loadingLabel="Deleting…"
            onClick={() => {
              if (!connection) return;
              remove.mutate(
                { id: connection.id },
                {
                  onSuccess: () => {
                    void client.invalidateQueries({ queryKey: getListConnectionsQueryKey() });
                    toast.success('Connection deleted.');
                    close();
                  },
                  onError: (caught) =>
                    setError(messageOf(caught, 'The connection could not be deleted.')),
                },
              );
            }}
          >
            Delete connection
          </Button>
        </>
      }
    >
      {error ? <Banner variant="danger">{error}</Banner> : null}
    </Dialog>
  );
}

function ConnectionCard({
  connection,
  onRotate,
  onEdit,
  onDelete,
}: {
  connection: Connection;
  onRotate: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const test = useTestConnection();
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  return (
    <li className="rounded-lg border border-border bg-surface p-5 shadow-card">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-h3">{connection.name}</h2>
          <p className="truncate font-mono text-code text-text-2">{connection.base_url}</p>
        </div>
        <div className="flex gap-2">
          <Button
            variant="secondary"
            size="sm"
            loading={test.isPending}
            loadingLabel="Testing…"
            onClick={() =>
              test.mutate(
                { id: connection.id },
                {
                  onSuccess: (data) =>
                    setResult({
                      ok: data.ok,
                      text: data.ok
                        ? `Reached the host in ${data.latency_ms} ms.`
                        : (data.error ?? 'The host could not be reached.'),
                    }),
                  onError: (caught) =>
                    setResult({ ok: false, text: messageOf(caught, 'The test failed.') }),
                },
              )
            }
          >
            Test
          </Button>
          {connection.auth_type !== 'none' ? (
            <Button variant="secondary" size="sm" onClick={onRotate}>
              <AppIcon name="common.key" size={16} />
              {connection.has_secret ? 'Rotate secret' : 'Set secret'}
            </Button>
          ) : null}
          <Button variant="secondary" size="sm" onClick={onEdit}>
            Edit
          </Button>
          <Button variant="ghost" size="sm" onClick={onDelete}>
            Delete
          </Button>
        </div>
      </div>

      <dl className="mt-4 grid grid-cols-[8rem_1fr] gap-x-4 gap-y-2 text-small">
        <dt className="text-text-3">Authentication</dt>
        <dd>
          {AUTH_LABELS[connection.auth_type]}
          {connection.auth_header_name ? ` (${connection.auth_header_name})` : ''}
        </dd>
        <dt className="text-text-3">Secret</dt>
        <dd className="flex items-center gap-2">
          {connection.auth_type === 'none' ? (
            'Not needed'
          ) : connection.has_secret ? (
            <>
              <AppIcon name="common.lock" size={16} className="text-text-3" />
              <span>Set</span>
              {connection.secret_updated_at ? (
                <span className="text-text-3">
                  , updated <RelativeTime at={connection.secret_updated_at} />
                </span>
              ) : null}
            </>
          ) : (
            <span className="text-warning">Not set. Tools on this connection will fail.</span>
          )}
        </dd>
        <dt className="text-text-3">Allowed hosts</dt>
        <dd className="font-mono">{connection.allowed_hosts.join(', ')}</dd>
        <dt className="text-text-3">Test path</dt>
        <dd className="font-mono">{connection.test_path ?? 'Base URL'}</dd>
        <dt className="text-text-3">Used by</dt>
        <dd className="tabular">
          {connection.tools_using} {connection.tools_using === 1 ? 'tool' : 'tools'}
        </dd>
      </dl>
      <div aria-live="polite">
        {result ? (
          <Banner variant={result.ok ? 'success' : 'danger'} className="mt-4">
            {result.text}
          </Banner>
        ) : null}
      </div>
    </li>
  );
}

export default function Connections() {
  const connections = useListConnections();
  const [adding, setAdding] = useState(false);
  const [rotating, setRotating] = useState<Connection | null>(null);
  const [editing, setEditing] = useState<Connection | null>(null);
  const [deleting, setDeleting] = useState<Connection | null>(null);

  return (
    <>
      <PageHeader
        title="Connections"
        subtitle="Hosts the agent's tools may call, and the credentials they use. Secrets are write-only."
        actions={
          <Button variant="primary" onClick={() => setAdding(true)}>
            <AppIcon name="common.plus" size={16} />
            Add connection
          </Button>
        }
      />
      {connections.isError ? (
        <ErrorCard
          message={messageOf(connections.error, 'Connections could not be loaded.')}
          onRetry={() => void connections.refetch()}
          retrying={connections.isFetching}
        />
      ) : connections.isPending ? (
        <SkeletonCard className="h-48" />
      ) : connections.data.items.length === 0 ? (
        <div className="rounded-lg border border-border bg-surface shadow-card">
          <EmptyState
            icon="nav.connections"
            title="No connections yet"
            description="Add the host your tools will call before you create a tool."
            action={
              <Button variant="primary" onClick={() => setAdding(true)}>
                Add connection
              </Button>
            }
          />
        </div>
      ) : (
        <ul className="flex flex-col gap-4">
          {connections.data.items.map((connection) => (
            <ConnectionCard
              key={connection.id}
              connection={connection}
              onRotate={() => setRotating(connection)}
              onEdit={() => setEditing(connection)}
              onDelete={() => setDeleting(connection)}
            />
          ))}
        </ul>
      )}
      <CreateDialog open={adding} onClose={() => setAdding(false)} />
      <RotateDialog connection={rotating} onClose={() => setRotating(null)} />
      <EditDialog connection={editing} onClose={() => setEditing(null)} />
      <DeleteDialog connection={deleting} onClose={() => setDeleting(null)} />
    </>
  );
}
