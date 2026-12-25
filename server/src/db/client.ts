import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
export function createDatabase(connectionString: string) {
  if (!connectionString || !/^postgres(?:ql)?:\/\//.test(connectionString))
    throw new Error('DATABASE_URL_REQUIRED');
  const pool = new pg.Pool({
    connectionString,
    max: 12,
    connectionTimeoutMillis: 4000,
    statement_timeout: 8000,
    idle_in_transaction_session_timeout: 10000,
    application_name: 'videobuddy-youtube',
  });
  pool.on('error', () => console.error('PostgreSQL idle connection lost'));
  return { pool, db: drizzle(pool, { casing: 'snake_case' }) };
}
export type Db = ReturnType<typeof createDatabase>['db'];

export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
