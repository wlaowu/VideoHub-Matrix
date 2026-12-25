import { useCallback, useEffect, useRef, useState } from 'react';
import type { NetworkReport } from '../../../../contracts/source-network';
import { sourceNetwork } from '../api/source-network';

export function useSourceNetwork(scope: string) {
  const [report, setReport] = useState<NetworkReport | null>(null);
  const [phase, setPhase] = useState<'local' | 'testing' | 'idle'>('local');
  const [error, setError] = useState('');
  const [change, setChange] = useState('');
  const lastIp = useRef('');
  const generation = useRef(0);
  const inFlight = useRef(false);
  const read = useCallback(
    async (probe: boolean) => {
      if (inFlight.current) return;
      inFlight.current = true;
      const token = ++generation.current;
      setPhase(probe ? 'testing' : 'local');
      setError('');
      setChange('');
      setReport((old) => (old ? { ...old, checks: null } : null));
      try {
        const reply = await sourceNetwork(scope, probe);
        if (token !== generation.current) return;
        const ip = reply.checks?.egress.identity?.ip;
        if (ip) {
          if (lastIp.current)
            setChange(ip === lastIp.current ? '与上次检测相同' : '与上次检测不同');
          lastIp.current = ip;
        }
        setReport(reply);
      } catch {
        if (token === generation.current) {
          setReport(null);
          setError('未取得诊断结果，请核对登录和网络设置后重试。');
        }
      } finally {
        if (token === generation.current) {
          inFlight.current = false;
          setPhase('idle');
        }
      }
    },
    [scope],
  );
  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) void read(false);
    });
    return () => {
      active = false;
      generation.current++;
      inFlight.current = false;
    };
  }, [read]);
  return { report, phase, error, change, probe: () => void read(true) };
}
