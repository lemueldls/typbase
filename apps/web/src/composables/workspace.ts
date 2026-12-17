import type { StorageBackend, TauriStorageMode, TauriStorageState } from "@typbase/storage";
import type { WorkspaceInfo, WorkspaceSpaceRef, WorkspaceSpaceRole } from "@typbase/typing";

import {
  FileSystemAccessBackend,
  LocalState,
  MemoryBackend,
  OPFSBackend,
  TauriBackend,
  WorkspaceRegistry,
  WorkspaceStore,
  configureTauriStorage,
  createId,
  directoryPermission,
  forgetDirectoryHandle,
  isFsaSupported,
  isTauri,
  localStatePath,
  pickDirectory,
  pickTauriDirectory,
  removeWorkspace,
  requestDirectoryPermission,
  storedDirectoryHandle,
  tauriStorageState,
  workspacePath,
} from "@typbase/storage";

import type { AtprotoService, AtprotoStatus } from "~/lib/atproto";

import { initAiKeys, type AiKeyState } from "~/lib/ai/keys";
import { AtprotoService as Atproto } from "~/lib/atproto";
import { failEngine } from "~/lib/engineHealth";
import { clearCachedTheme, clearThemeCaches, resolveTheme } from "~/lib/themes";
import { withTimeout } from "~/lib/timeout";
import { LAST_WORKSPACE_KEY, workspaceEntryForRoute } from "~/lib/workspaceRoute";

/** Set once the user deletes every workspace, so a reload shows the chooser. */
const WORKSPACES_EMPTY_KEY = "typbase:workspacesEmpty";
/** Browser storage choice: OPFS (default) or a picked folder handle. */
const STORAGE_MODE_KEY = "typbase:storageMode";

export type StorageEnvironment = "native" | "browser" | "opfs" | "memory";

export interface StorageLocation {
  environment: StorageEnvironment;
  /** Localized label for the active root. */
  label: string;
  /** Native root path, picked folder name, or "OPFS". */
  path: string | null;
  canPickFolder: boolean;
}

export interface StorageSetupState {
  environment: "native" | "browser";
  reason: "choose" | "reconnect";
  /** False on first run: the setup screen has no valid state to return to. */
  canCancel: boolean;
  native?: TauriStorageState;
  folderName?: string;
}

export type StorageSetupChoice =
  | { kind: "native"; mode: TauriStorageMode; path?: string }
  | { kind: "native-folder" }
  | { kind: "browser-folder" }
  | { kind: "browser-reconnect" }
  | { kind: "browser-opfs" };

/** Thrown through the boot chain when the setup screen must resolve storage. */
class StorageSetupPending extends Error {
  constructor() {
    super("storage setup required");
    this.name = "StorageSetupPending";
  }
}

// Boot progress. The load gate waits for storage, the workspace doc, and the
// wasm engine the first page compiles with. The atproto session boots in the
// background (bootAtproto) bounded by a timeout, so a slow OAuth init never
// stalls the editor.

export type BootStepId = "storage" | "workspace" | "engine";

export type AtprotoPhase = "loading" | "ready" | "error";

export interface BootStepState {
  id: BootStepId;
  label: string;
  status: "pending" | "active" | "done" | "error";
}

interface CursorLike {
  docId: string;
  from: number;
  to: number;
}

function initialBootSteps(t: (key: string) => string): BootStepState[] {
  return [
    // Active before boot runs: this also covers the wait for the app bundle,
    // which is still downloading while the server-rendered splash is on screen.
    { id: "storage", label: t("boot.storage"), status: "active" },
    { id: "workspace", label: t("boot.workspace"), status: "pending" },
    { id: "engine", label: t("boot.engine"), status: "pending" },
  ];
}

/**
 * The origin the atproto layer talks to. On the web that is the page origin.
 * A Tauri production build runs from `tauri://localhost` (or
 * `http://tauri.localhost` on Windows), where there is no server, so it uses
 * the configured deploy URL instead. Tauri dev loads the Nuxt dev server over
 * http and keeps the page origin.
 */
function appUrl(configured: string): string {
  const fallback = configured.replace(/\/$/, "") || "http://localhost:3000";
  const { origin, protocol, hostname } = window.location;
  const isWebOrigin =
    (protocol === "http:" || protocol === "https:") && hostname !== "tauri.localhost";

  return isWebOrigin ? origin.replace(/\/$/, "") : fallback;
}

/**
 * The local workspaces: one Loro workspace doc plus one doc per page per
 * workspace, on whichever backend the platform offers (Tauri commands, a
 * picked folder, OPFS, or memory). Signing in attaches a space to the active
 * workspace. A signing guest keeps the identical pipeline minus atproto.
 *
 * Shared via createSharedComposable: every consumer sees the same active
 * store, and the setup is torn down when the last consumer unmounts.
 * Switching workspaces disposes the previous store service and re-opens the
 * next from the active backend. `workspaceGeneration` is the remount key for
 * the shell.
 */
function useWorkspaceState() {
  const workspace = shallowRef<WorkspaceStore>();
  const localState = shallowRef<LocalState>();
  const error = shallowRef<unknown>();
  const atproto = shallowRef<AtprotoService>();
  const atprotoStatus = ref<AtprotoStatus>({
    signedIn: false,
    syncing: false,
    did: null,
    profile: null,
    spaceUri: null,
    spaceRole: null,
    readOnly: false,
    pendingUpdates: 0,
    lastExportAt: 0,
    lastImportAt: 0,
    assets: { syncing: false, pending: 0, revision: 0, lastSyncedAt: 0, error: null },
    members: [],
    relayConnected: false,
    error: null,
    scopes: [],
    accounts: [],
  });
  const atprotoPhase = ref<AtprotoPhase>("loading");
  const atprotoError = ref("");
  const atprotoReady = computed(() => atprotoPhase.value === "ready");
  let ensurePromise: Promise<WorkspaceStore | null> | undefined;
  /**
   * Workspace named by the route before boot. Kept while storage setup holds
   * the boot, so choosing a location opens the linked workspace rather than
   * the last one.
   */
  let bootWorkspaceId = "";

  /**
   * Bumped whenever workspace-level data changes (pages, categories,
   * settings). Computed reads should use `useWorkspaceValue` instead, so a
   * category rename does not invalidate a page list. This stays for watchers
   * that need to run on any change.
   */
  const dataRevision = ref(0);

  /** Bumped when files under `plugins/` change on disk (studio reload). */
  const pluginFilesRevision = ref(0);

  /** Presence state: peer -> { persona, cursor }. Filled by the relay. */
  const presence = shallowRef(
    new Map<string, { persona: { name: string; color: string }; cursor: CursorLike | null }>(),
  );

  const { t } = useI18n();
  const runtimeConfig = useRuntimeConfig();
  const bootProgress = ref<BootStepState[]>(initialBootSteps((key) => t(key as never)));
  /** Name of the workspace the boot is opening, shown on the splash. */
  const bootWorkspaceName = ref("");
  /** Non-fatal boot notes (storage fell back to memory, atproto disabled, ...). */
  const bootNote = ref("");

  const workspaces = ref<WorkspaceInfo[]>([]);
  const activeWorkspaceId = ref<string | null>(null);
  const sourceSyncBlocked = ref(false);
  /** Workspace id currently being opened, null when idle. Controls the switch UI. */
  const switching = ref<string | null>(null);
  /** Bumped whenever the active workspace changes. Key the shell on it. */
  const workspaceGeneration = ref(0);

  const backendRef = shallowRef<StorageBackend>();
  let registry: WorkspaceRegistry | undefined;
  let openingSeq = 0;
  let sourceSyncGeneration = 0;
  /** Invalidates an in-flight `ensure` when the chooser takes over. */
  let bootAttempt = 0;
  /** Disposer for the active workspace's source watcher, if the backend has one. */
  let unwatchSources: (() => void) | undefined;
  /**
   * The switching overlay's sequence number. Kept apart from `openingSeq` because
   * `bootAtproto` also bumps that one, which made the overlay's cleanup guard
   * fail and left the pill up forever.
   */
  let switchingSeq = 0;
  let disposed = false;
  /** The picked browser folder, kept so permission can be re-requested. */
  let folderHandle: FileSystemDirectoryHandle | null = null;
  let activeWorkspaceInfo: WorkspaceInfo | undefined;

  const storageSetup = shallowRef<StorageSetupState>();
  const storageLocation = shallowRef<StorageLocation>({
    environment: "memory",
    label: "Temporary session",
    path: null,
    canPickFolder: false,
  });

  onScopeDispose(() => {
    disposed = true;
    atproto.value?.dispose();
    void workspace.value?.flush();
    void localState.value?.flush();
  });

  function updateBootStep(id: BootStepId, patch: Partial<BootStepState>): void {
    bootProgress.value = bootProgress.value.map((step) =>
      step.id === id ? { ...step, ...patch } : step,
    );
  }

  /**
   * Waits for the wasm engine and its bundled fonts. `useTypst` is memoized,
   * so the same promise started alongside the workspace doc is reused here.
   * A rejected load is dropped from the cache by `useTypst`. Boot still
   * finishes: the shell opens in degraded source mode and Retry can start the
   * wasm download again.
   */
  async function prepareEditor(): Promise<void> {
    updateBootStep("engine", { status: "active" });
    try {
      // The bundled fonts alone are a few megabytes. A hung fetch must not
      // leave the loader up forever; boot opens in source mode instead.
      await withTimeout(useTypst(), ENGINE_LOAD_TIMEOUT_MS, "Engine initialization");
    } catch (cause) {
      console.warn("[typst] engine load failed:", cause);
      failEngine("rebuild-failed", cause instanceof Error ? cause.message : String(cause), {
        // The open page's engine strip carries the same notice. A toast here
        // would sit on top of it and never expire.
        toast: false,
      });
      updateBootStep("engine", { status: "error" });

      return;
    }
    updateBootStep("engine", { status: "done" });
  }

  /** Puts a failed boot on the splash: reason, plus the step that was running. */
  function markBootFailure(reason: unknown): void {
    error.value = reason;
    const active = bootProgress.value.find((step) => step.status === "active");
    if (active) updateBootStep(active.id, { status: "error" });
  }

  function nativeLocation(state: TauriStorageState): StorageLocation {
    const keys: Record<TauriStorageMode, string> = {
      app: "storage.modeApp",
      device: "storage.modeDevice",
      custom: "storage.modeCustom",
    };

    return {
      environment: "native",
      label: t(keys[state.mode] as never),
      path: state.root,
      canPickFolder: state.canPickFolder,
    };
  }

  function browserFolderLocation(handle: FileSystemDirectoryHandle): StorageLocation {
    return {
      environment: "browser",
      label: t("storage.modeFolder" as never),
      path: handle.name,
      canPickFolder: true,
    };
  }

  function opfsLocation(): StorageLocation {
    return {
      environment: "opfs",
      label: t("storage.modeBrowser" as never),
      path: "OPFS",
      canPickFolder: isFsaSupported(),
    };
  }

  /** Browser boot: a picked folder when one is authorized, else OPFS. */
  async function openBrowserBackend(): Promise<StorageBackend> {
    const mode = localStorage.getItem(STORAGE_MODE_KEY);

    if (mode === "folder" && isFsaSupported()) {
      const handle = await storedDirectoryHandle();
      if (handle) {
        if ((await directoryPermission(handle)) === "granted") {
          folderHandle = handle;
          storageLocation.value = browserFolderLocation(handle);

          return new FileSystemAccessBackend(handle);
        }

        // The handle survived but needs a fresh permission gesture.
        storageSetup.value = {
          environment: "browser",
          reason: "reconnect",
          canCancel: false,
          folderName: handle.name,
        };

        throw new StorageSetupPending();
      }
      // The handle is gone (cleared site data). Fall back to OPFS.
      localStorage.removeItem(STORAGE_MODE_KEY);
    }

    const backend = await OPFSBackend.open();

    // First run in a Chromium browser gets the same choice as the desktop
    // shell. Existing data or a previous choice skips straight to OPFS.
    const hasData =
      (await backend.read("workspaces.json")) !== null ||
      (await backend.read(workspacePath("local"))) !== null ||
      localStorage.getItem(LAST_WORKSPACE_KEY) !== null ||
      localStorage.getItem(WORKSPACES_EMPTY_KEY) !== null;

    if (!mode && !hasData && isFsaSupported()) {
      storageSetup.value = {
        environment: "browser",
        reason: "choose",
        canCancel: false,
      };
      throw new StorageSetupPending();
    }

    storageLocation.value = opfsLocation();

    return backend;
  }

  async function ensureBackend(): Promise<StorageBackend> {
    if (backendRef.value) {
      // A retry after a later boot failure reuses the open backend, but the
      // step list starts over, so close storage again instead of leaving it
      // spinning above the real failure.
      updateBootStep("storage", { status: "done" });

      return backendRef.value;
    }

    updateBootStep("storage", { status: "active" });

    try {
      if (isTauri()) {
        const state = await tauriStorageState();
        if (!state.configured) {
          storageSetup.value = {
            environment: "native",
            reason: "choose",
            canCancel: false,
            native: state,
          };

          throw new StorageSetupPending();
        }

        backendRef.value = await TauriBackend.open();
        storageLocation.value = nativeLocation(state);
      } else {
        backendRef.value = await openBrowserBackend();
      }
    } catch (reason) {
      if (reason instanceof StorageSetupPending) throw reason;

      // Privacy contexts can deny OPFS. A memory backend keeps the app
      // runnable at the cost of durability.
      console.warn("[storage] persistent storage unavailable:", reason);
      backendRef.value = new MemoryBackend();
      bootNote.value = t("boot.temporaryStorage" as never);
      storageLocation.value = {
        environment: "memory",
        label: t("storage.modeTemporary" as never),
        path: null,
        canPickFolder: false,
      };
    }

    updateBootStep("storage", { status: "done" });

    return backendRef.value;
  }

  async function ensureRegistry(): Promise<WorkspaceRegistry> {
    if (!registry) registry = new WorkspaceRegistry(await ensureBackend());
    return registry;
  }

  /** Restarts storage after a location change: flush, drop, and re-open. */
  async function afterStorageChange(): Promise<void> {
    bootAttempt += 1;
    teardownActive();
    workspace.value = undefined;
    backendRef.value = undefined;
    registry = undefined;
    ensurePromise = undefined;
    activeWorkspaceId.value = null;
    workspaceGeneration.value += 1;

    // The setup screen stays up (busy) until the new root has a workspace,
    // so a failed root shows its error in place instead of flashing the
    // chooser.
    await ensure();
    storageSetup.value = undefined;
  }

  async function configureStorage(choice: StorageSetupChoice): Promise<void> {
    error.value = undefined;

    if (choice.kind === "native") {
      storageLocation.value = nativeLocation(await configureTauriStorage(choice.mode, choice.path));
    } else if (choice.kind === "native-folder") {
      const path = await pickTauriDirectory();
      if (!path) return; // cancelled picker: keep the setup screen
      storageLocation.value = nativeLocation(await configureTauriStorage("custom", path));
    } else if (choice.kind === "browser-folder") {
      const handle = await pickDirectory();
      if (!handle) return;
      folderHandle = handle;
      localStorage.setItem(STORAGE_MODE_KEY, "folder");
      storageLocation.value = browserFolderLocation(handle);
    } else if (choice.kind === "browser-reconnect") {
      const handle = folderHandle ?? (await storedDirectoryHandle());
      if (!handle) throw new Error(t("storage.reconnectMissing" as never));
      if ((await requestDirectoryPermission(handle)) !== "granted") {
        throw new Error(t("storage.reconnectDenied" as never));
      }
      folderHandle = handle;
      storageLocation.value = browserFolderLocation(handle);
    } else {
      localStorage.setItem(STORAGE_MODE_KEY, "opfs");
      folderHandle = null;
      await forgetDirectoryHandle();
      storageLocation.value = opfsLocation();
    }

    await afterStorageChange();
  }

  /** Opens the location picker from settings without restarting storage. */
  async function openStorageSetup(): Promise<void> {
    if (isTauri()) {
      try {
        storageSetup.value = {
          environment: "native",
          reason: "choose",
          canCancel: true,
          native: await tauriStorageState(),
        };
      } catch (reason) {
        error.value = reason;
      }

      return;
    }

    storageSetup.value = {
      environment: "browser",
      reason: "choose",
      canCancel: true,
      folderName: folderHandle?.name,
    };
  }

  function cancelStorageSetup(): void {
    storageSetup.value = undefined;
  }

  /** atproto boot, off the critical path and bounded. */
  async function bootAtproto(
    store: WorkspaceStore,
    activeBackend: StorageBackend,
    local: LocalState,
    info: WorkspaceInfo,
  ): Promise<void> {
    const token = ++openingSeq;
    atprotoPhase.value = "loading";
    atprotoError.value = "";

    let service: AtprotoService;
    try {
      // AI keys are device-only state. Load once. Writes go through the
      // setter so settings UI and generators see the same object.
      const keys = (await local.get<AiKeyState>("aiKeys")) ?? {};
      initAiKeys(keys, (next) => void local.set("aiKeys", next));

      const init = Atproto.init(store, local, {
        appUrl: appUrl(String(runtimeConfig.public.appUrl ?? "")),
        // Desktop shells sign in against the deployed metadata document even
        // when the webview loads the dev server, so the configured origin is
        // kept separate from the page origin.
        oauthOrigin: String(runtimeConfig.public.appUrl ?? ""),
        ...(runtimeConfig.public.proxyUrl
          ? { proxyUrl: String(runtimeConfig.public.proxyUrl) }
          : {}),
        ...(runtimeConfig.public.pdsUrl
          ? { handleResolver: String(runtimeConfig.public.pdsUrl) }
          : {}),
        ...(info.space ? { space: info.space } : {}),
        ...(info.spaceRole ? { role: info.spaceRole } : {}),
      });
      try {
        service = await withTimeout(init, 12_000, "Atproto initialization");
      } catch (cause) {
        // A timed-out init can still resolve later. Dispose it so it cannot
        // attach sync behind a retry or after the workspace changed.
        void init.then((late) => late.dispose()).catch(() => {});
        throw cause;
      }
    } catch (cause) {
      if (disposed || token !== openingSeq) return;
      console.warn("[atproto] disabled:", cause);
      const reason = cause instanceof Error ? cause.message : String(cause);
      atprotoError.value = reason;
      atprotoPhase.value = "error";
      bootNote.value = t("boot.syncUnavailable" as never, { reason });

      return;
    }

    if (disposed || token !== openingSeq) {
      service.dispose();

      return;
    }

    function refresh() {
      if (disposed || token !== openingSeq) return;
      presence.value = service.presenceSnapshot();
      atprotoStatus.value = { ...service.status };
    }
    service.onChange(refresh);
    refresh();

    window.addEventListener("pagehide", () => void local.flush());
    atproto.value = service;
    atprotoPhase.value = "ready";
    atprotoError.value = "";

    // Space attach and the first pull can outlast the account UI. Source
    // recovery still waits for them, but only up to a bounded window.
    try {
      await withTimeout(service.start(), 12_000, "Sync startup");
    } catch (cause) {
      if (!disposed && token === openingSeq) console.warn("[atproto] sync startup:", cause);
    }
  }

  /** Retries account initialization after a failed restore. */
  function retryAtproto(): void {
    const store = workspace.value;
    const activeBackend = backendRef.value;
    const local = localState.value;
    const info = activeWorkspaceInfo;
    if (!store || !activeBackend || !local || !info || atprotoPhase.value !== "error") return;
    void bootAtproto(store, activeBackend, local, info);
  }

  async function refreshWorkspaceList(): Promise<void> {
    const reg = await ensureRegistry();
    workspaces.value = await reg.list();
  }

  /** Nothing but the atproto/search/services belong to the old workspace. */
  function teardownActive({ flush = true }: { flush?: boolean } = {}): void {
    sourceSyncGeneration++;
    sourceSyncBlocked.value = false;
    unwatchSources?.();
    unwatchSources = undefined;
    atproto.value?.dispose();
    atproto.value = undefined;
    atprotoPhase.value = "loading";
    atprotoError.value = "";
    activeWorkspaceInfo = undefined;
    atprotoStatus.value = {
      signedIn: false,
      syncing: false,
      did: null,
      profile: null,
      spaceUri: null,
      spaceRole: null,
      readOnly: false,
      pendingUpdates: 0,
      lastExportAt: 0,
      lastImportAt: 0,
      assets: { syncing: false, pending: 0, revision: 0, lastSyncedAt: 0, error: null },
      members: [],
      relayConnected: false,
      error: null,
      scopes: [],
      accounts: [],
    };
    if (flush) {
      void workspace.value?.flush();
      void localState.value?.flush();
    }
    localState.value = undefined;
  }

  async function openWorkspace(
    id: string,
    options: { seed?: boolean } = {},
  ): Promise<WorkspaceStore> {
    const token = ++openingSeq;
    const switchToken = ++switchingSeq;
    switching.value = id;

    try {
      teardownActive();

      const reg = await ensureRegistry();
      const info = await reg.get(id);
      if (!info) throw new Error(`No workspace named ${id}`);
      activeWorkspaceInfo = info;

      bootWorkspaceName.value = info.name;
      await reg.save({ ...info, lastOpenedAt: Date.now() });
      if (token !== openingSeq) throw new Error("Superseded by another workspace switch");

      updateBootStep("workspace", { status: "active" });
      // A fresh doc seeds from the registry name. An existing doc's settings
      // name wins and is copied back into the registry below.
      const store = await WorkspaceStore.open(backendRef.value!, id, {
        name: info.name,
        seed: options.seed,
        readOnly: info.spaceRole === "viewer",
        ...(info.space ? { syncId: info.space.skey } : {}),
      });
      if (token !== openingSeq) return store;

      let settings = store.getSettings();
      if (settings.icon === undefined && info.icon) {
        store.updateSettings({ icon: info.icon });
        settings = store.getSettings();
      }
      const accent = resolveTheme(settings).palette.accent;
      if (settings.accent !== accent) {
        store.updateSettings({ accent });
        settings = store.getSettings();
      }
      const name = settings.name;
      const icon = settings.icon?.trim() || undefined;
      if (
        options.seed !== false &&
        (name !== info.name || icon !== info.icon || accent !== info.accent)
      ) {
        await reg.save({ ...info, lastOpenedAt: Date.now(), name, icon, accent });
      }
      updateBootStep("workspace", { status: "done" });

      // The engine's memo caches belong to the previous workspace's docs.
      evictTypstCaches();

      store.onStructureChange(() => {
        dataRevision.value += 1;
        void syncRegistryEntry(store);
      });

      activeWorkspaceId.value = id;
      workspace.value = store;
      workspaceGeneration.value += 1;
      localStorage.setItem(LAST_WORKSPACE_KEY, id);
      void refreshWorkspaceList();

      // Device-local state doubles as the source-mirror bookkeeping. Create it
      // before atproto boots so the page tree can sync right away.
      const local = new LocalState(backendRef.value!, localStatePath(id));
      localState.value = local;
      store.attachSourceSync(local);

      // Wait for the first remote page-tree pull before recovering source files.
      const sourceSyncToken = ++sourceSyncGeneration;
      sourceSyncBlocked.value = true;
      void bootAtproto(store, backendRef.value!, local, info).finally(() => {
        if (sourceSyncToken !== sourceSyncGeneration || activeWorkspaceId.value !== id) return;
        sourceSyncBlocked.value = false;
        void syncExternalChanges();
      });

      // Native and picked-folder backends push changes as they land. The
      // focus/visibility sweep still covers engines without a watcher.
      unwatchSources = store.watchSources(syncExternalChanges, () => {
        pluginFilesRevision.value += 1;
      });

      if (import.meta.dev) {
        // Console access for debugging (mirrors __typstState in typst.ts).
        (window as unknown as { __store: WorkspaceStore }).__store = store;
      }

      return store;
    } finally {
      if (switchToken === switchingSeq) switching.value = null;
    }
  }

  /**
   * Mirrors the workspace doc's name, icon, and accent into the registry, only
   * when one of them changed. Called on every structure change, so the
   * comparison is what keeps a page edit from rewriting the manifest.
   */
  async function syncRegistryEntry(store: WorkspaceStore): Promise<void> {
    const reg = await ensureRegistry();
    const entry = await reg.get(store.workspaceId);
    if (!entry) return;

    const settings = store.getSettings();
    const name = settings.name;
    const icon = settings.icon?.trim() || undefined;
    const accent = resolveTheme(settings).palette.accent;
    // Keep the synced accent cache current when the theme changes.
    if (settings.accent !== accent) store.updateSettings({ accent });
    if (entry.name === name && entry.icon === icon && entry.accent === accent) return;

    await reg.save({ ...entry, name, icon, accent });
    workspaces.value = await reg.list();
  }

  /**
   * Picks the workspace to boot: the one named by the route, else last opened,
   * else first, else a legacy "local", else a fresh one. A route id that is not
   * on this device falls back to the last workspace. It never joins a space.
   */
  async function chooseWorkspaceId(reg: WorkspaceRegistry, preferredId = ""): Promise<string> {
    const all = await reg.list();
    workspaces.value = all;
    if (preferredId) {
      const preferred = workspaceEntryForRoute(all, preferredId);
      if (preferred) return preferred.id;
    }

    if (all.length > 0) {
      const last = localStorage.getItem(LAST_WORKSPACE_KEY);
      return all.find((entry) => entry.id === last)?.id ?? all[0]!.id;
    }

    // The user deleted every workspace: show the chooser instead of silently
    // recreating a default on reload.
    if (localStorage.getItem(WORKSPACES_EMPTY_KEY)) return "";

    // First run: adopt the legacy single-workspace data under "local",
    // otherwise that id becomes the first fresh workspace.
    const legacyExists = (await backendRef.value!.read(workspacePath("local"))) !== null;
    if (legacyExists) {
      const store = await WorkspaceStore.open(backendRef.value!, "local");
      const info: WorkspaceInfo = {
        id: "local",
        name: store.getSettings().name,
        createdAt: Date.now(),
        lastOpenedAt: Date.now(),
      };
      await reg.save(info);
      return "local";
    }

    const id = createId((candidate) => all.some((entry) => entry.id === candidate));
    await reg.save({
      id,
      name: "My workspace",
      createdAt: Date.now(),
      lastOpenedAt: Date.now(),
    });
    return id;
  }

  async function ensure(preferredId = ""): Promise<WorkspaceStore | null> {
    if (workspace.value) return workspace.value;
    if (preferredId) bootWorkspaceId = preferredId;

    ensurePromise ??= (async () => {
      const attempt = ++bootAttempt;
      bootProgress.value = initialBootSteps((key) => t(key as never));
      bootWorkspaceName.value = "";
      bootNote.value = "";
      error.value = undefined;
      await ensureBackend();
      if (attempt !== bootAttempt) return null;
      const reg = await ensureRegistry();
      const id = await chooseWorkspaceId(reg, bootWorkspaceId);
      if (attempt !== bootAttempt) return null;
      if (!id) return null; // nothing to open. The shell shows the chooser

      // The editor cannot bind without wasm, so start the download while the
      // workspace doc opens. Both are wasm modules; whichever is slower sets
      // the wait.
      const engineLoad = useTypst();
      void engineLoad.catch(() => undefined);
      const store = await openWorkspace(id);
      if (attempt !== bootAttempt) return null;
      bootWorkspaceId = "";
      // A failed engine degrades to source editing; it never blocks local data.
      await prepareEditor();

      return store;
    })().catch((reason) => {
      if (reason instanceof StorageSetupPending) {
        // The shell renders the setup screen. `configureStorage` restarts
        // the boot once a location is chosen.
        return null;
      }

      markBootFailure(reason);
      throw reason;
    });

    return ensurePromise as Promise<WorkspaceStore | null>;
  }

  /**
   * Forgets a finished boot attempt so `ensure()` runs again. A failed boot
   * memoizes its rejected promise, so retrying without this re-throws the same
   * reason forever.
   */
  function resetEnsure(): void {
    ensurePromise = undefined;
  }

  async function switchWorkspace(id: string, options: { seed?: boolean } = {}): Promise<void> {
    error.value = undefined;
    try {
      ensurePromise = undefined;
      await openWorkspace(id, options);
      bootWorkspaceId = "";
      // A switch may land on a workspace with no pages. The shell picks
      // home/first page off the generation key.
    } catch (reason) {
      error.value = reason;
      throw reason;
    }
  }

  /**
   * Drops the open workspace without deleting it, so the shell can show the
   * chooser after a failed boot. Nothing is flushed: the failure may be why
   * the store cannot be written.
   */
  function closeActiveWorkspace(): void {
    // Supersede an open still in flight so it cannot install its store behind
    // the chooser when this is used from a slow or failed boot.
    bootAttempt += 1;
    openingSeq += 1;
    switchingSeq += 1;
    switching.value = null;
    teardownActive({ flush: false });
    workspace.value = undefined;
    activeWorkspaceId.value = null;
    workspaceGeneration.value += 1;
    bootWorkspaceName.value = "";
    localStorage.removeItem(LAST_WORKSPACE_KEY);
    ensurePromise = undefined;
  }

  async function createWorkspace(name: string, icon?: string): Promise<WorkspaceInfo> {
    const reg = await ensureRegistry();
    const known = await reg.list();
    const info: WorkspaceInfo = {
      id: createId((candidate) => known.some((entry) => entry.id === candidate)),
      name: name.trim() || "Untitled workspace",
      icon: icon || undefined,
      createdAt: Date.now(),
      lastOpenedAt: Date.now(),
    };
    localStorage.removeItem(WORKSPACES_EMPTY_KEY);
    await reg.save(info);
    workspaces.value = await reg.list();
    await switchWorkspace(info.id);

    return info;
  }

  /**
   * Opens a workspace that already exists in a space on the account. The
   * local doc starts empty because the sync pull supplies the remote history.
   * Seeding it first would merge a second Welcome page into that history.
   */
  async function joinWorkspace(
    space: WorkspaceSpaceRef,
    role: WorkspaceSpaceRole = "viewer",
    name = "Workspace",
  ): Promise<WorkspaceInfo> {
    const reg = await ensureRegistry();
    const known = await reg.list();
    const existing =
      known.find((entry) => entry.space?.uri === space.uri) ??
      known.find(
        (entry) =>
          !entry.space && entry.id === space.skey && atprotoStatus.value.did === space.ownerDid,
      );
    if (existing) {
      // Reopening a joined workspace must not seed a second local copy of
      // the workspace document. The remote snapshot supplies its settings.
      if (existing.spaceRole !== role || !existing.space) {
        await reg.save({
          ...existing,
          space,
          spaceRole: role,
          lastOpenedAt: Date.now(),
        });
        workspaces.value = await reg.list();
      }
      await switchWorkspace(existing.id, { seed: false });
      return existing;
    }

    const info: WorkspaceInfo = {
      // The local id is opaque. Two owners can use the same space key.
      id: createId((candidate) => known.some((entry) => entry.id === candidate)),
      name: name.trim() || "Shared workspace",
      space,
      spaceRole: role,
      createdAt: Date.now(),
      lastOpenedAt: Date.now(),
    };
    localStorage.removeItem(WORKSPACES_EMPTY_KEY);
    await reg.save(info);
    workspaces.value = await reg.list();
    await switchWorkspace(info.id, { seed: false });

    return info;
  }

  async function renameWorkspace(id: string, name: string): Promise<void> {
    const reg = await ensureRegistry();
    const entry = await reg.get(id);
    if (!entry) return;

    const trimmed = name.trim();
    if (!trimmed) return;

    await reg.save({ ...entry, name: trimmed });
    workspaces.value = await reg.list();
    if (id === activeWorkspaceId.value && workspace.value) {
      // updateSettings is synchronous (commits the Loro doc itself).
      workspace.value.updateSettings({ name: trimmed });
      return;
    }

    // Renaming a workspace that is not open still has to reach its doc: the
    // doc's settings name is what wins when it opens (and what syncs), so a
    // registry-only rename would be reverted on the next open.
    const store = await WorkspaceStore.open(backendRef.value!, id, {
      name: trimmed,
      readOnly: entry.spaceRole === "viewer",
      ...(entry.space ? { syncId: entry.space.skey } : {}),
    });
    store.updateSettings({ name: trimmed });
    await store.flush();
  }

  async function setWorkspaceIcon(id: string, icon: string): Promise<void> {
    const reg = await ensureRegistry();
    const entry = await reg.get(id);
    if (!entry) return;

    const next = icon.trim() || undefined;
    if (id === activeWorkspaceId.value && workspace.value) {
      workspace.value.updateSettings({ icon: next });
    } else {
      const store = await WorkspaceStore.open(backendRef.value!, id, {
        name: entry.name,
        readOnly: entry.spaceRole === "viewer",
        ...(entry.space ? { syncId: entry.space.skey } : {}),
      });
      store.updateSettings({ icon: next });
      await store.flush();
    }

    await reg.save({ ...entry, icon: next });
    workspaces.value = await reg.list();
  }

  /** Rewrites the registry in the given order. The switcher lists it as-is. */
  async function reorderWorkspaces(ids: readonly string[]): Promise<void> {
    const reg = await ensureRegistry();
    await reg.reorder(ids);
    workspaces.value = await reg.list();
  }

  async function deleteWorkspace(id: string): Promise<void> {
    const reg = await ensureRegistry();
    const deletingActive = activeWorkspaceId.value === id;

    // Stop the store before deleting its files. A flush here would write the
    // open workspace back into the directory after the delete.
    if (deletingActive) {
      teardownActive({ flush: false });
      workspace.value = undefined;
      activeWorkspaceId.value = null;
      workspaceGeneration.value += 1;
      localStorage.removeItem(LAST_WORKSPACE_KEY);
      ensurePromise = undefined;
    }

    await removeWorkspace(backendRef.value!, id);
    const removed = await reg.get(id);
    clearCachedTheme(id);
    if (removed?.space?.skey) clearCachedTheme(removed.space.skey);
    await reg.remove(id);
    workspaces.value = await reg.list();
    if (workspaces.value.length === 0) clearThemeCaches();

    if (deletingActive) {
      if (workspaces.value.length === 0) localStorage.setItem(WORKSPACES_EMPTY_KEY, "1");

      // Boot the next workspace that exists (if any). The shell falls back to
      // the chooser when none do.
      const next = workspaces.value[0];
      if (next) await switchWorkspace(next.id);
    }
  }

  /**
   * Deletes an owned space on the PDS, then its local copy when present.
   * Needs the signed-in owner and the space delete scope.
   */
  async function deleteAccountWorkspace(space: { ownerDid: string; skey: string }): Promise<void> {
    const service = atproto.value;
    if (!service) throw new Error("Sign in to delete a workspace space.");
    const reg = await ensureRegistry();
    const entries = await reg.list();
    const local = entries.find((entry) =>
      entry.space
        ? entry.space.ownerDid === space.ownerDid && entry.space.skey === space.skey
        : entry.id === space.skey && space.ownerDid === atprotoStatus.value.did,
    );
    await service.deleteWorkspaceSpace(space);
    if (local) await deleteWorkspace(local.id);
  }

  /** Deletes every workspace on the active backend (debug tool). */
  async function wipeStorage(): Promise<void> {
    const active = backendRef.value;
    if (!active) return;

    teardownActive({ flush: false });
    workspace.value = undefined;
    activeWorkspaceId.value = null;
    workspaceGeneration.value += 1;
    localStorage.removeItem(LAST_WORKSPACE_KEY);
    localStorage.setItem(WORKSPACES_EMPTY_KEY, "1");
    clearThemeCaches();

    const reg = await ensureRegistry();
    for (const entry of await reg.list()) {
      await removeWorkspace(active, entry.id);
      await reg.remove(entry.id);
    }

    await active.delete("workspaces.json").catch(() => {});
    workspaces.value = [];
    ensurePromise = undefined;
  }

  /** Canonical workspace id: the route id and atproto space key. */
  const workspaceId = computed(() => workspace.value?.syncId ?? activeWorkspaceId.value ?? "");

  // One debounced sync pass serves both the watcher (native, picked folder)
  // and the focus/visibility sweep that covers engines without one.
  const syncExternalChanges = useDebounceFn(() => {
    if (sourceSyncBlocked.value) return;

    void workspace.value?.syncSources().catch((reason) => {
      console.warn("[sources] sync failed:", reason);
    });
  }, 600);

  if (typeof window !== "undefined") {
    window.addEventListener("focus", syncExternalChanges);
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void syncExternalChanges();
    });
  }

  return {
    workspace,
    localState,
    error,
    dataRevision,
    pluginFilesRevision,
    ensure,
    resetEnsure,
    workspaceId,
    atproto,
    atprotoStatus,
    atprotoPhase,
    atprotoReady,
    atprotoError,
    retryAtproto,
    presence,
    bootProgress,
    bootWorkspaceName,
    bootNote,
    workspaces,
    activeWorkspaceId,
    switching,
    joinWorkspace,
    workspaceGeneration,
    switchWorkspace,
    closeActiveWorkspace,
    createWorkspace,
    renameWorkspace,
    setWorkspaceIcon,
    reorderWorkspaces,
    deleteWorkspace,
    deleteAccountWorkspace,
    refreshWorkspaceList,
    backend: backendRef,
    storageSetup,
    storageLocation,
    configureStorage,
    openStorageSetup,
    cancelStorageSetup,
    wipeStorage,
  };
}

export const useWorkspace = createSharedComposable(useWorkspaceState);
