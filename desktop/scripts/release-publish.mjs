import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { digest, safeRelative } from './package-resources.mjs';

const [operation, supplied, previous] = process.argv.slice(2);
if (!['candidate', 'stable', 'withdraw'].includes(operation))
  throw new Error('请选择 candidate、stable 或 withdraw。');
let command;
let directory;
let installer;
if (operation === 'withdraw') {
  if (!/^[a-f0-9]{64}$/u.test(supplied) || previous)
    throw new Error('撤回需要当前稳定索引的 SHA256。');
  command = `withdraw ${supplied}`;
} else {
  directory = path.resolve(supplied);
  const manifest = JSON.parse(await fs.readFile(path.join(directory, 'latest.json'), 'utf8'));
  if (!/^\d+\.\d+\.\d+$/u.test(manifest.version)) throw new Error('候选版本无效。');
  installer = safeRelative(
    new URL(manifest.platforms['windows-x86_64'].url).pathname.split('/').at(-1),
  );
  if (installer.includes('/')) throw new Error('候选文件名无效。');
  if (operation === 'candidate') {
    if (previous) throw new Error('候选发布只接受一个目录。');
    command = `candidate ${manifest.version}`;
  } else {
    if (!/^(?:none|[a-f0-9]{64})$/u.test(previous ?? ''))
      throw new Error('稳定发布需要明确的旧索引摘要，首次使用 none。');
    const artifactHash = manifest.platforms['windows-x86_64'].sha256;
    if (!/^[a-f0-9]{64}$/u.test(artifactHash)) throw new Error('候选摘要无效。');
    command = `stable ${manifest.version} ${artifactHash} ${digest(await fs.readFile(path.join(directory, 'latest.json')))} ${previous}`;
  }
}
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'publisher-release-ssh-'));
try {
  const key = process.env.PUBLISHER_RELEASE_SSH_KEY
    ? path.join(temporary, 'key')
    : path.join(process.env.LOCALAPPDATA ?? '', 'PublisherReleaseKeys/publisher-release-ssh');
  if (process.env.PUBLISHER_RELEASE_SSH_KEY)
    await fs.writeFile(key, process.env.PUBLISHER_RELEASE_SSH_KEY.replaceAll('\r', ''), {
      mode: 0o600,
    });
  const known = process.env.PUBLISHER_RELEASE_KNOWN_HOSTS
    ? path.join(temporary, 'known_hosts')
    : path.join(os.homedir(), '.ssh/known_hosts');
  if (process.env.PUBLISHER_RELEASE_KNOWN_HOSTS)
    await fs.writeFile(known, process.env.PUBLISHER_RELEASE_KNOWN_HOSTS);
  const ssh = spawn(
    'ssh',
    [
      '-o',
      'BatchMode=yes',
      '-o',
      'StrictHostKeyChecking=yes',
      '-o',
      'IdentitiesOnly=yes',
      '-o',
      `UserKnownHostsFile=${known}`,
      '-i',
      key,
      'publisher-release@43.152.236.204',
      command,
    ],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] },
  );
  let output = '';
  let error = '';
  ssh.stdout.on('data', (chunk) => {
    output += chunk;
  });
  ssh.stderr.on('data', (chunk) => {
    error += chunk;
  });
  const complete = new Promise((resolve, reject) => {
    ssh.once('error', reject);
    ssh.once('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`发布未完成 ${error.trim()}`)),
    );
  });
  let archiveComplete = Promise.resolve();
  if (operation === 'candidate') {
    const tar = spawn('tar', ['-cf', '-', '-C', directory, 'latest.json', installer], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    tar.stdout.pipe(ssh.stdin);
    archiveComplete = new Promise((resolve, reject) => {
      tar.once('error', reject);
      tar.once('exit', (code) =>
        code === 0 ? resolve() : reject(new Error('候选传输归档未完成。')),
      );
    });
  } else ssh.stdin.end();
  await Promise.all([complete, archiveComplete]);
  const receipt = JSON.parse(output);
  if (directory)
    await fs.writeFile(
      path.join(directory, `${operation}-publication.json`),
      JSON.stringify(receipt, null, 2) + '\n',
    );
  console.log(JSON.stringify(receipt));
} finally {
  // This directory was created by this process and contains only its temporary SSH material.
  if (path.dirname(temporary) !== path.resolve(os.tmpdir())) throw new Error('临时目录边界异常。');
  await fs.rm(temporary, { recursive: true, force: true });
}
