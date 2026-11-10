/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_ICONS_MODE?: 'api' | 'offline';
  readonly VITE_MOCK?: '0' | '1';
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
