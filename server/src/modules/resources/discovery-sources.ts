import type { Candidate, Work } from './acquisition-context.ts';
import { hash, policy } from './policy.ts';
import { ProviderError, type Entry } from './provider.ts';

export function historicalSourceUnavailable(w: Work, candidate: Candidate) {
  const credential = w.settings.encryptedCredential;
  if (!credential) return false;
  const generation = hash(credential.toString('base64'));
  const uploads = candidate.uploads || 'UU' + candidate.id.slice(2);
  return Object.values(policy(w.settings).failureCircuits ?? {}).some(
    (f) =>
      f.phase !== 'closed' &&
      f.credential === generation &&
      f.category === 'source' &&
      ((f.scope === 'channel' && f.target === candidate.id) ||
        (f.scope === 'playlist' && f.target === uploads)),
  );
}

export function isCandidateSourceError(error: unknown, candidate: Candidate) {
  return (
    error instanceof ProviderError &&
    error.category === 'source' &&
    ((error.method === 'channels' && error.params.id === candidate.id) ||
      (error.method === 'playlistItems' &&
        !!candidate.uploads &&
        error.params.playlistId === candidate.uploads))
  );
}

type Lookup = { ids: string[]; groups: string[][]; entries: Entry[] };

/** A failed batch can be split without retrying paid requests or discarding its healthy members. */
export async function discoveryChannels(w: Work, ids: string[]): Promise<Entry[] | undefined> {
  if (!ids.length) {
    delete w.cursor.discoveryChannels;
    return [];
  }
  const old = w.cursor.discoveryChannels as Lookup | undefined;
  const lookup =
    old && ids.join(',') === old.ids.join(',') ? old : { ids, groups: [ids], entries: [] };
  const group = lookup.groups[0];
  try {
    lookup.entries.push(...(await w.youtube.channels({ id: group.join(',') })));
    lookup.groups.shift();
  } catch (error) {
    if (
      !(error instanceof ProviderError) ||
      error.category !== 'source' ||
      error.method !== 'channels' ||
      error.params.id !== group.join(',')
    )
      throw error;
    const middle = Math.ceil(group.length / 2);
    lookup.groups.shift();
    if (group.length > 1) lookup.groups.unshift(group.slice(0, middle), group.slice(middle));
  }
  if (lookup.groups.length) {
    w.cursor.discoveryChannels = lookup;
    w.done = false;
    return;
  }
  delete w.cursor.discoveryChannels;
  return lookup.entries;
}
