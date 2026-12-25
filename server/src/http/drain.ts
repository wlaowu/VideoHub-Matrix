import type { Server } from 'node:http';

export function drainHttp(server: Server, graceMs = 10_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const deadline = setTimeout(() => server.closeAllConnections(), graceMs);
    deadline.unref();
    server.close((error) => {
      clearTimeout(deadline);
      if (error) reject(error);
      else resolve();
    });
  });
}

// Connection close does not imply completion of the business handler, and
// a handler may start detached audit or licensing work as it finishes.
export class ServiceWork {
  private pending = new Set<Promise<unknown>>();
  private uploads = new Set<import('node:http').IncomingMessage>();
  private stopping = false;

  track(work: Promise<unknown>) {
    this.pending.add(work);
    const done = () => this.pending.delete(work);
    void work.then(done, done);
  }

  receiving(req: import('node:http').IncomingMessage) {
    if (this.stopping) {
      req.destroy();
      return;
    }
    this.uploads.add(req);
    const done = () => this.uploads.delete(req);
    req.once('end', done);
    req.once('close', done);
  }

  async drain(
    tasks: (Promise<unknown> | undefined)[],
    abort: () => void,
    soft = 20_000,
    hard = 50_000,
  ) {
    this.stopping = true;
    for (const req of this.uploads) req.destroy();
    const timer = setTimeout(abort, soft);
    let deadline: NodeJS.Timeout | undefined;
    try {
      const finish = async () => {
        const results = await Promise.allSettled(tasks);
        while (this.pending.size) await Promise.allSettled([...this.pending]);
        if (results.some((r) => r.status === 'rejected')) throw new Error('STOP_FAILED');
      };
      await Promise.race([
        finish(),
        new Promise<never>((_, reject) => {
          deadline = setTimeout(() => reject(new Error('DRAIN_TIMEOUT')), hard);
        }),
      ]);
    } finally {
      clearTimeout(timer);
      clearTimeout(deadline);
    }
  }
}
