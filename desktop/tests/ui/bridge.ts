import type { Page } from '@playwright/test';
import type { AccessEntries, AccessStatus } from '../../apps/web/src/api/youtubeAccess';
import type { PublicationProfile, PublicationSettings } from '../../contracts/publication-copy';
import type { AutomationConfig } from '../../contracts/resource-automation';
import type { TaskPublishGuard } from '../../contracts/task-publish';
import type { UpdateStatus } from '../../contracts/updates';
import {
  publisherSnapshotSchema,
  type PublisherSnapshot,
  type JobEdit,
  type PublishPreflight,
} from '../../contracts/publisher';

declare global {
  interface Window {
    __publisherTest?: {
      snapshot: PublisherSnapshot;
      softwareUpdate?: UpdateStatus;
      youtubeCodeReply?:
        | { sent: true; retry_after_seconds: number }
        | { error: string; retry_after_seconds: number };
      youtubeAccount?: AccessStatus | null;
      youtubeConfigured?: boolean;
      youtubeWorkspaceEntries?: Record<string, AccessEntries | string>;
      calls: { command: string; args: unknown }[];
      failSnapshot?: boolean;
      preflight?: PublishPreflight;
      delayPreflight?: boolean;
      releasePreflight?: () => void;
      failLicenseImport?: boolean;
      failRecovery?: boolean;
      recoveryLoginIncomplete?: boolean;
      delayRecovery?: boolean;
      releaseRecovery?: () => void;
      failJobSave?: boolean;
      failCancellation?: boolean;
      brandingLive?: boolean;
      delayStatusSync?: boolean;
      failStatusSync?: boolean;
      releaseStatusSync?: () => void;
      failGoogleSave?: boolean;
      delayGoogleSave?: boolean;
      releaseGoogleSave?: () => void;
      googleBrowserOpens?: number;
      googleImport?: 'cancel' | 'success';
      delayAiImport?: boolean;
      releaseAiImport?: () => void;
    };
  }
}

export async function installBridge(
  page: Page,
  signedIn = true,
  configure?: (snapshot: PublisherSnapshot) => void,
  options: {
    loginSucceeds?: boolean;
    damagedDevice?: boolean;
    softwareUpdate?: UpdateStatus;
    youtubeAccount?: AccessStatus | null;
    youtubeConfigured?: boolean;
  } = {},
) {
  const snapshot = publisherSnapshotSchema.parse({
    account: {
      profile_key: signedIn ? 'synthetic-profile' : null,
      session_scope: signedIn ? 'synthetic-session-scope' : null,
      logged_in: signedIn,
      has_saved_session: signedIn,
      online: signedIn,
      message: signedIn ? '已登录发布业务。' : '请登录发布软件账号。',
      legacy_available: signedIn,
      expires_at: signedIn ? '2099-01-01T00:00:00Z' : null,
      account: signedIn ? { id: 'synthetic-owner', email: 'test@example.test' } : null,
      access: signedIn
        ? { state: 'active', expiresAt: null, operatorExempt: false, canStart: true }
        : null,
    },
    workspace_ready: signedIn,
    workspace_features: ['archive_jobs', 'branding_drafts', 'google_onboarding_v060'],
    background_work: { tasks: false, branding: false },
    active: null,
    has_api_key: false,
    has_google_client: false,
    execution_error: null,
    background_error: null,
    google_authorization: { waiting: false, phase: '', expires_at: 0 },
    jobs: [],
    settings: signedIn
      ? {
          output_dir: 'C:\\synthetic\\output',
          proxy: '',
          text_provider: 'api',
          text_model: 'synthetic-text',
          image_model: 'synthetic-image',
          ai_base_url: 'https://ai.example.test/v1',
          channels: [],
          selected_channel: '',
          google_accounts: [],
          selected_google_account: '',
          google_notice: '尚未连接',
          ffmpeg_path: '',
          google_needs_channel: false,
          channel_branding: null,
          ai_health: null,
          ai_last_generation: null,
          diagnostics: null,
          google_status_sync: false,
          google_status_notice: '',
          google_status_synced_at: null,
          google_status_attempted: false,
          google_status_destination: '',
          google_status_key_fingerprint: '',
          publisher_installation_id: '',
          legacy_claim_fingerprint: '',
        }
      : null,
  });
  configure?.(snapshot);
  await page.addInitScript(
    ({ initial, options }) => {
      Object.defineProperty(window, 'isTauri', { value: true });
      Object.defineProperty(window, '__TAURI_EVENT_PLUGIN_INTERNALS__', {
        value: { unregisterListener: () => undefined },
      });
      const snapshot = initial;
      const signedInSnapshot = structuredClone(initial);
      const calls: { command: string; args: unknown }[] = [];
      const test: NonNullable<Window['__publisherTest']> = {
        snapshot,
        calls,
        softwareUpdate: options.softwareUpdate,
        youtubeAccount: options.youtubeAccount,
        youtubeConfigured: options.youtubeConfigured,
      };
      window.__publisherTest = test;
      let settings = { schemaVersion: 1, workspaceName: '我的工作台', theme: 'system' };
      const channelProfiles: PublicationSettings = {
        version: 4,
        profiles: [],
        migration_sources: {},
      };
      const downloadSessions = new Map<string, { mode: string; firefox_path: string | null }>();
      let googleAttempt = 0;
      let googleRequest = 0;
      let youtubeVerifiedAt = Date.now();
      const activatedAccount = (email: string) => ({
        access: 'active' as const,
        email,
        member_id: 'synthetic-youtube-owner',
        registered: true as const,
        card_id: 'synthetic-card',
        card_state: 'active' as const,
        activated_at: '2026-12-09T00:00:00Z',
        expires_at: '2099-01-01T00:00:00Z',
        points: '42',
        sessions: [{ device: '工作电脑', current: true, expires: '2099-01-01T00:00:00Z' }],
        created_at: '2026-12-07T00:00:00Z',
      });
      if (
        test.youtubeAccount === undefined &&
        snapshot.account.workspace_provider === 'youtube' &&
        snapshot.account.logged_in
      ) {
        test.youtubeAccount = activatedAccount(
          snapshot.account.account?.email ?? 'test@example.test',
        );
      }
      Object.defineProperty(window, '__TAURI_INTERNALS__', {
        value: {
          metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
          transformCallback: () => 1,
          invoke: async (
            command: string,
            args?: {
              settings?: typeof settings;
              command?: {
                action: string;
                kind?: string;
                scope?: string;
                revision?: number;
                profile?: PublicationProfile;
                config?: AutomationConfig;
                code?: string;
                email?: string;
                password?: string;
                access_only?: boolean;
                before?: string;
                current?: string;
                next?: string;
              };
              theme?: string;
              proxy?: string;
              fields?: {
                ai_base_url?: string;
                text_model?: string;
                image_model?: string;
                proxy?: string;
                text_provider?: 'api' | 'local';
              };
              apiKey?: string;
              configuration?: string;
              account?: string;
              application?: string;
              clientId?: string;
              clientSecret?: string;
              project?: string;
              step?: string;
              attempt?: string | null;
              request?: string | null;
              channel?: string;
              label?: string;
              revoke?: boolean;
              id?: string;
              ids?: string[];
              jobs?: TaskPublishGuard[];
              sessionScope?: string;
              edit?: JobEdit;
              action?: string;
              video?: string;
              ticket?: string;
              title?: string;
              absent?: boolean;
              asset?: 'avatar' | 'banner' | 'both';
              name?: string;
              style?: string;
              enabled?: boolean | null;
              archived?: boolean;
            },
          ) => {
            calls.push({ command, args });
            if (command === 'publisher_download_login') {
              const scope = args?.sessionScope;
              if (
                !scope ||
                scope !== snapshot.account.session_scope ||
                snapshot.account.workspace_provider !== 'youtube'
              )
                throw Error('stale');
              const state = downloadSessions.get(scope) ?? {
                mode: 'anonymous',
                firefox_path: null,
              };
              const action = args?.action;
              const cancelled = Reflect.get(window, '__cancelLoginPicker') === true;
              if (Reflect.get(window, '__failLoginAction') === action)
                throw { code: 'cookie_file_invalid', message: '未找到有效的登录记录。' };
              if (!cancelled) {
                if (action === 'choose_firefox')
                  state.firefox_path = 'F:\\应用程序\\Mozilla Firefox\\firefox.exe';
                if (action === 'reset_firefox') state.firefox_path = null;
                if (action === 'use_firefox') state.mode = 'firefox';
                if (action === 'import') state.mode = 'file';
                if (action === 'clear') state.mode = 'anonymous';
              }
              downloadSessions.set(scope, state);
              return {
                ...state,
                available: true,
                cancelled,
                custom_path: !!state.firefox_path,
                firefox_available: !!state.firefox_path,
              };
            }
            if (command === 'publisher_publication' && args?.command?.kind === 'paid_status') {
              return {
                settings: { version: 4, profiles: [] },
                paid_requests: [],
                draft: null,
                job: null,
                description: null,
              };
            }
            if (command === 'youtube_access' && snapshot.account.workspace_provider === 'youtube') {
              const input = args?.command;
              const member = test.youtubeAccount;
              switch (input?.action) {
                case 'configured':
                  return test.youtubeConfigured ?? true;
                case 'recover_login':
                  if (!options.damagedDevice) throw '未检测到损坏的设备凭据。';
                  options.damagedDevice = false;
                  test.youtubeAccount = {
                    access: 'other_device',
                    email: input.email,
                    recovery_code: '01234567ABCD',
                  };
                  return { ok: true };
                case 'status':
                  if (options.damagedDevice)
                    throw { code: 'device_recovery_required', error: '本机设备凭据无法读取。' };
                  if (!member || !input.access_only || member.access === 'other_device')
                    return structuredClone(member ?? null);
                  return member.access === 'pending'
                    ? {
                        access: member.access,
                        email: member.email,
                        review_contacts_revision: member.review_contacts_revision,
                      }
                    : { access: member.access, email: member.email };
                case 'entries': {
                  const entries = test.youtubeWorkspaceEntries?.[input.before ?? ''];
                  if (typeof entries === 'string') throw entries;
                  return entries ?? { currency: 'CNY', next_cursor: '', entries: [] };
                }
                case 'send_code': {
                  const response = test.youtubeCodeReply;
                  if (response && 'error' in response) throw response;
                  return response ?? { sent: true };
                }
                case 'login':
                  if (input.password === 'wrong-password') throw '邮箱或密码不正确。';
                  test.youtubeAccount = { access: 'activation', email: input.email ?? '' };
                  return { ok: true };
                case 'register':
                  if (input.code !== '123456') throw '验证码无效或已过期。';
                  test.youtubeAccount = {
                    access: 'pending',
                    email: input.email ?? '',
                    review_contacts_revision: '1',
                  };
                  return { ok: true };
                case 'reset':
                  if (input.code !== '123456') throw '验证码无效或已过期。';
                  return { done: true };
                case 'activate_card':
                  if (!member) throw '登录已过期，请重新登录。';
                  if (member.access === 'other_device') throw '卡密已绑定其他设备。';
                  if (input.code !== 'qa-fresh-card') throw '卡密无效。';
                  test.youtubeAccount = activatedAccount(member.email);
                  return { activated: true };
                case 'logout':
                  test.youtubeAccount = null;
                  return { ok: true };
                case 'change_password':
                  if (input.current !== 'correct-password') throw '当前密码不正确。';
                // Changing the password also revokes the other account sessions.
                case 'logout_others':
                  if (member?.access === 'active') {
                    member.sessions = member.sessions.filter((item) => item.current);
                  }
                  return { done: true };
              }
              throw Error(`Unmocked YouTube account action: ${input?.action}`);
            }
            if (command.startsWith('plugin:event|')) return 1;
            if (command === 'plugin:app|version') return '0.1.26';
            if (command === 'set_window_mode') return null;
            if (command === 'plugin:window|is_maximized') return false;
            if (command.startsWith('plugin:window|')) return null;
            if (command === 'save_theme' && args?.theme) {
              settings = { ...settings, theme: args.theme };
              return settings;
            }
            if (command === 'load_settings') return settings;
            if (command === 'publisher_update')
              return (
                window.__publisherTest?.softwareUpdate ?? {
                  phase: 'development',
                  admission: 'development',
                  error_code: null,
                  last_attempted: null,
                  current_version: '0.1.1',
                  target_version: null,
                  notes: '',
                  downloaded: 0,
                  total: null,
                  bytes_per_second: null,
                  remaining_seconds: null,
                  message: '开发构建通过源码更新，安装版支持在线升级。',
                  last_checked: null,
                }
              );
            if (command === 'publisher_snapshot') {
              if (window.__publisherTest?.failSnapshot)
                throw { code: 'operation_failed', message: '状态读取暂时失败，请重试。' };
              if (
                snapshot.account.workspace_provider === 'youtube' &&
                snapshot.account.logged_in &&
                Date.now() - youtubeVerifiedAt >= 45_000
              ) {
                youtubeVerifiedAt = Date.now();
                // The native publisher drops its workspace grant on a failed recheck.
                if (test.youtubeAccount?.access !== 'active') {
                  Object.assign(snapshot.account, {
                    profile_key: null,
                    session_scope: null,
                    logged_in: false,
                    online: false,
                    account: null,
                    access: null,
                    expires_at: null,
                  });
                  snapshot.workspace_ready = false;
                }
              }
              if (snapshot.workspace_ready) {
                snapshot.background_work.tasks =
                  snapshot.active !== null ||
                  snapshot.jobs.some((job) => ['running', 'waiting', 'queued'].includes(job.state));
                snapshot.background_work.branding =
                  snapshot.settings?.channel_branding?.state === 'running' &&
                  (test.brandingLive ?? true);
              }
              return structuredClone(snapshot);
            }
            if (command === 'platform_refresh' && snapshot.account.workspace_provider === 'youtube')
              return snapshot.account;
            if (command === 'youtube_workspace_login') {
              const member = test.youtubeAccount;
              if (member?.access !== 'active') throw '本机尚未取得发布授权。';
              youtubeVerifiedAt = Date.now();
              Object.assign(snapshot.account, {
                profile_key: 'youtube-test-profile',
                session_scope: 'youtube-test-scope',
                logged_in: true,
                has_saved_session: true,
                online: true,
                account: { id: member.member_id, email: member.email },
                access: { state: 'active', expiresAt: null, operatorExempt: false, canStart: true },
              });
              snapshot.workspace_ready = true;
              return snapshot.account;
            }
            if (command === 'preview') return null;
            if (command === 'pause') {
              if (window.__publisherTest?.failCancellation)
                throw { code: 'operation_failed', message: '暂停请求未完成，请重试。' };
              snapshot.active = null;
              snapshot.background_work.tasks = false;
              for (const job of snapshot.jobs) {
                if (['running', 'waiting', 'queued'].includes(job.state)) job.state = 'paused';
              }
              return null;
            }
            if (command === 'publisher_check_ai_service' && snapshot.settings) {
              snapshot.settings.ai_health = {
                checked_at: Date.now() / 1000,
                signature: ['synthetic-health'],
                state: 'degraded',
                text: { ok: true, message: '文字模型可用' },
                image: { ok: false, message: '图片模型权限不足' },
              };
              return snapshot.settings.ai_health;
            }
            if (command === 'preview_branding')
              return 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==';
            if (command === 'generate_branding' && args?.name && snapshot.settings) {
              await new Promise((resolve) => setTimeout(resolve, 250));
              if (args.name === 'failure')
                throw { code: 'validation', message: '图片服务暂不可用，请检查连接。' };
              snapshot.settings.channel_branding = {
                id: 'synthetic-brand',
                name: args.name.trim(),
                style: args.style?.trim() ?? '',
                output_dir: 'C:\\synthetic',
                requests: {},
                state: 'running',
                asset: args.asset ?? '',
                active_asset: 'avatar',
                started_at: Date.now() / 1000,
                message: '正在生成频道头像',
                avatar_path: '',
                banner_path: '',
                banner_needs_refresh: false,
              };
              return null;
            }
            if (command === 'cancel_branding') {
              if (window.__publisherTest?.failCancellation)
                throw { code: 'operation_failed', message: '停止请求未完成，请重试。' };
              snapshot.background_work.branding = false;
              if (snapshot.settings?.channel_branding) {
                snapshot.settings.channel_branding.state = 'paused';
                snapshot.settings.channel_branding.message =
                  '已停止本机等待，已有素材保留。服务端可能仍在完成，继续时沿用请求编号。';
              }
              return null;
            }
            if (command === 'open_branding_folder' || command === 'open_channel_branding')
              return null;
            if (command === 'archive_jobs' && args?.ids) {
              const jobs = args.ids.map((id) => snapshot.jobs.find((job) => job.id === id));
              if (jobs.some((job) => !job || ['queued', 'running', 'waiting'].includes(job.state)))
                throw { code: 'archive_locked', message: '请先暂停任务并核对上传结果，再归档。' };
              for (const job of jobs) if (job) job.archived = args.archived === true;
              return jobs.length;
            }
            if (command === 'save_branding_draft' && snapshot.settings) {
              snapshot.settings.channel_branding = {
                ...(snapshot.settings.channel_branding ?? {
                  id: 'synthetic-brand',
                  output_dir: 'C:\\synthetic',
                  requests: {},
                  state: 'draft',
                  asset: '',
                  active_asset: '',
                  started_at: 0,
                  message: '',
                  avatar_path: '',
                  banner_path: '',
                  banner_needs_refresh: false,
                }),
                name: args?.name?.trim() ?? '',
                style: args?.style?.trim() ?? '',
              };
              return null;
            }
            if (command === 'save_job' && args?.edit) {
              if (window.__publisherTest?.failJobSave)
                throw { code: 'storage', message: '任务保存失败，请重试。' };
              const job = snapshot.jobs.find((job) => job.id === args.id);
              if (!job) throw { code: 'job_missing', message: '任务不存在。' };
              Object.assign(job, args.edit);
              return Object.fromEntries(
                Object.entries(job).filter(
                  ([key]) =>
                    ![
                      'upload_locked',
                      'process',
                      'video_available',
                      'cover_available',
                      'text_approval_valid',
                    ].includes(key),
                ),
              );
            }
            if (command === 'run_batch' && args?.ids) {
              if (snapshot.jobs.some((job) => args.ids?.includes(job.id) && !job.reviewed))
                throw {
                  code: 'validation',
                  message: '请确认内容授权，并检查标题、简介及封面后勾选「已检查，可上传」。',
                };
              return args.ids.length;
            }
            if (command === 'preview_task_publish') {
              if (test.delayPreflight)
                await new Promise<void>((resolve) => {
                  test.releasePreflight = resolve;
                });
              if (test.preflight?.ready === false) return test.preflight;
              const job = snapshot.jobs.find((item) => item.id === args?.id);
              if (!job) throw Error('任务不存在');
              if (args?.sessionScope !== snapshot.account.session_scope)
                return {
                  ready: false,
                  blocker: {
                    code: 'session_changed',
                    target: 'account',
                    message: '登录状态已变化，请重新检查。',
                  },
                };
              if (!job.audience)
                return {
                  ready: false,
                  blocker: {
                    code: 'audience_required',
                    target: 'publish',
                    message: '请先采用当前绑定频道的儿童内容设置。',
                  },
                };
              if (job.video_available === false && !job.youtube_id)
                return {
                  ready: false,
                  blocker: {
                    code: 'publish_validation',
                    target: 'content',
                    message: '本地视频尚未就绪，请先补齐。',
                  },
                };
              const rawJob = Object.fromEntries(
                Object.entries(job).filter(
                  ([key]) =>
                    ![
                      'upload_locked',
                      'process',
                      'video_available',
                      'cover_available',
                      'text_approval_valid',
                    ].includes(key),
                ),
              );
              return {
                ready: true,
                job: rawJob,
                rendered_description: job.hashtags?.length
                  ? [job.description.trim(), job.hashtags.map((tag) => '#' + tag).join(' ')]
                      .filter(Boolean)
                      .join('\n\n')
                  : job.description,
                cover_data_url:
                  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==',
                guard: {
                  job_id: job.id,
                  google_account_id: job.google_account_id,
                  channel_id: job.channel_id,
                  audience: job.audience,
                  visibility: job.visibility,
                  draft_id: job.publication?.draft_id ?? null,
                  draft_revision: job.publication?.revision ?? null,
                  text_digest: '1'.repeat(64),
                  cover_digest: '2'.repeat(64),
                  state_digest: '3'.repeat(64),
                },
              };
            }
            if (command === 'publish_manual_tasks') {
              if (test.delayPreflight)
                await new Promise<void>((resolve) => {
                  test.releasePreflight = resolve;
                });
              if (args?.sessionScope !== snapshot.account.session_scope)
                throw { code: 'session_changed', message: '登录状态已变化，请重新检查。' };
              if (test.preflight?.ready === false) throw test.preflight.blocker;
              const ids = args?.ids ?? [];
              if (!ids.length || ids.length > 50 || new Set(ids).size !== ids.length)
                throw { code: 'invalid_batch', message: '每批请选择 1 至 50 个不同任务。' };
              const plan = ids.map((id) => {
                const job = snapshot.jobs.find((item) => item.id === id);
                if (
                  !job ||
                  job.archived ||
                  job.demo ||
                  job.batch_owned ||
                  ['queued', 'running', 'waiting', 'done'].includes(job.state)
                )
                  throw {
                    code: 'job_unavailable',
                    message: '该任务已归档、正在执行或无法再次发布。',
                  };
                if (!job.audience)
                  throw {
                    code: 'audience_required',
                    message: '请先采用当前绑定频道的儿童内容设置。',
                  };
                const upload =
                  job.upload_locked ||
                  Boolean(job.youtube_id) ||
                  ((job.video_available ?? Boolean(job.video_path)) &&
                    (job.cover_available ?? Boolean(job.cover_path)) &&
                    !!job.title.trim() &&
                    !!job.description.trim());
                if (!upload && !job.resource)
                  throw { code: 'publish_validation', message: '本地视频尚未就绪，请先补齐。' };
                return { job, upload };
              });
              for (const { job, upload } of plan) {
                job.rights = true;
                job.reviewed = upload;
                job.state = 'queued';
                job.action = upload ? 'upload' : 'resource_publish';
                if (!upload) job.material_mode = 'ai_regenerate';
                job.publish_enqueue_nonce = crypto.randomUUID().replaceAll('-', '');
              }
              return plan.length;
            }
            if (command === 'confirm_task_publish') {
              const jobs = (args?.jobs ?? []).map((guard) =>
                snapshot.jobs.find((item) => item.id === guard.job_id),
              );
              if (
                args?.sessionScope !== snapshot.account.session_scope ||
                !jobs.length ||
                jobs.some((job) => !job || job.state === 'queued')
              )
                throw { code: 'publish_changed', message: '任务已变化，请重新核对。' };
              for (const job of jobs) {
                if (!job) throw Error('任务不存在');
                job.rights = true;
                job.reviewed = true;
                job.state = 'queued';
                job.action = 'upload';
                job.publish_enqueue_nonce = crypto.randomUUID().replaceAll('-', '');
              }
              return jobs.length;
            }
            if (command === 'publisher_publish_preflight') {
              if (window.__publisherTest?.delayPreflight)
                await new Promise<void>((resolve) => {
                  if (window.__publisherTest) window.__publisherTest.releasePreflight = resolve;
                });
              return window.__publisherTest?.preflight ?? { ready: true, blocker: null };
            }
            if (command === 'run_job') return 1;
            if (command === 'inspect_recovery')
              return {
                ticket: 'synthetic-ticket',
                video_id: 'ABCDEFGHIJK',
                title: '第一部作品',
                channel_id: 'UC-one',
                visibility: 'private',
                duration: 'PT1M',
              };
            if (command === 'bind_recovery')
              throw {
                code: 'validation',
                message: '该视频标题与上传任务不一致，不能自动绑定。请先在 Studio 核对。',
              };
            if (command === 'reset_upload')
              throw {
                code: 'validation',
                message: '原上传会话仍存在或状态无法确认，请使用继续上传，不能重新创建。',
              };
            if (command === 'save_google_client' && snapshot.settings && args?.clientId) {
              if (window.__publisherTest?.delayGoogleSave) {
                await new Promise<void>((resolve) => {
                  if (window.__publisherTest) window.__publisherTest.releaseGoogleSave = resolve;
                });
              } else await new Promise((resolve) => setTimeout(resolve, 200));
              if (window.__publisherTest?.failGoogleSave)
                throw { code: 'storage_failure', message: '应用配置未保存，请重试。' };
              if (!snapshot.google_applications.some((app) => app.client_id === args.clientId))
                snapshot.google_applications.push({
                  client_id: args.clientId.trim(),
                  label: '合成 Google 应用',
                  updated_at: 1,
                });
              snapshot.settings.selected_google_application = args.clientId.trim();
              snapshot.has_google_client = true;
              if (snapshot.google_setup) snapshot.google_setup.state = 'cancelled';
              return null;
            }
            if (command === 'select_google_application' && snapshot.settings && args?.clientId) {
              if (!snapshot.google_applications.some((app) => app.client_id === args.clientId))
                throw { code: 'google_application_missing', message: '当前软件账号未保存该应用。' };
              snapshot.settings.selected_google_application = args.clientId;
              if (snapshot.google_setup) snapshot.google_setup.state = 'cancelled';
              return null;
            }
            if (command === 'configure_google' && snapshot.settings) {
              if (window.__publisherTest?.googleImport !== 'success') return false;
              const id = 'imported.apps.googleusercontent.com';
              snapshot.google_applications.push({
                client_id: id,
                label: '合成导入应用',
                updated_at: 1,
              });
              snapshot.settings.selected_google_application = id;
              snapshot.has_google_client = true;
              if (snapshot.google_setup) snapshot.google_setup.state = 'cancelled';
              return true;
            }
            if (command === 'open_google_step' || command === 'open_google_guide') return null;
            if (command === 'start_google_setup') {
              snapshot.google_setup = {
                state: 'waiting',
                message: '等待本次下载的配置。',
                seconds_left: 900,
                attempt_id: null,
                request_id: (++googleRequest).toString(16).padStart(32, '0'),
              };
              return snapshot.google_setup;
            }
            if (command === 'cancel_google_setup') {
              if (
                snapshot.google_setup &&
                (!args?.request || snapshot.google_setup.request_id === args.request)
              )
                snapshot.google_setup.state = 'cancelled';
              return (
                snapshot.google_setup ?? {
                  state: 'cancelled',
                  message: '已取消接回',
                  seconds_left: 0,
                  attempt_id: null,
                  request_id: null,
                }
              );
            }
            if (
              command === 'connect_google' &&
              snapshot.google_authorization &&
              snapshot.settings
            ) {
              if (snapshot.google_authorization.waiting) return snapshot.google_authorization;
              if (
                !args?.account &&
                (!args?.application ||
                  args.application !== snapshot.settings.selected_google_application)
              )
                throw {
                  code: 'google_application_choice_required',
                  message: '请明确选择本次应用。',
                };
              snapshot.google_authorization = {
                waiting: true,
                phase: 'waiting',
                expires_at: Date.now() / 1000 + 1800,
                attempt_id: (++googleAttempt).toString(16).padStart(32, '0'),
                result: null,
                failure: null,
              };
              if (window.__publisherTest)
                window.__publisherTest.googleBrowserOpens =
                  (window.__publisherTest.googleBrowserOpens ?? 0) + 1;
              return snapshot.google_authorization;
            }
            if (command === 'reopen_google_authorization') {
              if (window.__publisherTest)
                window.__publisherTest.googleBrowserOpens =
                  (window.__publisherTest.googleBrowserOpens ?? 0) + 1;
              return null;
            }
            if (command === 'cancel_google_authorization' && snapshot.google_authorization) {
              if (args?.attempt && snapshot.google_authorization.attempt_id !== args.attempt)
                return false;
              if (!snapshot.google_authorization.waiting) return false;
              const attempt = snapshot.google_authorization.attempt_id;
              snapshot.google_authorization.waiting = false;
              snapshot.google_authorization.attempt_id = null;
              snapshot.google_authorization.result = attempt
                ? { state: 'cancelled', attempt_id: attempt }
                : null;
              return true;
            }
            if (command === 'select_channel' && args?.channel && snapshot.settings) {
              snapshot.settings.selected_channel = args.channel;
              snapshot.settings.selected_google_account = args.account ?? '';
              return null;
            }
            if (command === 'rename_google' && snapshot.settings) {
              await new Promise((resolve) => setTimeout(resolve, 250));
              if (args?.label === 'failure')
                throw { code: 'storage', message: '账号备注未保存，请重试。' };
              const account = snapshot.settings.google_accounts.find(
                (account) => account.id === args?.account,
              );
              if (account && args?.label) account.label = args.label;
              return null;
            }
            if (command === 'disconnect_google')
              return '已清除本机授权。Google 端撤销未确认；可在 Google 账号权限页面管理。';
            if (command === 'sync_google_status' && snapshot.settings) {
              const control = window.__publisherTest;
              if (control?.delayStatusSync)
                await new Promise<void>((resolve) => {
                  control.releaseStatusSync = resolve;
                });
              if (control?.failStatusSync)
                throw { code: 'operation_failed', message: '同步请求未完成，请重试。' };
              if (typeof args?.enabled === 'boolean')
                snapshot.settings.google_status_sync = args.enabled;
              snapshot.settings.google_status_notice = snapshot.settings.google_status_sync
                ? '当前 AI 服务不支持发布状态同步；Google 账号仍可在本机正常使用。'
                : '已停止状态同步。管理台旧记录清除未确认，最多保留 30 天后失效；本机不会再发送状态。';
              return snapshot.settings.google_status_notice;
            }
            if (command === 'check_services' && snapshot.settings) {
              snapshot.settings.diagnostics = {
                checked_at: Date.now() / 1000,
                checks: [
                  { name: '文字服务', ok: true, message: '授权有效，当前文字模型可用。' },
                  {
                    name: '图片服务',
                    ok: true,
                    message: '统一 AI 服务已连接，图片模型可见；实际生图与额度仍需首张图片验证。',
                  },
                  { name: 'YouTube 频道', ok: false, message: '发行方尚未配置 Google 应用。' },
                  { name: '保存位置', ok: true, message: 'C:\\synthetic' },
                ],
                text_models: ['synthetic-text'],
                image_models: ['synthetic-image'],
              };
              return snapshot.settings.diagnostics;
            }
            if (command === 'publisher_publication' && args?.command?.kind === 'read') {
              return { settings: channelProfiles, draft: null, job: null, description: null };
            }
            if (
              command === 'publisher_automation' &&
              args?.command?.kind === 'save_strategy' &&
              snapshot.settings &&
              snapshot.automation
            ) {
              const { revision, profile, config, scope } = args.command;
              const target = config?.channels[0];
              if (
                !profile ||
                revision === undefined ||
                !config ||
                !target?.theater ||
                !target.audience ||
                scope !== snapshot.account.session_scope
              )
                throw Error('Invalid channel strategy');
              const channel_id = target.channel_id;
              const key = target.theater === 'en' ? 'theater:en:' + channel_id : channel_id;
              const current = channelProfiles.profiles.find((p) => p.scope === key);
              if ((current?.revision ?? 0) !== revision) throw Error('Stale profile revision');
              channelProfiles.profiles = channelProfiles.profiles.filter((p) => p.scope !== key);
              channelProfiles.profiles.push({ scope: key, revision: revision + 1, profile });
              snapshot.settings.channel_theater = { channel_id, theater: target.theater };
              snapshot.settings.channel_audience = { channel_id, audience: target.audience };
              snapshot.automation.config = config;
              return {
                automation: snapshot.automation,
                job_id: null,
                publication_settings: structuredClone(channelProfiles),
              };
            }
            if (command === 'publisher_publication' && args?.command?.kind === 'save') {
              const { scope, revision, profile } = args.command;
              if (scope === undefined || revision === undefined || !profile)
                throw Error('Profile missing');
              const saved = channelProfiles.profiles.find((record) => record.scope === scope);
              if ((saved?.revision ?? 0) !== revision) throw Error('Stale profile revision');
              channelProfiles.profiles = channelProfiles.profiles.filter(
                (record) => record.scope !== scope,
              );
              channelProfiles.profiles.push({ scope, revision: revision + 1, profile });
              return { settings: channelProfiles, draft: null, job: null, description: null };
            }
            if (
              command === 'publisher_automation' &&
              args?.command?.kind === 'save' &&
              args.command.config &&
              snapshot.automation
            ) {
              snapshot.automation.config = args.command.config;
              return { automation: snapshot.automation, job_id: null };
            }
            if (command === 'publisher_save_services' && args?.fields && snapshot.settings) {
              if (args.fields.text_provider === 'local')
                throw {
                  code: 'local_provider_restricted',
                  message: '软件账号模式请连接自己的 AI 服务，避免共用本机其他账号的个人订阅。',
                };
              if (args.fields.text_model === 'failure')
                throw { code: 'invalid_model', message: '所选模型不可用，请检查配置。' };
              Object.assign(snapshot.settings, args.fields);
              snapshot.has_api_key ||= Boolean(args.apiKey);
              return snapshot.settings;
            }
            if (command === 'publisher_clear_api_key') {
              snapshot.has_api_key = false;
              return null;
            }
            if (command === 'open_local_ai')
              throw {
                code: 'personal_ai_not_shared',
                message:
                  '软件账号模式请连接自己的 AI 服务；本机个人订阅授权不能在不同软件账号间共用。',
              };
            if (command === 'open_youtube' || command === 'open_source_verification') return null;
            if (command === 'publisher_import_ai_connection') {
              const bridge = window.__publisherTest;
              if (bridge?.delayAiImport) {
                await new Promise<void>((resolve) => {
                  bridge.releaseAiImport = resolve;
                });
                delete bridge.releaseAiImport;
              } else await new Promise((resolve) => setTimeout(resolve, 250));
              if (args?.configuration?.includes('accepted.example.test') && snapshot.settings) {
                Object.assign(snapshot.settings, {
                  text_provider: 'api',
                  ai_base_url: 'https://accepted.example.test/v1',
                  text_model: 'writer-v1',
                  image_model: 'poster-v1',
                });
                snapshot.has_api_key = true;
                return {
                  text_provider: 'api',
                  ai_base_url: snapshot.settings.ai_base_url,
                  text_model: snapshot.settings.text_model,
                  image_model: snapshot.settings.image_model,
                  text_models: ['writer-v1'],
                  image_models: ['poster-v1'],
                };
              }
              throw { code: 'gateway_contract', message: '这个地址未返回搬运软件所需的模型能力。' };
            }
            if (command === 'platform_login') {
              if (options.loginSucceeds && signedInSnapshot.account.logged_in) {
                Object.assign(snapshot, structuredClone(signedInSnapshot));
                return snapshot.account;
              }
              throw { code: 'LOGIN_INVALID', message: '邮箱或密码不正确。' };
            }
            if (command === 'platform_import_license') {
              if (window.__publisherTest?.failLicenseImport)
                throw { code: 'LICENSE_FILE_INVALID', message: '授权文件无效，请重新选择。' };
              snapshot.account.access = {
                state: 'active',
                expiresAt: '2099-01-01T00:00:00Z',
                operatorExempt: false,
                canStart: true,
              };
              snapshot.account.message = '授权文件已激活，发布权限已更新。';
              return snapshot.account;
            }
            if (command === 'platform_license_status')
              return {
                accountId: snapshot.account.account?.id ?? 'synthetic-owner',
                sessionId: 'synthetic-session',
                reason: snapshot.account.access?.canStart
                  ? 'available'
                  : snapshot.account.access?.state === 'active'
                    ? 'device_mismatch'
                    : 'registered',
                expiresAt: snapshot.account.access?.expiresAt ?? null,
                recoveryAvailable: snapshot.account.access?.state === 'active',
              };
            if (command === 'platform_recovery_code')
              return {
                revision: 'a'.repeat(64),
                expiresAt: '2099-01-01T00:00:00Z',
                delivery: 'email',
                retryAfterSeconds: 60,
              };
            if (command === 'platform_recovery_confirm') {
              if (window.__publisherTest?.delayRecovery)
                await new Promise<void>((resolve) => {
                  if (window.__publisherTest) window.__publisherTest.releaseRecovery = resolve;
                });
              if (window.__publisherTest?.failRecovery)
                throw {
                  code: 'license_recovery_unconfirmed',
                  message: '恢复结果尚未确认，请保留当前表单再次核对。',
                };
              const complete = !window.__publisherTest?.recoveryLoginIncomplete;
              if (complete && snapshot.account.access) snapshot.account.access.canStart = true;
              return {
                loggedIn: complete,
                expiresAt: '2099-01-01T00:00:00Z',
                message: complete
                  ? '原授权已恢复至此设备，原到期时间保持不变。'
                  : '授权已恢复，但本机登录尚未完成。请正常登录或刷新账号状态。',
              };
            }
            if (command === 'platform_logout') {
              snapshot.account = {
                ...snapshot.account,
                logged_in: false,
                has_saved_session: false,
                online: false,
                account: null,
                profile_key: null,
                access: null,
                message: '已退出账号。',
              };
              snapshot.workspace_ready = false;
              snapshot.background_work = { tasks: false, branding: false };
              snapshot.settings = null;
              snapshot.jobs = [];
              return { local_cleared: true, remote_revoked: true, message: '已退出账号。' };
            }
            if (command === 'claim_legacy_folder') return null;
            if (command === 'claim_legacy')
              throw {
                code: 'legacy_changed',
                message: '历史数据在认领过程中发生变化，请核对后继续；原记录保留。',
              };
            if (command === 'save_settings' && args?.settings) {
              if (args.settings.workspaceName === '模拟失败')
                throw {
                  code: 'SETTINGS_SAVE_FAILED',
                  message: 'private diagnostic should not be rendered',
                };
              await new Promise((resolve) => setTimeout(resolve, 120));
              settings = args.settings;
              return settings;
            }
            throw { code: 'UNKNOWN' };
          },
        },
      });
    },
    { initial: snapshot, options },
  );
}
