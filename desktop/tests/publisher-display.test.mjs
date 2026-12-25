import assert from 'node:assert/strict';
import test from 'node:test';
import {
  publisherDisplayReply,
  publisherMessage,
} from '../apps/web/src/domain/publisher-display.ts';

test('historical application feedback uses neutral publishing language', () => {
  assert.equal(publisherMessage('等待 YouTube 处理'), '等待发布平台处理');
  assert.equal(publisherMessage('YouTube 已确认 3 MiB'), '发布平台已确认 3 MiB');
  assert.deepEqual(
    publisherDisplayReply({
      jobs: [{ message: '等待 YouTube 处理', history: [{ message: 'YouTube 已确认' }] }],
      checks: [{ name: 'YouTube 频道', ok: false, message: '请连接 YouTube 频道' }],
    }),
    {
      jobs: [{ message: '等待发布平台处理', history: [{ message: '发布平台已确认' }] }],
      checks: [{ name: '发布平台频道', ok: false, message: '请连接发布平台频道' }],
    },
  );
});

test('display formatting preserves original content and technical values', () => {
  const original = {
    title: 'YouTube 原标题',
    description: '保留 YouTube 用户简介',
    name: 'YouTube 用户频道',
    url: 'https://www.youtube.com/watch?v=ABCDEFGHIJK',
    youtube_id: 'ABCDEFGHIJK',
    scope: 'https://www.googleapis.com/auth/youtube.force-ssl',
    message: '链接 https://youtube.com/watch?v=ABCDEFGHIJK',
    other: [null, true, 7],
  };
  assert.deepEqual(publisherDisplayReply(original), original);
  assert.equal(original.name, 'YouTube 用户频道');
});

test('gateway busy feedback explains stored task errors without rewriting user content', () => {
  const expected = 'AI 服务当前繁忙，已保留原请求编号，请稍后核对原请求并重试。';
  assert.equal(publisherMessage('旧版通用积分错误', 'AI_GATEWAY_BUSY'), expected);
  const reply = {
    jobs: [
      {
        error_code: 'AI_GATEWAY_BUSY',
        message: '发布积分操作未完成，请保留原编号并核对平台记录。',
        title: '用户原标题',
        description: '保留用户正文',
      },
    ],
  };
  assert.deepEqual(publisherDisplayReply(reply), {
    jobs: [{ ...reply.jobs[0], message: expected }],
  });
  assert.equal(reply.jobs[0].message, '发布积分操作未完成，请保留原编号并核对平台记录。');
});

test('legacy unconfirmed billing prompts translate into clear failure causes', () => {
  assert.equal(
    publisherMessage('上次生成结果未确认，请先核对结算流水和请求编号。', 'ai_result_unknown'),
    'AI 素材生成结果未确认，请先核对原请求。重新生成可能再次计费。',
  );
  assert.equal(
    publisherMessage(
      '上次生成结果未确认，请先核对结算流水。AI返回的内容格式不正确，请重新生成或手动填写。',
    ),
    'AI返回的内容格式不正确，请重新生成或手动填写。',
  );
});
