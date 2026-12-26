import { channelScope } from '../channels';
import type { MatrixSession } from '../session';
import { Injectable, Module } from '@nestjs/common';
import { PrismaService } from '../../database/prisma/prisma.service';
import { MatrixStorageModule } from '../storage';

@Injectable()
export class MatrixNotifications {
  constructor(private readonly db: PrismaService) {}

  private scope(actor: MatrixSession) {
    const matrixChannel = channelScope(actor);
    return {
      organizationId: actor.orgId,
      deletedAt: null,
      ...(actor.role === 'USER'
        ? { matrixChannel }
        : { OR: [{ matrixChannelId: null }, { matrixChannel }] }),
    };
  }

  private async lastRead(id: string) {
    const user = await this.db.user.findFirst({
      where: { id, deletedAt: null },
      select: { lastReadNotifications: true },
    });
    return user?.lastReadNotifications;
  }

  async count(actor: MatrixSession) {
    const lastReadNotifications = await this.lastRead(actor.id);
    return {
      total: await this.db.notifications.count({
        // The legacy cursor is not evidence that a newly assigned operator read a channel notice.
        where: {
          ...this.scope(actor),
          AND: [
            {
              OR: [
                { matrixChannelId: { not: null } },
                { createdAt: { gt: lastReadNotifications } },
              ],
            },
          ],
        },
      }),
    };
  }

  // Reading the panel must not move the upstream organization-wide read cursor.
  async latest(actor: MatrixSession) {
    const lastReadNotifications = await this.lastRead(actor.id);
    const notifications = await this.db.notifications.findMany({
      where: this.scope(actor),
      orderBy: { createdAt: 'desc' },
      take: 10,
      select: { id: true, createdAt: true, content: true, link: true, matrixChannelId: true },
    });
    return {
      lastReadNotifications,
      notifications: notifications.map(({ matrixChannelId, ...notice }) => ({
        ...notice,
        unread:
          matrixChannelId !== null ||
          !lastReadNotifications ||
          notice.createdAt > lastReadNotifications,
      })),
    };
  }
}

@Module({
  imports: [MatrixStorageModule],
  providers: [MatrixNotifications],
  exports: [MatrixNotifications],
})
export class MatrixNotificationsModule {}
