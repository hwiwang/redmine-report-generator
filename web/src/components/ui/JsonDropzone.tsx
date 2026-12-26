import { useCallback } from 'react';
import { useDropzone, type FileRejection } from 'react-dropzone';
import { Upload } from 'lucide-react';
import { cn } from '@/lib/cn';

export interface JsonDropzoneProps {
  onJsonFile: (file: File) => void | Promise<void>;
  onError?: (message: string) => void;
  label?: string;
  hint?: string;
  compact?: boolean;
  className?: string;
}

export function JsonDropzone({
  onJsonFile,
  onError,
  label = '点击或拖拽 JSON 文件到此处导入',
  hint = '仅支持 .json 格式文件（最大 2MB）',
  compact = false,
  className,
}: JsonDropzoneProps) {
  const handleDrop = useCallback(
    (acceptedFiles: File[], rejections: FileRejection[]) => {
      if (rejections.length > 0) {
        const firstErr = rejections[0]?.errors[0]?.message || '文件格式不支持，请选择 .json 文件';
        onError?.(firstErr);
        return;
      }
      const file = acceptedFiles[0];
      if (file) {
        void onJsonFile(file);
      }
    },
    [onJsonFile, onError]
  );

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop: handleDrop,
    accept: { 'application/json': ['.json'] },
    multiple: false,
    maxFiles: 1,
    maxSize: 2 * 1024 * 1024,
  });

  return (
    <div
      {...getRootProps()}
      className={cn(
        'flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed text-center transition-colors focus-visible:outline-2 focus-visible:outline-brand-700',
        compact ? 'gap-1 px-3 py-2.5' : 'gap-1.5 px-4 py-5',
        isDragActive
          ? 'border-brand-700 bg-brand-50 text-brand-900'
          : 'border-slate-300 bg-slate-50/70 text-slate-600 hover:border-brand-700/60 hover:bg-brand-50/40',
        className
      )}
    >
      <input {...getInputProps()} />
      <Upload className={cn('text-brand-900', compact ? 'h-4 w-4' : 'h-5 w-5')} aria-hidden="true" />
      <div className="text-xs font-semibold text-slate-700">
        {isDragActive ? '松开鼠标立即导入 JSON' : label}
      </div>
      {!compact ? <div className="text-[11px] text-slate-500">{hint}</div> : null}
    </div>
  );
}
