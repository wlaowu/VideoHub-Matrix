import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { open, link, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';

// A custom-format archive is published only after pg_dump and fsync succeed.
// Linking within the destination directory atomically refuses an existing backup.
export async function backup(connectionString: string, destination: string) {
  const url = new URL(connectionString);
  const env = { ...process.env };
  const password = url.searchParams.get('password') ?? decodeURIComponent(url.password);
  if (password) env.PGPASSWORD = password;
  url.password = '';
  url.searchParams.delete('password');
  const temporary = path.join(path.dirname(destination), '.pgdump-' + randomUUID());
  const file = await open(temporary, 'wx', 0o600);
  try {
    const child = spawn(
      'pg_dump',
      ['--no-password', '--format=custom', '--no-acl', '--no-owner', '--dbname', url.href],
      { stdio: ['ignore', file.fd, 'inherit'], env },
    );
    const [code] = await once(child, 'close');
    if (code !== 0) throw new Error('PG_DUMP_FAILED');
    await file.sync();
    await link(temporary, destination);
  } finally {
    try {
      await file.close();
    } finally {
      await unlink(temporary);
    }
  }
}
