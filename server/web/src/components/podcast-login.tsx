import { t } from '../i18n.ts';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';

export function PodcastLogin({ onConnected, instanceId }: { onConnected: () => void; instanceId?: number }) {
  const scope=instanceId?'?collectorInstanceId='+instanceId:'';
  const [open, setOpen] = useState(false),
    [attempt, setAttempt] = useState(0),
    [image, setImage] = useState(''),
    [error, setError] = useState('');
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    setImage('');
    setError('');
    async function start() {
      try {
        const res = await fetch('/api/podcast-sources/login'+scope, { method: 'POST', signal: controller.signal });
        if (!res.ok) throw Error();
        const { id } = await res.json();
        const poll = async () => {
          try {
            const r = await fetch('/api/podcast-sources/login/' + encodeURIComponent(id)+scope, {
              cache: 'no-store',
              signal: controller.signal,
            });
            const data = await r.json();
            if (controller.signal.aborted) return;
            if (!r.ok || data.status === 'expired' || data.status === 'failed') {
              setImage('');
              setError(t('二维码未能使用，请重新获取'));
              return;
            }
            if (data.status === 'success') {
              setOpen(false);
              onConnected();
              return;
            }
            if (data.image) setImage(data.image);
            timer = setTimeout(() => void poll(), 1600);
          } catch {
            if (!controller.signal.aborted) setError(t('无法读取扫码状态'));
          }
        };
        await poll();
      } catch {
        if (!controller.signal.aborted) setError(t('暂时无法连接小宇宙采集端'));
      }
    }
    void start();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [open, attempt]);
  return (
    <>
      <button type="button" className="text-primary" onClick={() => setOpen(true)}>
        {t('扫码连接')}
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="settings-ui max-w-sm">
          <DialogHeader>
            <DialogTitle>{t('用小宇宙 App 扫码')}</DialogTitle>
          </DialogHeader>
          {error ? (
            <div role="alert">
              {error} <Button onClick={() => setAttempt((n) => n + 1)}>{t('重试')}</Button>
            </div>
          ) : image ? (
            <img className="mx-auto size-52 rounded-xl bg-white p-3" src={image} alt={t('小宇宙登录二维码')} />
          ) : (
            <p role="status">{t('正在获取二维码…')}</p>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
