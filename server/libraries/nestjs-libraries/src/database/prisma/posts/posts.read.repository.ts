import { Injectable } from '@nestjs/common';
import { Prisma, State } from '@prisma/client';
import { PrismaRepository } from '../prisma.service';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import { GetPostsDto } from '@gitroom/nestjs-libraries/dtos/posts/get.posts.dto';
import { GetPostsListDto } from '@gitroom/nestjs-libraries/dtos/posts/get.posts.list.dto';
import { capitalize } from 'lodash';

dayjs.extend(utc);

type ChannelFilter = Pick<Prisma.IntegrationWhereInput, 'matrixOwnerId' | 'providerIdentifier'>;

// Legacy zero/negative intervals are single occurrences in both calendar views.
const oneOff = {
  OR: [{ intervalInDays: null }, { intervalInDays: { lte: 0 } }],
} satisfies Prisma.PostWhereInput;

// Calendar reads do not need posting services, token decryption or platform clients.
@Injectable()
export class PostsReadRepository {
  constructor(protected readonly _post: PrismaRepository<'post'>) {}

  // Post.error persists the raw serialized workflow failure; only curated
  // provider messages are surfaced to the calendar and the public API —
  // bad_body failures whose message came from a provider handleErrors
  // mapping or a hand-written provider throw (unmapped API responses carry
  // the 'Unknown Error' placeholder instead). Internal debug strings (e.g.
  // 'No Post') and unmapped failures come out as null, except the two
  // unconfirmed-post strings, which get the notification's text, and the
  // reconnect / disabled channel stops, which get a fixed text.
  private curatedError(
    error?: string | null,
    integration?: { providerIdentifier: string; name: string }
  ): string | null {
    if (!error) {
      return null;
    }
    // the post may be live, but the platform never gave a final status
    if (
      error === 'Could not confirm the post status' ||
      error === 'Could not publish after several attempts'
    ) {
      return `Your post was sent to ${capitalize(
        integration?.providerIdentifier
      )}, but we couldn't confirm it was published. Please check your ${
        integration?.name
      } account before posting again to avoid duplicates.`;
    }
    const reconnect = `We couldn't post to ${capitalize(
      integration?.providerIdentifier
    )} because your ${
      integration?.name
    } channel needs to be reconnected.`;
    if (error === 'Refresh channel needed') {
      return reconnect;
    }
    if (error === 'Channel disabled') {
      return `We couldn't post to ${capitalize(
        integration?.providerIdentifier
      )} because your ${integration?.name} channel is disabled.`;
    }
    try {
      const parsed = JSON.parse(error);
      const [type, message] = parsed?.cause?.failure?.message
        ? [parsed?.cause?.type, parsed?.cause?.failure?.message]
        : [
            parsed?.failure?.cause?.applicationFailureInfo?.type,
            parsed?.failure?.cause?.message,
          ];
      if (type === 'refresh_token') {
        return reconnect;
      }
      return type === 'bad_body' && message && message !== 'Unknown Error'
        ? message
        : null;
    } catch (err) {
      return null;
    }
  }

  async getPosts(
    orgId: string,
    query: GetPostsDto,
    includeAttachments = false,
    scope?: ChannelFilter
  ) {
    // Use the provided start and end dates directly
    const startDate = dayjs.utc(query.startDate).toDate();
    const endDate = dayjs.utc(query.endDate).toDate();

    const whereBase = {
      AND: [
        {
          OR: [
            {
              organizationId: orgId,
            },
          ],
        },
      ],
      integration: {
        ...scope,
        deletedAt: null as Date | null,
        organizationId: orgId,
        ...(query.customer ? { customerId: query.customer } : {}),
      },
      deletedAt: null as Date | null,
      parentPostId: null as string | null,
    };

    const select = {
      id: true,
      content: true,
      publishDate: true,
      releaseURL: true,
      releaseId: true,
      state: true,
      error: true,
      note: true,
      intervalInDays: true,
      group: true,
      creationMethod: true,
      settings: true,
      ...(includeAttachments ? { image: true } : {}),
      tags: {
        where: {
          tag: {
            ...(scope ? { orgId } : {}),
            deletedAt: null as Date | null,
          },
        },
        select: {
          tag: true,
        },
      },
      integration: {
        select: {
          id: true,
          providerIdentifier: true,
          name: true,
          picture: true,
        },
      },
    };

    // The posts of the range and the repeating posts are loaded separately: as
    // one query ("in the range OR repeating") PostgreSQL can't use the
    // [organizationId, publishDate] index and reads every post of the
    // organization from disk, whatever the range is.
    const [inRange, repeating] = await Promise.all([
      this._post.model.post.findMany({
        where: {
          ...whereBase,
          publishDate: {
            gte: startDate,
            lte: endDate,
          },
          ...oneOff,
        },
        select,
      }),
      this._post.model.post.findMany({
        where: {
          ...whereBase,
          intervalInDays: { gt: 0 },
          publishDate: { lte: endDate },
        },
        select,
      }),
    ]);

    const list = [...inRange, ...repeating];

    // This runs on the request thread, so keep it linear: push into one array
    // (spreading the accumulator on every post was quadratic and blocked the
    // event loop for seconds on large orgs), and expand repeating posts only
    // inside [startDate, endDate] instead of from their first publish date.
    const rangeStart = dayjs.utc(startDate);
    const result: any[] = [];

    for (const row of list) {
      const post = {
        ...row,
        // the stored error stays on the row after a retry succeeds
        error:
          row.state === 'ERROR'
            ? this.curatedError(row.error, row.integration)
            : null,
      };
      if (!post.intervalInDays || post.intervalInDays < 1) {
        // The web client treats any nonzero interval as recurring.
        result.push({ ...post, intervalInDays: null });
        continue;
      }

      const firstDate = dayjs.utc(post.publishDate);
      let occurrence = firstDate;
      if (rangeStart.isAfter(firstDate)) {
        const skip = Math.ceil(
          rangeStart.diff(firstDate, 'day', true) / post.intervalInDays
        );
        occurrence = firstDate.add(skip * post.intervalInDays, 'day');
      }

      // A very large interval can overflow Date. NaN must end expansion.
      while (occurrence.valueOf() <= endDate.getTime()) {
        result.push({
          ...post,
          publishDate: occurrence.toDate(),
          actualDate: post.publishDate,
        });
        occurrence = occurrence.add(post.intervalInDays, 'day');
      }
    }

    return result;
  }

  async getPostsList(orgId: string, query: GetPostsListDto, scope?: ChannelFilter) {
    const page = query.page || 0;
    const limit = query.limit || 20;
    const skip = page * limit;

    const stateFilter = query.state || 'all';
    const stateAndDate =
      stateFilter === 'scheduled'
        ? {
            state: State.QUEUE,
          }
        : stateFilter === 'draft'
        ? { state: State.DRAFT }
        : stateFilter === 'published'
        ? { state: State.PUBLISHED }
        : {
            state: {
              in: [State.QUEUE, State.DRAFT, State.PUBLISHED, State.ERROR],
            },
          };

    const orderDirection: 'asc' | 'desc' =
      stateFilter === 'published' ? 'desc' : 'asc';

    const where = {
      AND: [
        {
          OR: [
            {
              organizationId: orgId,
            },
          ],
        },
      ],
      ...stateAndDate,
      // Published posts were already posted (publishDate in the past), so fetch
      // all of them; everything else stays upcoming. Ordering handles the rest.
      ...(stateFilter === 'published'
        ? {}
        : { publishDate: { gte: dayjs.utc().toDate() } }),
      deletedAt: null as Date | null,
      parentPostId: null as string | null,
      ...oneOff,

      integration: {
        ...scope,
        deletedAt: null as Date | null,
        organizationId: orgId,
        ...(query.customer
          ? {
              customerId: query.customer,
            }
          : {}),
        ...(query.integrations
          ? {
              id: { in: query.integrations },
            }
          : {}),
      },
    };

    const [posts, total] = await Promise.all([
      this._post.model.post.findMany({
        where,
        skip,
        take: limit,
        orderBy: {
          publishDate: orderDirection,
        },
        select: {
          id: true,
          content: true,
          publishDate: true,
          releaseURL: true,
          releaseId: true,
          state: true,
          intervalInDays: true,
          group: true,
          creationMethod: true,
          tags: {
            where: {
              tag: {
                ...(scope ? { orgId } : {}),
                deletedAt: null,
              },
            },
            select: {
              tag: true,
            },
          },
          integration: {
            select: {
              id: true,
              providerIdentifier: true,
              name: true,
              picture: true,
            },
          },
        },
      }),
      this._post.model.post.count({ where }),
    ]);

    return {
      posts: posts.map((post) => ({ ...post, intervalInDays: null })),
      total,
      page,
      limit,
      hasMore: skip + posts.length < total,
    };
  }
}
