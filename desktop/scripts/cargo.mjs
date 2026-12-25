import { prepareCargo, run } from './environment.mjs';

try {
  run('cargo', process.argv.slice(2), { env: prepareCargo() });
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
