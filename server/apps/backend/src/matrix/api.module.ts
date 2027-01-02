import { MatrixPowerTokensModule } from '@gitroom/nestjs-libraries/matrix/powertokens';
import { ModelController, RelayController } from './powertokens.controller';
import { CollectionAdminController } from './collection.admin';
import { StationEvents } from './workstation.events';
import { StationAdminController } from './workstation.admin';
import { MatrixCollectionModule } from '@gitroom/nestjs-libraries/matrix/collection';
import { CollectionController } from './collection.controller';
import { WorkstationController } from './workstation.controller';
import { DeviceAdapter, deviceIdentity } from './workstation.adapter';
import { MatrixMembersModule } from '@gitroom/nestjs-libraries/matrix/members';
import { MatrixChannelsModule } from '@gitroom/nestjs-libraries/matrix/channels';
import { MatrixDevicesModule } from '@gitroom/nestjs-libraries/matrix/devices';
import { MatrixRecoveryModule } from '@gitroom/nestjs-libraries/matrix/recovery';
import { AccessController } from './access.controller';
import { Module } from '@nestjs/common';
import { MatrixCalendarModule } from '@gitroom/nestjs-libraries/matrix/calendar';
import { MatrixNotificationsModule } from '@gitroom/nestjs-libraries/matrix/notifications';
import { MatrixSessionModule } from '@gitroom/nestjs-libraries/matrix/session';
import { RootController } from '../api/routes/root.controller';
import { CalendarController } from './calendar.controller';
import { NotificationsController } from './notifications.controller';
import { SessionController } from './session.controller';

@Module({
  imports: [
    MatrixPowerTokensModule,
    MatrixMembersModule,
    MatrixChannelsModule,
    MatrixDevicesModule,
    MatrixCollectionModule,
    MatrixRecoveryModule,
    MatrixSessionModule,
    MatrixCalendarModule,
    MatrixNotificationsModule,
  ],
  providers: [DeviceAdapter, deviceIdentity, StationEvents],
  exports: [DeviceAdapter, MatrixSessionModule],
  controllers: [
    ModelController,
    RelayController,
    WorkstationController,
    StationAdminController,
    CollectionController,
    CollectionAdminController,
    AccessController,
    RootController,
    SessionController,
    CalendarController,
    NotificationsController,
  ],
})
export class MatrixApiModule {}
