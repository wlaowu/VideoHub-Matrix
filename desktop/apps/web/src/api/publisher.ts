import {
  aiChannelKeysSchema,
  aiRoleSchema,
  type AiChannelKeys,
  type AiRole,
} from '../../../../contracts/ai-channels';
import {
  publishPreflightInputSchema,
  publishPreflightSchema,
} from '../../../../contracts/publish-preflight';
import {
  publisherBillingCommand,
  publisherBillingReply,
  type PublisherBillingCommand,
} from '../../../../contracts/publisher-billing';
import { invoke } from '@tauri-apps/api/core';
import { publisherLicenseImportSchema } from '../../../../contracts/publisher-license';
import {
  recoveryCredentialsSchema,
  recoveryConfirmationSchema,
  licenseStatusSchema,
  recoveryCodeSchema,
  recoveryResultSchema,
  type RecoveryCredentials,
  type RecoveryConfirmation,
} from '../../../../contracts/license-recovery';
import { publisherDisplayReply, publisherMessage } from '../domain/publisher-display';
import { z } from 'zod';
import {
  accountRecordsSchema,
  billingQuerySchema,
  commerceQuerySchema,
  type BillingQuery,
  type CommerceQuery,
} from '../../../../contracts/account-records';
import {
  accountStatusSchema,
  googleAuthorizationSchema,
  googleSetupSchema,
  claimSchema,
  logoutSchema,
  publisherSnapshotSchema,
  jobSchema,
  jobEditSchema,
  type JobEdit,
  serviceEditSchema,
  serviceSettingsSchema,
  type ServiceEdit,
  actionSchema,
  batchActionSchema,
  type Action,
  type BatchAction,
  recoveryInspectionSchema,
  archiveJobsSchema,
} from '../../../../contracts/publisher';

async function invokeFeedback(command: string, args?: Record<string, unknown>): Promise<unknown> {
  return publisherDisplayReply(await invoke<unknown>(command, args));
}

// Only these native flags can be used independently for pause and close
// protection. An invalid workspace never authorizes entry or mutates jobs.
const workStatus = z.object({ background_work: publisherSnapshotSchema.shape.background_work });
export class SnapshotFormatError extends Error {
  readonly code = 'snapshot_format';
  readonly work;
  constructor(raw: unknown) {
    super('工作区数据格式不兼容，请保留数据并检查客户端版本。');
    const result = workStatus.safeParse(raw);
    this.work = result.success ? result.data.background_work : undefined;
  }
}

export const publisherApi = {
  licenseStatus: async () =>
    licenseStatusSchema.parse(await invoke<unknown>('platform_license_status')),
  recoveryCode: async (input: RecoveryCredentials) =>
    recoveryCodeSchema.parse(
      await invoke<unknown>('platform_recovery_code', {
        input: recoveryCredentialsSchema.parse(input),
      }),
    ),
  recoveryConfirm: async (input: RecoveryConfirmation) =>
    recoveryResultSchema.parse(
      await invoke<unknown>('platform_recovery_confirm', {
        input: recoveryConfirmationSchema.parse(input),
      }),
    ),
  publisherBilling: async (command: PublisherBillingCommand) =>
    publisherBillingReply.parse(
      await invoke<unknown>('publisher_billing', {
        command: publisherBillingCommand.parse(command),
      }),
    ),
  openPublisherPayment: async (id: string) =>
    z.null().parse(
      await invoke<unknown>('publisher_open_payment', {
        id: z.string().min(1).max(128).parse(id),
      }),
    ),
  billing: async (query: BillingQuery) => {
    const input = billingQuerySchema.parse(query);
    const result = accountRecordsSchema.parse(await invoke<unknown>('platform_billing', input));
    if (result.kind !== input.kind) throw new Error('账务类型不匹配');
    return result;
  },
  commerce: async (query: CommerceQuery) => {
    const input = commerceQuerySchema.parse(query);
    const result = accountRecordsSchema.parse(await invoke<unknown>('platform_commerce', input));
    if (result.kind !== input.kind) throw new Error('订单类型不匹配');
    return result;
  },
  openGoogleGuide: async () => z.null().parse(await invoke<unknown>('open_google_guide')),
  startGoogleSetup: async (project: string) =>
    googleSetupSchema.parse(await invokeFeedback('start_google_setup', { project })),
  cancelGoogleSetup: async (request: string | null = null) =>
    googleSetupSchema.parse(await invokeFeedback('cancel_google_setup', { request })),
  openGoogleStep: async (
    step: 'account' | 'project' | 'api' | 'branding' | 'audience' | 'clients',
    project = '',
  ) => z.null().parse(await invoke<unknown>('open_google_step', { step, project })),
  saveGoogleClient: async (clientId: string, clientSecret: string) =>
    z.null().parse(await invoke<unknown>('save_google_client', { clientId, clientSecret })),
  selectGoogleApplication: async (clientId: string) =>
    z.null().parse(await invoke<unknown>('select_google_application', { clientId })),
  saveBrandingDraft: async (name: string, style: string) =>
    z.null().parse(
      await invoke<unknown>('save_branding_draft', {
        name: z
          .string()
          .trim()
          .min(1)
          .refine((value) => Array.from(value).length <= 80)
          .parse(name),
        style: z
          .string()
          .trim()
          .min(1)
          .refine((value) => Array.from(value).length <= 1000)
          .parse(style),
      }),
    ),
  archiveJobs: async (ids: string[], archived: boolean) =>
    z
      .number()
      .int()
      .positive()
      .parse(await invoke<unknown>('archive_jobs', archiveJobsSchema.parse({ ids, archived }))),
  openLocalAi: async () => z.string().parse(await invoke<unknown>('open_local_ai')),
  snapshot: async () => {
    const raw = await invokeFeedback('publisher_snapshot');
    const parsed = publisherSnapshotSchema.safeParse(raw);
    if (!parsed.success) throw new SnapshotFormatError(raw);
    return parsed.data;
  },
  enterYouTubeWorkspace: async () =>
    accountStatusSchema.parse(await invokeFeedback('youtube_workspace_login')),
  saveServices: async (fields: ServiceEdit, apiKey: string, channelKeys?: AiChannelKeys) =>
    serviceSettingsSchema.parse(
      await invoke<unknown>('publisher_save_services', {
        fields: serviceEditSchema.parse(fields),
        apiKey,
        ...(channelKeys ? { channelKeys: aiChannelKeysSchema.parse(channelKeys) } : {}),
      }),
    ),
  importAi: async (configuration: string) =>
    z
      .object({
        text_provider: z.literal('api'),
        ai_base_url: z.string(),
        text_model: z.string(),
        image_model: z.string(),
        text_models: z.array(z.string()),
        image_models: z.array(z.string()),
      })
      .strict()
      .parse(await invoke<unknown>('publisher_import_ai_connection', { configuration })),
  clearApiKey: async () => z.null().parse(await invoke<unknown>('publisher_clear_api_key')),
  checkAi: async () =>
    serviceSettingsSchema.shape.ai_health
      .unwrap()
      .parse(await invokeFeedback('publisher_check_ai_service')),
  listAiModels: async (role: AiRole) =>
    z
      .array(z.string())
      .parse(await invokeFeedback('publisher_list_ai_models', { role: aiRoleSchema.parse(role) })),
  checkServices: async () =>
    serviceSettingsSchema.shape.diagnostics.unwrap().parse(await invokeFeedback('check_services')),
  syncGoogleStatus: async (enabled: boolean | null) =>
    z.string().parse(await invoke<unknown>('sync_google_status', { enabled })),
  login: async (email: string, password: string) =>
    accountStatusSchema.parse(await invoke<unknown>('platform_login', { email, password })),
  refresh: async () => accountStatusSchema.parse(await invoke<unknown>('platform_refresh')),
  importLicense: async (content: string, sessionScope: string) => {
    const input = publisherLicenseImportSchema.parse({ content, sessionScope });
    return accountStatusSchema.parse(await invoke<unknown>('platform_import_license', input));
  },
  logout: async () => logoutSchema.parse(await invoke<unknown>('platform_logout')),
  verification: async (email: string, purpose: 'register' | 'password_reset') =>
    z
      .record(z.string(), z.unknown())
      .parse(await invoke<unknown>('platform_verification', { email, purpose })),
  register: async (email: string, password: string, code: string) =>
    z
      .record(z.string(), z.unknown())
      .parse(await invoke<unknown>('platform_register', { email, password, code })),
  reset: async (email: string, password: string, code: string) =>
    z
      .record(z.string(), z.unknown())
      .parse(await invoke<unknown>('platform_reset', { email, password, code })),
  claim: async (confirmed: boolean) =>
    claimSchema.parse(await invoke<unknown>('claim_legacy', { confirmed })),
  claimFolder: async (confirmed: boolean) =>
    claimSchema.nullable().parse(await invoke<unknown>('claim_legacy_folder', { confirmed })),
  pause: async () => z.null().parse(await invoke<unknown>('pause')),
  addLink: async (url: string) => jobSchema.parse(await invoke<unknown>('add_link', { url })),
  addDemo: async () => jobSchema.parse(await invoke<unknown>('add_demo')),
  scanChannel: async (url: string, minimum: number, limit: number) =>
    z.array(jobSchema).parse(await invoke<unknown>('scan_channel', { url, minimum, limit })),
  publishPreflight: async (id: string, sessionScope: string) =>
    publishPreflightSchema.parse(
      await invoke<unknown>(
        'publisher_publish_preflight',
        publishPreflightInputSchema.parse({ id, sessionScope }),
      ),
    ),
  runJob: async (id: string, action: Action, sessionScope?: string) =>
    z
      .number()
      .int()
      .positive()
      .parse(
        await invoke<unknown>('run_job', {
          id,
          action: actionSchema.parse(action),
          ...(sessionScope ? { sessionScope } : {}),
        }),
      ),
  runBatch: async (ids: string[], action: BatchAction) =>
    z
      .number()
      .int()
      .positive()
      .parse(await invoke<unknown>('run_batch', { ids, action: batchActionSchema.parse(action) })),
  configureGoogle: async () => z.boolean().parse(await invoke<unknown>('configure_google')),
  connectGoogle: async (account = '', application = '') =>
    googleAuthorizationSchema.parse(
      await invokeFeedback('connect_google', { account, application }),
    ),
  reopenGoogle: async () => z.null().parse(await invoke<unknown>('reopen_google_authorization')),
  cancelGoogle: async (attempt: string | null = null) =>
    z.boolean().parse(await invoke<unknown>('cancel_google_authorization', { attempt })),
  refreshChannels: async () =>
    serviceSettingsSchema.shape.channels.parse(await invoke<unknown>('refresh_channels')),
  saveChannelTheater: async (channel: string, theater: 'zh' | 'en') =>
    publisherApi.saveServices({ channel_theater: { channel_id: channel, theater } }, ''),
  saveChannelAudience: async (channel: string, audience: 'general' | 'kids') =>
    publisherApi.saveServices({ channel_audience: { channel_id: channel, audience } }, ''),
  selectChannel: async (channel: string, account: string) =>
    z.null().parse(await invoke<unknown>('select_channel', { channel, account })),
  renameGoogle: async (account: string, label: string) =>
    z.null().parse(await invoke<unknown>('rename_google', { account, label })),
  disconnectGoogle: async (account: string, revoke: boolean) =>
    z.string().parse(await invoke<unknown>('disconnect_google', { account, revoke })),
  removeGoogle: async (account: string) =>
    z.null().parse(await invoke<unknown>('remove_google', { account })),
  inspectRecovery: async (id: string, video: string) =>
    recoveryInspectionSchema.parse(await invoke<unknown>('inspect_recovery', { id, video })),
  bindRecovery: async (id: string, ticket: string) =>
    z.string().parse(await invoke<unknown>('bind_recovery', { id, ticket })),
  resetUpload: async (id: string, title: string, absent: boolean) =>
    z.string().parse(await invoke<unknown>('reset_upload', { id, title, absent })),
  openSourceVerification: async (id: string, sessionScope: string) =>
    z.null().parse(await invoke<unknown>('open_source_verification', { id, sessionScope })),
  openYoutube: async (id?: string, cancelAttempt?: string) =>
    z.null().parse(
      await invoke<unknown>('open_youtube', {
        id: id ?? null,
        ...(cancelAttempt ? { cancelAttempt } : {}),
      }),
    ),
  openChannelBranding: async (channelId?: string) =>
    z.null().parse(await invoke<unknown>('open_channel_branding', { channelId })),
  generateBranding: async (
    name: string,
    style: string,
    asset: 'avatar' | 'banner' | 'both',
    decision?: { key: string; retry?: boolean },
  ) =>
    z.null().parse(
      await invoke<unknown>('generate_branding', {
        name,
        style,
        asset,
        ...(decision && { decision }),
      }),
    ),
  cancelBranding: async () => z.null().parse(await invoke<unknown>('cancel_branding')),
  previewBranding: async (asset: 'avatar' | 'banner') =>
    z
      .string()
      .nullable()
      .parse(await invoke<unknown>('preview_branding', { asset })),
  openBrandingFolder: async () => z.null().parse(await invoke<unknown>('open_branding_folder')),
  importVideos: async () => z.array(jobSchema).parse(await invoke<unknown>('import_videos')),
  saveJob: async (id: string, edit: JobEdit) =>
    jobSchema.parse(await invoke<unknown>('save_job', { id, edit: jobEditSchema.parse(edit) })),
  openFolder: async (id?: string) =>
    z.null().parse(await invoke<unknown>('open_folder', { id: id ?? null })),
  exportJob: async (id: string) => z.string().parse(await invoke<unknown>('export_job', { id })),
  chooseOutput: async () => z.string().parse(await invoke<unknown>('choose_output')),
  chooseImage: async (id: string, kind: 'cover' | 'reference') =>
    jobSchema.nullable().parse(await invoke<unknown>('choose_image', { id, kind })),
  preview: async (id: string, kind: 'cover' | 'reference') =>
    z
      .string()
      .nullable()
      .parse(await invoke<unknown>('preview', { id, kind })),
  previewOriginal: async (id: string, kind: 'cover' | 'reference') =>
    z
      .object({
        data: z.string().regex(/^data:image\/(jpeg|png|webp);base64,/),
        width: z.number().int().positive(),
        height: z.number().int().positive(),
      })
      .nullable()
      .parse(await invoke<unknown>('preview_original', { id, kind })),
};

export function publisherError(cause: unknown): string {
  const checked = z.object({ code: z.string(), message: z.string().max(2000) }).safeParse(cause);
  // Keep actionable failure text while an older native backend is still running.
  if (checked.success) {
    if (checked.data.code === 'PUBLISHER_AI_RETRY_LIMIT')
      return '相同素材与配置在24小时内已连续失败3次，已暂停再次调用AI。请先核对原结果或调整资料，也可联系服务方处理。';
    if (checked.data.code === 'AI_CODEX_RPC_REJECTED')
      return '上游 AI 服务拒绝了本次请求，请稍后重新生成。';
    if (checked.data.code === 'PUBLISHER_GENERATION_FAILED')
      return '原生成请求已失败，请选择重新生成，并核对本次积分记录。';
    if (checked.data.code === 'PUBLISHER_RESULT_INVALID')
      if (
        [
          'AI没有生成剧情导语，本次未扣积分。请核对内容依据或关闭“AI 生成剧情导语”后重新准备。',
          'AI正文与处理报告不一致，本次未扣积分。请核对处理结果后再继续。',
          '生成说明或公开标签超过发布限制，本次未扣积分。请精简说明或减少标签后重新准备。',
          '发布标题为空、超过100字或含不支持的字符，本次未扣积分。请检查标题后重新准备。',
          '视频简介超过5000字节或含不支持的字符，本次未扣积分。请精简正文后重新准备。',
        ].includes(checked.data.message)
      )
        return checked.data.message;
    if (checked.data.code === 'PUBLISHER_RESULT_INVALID')
      return '生成内容未通过发布校验，本次未结算积分。请重新生成或手动核对内容。';
  }
  return checked.success
    ? publisherMessage(checked.data.message, checked.data.code)
    : '操作未完成，请检查文件和设置后重试。';
}
