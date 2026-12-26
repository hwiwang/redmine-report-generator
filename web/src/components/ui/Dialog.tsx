import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Button } from './Button';

export interface ModalDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  /** Whether clicking outside or pressing Esc closes the dialog */
  dismissible?: boolean;
  /** Optional hook when user requests dismiss even while non-dismissible */
  onDismissAttempt?: () => void;
  size?: 'sm' | 'md' | 'lg';
  headerTone?: 'light' | 'navy';
}

const SIZE_WIDTH: Record<NonNullable<ModalDialogProps['size']>, string> = {
  sm: 'w-[min(94vw,440px)]',
  md: 'w-[min(94vw,600px)]',
  lg: 'w-[min(95vw,820px)]',
};

/**
 * Accessible modal dialog built on native <dialog> + showModal().
 * Provides native top-layer stacking, background inertness, Esc dismissal,
 * focus restoration, and pointer-bounds outside-click fallback for Safari.
 */
export function ModalDialog({
  open,
  onClose,
  title,
  children,
  footer,
  dismissible = true,
  onDismissAttempt,
  size = 'md',
  headerTone = 'light',
}: ModalDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const pressedOutsideRef = useRef(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      if (!dialog.open) {
        if (typeof dialog.showModal === 'function') {
          dialog.showModal();
        } else {
          dialog.setAttribute('open', '');
        }
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleCancel = (ev: Event) => {
      ev.preventDefault();
      if (dismissible) {
        onClose();
      } else {
        onDismissAttempt?.();
      }
    };

    const isOutside = (ev: PointerEvent) => {
      const rect = dialog.getBoundingClientRect();
      return (
        ev.clientX < rect.left ||
        ev.clientX > rect.right ||
        ev.clientY < rect.top ||
        ev.clientY > rect.bottom
      );
    };

    const handlePointerDown = (ev: PointerEvent) => {
      pressedOutsideRef.current = isOutside(ev);
    };

    const handlePointerUp = (ev: PointerEvent) => {
      if (pressedOutsideRef.current && isOutside(ev)) {
        if (dismissible) {
          onClose();
        } else {
          onDismissAttempt?.();
        }
      }
      pressedOutsideRef.current = false;
    };

    dialog.addEventListener('cancel', handleCancel);
    dialog.addEventListener('pointerdown', handlePointerDown);
    dialog.addEventListener('pointerup', handlePointerUp);
    return () => {
      dialog.removeEventListener('cancel', handleCancel);
      dialog.removeEventListener('pointerdown', handlePointerDown);
      dialog.removeEventListener('pointerup', handlePointerUp);
    };
  }, [dismissible, onClose, onDismissAttempt]);

  if (!open) {
    return null;
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      className={cn(
        'rounded-xl bg-white shadow-2xl border border-slate-200 text-slate-800',
        SIZE_WIDTH[size]
      )}
    >
      <div className="flex max-h-[90vh] flex-col overflow-hidden rounded-xl bg-white">
        <div
          className={cn(
            'flex items-center justify-between gap-3 px-4 py-3 border-b',
            headerTone === 'navy'
              ? 'bg-brand-900 text-white border-brand-800'
              : 'bg-slate-50 text-slate-900 border-slate-200'
          )}
        >
          <h1 id={titleId} className="m-0 text-[15px] font-bold leading-snug">
            {title}
          </h1>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭窗口"
            className={cn(
              'inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700',
              headerTone === 'navy'
                ? 'text-white/90 hover:bg-white/15'
                : 'text-slate-600 hover:bg-slate-200/70'
            )}
          >
            <span>关闭</span>
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-4 py-3.5">{children}</div>
        {footer ? (
          <div className="flex items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-4 py-2.5">
            {footer}
          </div>
        ) : null}
      </div>
    </dialog>
  );
}

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = '确认',
  cancelLabel = '取消',
  destructive = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  return (
    <ModalDialog
      open={open}
      onClose={onCancel}
      title={title}
      size="sm"
      footer={
        <div className="flex w-full items-center justify-end gap-2">
          <Button variant="outline" size="sm" onClick={onCancel} autoFocus={destructive}>
            {cancelLabel}
          </Button>
          <Button
            variant={destructive ? 'danger-outline' : 'apply'}
            size="sm"
            onClick={onConfirm}
            autoFocus={!destructive}
          >
            {confirmLabel}
          </Button>
        </div>
      }
    >
      <p className="m-0 text-[13px] leading-relaxed text-slate-700">{description}</p>
    </ModalDialog>
  );
}

export interface PromptDialogProps {
  open: boolean;
  title: string;
  label: string;
  defaultValue?: string;
  placeholder?: string;
  confirmLabel?: string;
  onSubmit: (value: string) => void;
  onCancel: () => void;
}

export function PromptDialog({
  open,
  title,
  label,
  defaultValue = '',
  placeholder = '',
  confirmLabel = '确定',
  onSubmit,
  onCancel,
}: PromptDialogProps) {
  const [value, setValue] = useState(defaultValue);
  const inputId = useId();

  useEffect(() => {
    if (open) {
      setValue(defaultValue);
    }
  }, [open, defaultValue]);

  const handleFormSubmit = (ev: React.FormEvent) => {
    ev.preventDefault();
    const trimmed = value.trim();
    if (!trimmed) return;
    onSubmit(trimmed);
  };

  return (
    <ModalDialog open={open} onClose={onCancel} title={title} size="sm">
      <form onSubmit={handleFormSubmit} className="space-y-3">
        <div>
          <label htmlFor={inputId} className="eng-label">
            {label}
          </label>
          <input
            id={inputId}
            type="text"
            className="eng-input"
            value={value}
            placeholder={placeholder}
            onChange={(e) => setValue(e.target.value)}
            autoFocus
            required
          />
        </div>
        <div className="flex items-center justify-end gap-2 pt-1">
          <Button variant="outline" size="sm" onClick={onCancel}>
            取消
          </Button>
          <Button type="submit" variant="apply" size="sm" disabled={!value.trim()}>
            {confirmLabel}
          </Button>
        </div>
      </form>
    </ModalDialog>
  );
}
