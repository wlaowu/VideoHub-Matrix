import { useCallback, useEffect, useRef, useState } from 'react';
import type { LocalModel, LocalStatus } from '../../../../contracts/local-ai';
import { control } from '../api/control';

function message(error: unknown) {
  return error instanceof Error ? error.message : '本机操作未完成，请重试。';
}
export function useControl() {
  const [status, setStatus] = useState<LocalStatus | null>(null);
  const [readState, setReadState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [models, setModels] = useState<LocalModel[]>([]);
  const [model, setModel] = useState('');
  const [prompt, setPrompt] = useState('请只回复：本机接口连接成功。');
  const [notice, setNotice] = useState('正在读取本机服务…');
  const [output, setOutput] = useState('结果会显示在这里。');
  const [usage, setUsage] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<'disconnect' | 'rotate' | null>(null);
  const [dialogError, setDialogError] = useState('');
  const mounted = useRef(false);
  const loadedFor = useRef<string | null>(null);
  const current = useRef<LocalStatus | null>(null);
  const pending = useRef(false);
  const awaitingAuth = useRef(false);
  const resultId = useRef<string | null>(null);
  const refreshRequest = useRef<AbortController | null>(null);
  const actionRequest = useRef<AbortController | null>(null);
  const refresh = useCallback(async () => {
    refreshRequest.current?.abort();
    const request = new AbortController();
    refreshRequest.current = request;
    try {
      const value = await control.status(request.signal);
      if (!mounted.current || request.signal.aborted) return;
      current.current = value;
      setStatus(value);
      setReadState('ready');
      if (awaitingAuth.current && value.connected && !value.auth_pending) {
        awaitingAuth.current = false;
        setNotice(
          value.plan_enabled
            ? 'ChatGPT 已连接，套餐使用权限已确认。'
            : '账号已连接，但还没有套餐使用权限，请重新授权。',
        );
      }
      if (value.last_result?.response_id && value.last_result.response_id !== resultId.current) {
        resultId.current = value.last_result.response_id;
        setUsage(
          `最近一次接口调用已完成 · ${value.last_result.model} · ${value.last_result.usage?.total_tokens ?? '未知'} tokens · ChatGPT 套餐通道`,
        );
      }
      if (!value.plan_enabled) {
        loadedFor.current = null;
        setModels([]);
        setModel('');
      } else if (loadedFor.current !== value.connection_id) {
        setModels([]);
        setModel('');
        const catalog = await control.models(request.signal);
        if (
          !mounted.current ||
          request.signal.aborted ||
          current.current?.connection_id !== value.connection_id
        )
          return;
        loadedFor.current = value.connection_id;
        setModels(catalog.data);
        setModel(
          (catalog.data.find((row) => /luna|mini|nano/i.test(row.id)) ?? catalog.data[0])?.id ?? '',
        );
        if (!catalog.data.length) setNotice('当前账号没有返回可用文字模型。');
      }
    } catch (error) {
      if (!mounted.current || request.signal.aborted) return;
      setNotice(message(error));
      // Failed status reads cannot leave stale account permission enabled.
      current.current = null;
      setStatus(null);
      setReadState('error');
      loadedFor.current = null;
      setModels([]);
      setModel('');
    }
  }, []);
  useEffect(() => {
    mounted.current = true;
    const startup = new AbortController();
    const init = async () => {
      try {
        const ticket = new URLSearchParams(location.hash.slice(1)).get('launch');
        if (ticket) {
          history.replaceState(null, '', '/');
          await control.bootstrap(ticket, startup.signal);
        }
        if (!mounted.current) return;
        setNotice('本机接口仅供本人使用；执行生成会使用授权套餐的用量。');
        await refresh();
      } catch (error) {
        if (mounted.current && !startup.signal.aborted) {
          setNotice(message(error));
          setReadState('error');
        }
      }
    };
    void init();
    const timer = window.setInterval(() => {
      void refresh();
    }, 10000);
    return () => {
      mounted.current = false;
      startup.abort();
      refreshRequest.current?.abort();
      actionRequest.current?.abort();
      clearInterval(timer);
    };
  }, [refresh]);
  const perform = async (
    name: string,
    action: (csrf: string, signal: AbortSignal) => Promise<void>,
  ) => {
    if (pending.current || !current.current) return;
    pending.current = true;
    setBusy(name);
    setDialogError('');
    const request = new AbortController();
    actionRequest.current = request;
    try {
      await action(current.current.csrf, request.signal);
    } catch (error) {
      if (mounted.current && !request.signal.aborted) {
        setNotice(message(error));
        setDialogError(message(error));
        if (name === 'generate') setOutput(message(error));
      }
    } finally {
      pending.current = false;
      if (mounted.current) {
        setBusy(null);
        await refresh();
      }
    }
  };
  const connect = () => {
    if (pending.current || !current.current) return;
    const page = window.open('about:blank', '_blank');
    if (page) page.opener = null;
    void perform('connect', async (csrf, signal) => {
      try {
        const data = await control.authorize(csrf, signal);
        if (!mounted.current) {
          page?.close();
          return;
        }
        if (page && !page.closed) page.location.replace(data.authorization_url);
        else location.assign(data.authorization_url);
        awaitingAuth.current = true;
        setNotice('请在 ChatGPT 官方页面完成登录与授权。此处等待 30 分钟。');
      } catch (error) {
        page?.close();
        throw error;
      }
    });
  };
  const confirm = () => {
    const selected = confirmation;
    if (!selected) return;
    void perform(selected, async (csrf, signal) => {
      if (selected === 'disconnect') {
        const result = await control.disconnect(csrf, signal);
        if (!mounted.current) return;
        loadedFor.current = null;
        setModels([]);
        setModel('');
        setNotice(
          result.remote_revocation_confirmed
            ? '已撤销本次授权并清除本机凭据。'
            : '本机凭据已清除，远端撤销未确认。请到 ChatGPT 设置中断开此应用。',
        );
      } else {
        await control.rotate(csrf, signal);
        if (!mounted.current) return;
        setNotice('已重置，请重新复制 Key 并更新本机调用方。');
      }
      setConfirmation(null);
    });
  };
  const copyKey = () => {
    void perform('copy', async (csrf, signal) => {
      const data = await control.key(csrf, signal);
      if (!mounted.current) return;
      await navigator.clipboard.writeText(data.key);
      if (mounted.current)
        setNotice('本机接口 Key 已复制。请只用于你自己的本机软件，不要发送到聊天。');
    });
  };
  const generate = () => {
    if (!current.current?.plan_enabled || !model || pending.current) return;
    setOutput('正在等待官方生成结果…');
    setUsage('');
    void perform('generate', async (csrf, signal) => {
      const result = await control.generate(csrf, model, prompt, signal);
      if (!mounted.current) return;
      setOutput(
        (result.output ?? [])
          .flatMap((item) => item.content ?? [])
          .filter((part) => part.type === 'output_text')
          .map((part) => part.text ?? '')
          .join('\n') || '已完成，没有返回文字内容。',
      );
      setUsage(
        `已收到完成确认 · ${result.usage?.total_tokens ?? '未知'} tokens · ChatGPT 套餐通道`,
      );
      setNotice('真实调用已完成。可在 ChatGPT 设置 → 用量中核对该应用的使用情况。');
    });
  };
  return {
    status,
    readState,
    models,
    model,
    setModel,
    prompt,
    setPrompt,
    notice,
    output,
    usage,
    busy,
    confirmation,
    dialogError,
    refresh,
    connect,
    confirm,
    copyKey,
    generate,
    ask: (value: 'disconnect' | 'rotate') => {
      setDialogError('');
      setConfirmation(value);
    },
    cancel: () => {
      if (!pending.current) setConfirmation(null);
    },
  };
}
