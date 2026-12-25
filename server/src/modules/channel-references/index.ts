import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../../db/client.ts';
import { channels, videos } from '../../db/schema/resources.ts';
import { HttpFailure } from '../../http/failure.ts';

const genre = z.enum(['live_action', 'ai_animation', 'animation']);
const scope = {
  theater: z.enum(['zh', 'en']),
  genre: genre.optional(),
};
const pageNumber = z.int().min(1).max(999999);
const memberInput = z.strictObject({ ...scope, page: pageNumber.default(1) });
const adminQuery = z.strictObject({
  ...scope,
  page: z
    .string()
    .regex(/^[1-9]\d{0,5}$/u)
    .transform(Number)
    .pipe(pageNumber)
    .default(1),
  q: z.string().trim().max(80).optional(),
});
const pageSize = 12;
const nonBlank = '[^[:space:]\u00a0\u2007\u202f\ufeff]';

type ChannelReference = {
  channel_id: string;
  title: string;
  description: string;
  genre: z.infer<typeof genre> | null;
  subscriber_count: string | null;
  url: string | null;
};

async function readChannels(db: Db, input: z.infer<typeof adminQuery>) {
  const {
    rows: [result],
  } = await db.execute<{ total: number; items: ChannelReference[] }>(sql`
    with scoped as (
      select c.id as channel_id, c.metadata->>'title' as title,
        c.metadata->>'description' as description,
        case when c.metadata->>'subscriberCount' ~ '^[0-9]{1,20}$'
          then (c.metadata->>'subscriberCount')::numeric end as subscribers,
        case when jsonb_typeof(c.metadata->'url') = 'string'
          then nullif(c.metadata->>'url', '') end as url
      from ${channels} c
      where c.theater = ${input.theater} and c.state = 'active'
        and jsonb_typeof(c.metadata->'title') = 'string'
        and jsonb_typeof(c.metadata->'description') = 'string'
        and c.metadata->>'title' ~ ${nonBlank}
        and c.metadata->>'description' ~ ${nonBlank}
        ${
          input.q
            ? sql`and (strpos(lower(c.metadata->>'title'), lower(${input.q})) > 0
          or strpos(lower(c.metadata->>'description'), lower(${input.q})) > 0)`
            : sql.empty()
        }
    ), votes as (
      select v.channel_id, v.genre,
        count(*) filter (where v.state = 'published' and v.available and v.duration_seconds > 2400) as published,
        count(*) filter (where v.state = 'candidate' and v.available and v.duration_seconds > 2400) as candidate,
        bool_or(v.state = 'rejected') as rejected
      from ${videos} v join scoped c on c.channel_id = v.channel_id
      where v.theater = ${input.theater}
      group by v.channel_id, v.genre
    ), ranked as (
      select channel_id, genre, greatest(published, candidate) > 0 as has_evidence,
        bool_or(rejected) over (partition by channel_id) as rejected,
        rank() over (partition by channel_id order by published desc,
          case when published = 0 then candidate else 0 end desc) as place
      from votes
    ), classified as (
      select channel_id,
        case when count(*) = 1 and bool_or(has_evidence) then min(genre::text) end as genre,
        bool_or(rejected) and not bool_or(has_evidence) as rejected_only
      from ranked where place = 1
      group by channel_id
    ), eligible as (
      select c.*, v.genre
      from scoped c left join classified v using (channel_id)
      where v.rejected_only is not true
        ${input.genre ? sql`and v.genre = ${input.genre}` : sql.empty()}
    ), page as (
      select *
      from eligible
      order by subscribers desc nulls last, channel_id
      limit ${pageSize} offset ${(input.page - 1) * pageSize}
    )
    select (select count(*)::int from eligible) as total,
      coalesce(jsonb_agg(jsonb_build_object(
        'channel_id', channel_id, 'title', title, 'description', description, 'genre', genre,
        'subscriber_count', subscribers::text, 'url', url
      ) order by subscribers desc nulls last, channel_id), '[]'::jsonb) as items
    from page
  `);
  return { ...result, page: input.page, page_size: pageSize };
}

export async function readAdminReferences(db: Db, query: URLSearchParams) {
  const params = Object.fromEntries(query);
  if (Object.keys(params).length !== query.size) throw new HttpFailure(400, 'INVALID_QUERY');
  return readChannels(db, adminQuery.parse(params));
}

export async function readMemberReferences(db: Db, input: unknown) {
  const { items, ...page } = await readChannels(db, memberInput.parse(input));
  return {
    items: items.map(({ channel_id, title, description, genre, subscriber_count }) => ({
      channel_id,
      title,
      description,
      genre,
      subscriber_count,
    })),
    ...page,
  };
}
