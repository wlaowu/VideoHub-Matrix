import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('Publisher billing image routes retain scoped body and execution timeout adapters', () => {
  const template = readFileSync(
    new URL('../packaging/distribution/publisher-billing-domain.conf.template', import.meta.url),
    'utf8',
  );
  const locations = [...template.matchAll(/location = (\S+) \{([^}]+)\}/g)];
  assert.equal(locations.length, 3);
  const routes = new Map(locations.map((match) => [match[1], match[2]]));
  const quote = routes.get('/api/v5/products/publisher/billing/ai/quote');
  const execute = routes.get('/api/v5/products/publisher/billing/ai/execute');
  assert.match(quote, /client_max_body_size 14m;/);
  assert.match(quote, /include \/etc\/nginx\/conf.d\/videokit-customer-proxy.inc;/);
  assert.match(execute, /client_max_body_size 14m;/);
  assert.match(execute, /include \/etc\/nginx\/conf.d\/videokit-product-ai-proxy.inc;/);
  assert.match(execute, /proxy_send_timeout 60s;/);
  assert.match(routes.get('/api/v5/products/publisher/billing/config'), /sub_filter_once on;/);
});
