import { useState } from 'react';
import type { IntakeField } from '~/api/generated/model';
import { Field, Input } from '~/components/ui/field';

interface IntakeFieldExtrasProps {
  field: IntakeField;
  errors: Record<string, string>;
  at: string;
  onChange: (patch: Partial<IntakeField>) => void;
}

export function parseValues(text: string): string[] {
  return text
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '');
}

export function IntakeFieldExtras({ field, errors, at, onChange }: IntakeFieldExtrasProps) {
  const [text, setText] = useState((field.enum ?? []).join(', '));
  const isEnum = field.type === 'enum';
  const isText = field.type === 'string';
  if (!isEnum && !isText) return null;

  return (
    <div className="col-span-4 grid grid-cols-2 gap-3 max-md:col-span-1 max-md:grid-cols-1">
      {isEnum ? (
        <Field
          label="Allowed values"
          hint="Separate with commas. At most 50."
          error={errors[`${at}.enum`]}
        >
          {({ id, describedBy, invalid }) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              invalid={invalid}
              placeholder="duplicate, fraud, not_received"
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                const values = parseValues(e.target.value);
                onChange({ enum: values.length > 0 ? values : undefined });
              }}
            />
          )}
        </Field>
      ) : null}
      {isText ? (
        <>
          <Field
            label="Pattern"
            hint="Optional regular expression the value must match."
            error={errors[`${at}.pattern`]}
          >
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                invalid={invalid}
                className="font-mono"
                value={field.pattern ?? ''}
                onChange={(e) => onChange({ pattern: e.target.value || undefined })}
              />
            )}
          </Field>
          <Field
            label="Longest value"
            hint="Optional. Characters, 1 to 5000."
            error={errors[`${at}.max_length`]}
          >
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                invalid={invalid}
                inputMode="numeric"
                className="w-32"
                value={field.max_length === undefined ? '' : String(field.max_length)}
                onChange={(e) =>
                  onChange({
                    max_length: e.target.value.trim() === '' ? undefined : Number(e.target.value),
                  })
                }
              />
            )}
          </Field>
        </>
      ) : null}
    </div>
  );
}
