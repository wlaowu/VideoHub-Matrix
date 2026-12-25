import test from 'node:test';
import assert from 'node:assert/strict';
import { aiChannelKeysSchema, aiChannelsStatusSchema } from '../contracts/ai-channels.ts';
import { serviceEditSchema } from '../contracts/publisher.ts';
import { paidRequestSchema } from '../contracts/publication-copy.ts';

test('dual-channel edits and key commands accept only documented fields', () => {
  const text = {
    preset: 'aliyun_bailian',
    model: 'qwen-plus',
    base_url: 'https://bailian.example.test/compatible-mode/v1',
  };
  const image = {
    preset: 'aliyun_bailian',
    model: 'qwen-image-3.0',
    share_text_key: true,
  };
  const settings = { ai_channels: { text, image } };
  assert.deepEqual(serviceEditSchema.parse(settings), settings);
  assert.deepEqual(serviceEditSchema.parse({}), {});
  assert.throws(() => serviceEditSchema.parse({ ...settings, unknown: true }));
  assert.throws(() =>
    serviceEditSchema.parse({ ai_channels: { text: { ...text, api_key: 'input-only' }, image } }),
  );
  assert.throws(() => serviceEditSchema.parse({ ai_channels: { text } }));
  assert.throws(() => aiChannelKeysSchema.parse({ text: 'input-only', platform: 'blocked' }));
});

test('status and paid request contracts carry capability and source without returning secrets', () => {
  const status = {
    text: {
      preset: 'deepseek',
      has_key: true,
      vision: true,
      structured_output: 'json_object',
    },
    image: { preset: 'platform', has_key: false, vision: false, structured_output: null },
  };
  assert.deepEqual(aiChannelsStatusSchema.parse(status), status);
  assert.throws(() =>
    aiChannelsStatusSchema.parse({ ...status, text: { ...status.text, api_key: 'input-only' } }),
  );
  const receipt = { target: 'draft_text', key: 'local-id', upstream_request_id: 'provider-id' };
  assert.deepEqual(paidRequestSchema.parse(receipt), receipt);
  assert.equal(
    paidRequestSchema.parse({ ...receipt, ai_preset: 'deepseek' }).ai_preset,
    'deepseek',
  );
});

test('image protocol and resumable receipts allow only typed metadata', () => {
  const image = {
    preset: 'openai_compatible',
    model: 'image-edit',
    base_url: 'https://images.example.test/v1',
    image_protocol: 'edits',
    image_reference: true,
    image_download_host: 'cdn.example.test',
  };
  const settings = { ai_channels: { text: { preset: 'platform' }, image } };
  assert.deepEqual(serviceEditSchema.parse(settings), settings);
  assert.throws(() =>
    serviceEditSchema.parse({
      ai_channels: { ...settings.ai_channels, image: { ...image, image_protocol: 'polling' } },
    }),
  );
  const receipt = {
    target: 'draft_cover',
    key: 'local-cover',
    upstream_request_id: 'vendor-cover',
    ai_preset: 'openai_compatible',
    image_fetch_state: 'available',
  };
  assert.deepEqual(paidRequestSchema.parse(receipt), receipt);
  assert.throws(() =>
    paidRequestSchema.parse({
      ...receipt,
      image_url: 'https://cdn.example.test/file?sig=redacted',
    }),
  );
});
