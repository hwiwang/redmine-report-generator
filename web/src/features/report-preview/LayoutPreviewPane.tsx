import { Button } from '@/components/ui';
import { DEFAULT_COVER_SIGNATURES, THREE_PARTY_COVER_SIGNATURES } from '@/lib/types';

export interface LayoutPreviewPaneProps {
  coverSignatures: [string, string, string];
  coverSignAutoFillFirst: boolean;
  html: string;
  loading: boolean;
  onChangeSignatures: (sigs: [string, string, string], autoFillFirst?: boolean) => void;
  onChangeAutoFillFirst: (checked: boolean) => void;
}

export function LayoutPreviewPane({
  coverSignatures,
  coverSignAutoFillFirst,
  html,
  loading,
  onChangeSignatures,
  onChangeAutoFillFirst,
}: LayoutPreviewPaneProps) {
  const updateSig = (idx: 0 | 1 | 2, val: string) => {
    const next: [string, string, string] = [...coverSignatures] as [string, string, string];
    next[idx] = val;
    onChangeSignatures(next);
  };

  return (
    <div className="space-y-2.5">
      <details className="rounded-lg border border-slate-200 bg-white px-3 py-2">
        <summary className="cursor-pointer select-none text-xs font-semibold text-slate-700">
          封面签字栏配置（仅 Word / PDF 封面生效）
        </summary>
        <div className="mt-2.5 space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="xs"
              onClick={() => onChangeSignatures([...DEFAULT_COVER_SIGNATURES], true)}
            >
              编制 / 审核 / 批准
            </Button>
            <Button
              variant="outline"
              size="xs"
              onClick={() => onChangeSignatures([...THREE_PARTY_COVER_SIGNATURES], false)}
            >
              施工 / 总包 / 业主
            </Button>
            <label className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={coverSignAutoFillFirst}
                onChange={(e) => onChangeAutoFillFirst(e.target.checked)}
              />
              <span>首栏自动填入编制人与日期</span>
            </label>
          </div>
          <div className="grid gap-2.5 sm:grid-cols-3">
            <div>
              <label htmlFor="coverSig1Input" className="eng-label">
                第 1 栏标题
              </label>
              <input
                id="coverSig1Input"
                type="text"
                className="eng-input"
                value={coverSignatures[0]}
                onChange={(e) => updateSig(0, e.target.value)}
              />
            </div>
            <div>
              <label htmlFor="coverSig2Input" className="eng-label">
                第 2 栏标题
              </label>
              <input
                id="coverSig2Input"
                type="text"
                className="eng-input"
                value={coverSignatures[1]}
                onChange={(e) => updateSig(1, e.target.value)}
              />
            </div>
            <div>
              <label htmlFor="coverSig3Input" className="eng-label">
                第 3 栏标题
              </label>
              <input
                id="coverSig3Input"
                type="text"
                className="eng-input"
                value={coverSignatures[2]}
                onChange={(e) => updateSig(2, e.target.value)}
              />
            </div>
          </div>
        </div>
      </details>

      <div className="relative rounded-xl border border-slate-200 bg-slate-100 overflow-hidden h-[680px]">
        {loading ? (
          <div className="absolute inset-0 z-10 flex items-center justify-center gap-2 bg-white/80 backdrop-blur-[1px] text-slate-700 font-medium">
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-brand-900 border-t-transparent" />
            <span>正在渲染报告排版预览...</span>
          </div>
        ) : null}
        <iframe
          title="报告排版预览"
          srcDoc={html}
          className="h-full w-full border-0 bg-white"
        />
      </div>
    </div>
  );
}
