import { AlertTriangle, CheckCircle2, Download, Loader2, RefreshCw } from 'lucide-react';
import { AnimatedNumber, Button, ModalDialog } from '@/components/ui';
import { formatKb } from '@/lib/api';
import { cn } from '@/lib/cn';
import type { GeneratedFileEntry } from '@/lib/types';

export type ExportMode = 'idle' | 'running' | 'queued' | 'done' | 'busy' | 'error';

export interface ExportJobState {
  open: boolean;
  minimized: boolean;
  mode: ExportMode;
  percent: number;
  queuePosition?: number;
  message: string;
  elapsedSec: number;
  retryRemainingSec: number;
  files: GeneratedFileEntry[];
  zipFile?: GeneratedFileEntry;
  warnings: Array<{ format?: string; filename?: string; error?: string }>;
}

export interface ExportModalProps {
  job: ExportJobState;
  onClose: (force: boolean) => void;
  onRestore: () => void;
  onRetry: () => void;
}

const TITLES: Record<ExportMode, string> = {
  idle: '报告生成与导出',
  running: '正在生成报告...',
  queued: '排队等待生成...',
  done: '报告生成完成',
  busy: '导出服务繁忙',
  error: '报告生成失败',
};

const HINTS: Record<ExportMode, string> = {
  idle: '',
  running: '可点击「关闭」转入后台生成，右下角会保留实时进度胶囊',
  queued: '任务正在队列中等待，可点击「关闭」转入后台等待',
  done: '点击上方按钮即可下载文件；按 Esc 或点击遮罩可关闭窗口',
  busy: '等待冷却倒计时结束后可一键重新导出',
  error: '请检查筛选条件或稍后重试',
};

export function ExportModal({ job, onClose, onRestore, onRetry }: ExportModalProps) {
  const isBusy = job.mode === 'running' || job.mode === 'queued';

  const statusText =
    job.mode === 'running' || job.mode === 'queued'
      ? `${job.message}（已用时 ${job.elapsedSec}s）`
      : job.message;

  const badgeText =
    job.mode === 'queued'
      ? job.queuePosition && job.queuePosition > 0
        ? `排队第 ${job.queuePosition} 位`
        : '排队中'
      : job.mode === 'busy'
        ? '队列已满'
        : job.mode === 'error'
          ? '失败'
          : null;

  return (
    <>
      <ModalDialog
        open={job.open}
        onClose={() => onClose(true)}
        onDismissAttempt={() => onClose(false)}
        dismissible={!isBusy}
        title={TITLES[job.mode]}
        headerTone="navy"
        size="md"
        footer={
          <>
            <span className="text-[11.5px] text-slate-500">{HINTS[job.mode]}</span>
            <Button variant="outline" size="sm" onClick={() => onClose(true)}>
              {isBusy ? '转入后台' : '关闭'}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3 text-xs">
            <strong className="text-slate-800 leading-snug">{statusText}</strong>
            <span className="shrink-0 font-bold text-brand-900">
              {badgeText ? (
                badgeText
              ) : (
                <AnimatedNumber value={job.percent} suffix="%" />
              )}
            </span>
          </div>

          <div
            role="progressbar"
            aria-valuenow={job.percent}
            aria-valuemin={0}
            aria-valuemax={100}
            className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200"
          >
            <div
              className={cn(
                'h-full rounded-full transition-all duration-300',
                job.mode === 'done' && 'bg-emerald-600',
                job.mode === 'error' && 'bg-red-500',
                job.mode === 'busy' && 'bg-amber-500',
                job.mode === 'queued' && 'bg-amber-400 animate-pulse',
                (job.mode === 'running' || job.mode === 'idle') && 'bg-brand-700'
              )}
              style={{
                width: `${job.mode === 'queued' || job.mode === 'busy' ? 100 : job.percent}%`,
              }}
            />
          </div>

          {job.mode === 'busy' ? (
            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <Button
                variant="apply"
                size="sm"
                disabled={job.retryRemainingSec > 0}
                onClick={onRetry}
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                {job.retryRemainingSec > 0
                  ? `请稍候重试 (${job.retryRemainingSec}s)`
                  : '立即重新导出'}
              </Button>
              <span className="text-xs text-slate-500">
                {job.retryRemainingSec > 0
                  ? '倒计时结束后可重新提交导出请求'
                  : '服务已可重试，点击按钮重新发起导出'}
              </span>
            </div>
          ) : null}

          {job.zipFile || job.files.length > 0 ? (
            <div className="flex flex-wrap gap-2 pt-1">
              {job.zipFile ? (
                <a
                  href={job.zipFile.downloadUrl}
                  title={job.zipFile.filename}
                  className="inline-flex items-center gap-1.5 rounded-full bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 transition-colors"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  打包下载 ZIP · {formatKb(job.zipFile.sizeBytes)}
                </a>
              ) : null}
              {job.files.map((f) => {
                const isPrimary = !job.zipFile && job.files.length === 1;
                return (
                  <a
                    key={f.filename}
                    href={f.downloadUrl}
                    title={f.filename}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors',
                      isPrimary
                        ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                        : 'border border-brand-200 bg-brand-50 text-brand-900 hover:bg-brand-100'
                    )}
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    {f.format.toUpperCase()} · {formatKb(f.sizeBytes)}
                  </a>
                );
              })}
            </div>
          ) : null}

          {job.warnings.length > 0 ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 space-y-1">
              <div className="flex items-center gap-1.5 font-bold">
                <AlertTriangle className="h-4 w-4 text-amber-600" aria-hidden="true" />
                <span>部分格式渲染失败（已保留其余文件下载）：</span>
              </div>
              <ul className="m-0 pl-5 space-y-0.5 list-disc">
                {job.warnings.map((w, i) => (
                  <li key={i}>
                    <strong>{(w.format || '').toUpperCase()}</strong> ({w.filename || ''}):{' '}
                    {w.error || '未知错误'}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      </ModalDialog>

      {/* Background Restore Floating Pill */}
      {!job.open && job.minimized && job.mode !== 'idle' ? (
        <button
          type="button"
          onClick={onRestore}
          className={cn(
            'fixed bottom-5 right-5 z-40 inline-flex items-center gap-2 rounded-full px-4 py-2.5 text-xs font-semibold text-white shadow-xl cursor-pointer transition-transform hover:scale-[1.02]',
            job.mode === 'done' && 'bg-emerald-600',
            (job.mode === 'error' || job.mode === 'busy') && 'bg-red-600',
            job.mode === 'queued' && 'bg-amber-600',
            job.mode === 'running' && 'bg-brand-900'
          )}
        >
          {job.mode === 'done' ? (
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
          ) : job.mode === 'error' || job.mode === 'busy' ? (
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          )}
          <span>
            {job.mode === 'done'
              ? '报告已就绪 · 点击下载'
              : job.mode === 'busy'
                ? '导出队列已满 · 点击查看'
                : job.mode === 'error'
                  ? '导出失败 · 点击查看'
                  : job.mode === 'queued'
                    ? `导出排队中 (${job.queuePosition || '-'})`
                    : `正在生成报告 ${job.percent}%`}
          </span>
        </button>
      ) : null}
    </>
  );
}
