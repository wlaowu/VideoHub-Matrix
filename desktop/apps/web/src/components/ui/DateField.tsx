import {
  CalendarDate,
  endOfMonth,
  getDayOfWeek,
  getLocalTimeZone,
  parseDate,
  startOfMonth,
  today,
} from '@internationalized/date';
import { CalendarDays, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useFieldIds, type FieldInfo } from './Field';
import { OverlayVisibilityContext } from './OverlayVisibility';
import { Button } from './primitives/button';
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from './primitives/popover';

type DateFieldProps = FieldInfo & {
  id?: string;
  value: string;
  onValueChange: (value: string) => void;
  disabled?: boolean;
  required?: boolean;
};

type SegmentParts = {
  year?: number;
  month?: number;
  day?: number;
};

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'] as const;

function safeParseDate(value: string): CalendarDate | null {
  if (!value) return null;
  try {
    return parseDate(value);
  } catch {
    return null;
  }
}

function maxDayOf(year?: number, month?: number): number {
  if (!year || !month || month < 1 || month > 12) return 31;
  return endOfMonth(new CalendarDate(Math.max(1, Math.min(9999, year)), month, 1)).day;
}

function buildMonthWeeks(monthStart: CalendarDate): CalendarDate[][] {
  // getDayOfWeek with 'en-US' returns 0 for Sunday .. 6 for Saturday.
  const leading = getDayOfWeek(monthStart, 'en-US');
  let cursor = monthStart.subtract({ days: leading });
  const weeks: CalendarDate[][] = [];
  for (let weekIndex = 0; weekIndex < 6; weekIndex++) {
    const row: CalendarDate[] = [];
    for (let dayIndex = 0; dayIndex < 7; dayIndex++) {
      row.push(cursor);
      cursor = cursor.add({ days: 1 });
    }
    if (weekIndex < 5 || row[0].month === monthStart.month) {
      weeks.push(row);
    }
  }
  return weeks;
}

export function DateField({
  label,
  hint,
  error,
  value,
  onValueChange,
  disabled = false,
  required,
  ...props
}: DateFieldProps) {
  const { id, describedBy } = useFieldIds({ label, hint, error, ...props });
  const visible = useContext(OverlayVisibilityContext);
  const inactive = disabled || !visible;
  // CalendarDate carries only the original civil date; never convert through UTC/Date.
  const committed = useMemo(() => safeParseDate(value), [value]);
  const [draft, setDraft] = useState<SegmentParts>(() =>
    committed ? { year: committed.year, month: committed.month, day: committed.day } : {},
  );
  const [open, setOpen] = useState(false);
  const [focusedWithin, setFocusedWithin] = useState(false);
  const [visibleMonth, setVisibleMonth] = useState<CalendarDate>(() =>
    startOfMonth(committed ?? today(getLocalTimeZone())),
  );

  const yearRef = useRef<HTMLSpanElement>(null);
  const monthRef = useRef<HTMLSpanElement>(null);
  const dayRef = useRef<HTMLSpanElement>(null);
  const bufferRef = useRef<{ year: string; month: string; day: string }>({
    year: '',
    month: '',
    day: '',
  });

  useEffect(() => {
    if (committed) {
      setDraft({ year: committed.year, month: committed.month, day: committed.day });
      setVisibleMonth(startOfMonth(committed));
    } else if (!value) {
      setDraft({});
    }
  }, [committed, value]);

  useEffect(() => {
    if (inactive) setOpen(false);
  }, [inactive]);

  const applyParts = (next: SegmentParts) => {
    if (next.year !== undefined && next.month !== undefined && next.day !== undefined) {
      const clampedYear = Math.max(1, Math.min(9999, next.year));
      const clampedMonth = Math.max(1, Math.min(12, next.month));
      const clampedDay = Math.max(1, Math.min(maxDayOf(clampedYear, clampedMonth), next.day));
      const normalized = { year: clampedYear, month: clampedMonth, day: clampedDay };
      setDraft(normalized);
      const nextDate = new CalendarDate(clampedYear, clampedMonth, clampedDay);
      setVisibleMonth(startOfMonth(nextDate));
      const nextStr = nextDate.toString();
      if (nextStr !== value) onValueChange(nextStr);
    } else {
      setDraft(next);
      if (
        next.year === undefined &&
        next.month === undefined &&
        next.day === undefined &&
        value !== ''
      ) {
        onValueChange('');
      }
    }
  };

  const stepSegment = (kind: 'year' | 'month' | 'day', delta: number) => {
    const fallback = committed ?? today(getLocalTimeZone());
    if (committed) {
      const shifted =
        kind === 'year'
          ? committed.add({ years: delta })
          : kind === 'month'
            ? committed.add({ months: delta })
            : committed.add({ days: delta });
      if (shifted.year >= 1 && shifted.year <= 9999) {
        setDraft({ year: shifted.year, month: shifted.month, day: shifted.day });
        setVisibleMonth(startOfMonth(shifted));
        onValueChange(shifted.toString());
      }
      return;
    }
    const current = draft[kind];
    if (kind === 'year') {
      const nextYear =
        current === undefined ? fallback.year : Math.max(1, Math.min(9999, current + delta));
      applyParts({ ...draft, year: nextYear });
    } else if (kind === 'month') {
      const nextMonth =
        current === undefined ? fallback.month : ((current - 1 + delta + 12) % 12) + 1;
      applyParts({ ...draft, month: nextMonth });
    } else {
      const limit = maxDayOf(draft.year, draft.month);
      const nextDay =
        current === undefined ? fallback.day : ((current - 1 + delta + limit) % limit) + 1;
      applyParts({ ...draft, day: nextDay });
    }
  };

  const displaySegment = (kind: 'year' | 'month' | 'day') => {
    const val = draft[kind];
    if (val === undefined) {
      return kind === 'year' ? 'yyyy' : kind === 'month' ? 'mm' : 'dd';
    }
    return kind === 'year' ? String(val).padStart(4, '0') : String(val).padStart(2, '0');
  };

  const todayDate = today(getLocalTimeZone());
  const weeks = useMemo(() => buildMonthWeeks(visibleMonth), [visibleMonth]);

  const renderSegment = (
    kind: 'year' | 'month' | 'day',
    title: string,
    ref: React.RefObject<HTMLSpanElement | null>,
    prevRef?: React.RefObject<HTMLSpanElement | null>,
    nextRef?: React.RefObject<HTMLSpanElement | null>,
  ) => {
    const maxLen = kind === 'year' ? 4 : 2;
    const maxVal =
      kind === 'year' ? 9999 : kind === 'month' ? 12 : maxDayOf(draft.year, draft.month);
    const val = draft[kind];
    const formatted = displaySegment(kind);

    return (
      <span
        ref={ref}
        role="spinbutton"
        tabIndex={disabled ? undefined : 0}
        contentEditable={!disabled}
        suppressContentEditableWarning
        spellCheck={false}
        inputMode="numeric"
        aria-label={`${title}, ${label}`}
        aria-disabled={disabled || undefined}
        aria-valuemin={1}
        aria-valuemax={maxVal}
        aria-valuenow={val}
        data-placeholder={val === undefined ? true : undefined}
        className="ui-date-segment"
        onFocus={() => {
          bufferRef.current[kind] = '';
        }}
        onKeyDown={(event) => {
          if (disabled) return;
          if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
            event.preventDefault();
            bufferRef.current[kind] = '';
            return;
          }
          if (event.key === 'ArrowLeft') {
            event.preventDefault();
            prevRef?.current?.focus();
            return;
          }
          if (event.key === 'ArrowRight') {
            event.preventDefault();
            nextRef?.current?.focus();
            return;
          }
          if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
            event.preventDefault();
            bufferRef.current[kind] = '';
            stepSegment(kind, event.key === 'ArrowUp' ? 1 : -1);
            return;
          }
          if (event.key === 'Backspace' || event.key === 'Delete') {
            event.preventDefault();
            bufferRef.current[kind] = '';
            applyParts({ ...draft, [kind]: undefined });
            return;
          }
          if (event.key === 'Enter') {
            event.preventDefault();
            return;
          }
          if (!event.ctrlKey && !event.metaKey && !event.altKey && /^[0-9]$/.test(event.key)) {
            event.preventDefault();
            let nextBuffer =
              bufferRef.current[kind].length >= maxLen
                ? event.key
                : bufferRef.current[kind] + event.key;
            let parsed = Number(nextBuffer);
            if (parsed > maxVal) {
              nextBuffer = event.key;
              parsed = Number(nextBuffer);
            }
            bufferRef.current[kind] = nextBuffer;
            if (parsed === 0 && nextBuffer.length < maxLen) {
              setDraft((prev) => ({ ...prev, [kind]: undefined }));
              return;
            }
            const clamped = Math.max(1, Math.min(maxVal, parsed));
            applyParts({ ...draft, [kind]: clamped });
            const shouldAdvance =
              nextBuffer.length >= maxLen ||
              (kind === 'month' && clamped > 1) ||
              (kind === 'day' && clamped > 3);
            if (shouldAdvance && nextRef?.current) {
              bufferRef.current[kind] = '';
              nextRef.current.focus();
            }
          } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
            event.preventDefault();
          }
        }}
        onInput={(event) => {
          const digits = (event.currentTarget.textContent ?? '')
            .replace(/\D+/g, '')
            .slice(0, maxLen);
          bufferRef.current[kind] = '';
          if (!digits) {
            event.currentTarget.textContent =
              kind === 'year' ? 'yyyy' : kind === 'month' ? 'mm' : 'dd';
            applyParts({ ...draft, [kind]: undefined });
            return;
          }
          const num = Math.max(1, Math.min(maxVal, Number(digits)));
          event.currentTarget.textContent =
            kind === 'year' ? String(num).padStart(4, '0') : String(num).padStart(2, '0');
          applyParts({ ...draft, [kind]: num });
        }}
      >
        {formatted}
      </span>
    );
  };

  return (
    <div className="field ui-field">
      <div
        className="ui-date-picker"
        data-disabled={disabled || undefined}
        data-invalid={error ? true : undefined}
      >
        <label
          id={`${id}-label`}
          onClick={() => {
            if (!disabled) yearRef.current?.focus();
          }}
        >
          {label}
          {required && <span aria-hidden="true">*</span>}
        </label>
        <Popover
          open={open && !inactive}
          onOpenChange={(next) => {
            if (!inactive) {
              if (next) {
                setVisibleMonth(startOfMonth(committed ?? today(getLocalTimeZone())));
              }
              setOpen(next);
            } else {
              setOpen(false);
            }
          }}
        >
          <PopoverAnchor asChild>
            <div
              id={id}
              role="group"
              aria-labelledby={`${id}-label`}
              aria-describedby={describedBy}
              aria-invalid={error ? true : undefined}
              data-focus-within={focusedWithin || undefined}
              className="ui-date-input ui-input"
              onFocus={() => setFocusedWithin(true)}
              onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                  setFocusedWithin(false);
                }
              }}
            >
              <div className="ui-date-segments">
                {renderSegment('year', '年', yearRef, undefined, monthRef)}
                <span aria-hidden="true">/</span>
                {renderSegment('month', '月', monthRef, yearRef, dayRef)}
                <span aria-hidden="true">/</span>
                {renderSegment('day', '日', dayRef, monthRef, undefined)}
              </div>
              {committed && (
                <Button
                  type="button"
                  variant="ghost"
                  size="none"
                  className="ui-control-action"
                  aria-label={`清除${label}`}
                  disabled={disabled}
                  onClick={() => {
                    setDraft({});
                    onValueChange('');
                    yearRef.current?.focus();
                  }}
                >
                  <X size={14} aria-hidden="true" />
                </Button>
              )}
              <PopoverTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="none"
                  className="ui-control-action"
                  aria-label={`打开${label}日历`}
                  disabled={disabled}
                >
                  <CalendarDays size={17} aria-hidden="true" />
                </Button>
              </PopoverTrigger>
            </div>
          </PopoverAnchor>
          <PopoverContent className="ui-calendar-popup">
            <div role="dialog" aria-label={`${label}日历`} className="ui-calendar-dialog">
              <div className="ui-calendar">
                <header className="ui-calendar-header">
                  <Button
                    type="button"
                    variant="ghost"
                    size="none"
                    className="ui-control-action"
                    aria-label="上个月"
                    disabled={visibleMonth.year <= 1 && visibleMonth.month <= 1}
                    onClick={() => setVisibleMonth((prev) => prev.subtract({ months: 1 }))}
                  >
                    <ChevronLeft size={17} aria-hidden="true" />
                  </Button>
                  <h2>{`${visibleMonth.year}年${visibleMonth.month}月`}</h2>
                  <Button
                    type="button"
                    variant="ghost"
                    size="none"
                    className="ui-control-action"
                    aria-label="下个月"
                    disabled={visibleMonth.year >= 9999 && visibleMonth.month >= 12}
                    onClick={() => setVisibleMonth((prev) => prev.add({ months: 1 }))}
                  >
                    <ChevronRight size={17} aria-hidden="true" />
                  </Button>
                </header>
                <table role="grid" aria-label={`${visibleMonth.year}年${visibleMonth.month}月`}>
                  <thead>
                    <tr>
                      {WEEKDAYS.map((weekday) => (
                        <th key={weekday} scope="col">
                          {weekday}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {weeks.map((week, rowIndex) => (
                      <tr key={rowIndex}>
                        {week.map((day) => {
                          const isSelected = committed ? day.compare(committed) === 0 : false;
                          const isToday = day.compare(todayDate) === 0;
                          const isOutside = day.month !== visibleMonth.month;
                          return (
                            <td
                              key={day.toString()}
                              role="gridcell"
                              aria-selected={isSelected || undefined}
                            >
                              <Button
                                type="button"
                                variant="ghost"
                                size="none"
                                className="ui-calendar-day"
                                data-selected={isSelected || undefined}
                                data-today={isToday || undefined}
                                data-outside-month={isOutside || undefined}
                                aria-label={`${day.year}年${day.month}月${day.day}日`}
                                onClick={() => {
                                  setDraft({ year: day.year, month: day.month, day: day.day });
                                  onValueChange(day.toString());
                                  setOpen(false);
                                }}
                              >
                                {day.day}
                              </Button>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <footer className="ui-calendar-footer">
                <Button
                  type="button"
                  variant="ghost"
                  size="none"
                  onClick={() => {
                    setDraft({});
                    onValueChange('');
                    setOpen(false);
                  }}
                >
                  清除
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="none"
                  onClick={() => {
                    const currentToday = today(getLocalTimeZone());
                    setDraft({
                      year: currentToday.year,
                      month: currentToday.month,
                      day: currentToday.day,
                    });
                    onValueChange(currentToday.toString());
                    setOpen(false);
                  }}
                >
                  今天
                </Button>
              </footer>
            </div>
          </PopoverContent>
        </Popover>
      </div>
      {hint && (
        <p className="hint" id={`${id}-hint`}>
          {hint}
        </p>
      )}
      {error && (
        <p className="ui-field-error" id={`${id}-error`} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
