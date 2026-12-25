import type { Db } from '../../db/client.ts';
import type { PowerTokens } from '../../infra/powertokens.ts';

export type YoutubeContext = {
  db: Db;
  work?: import('../../http/drain.ts').ServiceWork;
  power?: PowerTokens;
  memberVault?: Buffer;
  pointsPerYuan?: string;
  expectedKeyPrefix?: string;
  secret: Buffer;
  mailer?: {
    sendCode(email: string, code: string): Promise<void>;
    sendTest?(email: string): Promise<void>;
    createCode?(): string;
  };
  smtpEnv?: NodeJS.ProcessEnv;
  origin?: string;
};
