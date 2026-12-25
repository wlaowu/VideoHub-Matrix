import nodemailer from 'nodemailer';
import addressParser from 'nodemailer/lib/addressparser';
import type SMTPTransport from 'nodemailer/lib/smtp-transport';
import { readFile } from 'node:fs/promises';
import { checkServerIdentity } from 'node:tls';
import { z } from 'zod';
import { emailAddress } from '../modules/youtube/mail-code-address.ts';
import { mailProxySocket, parseMailProxy, smtpHost } from './mail-proxy.ts';

const headerText = (limit: number) =>
  z
    .string()
    .max(limit)
    .refine((value) => value.isWellFormed() && !/[\x00-\x1f\x7f]/.test(value));

export const smtpFields = z.strictObject({
  host: z
    .string()
    .max(255)
    .transform((value) => smtpHost(value) ?? '')
    .pipe(z.string().min(1)),
  port: z
    .string()
    .regex(/^\d{1,10}$/)
    .refine((value) => Number(value) >= 1 && Number(value) <= 65535)
    .transform((value) => String(Number(value))),
  mode: z.enum(['starttls', 'smtps']),
  user: headerText(512).transform((value) => value.trim()),
  from: headerText(512).transform((value) => value.trim()),
  password: headerText(4096),
  proxy: headerText(2048)
    .transform((value) => value.trim())
    .refine((value) => value === '' || !!parseMailProxy(value)),
});

export type SmtpSettings = z.infer<typeof smtpFields>;

export function smtpSender(config: Pick<SmtpSettings, 'user' | 'from'>) {
  const sender = config.from || config.user;
  if (!sender.includes('<') && !sender.includes('>')) {
    if (emailAddress.safeParse(sender).success) return { name: '', address: sender };
    return;
  }
  if (!/^[^<>]*<[^<>]+>$/u.test(sender)) return;
  const [entry, extra] = addressParser(sender);
  if (entry && !extra && 'address' in entry && emailAddress.safeParse(entry.address).success)
    return entry;
}

export function readSmtpEnv(env?: NodeJS.ProcessEnv): SmtpSettings | undefined {
  if (!env?.YOUTUBE_SMTP_HOST) return;
  const mode = env.YOUTUBE_SMTP_TLS ?? 'starttls';
  const fields = smtpFields.safeParse({
    host: env.YOUTUBE_SMTP_HOST,
    port: env.YOUTUBE_SMTP_PORT || (mode === 'smtps' ? '465' : '587'),
    mode,
    user: env.YOUTUBE_SMTP_USER ?? '',
    from: env.YOUTUBE_FROM ?? '',
    password: env.YOUTUBE_SMTP_PASSWORD ?? '',
    proxy: env.YOUTUBE_SMTP_PROXY ?? '',
  });
  if (
    !fields.success ||
    !smtpSender(fields.data) ||
    Boolean(fields.data.user) !== Boolean(fields.data.password)
  )
    throw new Error('SMTP_CONFIG_INVALID');
  return fields.data;
}

const connectionTimeout = 5000;

export async function createSmtpMailer(config: SmtpSettings, caFile?: string) {
  const sender = smtpSender(config);
  if (!sender) throw new Error('SMTP_CONFIG_INVALID');
  const proxy = config.proxy ? parseMailProxy(config.proxy) : undefined;
  if (config.proxy && !proxy) throw new Error('SMTP_CONFIG_INVALID');
  const port = Number(config.port);
  let ca: Buffer | undefined;
  try {
    if (caFile) ca = await readFile(caFile);
  } catch {
    throw new Error('SMTP_CONFIG_INVALID');
  }
  const options: SMTPTransport.Options = {
    host: config.host,
    port,
    secure: config.mode === 'smtps',
    requireTLS: true,
    ...(config.user ? { auth: { user: config.user, pass: config.password }, forceAuth: true } : {}),
    ...(proxy
      ? {
          getSocket(_options, callback) {
            void mailProxySocket(proxy, config.host, port, connectionTimeout, ca).then(
              (connection) => callback(null, { connection }),
              () => callback(new Error('SMTP_PROXY_UNAVAILABLE'), false),
            );
          },
        }
      : {}),
    tls: {
      minVersion: 'TLSv1.2',
      rejectUnauthorized: true,
      checkServerIdentity: (_host, cert) => checkServerIdentity(config.host, cert),
      ca,
    },
    connectionTimeout,
    greetingTimeout: 5000,
    socketTimeout: 8000,
    disableFileAccess: true,
    disableUrlAccess: true,
  };
  const transport = nodemailer.createTransport(options);
  return {
    async sendCode(email: string, code: string) {
      const recipient = emailAddress.parse(email);
      z.string()
        .regex(/^\d{6}$/)
        .parse(code);
      try {
        const receipt = await transport.sendMail({
          from: sender,
          to: { name: '', address: recipient },
          subject: 'VideoHub verification code',
          text: '您的验证码为 ' + code + '，10 分钟内有效。',
          textEncoding: 'quoted-printable',
        });
        if (!receipt.accepted.length) throw new Error('recipient');
      } catch {
        throw new Error('SMTP_RESULT_UNKNOWN');
      }
    },
    async sendTest(email: string) {
      const recipient = emailAddress.parse(email);
      try {
        const receipt = await transport.sendMail({
          from: sender,
          to: { name: '', address: recipient },
          subject: 'VideoHub SMTP connectivity probe',
          text: '这是一封来自 VideoHub 平台运营总控台的发信通道探活测试邮件。收到此邮件代表当前 SMTP 与 TLS 配置工作正常。',
          textEncoding: 'quoted-printable',
        });
        if (!receipt.accepted.length) throw new Error('recipient');
      } catch {
        throw new Error('SMTP_RESULT_UNKNOWN');
      }
    },
  };
}

export async function createMailer(env: NodeJS.ProcessEnv) {
  const config = readSmtpEnv(env);
  if (!config) throw new Error('SMTP_CONFIG_INVALID');
  return createSmtpMailer(config, env.YOUTUBE_SMTP_CA_FILE);
}
