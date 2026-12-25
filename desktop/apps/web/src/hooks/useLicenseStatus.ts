import { useEffect, useState } from 'react';
import { publisherApi, publisherError } from '../api/publisher';
import type { AccountStatus } from '../../../../contracts/publisher';
import type { LicenseStatus } from '../../../../contracts/license-recovery';

export function useLicenseStatus(account: AccountStatus, busy: boolean) {
  const [value, setValue] = useState<{ scope: string; data: LicenseStatus } | null>(null);
  const [error, setError] = useState('');
  const scope = account.session_scope;
  useEffect(() => {
    if (!scope || !account.online || busy) return;
    let current = true;
    setError('');
    void publisherApi.licenseStatus().then(
      (data) => {
        if (current) setValue({ scope, data });
      },
      (cause) => {
        if (current) {
          setValue(null);
          setError(publisherError(cause));
        }
      },
    );
    return () => {
      current = false;
    };
  }, [scope, account.online, account.access?.canStart, account.access?.expiresAt, busy]);
  return { data: account.online && value && value.scope === scope ? value.data : null, error };
}
