import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { root } from './environment.mjs';

const directory = path.join(process.env.LOCALAPPDATA, 'PublisherReleaseKeys');
const privateKey = path.join(directory, 'publisher-updates.key');
const passwordFile = path.join(directory, 'password.dpapi');

function powershell(script, input) {
  const result = spawnSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      'Add-Type -AssemblyName System.Security; ' + script,
    ],
    {
      input,
      encoding: 'utf8',
      windowsHide: true,
    },
  );
  if (result.status !== 0) throw new Error('发布密钥保护操作失败。');
  return result.stdout.trim();
}

export async function signingEnvironment() {
  if (process.env.TAURI_SIGNING_PRIVATE_KEY) return process.env;
  const encrypted = await fs.readFile(passwordFile);
  const password = powershell(
    '$b=[Convert]::FromBase64String([Console]::In.ReadToEnd()); [Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser))',
    encrypted.toString('base64'),
  );
  return {
    ...process.env,
    TAURI_SIGNING_PRIVATE_KEY: await fs.readFile(privateKey, 'utf8'),
    TAURI_SIGNING_PRIVATE_KEY_PASSWORD: password,
  };
}

export async function initializeSigning() {
  await fs.mkdir(directory, { recursive: true });
  const sid = powershell('[Security.Principal.WindowsIdentity]::GetCurrent().User.Value');
  const acl = spawnSync(
    'icacls.exe',
    [directory, '/inheritance:r', '/grant:r', `*${sid}:(OI)(CI)F`, '*S-1-5-18:(OI)(CI)F'],
    { windowsHide: true },
  );
  if (acl.status !== 0) throw new Error('发布密钥目录权限设置失败。');
  try {
    await fs.access(privateKey);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const password = crypto.randomBytes(48).toString('base64url');
    const encrypted = powershell(
      '$b=[Text.Encoding]::UTF8.GetBytes([Console]::In.ReadToEnd()); [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser))',
      password,
    );
    await fs.writeFile(passwordFile, Buffer.from(encrypted, 'base64'), { flag: 'wx' });
    const result = spawnSync(
      process.execPath,
      [
        path.join(root, 'node_modules/@tauri-apps/cli/tauri.js'),
        'signer',
        'generate',
        '--ci',
        '-w',
        privateKey,
        '-p',
        password,
      ],
      { encoding: 'utf8', windowsHide: true },
    );
    if (result.status !== 0) throw new Error('更新签名密钥生成失败。');
  }
  const pubkey = (await fs.readFile(privateKey + '.pub', 'utf8')).trim();
  await fs.copyFile(privateKey, path.join(directory, 'publisher-updates.backup.key'));
  await fs.copyFile(passwordFile, path.join(directory, 'password.backup.dpapi'));
  return pubkey;
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.join(root, 'scripts/release-signing.mjs')
) {
  const pubkey = await initializeSigning();
  const config = {
    schemaVersion: 1,
    identifier: 'io.github.wlaowu.video-publisher-desktop',
    product: 'publisher',
    endpoint: 'https://videokit.live/publisher/desktop/updates/stable/latest.json',
    pubkey,
  };
  await fs.writeFile(
    path.join(root, 'packaging/release.json'),
    JSON.stringify(config, null, 2) + '\n',
  );
  console.log('更新公钥和发行配置已写入，私钥由当前 Windows 用户保护。');
}
