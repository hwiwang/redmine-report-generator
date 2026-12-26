import NumberFlow from '@number-flow/react';
import { cn } from '@/lib/cn';

export interface AnimatedNumberProps {
  value: number | null;
  suffix?: string;
  placeholder?: string;
  className?: string;
}

export function AnimatedNumber({
  value,
  suffix,
  placeholder = '-',
  className,
}: AnimatedNumberProps) {
  if (value === null || !Number.isFinite(value)) {
    return <span className={className}>{placeholder}</span>;
  }
  return (
    <NumberFlow
      value={value}
      suffix={suffix}
      respectMotionPreference
      className={cn('tabular-nums', className)}
    />
  );
}
