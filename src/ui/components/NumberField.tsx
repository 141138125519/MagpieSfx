import { useLayoutEffect, useState } from 'preact/hooks';
import type { Issue } from '../../core/validate';
import { fieldMessage } from '../../errors/messages';
import { parseNumber } from '../numbers';
import { HelpIcon } from './HelpIcon';

interface Props {
  id: string;
  label: string;
  unit?: string;
  unitSpoken?: string;
  help: string;
  value: number;
  error: string | undefined;
  format: (value: number) => string;
  check: (value: number) => Issue | null;
  round: (value: number) => number;
  slider: { min: number; max: number; step: number; to: (value: number) => number; from: (position: number) => number };
  onChange: (value: number) => void;
  onError: (message: string | null) => void;
  /** An error shown elsewhere that also concerns this box, such as an envelope card's timing error. */
  sharedError?: { id: string; active: boolean };
}

/** A number box and a slider that share one value. */
export function NumberField(props: Props) {
  const { id, label, unit, unitSpoken, help, value, error, format, check, round, slider, onChange, onError, sharedError } = props;
  const [text, setText] = useState(format(value));

  // Layout effect: a later effect could put an old value back during fast slider moves.
  useLayoutEffect(() => setText(format(value)), [value]);

  function accept(next: number) {
    onError(null);
    onChange(next);
    setText(format(next));
  }

  function commit() {
    const typed = parseNumber(text);
    const issue = check(typed);
    if (issue) onError(fieldMessage(issue));
    else accept(round(typed));
  }

  function onInput(next: string) {
    setText(next);
    // An error goes away as soon as the value is fixed, without waiting for Enter.
    if (error !== undefined) {
      const typed = parseNumber(next);
      if (!check(typed)) {
        onError(null);
      }
    }
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'Enter') commit();
    if (event.key === 'Escape') {
      setText(format(value));
      onError(null);
    }
  }

  return (
    <div class="field">
      <label for={id}>{label}</label>
      <HelpIcon />
      <div class="number-row">
        {/* Not type="number": Chrome ignores typed letters there, so they could never be reported (A-06). */}
        <input
          id={id}
          type="text"
          inputMode="decimal"
          autocomplete="off"
          value={text}
          aria-invalid={error !== undefined || sharedError?.active ? 'true' : undefined}
          aria-describedby={`${unit ? `${id}-unit ` : ''}${id}-help ${id}-error${sharedError ? ` ${sharedError.id}` : ''}`}
          onInput={(e) => onInput(e.currentTarget.value)}
          onBlur={commit}
          onKeyDown={onKeyDown}
        />
        <span id={`${id}-unit`} class="unit">
          {unit && (
            <>
              <span aria-hidden="true">{unit}</span>
              <span class="visually-hidden">{unitSpoken}</span>
            </>
          )}
        </span>
        <input
          type="range"
          aria-label={`${label} slider`}
          aria-describedby={`${id}-help`}
          aria-valuetext={unitSpoken ? `${format(value)} ${unitSpoken}` : format(value)}
          min={slider.min}
          max={slider.max}
          step={slider.step}
          value={slider.to(value)}
          onInput={(e) => accept(round(slider.from(Number(e.currentTarget.value))))}
        />
      </div>
      <p id={`${id}-help`} class="help">
        {help}
      </p>
      {/* Always takes up a line, so showing an error never moves the Export button mid-click. */}
      <p id={`${id}-error`} class="field-error">
        {error !== undefined && (
          <>
            <span aria-hidden="true">⚠ </span>
            {error}
          </>
        )}
      </p>
    </div>
  );
}
