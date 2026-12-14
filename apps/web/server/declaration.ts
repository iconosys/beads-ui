import { loadDeclaration } from "@tailnet-app-kit/core/declaration";

export const declarationPath = new URL("../webapp.toml", import.meta.url);
export const declaration = loadDeclaration(declarationPath);
export const memberBasePath = `/${declaration.id}/`;

export const liveClientDefines = {
  __POLL_INTERVAL_SECONDS__: JSON.stringify(declaration.poll_interval_seconds),
  __MAX_BACKOFF_SECONDS__: JSON.stringify(declaration.max_backoff_seconds),
};
