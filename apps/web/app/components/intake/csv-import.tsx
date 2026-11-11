import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useImportCasesCsv } from '~/api/generated/cases/cases';
import type { CsvImportResult } from '~/api/generated/model';
import { ApiError } from '~/api/errors';
import { useCaseTypeOptions, useIntakeFields } from '~/components/intake/use-intake-fields';
import { Banner } from '~/components/ui/banner';
import { Button } from '~/components/ui/button';
import { Field, Textarea } from '~/components/ui/field';
import { SectionCard } from '~/components/ui/section-card';
import { Select } from '~/components/ui/select';

const MAX_BYTES = 2_000_000;
const MAX_ROWS = 1000;

function headerOf(csv: string) {
  const first = csv.split(/\r?\n/, 1)[0] ?? '';
  return first
    .split(',')
    .map((cell) => cell.trim().replace(/^"|"$/g, ''))
    .filter((cell) => cell !== '');
}

function rowCount(csv: string) {
  return Math.max(0, csv.split(/\r?\n/).filter((line) => line.trim() !== '').length - 1);
}

export function CsvImport() {
  const client = useQueryClient();
  const caseTypes = useCaseTypeOptions();
  const importCsv = useImportCasesCsv();
  const [caseTypeId, setCaseTypeId] = useState('');
  const [csv, setCsv] = useState('');
  const [columns, setColumns] = useState<Record<string, string>>({});
  const [result, setResult] = useState<CsvImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const selected = caseTypes.items.find((item) => item.id === caseTypeId);
  const { fields } = useIntakeFields(caseTypeId || undefined);
  const header = useMemo(() => headerOf(csv), [csv]);
  const rows = rowCount(csv);
  const tooMany = rows > MAX_ROWS;
  const tooBig = csv.length > MAX_BYTES;
  const matched = fields.filter((field) => header.includes(columns[field.key] ?? field.key));
  const missing = fields.filter(
    (field) => field.required !== false && !header.includes(columns[field.key] ?? field.key),
  );
  const ready = Boolean(selected) && header.length > 0 && rows > 0 && !tooMany && !tooBig;

  const readFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_BYTES) {
      setError('That file is larger than 2 MB. Split it and import in parts.');
      return;
    }
    setError(null);
    setResult(null);
    setCsv(await file.text());
  };

  const submit = () => {
    if (!selected) return;
    setError(null);
    setResult(null);
    const column_map = Object.fromEntries(
      Object.entries(columns).filter(([, value]) => value !== ''),
    );
    importCsv.mutate(
      { data: { case_type: selected.key, csv, column_map } },
      {
        onSuccess: (done) => {
          setResult(done);
          void client.invalidateQueries();
          const text = `${done.created} ${done.created === 1 ? 'case' : 'cases'} created.`;
          if (done.created === 0) toast.warning(text);
          else toast.success(text);
        },
        onError: (c) =>
          setError(c instanceof ApiError ? c.message : 'The import could not be run.'),
      },
    );
  };

  return (
    <SectionCard
      title="Import a CSV"
      description="Open many cases from a spreadsheet, for example a backlog. The first row must be a header. Up to 1,000 rows at a time."
    >
      <div className="flex flex-col gap-5">
        {error ? <Banner variant="danger">{error}</Banner> : null}

        <div className="grid grid-cols-2 gap-4 max-md:grid-cols-1">
          <Field label="Case type" hint="Each row opens a case of this type.">
            {({ id, describedBy }) => (
              <Select
                id={id}
                aria-describedby={describedBy}
                className="w-full"
                value={caseTypeId}
                onChange={(e) => {
                  setCaseTypeId(e.target.value);
                  setColumns({});
                  setResult(null);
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
          <Field label="CSV file" hint="Or paste the rows below.">
            {({ id, describedBy }) => (
              <input
                id={id}
                aria-describedby={describedBy}
                type="file"
                accept=".csv,text/csv"
                className="h-9 w-full rounded-md border border-control-border bg-surface px-2 text-small file:mr-3 file:h-full file:border-0 file:bg-transparent file:font-medium file:text-text focus-visible:border-accent focus-visible:ring-3 focus-visible:ring-accent/25 focus-visible:outline-none"
                onChange={(e) => void readFile(e.target.files?.[0])}
              />
            )}
          </Field>
        </div>

        <Field
          label="CSV rows"
          error={
            tooMany
              ? `${rows} rows is over the limit of ${MAX_ROWS}. Split the file.`
              : tooBig
                ? 'That is larger than 2 MB. Split it and import in parts.'
                : undefined
          }
          hint={header.length > 0 ? `${rows} rows, ${header.length} columns.` : undefined}
        >
          {({ id, describedBy, invalid }) => (
            <Textarea
              id={id}
              aria-describedby={describedBy}
              invalid={invalid}
              className="min-h-40 font-mono"
              placeholder={'reference,amount,customer_email\nTX-1001,25000,ada@example.com'}
              value={csv}
              onChange={(e) => {
                setCsv(e.target.value);
                setResult(null);
              }}
            />
          )}
        </Field>

        {selected && header.length > 0 ? (
          <section aria-labelledby="columns-heading" className="flex flex-col gap-3">
            <div>
              <h3 id="columns-heading" className="text-h4">
                Columns
              </h3>
              <p className="text-small text-text-3">
                Each intake field reads the column with the same name. Pick another column where the
                names differ.
              </p>
            </div>
            <ul className="grid grid-cols-2 gap-x-4 gap-y-3 max-md:grid-cols-1">
              {fields.map((field) => (
                <li key={field.key}>
                  <Field
                    label={`${field.label} (${field.key})`}
                    hint={
                      header.includes(columns[field.key] ?? field.key)
                        ? undefined
                        : field.required === false
                          ? 'No matching column. This field will stay empty.'
                          : 'No matching column. Rows will be rejected.'
                    }
                  >
                    {({ id, describedBy }) => (
                      <Select
                        id={id}
                        aria-describedby={describedBy}
                        className="w-full"
                        value={columns[field.key] ?? ''}
                        onChange={(e) =>
                          setColumns((current) => ({ ...current, [field.key]: e.target.value }))
                        }
                      >
                        <option value="">Same name ({field.key})</option>
                        {header.map((name) => (
                          <option key={name} value={name}>
                            {name}
                          </option>
                        ))}
                      </Select>
                    )}
                  </Field>
                </li>
              ))}
            </ul>
            {missing.length > 0 ? (
              <Banner variant="warning">
                Required fields with no column: {missing.map((field) => field.label).join(', ')}.
                Those rows will be rejected.
              </Banner>
            ) : (
              <p className="text-small text-text-3">
                {matched.length} of {fields.length} fields have a column.
              </p>
            )}
          </section>
        ) : null}

        <div>
          <Button
            variant="primary"
            loading={importCsv.isPending}
            disabled={!ready}
            onClick={submit}
          >
            Import {rows > 0 ? `${rows} ${rows === 1 ? 'row' : 'rows'}` : 'cases'}
          </Button>
        </div>

        {result ? (
          <div className="flex flex-col gap-3">
            <Banner variant={result.rejected.length > 0 ? 'warning' : 'success'}>
              {result.created} created, {result.duplicates} already existed,{' '}
              {result.rejected.length} rejected.
            </Banner>
            {result.rejected.length > 0 ? (
              <div className="overflow-hidden rounded-lg border border-border">
                <table className="w-full text-left text-small">
                  <caption className="sr-only">Rejected rows</caption>
                  <thead className="border-b border-border bg-surface-2 text-caption text-text-3">
                    <tr>
                      <th scope="col" className="w-24 px-4 py-2 font-medium">
                        Row
                      </th>
                      <th scope="col" className="px-4 py-2 font-medium">
                        Why it was rejected
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.rejected.slice(0, 50).map((item) => (
                      <tr key={item.row} className="border-b border-border last:border-0">
                        <td className="px-4 py-2 tabular">{item.row}</td>
                        <td className="px-4 py-2">{item.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </SectionCard>
  );
}
