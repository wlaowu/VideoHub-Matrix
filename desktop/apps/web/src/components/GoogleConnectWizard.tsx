import { useEffect, useId, useRef } from 'react';
import { ArrowLeft, Check, Download, ExternalLink, KeyRound, ShieldCheck } from 'lucide-react';
import type { PublisherSnapshot } from '../../../../contracts/publisher';
import { publisherApi } from '../api/publisher';
import type { PublisherState } from '../hooks/usePublisher';
import { useGoogleConnect, type GoogleConnectInitial } from '../hooks/useGoogleConnect';
import { ConfirmationDialog } from './ConfirmationDialog';
import { Button, CheckboxInput, PasswordField, Select, TextField } from './ui';
import '../styles/google-connect.css';

const guidedTitles = [
  '选择接入方式',
  '账号与 Cloud 项目',
  '启用视频数据服务',
  '填写应用信息',
  '添加测试用户',
  '创建桌面客户端',
  '接收应用配置',
  '授权账号与频道',
  '核对本次连接',
];
const cloudSteps = {
  2: {
    route: 'api',
    title: '启用视频数据服务（v3）',
    text: '通过当前项目配置入口打开视频数据服务页面，确认启用 v3 接口。此步骤由你本人在 Google Cloud 完成。',
    check: '我已在当前项目启用视频数据服务',
  },
  3: {
    route: 'branding',
    title: '设置应用信息与权限范围',
    text: '填写应用名称、支持邮箱和联系信息；面向组织外账号时选择适用的外部用户类型。请按 Google 页面要求配置以下权限。',
    check: '我已填写应用信息，并核对所需权限范围',
  },
  4: {
    route: 'audience',
    title: '把准备授权的邮箱加入测试用户',
    text: '如果应用处于测试状态，请加入本次准备授权的 Google 邮箱。Cloud 项目成员、应用创建者均不自动等于测试用户。',
    check: '我已核对发布状态，并加入需要授权的测试用户',
  },
} as const;

export function GoogleConnectWizard({
  snapshot,
  state,
  initial,
  onClose,
}: {
  snapshot: PublisherSnapshot;
  state: PublisherState;
  initial: GoogleConnectInitial;
  onClose: () => void;
}) {
  const flow = useGoogleConnect(snapshot, state, initial, onClose);
  const youtube = snapshot.account.workspace_provider === 'youtube';
  const titles = youtube
    ? guidedTitles.map((title, index) => (index === 6 ? '填写应用配置' : title))
    : guidedTitles;
  const heading = useRef<HTMLHeadingElement>(null);
  const form = useId();
  useEffect(() => {
    const frame = requestAnimationFrame(() => heading.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [flow.step]);
  const cloud =
    flow.step === 2
      ? cloudSteps[2]
      : flow.step === 3
        ? cloudSteps[3]
        : flow.step === 4
          ? cloudSteps[4]
          : null;
  const setup = flow.requestId && flow.setup?.request_id === flow.requestId ? flow.setup : null;
  const active = flow.auth?.attempt_id === flow.attemptId && flow.auth?.waiting;
  const labels: Record<number, string> = {
    0: '使用所选应用授权',
    1: '下一步',
    2: '下一步',
    3: '下一步',
    4: '下一步',
    5: youtube ? '下一步：填写 ID 和密钥' : '打开客户端页并等待下载',
    6: flow.manual ? '保存并继续授权' : '等待配置',
    7: flow.result?.state === 'error' ? '重新授权' : '等待授权完成',
    8: '完成，返回发布频道',
  };
  const submit = () => void flow.advance();
  return (
    <ConfirmationDialog
      title="添加 Google 账号"
      icon={<KeyRound size={20} aria-hidden="true" />}
      busy={state.busy}
      className="google-connect-dialog"
      confirm={submit}
      cancel={() => void flow.close()}
      cancelLabel={flow.step === 8 ? '关闭' : '取消'}
      confirmLabel={labels[flow.step]}
      confirmDisabled={flow.nextDisabled}
      formId={flow.step === 1 || (flow.step === 6 && flow.manual) ? form : undefined}
      extraActions={
        flow.step > 0 && flow.step < 7 ? (
          <Button disabled={state.busy} onClick={() => void flow.back()}>
            <ArrowLeft size={15} aria-hidden="true" />
            返回
          </Button>
        ) : undefined
      }
    >
      <div className="google-wizard-layout">
        <ol className="google-wizard-steps" aria-label="Google 接入步骤">
          {titles.map((title, index) => {
            const confirmed =
              (index === 0 && flow.step > 0) ||
              (index >= 1 && index <= 4 && flow.checks[index]) ||
              (index === 6 && flow.step > 6) ||
              (index === 7 && Boolean(flow.connected));
            return (
              <li
                key={title}
                aria-current={index === flow.step ? 'step' : undefined}
                className={confirmed ? 'is-past' : ''}
              >
                <span aria-hidden="true">{confirmed ? <Check size={13} /> : index + 1}</span>
                <span>{title}</span>
              </li>
            );
          })}
        </ol>
        <div className="google-wizard-body">
          <p className="google-step-count">
            步骤 {flow.step + 1} / {titles.length}
          </p>
          <h3 ref={heading} tabIndex={-1}>
            {titles[flow.step]}
          </h3>
          {(state.error || flow.validation || state.readError) && (
            <p className="error" role="alert">
              {flow.validation || state.error || state.readError}
            </p>
          )}
          {flow.step === 0 && (
            <>
              <p>
                软件账号、Google 应用和发布频道身份分别管理。先明确选择本次使用的应用，再到 Google
                官方页面授权。当前工作区仅支持一个发布账号和一个发布频道。
              </p>
              <Select
                label="本机保存的 Google 应用"
                value={flow.application}
                disabled={state.busy}
                onValueChange={(selectedValue) => {
                  flow.edit();
                  flow.setApplication(selectedValue);
                }}
                hint="列表仅来自当前软件账号的本机应用库，不会自动查询 Google 账号下的全部 Cloud 应用。"
              >
                <option value="">
                  {snapshot.google_applications.length
                    ? '请选择本次使用的应用'
                    : '本机尚未保存应用'}
                </option>
                {snapshot.google_applications.map((app) => (
                  <option key={app.client_id} value={app.client_id}>
                    {app.label} · {app.client_id}
                  </option>
                ))}
              </Select>
              <div className="google-choice-actions">
                <Button
                  disabled={state.busy}
                  onClick={() => {
                    flow.edit();
                    flow.setStep(1);
                  }}
                >
                  还没有应用，开始配置
                </Button>
                <Button disabled={state.busy} onClick={() => void flow.importConfiguration()}>
                  <Download size={15} aria-hidden="true" />
                  {youtube ? '导入 JSON 并授权' : '导入桌面应用 JSON'}
                </Button>
                <Button disabled={state.busy} onClick={() => void flow.manualEntry()}>
                  手动填写 ID 与密钥
                </Button>
              </div>
              <p className="hint">
                同一应用可供已获准的多个账号授权；添加 Google 账号不等于必须新建 Cloud 项目。
              </p>
              <Button
                disabled={state.busy}
                onClick={() => void state.perform(publisherApi.openGoogleGuide)}
              >
                <ExternalLink size={15} aria-hidden="true" />
                打开离线图文指南
              </Button>
            </>
          )}
          {flow.step === 1 && (
            <form
              id={form}
              noValidate
              onInvalidCapture={(event) => event.preventDefault()}
              onSubmit={(event) => {
                event.preventDefault();
                submit();
              }}
            >
              <p>在 Google Cloud 切换到你自己的 Google 账号，选择现有项目或按需创建项目。</p>
              <div className="google-choice-actions">
                <Button
                  disabled={state.busy}
                  onClick={() => void state.perform(() => publisherApi.openGoogleStep('account'))}
                >
                  <ExternalLink size={15} aria-hidden="true" />
                  打开 Google Cloud
                </Button>
                <Button
                  disabled={state.busy}
                  onClick={() => void state.perform(() => publisherApi.openGoogleStep('project'))}
                >
                  选择或创建项目
                </Button>
              </div>
              <TextField
                label="项目 ID"
                value={flow.project}
                maxLength={30}
                spellCheck={false}
                disabled={state.busy}
                placeholder="例如 my-project-123…"
                hint="填写项目 ID，而非项目名称、邮箱或网页地址。后续官方链接会携带此项目。"
                onChange={(event) => {
                  flow.edit();
                  flow.setProject(event.target.value);
                }}
              />
              <label className="google-step-confirm">
                <CheckboxInput
                  disabled={state.busy}
                  checked={flow.checks[1] ?? false}
                  onChange={(event) =>
                    flow.setChecks((old) => ({ ...old, 1: event.target.checked }))
                  }
                />
                我已切到正确账号并核对当前项目 ID
              </label>
            </form>
          )}
          {cloud && (
            <>
              <h4>{cloud.title}</h4>
              <p>{cloud.text}</p>
              {flow.step === 3 && (
                <code className="google-scope" translate="no">
                  https://www.googleapis.com/auth/youtube.force-ssl
                </code>
              )}
              <Button
                disabled={state.busy}
                onClick={() => {
                  if (!flow.project) {
                    flow.setStep(1);
                    return;
                  }
                  void state.perform(() => publisherApi.openGoogleStep(cloud.route, flow.project));
                }}
              >
                <ExternalLink size={15} aria-hidden="true" />
                打开当前项目配置
              </Button>
              <label className="google-step-confirm">
                <CheckboxInput
                  disabled={state.busy}
                  checked={flow.checks[flow.step] ?? false}
                  onChange={(event) =>
                    flow.setChecks((old) => ({ ...old, [flow.step]: event.target.checked }))
                  }
                />
                {cloud.check}
              </label>
              <p className="hint">这是你的完成确认，软件尚未验证 Google Cloud 中的配置。</p>
            </>
          )}
          {flow.step === 5 && (
            <>
              <p>
                在当前项目创建或选择 <strong>桌面应用</strong> OAuth 客户端。
                {youtube
                  ? '已有 JSON 可以直接导入并授权，也可以填写完整的客户端 ID 和密钥。'
                  : '点击下方按钮后，软件才开始等待本次新下载的 JSON，最长 15 分钟。'}
              </p>
              <p>只保存配置尚未添加 Google 账号。请继续完成官方授权并核对绑定频道。</p>
              <p className="notice">
                旧客户端可能没有下载入口或无法再次显示完整密钥。有备份可导入；没有备份时按 Google
                流程新增密钥，不要提前停用仍在使用的旧密钥。
              </p>
              <div className="google-choice-actions">
                <Button disabled={state.busy} onClick={() => void flow.importConfiguration()}>
                  {youtube ? '导入 JSON 并授权' : '我已有备份 JSON'}
                </Button>
                <Button disabled={state.busy} onClick={() => void flow.manualEntry()}>
                  手动填写完整配置
                </Button>
              </div>
            </>
          )}
          {flow.step === 6 && (
            <>
              {setup && (
                <div
                  className="notice"
                  role={setup.state === 'error' || setup.state === 'ambiguous' ? 'alert' : 'status'}
                >
                  <p>{setup.message}</p>
                  {setup.state === 'waiting' && (
                    <p>剩余 {Math.ceil(setup.seconds_left / 60)} 分钟</p>
                  )}
                </div>
              )}
              <p>
                仅接收 Google
                桌面应用的配置。软件会核对本地格式并加密保存，应用是否可用仍需后续授权验证。
              </p>
              <div className="google-choice-actions">
                <Button disabled={state.busy} onClick={() => void flow.importConfiguration()}>
                  <Download size={15} aria-hidden="true" />
                  {youtube ? '导入 JSON 并授权' : '选择备份 JSON'}
                </Button>
                {!flow.manual && (
                  <Button disabled={state.busy} onClick={() => void flow.manualEntry()}>
                    改为手动填写
                  </Button>
                )}
              </div>
              {flow.manual && (
                <form
                  id={form}
                  noValidate
                  onInvalidCapture={(event) => event.preventDefault()}
                  onSubmit={(event) => {
                    event.preventDefault();
                    submit();
                  }}
                >
                  <TextField
                    label="Google 应用 ID"
                    value={flow.clientId}
                    disabled={state.busy}
                    maxLength={280}
                    spellCheck={false}
                    placeholder="以 .apps.googleusercontent.com 结尾…"
                    onChange={(event) => {
                      flow.edit();
                      flow.setClientId(event.target.value);
                    }}
                  />
                  <PasswordField
                    key={flow.secretEpoch}
                    label="Google 应用密钥"
                    value={flow.secret}
                    disabled={state.busy}
                    maxLength={512}
                    autoComplete="off"
                    spellCheck={false}
                    hint="请填写完整 client_secret；保存、失败或关闭后清空，不会在列表中显示。"
                    onChange={(event) => {
                      flow.edit();
                      flow.setSecret(event.target.value);
                    }}
                  />
                </form>
              )}
            </>
          )}
          {flow.step === 7 && (
            <>
              {active && (
                <div className="notice" role="status">
                  <strong>
                    {flow.auth?.phase === 'verifying'
                      ? '已收到返回，正在核实频道与保存授权'
                      : '请在 Google 官方页面确认授权'}
                  </strong>
                  <p>有效期 30 分钟。关闭浏览器不会自动取消，可在这里重开或取消本次授权。</p>
                </div>
              )}
              {flow.result?.state === 'error' && (
                <p className="error" role="alert">
                  {flow.result.message}
                </p>
              )}
              {flow.result?.state === 'connected' && !flow.connected && (
                <p className="error" role="alert">
                  授权结果与账号列表尚未对应，请重新读取状态核对。
                </p>
              )}
              <div className="google-choice-actions">
                <Button
                  disabled={state.busy || !active || flow.auth?.phase !== 'waiting'}
                  onClick={() => void state.perform(publisherApi.reopenGoogle)}
                >
                  重新打开授权页
                </Button>
                {!initial.account && (
                  <>
                    <Button disabled={state.busy} onClick={() => void flow.choose()}>
                      取消本次授权，选择其他应用
                    </Button>
                    <Button disabled={state.busy} onClick={() => void flow.denied()}>
                      遇到 403 / 未获准访问
                    </Button>
                  </>
                )}
                {snapshot.settings?.google_needs_channel && (
                  <Button
                    disabled={state.busy}
                    onClick={() =>
                      void state.perform(() =>
                        publisherApi.openYoutube(undefined, flow.attemptId ?? undefined),
                      )
                    }
                  >
                    创建发布频道
                  </Button>
                )}
              </div>
              <p className="hint">
                只有本次授权的令牌、完整频道列表和本机保存全部成功，才会显示连接完成。已有账号数量不会被当作本次成功依据。
              </p>
            </>
          )}
          {flow.step === 8 && flow.connected && (
            <>
              <div className="google-connected-result">
                <ShieldCheck size={28} aria-hidden="true" />
                <div>
                  <strong>本次账号已连接</strong>
                  <p>{flow.connected.label}</p>
                </div>
              </div>
              <ul className="google-result-channels">
                {flow.connected.channels.map((item) => (
                  <li key={item.id}>
                    <strong>{item.name}</strong>
                    <code translate="no">{item.id}</code>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </div>
    </ConfirmationDialog>
  );
}
