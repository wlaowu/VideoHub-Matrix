import {
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent,
} from 'react';
import { CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight, Clock3 } from 'lucide-react';
import { Button as ShadcnButton } from '../../console/primitives/button';
import { Input as ShadcnInput } from '../../console/primitives/input';
import { Popover, PopoverContent, PopoverTrigger } from '../../console/primitives/popover';
import { cn } from '../../console/utils';
import '../../styles/calendar.css';

export type CalendarInputType = 'date' | 'month' | 'datetime-local' | 'time';
export function isCalendarInputType(type?: string): type is CalendarInputType {
  return ['date', 'month', 'datetime-local', 'time'].includes(type ?? '');
}
const pad = (value: number) => String(value).padStart(2, '0');
const yearText = (year: number) => String(year).padStart(4, '0');
const dateText = (year: number, month: number, day: number) =>
  `${yearText(year)}-${pad(month)}-${pad(day)}`;
const daysInMonth = (year: number, month: number) =>
  [
    31,
    year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ][month - 1];
function dayDate(value: string) {
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(12, 0, 0, 0);
  return date;
}
function moveDay(value: string, amount: number) {
  const date = dayDate(value);
  date.setUTCDate(date.getUTCDate() + amount);
  return dateText(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}
function moveMonth(value: string, amount: number) {
  const [year, month, day] = value.split('-').map(Number);
  const index = year * 12 + month - 1 + amount;
  const nextYear = Math.floor(index / 12),
    nextMonth = (((index % 12) + 12) % 12) + 1;
  return dateText(nextYear, nextMonth, Math.min(day, daysInMonth(nextYear, nextMonth)));
}
function displayValue(value: string, type: CalendarInputType) {
  if (!value) return type === 'month' ? '选择月份' : type === 'time' ? '选择时间' : '选择日期';
  if (type === 'time') return value;
  const [date, time] = value.split('T');
  const [year, month, day] = date.split('-');
  return `${year}年${Number(month)}月${type === 'month' ? '' : `${Number(day)}日`}${time ? `  ${time}` : ''}`;
}

/** One calendar UI built on shadcn Popover/Button/Input; hidden Input remains form validation authority. */
export function CalendarInput({
  label,
  type,
  ref,
  className = '',
  ...props
}: Omit<ComponentProps<'input'>, 'type'> & { type: CalendarInputType; label: string }) {
  const generated = useId(),
    id = props.id ?? generated,
    panelId = `${id}-calendar`;
  const native = useRef<HTMLInputElement>(null),
    trigger = useRef<HTMLButtonElement>(null),
    panel = useRef<HTMLDivElement>(null);
  useImperativeHandle(ref, () => native.current!, []);
  const [uncontrolled, setUncontrolled] = useState(String(props.defaultValue ?? ''));
  const value = String(props.value ?? uncontrolled);
  const todayDate = new Date();
  const today = dateText(todayDate.getFullYear(), todayDate.getMonth() + 1, todayDate.getDate());
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(today);
  const [mode, setMode] = useState<'days' | 'months' | 'years'>(
    type === 'month' ? 'months' : 'days',
  );
  const [yearPage, setYearPage] = useState(todayDate.getFullYear());
  const [draftDate, setDraftDate] = useState('');
  const [draftTime, setDraftTime] = useState('00:00');
  const [year, month] = cursor.split('-').map(Number);
  const selectedDate = type === 'datetime-local' ? draftDate : value;
  const seconds =
    props.step === 'any' ||
    (Number(props.step) > 0 && Number(props.step) < 60) ||
    draftTime.split(':').length > 2;
  const [hour = '00', minute = '00', second = '00'] = draftTime.split(':');

  function close(restoreFocus = false) {
    setOpen(false);
    if (restoreFocus) trigger.current?.focus();
  }
  function focusCell() {
    requestAnimationFrame(() => {
      panel.current
        ?.querySelector<HTMLElement>(
          '[data-calendar-active="true"]:not(:disabled), .ui-calendar-time input',
        )
        ?.focus();
    });
  }
  function prepareOpen() {
    if (props.disabled || props.readOnly) return;
    const initial = value && type !== 'time' ? value.split('T')[0] : today;
    const date = type === 'month' && value ? initial + '-01' : initial;
    setCursor(date);
    setYearPage(Number(date.slice(0, date.indexOf('-'))));
    setDraftDate(value.split('T')[0] || today);
    setDraftTime((type === 'time' ? value : value.split('T')[1]) || '00:00');
    setMode(type === 'month' ? 'months' : 'days');
    setOpen(true);
    focusCell();
  }
  function allowed(next: string) {
    if (!native.current) return true;
    const probe = native.current.cloneNode() as HTMLInputElement;
    probe.value = next;
    return (
      Boolean(probe.value) &&
      !probe.validity.rangeUnderflow &&
      !probe.validity.rangeOverflow &&
      !probe.validity.stepMismatch
    );
  }
  function commit(next: string) {
    const input = native.current;
    if (!input || props.disabled || props.readOnly || (next && !allowed(next))) return;
    if (next !== input.value) {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, next);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }
    close(true);
  }
  function chooseDate(next: string) {
    if (type === 'datetime-local') {
      setDraftDate(next);
      setCursor(next);
    } else commit(next);
  }
  function timeValue(nextHour = hour, nextMinute = minute, nextSecond = second) {
    return `${nextHour}:${nextMinute}${seconds ? `:${nextSecond}` : ''}`;
  }
  const draftValue = type === 'time' ? draftTime : `${draftDate}T${draftTime}`;
  function changeTime(part: number, text: string) {
    const number = text.replace(/\D/g, '').slice(-2);
    const segments = [hour, minute, second];
    segments[part] = number;
    setDraftTime(timeValue(...(segments as [string, string, string])));
  }
  function normalizeTime(part: number) {
    const segments = [hour, minute, second];
    segments[part] = pad(Math.min(part === 0 ? 23 : 59, Math.max(0, Number(segments[part]) || 0)));
    setDraftTime(timeValue(...(segments as [string, string, string])));
  }
  function gridKey(event: KeyboardEvent<HTMLButtonElement>, current: string) {
    const weekDay = (dayDate(current).getUTCDay() + 6) % 7;
    const offsets: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -7,
      ArrowDown: 7,
      Home: -weekDay,
      End: 6 - weekDay,
    };
    let next = offsets[event.key] !== undefined ? moveDay(current, offsets[event.key]) : null;
    if (event.key === 'PageUp' || event.key === 'PageDown')
      next = moveMonth(current, (event.key === 'PageUp' ? -1 : 1) * (event.shiftKey ? 12 : 1));
    if (!next || Number(next.split('-')[0]) < 1) return;
    event.preventDefault();
    setCursor(next);
    focusCell();
  }
  function tileKey(event: KeyboardEvent<HTMLButtonElement>, current: number) {
    const offsets: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -3,
      ArrowDown: 3,
    };
    if (!(event.key in offsets) && !['Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? 11 : current + offsets[event.key];
    if (mode === 'months') setCursor(moveMonth(cursor, next - current));
    else {
      const nextYear = yearPage + next;
      if (nextYear < 1) return;
      if (next < 0 || next > 11) setYearPage(yearPage + (next < 0 ? -12 : 12));
      setCursor(dateText(nextYear, month, 1));
    }
    focusCell();
  }
  useEffect(() => {
    if (props.disabled || props.readOnly) close();
  }, [props.disabled, props.readOnly]);
  useEffect(() => {
    const form = native.current?.form;
    if (!form || props.value !== undefined) return;
    const reset = (event: Event) =>
      setTimeout(() => {
        if (!event.defaultPrevented && native.current) setUncontrolled(native.current.value);
        close();
      }, 0);
    form.addEventListener('reset', reset);
    return () => form.removeEventListener('reset', reset);
  }, [props.value]);

  const first = dateText(year, month, 1);
  const gridStart = moveDay(first, -((dayDate(first).getUTCDay() + 6) % 7));
  const title =
    mode === 'years'
      ? `${yearPage} — ${yearPage + 11}`
      : mode === 'months'
        ? `${year}年`
        : `${year}年${month}月`;
  const Icon = type === 'time' ? Clock3 : CalendarDays;
  const modeLabel = type === 'month' ? '选择月份' : type === 'time' ? '选择时间' : '选择日期';

  return (
    <>
      <ShadcnInput
        {...props}
        type={type}
        id={`${id}-native`}
        tabIndex={-1}
        aria-hidden="true"
        className="ui-visually-hidden !h-px !min-h-0 !w-px !border-0 !p-0"
        ref={native}
        data-validation-id={id}
        data-validation-focus={id}
        onFocus={(event) => {
          trigger.current?.focus();
          props.onFocus?.(event);
        }}
        onInvalid={(event) => {
          event.preventDefault();
          trigger.current?.focus();
          props.onInvalid?.(event);
        }}
        onChange={(event) => {
          if (props.value === undefined) setUncontrolled(event.currentTarget.value);
          props.onChange?.(event);
        }}
      />
      <Popover
        open={open}
        onOpenChange={(nextOpen) => {
          if (nextOpen) prepareOpen();
          else setOpen(false);
        }}
      >
        <PopoverTrigger asChild>
          <ShadcnButton
            type="button"
            variant="outline"
            id={id}
            ref={trigger}
            className={cn('ui-calendar-trigger justify-start font-normal', className)}
            aria-label={props['aria-label'] ?? label}
            aria-haspopup="dialog"
            aria-expanded={open}
            aria-controls={panelId}
            aria-describedby={props['aria-describedby']}
            aria-invalid={props['aria-invalid']}
            aria-disabled={props.readOnly || undefined}
            disabled={props.disabled}
            data-empty={!value || undefined}
            data-readonly={props.readOnly || undefined}
            onKeyDown={(event) => {
              if (['ArrowDown', 'ArrowUp'].includes(event.key) && !open) {
                event.preventDefault();
                prepareOpen();
              }
            }}
          >
            <Icon size={17} aria-hidden="true" />
            <span>{displayValue(value, type)}</span>
            <ChevronDown size={15} className="ui-calendar-chevron ml-auto" aria-hidden="true" />
          </ShadcnButton>
        </PopoverTrigger>
        <PopoverContent
          ref={panel}
          id={panelId}
          role="dialog"
          aria-label={`${label} · ${modeLabel}`}
          className={cn(
            'ui-calendar p-3',
            type === 'month' || type === 'time' ? 'w-[312px]' : 'w-[336px]',
          )}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            focusCell();
          }}
        >
          <div className="ui-calendar-caption">
            <Icon size={15} aria-hidden="true" />
            <span>{label}</span>
          </div>
          {type !== 'time' && (
            <>
              <div className="ui-calendar-heading">
                <ShadcnButton
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="ui-calendar-nav"
                  aria-label={
                    mode === 'years' ? '前十二年' : mode === 'months' ? '上一年' : '上一月'
                  }
                  disabled={
                    mode === 'years'
                      ? yearPage <= 1
                      : year <= 1 && (mode === 'months' || month === 1)
                  }
                  onClick={() => {
                    if (mode === 'years') {
                      const next = Math.max(1, yearPage - 12);
                      setYearPage(next);
                      setCursor(dateText(next, month, 1));
                    } else setCursor(moveMonth(cursor, mode === 'months' ? -12 : -1));
                  }}
                >
                  <ChevronLeft size={17} />
                </ShadcnButton>
                <ShadcnButton
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="ui-calendar-period"
                  id={`${panelId}-heading`}
                  aria-live="polite"
                  aria-label={`${title}，切换${mode === 'days' ? '月份' : mode === 'months' ? '年份' : '月份'}`}
                  onClick={() => {
                    setYearPage(Math.max(1, year - 5));
                    setMode(mode === 'days' ? 'months' : mode === 'months' ? 'years' : 'months');
                    focusCell();
                  }}
                >
                  {title}
                  <ChevronDown size={14} aria-hidden="true" />
                </ShadcnButton>
                <ShadcnButton
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="ui-calendar-nav"
                  aria-label={
                    mode === 'years' ? '后十二年' : mode === 'months' ? '下一年' : '下一月'
                  }
                  onClick={() => {
                    if (mode === 'years') {
                      const next = yearPage + 12;
                      setYearPage(next);
                      setCursor(dateText(next, month, 1));
                    } else setCursor(moveMonth(cursor, mode === 'months' ? 12 : 1));
                  }}
                >
                  <ChevronRight size={17} />
                </ShadcnButton>
              </div>
              {mode === 'days' ? (
                <table
                  className="ui-calendar-days"
                  role="grid"
                  aria-labelledby={`${panelId}-heading`}
                >
                  <thead>
                    <tr>
                      {['一', '二', '三', '四', '五', '六', '日'].map((day) => (
                        <th key={day} scope="col" abbr={`星期${day}`}>
                          {day}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {Array.from({ length: 6 }, (_, row) => (
                      <tr key={row}>
                        {Array.from({ length: 7 }, (_, column) => {
                          const date = moveDay(gridStart, row * 7 + column),
                            current = date === cursor;
                          const enabled =
                            type === 'datetime-local'
                              ? allowed(`${date}T${draftTime}`)
                              : allowed(date);
                          return (
                            <td key={date} aria-selected={date === selectedDate}>
                              <ShadcnButton
                                type="button"
                                variant="ghost"
                                size="icon-sm"
                                tabIndex={current ? 0 : -1}
                                aria-label={displayValue(date, 'date')}
                                aria-current={date === today ? 'date' : undefined}
                                data-calendar-active={current}
                                data-outside={Number(date.split('-')[1]) !== month || undefined}
                                data-selected={date === selectedDate || undefined}
                                aria-disabled={!enabled || undefined}
                                onKeyDown={(event) => gridKey(event, date)}
                                onClick={() => {
                                  if (enabled) chooseDate(date);
                                }}
                              >
                                {Number(date.split('-')[2])}
                              </ShadcnButton>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <div
                  role="grid"
                  className="ui-calendar-tiles"
                  aria-labelledby={`${panelId}-heading`}
                >
                  {Array.from({ length: 4 }, (_, row) => (
                    <div role="row" key={row}>
                      {Array.from({ length: 3 }, (_, column) => {
                        const index = row * 3 + column,
                          nextYear = mode === 'years' ? yearPage + index : year,
                          nextMonth = mode === 'months' ? index + 1 : month;
                        const next = `${yearText(nextYear)}-${pad(nextMonth)}`;
                        const active = mode === 'years' ? nextYear === year : nextMonth === month;
                        const chosen =
                          mode === 'years'
                            ? Number(value.split('-')[0]) === nextYear
                            : value.slice(0, 7) === next;
                        return (
                          <ShadcnButton
                            type="button"
                            variant="ghost"
                            size="sm"
                            role="gridcell"
                            key={index}
                            tabIndex={active ? 0 : -1}
                            data-calendar-active={active}
                            aria-selected={chosen}
                            aria-label={
                              mode === 'years' ? `${nextYear}年` : `${nextYear}年${nextMonth}月`
                            }
                            data-selected={chosen || undefined}
                            data-today={today.startsWith(next) || undefined}
                            aria-disabled={
                              (type === 'month' && mode === 'months' && !allowed(next)) || undefined
                            }
                            onKeyDown={(event) => tileKey(event, index)}
                            onClick={() => {
                              if (mode === 'years') {
                                setCursor(dateText(nextYear, month, 1));
                                setMode('months');
                                focusCell();
                              } else if (type === 'month') {
                                if (allowed(next)) commit(next);
                              } else {
                                setCursor(`${next}-01`);
                                setMode('days');
                                focusCell();
                              }
                            }}
                          >
                            <span>{mode === 'years' ? nextYear : `${nextMonth}月`}</span>
                            {chosen && <Check size={13} aria-hidden="true" />}
                          </ShadcnButton>
                        );
                      })}
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
          {(type === 'datetime-local' || type === 'time') && (
            <div className="ui-calendar-time">
              <span>
                <Clock3 size={15} aria-hidden="true" />
                时间
              </span>
              <div>
                {[hour, minute, ...(seconds ? [second] : [])].map((segment, index) => (
                  <span className="ui-calendar-time-part" key={index}>
                    {index > 0 && <span aria-hidden="true">:</span>}
                    <ShadcnInput
                      type="text"
                      inputMode="numeric"
                      aria-label={['小时', '分钟', '秒'][index]}
                      value={segment}
                      maxLength={2}
                      className="h-8 w-11 px-1 text-center"
                      onChange={(event) => changeTime(index, event.target.value)}
                      onBlur={() => normalizeTime(index)}
                      onKeyDown={(event) => {
                        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                          event.preventDefault();
                          const limit = index === 0 ? 24 : 60;
                          changeTime(
                            index,
                            pad(
                              (Number(segment) + (event.key === 'ArrowUp' ? 1 : -1) + limit) %
                                limit,
                            ),
                          );
                        }
                      }}
                    />
                  </span>
                ))}
              </div>
            </div>
          )}
          <div className="ui-calendar-footer">
            <ShadcnButton
              type="button"
              variant="ghost"
              size="sm"
              className="ui-calendar-link"
              onClick={() => commit('')}
              disabled={!value}
            >
              清空
            </ShadcnButton>
            {type !== 'time' && (
              <ShadcnButton
                type="button"
                variant="ghost"
                size="sm"
                className="ui-calendar-link"
                disabled={
                  !allowed(
                    type === 'month'
                      ? today.slice(0, 7)
                      : type === 'datetime-local'
                        ? `${today}T${draftTime}`
                        : today,
                  )
                }
                onClick={() =>
                  type === 'datetime-local'
                    ? (setDraftDate(today), setCursor(today), setMode('days'))
                    : commit(type === 'month' ? today.slice(0, 7) : today)
                }
              >
                {type === 'month' ? '本月' : '今天'}
              </ShadcnButton>
            )}
            {(type === 'datetime-local' || type === 'time') && (
              <>
                <ShadcnButton
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="ui-calendar-link"
                  onClick={() => close(true)}
                >
                  取消
                </ShadcnButton>
                <ShadcnButton
                  type="button"
                  variant="default"
                  size="sm"
                  className="ui-calendar-confirm"
                  disabled={!allowed(draftValue)}
                  onClick={() => commit(draftValue)}
                >
                  确定
                </ShadcnButton>
              </>
            )}
          </div>
        </PopoverContent>
      </Popover>
    </>
  );
}
