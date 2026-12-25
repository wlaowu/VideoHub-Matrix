import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const origin = path.resolve(
  process.env.VIDEOBUDDY_ORIGIN_ARCHIVE_DIR ||
    path.join(root, '../../video-publisher-desktop-origin'),
);
const base = path.join(root, 'artifacts/origin-tests');
const directory = path.join(base, `baseline-312-${new Date().toISOString().replaceAll(':', '-')}`);
fs.mkdirSync(directory, { recursive: true });
fs.mkdirSync(path.join(directory, 'temp'));
const python = path.join(base, 'venv-312/Scripts/python.exe');
const baseline = JSON.parse(
  fs.readFileSync(path.join(root, 'docs/migration/origin-baseline.json')),
);
const hash = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function sourceIdentity() {
  return baseline.source_snapshot.files.map((file) => ({
    path: file.path,
    sha256: hash(path.join(origin, file.path)),
    matches: hash(path.join(origin, file.path)) === file.sha256,
  }));
}
function caches(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) throw new Error('Unexpected link in frozen source.');
    if (entry.isDirectory()) return caches(file);
    return entry.name.endsWith('.pyc')
      ? [{ path: path.relative(origin, file), sha256: hash(file) }]
      : [];
  });
}
const report = {
  started_at: new Date().toISOString(),
  source_before: sourceIdentity(),
  caches_before: caches(origin),
  results: [],
};
if (report.source_before.some((file) => !file.matches))
  throw new Error('Source differs from frozen baseline.');
const env = {
  ...process.env,
  PYTHONDONTWRITEBYTECODE: '1',
  PYTHONIOENCODING: 'utf-8',
  PYTHONUTF8: '1',
  NODE_PATH: path.join(base, 'ui/node_modules'),
  TEMP: path.join(directory, 'temp'),
  TMP: path.join(directory, 'temp'),
};
function run(name, executable, args, cwd = root) {
  const log = path.join(directory, `${name}.txt`);
  const descriptor = fs.openSync(log, 'wx');
  const start = Date.now();
  let result;
  try {
    result = spawnSync(executable, args, {
      cwd,
      env,
      stdio: ['ignore', descriptor, descriptor],
      timeout: 300000,
      windowsHide: true,
    });
  } finally {
    fs.closeSync(descriptor);
  }
  report.results.push({
    name,
    executable,
    args,
    cwd,
    log: path.relative(root, log),
    exit_code: result.status,
    error: result.error?.message ?? null,
    elapsed_ms: Date.now() - start,
  });
  console.log(`${name}: exit ${result.status}; ${path.relative(root, log)}`);
  return fs.readFileSync(log, 'utf8');
}
try {
  run('packages', python, ['-B', '-m', 'pip', 'freeze', '--all']);
  run(
    'desktop',
    python,
    ['-B', '-m', 'unittest', 'discover', '-p', 'test*.py', '-v'],
    path.join(origin, 'desktop'),
  );
  run(
    'local-ai',
    python,
    ['-B', '-m', 'unittest', 'discover', '-p', 'test*.py', '-v'],
    path.join(origin, 'local-ai-service'),
  );
  run('dom', process.execPath, ['--test', path.join(origin, 'desktop/test_ui.cjs')]);
  const probe = path.join(root, 'tests/origin/audit_runtime.py');
  const py312 = JSON.parse(run('runtime-312', python, ['-B', probe]));
  const py314 = JSON.parse(
    run('runtime-314', path.join(base, 'venv/Scripts/python.exe'), ['-B', probe]),
  );
  report.runtime_comparison = {
    python_312: py312.python,
    python_314: py314.python,
    fixtures_312: { checked: py312.fixture_checks, differences: py312.fixture_differences },
    fixtures_314: { checked: py314.fixture_checks, differences: py314.fixture_differences },
  };
  for (const group of ['folding', 'digits']) {
    const points = new Set([...Object.keys(py312[group]), ...Object.keys(py314[group])]);
    report.runtime_comparison[group] = [...points]
      .filter((point) => py312[group][point] !== py314[group][point])
      .map((point) => ({
        codepoint: `U+${Number(point).toString(16).toUpperCase()}`,
        python_312: py312[group][point] ?? null,
        python_314: py314[group][point] ?? null,
      }));
  }
} finally {
  report.source_after = sourceIdentity();
  report.caches_after = caches(origin);
  report.source_unchanged = report.source_after.every((file) => file.matches);
  report.caches_unchanged =
    JSON.stringify(report.caches_before) === JSON.stringify(report.caches_after);
  report.runner_sha256 = hash(fileURLToPath(import.meta.url));
  report.audit_sha256 = hash(path.join(root, 'tests/origin/audit_runtime.py'));
  report.finished_at = new Date().toISOString();
  fs.writeFileSync(path.join(directory, 'result.json'), JSON.stringify(report, null, 2) + '\n', {
    flag: 'wx',
  });
  console.log(`Report: ${path.relative(root, path.join(directory, 'result.json'))}`);
  if (
    !report.source_unchanged ||
    !report.caches_unchanged ||
    report.results.some((item) => item.exit_code !== 0)
  )
    process.exitCode = 1;
}
