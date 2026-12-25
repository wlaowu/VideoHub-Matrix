import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, get } from 'node:http';
import test from 'node:test';
import { drainHttp } from '../../src/http/drain.ts';

test('shutdown lets accepted requests finish and bounds stalled connections', async (t) => {
  for (const finish of [true, false]) {
    const server = createServer((_req, res) => {
      res.write('started');
      if (finish) setTimeout(() => res.end(' finished'), 10);
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => server.closeAllConnections());
    const [response] = await once(get('http://127.0.0.1:' + server.address().port), 'response');
    const result = (async () => {
      const chunks = [];
      for await (const chunk of response) chunks.push(chunk);
      return Buffer.concat(chunks).toString();
    })();
    const checked = finish
      ? result.then((text) => assert.equal(text, 'started finished'))
      : assert.rejects(result, { code: 'ECONNRESET' });
    await Promise.all([drainHttp(server, finish ? 1000 : 25), checked]);
    assert.equal(server.listening, false);
  }
});
test('shutdown waits for detached work and audit even if a different worker fails', async () => {
  const { ServiceWork } = await import('../../src/http/drain.ts');
  const work = new ServiceWork(),
    g = Promise.withResolvers(),
    trace = [];
  const upload = new (await import('node:events')).EventEmitter();
  upload.destroy = () => trace.push('upload');
  work.receiving(upload);
  work.track(
    g.promise.then(() =>
      work.track(
        new Promise((r) =>
          setImmediate(() => {
            trace.push('audit');
            r();
          }),
        ),
      ),
    ),
  );
  const stopping = work.drain(
    [Promise.reject(Error('fixture'))],
    () => {
      trace.push('abort');
      g.resolve();
    },
    10,
    1000,
  );
  await assert.rejects(stopping, /STOP_FAILED/);
  assert.deepEqual(trace, ['upload', 'abort', 'audit']);
});
