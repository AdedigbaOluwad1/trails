export type AppEnv = Env & {
  AI_GATEWAY_AUTH_TOKEN?: string;
  [key: `AI_KEY_${string}`]: string | undefined;
};
