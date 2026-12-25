import { invoke } from '@tauri-apps/api/core';
import {
  automationCommandSchema,
  automationReplySchema,
  type AutomationCommand,
} from '../../../../contracts/resource-automation';

export async function resourceAutomation(command: AutomationCommand) {
  return automationReplySchema.parse(
    await invoke<unknown>('publisher_automation', {
      command: automationCommandSchema.parse(command),
    }),
  );
}
