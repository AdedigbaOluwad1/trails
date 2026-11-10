export type AppEnv = Env & {
  AI_GATEWAY_AUTH_TOKEN?: string;
  SECRETS_MASTER_KEY?: string;
  [key: `AI_KEY_${string}`]: string | undefined;
};
