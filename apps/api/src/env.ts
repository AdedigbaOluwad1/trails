export type AppEnv = Env & {
  AI_GATEWAY_AUTH_TOKEN?: string;
  SECRETS_MASTER_KEY?: string;
  PLATFORM_OPERATORS?: string;
  /** Dev only: lets the gateway and webhooks reach http://localhost. Ignored outside AUTH_MODE=dev. */
  ALLOW_LOCAL_EGRESS?: string;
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
