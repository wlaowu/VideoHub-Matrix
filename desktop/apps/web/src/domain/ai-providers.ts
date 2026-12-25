import type { AiChannel, AiPreset } from '../../../../contracts/ai-channels';

export const aiProviderNames: Record<AiPreset, string> = {
  platform: '平台内置 AI',
  aliyun_bailian: '阿里云百炼',
  volcengine_ark: '火山方舟',
  deepseek: 'DeepSeek',
  siliconflow: '硅基流动',
  openai_compatible: 'OpenAI 兼容',
};

export const customAiPresets = Object.keys(aiProviderNames).filter(
  (preset): preset is Exclude<AiPreset, 'platform'> => preset !== 'platform',
);

export const aiProviderDefaults = {
  aliyun_bailian: {
    base: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    text: ['qwen-plus', 'qwen-vl-max'],
    image: ['qwen-image-3.0', 'qwen-image-3.0-pro', 'qwen-image-2.1-pro', 'qwen-image-2.1-turbo'],
  },
  volcengine_ark: {
    base: 'https://ark.cn-beijing.volces.com/api/v3',
    text: ['doubao-seed-2-1-pro-260915'],
    image: ['doubao-seedream-4-0-250828'],
  },
  deepseek: {
    base: 'https://api.deepseek.com/v1',
    text: ['deepseek-flash', 'deepseek-v4-pro'],
    image: [],
  },
  siliconflow: {
    base: 'https://api.siliconflow.cn/v1',
    text: ['deepseek-ai/DeepSeek-V3.2', 'Qwen/Qwen3-VL-32B-Instruct'],
    image: ['Kwai-Kolors/Kolors', 'Qwen/Qwen-Image-Edit-2509'],
  },
  openai_compatible: { base: '', text: [], image: [] },
};

export function compatibleImageReference(channel: AiChannel): boolean {
  if (channel.preset !== 'siliconflow') return true;
  return [
    'qwen/qwen-image-edit',
    'qwen/qwen-image-edit-2509',
    'black-forest-labs/flux.1-kontext-dev',
  ].includes(channel.model?.trim().toLowerCase() ?? '');
}
