import { useCallback, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  changeTask,
  readTasks,
  snapshotKey,
  submitControl,
  WorkstationError,
  type Action,
  type Control,
} from '../api/workstation.ts';
import { readPendingStart, updatePendingStart, type StartRequest } from '../api/pendingStart.ts';
import {
  episodeCountSchema,
  type Task,
  type WindowSnapshot,
} from '../../../../contracts/workstation.ts';

type Registration = { workspaceId: string; id: string; error?: string };
const rejected = ['invalid', 'conflict', 'notFound', 'capacity'];

export function useWorkstation() {
  const client = useQueryClient();
  const [stopped, setStopped] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const requestConnection = useRef(true);
  const [registration, setRegistration] = useState<Registration>();
  function confirm(workspaceId: string, request: StartRequest) {
    const error = updatePendingStart(workspaceId, request, 'confirm');
    setRegistration({ workspaceId, id: request.id, error });
  }
  const mutation = useMutation({
    mutationKey: snapshotKey,
    mutationFn: ({ command, instanceId }: Action) => changeTask(client, command, instanceId),
    retry: false,
    networkMode: 'always',
    onSuccess: (snapshot, { command }) => {
      if (command.type === 'shutdown') setStopped(true);
      if (command.type === 'start') confirm(snapshot.workspaceId, command);
    },
    onError: (error, { command, instanceId }) => {
      // Only a definite rejection can release the pending number without a receipt.
      if (command.type !== 'start' || !(error instanceof WorkstationError)) return;
      if (!rejected.includes(error.code)) return;
      const snapshot = client.getQueryData<WindowSnapshot>(snapshotKey);
      if (snapshot?.instanceId === instanceId) confirm(snapshot.workspaceId, command);
    },
  });
  const lost =
    mutation.error instanceof WorkstationError && !rejected.includes(mutation.error.code);
  const query = useQuery({
    queryKey: snapshotKey,
    queryFn: () => {
      const connect = requestConnection.current;
      requestConnection.current = false;
      return readTasks(
        connect ? true : client.getQueryData<WindowSnapshot>(snapshotKey)?.instanceId,
      );
    },
    enabled: (query) => !stopped && !lost && !mutation.isPending && query.state.status !== 'error',
    staleTime: Infinity,
    retry: false,
    networkMode: 'always',
    refetchInterval: 1000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const connecting = reconnecting || (query.isPending && query.isFetching);
  const online = !connecting && !stopped && !query.isError && !lost && !!query.data;
  const instanceId = query.data?.instanceId;
  const { mutate } = mutation;
  const submit = useCallback(
    (command: Control) => {
      if (!online || !instanceId || mutation.isPending) return false;
      return submitControl(client, command, instanceId, mutate);
    },
    [client, online, instanceId, mutation.isPending, mutate],
  );
  const toggle = useCallback(
    (task: Task) => {
      if (task.status === 'completed') return;
      submit({
        type: task.status === 'paused' ? 'resume' : 'pause',
        id: task.id,
        revision: task.revision,
      });
    },
    [submit],
  );

  const workspaceId = query.data?.workspaceId;
  // Re-read after every local change and connection, not on each progress poll.
  const journal = useMemo(
    () => (workspaceId ? readPendingStart(workspaceId) : {}),
    [workspaceId, instanceId, registration],
  );
  const pending = journal.request;
  const recent = registration?.workspaceId === workspaceId ? registration : undefined;
  const match = query.data?.tasks.find((task) => task.id === (pending?.id ?? recent?.id));
  const mismatch = !!pending && !!match && match.total !== pending.total;
  const receipt = mismatch ? undefined : match;
  const recovered = pending && !mutation.isPending ? receipt : undefined;
  const startBlocked = !!journal.error || mismatch || !!recovered;
  const retryTotal = online && !mutation.isPending && !match ? pending?.total : undefined;
  function start(total: number) {
    if (!online || !workspaceId || startBlocked || mutation.isPending) return;
    if (client.isMutating({ mutationKey: snapshotKey }) || (pending && pending.total !== total))
      return;
    if (!episodeCountSchema.safeParse(total).success) return;
    const id = pending?.id ?? crypto.randomUUID();
    const error = updatePendingStart(workspaceId, { id, total }, 'save');
    setRegistration({ workspaceId, id, error });
    if (!error) submit({ type: 'start', id, total });
  }
  async function reconnect() {
    requestConnection.current = true;
    setReconnecting(true);
    await query.refetch();
    mutation.reset();
    setStopped(false);
    setReconnecting(false);
  }
  const refreshed =
    mutation.error instanceof WorkstationError &&
    mutation.error.code === 'conflict' &&
    query.dataUpdatedAt > mutation.submittedAt;
  const error = query.error ?? (refreshed ? null : mutation.error);
  const controlError =
    error instanceof WorkstationError ? error.message : error && '读取任务失败，请重新连接。';
  const submissionError = mismatch
    ? '原任务集数与本机提交记录不一致，请保留记录并核对原任务。'
    : (journal.error ?? recent?.error);
  return {
    tasks: query.data?.tasks,
    instanceId,
    receipt,
    recovered,
    startBlocked,
    retryTotal,
    acknowledge: () => {
      if (online && workspaceId && pending && recovered) confirm(workspaceId, pending);
    },
    online,
    stopped,
    connecting,
    error: online && submissionError ? submissionError : controlError,
    pending: mutation.isPending ? mutation.variables.command : undefined,
    start,
    toggle,
    reconnect,
    shutdown: () => submit({ type: 'shutdown' }),
  };
}
