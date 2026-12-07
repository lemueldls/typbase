/**
 * atproto surface shared by the server and the browser client. Strings only:
 * the Nitro routes serve the OAuth client metadata and must advertise exactly
 * the scopes the client requests, and importing the spaces package (which
 * pulls browser-only OAuth code) into a Nitro route is not worth it. The paths
 * here are the same options the browser client hands to airspace's
 * `createBrowserOAuth`, so the served documents cannot drift from the client.
 */

/**
 * Scopes requested at sign-in, verified against @atproto/oauth-scopes
 * 0.0.0-spaces-alpha-20261124235736 and the PDS's own space scope checks.
 * `collection=*` covers read/create/update/delete on space records, and
 * `manage=create` creates a space. `manage=update` covers policy changes and
 * member management (`com.atproto.memberspace.putMembers` and
 * `removeMembers`). The wildcard blob scope covers the post HTML/PDF uploads
 * and future assets. Wide by design: access is per user, and a workspace gets
 * its own skey.
 */
export const OAUTH_SCOPES: readonly string[] = [
  "atproto",
  "blob:*/*",
  "space:at.typbase.workspace?authority=*&action=read",
  "space:at.typbase.workspace?authority=*&collection=*",
  "space:at.typbase.workspace?authority=*&manage=create&manage=update",
  "repo:at.typbase.post",
  "repo:at.typbase.plugin",
  "repo:at.typbase.pluginRelease",
  "repo:at.typbase.theme",
  "repo:at.typbase.themeRelease",
  "repo:at.typbase.install",
  // Site publishing writes the public wisp.place manifest and Standard.site
  // discovery records. Domain management goes through wisp.place's service XRPC.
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
];

/** `client_name` in both OAuth client metadata documents. */
export const OAUTH_CLIENT_NAME = "typbase";

/**
 * Web client metadata document, served at the URL used as `client_id`.
 * airspace's `clientMetadata()` defaults to this path. The constant is passed
 * explicitly so the route and the client cannot disagree.
 */
export const OAUTH_METADATA_PATH = "/oauth-client-metadata.json";

/**
 * Redirect target for the web client: the app root, not a dedicated route.
 * The browser client only processes a callback when `findRedirectUrl()`
 * matches the current location against a registered URI, and a server-side
 * bounce would drop the params before that check.
 */
export const OAUTH_REDIRECT_PATH = "/";

/**
 * Native (Tauri) client metadata document. A discoverable client's
 * private-use redirect scheme has to be the client_id's FQDN in reverse, so
 * the deployed `typbase.at` client uses `at.typbase`.
 */
export const NATIVE_OAUTH_METADATA_PATH = "/oauth-client-metadata/native.json";

/**
 * Redirect URI for the native shells (Tauri), registered in the document
 * above. The OS opens Typbase with the response instead of a page redirect.
 */
export const NATIVE_OAUTH_REDIRECT_URI = "at.typbase:/oauth" as const;
