// Linux browser transport for the real debug daemon. Only this test owns the
// throwaway workspace, IPC session and browser page. No transport in Vite.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

async function invoke(root, command) {
  const session = JSON.parse(readFileSync(join(root, 'session.json'), 'utf8'));
  const request = Buffer.from(JSON.stringify({ version: 2, token: session.token, command }));
  const length = Buffer.alloc(4);
  length.writeUInt32BE(request.length);
  const socket = connect(join(root, 'ipc.sock'));
  socket.setTimeout(15000, () => socket.destroy(Error('IPC timeout')));
  try {
    await once(socket, 'connect');
    socket.write(Buffer.concat([length, request]));
    let bytes = Buffer.alloc(0);
    for await (const chunk of socket) {
      bytes = Buffer.concat([bytes, chunk]);
      if (bytes.length < 4 || bytes.length < 4 + bytes.readUInt32BE()) continue;
      const reply = JSON.parse(bytes.subarray(4));
      assert(!/accessToken|apiKey|signature|vaultKey|sessionId/.test(bytes.toString()));
      if (reply.Ok && command.action !== 'collection_action')
        assert.equal(reply.Ok.instance, session.instance_id);
      await new Promise((resolve) => socket.end(Buffer.from([1]), resolve));
      return reply;
    }
    throw Error('IPC closed');
  } finally {
    socket.destroy();
  }
}

export function workstation(home, install, name) {
  const root = join(home, name);
  const settings = {
    ...install,
    deviceName: name,
    vaultKey: randomBytes(32).toString('base64url'),
  };
  let child;
  let renderedStamp;
  async function start() {
    child = spawn('desktop/target/debug/videohub-matrix-daemon', ['--station-lab', root], {
      env: { HOME: home, TMPDIR: home, VIDEOHUB_PAIRING_LAB: JSON.stringify(settings) },
      stdio: 'ignore',
    });
    await once(child, 'spawn');
  }
  async function stop() {
    if (child && child.exitCode === null && !child.signalCode) {
      const exited = once(child, 'exit');
      child.kill();
      await exited;
    }
  }
  async function view(phase) {
    let current;
    for (let i = 0; i < 160; i++) {
      assert(child.exitCode === null && !child.signalCode, 'daemon exited');
      try {
        current = (await invoke(root, { action: 'snapshot', stamp: null })).Ok;
        if (current?.phase === phase) return current;
      } catch (e) {
        if (!['ENOENT', 'ECONNREFUSED', 'ECONNRESET'].includes(e.code)) throw e;
      }
      await sleep(100);
    }
    throw Error('workstation ' + (current?.phase || 'not ready') + ', expected ' + phase);
  }
  async function bridge(page, origin) {
    await page.exposeBinding('stationRequest', async ({ frame }, name, args) => {
      assert(frame === page.mainFrame() && new URL(frame.url()).origin === origin);
      assert(['device_status', 'collection_action'].includes(name));
      const reply = await invoke(root, name === 'device_status' ? args : { ...args, action: name });
      if (name === 'collection_action' && args.command.action === 'snapshot' && reply.Ok)
        renderedStamp = args.stamp;
      return reply;
    });
    await page.addInitScript(() => {
      window.__MATRIX_STATION__ = true;
      window.__TAURI_INTERNALS__ = {
        invoke: async (name, args) => {
          const value = await window.stationRequest(name, args);
          if (value.Err) throw value.Err;
          return value.Ok;
        },
      };
    });
    await page.goto(origin + '/#station');
  }
  return {
    start,
    stop,
    view,
    bridge,
    async waitForSync() {
      // The administrator just changed eligibility. The old UI must no longer
      // be able to write. Wait for the refreshed snapshot, never retry a write.
      for (let i = 0; i < 100; i++) {
        const state = await view('CONNECTED');
        if (state.stamp === renderedStamp && state.holds.length === 0) return;
        await sleep(100);
      }
      throw Error('The workstation did not display the active session');
    },
    async collection(command) {
      const { stamp } = await view('CONNECTED');
      const reply = await invoke(root, { action: 'collection_action', stamp, command });
      assert.ok(reply.Ok, `${command.action} failed: ${reply.Err ?? 'invalid response'}`);
      return reply.Ok;
    },
    name,
    retry: (stamp) => invoke(root, { action: 'retry', stamp }),
  };
}
