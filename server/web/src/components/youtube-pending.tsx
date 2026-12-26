import { t } from '../i18n.ts';
import { useEffect, useState } from 'react';
import { Settings } from 'lucide-react';

export function useYouTubePending() {
  const [count, setCount] = useState(0);
  useEffect(() => {
    let generation = 0;
    async function update() {
      if (document.hidden) return;
      const request = ++generation;
      try {
        const response = await fetch('/api/youtube-sources/pending', {
          cache: 'no-store',
          signal: AbortSignal.timeout(10000),
        });
        if (!response.ok) return;
        const value = await response.json();
        if (request === generation && Number.isSafeInteger(value.count)) setCount(value.count);
      } catch {
        /* Keep the last successful count until the next poll. */
      }
    }
    void update();
    const timer = setInterval(update, 30000);
    document.addEventListener('visibilitychange', update);
    window.addEventListener('youtube-sources-changed', update);
    return () => {
      generation++;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
      window.removeEventListener('youtube-sources-changed', update);
    };
  }, []);
  return count;
}

export function SettingsIcon({ count }: { count: number }) {
  return (
    <span className="relative inline-flex size-[18px] shrink-0">
      <Settings className="size-[18px]" />
      {count > 0 && (
        <span
          aria-label={`${count} ${t('个频道待分类')}`}
          className="absolute bottom-[10px] left-[13px] grid h-[17px] min-w-[17px] place-items-center whitespace-nowrap rounded-full bg-[#ed3548] px-1 text-[11px] font-bold leading-none text-white ring-2 ring-card"
        >
          {count > 99 ? '99+' : count}
        </span>
      )}
    </span>
  );
}
