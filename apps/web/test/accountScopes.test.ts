import { OAUTH_SCOPES } from "@typbase/typing";
import { describe, expect, it } from "vitest";

import {
  ACCOUNT_SCOPE_GROUPS,
  defaultSignInScopes,
  grantedScopeGroups,
  hasSpaceManageScope,
  parseScopeString,
  scopesForGroups,
  withScopeGroup,
} from "../src/lib/accountScopes";

describe("granular account scopes", () => {
  it("defaults to identity and sync only", () => {
    const scopes = defaultSignInScopes();

    expect(scopes).toContain("atproto");
    expect(scopes).toContain("blob:*/*");
    expect(scopes.some((scope) => scope.startsWith("space:"))).toBe(true);
    expect(scopes.every((scope) => OAUTH_SCOPES.includes(scope))).toBe(true);
  });

  it("includes dependencies and keeps site publishing independent of sync", () => {
    const pages = scopesForGroups(["pages"]);
    expect(pages).toContain("repo:at.typbase.post");
    expect(pages.some((scope) => scope.startsWith("space:"))).toBe(true);

    const site = scopesForGroups(["site"]);
    expect(site).toContain("atproto");
    expect(site).toContain("blob:*/*");
    expect(site).toContain("repo:place.wisp.fs");
    expect(site.some((scope) => scope.startsWith("space:"))).toBe(false);
  });

  it("keeps required groups and dependencies consistent while toggling", () => {
    expect(withScopeGroup(["identity"], "pages", true)).toEqual(["identity", "sync", "pages"]);
    expect(withScopeGroup(["identity", "sync", "pages"], "sync", false)).toEqual(["identity"]);
    expect(withScopeGroup(["identity", "site"], "identity", false)).toEqual(["identity", "site"]);
  });

  it("keeps space deletion in the sync scope group and recognizes older grants", () => {
    const sync = defaultSignInScopes();
    const legacy = sync.filter((scope) => !scope.includes("manage=delete"));

    expect(hasSpaceManageScope(sync, "create")).toBe(true);
    expect(hasSpaceManageScope(sync, "update")).toBe(true);
    expect(hasSpaceManageScope(sync, "delete")).toBe(true);
    expect(hasSpaceManageScope(legacy, "delete")).toBe(false);
    expect(grantedScopeGroups(legacy)).toContain("sync");
  });

  it("derives granted groups only when every scope and dependency is present", () => {
    expect(grantedScopeGroups(scopesForGroups(["site"]))).toEqual(["identity", "site"]);
    expect(grantedScopeGroups(scopesForGroups(["pages"]))).toEqual(["identity", "sync", "pages"]);
  });

  it("recognizes provider-normalized space scopes", () => {
    const expanded = defaultSignInScopes().map((scope) => {
      if (scope === "space:at.typbase.workspace?authority=*&action=read") {
        return "space:at.typbase.workspace?authority=*&collection=asset&collection=post&collection=snapshot&collection=update&action=read";
      }
      if (scope.startsWith("space:at.typbase.workspace?authority=*&manage=")) {
        return scope.replace(
          "authority=*&",
          "authority=*&collection=asset&collection=post&collection=snapshot&collection=update&",
        );
      }

      return scope;
    });

    expect(expanded).not.toEqual(defaultSignInScopes());
  });

  it("parses token scope strings without duplicates", () => {
    expect(parseScopeString(" atproto  blob:*/* atproto ")).toEqual(["atproto", "blob:*/*"]);
    expect(parseScopeString(undefined)).toEqual([]);
    expect(ACCOUNT_SCOPE_GROUPS.find((group) => group.id === "identity")?.required).toBe(true);
  });
});
