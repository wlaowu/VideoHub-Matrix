export class AdminError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

export const isUnknownAdminResult = (error: unknown) =>
  error instanceof AdminError && (error.status === 0 || error.status >= 500);

// Revision checks must round-trip PostgreSQL bigint values exactly.
export function parseJsonWithIntegers(text: string) {
  return JSON.parse(text, (_key, value, context?: { source?: string }) => {
    if (typeof value !== 'number' || !Number.isInteger(value) || Number.isSafeInteger(value))
      return value;
    if (!context?.source || !/^-?\d+$/.test(context.source)) throw new Error('Invalid integer');
    return BigInt(context.source);
  });
}

let csrf = '';
const messages: Record<string, string> = {
  LOGIN_REJECTED: '密码不正确。',
  LOGIN_LIMIT: '登录尝试过多，请稍后重试。',
  SESSION_EXPIRED: '管理会话已失效，请重新登录。',
  CSRF_REJECTED: '管理会话已变化，请刷新页面后重试。',
};

export async function adminRequest(
  path: string,
  body?: unknown,
  signal?: AbortSignal,
  observeHeaders?: (headers: Headers) => void,
) {
  return sendAdminRequest(path, { body, signal, observeHeaders });
}

async function sendAdminRequest(
  path: string,
  {
    body,
    signal,
    observeHeaders,
    upload,
  }: {
    body?: unknown;
    signal?: AbortSignal;
    observeHeaders?: (headers: Headers) => void;
    upload?: { file: File; metadata: string };
  },
) {
  const write = !!upload || body !== undefined;
  // Allow the server's 15-minute upload window plus time for the receipt.
  const deadline = AbortSignal.timeout(upload ? 16 * 60_000 : 16000);
  let response: Response;
  try {
    response = await fetch('/admin-api' + path, {
      method: write ? 'POST' : 'GET',
      credentials: 'same-origin',
      redirect: 'error',
      cache: 'no-store',
      signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
      ...(write && {
        headers: {
          'Content-Type': upload ? 'application/octet-stream' : 'application/json',
          ...(upload && { 'X-Release-Metadata': upload.metadata }),
          ...(path !== '/auth/login' && { 'X-CSRF-Token': csrf }),
        },
        body:
          upload?.file ??
          JSON.stringify(body, (_key, value) =>
            typeof value === 'bigint'
              ? (JSON as JSON & { rawJSON(source: string): unknown }).rawJSON(value.toString())
              : value,
          ),
      }),
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new AdminError(
      write ? 'NETWORK_UNKNOWN' : 'READ_NETWORK',
      write ? '操作结果未确认，请核对原记录后重试。' : '读取失败，请重试。',
      0,
    );
  }
  const value = await response
    .text()
    .then(parseJsonWithIntegers)
    .catch(() => null);
  if (!response.ok) {
    const code = value?.code ?? 'REQUEST_FAILED';
    if (
      response.status === 401 &&
      code !== 'LOGIN_REJECTED' &&
      !['/auth/login', '/auth/session'].includes(path)
    ) {
      csrf = '';
      window.dispatchEvent(new Event('admin-expired'));
    }
    const message =
      code === 'LOGIN_REJECTED' ? messages[code] : value?.error || messages[code] || code;
    throw new AdminError(code, message, response.status);
  }
  if (!value || typeof value !== 'object')
    throw new AdminError('ADMIN_PROTOCOL', '服务响应不兼容。', 502);
  if (path === '/auth/login' || path === '/auth/session') {
    if (!/^[a-f0-9]{64}$/.test(value.csrf))
      throw new AdminError('ADMIN_PROTOCOL', '会话响应无效。', 502);
    csrf = value.csrf;
  }
  if (path === '/auth/logout' || path === '/auth/password') csrf = '';
  observeHeaders?.(response.headers);
  return value;
}

export async function call<T>(
  path: string,
  schema: {
    safeParse: (value: unknown) => { success: true; data: T } | { success: false };
  },
  body?: unknown,
  signal?: AbortSignal,
  observeHeaders?: (headers: Headers) => void,
): Promise<T> {
  const result = schema.safeParse(await adminRequest('/' + path, body, signal, observeHeaders));
  if (!result.success) throw new AdminError('ADMIN_PROTOCOL', '服务响应不兼容，请检查版本。', 502);
  return result.data;
}

export async function uploadDesktopRelease(file: File, metadata: object) {
  if (!file.size || file.size > 768 * 1024 * 1024)
    throw new Error('请选择非空且不超过 768 MiB 的安装包。');
  return sendAdminRequest('/desktop-releases/upload', {
    upload: { file, metadata: btoa(JSON.stringify(metadata)) },
  });
}
