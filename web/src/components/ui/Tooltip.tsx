import { useState, type ReactElement, cloneElement } from 'react';
import {
  autoUpdate,
  flip,
  FloatingPortal,
  offset,
  shift,
  useDismiss,
  useFloating,
  useFocus,
  useHover,
  useInteractions,
  useRole,
  type Placement,
} from '@floating-ui/react';
import { cn } from '@/lib/cn';

export interface TooltipProps {
  content: string;
  children: ReactElement<Record<string, unknown>>;
  placement?: Placement;
  className?: string;
}

export function Tooltip({ content, children, placement = 'top', className }: TooltipProps) {
  const [open, setOpen] = useState(false);

  const { refs, floatingStyles, context } = useFloating({
    open,
    onOpenChange: setOpen,
    placement,
    whileElementsMounted: autoUpdate,
    middleware: [offset(6), flip(), shift({ padding: 8 })],
  });

  const hover = useHover(context, { move: false, delay: { open: 180, close: 60 } });
  const focus = useFocus(context);
  const dismiss = useDismiss(context);
  const role = useRole(context, { role: 'tooltip' });

  const { getReferenceProps, getFloatingProps } = useInteractions([hover, focus, dismiss, role]);

  return (
    <>
      {cloneElement(children, {
        ref: refs.setReference,
        ...getReferenceProps(children.props),
      })}
      {open && content ? (
        <FloatingPortal>
          <div
            ref={refs.setFloating}
            style={floatingStyles}
            {...getFloatingProps()}
            className={cn(
              'z-50 max-w-xs rounded-md bg-slate-900 px-2.5 py-1.5 text-[11.5px] leading-snug text-white shadow-lg pointer-events-none',
              className
            )}
          >
            {content}
          </div>
        </FloatingPortal>
      ) : null}
    </>
  );
}
