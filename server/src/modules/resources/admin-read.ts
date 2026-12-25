import type { Db } from '../../db/client.ts';
import {
  theaterSchema,
  resourceSchemas as schema,
} from '../../../packages/business-contracts/src/resource-library-v1.ts';
import { assertResponse, HttpFailure } from '../../http/failure.ts';
import { adminReadContext, statusSnapshot, type Profile } from './status.ts';
import { automationView, channelList, rankings, videoList } from './management-library.ts';
import { failureStates, probeEligibility } from './management-failures.ts';
import { historicalListings } from './daily-counts.ts';
import { jobPage } from './management-jobs.ts';

export async function readResourceAdmin(
  db: Db,
  profile: Profile,
  vaultReady: boolean,
  operation: string,
  query: Record<string, string> | URLSearchParams,
) {
  const entries = query instanceof URLSearchParams ? [...query] : Object.entries(query);
  const input = Object.fromEntries(entries);
  if (entries.length !== Object.keys(input).length)
    throw new HttpFailure(400, 'RESOURCE_INPUT_INVALID');
  return db.transaction(
    async (tx) => {
      const theater = theaterSchema.parse(input.theater);
      const wrap = (data: unknown) => ({
        protocolVersion: 2,
        profile,
        resourceLibraryVersion: 1,
        data,
      });
      if (operation === 'status') {
        const q = schema.Query.parse(input);
        if (
          entries.some(
            ([key]) =>
              !['theater', 'includeContext', 'includeAutomation', 'includeFailureState'].includes(
                key,
              ),
          )
        )
          throw new HttpFailure(400, 'RESOURCE_INPUT_INVALID');
        const { headers, envelope, settings, time } = await statusSnapshot(
          tx,
          profile,
          vaultReady,
          theater,
        );
        const data = {
          ...envelope.data,
          ...(!settings.config.enabled
            ? { counts: { ...envelope.data.counts, visiblePublished: 0 } }
            : {}),
          ...(q.includeAutomation
            ? { automation: await automationView(tx, settings, time.quotaDay, q.includeAutomation) }
            : {}),
          ...(q.includeFailureState
            ? { failureStates: failureStates(settings, await probeEligibility(tx, settings)) }
            : {}),
        };
        if (q.includeContext)
          return { headers, envelope: assertResponse(schema.Status, wrap(data)) };
        const { discoverySearchReserve, ...legacy } = data.settings;
        return {
          headers,
          envelope: assertResponse(schema.LegacyStatus, wrap({ ...data, settings: legacy })),
        };
      }
      const { headers, settings, time } = await adminReadContext(tx, theater);
      const now = Date.parse(time.now);
      if (operation === 'rankings')
        return {
          headers,
          envelope: assertResponse(
            schema.Rankings,
            wrap(
              await rankings(tx, schema.RankingQuery.parse(input), settings, time.quotaDay, now),
            ),
          ),
        };
      const q = schema.Query.parse(input);
      if (operation === 'automation') {
        if (entries.some(([key]) => key !== 'theater'))
          throw new HttpFailure(400, 'RESOURCE_INPUT_INVALID');
        return {
          headers,
          envelope: assertResponse(
            schema.Automation,
            wrap(await automationView(tx, settings, time.quotaDay)),
          ),
        };
      }
      if (q.includeFailureState && !['channels', 'jobs'].includes(operation))
        throw new HttpFailure(400, 'RESOURCE_INPUT_INVALID');
      switch (operation) {
        case 'channels':
          return {
            headers,
            envelope: assertResponse(schema.Channels, wrap(await channelList(tx, q, settings))),
          };
        case 'videos':
        case 'candidates':
          return {
            headers,
            envelope: assertResponse(
              schema.Videos,
              wrap(await videoList(tx, q, operation === 'candidates', settings, now)),
            ),
          };
        case 'jobs': {
          const jobs = await jobPage(tx, q, settings, time.quotaDay);
          return {
            headers,
            envelope: assertResponse(
              q.includeContext || q.includeFailureState || q.groupBy || q.sourceType || q.historyFor
                ? schema.Jobs
                : schema.LegacyJobs,
              wrap(
                q.groupBy && q.includePublication
                  ? { ...jobs, historicalPublished: await historicalListings(tx, settings, now) }
                  : jobs,
              ),
            ),
          };
        }
        default:
          throw new HttpFailure(404, 'ROUTE_NOT_FOUND');
      }
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
}
