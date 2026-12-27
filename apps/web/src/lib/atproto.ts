import type { AssetSyncStatus, NativeAuth, OAuthSession, SignInOptions } from "@typbase/spaces";
import type { LocalState, WorkspaceStore } from "@typbase/storage";
import type { WorkspaceSpaceRef, WorkspaceSpaceRole } from "@typbase/typing";

import {
  AssetSync,
  accountServesSpaces,
  createAirspaceTransport,
  createAssetRemote,
  createSharedAssetRemote,
  createSharedTransport,
  decodeRecordBytes,
  listPublishedWorkspaceMembers,
  openSharedWorkspaceSpace,
  parseWorkspaceSpaceRef,
} from "@typbase/spaces";
import {
  OAuthSignInError,
  RelayClient,
  SessionManager,
  TypbaseSync,
  WORKSPACE_SPACE_TYPE,
  createWorkspaceClient,
  workspaceSpaceRef,
  workspaceSpaceUri,
  type WorkspaceClient,
} from "@typbase/spaces";
import { workspaceNameFromSnapshot } from "@typbase/storage";
import { OAUTH_REDIRECT_PATH, OAUTH_SCOPES } from "@typbase/typing";
import { NATIVE_OAUTH_METADATA_PATH } from "@typbase/typing";

import type { PublicProfile } from "~/lib/actor";
import type { AtprotoAccount } from "~/lib/atprotoAccounts";
import type { LocalPresence, Persona, PresenceData } from "~/lib/presence";

import { grantedScopeGroups, hasSpaceManageScope, scopesForGroups } from "~/lib/accountScopes";
import { fetchPublicProfile } from "~/lib/actor";
import { createAssetHost } from "~/lib/assetHost";
import { readAccounts, writeAccounts } from "~/lib/atprotoAccounts";
import { installRecordValue } from "~/lib/installRecord";
import { createNativeAuth } from "~/lib/nativeAuth";
import { takeOAuthCallback } from "~/lib/oauthCallback";
import {
  consumePassportCallback,
  issuePassportLogin,
  takePassportCallback,
} from "~/lib/passportAuth";
import { parsePresence } from "~/lib/presence";
import { createSyncHost } from "~/lib/syncHost";
import { withTimeout } from "~/lib/timeout";

export type { AtprotoAccount } from "~/lib/atprotoAccounts";

const INSTALL_RECORD_OPT_OUT_PREFIX = "typbase:installRecordOptOut:";

/** Device-wide, because the install record belongs to the account, not a workspace. */
function isInstallRecordOptedOut(did: string): boolean {
  try {
    return (
      typeof localStorage !== "undefined" &&
      localStorage.getItem(`${INSTALL_RECORD_OPT_OUT_PREFIX}${did}`) === "1"
    );
  } catch {
    return false;
  }
}

function setInstallRecordOptedOut(did: string): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(`${INSTALL_RECORD_OPT_OUT_PREFIX}${did}`, "1");
    }
  } catch {
    // The delete still ran. A blocked storage write only means the next attach may rewrite it.
  }
}

export type { CursorState, Persona, PresenceData } from "~/lib/presence";

export interface AtprotoStatus {
  signedIn: boolean;
  /**
   * True once a workspace space is attached. A signed-in account whose PDS
   * does not support Spaces stays false, so the UI can say sync is off.
   */
  syncing: boolean;
  did: string | null;
  /** Public identity and profile fields once the session resolves them. */
  profile: PublicProfile | null;
  spaceUri: string | null;
  pendingUpdates: number;
  lastExportAt: number;
  lastImportAt: number;
  /** Content-addressed blobs moving between this device and the space. */
  assets: AssetSyncStatus;
  members: Array<{ did: string; handle: string | null; read: boolean; write: boolean }>;
  /** Owner, editor, or viewer, when a space is attached. */
  spaceRole: WorkspaceSpaceRole | null;
  /** True when the space is read-only in this app. */
  readOnly: boolean;
  relayConnected: boolean;
  error: string | null;
  /** OAuth scopes granted to the active session. Empty when signed out. */
  scopes: readonly string[];
  /** Accounts saved on this device, active account first when just used. */
  accounts: AtprotoAccount[];
}

/** One workspace space the signed-in account has written to. */
export interface WorkspaceSpaceSummary {
  /** The space rkey, which is the key the workspace syncs under. */
  id: string;
  uri: string;
  /** Account that owns the space. */
  ownerDid: string;
  /** Display name read from the workspace snapshot, when one is available. */
  name?: string;
}

export class AtprotoService {
  private sessions!: SessionManager;
  private sessionRef: OAuthSession | null = null;
  private airspace: WorkspaceClient | null = null;
  private sharedSpace: Awaited<ReturnType<typeof openSharedWorkspaceSpace>> | null = null;
  private sync: TypbaseSync | null = null;
  private assetSync: AssetSync | null = null;
  private membersTimer: ReturnType<typeof setInterval> | undefined;
  private assetWakeTimer: ReturnType<typeof setTimeout> | undefined;
  private relay: RelayClient | null = null;
  private relayKey: string | null = null;
  private commitUnsubscribe: (() => void) | undefined;
  private localPresence: (LocalPresence & { persona: Persona }) | null = null;
  private presence = new Map<string, PresenceData>();
  private presenceCache: Map<string, PresenceData> | null = null;
  private listeners = new Set<() => void>();
  private relayVersions = new Map<string, string>();
  private statusDid: string | null = null;
  private statusProfile: PublicProfile | null = null;
  private statusError: string | null = null;
  private members: Array<{ did: string; handle: string | null; read: boolean; write: boolean }> =
    [];
  private spaceRole: WorkspaceSpaceRole | null = null;
  private spaceUriValue: string | null = null;
  private accounts: AtprotoAccount[] = [];
  private grantedScopes: string[] = [];
  private nativeAuth: NativeAuth | null = null;
  private attachEpoch = 0;
  private disposed = false;

  private constructor(
    private readonly store: WorkspaceStore,
    private readonly local: LocalState,
    private readonly opts: {
      appUrl: string;
      oauthOrigin: string;
      handleResolver?: string;
      proxyUrl?: string;
      space?: WorkspaceSpaceRef;
      role?: WorkspaceSpaceRole;
    },
  ) {}

  static async init(
    store: WorkspaceStore,
    local: LocalState,
    opts: {
      appUrl: string;
      oauthOrigin: string;
      handleResolver?: string;
      proxyUrl?: string;
      space?: WorkspaceSpaceRef;
      role?: WorkspaceSpaceRole;
    },
  ): Promise<AtprotoService> {
    const service = new AtprotoService(store, local, opts);
    await service.restore();

    return service;
  }

  private async restore(): Promise<void> {
    this.accounts = readAccounts();
    const origin = this.opts.appUrl.replace(/\/$/, "");
    // Native shells always sign in through the system browser and a deep
    // link, dev included, so their client id is the deployed origin's
    // metadata document rather than the page origin.
    const nativeAuth = createNativeAuth();
    this.nativeAuth = nativeAuth;
    const webCallback = nativeAuth ? undefined : (takeOAuthCallback() ?? undefined);
    const passportIdentifier = nativeAuth ? null : takePassportCallback();
    const oauthOrigin = this.opts.oauthOrigin.replace(/\/$/, "");
    this.sessions = new SessionManager(
      origin,
      (session) => {
        if (!session) {
          this.statusDid = null;
          this.statusProfile = null;
          this.detach();
        }
        this.emit();
      },
      {
        ...(nativeAuth
          ? { clientId: `${oauthOrigin}${NATIVE_OAUTH_METADATA_PATH}`, nativeAuth }
          : {}),
        ...(this.opts.handleResolver ? { handleResolver: this.opts.handleResolver } : {}),
      },
    );

    if (passportIdentifier) {
      try {
        await this.sessions.login(passportIdentifier);
      } catch (cause) {
        this.setError(
          cause instanceof OAuthSignInError ? cause.message : `Sign-in failed: ${String(cause)}`,
        );
      }
    }

    // The OAuth client init touches IndexedDB and fetches the client
    // metadata. In an odd browser context it can stall. Bounded here so a
    // hung restore degrades to guest instead of stalling the boot step.
    const session = await withTimeout(
      this.sessions.restore(webCallback),
      8_000,
      "OAuth session restore",
    ).catch((cause) => {
      this.setError(
        cause instanceof OAuthSignInError
          ? cause.message
          : `Session restore failed: ${String(cause)}`,
      );

      return null;
    });
    if (this.disposed || !session) return;

    this.sessionRef = session;
    this.statusDid = session.did;
    this.recordActiveAccount(session.did);
    this.emit();
    void this.refreshProfile();
  }

  /**
   * Attaches the workspace space and starts sync. Split from init so slow PDS
   * calls and the first pull never block the account UI.
   */
  async start(): Promise<void> {
    if (this.disposed) return;

    try {
      await this.attach();
    } catch (error) {
      if (!this.disposed) this.setError(`Space setup failed: ${String(error)}`);
    }
    this.emit();
  }

  /** Public app origin, used for stable links in public records. */
  get appUrl(): string {
    return this.opts.appUrl.replace(/\/+$/, "");
  }

  get status(): AtprotoStatus {
    const syncStatus = this.sync?.status();

    return {
      signedIn: this.statusDid !== null,
      syncing: this.sync !== null,
      did: this.statusDid,
      profile: this.statusProfile,
      spaceUri: this.sync ? this.spaceUriValue : null,
      spaceRole: this.spaceRole,
      readOnly: this.spaceRole === "viewer",
      pendingUpdates: syncStatus?.pending ?? 0,
      lastExportAt: syncStatus?.lastExportAt ?? 0,
      lastImportAt: syncStatus?.lastImportAt ?? 0,
      assets: this.assetSync?.status() ?? {
        syncing: false,
        pending: 0,
        revision: 0,
        lastSyncedAt: 0,
        error: null,
      },
      members: this.members,
      relayConnected: this.relay?.connected ?? false,
      error: this.statusError,
      scopes: [...this.grantedScopes],
      accounts: this.accounts,
    };
  }

  async signIn(identifier: string, options?: SignInOptions): Promise<void> {
    // A failure from an earlier attempt should not linger in the status line
    // once the user retries.
    this.setError(null);

    let session: OAuthSession;
    try {
      session = await this.sessions.login(identifier, options);
    } catch (error) {
      // A loopback guard or a rejected authorization. The caller surfaces the
      // message. The status line shows it for anyone else reading the popover.
      this.setError(`Sign-in failed: ${String(error)}`);
      throw error;
    }

    if (this.disposed) return;

    this.detach();
    this.sessionRef = session;
    this.statusDid = session.did;
    this.statusProfile = null;
    this.members = [];
    this.recordActiveAccount(session.did);

    try {
      await this.attach();
    } catch (error) {
      this.setError(`Space setup failed: ${String(error)}`);
    }
    this.emit();
    void this.refreshProfile();
  }

  /** Sign in through the @passport handle picker. */
  async signInWithPassport(locale: string): Promise<void> {
    this.setError(null);
    const native = this.nativeAuth;
    if (native) {
      const wait = native.waitForPassportCallback;
      if (!wait) throw new Error("@passport sign-in is not supported in this shell.");
      const url = issuePassportLogin(native.redirectUri, locale);
      const response = wait();
      await native.open(url);
      const identifier = consumePassportCallback(await response);
      if (!identifier) throw new Error("Passport did not return an account. Try again.");
      await this.signIn(identifier);

      return;
    }

    window.location.assign(issuePassportLogin(`${this.appUrl}${OAUTH_REDIRECT_PATH}`, locale));
    await new Promise<never>(() => {});
  }

  async signOut(): Promise<void> {
    const did = this.statusDid;
    await this.sessions.signOut();
    if (did) this.removeStoredAccount(did);
    this.sessionRef = null;
    this.statusDid = null;
    this.statusProfile = null;
    this.detach();
    this.setError(null);
    const next = this.accounts[0];
    if (next) {
      try {
        await this.switchAccount(next.did);
        return;
      } catch {
        // switchAccount reports the failure and leaves the app signed out.
      }
    }
    this.emit();
  }

  /** Switch the active session without revoking the current one. */
  async switchAccount(did: string): Promise<void> {
    if (!did || did === this.statusDid) return;

    this.setError(null);

    let session: OAuthSession;
    try {
      // Restore first. A dead session leaves the current account alone.
      session = await this.sessions.restoreAccount(did);
    } catch (error) {
      this.removeStoredAccount(did);
      // A failed user-initiated switch leaves the active account in place, so
      // the panel shows the error next to the list. A sign-out fallback has no
      // active account to show that message.
      if (!this.statusDid) {
        this.setError(`Account switch failed: ${String(error)}`);
        this.emit();
      }
      throw error;
    }

    if (this.disposed) return;

    this.detach();
    this.statusProfile = null;
    this.members = [];
    await this.activateSession(session);
  }

  /** Revoke one account. Signing out the active account switches to the next. */
  async removeAccount(did: string): Promise<void> {
    if (did === this.statusDid) {
      await this.signOut();
      return;
    }

    try {
      await this.sessions.revoke(did);
    } finally {
      this.removeStoredAccount(did);
    }
  }

  private async activateSession(session: OAuthSession): Promise<void> {
    if (this.disposed) return;

    this.sessionRef = session;
    this.statusDid = session.did;
    this.recordActiveAccount(session.did);

    try {
      await this.attach();
    } catch (error) {
      this.setError(`Space setup failed: ${String(error)}`);
    }
    this.emit();
    void this.refreshProfile();
  }

  private recordActiveAccount(did: string): void {
    const now = Date.now();
    let account = this.accounts.find((entry) => entry.did === did);
    if (!account) {
      account = {
        did,
        handle: null,
        displayName: null,
        avatar: null,
        addedAt: now,
        lastUsedAt: now,
      };
      this.accounts.push(account);
    } else {
      account.lastUsedAt = now;
    }
    if (this.statusProfile?.did === did) this.applyProfile(account, this.statusProfile);
    this.accounts.sort((left, right) => right.lastUsedAt - left.lastUsedAt);
    writeAccounts(this.accounts);
    this.emit();
  }

  private updateAccountProfile(profile: PublicProfile): void {
    let account = this.accounts.find((entry) => entry.did === profile.did);
    if (!account) {
      const now = Date.now();
      account = {
        did: profile.did,
        handle: null,
        displayName: null,
        avatar: null,
        addedAt: now,
        lastUsedAt: now,
      };
      this.accounts.push(account);
    }
    this.applyProfile(account, profile);
    this.accounts.sort((left, right) => right.lastUsedAt - left.lastUsedAt);
    writeAccounts(this.accounts);
  }

  private applyProfile(account: AtprotoAccount, profile: PublicProfile): void {
    account.handle = profile.handle ?? account.handle;
    account.displayName = profile.displayName ?? account.displayName;
    account.avatar = profile.avatar ?? account.avatar;
  }

  private removeStoredAccount(did: string): void {
    this.accounts = this.accounts.filter((entry) => entry.did !== did);
    writeAccounts(this.accounts);
    this.emit();
  }

  /**
   * Ensures the workspace space exists with the shared member-list policy,
   * then starts syncing. Called on every boot with a session. `ensure` is a
   * no-op once the space is configured.
   */
  private async attach(): Promise<void> {
    const session = this.sessionRef;
    if (!session || this.disposed) return;
    const epoch = this.attachEpoch;

    const ownerDid = this.opts.space?.ownerDid ?? session.did;
    const skey = this.opts.space?.skey ?? this.store.workspaceId;
    const ownSpace = ownerDid === session.did;

    const token = await session.getTokenInfo().catch(() => null);
    this.grantedScopes = parseSessionScopes(token?.scope);
    this.emit();

    // Space scopes are optional. A sign-in without them still publishes and
    // browses public data. Do not create a workspace client every call refuses.
    if (
      token &&
      typeof token.scope === "string" &&
      !this.grantedScopes.some((scope) => scope.startsWith("space:"))
    ) {
      this.spaceRole = null;
      this.spaceUriValue = null;
      void this.publishInstallRecord();

      return;
    }

    this.spaceRole = ownSpace ? "owner" : this.opts.role === "editor" ? "editor" : "viewer";
    this.spaceUriValue = workspaceSpaceUri(ownerDid, skey);
    if (ownSpace && !this.store.getSettings().relayKey) {
      this.store.updateSettings({ relayKey: crypto.randomUUID() });
    }

    const airspace = createWorkspaceClient({
      session,
      did: session.did,
      workspaceId: skey,
    });
    this.airspace = airspace;
    void this.publishInstallRecord();

    try {
      if (ownSpace) {
        const info = await airspace.workspace.manage.ensure({
          policy: { type: "member" },
        });
        if (info.policy.type === "member" && !info.policy.publishMembers) {
          try {
            await airspace.workspace.manage.update({
              ...info.policy,
              publishMembers: true,
            });
          } catch (error) {
            // The owner can still sync through the policy; publishing members
            // only lets other members see who else is in the space.
            console.warn("[spaces] could not publish the member list:", error);
          }
        }
      }
    } catch (error) {
      if (!this.isCurrentAttach(session, epoch)) return;
      // The session is fine. This PDS cannot host the workspace space, or this
      // sign-in was granted without the workspace scopes. Publishing still
      // works.
      if (isSpacesUnsupported(error) || isSpaceScopeMissing(error)) {
        this.spaceRole = null;
        this.spaceUriValue = null;
        this.airspace = null;
        this.setError(
          isSpaceScopeMissing(error)
            ? "Signed in without workspace access, so sync and page publishing are off for this account."
            : "This PDS does not support permissioned spaces yet, so sync is off. Sign in on a spaces-enabled PDS to sync.",
        );

        return;
      }
      throw error;
    }

    if (!this.isCurrentAttach(session, epoch)) return;

    let shared: Awaited<ReturnType<typeof openSharedWorkspaceSpace>> | null =
      await openSharedWorkspaceSpace({
        session,
        ref: {
          uri: this.spaceUriValue,
          ownerDid,
          skey,
        },
      });

    try {
      // A space credential is the only read path a non-owner has. Use it once
      // during attach so a broken invite fails before sync starts.
      await shared.reader.listWriters({ limit: 1 });
    } catch (error) {
      if (!this.isCurrentAttach(session, epoch)) return;
      if (!ownSpace) {
        this.setError(
          "This account cannot read this workspace space. Ask the owner to invite it again.",
        );

        return;
      }
      // An older PDS can host a space without serving listWriters or
      // credentials. Keep syncing this account's own repo through airspace.
      console.warn("[spaces] credential sync unavailable; using own repo:", error);
      shared = null;
    }

    this.sharedSpace = shared;
    await this.refreshMembers();
    if (!this.isCurrentAttach(session, epoch)) return;

    try {
      await this.startSync(airspace, shared, session, epoch, ownSpace);
    } catch (error) {
      if (!this.isCurrentAttach(session, epoch)) return;
      throw error;
    }
    if (!this.isCurrentAttach(session, epoch)) return;
    this.startMemberRefresh();
  }

  private isCurrentAttach(session: OAuthSession, epoch: number): boolean {
    return !this.disposed && this.attachEpoch === epoch && this.sessionRef === session;
  }

  /**
   * Resolve the account's public handle from its PDS, then any richer profile
   * fields the AppView has. The PDS call is authoritative for the handle. The
   * AppView is optional and may not index a self-hosted account.
   */
  private async refreshProfile(): Promise<void> {
    const session = this.sessionRef;
    if (!session || this.disposed) return;
    const did = session.did;

    let handle: string | null = null;
    try {
      const params = new URLSearchParams({ repo: did });
      const response = await session.fetchHandler(
        `/xrpc/com.atproto.repo.describeRepo?${params.toString()}`,
      );
      if (response.ok) {
        const body = (await response.json()) as { handle?: string };
        handle = body.handle ?? null;
      }
    } catch {
      // A profile is a convenience. Sync still works without one.
    }

    const rich = await fetchPublicProfile(did);
    if (this.disposed || this.sessionRef?.did !== did) return;
    this.statusProfile = {
      did,
      handle: rich?.handle ?? handle,
      displayName: rich?.displayName ?? null,
      description: rich?.description ?? null,
      avatar: rich?.avatar ?? null,
      banner: rich?.banner ?? null,
    };
    this.updateAccountProfile(this.statusProfile);
    this.emit();
  }

  private async startSync(
    airspace: WorkspaceClient,
    shared: Awaited<ReturnType<typeof openSharedWorkspaceSpace>> | null,
    session: OAuthSession,
    epoch: number,
    ownSpace: boolean,
  ): Promise<void> {
    if (this.disposed) return;

    const memberDid = session.did;
    const ownerDid = this.opts.space?.ownerDid ?? memberDid;
    const skey = this.opts.space?.skey ?? this.store.workspaceId;
    const readOnly = this.spaceRole === "viewer";
    const syncHost = createSyncHost(
      this.store,
      (level, message) => console[level](`[sync] ${message}`),
      () => {
        // Pages and settings may have arrived after the asset pass read the
        // reference set. Debounce the wake so a snapshot import does not scan
        // the whole reference set once per page.
        this.scheduleAssetSync();
        // A joined member learns the relay key from the workspace settings.
        this.startRelay();
      },
    );
    // Sync state is per account and space, and has a schema revision. Bump the
    // revision when the import order or host semantics change: the new key
    // makes every device do one full scan instead of trusting cursors from the
    // old model. `v2` opened pre-metadata page docs, which fixed pages coming
    // in empty on a freshly joined workspace. The DID keeps a switch from
    // moving the old account's cursors and pending queue into the new space.
    const syncStatePrefix = `sync:${WORKSPACE_SPACE_TYPE}:v3:${ownerDid}:${skey}:${memberDid}:`;
    const syncStore = {
      get: (key: string) => this.local.get(`${syncStatePrefix}${key}`),
      set: (key: string, value: unknown) => this.local.set(`${syncStatePrefix}${key}`, value),
    };

    const transport = shared
      ? createSharedTransport(shared)
      : createAirspaceTransport(airspace.workspace);
    const sync = new TypbaseSync(syncHost, syncStore, transport, {
      compactionThreshold: 100,
      pollIntervalMs: 5000,
      readOnly,
    });
    this.sync = sync;

    this.commitUnsubscribe?.();
    this.commitUnsubscribe = undefined;
    if (!readOnly) {
      this.commitUnsubscribe = this.store.onLocalCommit((docId) => {
        void this.handleLocalCommit(docId);
      });
    }

    await sync.start();
    if (!this.isCurrentAttach(session, epoch) || this.sync !== sync) {
      sync.stop();
      return;
    }

    // Once per account and space: push a snapshot of every doc so a fresh
    // device has a starting point, then send only deltas. The flag records
    // the space type, so another space starts its own bootstrap.
    const bootstrapFlag = `synced:${memberDid}:${ownerDid}:${skey}:${WORKSPACE_SPACE_TYPE}`;
    if (!readOnly && !(await this.local.get<boolean>(bootstrapFlag))) {
      if (!this.isCurrentAttach(session, epoch) || this.sync !== sync) {
        sync.stop();
        return;
      }
      try {
        await sync.bootstrapSnapshots();
        if (this.isCurrentAttach(session, epoch) && this.sync === sync) {
          await this.local.set(bootstrapFlag, true);
        }
      } catch (error) {
        if (this.isCurrentAttach(session, epoch) && this.sync === sync) {
          this.setError(`Snapshot bootstrap failed: ${String(error)}`);
        }
      }
    } else {
      // Already has a remote starting point. Anything edited while signed out
      // still has to be exported, even if the user makes no further edit.
      if (!this.isCurrentAttach(session, epoch) || this.sync !== sync) {
        sync.stop();
        return;
      }

      try {
        await sync.exportPending();
      } catch (error) {
        if (this.isCurrentAttach(session, epoch) && this.sync === sync) {
          this.setError(`Sync export failed: ${String(error)}`);
        }
      }
    }

    if (!this.isCurrentAttach(session, epoch) || this.sync !== sync) {
      sync.stop();
      return;
    }
    this.startAssetSync(airspace, session, shared);
    this.startRelay();
    this.emit();
  }

  private installRecordOptOutKey(did: string): string {
    return `installRecordOptOut:${did}`;
  }

  /**
   * Writes one public installation record for the account. It contains only
   * the client class and timestamps, never a device id or workspace data.
   */
  private async publishInstallRecord(): Promise<void> {
    const session = this.sessionRef;
    if (!session || this.disposed || !this.grantedScopes.includes("repo:at.typbase.install"))
      return;

    try {
      if (isInstallRecordOptedOut(session.did)) return;
      const query = new URLSearchParams({
        repo: session.did,
        collection: "at.typbase.install",
        rkey: "self",
      });
      const current = await session.fetchHandler(
        `/xrpc/com.atproto.repo.getRecord?${query.toString()}`,
      );
      const body = current.ok ? ((await current.json()) as { value?: unknown }) : null;
      const record = installRecordValue(body?.value);
      if (!record) return;

      const response = await session.fetchHandler("/xrpc/com.atproto.repo.putRecord", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          repo: session.did,
          collection: "at.typbase.install",
          rkey: "self",
          record,
        }),
      });
      if (!response.ok) {
        console.warn(`[atproto] installation record failed (${response.status})`);
      }
    } catch (error) {
      console.warn("[atproto] installation record failed:", error);
    }
  }

  private scheduleAssetSync(): void {
    if (this.assetWakeTimer) clearTimeout(this.assetWakeTimer);
    this.assetWakeTimer = setTimeout(() => {
      this.assetWakeTimer = undefined;
      void this.assetSync?.syncNow();
    }, 300);
  }

  private startAssetSync(
    airspace: WorkspaceClient,
    session: OAuthSession,
    shared: Awaited<ReturnType<typeof openSharedWorkspaceSpace>> | null,
  ): void {
    this.assetSync?.stop();
    const own = createAssetRemote(shared?.client ?? airspace, session);
    this.assetSync = new AssetSync(
      createAssetHost(this.store),
      shared ? createSharedAssetRemote(shared, own) : own,
      {
        readOnly: this.spaceRole === "viewer",
        onStatus: () => this.emit(),
      },
    );
    this.assetSync.start();
  }

  private async handleLocalCommit(docId: string): Promise<void> {
    // The PDS queue is the durable path. The relay only accelerates peers
    // that are online now, so every local commit has to enter the queue even
    // when no relay is connected.
    try {
      await this.sync?.onLocalCommit(docId);
    } catch (error) {
      this.setError(`Sync export failed: ${String(error)}`);
    }

    if (!this.relay?.connected) return;

    try {
      const since = this.relayVersions.get(docId);
      const exported = await this.store.exportUpdatesSince(docId, since ?? null);
      if (!exported) return;

      this.relayVersions.set(docId, exported.version);
      this.relay.sendUpdate(docId, exported.bytes);
    } catch {
      // Relay is best effort. The sync queue is the durable path.
    }
  }

  private startRelay(): void {
    // Static deploys have no Nitro relay. `proxyUrl` lets a hosted one take
    // over. Without it the relay targets the app origin and just never opens,
    // which leaves the polling sync loop as the only path.
    const base = (this.opts.proxyUrl?.trim() || this.opts.appUrl).replace(/\/$/, "");
    // The local id can differ between devices that opened the same space.
    // Scope the room by owner and space key instead. The key is synced with the
    // workspace doc, so a pasted invite URI alone cannot join the room.
    const relayKey = this.store.getSettings().relayKey;
    if (!relayKey) return;
    if (this.relay && this.relayKey === relayKey) return;

    this.relay?.disconnect();
    this.relay = null;
    this.relayKey = relayKey;
    this.relayVersions.clear();
    this.presence.clear();
    this.presenceCache = null;

    const skey = this.opts.space?.skey ?? this.store.workspaceId;
    const ownerDid = this.opts.space?.ownerDid ?? this.statusDid ?? "";
    const room = `${ownerDid}:${skey}:${relayKey}`;
    const url = `${base}/relay?workspace=${encodeURIComponent(room)}`;
    const relay = new RelayClient(url, room, {
      onOpen: () => {
        if (this.relay !== relay) return;
        this.sendPresence();
        this.emit();
      },
      onClose: () => {
        if (this.relay !== relay) return;
        this.presence.clear();
        this.presenceCache = null;
        this.emit();
      },
      onUpdate: (docId, b64) => {
        if (this.relay !== relay) return;
        void this.store
          .importDocBytes(docId, b64decode(b64))
          .then(() => this.sync?.poke())
          .catch(() => {});
      },
      onAwareness: (peer, data) => {
        if (this.relay !== relay) return;
        const presence = parsePresence(data);
        if (!presence) return;

        const previous = this.presence.get(peer);
        if (
          previous &&
          previous.pageId === presence.pageId &&
          previous.editing === presence.editing &&
          previous.cursor?.docId === presence.cursor?.docId &&
          previous.cursor?.from === presence.cursor?.from &&
          previous.cursor?.to === presence.cursor?.to &&
          previous.persona.name === presence.persona.name &&
          previous.persona.color === presence.persona.color &&
          (previous.persona.avatar ?? null) === (presence.persona.avatar ?? null)
        ) {
          return;
        }

        this.presence.set(peer, presence);
        this.presenceCache = null;
        this.emit();
      },
      onPeers: (peers) => {
        if (this.relay !== relay) return;
        const live = new Set(peers);
        let changed = false;
        for (const peer of [...this.presence.keys()]) {
          if (!live.has(peer)) {
            this.presence.delete(peer);
            changed = true;
          }
        }
        if (changed) this.presenceCache = null;
        // A new peer only knows what others broadcast after it joined.
        this.sendPresence();
        this.emit();
      },
    });
    this.relay = relay;
    relay.connect();
  }

  /** The workspace's airspace client. Throws when signed out. */
  requireWorkspace(): WorkspaceClient {
    if (!this.airspace) throw new Error("Not signed in");

    return this.airspace;
  }

  /** The signed-in OAuth session, for public repo writes outside a space. */
  requireSession(): OAuthSession {
    if (!this.sessionRef) throw new Error("Not signed in");

    return this.sessionRef;
  }

  get session(): OAuthSession | null {
    return this.sessionRef;
  }

  private async activeScopes(): Promise<string[]> {
    if (this.grantedScopes.length) return this.grantedScopes;
    const session = this.sessionRef;
    if (!session) return [];
    const info = await session.getTokenInfo().catch(() => null);
    this.grantedScopes = parseSessionScopes(info?.scope);

    return this.grantedScopes;
  }

  /** True when the session can write public plugin listings and releases. */
  async hasPluginPublishingScope(): Promise<boolean> {
    const scopes = await this.activeScopes();

    return (
      scopes.includes("repo:at.typbase.plugin") && scopes.includes("repo:at.typbase.pluginRelease")
    );
  }

  /** True when the session can write public theme listings and releases. */
  async hasThemePublishingScope(): Promise<boolean> {
    const scopes = await this.activeScopes();

    return (
      scopes.includes("repo:at.typbase.theme") && scopes.includes("repo:at.typbase.themeRelease")
    );
  }

  /** Re-runs OAuth with the selected scopes, replacing the current grant. */
  async reauthorize(scopes?: readonly string[]): Promise<void> {
    const identifier = this.statusDid;
    if (!identifier) throw new Error("Not signed in");
    await this.signIn(identifier, scopes ? { scopes } : undefined);
  }

  /** Adds missing scopes to the current grant and re-runs OAuth. */
  async ensureScopes(required: readonly string[]): Promise<void> {
    const identifier = this.statusDid;
    if (!identifier) throw new Error("Not signed in");
    const granted = grantedScopeGroups(await this.activeScopes());
    const next = new Set(scopesForGroups(granted));
    for (const scope of required) {
      if (OAUTH_SCOPES.includes(scope)) next.add(scope);
    }
    next.add("atproto");
    await this.reauthorize([...next]);
  }

  /**
   * Deletes the public install record and remembers the choice on this device.
   * The next attach skips writing it again for the same account.
   */
  async deleteInstallRecord(): Promise<void> {
    const session = this.sessionRef;
    if (!session) throw new Error("Not signed in");
    if (!this.grantedScopes.includes("repo:at.typbase.install")) {
      throw new Error("Install record permission was not granted.");
    }

    setInstallRecordOptedOut(session.did);
    const response = await session.fetchHandler("/xrpc/com.atproto.repo.deleteRecord", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        repo: session.did,
        collection: "at.typbase.install",
        rkey: "self",
      }),
    });
    // A record that was already gone is the desired state.
    if (!response.ok && response.status !== 400) {
      throw new Error(`Could not delete the install record (${response.status})`);
    }
  }

  async refreshMembers(): Promise<void> {
    const airspace = this.airspace;
    if (!airspace) {
      this.members = [];

      return;
    }

    try {
      if (this.spaceRole === "owner") {
        const members = await airspace.workspace.manage.members.list();
        if (this.airspace !== airspace) return;
        this.members = members.map((member) => ({
          did: member.did,
          handle: null,
          read: member.read,
          write: member.write,
        }));
        this.emit();

        return;
      }

      const shared = this.sharedSpace;
      if (!shared) {
        this.members = [];

        return;
      }

      const members = await listPublishedWorkspaceMembers(shared);
      if (this.sharedSpace !== shared) return;
      this.members = members.map((member) => ({
        did: member.did,
        handle: null,
        read: member.read,
        write: member.write,
      }));

      const self = members.find((member) => member.did === this.statusDid);
      if (self) {
        this.applySharedRole(self.write ? "editor" : "viewer");
      } else if (members.length) {
        // The owner published a list that no longer contains this account.
        this.detach();
        this.setError("You are no longer a member of this workspace.");

        return;
      }
      this.emit();
    } catch (error) {
      if (this.airspace !== airspace) return;
      this.members = [];
      // A member may have no published list yet. That is not a sync failure.
      if (this.spaceRole === "owner") this.setError(`Member list failed: ${String(error)}`);
    }
  }

  /** Keep the member list and the member's own access fresh. */
  private startMemberRefresh(): void {
    if (this.membersTimer) clearInterval(this.membersTimer);
    this.membersTimer = setInterval(() => {
      if (this.disposed) return;
      void this.refreshMembers();
      this.startRelay();
    }, 30_000);
  }

  /** A member's published access changed; restart sync with the new role. */
  private applySharedRole(role: WorkspaceSpaceRole): void {
    if (this.spaceRole === role) return;

    const syncing = this.sync !== null;
    this.spaceRole = role;
    this.emit();
    if (!syncing) return;

    this.detach();
    void this.attach().catch((error) => {
      if (!this.disposed) this.setError(`Sync restart failed: ${String(error)}`);
    });
  }

  /** Adds or updates one member. Only the space authority may call this. */
  async putMember(did: string, access: { read?: boolean; write?: boolean } = {}): Promise<void> {
    const airspace = this.airspace;
    if (!airspace || this.spaceRole !== "owner")
      throw new Error("Only the owner can change members");

    if (!this.members.some((member) => member.did === did)) {
      const servesSpaces = await accountServesSpaces(did, {
        handleResolver: this.opts.handleResolver,
      });
      if (servesSpaces === false) {
        throw new Error("That account's PDS does not serve permissioned spaces yet.");
      }
    }

    await airspace.workspace.manage.members.add(did as `did:${string}:${string}`, access);
    await this.refreshMembers();
  }

  /** Deletes an owned workspace space on the PDS. Needs the delete scope. */
  async deleteWorkspaceSpace(space: { ownerDid: string; skey: string }): Promise<void> {
    const session = this.sessionRef;
    if (!session) throw new Error("Sign in to delete a workspace space.");
    if (space.ownerDid !== session.did) {
      throw new Error("Only the workspace owner can delete the space.");
    }
    const scopes = await this.activeScopes();
    if (!hasSpaceManageScope(scopes, "delete")) {
      throw new Error("Workspace deletion permission is not granted.");
    }

    const client = createWorkspaceClient({
      session,
      did: session.did,
      workspaceId: space.skey,
      skey: space.skey,
      ownerDid: space.ownerDid,
    });
    await client.workspace.manage.delete();
  }

  /** Removes a member and their writer entry. */
  async removeMember(did: string): Promise<void> {
    const airspace = this.airspace;
    if (!airspace || this.spaceRole !== "owner")
      throw new Error("Only the owner can change members");
    await airspace.workspace.manage.members.remove(did as `did:${string}:${string}`);
    // Drop the removed account's relay access even though it still has the old
    // workspace copy. Leave the old room before the key change can be sent.
    this.relay?.disconnect();
    this.relay = null;
    this.relayKey = null;
    this.store.updateSettings({ relayKey: crypto.randomUUID() });
    this.startRelay();
    await this.refreshMembers();
  }

  /** Spaces the account can open as a workspace. */
  async listWorkspaceSpaces(
    knownSpaces: ReadonlySet<string> = new Set(),
  ): Promise<WorkspaceSpaceSummary[]> {
    const session = this.sessionRef;
    const did = this.statusDid;
    if (!session || !did) return [];

    const spaces: WorkspaceSpaceSummary[] = [];
    let cursor: string | undefined;
    do {
      const params = new URLSearchParams({
        spaceType: WORKSPACE_SPACE_TYPE,
        limit: "100",
      });
      if (cursor) params.set("cursor", cursor);
      const response = await session.fetchHandler(
        `/xrpc/com.atproto.space.listSpaces?${params.toString()}`,
      );
      if (!response.ok) throw new Error(`Listing spaces failed (${response.status})`);
      const body = (await response.json()) as {
        spaces?: Array<{ space?: string }>;
        cursor?: string;
      };
      for (const { space: uri } of body.spaces ?? []) {
        const ref = uri ? parseWorkspaceSpaceRef(uri) : null;
        if (ref) spaces.push({ id: ref.skey, uri: ref.uri, ownerDid: ref.ownerDid });
      }
      cursor = body.cursor;
    } while (cursor);

    await Promise.all(
      spaces.map(async (space) => {
        // Another account's workspace name lives in its own repo, which needs a
        // space credential. The local registry name is used until that exists.
        if (space.ownerDid !== did) return;
        if (knownSpaces.has(`${space.ownerDid}:${space.id}`)) return;
        space.name = await this.readWorkspaceSpaceName(space.ownerDid, space.id).catch(
          () => undefined,
        );
      }),
    );

    if (this.sessionRef !== session || this.statusDid !== did) return [];

    return spaces;
  }

  /** Read the workspace title from the latest workspace doc snapshot. */
  private async readWorkspaceSpaceName(ownerDid: string, id: string): Promise<string | undefined> {
    const session = this.sessionRef;
    const did = this.statusDid;
    if (!session || !did) return undefined;

    let cursor: string | undefined;
    do {
      const params = new URLSearchParams({
        space: workspaceSpaceUri(ownerDid, id),
        repo: did,
        collection: "at.typbase.snapshot",
        limit: "100",
        excludeValues: "false",
      });
      if (cursor) params.set("cursor", cursor);
      const response = await session.fetchHandler(
        `/xrpc/com.atproto.space.listRecords?${params.toString()}`,
      );
      if (!response.ok) return undefined;
      const body = (await response.json()) as {
        records?: Array<{
          value?: { docId?: string; snapshot?: string };
        }>;
        cursor?: string;
      };
      for (const record of body.records ?? []) {
        if (record.value?.docId !== id || !record.value.snapshot) continue;
        const name = await workspaceNameFromSnapshot(
          await decodeRecordBytes(record.value.snapshot),
        );
        if (name) return name;
      }
      cursor = body.cursor;
    } while (cursor);

    return undefined;
  }

  /** Confirm the account can read a space before opening it as a local workspace. */
  async workspaceSpaceExists(space: WorkspaceSpaceRef | string): Promise<boolean> {
    const session = this.sessionRef;
    const did = this.statusDid;
    if (!session || !did) return false;

    const ref =
      typeof space === "string"
        ? workspaceSpaceRef(did, space)
        : workspaceSpaceRef(space.ownerDid, space.skey);
    if (ref.ownerDid === did) {
      const params = new URLSearchParams({ space: ref.uri });
      const response = await session.fetchHandler(
        `/xrpc/com.atproto.space.getSpace?${params.toString()}`,
      );
      if (response.ok) return true;
      if (response.status === 404) return false;
      const body = (await response.json().catch(() => null)) as { error?: string } | null;
      if (body?.error === "SpaceNotFound") return false;
      throw new Error(`Space lookup failed (${response.status})`);
    }

    const shared = await openSharedWorkspaceSpace({ session, ref });
    try {
      await shared.reader.listWriters({ limit: 1 });

      return true;
    } catch {
      return false;
    }
  }

  /** Stable per-device persona: name + color for remote cursors. */
  async ensurePersona(): Promise<Persona> {
    const stored = await this.local.get<Persona>("persona");
    const identity = this.presenceIdentity();
    const colors = ["#e8555f", "#e8a13f", "#57c08c", "#4f9ddb", "#8d6fd8", "#d85fb4"];
    const colorFor = (seed: string) => {
      const hash = [...seed].reduce((sum, ch) => sum + ch.charCodeAt(0), 0);
      return colors[hash % colors.length] ?? "#7c7ce0";
    };

    if (stored) {
      const next: Persona = { ...stored };
      let changed = false;
      if (identity?.name && /^Device\s/i.test(next.name)) {
        next.name = identity.name;
        changed = true;
      }
      const avatar = identity?.avatar ?? null;
      if ((next.avatar ?? null) !== avatar) {
        next.avatar = avatar;
        changed = true;
      }
      if (!next.color) {
        next.color = colorFor(this.statusDid ?? next.name);
        changed = true;
      }
      if (changed) await this.local.set("persona", next);

      return next;
    }

    const name = identity?.name ?? `Device ${Math.random().toString(36).slice(2, 5)}`;
    const persona: Persona = {
      name,
      color: colorFor(this.statusDid ?? name),
      avatar: identity?.avatar ?? null,
    };
    await this.local.set("persona", persona);

    return persona;
  }

  private presenceIdentity(): { name: string | null; avatar: string | null } | null {
    const did = this.statusDid;
    if (!did) return null;
    const profile = this.statusProfile?.did === did ? this.statusProfile : null;
    const account = this.accounts.find((entry) => entry.did === did);
    const name =
      profile?.displayName?.trim() ||
      profile?.handle?.trim() ||
      account?.displayName?.trim() ||
      account?.handle?.trim() ||
      null;
    const avatar = profile?.avatar ?? account?.avatar ?? null;
    if (!name && !avatar) return null;

    return { name, avatar };
  }

  private sendPresence(): void {
    if (!this.localPresence || !this.relay?.connected) return;
    this.relay.sendAwareness(this.localPresence);
  }

  /** Presence: broadcast our page and editor cursor, and remember others'. */
  setPresence(persona: Persona, state: LocalPresence): void {
    this.localPresence = {
      persona,
      pageId: state.pageId,
      cursor: state.cursor,
      editing: state.editing,
    };
    this.sendPresence();
  }

  presenceSnapshot(): Map<string, PresenceData> {
    this.presenceCache ??= new Map(this.presence);

    return this.presenceCache;
  }

  /** Wakes the pull loop (visibilitychange, focus, relay poke). */
  async wake(): Promise<void> {
    await this.sync?.wake();
    void this.assetSync?.syncNow();
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);

    return () => this.listeners.delete(listener);
  }

  /**
   * Stops the sync loop and relay. Called when the workspace composable's
   * shared scope is disposed (last consumer unmounted). The persisted state in
   * local.json survives, so re-opening the workspace resumes where it left.
   */
  dispose(): void {
    this.disposed = true;
    this.detach();
  }

  private detach(): void {
    this.attachEpoch += 1;
    this.commitUnsubscribe?.();
    this.commitUnsubscribe = undefined;
    this.sync?.stop();
    this.sync = null;
    if (this.membersTimer) clearInterval(this.membersTimer);
    this.membersTimer = undefined;
    if (this.assetWakeTimer) clearTimeout(this.assetWakeTimer);
    this.assetWakeTimer = undefined;
    this.assetSync?.stop();
    this.assetSync = null;
    this.relay?.disconnect();
    this.relay = null;
    this.relayKey = null;
    this.airspace = null;
    this.sharedSpace = null;
    this.spaceRole = null;
    this.spaceUriValue = null;
    this.members = [];
    this.grantedScopes = [];
    this.localPresence = null;
    this.presence.clear();
    this.presenceCache = null;
    this.relayVersions.clear();
  }

  private setError(message: string | null): void {
    this.statusError = message;
    this.emit();
  }

  private emit(): void {
    if (this.disposed) return;

    for (const listener of this.listeners) listener();
  }
}

function b64decode(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);

  return bytes;
}

/** airspace's `SpacesUnsupportedError`, checked by name to survive bundle boundaries. */
function isSpacesUnsupported(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name?: string }).name === "SpacesUnsupportedError"
  );
}

function parseSessionScopes(scope: unknown): string[] {
  if (typeof scope !== "string") return [];

  return [...new Set(scope.split(/\s+/).filter(Boolean))];
}

/** A token granted for a stock PDS has no `space:` scopes at all. */
function isSpaceScopeMissing(error: unknown): boolean {
  return error instanceof Error && /missing required scope.*space:/i.test(error.message);
}
