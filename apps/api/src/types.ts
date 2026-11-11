import type { StaffRole } from '@trails/shared';
import type { ConfigService } from './config/service';
import type { Db } from './db/client';
import type { Scope } from './db/scope';
import type { AppEnv } from './env';

export interface AuthUser {
  email: string;
  role: StaffRole;
  workspaceId?: string;
  name?: string;
  staffId?: string;
  authMode?: 'dev' | 'access';
  signedInAt?: number | null;
  plane?: 'workspace' | 'platform';
  mfaVerified?: boolean;
  mustChangePassword?: boolean;
  credentialHash?: string | null;
  sessionExpiresAt?: number;
}

export type HonoEnv = {
  Bindings: AppEnv;
  Variables: {
    requestId: string;
    apiKeyId?: string;
    user: AuthUser;
    scope: Scope;
    db: Db;
    config: ConfigService;
    fetchFn: typeof fetch;
    enqueue: (disputeId: string) => Promise<void>;
    enqueueCase: (scope: Scope, caseId: string) => Promise<void>;
  };
};
