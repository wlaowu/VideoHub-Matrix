import { useEffect, useRef, useState } from 'react';
import type { PublisherSnapshot } from '../../../../contracts/publisher';
import { activeBoundChannel } from '../domain/channel-binding';
import { publisherApi } from '../api/publisher';
import type { PublisherState } from './usePublisher';

export type GoogleConnectInitial = {
  attemptId: string | null;
  requestId: string | null;
  account: string;
};
export const googleProjectPattern = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const clientPattern = /^[A-Za-z0-9_-]{1,240}\.apps\.googleusercontent\.com$/;
const secretPattern = /^[A-Za-z0-9_-]{8,512}$/;

export function useGoogleConnect(
  snapshot: PublisherSnapshot,
  state: PublisherState,
  initial: GoogleConnectInitial,
  onClose: () => void,
) {
  const [step, setStep] = useState(initial.attemptId ? 7 : initial.requestId ? 6 : 0);
  const [attemptId, setAttemptId] = useState(initial.attemptId);
  const [requestId, setRequestId] = useState(initial.requestId);
  const [targetAccount, setTargetAccount] = useState(initial.account);
  const [application, setApplication] = useState('');
  const [project, setProject] = useState('');
  const [checks, setChecks] = useState<Record<number, boolean>>({});
  const [manual, setManual] = useState(false);
  const [clientId, setClientId] = useState('');
  const [secret, setSecret] = useState('');
  const [secretEpoch, setSecretEpoch] = useState(0);
  const [validation, setValidation] = useState('');
  const youtube = snapshot.account.workspace_provider === 'youtube';
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const auth = snapshot.google_authorization;
  const setup = snapshot.google_setup;
  const result = auth?.result?.attempt_id === attemptId ? auth.result : null;
  const bound = snapshot.settings && activeBoundChannel(snapshot.settings);
  const connected =
    result?.state === 'connected'
      ? snapshot.settings?.google_accounts.find(
          (account) =>
            account.id === result.account_id &&
            account.state === 'connected' &&
            account.id === bound?.account_id,
        )
      : undefined;
  useEffect(() => {
    if (
      requestId &&
      setup?.request_id === requestId &&
      setup.state === 'complete' &&
      setup.attempt_id
    ) {
      setAttemptId(setup.attempt_id);
      setRequestId(null);
      setStep(7);
      setApplication(snapshot.settings?.selected_google_application ?? '');
    }
  }, [
    requestId,
    setup?.request_id,
    setup?.state,
    setup?.attempt_id,
    snapshot.settings?.selected_google_application,
  ]);
  useEffect(() => {
    if (connected) setStep(8);
  }, [connected?.id]);
  const edit = () => {
    setValidation('');
    state.dismissError();
  };
  const clearSecret = () => {
    setSecret('');
    setSecretEpoch((epoch) => epoch + 1);
  };
  const start = async (account: string, app: string) => {
    const reply = await state.perform(async () => {
      if (!account) await publisherApi.selectGoogleApplication(app);
      return publisherApi.connectGoogle(account, app);
    });
    if (reply.ok && alive.current) {
      setAttemptId(reply.value.attempt_id);
      setStep(7);
      setValidation('');
      if (!account) setApplication(app);
    }
  };
  const cancelOwned = async () => {
    if (requestId) await publisherApi.cancelGoogleSetup(requestId);
    if (attemptId) await publisherApi.cancelGoogle(attemptId);
  };
  const close = async () => {
    clearSecret();
    const reply = await state.perform(cancelOwned);
    if (reply.ok && alive.current) onClose();
  };
  const choose = async () => {
    clearSecret();
    const reply = await state.perform(cancelOwned);
    if (reply.ok && alive.current) {
      setAttemptId(null);
      setRequestId(null);
      setTargetAccount('');
      setApplication('');
      setStep(0);
      edit();
    }
  };
  const denied = async () => {
    clearSecret();
    const reply = await state.perform(cancelOwned);
    if (reply.ok && alive.current) {
      setAttemptId(null);
      setRequestId(null);
      setTargetAccount('');
      setChecks((old) => ({ ...old, 4: false }));
      setStep(googleProjectPattern.test(project) ? 4 : 1);
      edit();
    }
  };
  const back = async () => {
    clearSecret();
    edit();
    if (requestId) {
      const reply = await state.perform(() => publisherApi.cancelGoogleSetup(requestId));
      if (!reply.ok || !alive.current) return;
    }
    setRequestId(null);
    setStep((current) => Math.max(0, current - 1));
  };
  const importConfiguration = async () => {
    edit();
    clearSecret();
    if (!youtube) setStep(6);
    const reply = await state.perform(async () => {
      if (!(await publisherApi.configureGoogle())) return null;
      const fresh = await publisherApi.snapshot();
      if (fresh.account.profile_key !== snapshot.account.profile_key)
        throw { code: 'workspace_changed', message: '软件账号已变化，请重新开始。' };
      const id = fresh.settings?.selected_google_application;
      if (!id)
        throw { code: 'google_application_missing', message: '应用尚未保存，请重新导入配置。' };
      return { authorization: await publisherApi.connectGoogle('', id), application: id };
    });
    if (reply.ok && reply.value && alive.current) {
      setAttemptId(reply.value.authorization.attempt_id);
      setApplication(reply.value.application);
      setRequestId(null);
      setTargetAccount('');
      setStep(7);
    }
  };
  const manualEntry = async () => {
    edit();
    clearSecret();
    if (requestId) {
      const reply = await state.perform(() => publisherApi.cancelGoogleSetup(requestId));
      if (!reply.ok || !alive.current) return;
    }
    setRequestId(null);
    setManual(true);
    setStep(6);
  };
  const saveManual = async () => {
    edit();
    if (!clientPattern.test(clientId.trim()) || !secretPattern.test(secret.trim())) {
      setValidation('请填写完整的桌面应用 ID 和密钥，不能使用掩码、换行或用户令牌。');
      clearSecret();
      return;
    }
    try {
      const reply = await state.perform(async () => {
        await publisherApi.saveGoogleClient(clientId, secret);
        return publisherApi.connectGoogle('', clientId.trim());
      });
      if (reply.ok && alive.current) {
        setAttemptId(reply.value.attempt_id);
        setApplication(clientId.trim());
        setTargetAccount('');
        setRequestId(null);
        setStep(7);
      }
    } finally {
      if (alive.current) clearSecret();
    }
  };
  const advance = async () => {
    edit();
    if (step === 0) {
      await start('', application);
      return;
    }
    if (step === 1 && !googleProjectPattern.test(project)) {
      setValidation('请输入 6 至 30 位小写字母、数字或短横线的项目 ID。');
      return;
    }
    if (step >= 1 && step <= 4) {
      if (checks[step]) setStep(step + 1);
      return;
    }
    if (step === 5) {
      if (!googleProjectPattern.test(project)) {
        setStep(1);
        return;
      }
      if (youtube) {
        await manualEntry();
        return;
      }
      const reply = await state.perform(() => publisherApi.startGoogleSetup(project));
      if (reply.ok && alive.current) {
        setRequestId(reply.value.request_id);
        setStep(6);
        setManual(false);
      }
      return;
    }
    if (step === 6) {
      await saveManual();
      return;
    }
    if (step === 7 && result?.state === 'error') {
      const id = targetAccount ? '' : application;
      if (!targetAccount && !id) {
        setStep(0);
        return;
      }
      await start(targetAccount, id);
      return;
    }
    if (step === 8 && connected) onClose();
  };
  const nextDisabled =
    state.busy ||
    (step === 0 && !application) ||
    (step >= 1 && step <= 4 && !checks[step]) ||
    (step === 6 && (!manual || !clientId.trim() || !secret)) ||
    (step === 7 && result?.state !== 'error') ||
    (step === 8 && !connected);
  return {
    step,
    setStep,
    attemptId,
    requestId,
    application,
    setApplication,
    project,
    setProject: (value: string) => {
      setProject(value);
      setChecks({});
    },
    checks,
    setChecks,
    manual,
    setManual,
    clientId,
    setClientId,
    secret,
    setSecret,
    secretEpoch,
    validation,
    edit,
    auth,
    setup,
    result,
    connected,
    nextDisabled,
    advance,
    close,
    choose,
    denied,
    back,
    importConfiguration,
    manualEntry,
  };
}
