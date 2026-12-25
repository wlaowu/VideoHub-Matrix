import { useEffect, useRef, useState } from 'react';
import { publisherApi } from '../api/publisher';
import type { PublisherState } from './usePublisher';
import type { recoveryResultSchema } from '../../../../contracts/license-recovery';
import type { z } from 'zod';

export function useLicenseRecovery(state: PublisherState, initialEmail: string) {
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [challenge, setChallenge] = useState<{
    revision: string;
    expiresAt: string | null;
    operationId: string;
  } | null>(null);
  const [result, setResult] = useState<z.infer<typeof recoveryResultSchema> | null>(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState<'send' | 'confirm' | null>(null);
  const [retryAt, setRetryAt] = useState(0);
  const [clock, setClock] = useState(Date.now());
  const generation = useRef(0);
  const active = useRef(false);
  const scope = state.snapshot?.account.session_scope ?? null;
  useEffect(
    () => () => {
      generation.current++;
    },
    [],
  );
  useEffect(() => {
    if (retryAt <= Date.now()) return;
    const timer = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [retryAt]);
  const credentials = () => ({ email: email.trim(), password, sessionScope: scope });
  const editIdentity = (field: 'email' | 'password', value: string) => {
    if (active.current) return;
    if (field === 'email') setEmail(value);
    else setPassword(value);
    setChallenge(null);
    setCode('');
    setError('');
  };
  const send = async () => {
    if (active.current || state.busy || retryAt > Date.now()) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || !password) {
      setError('请先填写账号邮箱和当前密码。');
      return;
    }
    active.current = true;
    const request = ++generation.current;
    setPending('send');
    setError('');
    const sent = await state.perform(() => publisherApi.recoveryCode(credentials()), setError);
    if (request !== generation.current) return;
    if (sent.ok) {
      setChallenge({
        revision: sent.value.revision,
        expiresAt: sent.value.expiresAt,
        operationId: crypto.randomUUID(),
      });
      setCode('');
      setRetryAt(Date.now() + sent.value.retryAfterSeconds * 1000);
      setClock(Date.now());
    }
    active.current = false;
    setPending(null);
  };
  const recover = async () => {
    if (active.current || state.busy) return;
    if (!challenge || !/^\d{6}$/.test(code) || !confirmed) {
      setError('请获取并填写6位验证码，确认旧设备将失效后再恢复。');
      return;
    }
    active.current = true;
    const request = ++generation.current;
    setPending('confirm');
    setError('');
    const restored = await state.perform(
      () =>
        publisherApi.recoveryConfirm({
          credentials: credentials(),
          revision: challenge.revision,
          operationId: challenge.operationId,
          code,
        }),
      setError,
    );
    if (request !== generation.current) return;
    if (restored.ok) {
      setResult(restored.value);
      setPassword('');
      setCode('');
    }
    active.current = false;
    setPending(null);
  };
  return {
    email,
    password,
    code,
    setCode,
    confirmed,
    setConfirmed,
    challenge,
    result,
    error,
    pending,
    editIdentity,
    send,
    recover,
    cooldown: Math.max(0, Math.ceil((retryAt - clock) / 1000)),
  };
}
