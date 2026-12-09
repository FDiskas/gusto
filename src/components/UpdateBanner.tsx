import { RefreshCw } from 'lucide-react';
import { useTranslate } from '@/i18n';

/** Shown after a deploy: the new version is downloaded and waits for the user's tap */
export function UpdateBanner({ onUpdate }: { onUpdate: () => void }) {
  const { t } = useTranslate();

  return (
    <div
      role="status"
      className="fixed bottom-24 left-1/2 -translate-x-1/2 z-50 w-[calc(100%-2rem)] max-w-sm pl-4 pr-2 py-2 rounded-full bg-ink text-white text-xs font-semibold shadow-lg flex items-center justify-between gap-3"
    >
      <span>{t('update.available')}</span>
      <button
        type="button"
        onClick={onUpdate}
        className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-brand hover:bg-brand-hover text-white cursor-pointer"
      >
        <RefreshCw className="w-3 h-3" />
        <span>{t('update.action')}</span>
      </button>
    </div>
  );
}
