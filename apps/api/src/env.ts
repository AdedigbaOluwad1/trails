export type AppEnv = Env & {
  AI_GATEWAY_AUTH_TOKEN?: string;
  SECRETS_MASTER_KEY?: string;
  PLATFORM_OPERATORS?: string;
  /** Seeded as a platform admin the first time anyone signs in with a password. */
  ADMIN_EMAIL?: string;
  ADMIN_PASSWORD?: string;
  /** Signs the admin session cookie. At least 32 random characters. A Worker secret. */
  SESSION_SECRET?: string;
  /** true or false. Defaults to true unless AUTH_MODE is dev. Admins and platform operators then need an authenticator code after the password. */
  REQUIRE_MFA?: string;
  /** Dev only: lets the gateway and webhooks reach http://localhost. Ignored outside AUTH_MODE=dev. */
  ALLOW_LOCAL_EGRESS?: string;
  TRAILS_MODE?: string;
  SEALED_ALLOWED_HOSTS?: string;
  PLATFORM_MFA_ENFORCED_BY_ACCESS?: string;
  /** PKCS8 Ed25519 private key, base64. Signs ledger blocks. A Worker secret. */
  LEDGER_SIGNING_KEY?: string;
  /** The key being replaced, supplied only while a rotation is announced. */
  LEDGER_SIGNING_KEY_PREVIOUS?: string;
  LEDGER_SEAL_MAX_ENTRIES?: string;
  LEDGER_SEAL_MAX_AGE_SECONDS?: string;
  /** Comma-separated anchor kinds to record for each block. */
  LEDGER_ANCHOR_KINDS?: string;
  [key: `AI_KEY_${string}`]: string | undefined;
};
