import React from 'react';
import { createRoot } from 'react-dom/client';
import { LegacyAccountRecords } from '../../apps/web/src/components/AccountRecords';
import { usePublisher } from '../../apps/web/src/hooks/usePublisher';
import { useTheme } from '../../apps/web/src/hooks/useTheme';
import '../../apps/web/src/styles.css';
import '../../apps/web/src/styles/account.css';

// The compatibility view is no longer mounted by the product. Exercise its retained
// identity, cursor and refund contracts here without adding a production entry point.
function CompatibilityFixture() {
  useTheme('system');
  const { snapshot } = usePublisher();
  return (
    <main className="main-content">
      <div className="legacy-records-fixture">
        <p aria-label="当前测试账号">{snapshot?.account.account?.email}</p>
        {snapshot && (
          <LegacyAccountRecords
            key={JSON.stringify([snapshot.account.profile_key, snapshot.account.session_scope])}
            account={snapshot.account.account?.id ?? ''}
            profile={snapshot.account.profile_key ?? ''}
            ready={snapshot.account.logged_in}
          />
        )}
      </div>
    </main>
  );
}
const root = document.getElementById('root');
if (!root) throw new Error('Compatibility fixture root is absent');
createRoot(root).render(<CompatibilityFixture />);
