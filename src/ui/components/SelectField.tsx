import { HelpIcon } from './HelpIcon';

interface Props<T extends string> {
  id: string;
  label: string;
  help: string;
  value: T;
  options: readonly T[];
  optionLabels: Record<T, string>;
  onChange: (value: T) => void;
  /** Options shown but not choosable, with a note after their label. */
  disabled?: { options: ReadonlySet<T>; note: string };
}

export function SelectField<T extends string>(props: Props<T>) {
  const { id, label, help, value, options, optionLabels, onChange, disabled } = props;
  return (
    <div class="field">
      <label for={id}>{label}</label>
      <HelpIcon />
      <select
        id={id}
        aria-describedby={`${id}-help`}
        value={value}
        onChange={(e) => onChange(e.currentTarget.value as T)}
      >
        {options.map((option) => (
          <option key={option} value={option} disabled={disabled?.options.has(option)}>
            {optionLabels[option]}
            {disabled?.options.has(option) && ` ${disabled.note}`}
          </option>
        ))}
      </select>
      <p id={`${id}-help`} class="help">
        {help}
      </p>
    </div>
  );
}
