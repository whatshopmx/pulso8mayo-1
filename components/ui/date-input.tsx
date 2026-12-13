"use client";

import * as React from "react";
import { format } from "date-fns";
import { es } from "date-fns/locale";
import { CalendarIcon } from "lucide-react";

import { cn } from "@/lib/utils";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

/**
 * Drop-in replacement for `<Input type="date">` / `<Input type="datetime-local">`
 * that always displays dates in Mexican format (DD/MM/YYYY), independent of the
 * browser/OS locale (native date inputs follow the browser locale, e.g. MM/DD/YYYY).
 *
 * Uses the native input value and constraint-validation conventions:
 * - `value` / `defaultValue` are ISO civil strings: "YYYY-MM-DD" (or "YYYY-MM-DDTHH:mm").
 * - `onChange` receives an event-like object with `target.value` in ISO format
 *   ("" while the date is empty/incomplete), so `e.target.value` handlers and
 *   react-hook-form `{...field}` keep working.
 * - `name` submits the ISO value through a hidden input (FormData friendly).
 * - `min` / `max` (ISO) are enforced in the calendar and when typing.
 */

type DateInputChangeEvent = React.ChangeEvent<HTMLInputElement>;

export interface DateInputProps
  extends Omit<
    React.InputHTMLAttributes<HTMLInputElement>,
    "type" | "value" | "defaultValue" | "onChange" | "min" | "max"
  > {
  type?: "date" | "datetime-local";
  value?: string | null;
  defaultValue?: string | null;
  min?: string;
  max?: string;
  onChange?: (event: DateInputChangeEvent) => void;
  /** Convenience callback with the ISO value. */
  onValueChange?: (value: string) => void;
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/;

function parseIsoDate(value?: string | null): Date | undefined {
  const m = ISO_DATE.exec(value ?? "");
  if (!m) return undefined;
  const year = Number(m[1]), month = Number(m[2]), day = Number(m[3]);
  const d = new Date(0);
  d.setFullYear(year, month - 1, day);
  d.setHours(0, 0, 0, 0);
  return year > 0 && d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day
    ? d : undefined;
}

function isoToDisplay(value?: string | null): string {
  const d = parseIsoDate(value);
  return d ? format(d, "dd/MM/yyyy") : "";
}

function isoTime(value?: string | null): string {
  const m = /T(\d{2}:\d{2})/.exec(value ?? "");
  return m ? m[1] : "";
}

/** "dd/MM/yyyy" -> "yyyy-MM-dd" (only when it's a real calendar date). */
function displayToIso(text: string): string | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text);
  if (!m) return null;
  const iso = `${m[3]}-${m[2]}-${m[1]}`;
  return parseIsoDate(iso) ? iso : null;
}

/** Keeps only digits and inserts slashes as the user types: 12122026 -> 12/12/2026 */
function maskDisplay(raw: string): string {
  const digits = raw.replace(/\D/g, "").slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}/${digits.slice(2)}`;
  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
}

export const DateInput = React.forwardRef<HTMLInputElement, DateInputProps>(function DateInput(
  {
    type = "date",
    value,
    defaultValue,
    onChange,
    onValueChange,
    onBlur,
    name,
    id,
    min,
    max,
    required,
    disabled,
    readOnly,
    className,
    placeholder = "DD/MM/AAAA",
    ...rest
  },
  ref
) {
  const isDateTime = type === "datetime-local";
  const isControlled = value !== undefined;
  const [innerValue, setInnerValue] = React.useState<string>(defaultValue ?? "");
  const currentValue = (isControlled ? value : innerValue) ?? "";

  const [text, setText] = React.useState(() => isoToDisplay(currentValue));
  const [open, setOpen] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement>(null);

  // Keep the visible text in sync when the value changes from outside,
  // without clobbering a partially typed date.
  React.useEffect(() => {
    const typedIso = displayToIso(text);
    const valueDate = currentValue.slice(0, 10);
    if (typedIso === valueDate) return;
    if (!valueDate && text && !typedIso) return; // user is mid-typing
    setText(isoToDisplay(currentValue));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentValue]);

  const emit = React.useCallback(
    (next: string) => {
      if (next === currentValue) return;
      if (!isControlled) setInnerValue(next);
      onValueChange?.(next);
      if (onChange) {
        const target = { value: next, name: name ?? "", type, id: id ?? "" } as unknown as HTMLInputElement;
        onChange({
          target,
          currentTarget: target,
          type: "change",
          preventDefault() {},
          stopPropagation() {},
          persist() {},
          nativeEvent: undefined,
        } as unknown as DateInputChangeEvent);
      }
    },
    [currentValue, isControlled, onChange, onValueChange, name, type, id]
  );

  const combine = (datePart: string, timePart: string) =>
    datePart ? (isDateTime ? `${datePart}T${timePart || "00:00"}` : datePart) : "";

  const time = isoTime(currentValue);
  const typedIso = displayToIso(text);
  const candidate = typedIso ? combine(typedIso, time) : "";
  const lowerBound = isDateTime ? min : min?.slice(0, 10);
  const upperBound = isDateTime ? max : max?.slice(0, 10);
  const validationMessage = !text ? ""
    : !typedIso ? "Escribe una fecha válida en formato DD/MM/AAAA."
    : lowerBound && candidate < lowerBound ? `La fecha debe ser igual o posterior a ${isoToDisplay(min)}${isDateTime ? ` ${isoTime(min)}` : ""}.`
    : upperBound && candidate > upperBound ? `La fecha debe ser igual o anterior a ${isoToDisplay(max)}${isDateTime ? ` ${isoTime(max)}` : ""}.`
    : "";

  // A pattern alone accepts impossible and out-of-range dates, even in optional
  // fields. Use browser constraint validation so forms cannot silently submit them.
  React.useLayoutEffect(() => {
    inputRef.current?.setCustomValidity(validationMessage);
  }, [validationMessage]);

  const handleTextChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const masked = maskDisplay(e.target.value);
    setText(masked);
    const iso = displayToIso(masked);
    if (iso) emit(combine(iso, time));
    else if (!masked || currentValue) emit("");
  };

  const handleBlur = (e: React.FocusEvent<HTMLInputElement>) => {
    // Keep invalid drafts visible so optional fields cannot silently discard them.
    onBlur?.(e);
  };

  const selected = parseIsoDate(currentValue);
  const minDate = parseIsoDate(min);
  const maxDate = parseIsoDate(max);
  const disabledDays = [
    ...(minDate ? [{ before: minDate }] : []),
    ...(maxDate ? [{ after: maxDate }] : []),
  ];

  const field = (
      <div
        data-slot="input"
        className={cn(
          "relative flex h-9 w-full min-w-0 items-center rounded-md border border-input bg-transparent text-base transition-[color,box-shadow] dark:bg-input/30 md:text-sm",
          "focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50",
          "has-[input[aria-invalid=true]]:border-destructive",
          disabled && "pointer-events-none cursor-not-allowed opacity-50",
          !isDateTime && className
        )}
      >
        <input
          {...rest}
          ref={(node) => {
            inputRef.current = node;
            if (typeof ref === "function") ref(node);
            else if (ref) ref.current = node;
          }}
          id={id}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          placeholder={placeholder}
          value={text}
          onChange={handleTextChange}
          onBlur={handleBlur}
          required={required}
          disabled={disabled}
          readOnly={readOnly}
          aria-invalid={validationMessage ? true : rest["aria-invalid"]}
          pattern="\d{2}/\d{2}/\d{4}"
          title="Formato DD/MM/AAAA"
          maxLength={10}
          className="h-full w-full min-w-0 bg-transparent py-1 pl-2.5 pr-8 text-[length:inherit] tabular-nums outline-none placeholder:text-muted-foreground"
        />
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              disabled={disabled || readOnly}
              aria-label="Abrir calendario"
              className="absolute right-1 inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground disabled:pointer-events-none"
            >
              <CalendarIcon className="h-3.5 w-3.5" />
            </button>
          </PopoverTrigger>
          <PopoverContent className="w-auto p-0" align="start">
            <Calendar
              mode="single"
              locale={es}
              labels={{ labelPrevious: () => "Mes anterior", labelNext: () => "Mes siguiente" }}
              selected={selected}
              defaultMonth={selected ?? maxDate ?? minDate}
              disabled={disabledDays.length ? disabledDays : undefined}
              onSelect={(date) => {
                if (!date) return;
                const iso = format(date, "yyyy-MM-dd");
                setText(format(date, "dd/MM/yyyy"));
                emit(combine(iso, time));
                setOpen(false);
              }}
              initialFocus
            />
          </PopoverContent>
        </Popover>
        {name && <input type="hidden" name={name} value={currentValue} disabled={disabled} />}
      </div>
  );

  if (!isDateTime) return field;

  return (
    <div className={cn("flex w-full items-center gap-1.5", className)}>
      {field}
      {(
        <input
          type="time"
          aria-label="Hora"
          value={time}
          disabled={disabled || !currentValue}
          readOnly={readOnly}
          required={required && !!currentValue}
          min={currentValue.slice(0, 10) === min?.slice(0, 10) ? isoTime(min) : undefined}
          max={currentValue.slice(0, 10) === max?.slice(0, 10) ? isoTime(max) : undefined}
          step={rest.step}
          onChange={(e) => {
            const datePart = currentValue.slice(0, 10);
            if (datePart) emit(combine(datePart, e.target.value));
          }}
          className="h-9 w-28 shrink-0 rounded-md border border-input bg-transparent px-2 text-sm tabular-nums outline-none dark:bg-input/30 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50"
        />
      )}
    </div>
  );
});
