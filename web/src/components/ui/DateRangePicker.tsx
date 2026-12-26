import { useMemo } from 'react';
import { Calendar, X } from 'lucide-react';
import {
  endOfMonth,
  format,
  isValid,
  parseISO,
  startOfMonth,
  subDays,
  subMonths,
} from 'date-fns';
import { zhCN } from 'date-fns/locale';
import { DayPicker, type DateRange } from 'react-day-picker';
import { cn } from '@/lib/cn';
import { Button } from './Button';
import { Popover } from './Popover';

export interface DateRangePickerProps {
  from?: string;
  to?: string;
  onChange: (next: { from: string; to: string }) => void;
  placeholder?: string;
  className?: string;
}

function toDate(str?: string): Date | undefined {
  if (!str) return undefined;
  const parsed = parseISO(str);
  return isValid(parsed) ? parsed : undefined;
}

function toIsoDate(d?: Date): string {
  return d && isValid(d) ? format(d, 'yyyy-MM-dd') : '';
}

export function DateRangePicker({
  from = '',
  to = '',
  onChange,
  placeholder = '选择创建日期范围',
  className,
}: DateRangePickerProps) {
  const selected = useMemo<DateRange | undefined>(() => {
    const f = toDate(from);
    const t = toDate(to);
    if (!f && !t) return undefined;
    return { from: f, to: t };
  }, [from, to]);

  const hasValue = Boolean(from || to);
  const displayLabel = hasValue ? `${from || '*'} ~ ${to || '*'}` : placeholder;

  const applyRange = (f?: Date, t?: Date) => {
    onChange({ from: toIsoDate(f), to: toIsoDate(t) });
  };

  const today = new Date();
  const quickRanges = [
    { label: '近 7 天', from: subDays(today, 6), to: today },
    { label: '近 30 天', from: subDays(today, 29), to: today },
    { label: '本月', from: startOfMonth(today), to: today },
    {
      label: '上月',
      from: startOfMonth(subMonths(today, 1)),
      to: endOfMonth(subMonths(today, 1)),
    },
  ];

  return (
    <Popover
      placement="bottom-end"
      className="p-0 overflow-hidden"
      trigger={({ ref, open, getReferenceProps }) => (
        <div
          ref={ref}
          {...getReferenceProps()}
          role="button"
          tabIndex={0}
          aria-expanded={open}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              (e.currentTarget as HTMLDivElement).click();
            }
          }}
          className={cn(
            'eng-input flex items-center justify-between gap-2 cursor-pointer select-none',
            open && 'border-brand-700 ring-2 ring-brand-700/15',
            className
          )}
        >
          <span className={cn('flex items-center gap-1.5 truncate', !hasValue && 'text-slate-400')}>
            <Calendar className="h-3.5 w-3.5 shrink-0 text-slate-500" aria-hidden="true" />
            <span className="truncate">{displayLabel}</span>
          </span>
          {hasValue ? (
            <button
              type="button"
              aria-label="清空日期范围"
              onClick={(e) => {
                e.stopPropagation();
                onChange({ from: '', to: '' });
              }}
              className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      )}
    >
      {({ close }) => (
        <div className="flex flex-col sm:flex-row">
          <div className="flex flex-row sm:flex-col gap-1 border-b sm:border-b-0 sm:border-r border-slate-200 bg-slate-50 p-2.5 sm:w-28">
            <div className="hidden sm:block text-[11px] font-semibold text-slate-500 px-1.5 pb-1">
              快捷范围
            </div>
            {quickRanges.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => {
                  applyRange(preset.from, preset.to);
                  close();
                }}
                className="rounded-md px-2 py-1 text-left text-xs font-medium text-slate-700 hover:bg-brand-50 hover:text-brand-900 cursor-pointer transition-colors"
              >
                {preset.label}
              </button>
            ))}
            <div className="sm:mt-auto sm:pt-2 sm:border-t sm:border-slate-200">
              <Button
                variant="ghost"
                size="xs"
                onClick={() => {
                  onChange({ from: '', to: '' });
                  close();
                }}
                className="w-full justify-start text-slate-500"
              >
                清空日期
              </Button>
            </div>
          </div>
          <div className="p-3">
            <DayPicker
              mode="range"
              locale={zhCN}
              selected={selected}
              onSelect={(range) => applyRange(range?.from, range?.to)}
              numberOfMonths={1}
              showOutsideDays
            />
            <div className="mt-2 flex items-center justify-between gap-2 border-t border-slate-100 pt-2 text-[11.5px] text-slate-500">
              <span>{hasValue ? `${from || '不限'} 至 ${to || '不限'}` : '点击起止日期进行区间选择'}</span>
              <Button variant="apply" size="xs" onClick={close}>
                确定
              </Button>
            </div>
          </div>
        </div>
      )}
    </Popover>
  );
}
