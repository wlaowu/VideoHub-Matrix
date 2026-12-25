import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ConfirmationDialog, DateField, TextArea } from '../../apps/web/src/components/ui';
import { useTheme } from '../../apps/web/src/hooks/useTheme';
import '../../apps/web/src/styles.css';

function DialogFocusFixture() {
  useTheme('system');
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState('2026-11-07');
  const [note, setNote] = useState('');
  return (
    <main>
      <button onClick={() => setOpen(true)}>打开日期表单</button>
      {open && (
        <ConfirmationDialog
          title="日期表单"
          initialFocus="input"
          showClose={false}
          busy={false}
          cancel={() => setOpen(false)}
          cancelLabel="返回"
          extraActions={
            <span hidden>
              <button>隐藏的辅助操作</button>
            </span>
          }
        >
          <DateField label="审查日期" value={date} onValueChange={setDate} />
          <TextArea label="审查备注" value={note} onChange={(e) => setNote(e.target.value)} />
        </ConfirmationDialog>
      )}
    </main>
  );
}

const root = document.getElementById('root');
if (!root) throw Error('Dialog focus fixture root is absent');
createRoot(root).render(<DialogFocusFixture />);
