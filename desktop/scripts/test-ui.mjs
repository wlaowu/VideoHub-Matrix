import path from 'node:path';
import { root, run } from './environment.mjs';

// Scope proxy bypass to local test traffic, never alter the user's proxy settings.
run(
  process.execPath,
  [path.join(root, 'node_modules/@playwright/test/cli.js'), 'test', ...process.argv.slice(2)],
  {
    env: {
      ...process.env,
      NO_PROXY: 'localhost,127.0.0.1,::1',
      no_proxy: 'localhost,127.0.0.1,::1',
    },
  },
);
