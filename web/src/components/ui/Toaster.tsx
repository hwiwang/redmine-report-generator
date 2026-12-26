import { Toaster as SonnerToaster, toast } from 'sonner';

export function AppToaster() {
  return (
    <SonnerToaster
      position="top-right"
      richColors
      closeButton
      duration={3800}
      toastOptions={{
        classNames: {
          toast: 'text-[12.5px] font-sans shadow-lg border border-slate-200',
          title: 'font-semibold',
        },
      }}
    />
  );
}

export const notify = {
  success: (message: string, description?: string) =>
    toast.success(message, description ? { description } : undefined),
  error: (message: string, description?: string) =>
    toast.error(message, description ? { description, duration: 5500 } : { duration: 5500 }),
  info: (message: string, description?: string) =>
    toast.info(message, description ? { description } : undefined),
  warning: (message: string, description?: string) =>
    toast.warning(message, description ? { description } : undefined),
  action: (message: string, actionLabel: string, onClick: () => void, description?: string) =>
    toast.success(message, {
      description,
      duration: 7000,
      action: { label: actionLabel, onClick },
    }),
};
