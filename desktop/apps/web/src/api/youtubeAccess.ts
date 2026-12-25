import { invoke } from '@tauri-apps/api/core';
import { z } from 'zod';

const email = z.string();
const timestamp = z.iso.datetime({ offset: true });
const unsigned = z
  .union([z.string().regex(/^(?:0|[1-9]\d*)$/), z.int().nonnegative()])
  .transform(String);
const decimal = z.string().regex(/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/);
const revision = unsigned;
const contactImage = z
  .string()
  .max(350_000)
  .regex(/^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/);
const contacts = z.object({
  revision,
  message: z.string().max(300),
  items: z.array(z.object({ label: z.string(), image: contactImage })).max(8),
});
const pending = z.object({
  access: z.literal('pending'),
  email,
  review_contacts_revision: revision.optional(),
  review_contacts: contacts.optional(),
});
const blocked = z.object({
  access: z.enum(['rejected', 'activation', 'expired', 'disabled', 'other_device']),
  recovery_code: z
    .string()
    .regex(/^[0-9A-F]{12}$/)
    .optional(),
  email,
});
const active = z.object({
  access: z.literal('active'),
  email,
  member_id: z.string(),
  registered: z.literal(true),
  card_id: z.string(),
  card_state: z.literal('active'),
  activated_at: timestamp,
  expires_at: timestamp,
  points: decimal.optional(),
  available_cny: decimal.optional(),
  rate: decimal.optional(),
  key_active: z.boolean().optional(),
  provisioned: z.boolean().optional(),
  sync_pending: z.boolean().optional(),
  balance_error: z.string().optional(),
  sessions: z.array(z.object({ device: z.string(), expires: timestamp, current: z.boolean() })),
  created_at: timestamp,
});
const status = z.discriminatedUnion('access', [pending, blocked, active]);
const lightStatus = z.discriminatedUnion('access', [
  pending,
  blocked,
  active.pick({ access: true, email: true }),
]);

const entries = z.object({
  currency: z.literal('CNY'),
  next_cursor: z.string(),
  entries: z
    .array(
      z.object({
        id: z.string().min(1),
        kind: z.string().min(1),
        created_at: timestamp,
        amount_cny: decimal,
        rate: decimal,
        points: decimal,
      }),
    )
    .max(50),
});
const catalog = z.object({
  data: z.object({
    items: z.array(
      z.object({
        id: z.string(),
        title: z.string(),
        curatedTitle: z.string().nullable().optional(),
      }),
    ),
    page: z.number(),
    pageSize: z.number(),
    total: z.number(),
  }),
});
const channelReferenceGenre = z.enum(['live_action', 'ai_animation', 'animation']);
const channelReferenceQuery = z.strictObject({
  theater: z.enum(['zh', 'en']),
  genre: channelReferenceGenre.optional(),
  page: z.int().min(1).max(999_999).optional(),
});
const channelReferencesPage = z
  .strictObject({
    items: z.array(
      z.strictObject({
        channel_id: z.string().min(1),
        title: z.string().min(1),
        description: z.string().min(1),
        genre: channelReferenceGenre.nullable(),
        subscriber_count: z
          .string()
          .regex(/^\d{1,20}$/u)
          .nullable(),
      }),
    ),
    total: z.int().nonnegative(),
    page: channelReferenceQuery.shape.page.unwrap(),
    page_size: z.int().positive(),
  })
  .refine(({ items, page_size, total }) => items.length <= Math.min(page_size, total));

export type ChannelReferenceQuery = z.infer<typeof channelReferenceQuery>;
export type ChannelReferencesPage = z.infer<typeof channelReferencesPage>;

type Command =
  | { action: 'configured' | 'logout' | 'logout_others' }
  | { action: 'status'; access_only: boolean }
  | { action: 'activate_card'; code: string }
  | { action: 'send_code'; email: string; purpose: 'register' | 'reset' }
  | { action: 'register' | 'reset'; email: string; code: string; password: string }
  | { action: 'login' | 'recover_login'; email: string; password: string }
  | { action: 'change_password'; current: string; next: string }
  | { action: 'resources'; theater: 'zh' | 'en'; page: number; query: string }
  | { action: 'channel_references'; query: ChannelReferenceQuery }
  | { action: 'entries'; before?: string };

const call = (command: Command) => invoke<unknown>('youtube_access', { command });
const retrySeconds = z.number().int().nonnegative();
const sentCode = z.object({ sent: z.literal(true), retry_after_seconds: retrySeconds.default(60) });
const deferredCode = z.object({ error: z.string(), retry_after_seconds: retrySeconds });
const ok = z.object({ ok: z.literal(true) });

export function youtubeAccountError(error: unknown, fallback = '操作未完成，请重试。') {
  const raw =
    typeof error === 'object' && error !== null && 'error' in error
      ? error.error
      : error instanceof Error
        ? error.message
        : error;
  return typeof raw === 'string' && raw.length <= 240 && /^[\p{Script=Han}\p{P}\s\d]+$/u.test(raw)
    ? raw
    : fallback;
}

async function sendCode(email: string, purpose: 'register' | 'reset') {
  try {
    return sentCode.parse(await call({ action: 'send_code', email, purpose }));
  } catch (failure) {
    const deferred = deferredCode.safeParse(failure);
    if (!deferred.success) throw failure;
    return {
      sent: false as const,
      ...deferred.data,
      error: youtubeAccountError(deferred.data.error, '发送验证码过于频繁，请稍后再试。'),
    };
  }
}

export type AccessStatus = z.infer<typeof status>;
export type ActiveAccessStatus = z.infer<typeof active>;
export type AccessState = AccessStatus['access'];
export type AccessReviewContacts = z.infer<typeof contacts>;
export type AccessEntries = z.infer<typeof entries>;
export type AccessCatalog = z.infer<typeof catalog>['data'];

async function readStatus(accessOnly?: false): Promise<AccessStatus | null>;
async function readStatus(accessOnly: true): Promise<z.infer<typeof lightStatus> | null>;
async function readStatus(accessOnly = false) {
  const value = await call({ action: 'status', access_only: accessOnly });
  return (accessOnly ? lightStatus : status).nullable().parse(value);
}

export function deviceRecoveryRequired(error: unknown) {
  return z.object({ code: z.literal('device_recovery_required') }).safeParse(error).success;
}
export const youtubeAccess = {
  recoverLogin: async (email: string, password: string) =>
    ok.parse(await call({ action: 'recover_login', email, password })),
  configured: async () => z.boolean().parse(await call({ action: 'configured' })),
  status: readStatus,
  activateCard: (code: string) => call({ action: 'activate_card', code }),
  sendCode,
  register: async (email: string, password: string, code: string) =>
    ok.parse(await call({ action: 'register', email, password, code })),
  login: async (email: string, password: string) =>
    ok.parse(await call({ action: 'login', email, password })),
  reset: (email: string, password: string, code: string) =>
    call({ action: 'reset', email, password, code }),
  changePassword: (current: string, next: string) =>
    call({ action: 'change_password', current, next }),
  logout: () => call({ action: 'logout' }),
  logoutOthers: () => call({ action: 'logout_others' }),
  entries: async (before?: string) => entries.parse(await call({ action: 'entries', before })),
  channelReferences: async (query: ChannelReferenceQuery) => {
    const input = channelReferenceQuery.parse(query);
    const reply = channelReferencesPage.parse(
      await call({ action: 'channel_references', query: input }),
    );
    if (reply.page !== (input.page ?? 1)) throw new Error('Channel reference page mismatch');
    return reply;
  },
  resources: async (page: number, query: string, theater: 'zh' | 'en') =>
    catalog.parse(await call({ action: 'resources', theater, page, query })).data,
};
