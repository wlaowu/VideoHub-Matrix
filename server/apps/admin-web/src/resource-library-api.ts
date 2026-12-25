import { createContext, useContext, useMemo } from 'react';
import type { Theater } from '@videobuddy/business-contracts/resource-library-v1';
export const ResourceTheater = createContext<Theater>('zh');
export function useResourceApi() {
  const theater = useContext(ResourceTheater);
  return useMemo(() => resourceLibraryApi(theater), [theater]);
}
import {
  resourceSchemas,
  type ResourceCommand,
} from '@videobuddy/business-contracts/resource-library-v1';
import { AdminError, call } from './api';
import { observeResourceMetadata } from './resource-query-cache';
import { resourceErrors } from './resource-library-presentation';
const query = (value: Record<string, string>) =>
  new URLSearchParams(Object.entries(value).filter(([, v]) => v !== '')).toString();

const resourceCall: typeof call = async (path, schema, body, signal) => {
  let headers: Headers | undefined;
  try {
    const value = await call(path, schema, body, signal, (received) => {
      headers = received;
    });
    if (
      headers &&
      value &&
      typeof value === 'object' &&
      'data' in value &&
      value.data &&
      typeof value.data === 'object'
    )
      observeResourceMetadata(value.data, headers);
    return value;
  } catch (error) {
    if (
      error instanceof AdminError &&
      error.status !== 401 &&
      error.status !== 403 &&
      resourceErrors[error.code] &&
      (error.message === error.code || error.message === '请求未完成')
    )
      throw new AdminError(error.code, resourceErrors[error.code], error.status);
    throw error;
  }
};
const resourceLibraryApi = (theater: Theater) => ({
  rankings: (params: Record<string, string>, signal?: AbortSignal) =>
    resourceCall(
      'resource-library/rankings?' + query({ ...params, theater, includeDaily: '2' }),
      resourceSchemas.Rankings,
      undefined,
      signal,
    ).then((v) => v.data),
  status: (signal?: AbortSignal) =>
    resourceCall(
      'resource-library/status?theater=' +
        theater +
        '&includeContext=1&includeAutomation=2&includeFailureState=1',
      resourceSchemas.Status,
      undefined,
      signal,
    ).then((v) => v.data),
  channels: (params: Record<string, string>, signal?: AbortSignal) =>
    resourceCall(
      'resource-library/channels?' +
        query({ ...params, theater, includeAutomation: '2', includeFailureState: '1' }),
      resourceSchemas.Channels,
      undefined,
      signal,
    ).then((v) => v.data),
  videos: (params: Record<string, string>, signal?: AbortSignal) =>
    resourceCall(
      'resource-library/videos?' + query({ ...params, theater, includeAutomation: '2' }),
      resourceSchemas.Videos,
      undefined,
      signal,
    ).then((v) => v.data),
  candidates: (params: Record<string, string>, signal?: AbortSignal) =>
    resourceCall(
      'resource-library/candidates?' + query({ ...params, theater, includeAutomation: '2' }),
      resourceSchemas.Videos,
      undefined,
      signal,
    ).then((v) => v.data),
  jobs: (params: Record<string, string>, signal?: AbortSignal) =>
    resourceCall(
      'resource-library/jobs?' +
        query({ ...params, theater, includeAutomation: '2', includeFailureState: '1' }),
      resourceSchemas.Jobs,
      undefined,
      signal,
    ).then((v) => v.data),
  command: (body: ResourceCommand) =>
    resourceCall('resource-library/commands', resourceSchemas.Result, body).then((v) => v.data),
});
