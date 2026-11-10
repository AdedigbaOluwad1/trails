import type { StaffRole } from '@trails/shared';
import type { ConfigService } from './config/service';
import type { Db } from './db/client';
import type { AppEnv } from './env';

export interface AuthUser {
  email: string;
  role: StaffRole;
  name?: string;
  staffId?: string;
  authMode?: 'dev' | 'access';
  signedInAt?: number | null;
}

export type HonoEnv = {
  Bindings: AppEnv;
  Variables: {
    requestId: string;
    user: AuthUser;
    db: Db;
    config: ConfigService;
    fetchFn: typeof fetch;
    enqueue: (disputeId: string) => Promise<void>;
  };
};
