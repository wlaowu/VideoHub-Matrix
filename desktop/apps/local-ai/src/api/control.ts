import { z } from 'zod';
import { generatedText, localModels, localStatus } from '../../../../contracts/local-ai';

async function request<T>(
  path: string,
  schema: z.ZodType<T>,
  csrf: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    credentials: 'same-origin',
    signal,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json', 'X-Local-CSRF': csrf },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data: unknown = await response.json();
  if (!response.ok) {
    const error = z
      .object({ error: z.object({ code: z.string(), message: z.string().min(1).max(500) }) })
      .safeParse(data);
    throw new Error(error.success ? error.data.error.message : '本机请求未完成，请重试。');
  }
  const parsed = schema.safeParse(data);
  if (!parsed.success) throw new Error('本机响应格式不匹配，当前结果未确认。');
  return parsed.data;
}
export const control = {
  bootstrap: (ticket: string, signal: AbortSignal) =>
    request('/local/bootstrap', z.object({ csrf: z.string() }), '', { ticket }, signal),
  status: (signal: AbortSignal) => request('/local/status', localStatus, '', undefined, signal),
  models: (signal: AbortSignal) => request('/local/models', localModels, '', undefined, signal),
  authorize: (csrf: string, signal: AbortSignal) =>
    request(
      '/local/authorize',
      z.object({
        authorization_url: z
          .string()
          .url()
          .refine((value) => {
            const url = new URL(value);
            return (
              url.origin === 'https://auth.openai.com' && url.pathname === '/api/accounts/authorize'
            );
          }),
      }),
      csrf,
      {},
      signal,
    ),
  disconnect: (csrf: string, signal: AbortSignal) =>
    request(
      '/local/disconnect',
      z.object({ remote_revocation_confirmed: z.boolean() }),
      csrf,
      {},
      signal,
    ),
  key: (csrf: string, signal: AbortSignal) =>
    request('/local/key', z.object({ key: z.string().min(1) }), csrf, {}, signal),
  rotate: (csrf: string, signal: AbortSignal) =>
    request('/local/rotate-key', z.object({ rotated: z.literal(true) }), csrf, {}, signal),
  generate: (csrf: string, model: string, input: string, signal: AbortSignal) =>
    request('/local/generate', generatedText, csrf, { model, input }, signal),
};
