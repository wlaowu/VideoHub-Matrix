'use client';

import { LogOut } from 'lucide-react';
import React, { FC, useCallback } from 'react';
import { deleteDialog } from '@gitroom/react/helpers/delete.dialog';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { Button } from '@gitroom/frontend/components/matrix/ui';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
export const LogoutComponent: FC<{
  isShort?: boolean;
  workspace?: boolean;
}> = ({ isShort, workspace }) => {
  const fetch = useFetch();
  const toast = useToaster();
  const t = useT();

  const logout = useCallback(async () => {
    if (
      await (workspace
        ? deleteDialog(
            '退出后需要重新登录。',
            '确认退出',
            '退出登录',
            '取消',
            true
          )
        : deleteDialog(
            t(
              'are_you_sure_you_want_to_logout',
              'Are you sure you want to logout?'
            ),
            t('yes_logout', 'Yes logout')
          ))
    ) {
      try {
        const response = await fetch('/user/logout', {
          method: 'POST',
          body: '{}',
        });
        if (response.ok) return;
      } catch {
        // Stay on this page if the server did not confirm the logout.
      }
      toast.show(
        t('logout_failed', 'Unable to sign out. Please try again.'),
        'warning'
      );
    }
  }, [fetch, t, toast, workspace]);
  if (workspace)
    return (
      <Button
        variant="icon"
        aria-label="退出登录"
        title="退出登录"
        aria-haspopup="dialog"
        onClick={logout}
      >
        <LogOut size={16} aria-hidden />
        <span className="vh-exit-label">退出</span>
      </Button>
    );
  return (
    <Button secondary onClick={logout}>
      {isShort
        ? t('logout', '退出登录')
        : t('logout_from', 'Logout from') + ' Postiz'}
    </Button>
  );
};
