import type { MatrixSession } from '../session';
import { Injectable, Module } from '@nestjs/common';
import { channelScope } from '../channels';
import { minifyPosts, minifyPostsList } from '@gitroom/helpers/utils/posts.list.minify';
import { PrismaService } from '../../database/prisma/prisma.service';
import { PostsReadRepository } from '../../database/prisma/posts/posts.read.repository';
import { GetPostsDto } from '../../dtos/posts/get.posts.dto';
import { GetPostsListDto } from '../../dtos/posts/get.posts.list.dto';
import { MatrixStorageModule } from '../storage';

function readTimes(value: string) {
  try {
    const times: unknown = JSON.parse(value);
    if (Array.isArray(times))
      return times.filter(
        (item) => Number.isInteger(item?.time) && item.time >= 0 && item.time < 1440,
      );
  } catch {
    // A legacy value can be malformed. Never assign a replacement schedule.
  }
  return [];
}

@Injectable()
export class MatrixCalendar {
  constructor(private readonly db: PrismaService, private readonly posts: PostsReadRepository) {}

  async channels(actor: MatrixSession) {
    const rows = await this.db.integration.findMany({
      where: channelScope(actor),
      select: {
        id: true,
        internalId: true,
        matrixOwnerId: true,
        matrixRevision: true,
        matrixGrant: true,
        matrixPaused: true,
        providerIdentifier: true,
        name: true,
        customName: true,
        disabled: true,
        inBetweenSteps: true,
        refreshNeeded: true,
        postingTimes: true,
        picture: true,
        profile: true,
        type: true,
        customer: { select: { id: true, name: true, orgId: true, deletedAt: true } },
      },
    });
    return {
      integrations: rows.map(
        ({ postingTimes, providerIdentifier, profile, customName, customer, ...channel }) => ({
          ...channel,
          customer:
            customer?.orgId === actor.orgId && !customer.deletedAt
              ? { id: customer.id, name: customer.name }
              : null,
          name: customName || channel.name,
          originalName: channel.name,
          identifier: providerIdentifier,
          display: profile,
          editor: 'normal',
          picture: channel.picture || '/no-picture.jpg',
          time: readTimes(postingTimes),
          automations: [],
          missingFeatures: [],
        }),
      ),
    };
  }

  async calendar(actor: MatrixSession, query: GetPostsDto) {
    return minifyPosts({
      posts: await this.posts.getPosts(actor.orgId, query, false, channelScope(actor)),
    });
  }

  async list(actor: MatrixSession, query: GetPostsListDto) {
    return minifyPostsList(await this.posts.getPostsList(actor.orgId, query, channelScope(actor)));
  }

  async tags(actor: MatrixSession) {
    const integration = channelScope(actor);
    const post = { organizationId: actor.orgId, deletedAt: null, integration };
    return {
      tags: await this.db.tags.findMany({
        where: {
          orgId: actor.orgId,
          deletedAt: null,
          ...(actor.role === 'USER' ? { posts: { some: { post } } } : {}),
        },
      }),
    };
  }
}

@Module({
  imports: [MatrixStorageModule],
  providers: [PostsReadRepository, MatrixCalendar],
  exports: [MatrixCalendar],
})
export class MatrixCalendarModule {}
