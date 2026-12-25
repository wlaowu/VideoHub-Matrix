import { hkdfSync } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { mailSettings } from '../../db/schema/youtube.ts';
import { HttpFailure } from '../../http/failure.ts';
import { openKey, sealKey } from '../../infra/crypto.ts';
import {
  createSmtpMailer,
  readSmtpEnv,
  smtpFields,
  smtpSender,
  type SmtpSettings,
} from '../../infra/mail.ts';
import { emailAddress } from '../youtube/mail-code-address.ts';
import type { YoutubeContext } from '../youtube/context.ts';

type Context = Pick<YoutubeContext, 'db' | 'secret' | 'smtpEnv' | 'mailer'>;

const providers = z.enum(['gmail', '163', 'custom']);
type Provider = z.infer<typeof providers>;
const hosts: Record<Provider, string> = {
  gmail: 'smtp.gmail.com',
  '163': 'smtp.163.com',
  custom: '',
};

const profilesSchema = z.strictObject({
  active: z.union([providers, z.literal('')]),
  profiles: z.partialRecord(providers, smtpFields),
});
type Profiles = z.infer<typeof profilesSchema>;

const inputSchema = smtpFields.extend({
  provider: profilesSchema.shape.active.default(''),
  activate: z.boolean().default(false),
  user: smtpFields.shape.user.default(''),
  from: smtpFields.shape.from.default(''),
  password: smtpFields.shape.password.default(''),
  proxy: smtpFields.shape.proxy.optional(),
});

function invalid(message: string) {
  return new HttpFailure(400, 'MAIL_SETTINGS_INVALID', undefined, message);
}

function inferProvider(host: string): Provider {
  return host === hosts.gmail ? 'gmail' : host === hosts['163'] ? '163' : 'custom';
}

const scope = 'smtp-settings-v1';
function vault(secret: Buffer) {
  return Buffer.from(hkdfSync('sha256', secret, '', scope, 32));
}

function loadProfiles(ctx: Context, encrypted: Buffer | null) {
  if (!encrypted) {
    const fallback = readSmtpEnv(ctx.smtpEnv);
    const profiles: Profiles = { active: '', profiles: {} };
    if (fallback) {
      profiles.active = inferProvider(fallback.host);
      profiles.profiles[profiles.active] = fallback;
    }
    return profiles;
  }
  try {
    const value = profilesSchema.parse(JSON.parse(openKey(vault(ctx.secret), scope, encrypted)));
    if (value.active && !value.profiles[value.active]) throw new Error('SMTP_ACTIVE_MISSING');
    return value;
  } catch {
    throw new Error('MAIL_SETTINGS_UNREADABLE');
  }
}

function summary(settings?: SmtpSettings) {
  return {
    host: settings?.host ?? '',
    port: settings?.port ?? '',
    mode: settings?.mode ?? '',
    user: settings?.user ?? '',
    from: settings?.from ?? '',
    has_password: Boolean(settings?.password),
    has_proxy: Boolean(settings?.proxy),
  };
}

function profileSummary(value: Profiles, provider: Provider) {
  return (
    (value.profiles[provider] && summary(value.profiles[provider])) || {
      ...summary(),
      host: hosts[provider],
      port: provider === 'custom' ? '587' : '465',
      mode: provider === 'custom' ? 'starttls' : 'smtps',
    }
  );
}

function mailView(value: Profiles) {
  return {
    ...summary(value.active ? value.profiles[value.active] : undefined),
    active: value.active,
    profiles: {
      gmail: profileSummary(value, 'gmail'),
      '163': profileSummary(value, '163'),
      custom: profileSummary(value, 'custom'),
    },
  };
}

async function readProfiles(ctx: Context) {
  const [row] = await ctx.db
    .select({ encrypted: mailSettings.encrypted })
    .from(mailSettings)
    .where(eq(mailSettings.id, 1));
  if (!row) throw new Error('MAIL_SETTINGS_MISSING');
  return loadProfiles(ctx, row.encrypted);
}

export async function readMailSettings(ctx: Context) {
  return mailView(await readProfiles(ctx));
}

export async function saveMailSettings(ctx: Context, input: unknown) {
  const result = inputSchema.safeParse(input);
  if (!result.success) throw invalid('请核对发信服务器、端口、加密方式及代理地址。');
  const { provider: requested, activate, proxy, ...fields } = result.data;
  const provider = requested || inferProvider(fields.host);
  if (hosts[provider] && fields.host !== hosts[provider])
    throw invalid('发信服务器与所选邮箱不一致。');
  if (provider !== 'custom' && !fields.user) throw invalid('请填写发信账号。');
  if (!smtpSender(fields)) throw invalid('请填写有效的发件地址。');

  return ctx.db.transaction(async (tx) => {
    const [row] = await tx.select().from(mailSettings).where(eq(mailSettings.id, 1)).for('update');
    if (!row) throw new Error('MAIL_SETTINGS_MISSING');
    const value = loadProfiles(ctx, row.encrypted);
    const prior = value.profiles[provider];
    let password = fields.user ? fields.password : '';
    if (fields.user && !password) {
      if (
        !prior?.password ||
        prior.host !== fields.host ||
        prior.port !== fields.port ||
        prior.user !== fields.user
      )
        throw invalid('请填写当前发信账号的授权码或密码。');
      password = prior.password;
    }
    value.profiles[provider] = { ...fields, password, proxy: proxy ?? prior?.proxy ?? '' };
    if (activate || !requested) value.active = provider;

    const encrypted = sealKey(vault(ctx.secret), scope, JSON.stringify(value));
    await tx.update(mailSettings).set({ encrypted }).where(eq(mailSettings.id, 1));
    return mailView(value);
  });
}

export async function sendVerification(ctx: Context, email: string, code: string) {
  let settings: SmtpSettings | undefined;
  if (!ctx.mailer) {
    const value = await readProfiles(ctx);
    settings = value.active ? value.profiles[value.active] : undefined;
    if (!settings)
      throw new HttpFailure(503, 'MAIL_NOT_CONFIGURED', undefined, '邮箱服务暂未开放。');
  }
  try {
    const mailer =
      ctx.mailer ?? (await createSmtpMailer(settings!, ctx.smtpEnv?.YOUTUBE_SMTP_CA_FILE));
    await mailer.sendCode(email, code);
  } catch {
    throw new HttpFailure(503, 'MAIL_UNCONFIRMED', undefined, '验证码发送未确认，请稍后重试。');
  }
}

const testMailSchema = z.strictObject({
  provider: profilesSchema.shape.active.default(''),
  recipient: z.string().trim().pipe(emailAddress),
});

export async function testMailSettings(ctx: Context, input: unknown) {
  const parsed = testMailSchema.safeParse(input);
  if (!parsed.success) throw invalid('请填写有效的测试收件邮箱地址。');
  const { provider: requested, recipient } = parsed.data;
  const value = await readProfiles(ctx);
  const chosen = requested || value.active;
  const settings = chosen ? value.profiles[chosen] : undefined;
  if (!ctx.mailer && (!settings || !smtpSender(settings)))
    throw invalid('请先保存完整的发信邮箱与授权凭据，再发送测试邮件。');

  const startedAt = performance.now();
  try {
    if (ctx.mailer) {
      if (ctx.mailer.sendTest) await ctx.mailer.sendTest(recipient);
      else await ctx.mailer.sendCode(recipient, '888888');
    } else {
      const mailer = await createSmtpMailer(settings!, ctx.smtpEnv?.YOUTUBE_SMTP_CA_FILE);
      await mailer.sendTest(recipient);
    }
  } catch {
    throw new HttpFailure(
      502,
      'MAIL_TEST_FAILED',
      undefined,
      '测试邮件未能送达，请核对 SMTP 地址、端口、授权码或代理配置。',
    );
  }
  const elapsedMs = Math.max(1, Math.round(performance.now() - startedAt));
  return {
    ok: true,
    elapsed_ms: elapsedMs,
    provider: chosen || 'custom',
    recipient,
  };
}
