export type ResourceCacheMetadata = {
  namespace: string;
  versions: string;
  serverTime: number;
  receivedAt: number;
  validUntil: number;
};
export function parseResourceCacheHeaders(headers: Headers): ResourceCacheMetadata | null {
  const namespace = headers.get('X-Resource-Library-Namespace') ?? '';
  const versions = headers.get('X-Resource-Library-Versions') ?? '';
  const serverTime = Date.parse(headers.get('X-Resource-Library-Server-Time') ?? '');
  const rawUntil = headers.get('X-Resource-Library-Valid-Until');
  const validUntil = rawUntil ? Date.parse(rawUntil) : Infinity;
  if (
    !/^28:[a-zA-Z0-9:-]{1,120}$/.test(namespace) ||
    !/^catalog=\d+;settings=\d+;rules=\d+;jobs=\d+$/.test(versions) ||
    !Number.isFinite(serverTime) ||
    Number.isNaN(validUntil)
  )
    return null;
  return { namespace, versions, serverTime, validUntil, receivedAt: Date.now() };
}
export function parseResourceVersions(versions?: string) {
  const match = /^catalog=(\d+);settings=(\d+);rules=(\d+);jobs=(\d+)$/.exec(versions ?? '');
  return match
    ? { catalog: match[1], settings: match[2], rules: match[3], jobs: match[4] }
    : { catalog: '0', settings: '0', rules: '0', jobs: '0' };
}
const metadata = new WeakMap<object, ResourceCacheMetadata>();
export const resourceMetadata = (value: object | null | undefined) =>
  value ? metadata.get(value) : undefined;
export function observeResourceMetadata(value: object, headers: Headers) {
  const parsed = parseResourceCacheHeaders(headers);
  if (parsed) metadata.set(value, parsed);
}
type Entry = {
  value: unknown;
  freshUntil: number;
  validUntil: number;
  inactiveAt: number;
  bytes: number;
  used: number;
};
type Flight = { controller: AbortController; promise: Promise<unknown>; subscribers: number };
export class ResourceQueryCache {
  entries = new Map<string, Entry>();
  flights = new Map<string, Flight>();
  generations = new Map<string, number>();
  versions = new Map<string, string>();
  identity = '';
  usage = 0;
  cleanupTimer: ReturnType<typeof setTimeout> | undefined;
  clock: () => number;
  maxEntries: number;
  maxBytes: number;
  constructor(clock = Date.now, maxEntries = 100, maxBytes = 20 * 1024 * 1024) {
    Object.assign(this, { clock, maxEntries, maxBytes });
    this.clock = clock;
    this.maxEntries = maxEntries;
    this.maxBytes = maxBytes;
  }
  activate(identity: string) {
    const sessionIdentity = identity.replace(/:(?:zh|en)$/, '');
    if (sessionIdentity !== this.identity) {
      this.clear();
      this.identity = sessionIdentity;
    }
  }
  confirm(scope: string, version?: string) {
    if (version === undefined) {
      this.clear();
      return;
    }
    if (this.versions.get(scope) !== version) this.invalidate(scope);
    this.versions.set(scope, version);
  }
  invalidate(scope: string) {
    this.generations.set(scope, (this.generations.get(scope) ?? 0) + 1);
    const prefix = JSON.stringify(scope) + ':';
    for (const key of this.entries.keys()) if (key.startsWith(prefix)) this.entries.delete(key);
    for (const [key, flight] of this.flights)
      if (key.startsWith(prefix)) {
        flight.controller.abort();
        this.flights.delete(key);
      }
  }
  scheduleCleanup() {
    if (this.cleanupTimer !== undefined) return;
    this.cleanupTimer = setTimeout(() => {
      this.cleanupTimer = undefined;
      this.prune();
      if (this.entries.size) this.scheduleCleanup();
    }, 300000);
    (this.cleanupTimer as unknown as { unref?: () => void }).unref?.();
  }
  clear() {
    clearTimeout(this.cleanupTimer);
    this.cleanupTimer = undefined;
    for (const scope of this.generations.keys()) this.invalidate(scope);
    for (const flight of this.flights.values()) flight.controller.abort();
    this.flights.clear();
    this.entries.clear();
    this.versions.clear();
    this.generations.clear();
  }
  id(scope: string, key: string) {
    return JSON.stringify(scope) + ':' + key;
  }
  prune() {
    const now = this.clock();
    for (const [key, entry] of this.entries) {
      if (entry.validUntil <= now || now - entry.inactiveAt >= 300000) this.entries.delete(key);
    }
    let bytes = [...this.entries.values()].reduce((n, entry) => n + entry.bytes, 0);
    for (const [key, entry] of [...this.entries].sort((a, b) => a[1].used - b[1].used)) {
      if (this.entries.size <= this.maxEntries && bytes <= this.maxBytes) break;
      this.entries.delete(key);
      bytes -= entry.bytes;
    }
  }
  peek<T>(scope: string, key: string): T | null {
    this.prune();
    const entry = this.entries.get(this.id(scope, key));
    if (entry) entry.used = ++this.usage;
    return (entry?.value as T) ?? null;
  }
  acquire<T>(
    scope: string,
    key: string,
    load: (signal: AbortSignal) => Promise<T>,
    {
      force = false,
      validUntil = Infinity,
      admit = (_value: T) => true,
      deadline = (_value: T) => Infinity,
    }: {
      force?: boolean;
      validUntil?: number;
      admit?: (value: T) => boolean;
      deadline?: (value: T) => number;
    } = {},
  ) {
    const id = this.id(scope, key),
      generation = this.generations.get(scope) ?? 0;
    this.generations.set(scope, generation);
    this.prune();
    const cached = this.entries.get(id);
    if (cached) cached.used = ++this.usage;
    let flight = this.flights.get(id);
    if (!flight && (force || !cached || cached.freshUntil <= this.clock())) {
      const controller = new AbortController();
      const promise = Promise.resolve()
        .then(() => load(controller.signal))
        .then((value) => {
          if (controller.signal.aborted || (this.generations.get(scope) ?? 0) !== generation)
            throw new DOMException('Query scope changed', 'AbortError');
          const bytes = new TextEncoder().encode(JSON.stringify(value)).byteLength;
          const expires = Math.min(validUntil, deadline(value));
          if (bytes <= this.maxBytes && expires > this.clock() && admit(value)) {
            this.entries.set(id, {
              value,
              bytes,
              validUntil: expires,
              freshUntil: Math.min(this.clock() + 30000, expires),
              inactiveAt: this.clock(),
              used: ++this.usage,
            });
            this.prune();
            this.scheduleCleanup();
          }
          return value;
        })
        .finally(() => {
          if (this.flights.get(id) === flight) this.flights.delete(id);
        });
      flight = { controller, promise, subscribers: 0 };
      this.flights.set(id, flight);
    }
    if (flight) flight.subscribers++;
    let released = false;
    return {
      data: (cached?.value as T) ?? null,
      promise: flight ? (flight.promise as Promise<T>) : Promise.resolve(cached!.value as T),
      release: () => {
        if (released) return;
        released = true;
        const entry = this.entries.get(id);
        if (entry) entry.inactiveAt = this.clock();
        if (flight && --flight.subscribers === 0) {
          flight.controller.abort();
          if (this.flights.get(id) === flight) this.flights.delete(id);
        }
      },
    };
  }
}
export const resourceQueryCache = new ResourceQueryCache();
export type ResourceQueryOptions = { scope: string; version: string; validUntil: number };
