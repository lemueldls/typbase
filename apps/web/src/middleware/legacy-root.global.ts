import { APP_PATH, hasReturningAppState } from "~/lib/workspaceRoute";

const APP_QUERY_KEYS = ["page", "mode", "view", "aside", "signin", "atpstate"] as const;

function hasOAuthCallback(params: URLSearchParams): boolean {
  return params.has("state") && (params.has("code") || params.has("error"));
}

function isLegacyAppLocation(query: Readonly<Record<string, unknown>>, hash: string): boolean {
  const hashParams = new URLSearchParams(hash.replace(/^#/, ""));
  const searchParams = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (typeof value === "string") searchParams.set(key, value);
  }

  const hasAppKey =
    APP_QUERY_KEYS.some((key) => searchParams.has(key)) ||
    APP_QUERY_KEYS.some((key) => hashParams.has(key));
  if (hasAppKey) return true;

  return hasOAuthCallback(searchParams) || hasOAuthCallback(hashParams);
}

export default defineNuxtRouteMiddleware((to) => {
  if (to.path !== "/") return;
  if (isLegacyAppLocation(to.query, to.hash)) {
    return navigateTo({ path: APP_PATH, query: to.query, hash: to.hash }, { replace: true });
  }

  if (Object.keys(to.query).length > 0 || to.hash) return;
  if (!hasReturningAppState()) return;

  return navigateTo(APP_PATH, { replace: true });
});
