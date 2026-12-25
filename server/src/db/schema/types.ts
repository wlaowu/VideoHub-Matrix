import { customType, timestamp, bigint, numeric } from 'drizzle-orm/pg-core';
export const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' });
export const instant = () => timestamp({ withTimezone: true, precision: 6, mode: 'string' });
export const int64 = () => bigint({ mode: 'bigint' });
export const money = () => numeric({ precision: 20, scale: 6 });
