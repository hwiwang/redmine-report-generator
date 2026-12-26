import { AnimatedNumber } from '@/components/ui';

export interface KpiStripProps {
  totalMatched: number | null;
  previewCount: number | null;
  withPhotosCount: number | null;
  totalPhotosCount: number | null;
}

export function KpiStrip({
  totalMatched,
  previewCount,
  withPhotosCount,
  totalPhotosCount,
}: KpiStripProps) {
  const items = [
    { label: '匹配总数', value: totalMatched },
    { label: '当前页条数', value: previewCount },
    { label: '含图片记录', value: withPhotosCount },
    { label: '累计图片数', value: totalPhotosCount },
  ];

  return (
    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
      {items.map((item) => (
        <div
          key={item.label}
          className="rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 shadow-2xs"
        >
          <div className="text-[11.5px] font-medium text-slate-500">{item.label}</div>
          <div className="mt-0.5 text-xl font-bold text-brand-900">
            <AnimatedNumber value={item.value} />
          </div>
        </div>
      ))}
    </div>
  );
}
