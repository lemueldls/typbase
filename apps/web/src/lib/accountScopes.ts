import type { MaterialSymbol } from "material-symbols";

import { OAUTH_SCOPES } from "@typbase/typing";

export type AccountScopeGroupId =
  | "identity"
  | "sync"
  | "pages"
  | "extensions"
  | "site"
  | "lichen"
  | "install";

/** One plain-language permission group. The raw scopes stay under its details. */
export interface AccountScopeGroup {
  id: AccountScopeGroupId;
  icon: MaterialSymbol;
  titleKey: string;
  bodyKey: string;
  scopes: readonly string[];
  /** Required groups are always requested and cannot be unchecked. */
  required?: boolean;
  /** Checked on a fresh sign-in. */
  defaultSelected?: boolean;
  /** Group that must also be selected for this one to work. */
  requires?: AccountScopeGroupId;
}

const BLOB_SCOPE = "blob:*/*";
const SYNC_SPACE_READ = "space:at.typbase.workspace?authority=*&action=read";
const SYNC_SPACE_WRITE = "space:at.typbase.workspace?authority=*&collection=*";
const SYNC_SPACE_MANAGE = "space:at.typbase.workspace?authority=*&manage=create&manage=update";
const SYNC_SPACE_DELETE = "space:at.typbase.workspace?authority=*&manage=delete";

/** The scopes that make sync work before space deletion joined the group. */
const LEGACY_SYNC_SCOPES = [BLOB_SCOPE, SYNC_SPACE_READ, SYNC_SPACE_WRITE, SYNC_SPACE_MANAGE];

export const ACCOUNT_SCOPE_GROUPS: readonly AccountScopeGroup[] = [
  {
    id: "identity",
    icon: "badge",
    titleKey: "account.scopeIdentity",
    bodyKey: "account.scopeIdentityBody",
    scopes: ["atproto"],
    required: true,
    defaultSelected: true,
  },
  {
    id: "sync",
    icon: "sync",
    titleKey: "account.scopeSync",
    bodyKey: "account.scopeSyncBody",
    scopes: [BLOB_SCOPE, SYNC_SPACE_READ, SYNC_SPACE_WRITE, SYNC_SPACE_MANAGE, SYNC_SPACE_DELETE],
    defaultSelected: true,
  },
  {
    id: "pages",
    icon: "description",
    titleKey: "account.scopePages",
    bodyKey: "account.scopePagesBody",
    scopes: ["repo:at.typbase.post"],
    requires: "sync",
    defaultSelected: true,
  },
  {
    id: "extensions",
    icon: "extension",
    titleKey: "account.scopeExtensions",
    bodyKey: "account.scopeExtensionsBody",
    scopes: [
      BLOB_SCOPE,
      "repo:at.typbase.plugin",
      "repo:at.typbase.pluginRelease",
      "repo:at.typbase.theme",
      "repo:at.typbase.themeRelease",
    ],
    defaultSelected: true,
  },
  {
    id: "site",
    icon: "public",
    titleKey: "account.scopeSite",
    bodyKey: "account.scopeSiteBody",
    scopes: [
      BLOB_SCOPE,
      "repo:place.wisp.fs",
      "repo:place.wisp.settings",
      "repo:place.wisp.subfs",
      "repo:site.standard.publication",
      "repo:site.standard.document",
      "rpc:place.wisp.v2.domain.claimSubdomain?aud=*",
      "rpc:place.wisp.v2.domain.claim?aud=*",
      "rpc:place.wisp.v2.domain.addSite?aud=*",
      "rpc:place.wisp.v2.domain.delete?aud=*",
      "rpc:place.wisp.v2.domain.getList?aud=*",
      "rpc:place.wisp.v2.site.delete?aud=*",
    ],
    defaultSelected: false,
  },
  {
    id: "lichen",
    icon: "menu_book",
    titleKey: "account.scopeLichen",
    bodyKey: "account.scopeLichenBody",
    scopes: ["repo:wiki.lichen.wiki", "repo:wiki.lichen.note", "repo:wiki.lichen.noteRevision"],
    requires: "sync",
    defaultSelected: false,
  },
  {
    id: "install",
    icon: "monitoring",
    titleKey: "account.scopeInstall",
    bodyKey: "account.scopeInstallBody",
    scopes: ["repo:at.typbase.install"],
    defaultSelected: true,
  },
];

export const DEFAULT_SCOPE_GROUP_IDS: readonly AccountScopeGroupId[] = ACCOUNT_SCOPE_GROUPS.filter(
  (group) => group.required || group.defaultSelected,
).map((group) => group.id);

export function accountScopeGroup(id: AccountScopeGroupId): AccountScopeGroup | undefined {
  return ACCOUNT_SCOPE_GROUPS.find((group) => group.id === id);
}

/** Scopes for the selected groups. Required groups and dependencies are added. */
export function scopesForGroups(ids: Iterable<AccountScopeGroupId>): string[] {
  const selected = new Set(ids);
  for (const group of ACCOUNT_SCOPE_GROUPS) {
    if (group.required) selected.add(group.id);
  }

  let changed = true;
  while (changed) {
    changed = false;
    for (const group of ACCOUNT_SCOPE_GROUPS) {
      if (!selected.has(group.id) || !group.requires) continue;
      if (!selected.has(group.requires)) {
        selected.add(group.requires);
        changed = true;
      }
    }
  }

  const scopes = new Set<string>();
  for (const group of ACCOUNT_SCOPE_GROUPS) {
    if (!selected.has(group.id)) continue;
    for (const scope of group.scopes) scopes.add(scope);
  }

  return [...scopes];
}

export function defaultSignInScopes(): string[] {
  return scopesForGroups(DEFAULT_SCOPE_GROUP_IDS);
}

/** Add or remove one group, keeping required groups and dependencies consistent. */
export function withScopeGroup(
  selected: readonly AccountScopeGroupId[],
  id: AccountScopeGroupId,
  enabled: boolean,
): AccountScopeGroupId[] {
  const next = new Set(selected);
  const group = accountScopeGroup(id);
  if (group && !group.required) {
    if (enabled) {
      next.add(id);
      let dependency = group.requires;
      while (dependency) {
        next.add(dependency);
        dependency = accountScopeGroup(dependency)?.requires;
      }
    } else {
      next.delete(id);
      let changed = true;
      while (changed) {
        changed = false;
        for (const candidate of ACCOUNT_SCOPE_GROUPS) {
          if (!next.has(candidate.id) || !candidate.requires) continue;
          if (!next.has(candidate.requires)) {
            next.delete(candidate.id);
            changed = true;
          }
        }
      }
    }
  }
  for (const candidate of ACCOUNT_SCOPE_GROUPS) {
    if (candidate.required) next.add(candidate.id);
  }

  return ACCOUNT_SCOPE_GROUPS.filter((candidate) => next.has(candidate.id)).map(
    (candidate) => candidate.id,
  );
}

export function parseScopeString(scope: unknown): string[] {
  if (typeof scope !== "string") return [];

  return [...new Set(scope.split(/\s+/).filter(Boolean))];
}

/** True when the token grants one space management action (create/update/delete). */
export function hasSpaceManageScope(scopes: readonly string[], action: string): boolean {
  return scopes.some((scope) => {
    const parsed = parseSpaceScope(scope);

    return !!parsed && parsed.manage.includes(action);
  });
}

const DEFAULT_SPACE_ACTIONS = ["read", "create", "update", "delete"] as const;

interface ParsedSpaceScope {
  spaceType: string;
  authority: string;
  skey: string;
  collections: string[] | null;
  actions: string[];
  manage: string[];
}

function parseSpaceScope(scope: string): ParsedSpaceScope | null {
  if (!scope.startsWith("space:")) return null;

  const queryStart = scope.indexOf("?");
  const head = queryStart === -1 ? scope.slice(6) : scope.slice(6, queryStart);
  const params = new URLSearchParams(queryStart === -1 ? "" : scope.slice(queryStart + 1));

  return {
    spaceType: decodeURIComponent(head),
    authority: params.get("authority") ?? "self",
    skey: params.get("skey") ?? "*",
    collections: params.has("collection") ? params.getAll("collection") : null,
    actions: params.has("action") ? params.getAll("action") : [...DEFAULT_SPACE_ACTIONS],
    manage: params.getAll("manage"),
  };
}

/**
 * Providers normalize space scopes at token issuance, expanding a bare space
 * type into its declared collections and reordering params. Match the parsed
 * permission instead of comparing scope strings.
 */
function spaceScopeSatisfies(required: string, granted: string): boolean {
  const want = parseSpaceScope(required);
  const have = parseSpaceScope(granted);
  if (!want || !have) return false;
  if (want.spaceType !== "*" && have.spaceType !== "*" && have.spaceType !== want.spaceType) {
    return false;
  }
  if (
    want.authority === "*"
      ? have.authority !== "*"
      : have.authority !== "*" && have.authority !== want.authority
  ) {
    return false;
  }
  if (want.skey === "*" ? have.skey !== "*" : have.skey !== "*" && have.skey !== want.skey) {
    return false;
  }
  if (want.manage.length) return want.manage.every((op) => have.manage.includes(op));
  if (!want.actions.every((action) => have.actions.includes(action))) return false;
  if (want.actions.every((action) => action === "read" || action === "read_self")) return true;
  if (!want.collections || !have.collections) return false;
  if (want.collections.includes("*")) return have.collections.includes("*");

  return want.collections.every(
    (collection) => have.collections!.includes("*") || have.collections!.includes(collection),
  );
}

function scopeGranted(scopes: readonly string[], required: string): boolean {
  return (
    scopes.includes(required) ||
    (required.startsWith("space:") &&
      scopes.some((candidate) => spaceScopeSatisfies(required, candidate)))
  );
}

/**
 * True when the token has the sync scopes from before space deletion joined
 * the group. Used so older grants keep syncing until the user updates them.
 */
export function hasSyncScopes(scopes: readonly string[]): boolean {
  return LEGACY_SYNC_SCOPES.every((required) => scopeGranted(scopes, required));
}

/** Groups whose scopes and dependencies are all present in a granted scope string. */
export function grantedScopeGroups(scopes: readonly string[]): AccountScopeGroupId[] {
  const granted = [...scopes];
  const satisfied = (id: AccountScopeGroupId): boolean => {
    const group = accountScopeGroup(id);
    if (!group) return false;
    // Grants from before deletion joined sync still count as sync.
    if (id === "sync" && hasSyncScopes(granted)) return true;
    const hasScopes = group.scopes.every((required) => scopeGranted(granted, required));
    if (!hasScopes) return false;

    return !group.requires || satisfied(group.requires);
  };

  return ACCOUNT_SCOPE_GROUPS.filter((group) => satisfied(group.id)).map((group) => group.id);
}

/** Every raw scope the groups above account for. Used by the coverage test. */
export function groupedAccountScopes(): string[] {
  return [...new Set(ACCOUNT_SCOPE_GROUPS.flatMap((group) => [...group.scopes]))];
}

/** Scopes that `OAUTH_SCOPES` adds but no group explains. Should stay empty. */
export function uncoveredAccountScopes(): string[] {
  const grouped = new Set(groupedAccountScopes());

  return OAUTH_SCOPES.filter((scope) => !grouped.has(scope));
}

/** Grouped scopes that the client does not request. Should stay empty. */
export function staleAccountScopes(): string[] {
  const requested = new Set(OAUTH_SCOPES);

  return groupedAccountScopes().filter((scope) => !requested.has(scope));
}
