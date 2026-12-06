export interface PublicConfig {
  botUsername?: string;
  defaultLanguage?: string;
}

declare global {
  interface Window {
    __TELEGRAM_AUTO_POSTER__?: PublicConfig;
  }
}

export function getPublicConfig(): PublicConfig {
  const injected = window.__TELEGRAM_AUTO_POSTER__ ?? {};
  const envBotUsername = import.meta.env?.VITE_BOT_USERNAME?.trim() || undefined;
  return {
    botUsername: injected.botUsername?.trim() || envBotUsername || undefined,
    defaultLanguage: injected.defaultLanguage?.trim() || undefined,
  };
}
