import { Input } from '~/components/ui/field';

interface SecretFieldProps {
  id: string;
  value: string;
  onChange: (value: string) => void;
  describedBy?: string;
  invalid?: boolean;
  placeholder?: string;
}

export function SecretField({
  id,
  value,
  onChange,
  describedBy,
  invalid,
  placeholder,
}: SecretFieldProps) {
  return (
    <Input
      id={id}
      type="password"
      autoComplete="new-password"
      spellCheck={false}
      aria-describedby={describedBy}
      invalid={invalid}
      value={value}
      placeholder={placeholder}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}
