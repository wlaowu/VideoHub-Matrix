const legacyUnconfirmedPrefixes = [
  '已进入 AI 请求发送流程，结果未确认。请按原请求编号核对后继续。',
  '上次生成结果未确认，请先核对结算流水和请求编号。',
  '上次生成结果未确认，请先在「账号与授权 → 结算流水」核对请求编号。',
  '上次生成结果未确认，请按请求编号向该服务商核对。',
  '上次生成结果未确认，请先核对结算流水与原请求号。',
  '上次生成结果未确认，请先核对结算流水。',
  '生成结果未确认，请按请求编号向该服务商核对。',
];

function clarifyLegacyAiError(message: string): string {
  const trimmed = message.trim();
  if (trimmed.includes('AI 生成等待超时') && trimmed.includes('核对结算流水')) {
    return 'AI 服务响应超时，生成结果未确认。请先核对原请求，系统不会自动重发。';
  }
  for (const prefix of legacyUnconfirmedPrefixes) {
    if (trimmed === prefix) {
      return 'AI 素材生成结果未确认，请先核对原请求。重新生成可能再次计费。';
    }
    if (trimmed.startsWith(prefix)) {
      const rest = trimmed.slice(prefix.length).trim();
      if (rest) return rest;
    }
  }
  return message;
}

export function publisherMessage(message: string, code?: string): string {
  if (code === 'AI_GATEWAY_BUSY')
    return 'AI 服务当前繁忙，已保留原请求编号，请稍后核对原请求并重试。';
  return clarifyLegacyAiError(message).replace(/\s*\bYouTube\b(?![./])\s*/gi, '发布平台');
}

// Translate application feedback while preserving user content and protocol values.
export function publisherDisplayReply(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(publisherDisplayReply);
  if (!value || typeof value !== 'object') return value;
  const code = 'error_code' in value ? value.error_code : 'code' in value ? value.code : undefined;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]: [string, unknown]) => [
      key,
      typeof item === 'string' && (key === 'message' || (key === 'name' && 'ok' in value))
        ? publisherMessage(item, typeof code === 'string' ? code : undefined)
        : publisherDisplayReply(item),
    ]),
  );
}
