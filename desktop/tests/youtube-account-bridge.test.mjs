import test from 'node:test';
import assert from 'node:assert/strict';
import { youtubeAccess, youtubeAccountError } from '../apps/web/src/api/youtubeAccess.ts';

test('account IPC uses the light status view and never needs a session token in JavaScript', async () => {
  const commands = [];
  globalThis.window = {
    __TAURI_INTERNALS__: {
      invoke: async (ipc, { command }) => {
        assert.equal(ipc, 'youtube_access');
        commands.push(command);
        if (command.action === 'status')
          return { access: 'pending', email: 'member@example.test', review_contacts_revision: 7 };
        return { ok: true, session: 'must-not-reach-the-caller' };
      },
    },
  };
  try {
    await youtubeAccess.register('member@example.test', 'new-password', '123456');
    const status = await youtubeAccess.status(true);
    assert.equal(status.access, 'pending');
    assert.equal(status.review_contacts_revision, '7');
    assert.deepEqual(commands, [
      {
        action: 'register',
        email: 'member@example.test',
        password: 'new-password',
        code: '123456',
      },
      { action: 'status', access_only: true },
    ]);
  } finally {
    delete globalThis.window;
  }
});

test('account IPC preserves Chinese retry hints and masks technical errors', async () => {
  globalThis.window = {
    __TAURI_INTERNALS__: {
      invoke: async () => {
        throw { error: '验证码发送过于频繁，请稍后再试。', retry_after_seconds: 29 };
      },
    },
  };
  try {
    assert.deepEqual(await youtubeAccess.sendCode('member@example.test', 'reset'), {
      sent: false,
      error: '验证码发送过于频繁，请稍后再试。',
      retry_after_seconds: 29,
    });
    assert.equal(
      youtubeAccountError('POST http://127.0.0.1:8230/ token=secret', '账号服务暂不可用。'),
      '账号服务暂不可用。',
    );
  } finally {
    delete globalThis.window;
  }
});

test('review revisions and PowerTokens decimal values retain their precision', async () => {
  const large = '9007199254740993';
  const timestamp = '2026-12-11T00:00:00Z';
  const active = {
    access: 'active',
    email: 'member@example.test',
    member_id: 'member',
    registered: true,
    card_id: 'card',
    card_state: 'active',
    activated_at: timestamp,
    expires_at: timestamp,
    created_at: timestamp,
    sessions: [],
  };
  let fullStatus = {
    ...active,
    points: '9007199254740993.00001',
    available_cny: '900719925474099.300001',
    rate: '10',
    key_active: true,
    provisioned: true,
    sync_pending: false,
  };
  globalThis.window = {
    __TAURI_INTERNALS__: {
      invoke: async (_ipc, { command }) => {
        if (command.action === 'status') {
          return command.access_only
            ? {
                access: 'pending',
                email: 'member@example.test',
                review_contacts_revision: large,
              }
            : fullStatus;
        }
        assert.deepEqual(command, { action: 'entries', before: 'after/2' });
        return {
          currency: 'CNY',
          next_cursor: '',
          entries: [
            {
              id: 'fixture',
              kind: 'consumption',
              created_at: timestamp,
              amount_cny: '-9007199254.740993',
              rate: '10',
              points: '-90071992547.40993',
            },
          ],
        };
      },
    },
  };
  try {
    assert.equal((await youtubeAccess.status(true)).review_contacts_revision, large);
    assert.deepEqual(await youtubeAccess.status(), fullStatus);
    fullStatus = { ...active, balance_error: '积分查询暂不可用，请稍后重试。' };
    assert.deepEqual(await youtubeAccess.status(), fullStatus);
    const page = await youtubeAccess.entries('after/2');
    assert.equal(page.entries[0].points, '-90071992547.40993');
    assert.equal(page.next_cursor, '');
  } finally {
    delete globalThis.window;
  }
});
