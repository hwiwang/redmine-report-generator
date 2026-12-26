import type { ComponentPropsWithRef } from 'react';
import { cn } from '@/lib/cn';

export type ButtonVariant =
  | 'primary'
  | 'apply'
  | 'secondary'
  | 'outline'
  | 'ghost'
  | 'danger-outline';

export type ButtonSize = 'xs' | 'sm' | 'md';

export interface ButtonProps extends ComponentPropsWithRef<'button'> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary: 'bg-green-600 text-white hover:bg-green-700 border border-transparent shadow-xs',
  apply: 'bg-brand-900 text-white hover:bg-brand-800 border border-transparent shadow-xs',
  secondary:
    'bg-white/15 text-white border border-white/30 hover:bg-white/25',
  outline:
    'bg-white text-slate-700 border border-slate-300 hover:bg-slate-50 hover:border-slate-400',
  ghost:
    'bg-transparent text-slate-600 border border-transparent hover:bg-slate-100 hover:text-slate-900',
  'danger-outline':
    'bg-white text-red-600 border border-red-200 hover:bg-red-50 hover:border-red-300',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  xs: 'px-2 py-1 text-[11.5px] rounded',
  sm: 'px-2.5 py-1.5 text-xs rounded-md',
  md: 'px-3.5 py-1.5 text-[12.5px] rounded-md',
};

export function Button({
  variant = 'outline',
  size = 'md',
  fullWidth = false,
  type = 'button',
  className,
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        'inline-flex items-center justify-center gap-1.5 font-semibold cursor-pointer select-none transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:opacity-50 disabled:cursor-not-allowed',
        VARIANT_CLASSES[variant],
        SIZE_CLASSES[size],
        fullWidth && 'w-full py-2.5 text-[13.5px]',
        className
      )}
      {...rest}
    />
  );
}
