import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createSelfSignedCert } from '../../scripts/with-youtube-release2-fixtures.mjs';
import { parseJson, encodeJson } from '../../src/http/json.ts';
import { PowerTokens } from '../../src/infra/powertokens.ts';

const token = 'fixture-integration-token';
const prefix = '/api/integrations/v1/';
const createdAt = '2026-05-12T09:10:00Z';

export async function openPowerRelay(t, { beforeProvision, licenseDenied, inactiveLicense } = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), 'vb-integration-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const { certFile, keyFile } = await createSelfSignedCert(directory, 'power', 'IP:127.0.0.1');
  const [cert, key] = await Promise.all([readFile(certFile), readFile(keyFile)]);
  const accounts = new Map();
  const calls = [];
  const unavailable = new Set();
  const server = createServer({ cert, key }, async (req, res) => {
    const send = (value, code = 200) =>
      res.writeHead(code, { 'content-type': 'application/json' }).end(encodeJson(value));

    if (req.method !== 'POST' || !req.url.startsWith(prefix))
      return send({ error: 'route_not_found' }, 404);
    if (req.headers.authorization !== 'Bearer ' + token)
      return send({ error: 'authorization_failed' }, 401);
    const action = req.url.slice(prefix.length);
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const input = parseJson(Buffer.concat(chunks).toString());
    calls.push({ action, input, idempotencyKey: req.headers['idempotency-key'] });
    if (unavailable.has(action)) return send({ error: 'upstream_unavailable' }, 503);

    if (action === 'provision') {
      await beforeProvision?.();
      const owner = input.external_user_id;
      const previous = accounts.get(owner);
      if (previous)
        return send({ key_id: previous.state.key_id, generation: previous.state.generation });
      const keyId = randomUUID();
      const apiKey = 'fixture_' + keyId;
      accounts.set(owner, {
        apiKey,
        state: {
          external_user_id: owner,
          key_id: keyId,
          generation: 1,
          account_state: 'active',
          active: false,
          license_revision: 0,
          license_enabled: false,
          license_expires_at: null,
          account_close_scope: 'exclusive',
          account_close_supported: true,
          currency: 'CNY',
          available: '12.345678',
        },
      });
      return send({ key_id: keyId, generation: 1, api_key: apiKey }, 201);
    }
    if (action === 'prepare-removal') {
      const state = accounts.get(input.external_user_id)?.state;
      return send(
        state ? { binding_state: 'present', key_id: state.key_id } : { binding_state: 'absent' },
      );
    }
    const account = [...accounts.values()].find(({ state }) => state.key_id === input.key_id);
    if (
      !account ||
      (input.external_user_id && account.state.external_user_id !== input.external_user_id)
    )
      return send({ error: 'key_not_found' }, 404);
    const { state } = account;
    switch (action) {
      case 'status':
        return send(state);
      case 'rotate':
        if (input.generation !== state.generation)
          return send({ error: 'generation_conflict' }, 409);
        state.generation++;
        account.apiKey = 'fixture_' + state.key_id + '_' + state.generation;
        return send({
          key_id: state.key_id,
          generation: state.generation,
          api_key: account.apiKey,
        });
      case 'set-license':
        if (licenseDenied) return send({ error: 'license_not_allowed' }, 403);
        if (
          input.revision < state.license_revision ||
          (input.revision === state.license_revision &&
            (input.enabled !== state.license_enabled ||
              input.expires_at !== state.license_expires_at))
        )
          return send({ error: 'license_conflict' }, 409);
        Object.assign(state, {
          license_enabled: input.enabled,
          license_expires_at: input.expires_at,
          license_revision: input.revision,
          active: !inactiveLicense && input.enabled && Date.parse(input.expires_at) > Date.now(),
        });
        return send(state);
      case 'entries':
        return send({
          currency: 'CNY',
          next_cursor: input.before ? '' : 'next/page+2',
          entries: input.before
            ? [{ id: 'refund-1', kind: 'refund', created_at: createdAt, amount_micro_cny: -50000 }]
            : [
                {
                  id: 'usage-1',
                  kind: 'usage',
                  created_at: createdAt,
                  amount_micro_cny: -9007199254740993n,
                },
              ],
        });
      case 'close-account':
        if (state.available !== '0') return send({ error: 'account_funds_present' }, 409);
        if (state.license_enabled) return send({ error: 'license_enabled' }, 409);
        state.account_state = 'deleted';
        return send(state);
      default:
        return send({ error: 'route_not_found' }, 404);
    }
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = 'https://127.0.0.1:' + server.address().port;
  return {
    base,
    accounts,
    calls,
    unavailable,
    power: new PowerTokens(base, token, cert),
    env: {
      YOUTUBE_POWER_BASE: base,
      YOUTUBE_POWER_TOKEN: token,
      YOUTUBE_POWER_CA_FILE: certFile,
      YOUTUBE_EXPECTED_KEY_PREFIX: 'fixture_',
    },
  };
}
