import { invoke } from '@tauri-apps/api/core';
import type { Theater } from '../../../../contracts/resource-library';
import { catalogProbeSchema, networkReportSchema } from '../../../../contracts/source-network';

export async function sourceNetwork(sessionScope: string, probe: boolean) {
  const report = networkReportSchema.parse(
    await invoke<unknown>('publisher_source_network', { sessionScope, probe }),
  );
  if (Boolean(report.checks) !== probe) throw new Error('检测结果未匹配本次请求。');
  return report;
}

export async function probeCatalogSource(
  scope: string,
  theater: Theater,
  id: string,
  request: string,
  refresh = false,
) {
  return catalogProbeSchema.parse(
    await invoke<unknown>('publisher_catalog_probe', {
      scope,
      theater,
      id,
      request,
      ...(refresh ? { refresh: true } : {}),
    }),
  );
}
