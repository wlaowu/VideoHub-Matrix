import { useEffect, useState } from 'react';
import type { PublisherSnapshot } from '../../../../contracts/publisher';

export type NotificationTarget = {
  page: 'workspace' | 'channels' | 'services' | 'account';
  jobId?: string;
};
type Message = {
  id: string;
  kind: 'alert' | 'result';
  tone: 'warning' | 'error' | 'success';
  title: string;
  detail: string;
  target?: NotificationTarget;
  read: boolean;
};
type Observed = {
  profile: string | null;
  ready: boolean;
  jobs: Map<string, string>;
  messages: Message[];
};

function alerts(snapshot: PublisherSnapshot | null, readError: string): Message[] {
  const items: Message[] = [];
  const add = (message: Omit<Message, 'kind' | 'read'>) =>
    items.push({ ...message, kind: 'alert', read: false });
  if (readError)
    add({
      id: 'read',
      tone: 'warning',
      title: '状态暂时无法更新',
      detail: '当前内容和修改已保留，请在页面中重试读取状态。',
    });
  if (!snapshot) return items;
  if (!snapshot.workspace_ready || !snapshot.account.profile_key)
    add({
      id: 'workspace',
      tone: 'warning',
      title: '工作区暂不可用',
      detail: '请查看账号与授权，确认当前账号和工作区状态。',
      target: { page: 'account' },
    });
  if (snapshot.account.access && !snapshot.account.access.canStart)
    add({
      id: 'access',
      tone: 'warning',
      title: '发布权限未开通或已到期',
      detail: '请在账号与授权中核对发布权限。',
      target: { page: 'account' },
    });
  if (snapshot.execution_error)
    add({
      id: `execution:${snapshot.execution_error.code}`,
      tone: 'error',
      title: '任务状态保存异常',
      detail: '请保留素材，安全停止后重新打开应用，核对已完成的步骤。',
      target: { page: 'workspace' },
    });
  if (snapshot.background_error)
    add({
      id: `background:${snapshot.background_error.code}`,
      tone: 'error',
      title: '服务检测异常',
      detail:
        snapshot.account.workspace_provider === 'youtube'
          ? '请在「服务连接」中检测。'
          : '请前往服务连接，手动检测并核对结果。',
      target: { page: 'services' },
    });
  if (!snapshot.workspace_ready || !snapshot.account.profile_key) return items;
  const pendingFeatures = snapshot.workspace_ready
    ? [
        ...(!snapshot.workspace_features.includes('archive_jobs') ? ['任务归档'] : []),
        ...(!snapshot.workspace_features.includes('branding_drafts') ? ['频道形象草稿保存'] : []),
      ]
    : [];
  if (pendingFeatures.length > 0)
    add({
      id: 'features',
      tone: 'warning',
      title: '部分功能待启用',
      detail: `任务安全停止后，关闭并重新打开应用，即可启用${pendingFeatures.join('、')}。`,
    });
  for (const job of snapshot.jobs) {
    if (job.archived || job.state !== 'error') continue;
    add({
      id: `job-error:${job.id}:${job.run_started_at}`,
      tone: 'error',
      title:
        snapshot.automation?.source_access?.pinned === job.id &&
        snapshot.automation.source_access.streak === 3 &&
        snapshot.automation.batch?.state === 'paused'
          ? '连续 3 条片源访问受限，批次已暂停'
          : '任务处理未完成',
      detail: job.name,
      target: { page: 'workspace', jobId: job.id },
    });
  }
  for (const account of snapshot.settings?.google_accounts ?? []) {
    if (account.state !== 'expired') continue;
    add({
      id: `google:${account.id}`,
      tone: 'warning',
      title: 'Google 授权已失效',
      detail: `${account.label || 'Google 账号'}需要重新授权，已有任务保留原账号绑定。`,
      target: { page: 'channels' },
    });
  }
  return items;
}

export function useWorkspaceNotifications(snapshot: PublisherSnapshot | null, readError: string) {
  const profile = snapshot?.account.profile_key ?? null;
  const ready = snapshot?.workspace_ready === true && profile !== null;
  const [saved, setSaved] = useState<Observed>({
    profile: null,
    ready: false,
    jobs: new Map(),
    messages: [],
  });
  useEffect(() => {
    setSaved((previous) => {
      const current: Observed =
        previous.profile === profile && previous.ready === ready
          ? previous
          : { profile, ready, jobs: new Map(), messages: [] };
      const currentAlerts = alerts(snapshot, readError).map((message) => ({
        ...message,
        read: current.messages.find((item) => item.id === message.id)?.read ?? false,
      }));
      if (!ready) return { profile, ready, jobs: new Map(), messages: currentAlerts };
      const jobs = new Map<string, string>();
      const results: Message[] = [];
      for (const job of snapshot?.jobs ?? []) {
        const signature = `${job.state}:${job.run_started_at}`;
        jobs.set(job.id, signature);
        // Loading historical or newly imported jobs is not a completion event.
        if (
          job.demo ||
          job.archived ||
          !current.jobs.has(job.id) ||
          current.jobs.get(job.id) === signature
        )
          continue;
        if (job.state !== 'ready' && job.state !== 'done') continue;
        results.push({
          id: `result:${job.id}:${signature}`,
          kind: 'result',
          tone: 'success',
          title: job.state === 'done' ? '视频发布完成' : '任务处理完成',
          detail: job.name,
          target: { page: 'workspace', jobId: job.id },
          read: false,
        });
      }
      const recent = new Map<string, Message>();
      for (const message of [
        ...results,
        ...current.messages.filter((item) => item.kind === 'result'),
      ])
        if (!recent.has(message.id)) recent.set(message.id, message);
      return {
        profile,
        ready,
        jobs,
        messages: [...currentAlerts, ...[...recent.values()].slice(0, 30)],
      };
    });
  }, [snapshot, readError, profile, ready]);
  const messages = saved.profile === profile && saved.ready === ready ? saved.messages : [];
  const markRead = (id?: string) =>
    setSaved((current) =>
      current.profile !== profile || current.ready !== ready
        ? current
        : {
            ...current,
            messages: current.messages.map((message) =>
              !id || message.id === id ? { ...message, read: true } : message,
            ),
          },
    );
  return { messages, unread: messages.filter((message) => !message.read).length, markRead };
}
