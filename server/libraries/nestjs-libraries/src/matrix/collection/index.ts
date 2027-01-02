import { MatrixDiscovery } from './discovery';
export { MatrixDiscovery };
import { MatrixStorageModule } from '../storage';
import { MatrixRecoveryModule } from '../recovery';
import { SourceMonitor } from './monitor';
export { SourceMonitor, microUsd } from './monitor';
import { SourceBilling } from './billing';
import { SourceRecovery } from './recovery';
import { Module } from '@nestjs/common';
import { MatrixDevicesModule } from '../devices';
import { MatrixCreators } from './creators';
import { MatrixOrders } from './orders';
import { MatrixReceipts } from './receipts';
import { SourceLimits } from './limits';
export { catalogSnapshot } from './catalog';
export type { Provider, Station } from './provider';
import { MatrixDispatch } from './dispatch';
import { CollectionWorkspace } from './workspace';
export { MatrixDispatch, CollectionWorkspace };
export { liveSnapshot, recoverySnapshot, SourceRateLimited } from './limits';
export { MatrixCreators, MatrixOrders, MatrixReceipts, SourceRecovery, SourceBilling };
const services = [
  MatrixDiscovery,
  MatrixCreators,
  MatrixOrders,
  MatrixReceipts,
  SourceRecovery,
  SourceBilling,
  SourceMonitor,
  MatrixDispatch,
  CollectionWorkspace,
];
@Module({
  imports: [MatrixDevicesModule, MatrixStorageModule, MatrixRecoveryModule],
  providers: [...services, SourceLimits],
  exports: services,
})
export class MatrixCollectionModule {}
export * from '../foundation';
