import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { fileURLToPath } from 'node:url';
import { createDatabase } from './db/client.ts';
import { backup } from './db/backup.ts';
import { bootstrapAdmin } from './modules/auth/admin.ts';
const { db, pool } = createDatabase(process.env.DATABASE_URL ?? '');
try {
  const [command, ...args] = process.argv.slice(2);
  if (command === 'migrate' && !args.length) {
    const connection = await pool.connect();
    try {
      // Serialize concurrent fresh installs before Drizzle creates its journal.
      await connection.query(
        "SELECT pg_advisory_lock(hashtextextended('videobuddy-youtube-migrations',0))",
      );
      await migrate(drizzle(connection), {
        migrationsFolder: fileURLToPath(new URL('./db/migrations/', import.meta.url)),
      });
    } finally {
      connection.release(true);
    }
  } else if (
    command === 'bootstrap-admin' &&
    (!args.length || (args.length === 1 && args[0] === '--reset'))
  ) {
    if (process.stdin.isTTY) throw new Error('pipe password on stdin');
    let bytes = 0;
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) {
      bytes += chunk.length;
      if (bytes > 132) throw new Error('PASSWORD_INVALID');
      chunks.push(chunk);
    }
    await bootstrapAdmin(
      db,
      Buffer.concat(chunks)
        .toString('utf8')
        .replace(/\r?\n$/, ''),
      { reset: args[0] === '--reset' },
    );
  } else if (command === 'backup' && args.length === 1) {
    await backup(process.env.DATABASE_URL!, args[0]);
  } else throw new Error('usage: migrate | bootstrap-admin [--reset] | backup <file>');
} finally {
  await pool.end();
}
