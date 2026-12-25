import { invoke } from '@tauri-apps/api/core';
import {
  channelProfileCommandSchema,
  channelProfileDraftSchema,
  type ChannelProfileCommand,
} from '../../../../contracts/channel-profile';

export async function channelProfile(command: ChannelProfileCommand) {
  const input = channelProfileCommandSchema.safeParse(command);
  if (!input.success)
    throw { code: 'channel_profile_invalid', message: '请核对频道定位和名称、介绍的长度。' };
  const reply = channelProfileDraftSchema
    .nullable()
    .parse(await invoke<unknown>('publisher_channel_profile', { command: input.data }));
  if (command.kind !== 'cancel' && (!reply || reply.scope !== command.scope))
    throw {
      code: 'channel_profile_invalid',
      message: '频道草稿响应与当前选择不一致，请重新读取。',
    };
  return reply;
}
