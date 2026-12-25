import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import {
  certificateStatus,
  type CertificateStatus,
} from '../../../packages/business-contracts/src/admin-certificates';
import { adminRequest } from './api';
import { Link, Notice } from './shared';
import type { NavigateFn } from './member-api';

type Reading = { data?: CertificateStatus; loading: boolean; error?: string };
const Monitor = createContext<(Reading & { refresh(): void }) | null>(null);

export function CertificateProvider({ children }: { children: ReactNode }) {
  const [reading, setReading] = useState<Reading>({ loading: true });
  const [revision, setRevision] = useState(0);
  const refresh = () => setRevision((value) => value + 1);
  useEffect(() => {
    const controller = new AbortController();
    setReading((previous) => ({ ...previous, loading: true }));
    adminRequest('/certificates/status', undefined, controller.signal)
      .then((value) => certificateStatus.parse(value))
      .then(
        (data) => {
          if (!controller.signal.aborted) setReading({ data, loading: false });
        },
        () => {
          if (!controller.signal.aborted)
            setReading((previous) => ({
              ...previous,
              loading: false,
              error: '暂时无法读取证书状态。',
            }));
        },
      );
    return () => controller.abort();
  }, [revision]);
  useEffect(() => {
    const update = () => {
      if (document.visibilityState === 'visible') setRevision((value) => value + 1);
    };
    const timer = window.setInterval(update, 30_000);
    document.addEventListener('visibilitychange', update);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, []);
  return <Monitor.Provider value={{ ...reading, refresh }}>{children}</Monitor.Provider>;
}

export function useCertificateMonitor() {
  const value = useContext(Monitor);
  if (!value) throw new Error('CertificateProvider required');
  return value;
}

const notices: Partial<Record<CertificateStatus['severity'], string>> = {
  expired: '站点证书已到期。',
  critical: '站点证书即将到期。',
  warning: '站点证书已进入到期提醒范围。',
  attention: '证书续期或部署需要检查。',
};
export function CertificateReminder({
  pathname,
  navigate,
}: {
  pathname: string;
  navigate: NavigateFn;
}) {
  const { data, error } = useCertificateMonitor();
  if (!data || data.state === 'not_configured' || pathname.startsWith('/admin/certificates'))
    return null;
  const text =
    error ||
    (data.state !== 'ready'
      ? '证书巡检状态暂不可用。'
      : notices[data.severity] ||
        (data.worker?.error ? '证书续期或部署需要检查。' : '') ||
        (data.canManage && !data.worker?.autoRenewEnabled ? '本站自动续期未启用。' : ''));
  if (!text) return null;
  return (
    <Notice
      tone={data.severity === 'expired' || data.severity === 'critical' ? 'error' : 'warning'}
    >
      {text}{' '}
      <Link href="/admin/certificates" navigate={navigate}>
        查看证书
      </Link>
    </Notice>
  );
}
