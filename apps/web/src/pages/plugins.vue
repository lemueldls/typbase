<script setup lang="ts">
import type { PluginPatchOp, PluginSurfaceKind } from "@typbase/typing";
import type { MaterialSymbol } from "material-symbols";

import type { PluginError } from "~/composables/plugins";

import PluginCodeEditor from "~/components/studio/PluginCodeEditor.vue";
import { pushToast } from "~/composables/toasts";
import { grantedScopeGroups, scopesForGroups } from "~/lib/accountScopes";
import { LOCAL_ID_PREFIX, parseManifest, pluginSlug } from "~/lib/plugins/manifest";
import { APP_PATH } from "~/lib/workspaceRoute";

// The studio is a client tool: it needs storage and the catalog, and SSR only
// adds a hydration race for the plugin list.
definePageMeta({ ssr: false });

/**
 * Plugin studio. Pick a plugin, edit its sources with validation, preview
 * each declared surface, dispatch actions, and inspect state, view, and logs.
 * Local plugins under `plugins/<slug>/` are read and written through the
 * storage backend. Bundled plugins are read-only until forked.
 */
const plugins = usePlugins();
const { backend, workspace, ensure, dataRevision, atproto, atprotoStatus } = useWorkspace();
const accountDialog = useAccountDialog();
const { confirm } = useConfirm();
const route = useRoute();
const router = useRouter();
const compact = useMediaQuery("(max-width: 60rem)");

type StudioTab = "preview" | "source" | "data" | "logs";

const TABS: Array<{ key: StudioTab; label: string; icon: MaterialSymbol }> = [
  { key: "preview", label: "Preview", icon: "visibility" },
  { key: "source", label: "Source", icon: "code" },
  { key: "data", label: "Data", icon: "database" },
  { key: "logs", label: "Logs", icon: "receipt_long" },
];

const selectedPluginId = ref(typeof route.query.plugin === "string" ? route.query.plugin : "");
const selectedInstanceId = ref("");
const tab = ref<StudioTab>("preview");
const previewSurface = ref<PluginSurfaceKind>("pane");

const selected = computed(() =>
  plugins.catalog.value.find((entry) => entry.manifest.id === selectedPluginId.value),
);
const instances = computed(() =>
  plugins.instances.value.filter((instance) => instance.pluginId === selectedPluginId.value),
);
const installed = computed(() =>
  plugins.installs.value.find((install) => install.id === selectedPluginId.value),
);
const engineMode = computed(() => plugins.engine.mode);
const pluginOptions = computed(() =>
  plugins.catalog.value.map((entry) => ({ value: entry.manifest.id, label: entry.manifest.name })),
);
const selectedIcon = computed<MaterialSymbol>(
  () => (selected.value?.manifest.icon as MaterialSymbol | undefined) ?? "extension",
);
const forkPath = computed(() => (selected.value ? `plugins/${selected.value.slug}/` : ""));

interface StudioFile {
  /** Path relative to the plugin root. */
  name: string;
  kind: "manifest" | "typst" | "css";
  text: string;
}

// Refs live above the immediate watchers. The load and inspect functions
// below fill them.
const files = ref<StudioFile[]>([]);
const selectedFile = ref("");
const draft = ref("");
const dirty = ref(false);
const saveMessage = ref("");
const saveError = ref("");
const stateJson = ref("{}");
const viewJson = ref("{}");
const dataError = ref("");
const publishing = ref(false);
const grantingPublish = ref(false);
const canPublishExtensions = computed(
  () =>
    atprotoStatus.value.signedIn &&
    grantedScopeGroups(atprotoStatus.value.scopes).includes("extensions"),
);

onMounted(() => void ensure());

watch(selectedPluginId, (id) => {
  if (id && route.query.plugin !== id) void router.replace({ query: { plugin: id } });
  void loadFiles();
});

watch(
  instances,
  (list) => {
    if (!list.some((candidate) => candidate.id === selectedInstanceId.value)) {
      selectedInstanceId.value = list[0]?.id ?? "";
    }
  },
  { immediate: true },
);

watch(
  selectedInstanceId,
  () => {
    const kinds = plugins.surfacesOf(selectedInstanceId.value).map((surface) => surface.kind);
    if (kinds.length && !kinds.includes(previewSurface.value)) previewSurface.value = kinds[0]!;
    void refreshData();
  },
  { immediate: true },
);

// A catalog refresh, install, or source edit invalidates the file list.
watch([selected, () => plugins.installs.value.length], () => void loadFiles(), {
  immediate: true,
});

const currentFile = computed(() => files.value.find((file) => file.name === selectedFile.value));
const fileOptions = computed(() =>
  files.value.map((file) => ({ value: file.name, label: file.name })),
);
const editorLanguage = computed<"typst" | "json" | "css" | "text">(() => {
  if (currentFile.value?.kind === "typst") return "typst";
  if (currentFile.value?.kind === "manifest") return "json";
  if (currentFile.value?.kind === "css") return "css";

  return "text";
});

const editor = useTemplateRef<{ revealLine: (line: number) => void }>("editor");

function relativeSource(entry: NonNullable<typeof selected.value>, path: string): string {
  const prefix = `/typbase/plugin/${entry.slug}/`;

  return path.startsWith(prefix) ? path.slice(prefix.length) : path.replace(/^\//, "");
}

/** Clicking an error with a mapped file opens that file at its line. */
async function revealError(error: PluginError): Promise<void> {
  const entry = selected.value;
  if (!entry || !error.file) return;

  const name = relativeSource(entry, error.file);
  if (!files.value.some((file) => file.name === name)) return;

  selectedFile.value = name;
  tab.value = "source";
  await nextTick();
  if (error.line) editor.value?.revealLine(error.line);
}

function errorSite(error: PluginError): string {
  if (!error.file || !selected.value) return "";
  return `${relativeSource(selected.value, error.file)}:${error.line ?? 1}`;
}

async function readStoredFile(dir: string, name: string): Promise<string | null> {
  const bytes = await backend.value?.read(`${dir}/${name}`).catch(() => null);

  return bytes ? new TextDecoder().decode(bytes) : null;
}

async function loadFiles(): Promise<void> {
  const entry = selected.value;
  if (!entry) {
    files.value = [];
    return;
  }

  const next: StudioFile[] = [];
  const manifestText = entry.storageDir
    ? await readStoredFile(entry.storageDir, "plugin.json")
    : null;
  next.push({
    name: "plugin.json",
    kind: "manifest",
    text: manifestText ?? `${JSON.stringify(entry.manifest, null, 2)}\n`,
  });

  for (const source of entry.sources) {
    next.push({ name: relativeSource(entry, source.path), kind: "typst", text: source.text });
  }
  for (const style of entry.styles) {
    next.push({ name: style.name, kind: "css", text: style.text });
  }

  // Local files can change on disk. Prefer stored bytes over the catalog copy.
  if (entry.storageDir) {
    for (const file of next) {
      const stored = await readStoredFile(entry.storageDir, file.name);
      if (stored !== null) file.text = stored;
    }
  }

  files.value = next;
  if (!next.some((file) => file.name === selectedFile.value)) {
    selectedFile.value = next[0]?.name ?? "";
    dirty.value = false;
  } else if (!dirty.value) {
    // A reload (save, external edit) refreshes the open file in place. An
    // in-progress edit keeps its draft.
    draft.value = next.find((file) => file.name === selectedFile.value)?.text ?? "";
  }
}

watch(selectedFile, () => {
  draft.value = currentFile.value?.text ?? "";
  dirty.value = false;
  saveMessage.value = "";
  saveError.value = "";
});

watch(draft, () => {
  if (draft.value !== currentFile.value?.text) dirty.value = true;
});

async function saveFile(): Promise<void> {
  const entry = selected.value;
  const file = currentFile.value;
  saveError.value = "";
  saveMessage.value = "";
  if (!entry || !file) return;

  if (!entry.storageDir || !backend.value) {
    saveError.value = "Bundled plugins are read-only. Fork it to edit.";
    return;
  }

  if (file.kind === "manifest") {
    try {
      parseManifest(JSON.parse(draft.value) as unknown);
    } catch (error) {
      saveError.value = `Invalid manifest: ${error instanceof Error ? error.message : error}`;
      return;
    }
  }

  await backend.value.write(
    `${entry.storageDir}/${file.name}`,
    new TextEncoder().encode(draft.value),
  );
  file.text = draft.value;
  dirty.value = false;
  saveMessage.value = `Saved ${file.name}`;
  await plugins.refreshCatalog();
  await loadFiles();
}

/** Copies a bundled plugin into `plugins/<slug>/` so it can be edited. */
async function forkToLocal(): Promise<void> {
  const entry = selected.value;
  const active = backend.value;
  if (!entry || !active || entry.storageDir) return;

  for (const file of files.value) {
    await active.write(
      `${`plugins/${entry.slug}`}/${file.name}`,
      new TextEncoder().encode(file.text),
    );
  }

  await plugins.refreshCatalog();
  saveMessage.value = `Copied to ${forkPath.value}`;
  await loadFiles();
}

const newOpen = ref(false);
const newName = ref("");

const TEMPLATE_MANIFEST = (name: string, id: string) =>
  `${JSON.stringify(
    {
      id,
      name,
      version: "0.1.0",
      description: "A plugin made in the studio.",
      api: "typbase.host.v2",
      entry: "main.typ",
      icon: "extension",
      capabilities: ["plugin.data"],
      collections: {},
      surfaces: [{ kind: "pane", fn: "pane", title: name, icon: "extension" }],
    },
    null,
    2,
  )}\n`;

const TEMPLATE_MAIN = `// Every surface returns (ui, state, view). The host applies the patch and
// renders once more, so a step only describes the change.
#import "/typbase/ui.typ": *

#let step(state, view, action, ctx) = {
  if action.name == "counter.bump" {
    ops-view((count: view.at("count", default: 0) + 1))
  } else {
    (:)
  }
}

#let pane(ctx) = {
  let patch = if ctx.action != none { step(ctx.state, ctx.view, ctx.action, ctx) } else { (:) }
  let count = ctx.view.at("count", default: 0)

  surface(
    [
      #panel(title: "Hello", body: [
        #muted(body: "Count: " + str(count))
        #button("Bump", action: "counter.bump", kind: "primary")
      ])
    ],
    ..patch,
  )
}
`;

const TEMPLATE_STYLE = `/* Plugin styles. Host variables (--color-*, --space-*, --text-*, ...) and
   ctx.theme tokens keep this on the workspace palette. */
`;

async function createPlugin(): Promise<void> {
  const name = newName.value.trim();
  const active = backend.value;
  if (!name || !active) return;

  const slug = pluginSlug(`${LOCAL_ID_PREFIX}${name}`);
  const id = `${LOCAL_ID_PREFIX}${slug}`;
  const encoder = new TextEncoder();
  await active.write(`plugins/${slug}/plugin.json`, encoder.encode(TEMPLATE_MANIFEST(name, id)));
  await active.write(`plugins/${slug}/main.typ`, encoder.encode(TEMPLATE_MAIN));
  await active.write(`plugins/${slug}/style.css`, encoder.encode(TEMPLATE_STYLE));

  await plugins.refreshCatalog();
  selectedPluginId.value = id;
  selectedFile.value = "main.typ";
  newOpen.value = false;
  newName.value = "";
}

// Data and view inspection

async function refreshData(): Promise<void> {
  const store = workspace.value;
  const id = selectedInstanceId.value;
  dataError.value = "";
  if (!store || !id) {
    stateJson.value = "{}";
    viewJson.value = "{}";
    return;
  }

  try {
    stateJson.value = JSON.stringify(await store.readPluginState(id), null, 2);
  } catch (error) {
    dataError.value = String(error);
  }
  viewJson.value = JSON.stringify(plugins.viewOf(id), null, 2);
}

watch(dataRevision, () => void refreshData());
watch(
  () => plugins.logs.value.length,
  () => void refreshData(),
);

async function clearData(): Promise<void> {
  const store = workspace.value;
  const id = selectedInstanceId.value;
  if (!store || !id) return;
  const clear = await confirm({
    title: "Delete plugin data?",
    description: "Remove every record in this instance? This cannot be undone.",
  });
  if (!clear) return;

  const state = await store.readPluginState(id);
  const ops: PluginPatchOp[] = [];
  for (const [collection, records] of Object.entries(state)) {
    for (const record of records) ops.push({ op: "remove", collection, id: record.id });
  }
  if (ops.length) await store.applyPluginPatch(id, ops);
  await plugins.renderInstance(id, previewSurface.value);
  await refreshData();
}

function resetView(): void {
  if (!selectedInstanceId.value) return;
  plugins.resetView(selectedInstanceId.value);
  void plugins.renderInstance(selectedInstanceId.value, previewSurface.value);
  viewJson.value = "{}";
}

// Action dispatch

const actionName = ref("");
const actionArgs = ref("{}");
const actionFields = ref("{}");
const actionStatus = ref("");

async function dispatchAction(): Promise<void> {
  const id = selectedInstanceId.value;
  actionStatus.value = "";
  if (!id || !actionName.value.trim()) return;

  let args: Record<string, unknown> = {};
  let fields: Record<string, unknown> = {};
  try {
    args = actionArgs.value.trim() ? (JSON.parse(actionArgs.value) as Record<string, unknown>) : {};
  } catch (error) {
    actionStatus.value = `args: ${String(error)}`;
    return;
  }
  try {
    fields = actionFields.value.trim()
      ? (JSON.parse(actionFields.value) as Record<string, unknown>)
      : {};
  } catch (error) {
    actionStatus.value = `fields: ${String(error)}`;
    return;
  }

  actionStatus.value = `dispatched ${actionName.value}`;
  await plugins.dispatch(id, previewSurface.value, {
    id: crypto.randomUUID(),
    name: actionName.value.trim(),
    args,
    fields,
  });
  await refreshData();
}

async function installPlugin(): Promise<void> {
  if (!selectedPluginId.value) return;
  await plugins.install(selectedPluginId.value);
  await refreshData();
}

async function publishSelected(): Promise<void> {
  if (!selected.value || publishing.value || !canPublishExtensions.value) return;
  publishing.value = true;
  try {
    await plugins.publish(selected.value.manifest.id);
  } catch (error) {
    pushToast({
      title: error instanceof Error ? error.message : String(error),
      variant: "danger",
      duration: 7000,
    });
  } finally {
    publishing.value = false;
  }
}

async function grantPublishAccess(): Promise<void> {
  if (!atproto.value || grantingPublish.value) return;
  grantingPublish.value = true;
  try {
    await atproto.value.ensureScopes(scopesForGroups(["extensions"]));
  } catch (error) {
    pushToast({
      title: error instanceof Error ? error.message : String(error),
      variant: "danger",
      duration: 7000,
    });
  } finally {
    grantingPublish.value = false;
  }
}

function openPreview(): void {
  const id = selectedInstanceId.value;
  if (!id) return;
  if (previewSurface.value === "window") plugins.openWindow(id);
  else if (previewSurface.value === "pane") void router.push({ query: { view: `plugin:${id}` } });
}

const pluginLogs = computed(() =>
  plugins.logs.value.filter(
    (entry) => !entry.pluginId || entry.pluginId === selectedPluginId.value,
  ),
);
const pluginErrors = computed(() =>
  selectedPluginId.value ? plugins.errorsFor(selectedPluginId.value) : [],
);
const logCount = computed(() => pluginLogs.value.length + pluginErrors.value.length);

function logTone(kind: string): "neutral" | "accent" | "ok" | "warning" | "danger" | "info" {
  if (kind === "error") return "danger";
  if (kind === "patch") return "ok";
  if (kind === "action") return "accent";
  if (kind === "render") return "info";

  return "neutral";
}

function formatTime(at: number): string {
  return new Date(at).toLocaleTimeString();
}

const { copy: copyView, copied: viewCopied } = useClipboard({
  source: () => viewJson.value,
  copiedDuring: 1600,
});
const { copy: copyState, copied: stateCopied } = useClipboard({
  source: () => stateJson.value,
  copiedDuring: 1600,
});
</script>

<template>
  <main class="studio">
    <header class="studio__header">
      <UiIconButton icon="arrow_back" label="Back" variant="ghost" @click="router.push(APP_PATH)" />
      <div class="studio__heading">
        <h1 class="studio__title">Plugin studio</h1>
        <span class="studio__engine">engine: {{ engineMode }}</span>
      </div>
      <div class="studio__header-actions">
        <UiButton variant="ghost" icon="refresh" @click="plugins.refreshCatalog()">
          Reload
        </UiButton>
        <UiButton variant="primary" icon="add" @click="newOpen = true">New plugin</UiButton>
      </div>
    </header>

    <div class="studio__grid">
      <aside class="studio__sidebar">
        <section class="studio__section">
          <div class="studio__section-head">
            <h2 class="studio__label">Plugins</h2>
          </div>

          <UiSelect
            v-if="compact"
            v-model="selectedPluginId"
            :options="pluginOptions"
            label="Plugin"
            placeholder="Choose a plugin"
          />
          <ul v-else class="studio__plugin-list">
            <li v-for="entry in plugins.catalog.value" :key="entry.manifest.id">
              <button
                type="button"
                class="studio__plugin"
                :class="{ 'studio__plugin--active': entry.manifest.id === selectedPluginId }"
                @click="selectedPluginId = entry.manifest.id"
              >
                <MsIcon
                  :name="(entry.manifest.icon as MaterialSymbol | undefined) ?? 'extension'"
                  :size="18"
                />
                <span class="studio__plugin-name">{{ entry.manifest.name }}</span>
                <UiBadge
                  size="small"
                  :tone="entry.source === 'local' ? 'accent' : 'neutral'"
                  :variant="entry.source === 'local' ? 'soft' : 'outline'"
                >
                  {{ entry.source }}
                </UiBadge>
                <span
                  v-if="plugins.errorsFor(entry.manifest.id).length"
                  class="studio__issue-dot"
                  aria-hidden="true"
                />
              </button>
            </li>
          </ul>
        </section>

        <template v-if="selected">
          <section class="studio__section">
            <div class="studio__summary">
              <div class="studio__summary-head">
                <MsIcon :name="selectedIcon" :size="22" />
                <div class="studio__summary-text">
                  <span class="studio__summary-name">{{ selected.manifest.name }}</span>
                  <span class="studio__summary-meta">
                    v{{ selected.manifest.version }} · {{ selected.manifest.api }}
                  </span>
                </div>
              </div>
              <p v-if="selected.manifest.description" class="studio__description">
                {{ selected.manifest.description }}
              </p>

              <div class="studio__actions">
                <UiButton
                  v-if="!installed"
                  variant="primary"
                  icon="download"
                  @click="installPlugin"
                >
                  Install
                </UiButton>
                <template v-else>
                  <span class="studio__toggle">
                    <UiSwitch
                      :model-value="installed.enabled"
                      aria-label="Enabled"
                      @update:model-value="(value) => plugins.setEnabled(selectedPluginId, value)"
                    />
                    <span>Enabled</span>
                  </span>
                  <UiButton
                    variant="ghost"
                    icon="add"
                    @click="plugins.addInstance(selectedPluginId)"
                  >
                    Add instance
                  </UiButton>
                </template>
              </div>
            </div>
          </section>

          <section v-if="selected.source === 'local'" class="studio__section studio__publish">
            <h2 class="studio__label">Publish</h2>
            <p class="studio__muted">
              Publish this plugin and its release record to your signed-in account.
            </p>
            <p v-if="atprotoStatus.signedIn && !canPublishExtensions" class="studio__muted">
              Publishing plugins needs account permission.
            </p>
            <p v-else-if="!atprotoStatus.signedIn" class="studio__muted">
              Sign in to publish this plugin.
            </p>
            <div v-if="!canPublishExtensions" class="studio__publish-actions">
              <UiButton
                v-if="atprotoStatus.signedIn"
                variant="plain"
                icon="link"
                :disabled="grantingPublish || publishing"
                @click="grantPublishAccess"
              >
                {{ grantingPublish ? "Waiting for your provider…" : "Grant publishing access" }}
              </UiButton>
              <UiButton v-else variant="plain" icon="login" @click="accountDialog.show('signin')">
                Sign in
              </UiButton>
            </div>
            <UiButton
              variant="primary"
              icon="cloud_upload"
              :disabled="publishing || !canPublishExtensions"
              @click="publishSelected"
            >
              {{ publishing ? "Publishing…" : "Publish to Atmosphere" }}
            </UiButton>
          </section>

          <section v-else class="studio__section studio__fork">
            <h2 class="studio__label">Edit a copy</h2>
            <p class="studio__muted">
              Bundled plugins are read-only. Copy this one to
              <code>{{ forkPath }}</code> to edit it.
            </p>
            <UiButton variant="primary" icon="content_copy" @click="forkToLocal">
              Fork to workspace
            </UiButton>
          </section>

          <section class="studio__section">
            <h2 class="studio__label">Instances</h2>
            <p v-if="!instances.length" class="studio__muted">
              Install the plugin to create an instance.
            </p>
            <UiSelect
              v-else
              v-model="selectedInstanceId"
              :options="instances.map((i) => ({ value: i.id, label: i.title }))"
              label="Instance"
            />
          </section>
        </template>
      </aside>

      <section v-if="!selected" class="studio__empty">
        <MsIcon name="extension" :size="40" />
        <h2>No plugin selected</h2>
        <p>Pick a plugin {{ compact ? "above" : "on the left" }}, or create one.</p>
        <UiButton variant="primary" icon="add" @click="newOpen = true">New plugin</UiButton>
      </section>

      <section v-else class="studio__main">
        <nav class="studio__tabs" aria-label="Plugin editor">
          <button
            v-for="item in TABS"
            :key="item.key"
            type="button"
            class="studio__tab"
            :class="{ 'studio__tab--active': tab === item.key }"
            :aria-current="tab === item.key ? 'page' : undefined"
            @click="tab = item.key"
          >
            <MsIcon :name="item.icon" :size="18" />
            <span>{{ item.label }}</span>
            <UiBadge
              v-if="item.key === 'logs' && logCount"
              size="small"
              :tone="pluginErrors.length ? 'danger' : 'neutral'"
            >
              {{ logCount }}
            </UiBadge>
          </button>
        </nav>

        <div v-if="tab === 'preview'" class="studio__panel">
          <p v-if="!selectedInstanceId" class="studio__empty-state">
            Install the plugin to create an instance, then preview its surfaces here.
          </p>
          <template v-else>
            <div class="studio__row">
              <UiSelect
                v-model="previewSurface"
                :options="
                  plugins.surfacesOf(selectedInstanceId).map((surface) => ({
                    value: surface.kind,
                    label: `${surface.kind} · ${surface.fn}`,
                  }))
                "
                label="Surface"
                class="studio__select"
              />
              <UiButton v-if="previewSurface !== 'widget'" icon="open_in_new" @click="openPreview">
                Open
              </UiButton>
              <UiButton
                variant="ghost"
                icon="refresh"
                @click="plugins.renderInstance(selectedInstanceId, previewSurface)"
              >
                Recompile
              </UiButton>
            </div>

            <div class="studio__preview">
              <PluginSurface
                :key="`${selectedInstanceId}:${previewSurface}`"
                :instance-id="selectedInstanceId"
                :surface="previewSurface"
              />
            </div>

            <div class="studio__group">
              <h3 class="studio__label">Dispatch action</h3>
              <UiTextField v-model="actionName" placeholder="action name" />
              <textarea
                v-model="actionArgs"
                rows="3"
                class="studio__textarea"
                placeholder="args JSON"
              />
              <textarea
                v-model="actionFields"
                rows="2"
                class="studio__textarea"
                placeholder="fields JSON"
              />
              <div class="studio__row">
                <UiButton icon="play_arrow" @click="dispatchAction">Dispatch</UiButton>
                <span class="studio__muted">{{ actionStatus }}</span>
              </div>
            </div>
          </template>
        </div>

        <div v-else-if="tab === 'source'" class="studio__panel studio__panel--source">
          <div class="studio__source-toolbar">
            <UiSelect
              v-model="selectedFile"
              :options="fileOptions"
              label="File"
              class="studio__select"
            />
            <!-- <UiBadge size="small" shape="rounded">{{ currentFile?.kind }}</UiBadge> -->
            <UiButton variant="primary" icon="save" :disabled="!dirty" @click="saveFile">
              Save
            </UiButton>
          </div>
          <p v-if="saveError || saveMessage" class="studio__source-status" role="status">
            <span v-if="saveError" class="studio__danger">{{ saveError }}</span>
            <span v-else>{{ saveMessage }}</span>
          </p>
          <PluginCodeEditor
            ref="editor"
            v-model="draft"
            :language="editorLanguage"
            :readonly="!selected.storageDir"
            @save="saveFile"
          />
        </div>

        <div v-else-if="tab === 'data'" class="studio__panel">
          <div class="studio__row">
            <UiButton variant="ghost" icon="refresh" @click="refreshData">Refresh</UiButton>
            <UiButton
              variant="plain"
              icon="restart_alt"
              :disabled="!selectedInstanceId"
              @click="resetView"
            >
              Reset view
            </UiButton>
            <UiButton
              variant="ghost"
              icon="delete"
              class="studio__danger"
              :disabled="!selectedInstanceId"
              @click="clearData"
            >
              Clear data
            </UiButton>
          </div>
          <p v-if="dataError" class="studio__error">{{ dataError }}</p>
          <div class="studio__data-grid">
            <section class="studio__data-card">
              <header class="studio__data-head">
                <h3 class="studio__label">View</h3>
                <UiIconButton
                  :icon="viewCopied ? 'check' : 'content_copy'"
                  label="Copy view"
                  control="small"
                  variant="ghost"
                  @click="copyView()"
                />
              </header>
              <pre class="studio__pre">{{ viewJson }}</pre>
            </section>
            <section class="studio__data-card">
              <header class="studio__data-head">
                <h3 class="studio__label">State</h3>
                <UiIconButton
                  :icon="stateCopied ? 'check' : 'content_copy'"
                  label="Copy state"
                  control="small"
                  variant="ghost"
                  @click="copyState()"
                />
              </header>
              <pre class="studio__pre">{{ stateJson }}</pre>
            </section>
          </div>
        </div>

        <div v-else class="studio__panel">
          <div class="studio__row">
            <UiButton variant="ghost" icon="error" @click="plugins.clearErrors(selectedPluginId)">
              Clear errors
            </UiButton>
            <UiButton variant="ghost" icon="clear_all" @click="plugins.clearLogs()">
              Clear logs
            </UiButton>
          </div>

          <ul v-if="pluginErrors.length" class="studio__errors">
            <li v-for="(error, index) in pluginErrors" :key="index">
              <button
                type="button"
                class="studio__error studio__error--link"
                :disabled="!error.file"
                @click="revealError(error)"
              >
                <span>{{ error.message }}</span>
                <span v-if="error.file" class="studio__error-site">{{ errorSite(error) }}</span>
              </button>
            </li>
          </ul>

          <ul v-if="pluginLogs.length" class="studio__logs">
            <li v-for="(entry, index) in pluginLogs" :key="index" class="studio__log">
              <UiBadge size="small" shape="rounded" :tone="logTone(entry.kind)">
                {{ entry.kind }}
              </UiBadge>
              <span class="studio__log-time">{{ formatTime(entry.at) }}</span>
              <span class="studio__log-message">{{ entry.message }}</span>
            </li>
          </ul>
          <p v-else class="studio__empty-state">No log entries yet.</p>
        </div>
      </section>
    </div>

    <UiDialog :open="newOpen" title="New plugin" :closable="false" @update:open="newOpen = $event">
      <div class="studio__group">
        <UiTextField v-model="newName" label="Name" placeholder="My plugin" />
        <p class="studio__muted">
          Writes <code>plugins/&lt;slug&gt;/</code> with a manifest, an entry module, and a
          stylesheet.
        </p>
        <div class="studio__row">
          <UiButton variant="primary" :disabled="!newName.trim()" @click="createPlugin">
            Create
          </UiButton>
          <UiButton @click="newOpen = false">Cancel</UiButton>
        </div>
      </div>
    </UiDialog>
  </main>
</template>

<style>
.studio {
  display: block flex;
  flex-direction: column;

  block-size: 100dvb;
  min-block-size: 0;
  padding-block: var(--safe-top) var(--safe-bottom);
  padding-inline: var(--safe-left) var(--safe-right);

  color: var(--color-text);

  background: var(--color-surface);
}

.studio__header {
  display: block flex;
  gap: var(--space-2);
  align-items: center;

  min-block-size: var(--pane-header-height);
  padding-block: var(--space-2);
  padding-inline: var(--space-2) var(--space-3);
  border-block-end: 1px solid var(--color-border);

  background: var(--color-surface-2);
}

.studio__heading {
  display: block grid;
  gap: 2px;
  min-inline-size: 0;
}

.studio__title {
  overflow: hidden;

  margin: 0;

  font-size: var(--text-xl);
  font-weight: 650;
  line-height: var(--leading-tight);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.studio__engine {
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
}

.studio__header-actions {
  display: inline flex;
  gap: var(--space-1-5);
  align-items: center;
  margin-inline-start: auto;
}

.studio__grid {
  display: block grid;
  grid-template-columns: minmax(16rem, 19rem) minmax(0, 1fr);
  flex: 1;
  min-block-size: 0;
}

.studio__sidebar {
  overflow-block: auto;
  display: block flex;
  flex-direction: column;
  gap: var(--space-3);

  min-inline-size: 0;
  padding: var(--space-3);
  border-inline-end: 1px solid var(--color-border);

  background: var(--color-surface-2);
}

.studio__section {
  display: block grid;
  gap: var(--space-2);

  min-inline-size: 0;
  padding-block-start: var(--space-3);
  border-block-start: 1px solid var(--color-border);
}

.studio__section:first-child {
  padding-block-start: 0;
  border-block-start: 0;
}

.studio__section-head {
  display: block flex;
  gap: var(--space-2);
  align-items: center;
  justify-content: space-between;

  min-inline-size: 0;
}

.studio__plugin-list {
  display: block grid;
  gap: 2px;

  margin: 0;
  padding: 0;

  list-style: none;
}

.studio__plugin {
  cursor: pointer;

  display: block flex;
  gap: var(--space-2);
  align-items: center;

  inline-size: 100%;
  min-block-size: var(--control-md);
  padding-block: var(--space-1-5);
  padding-inline: var(--space-2);
  border: 1px solid transparent;
  border-radius: var(--radius-sm);

  font-family: inherit;
  font-size: var(--text-md);
  color: var(--color-text);
  text-align: start;

  background: transparent;
}

.studio__plugin:hover {
  background: var(--color-surface);
}

.studio__plugin--active {
  border-color: color-mix(in srgb, var(--color-accent) 30%, transparent);
  color: var(--color-accent);
  background: var(--color-accent-soft);
}

.studio__plugin-name {
  overflow: hidden;
  flex: 1;

  min-inline-size: 0;

  text-overflow: ellipsis;
  white-space: nowrap;
}

.studio__plugin .ui-badge {
  flex: none;
}

.studio__issue-dot {
  flex: none;

  inline-size: 6px;
  block-size: 6px;
  border-radius: var(--radius-full);

  background: var(--color-danger);
}

.studio__summary {
  display: block grid;
  gap: var(--space-2);
  min-inline-size: 0;
}

.studio__summary-head {
  display: block flex;
  gap: var(--space-2);
  align-items: center;
  min-inline-size: 0;
}

.studio__summary-text {
  display: block grid;
  gap: 2px;
  min-inline-size: 0;
}

.studio__summary-name {
  font-weight: 650;
  overflow-wrap: anywhere;
}

.studio__summary-meta {
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
}

.studio__description {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
  overflow-wrap: anywhere;
}

.studio__actions {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-1-5);
  align-items: center;
}

.studio__toggle {
  display: inline flex;
  gap: var(--space-1-5);
  align-items: center;

  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}

.studio__label {
  margin: 0;

  font-size: var(--text-sm);
  font-weight: 650;
  color: var(--color-text-secondary);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.studio__muted {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
  overflow-wrap: anywhere;
}

.studio__row {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
}

.studio__select {
  flex: 1;
  min-inline-size: 10rem;
}

.studio__publish {
  padding: var(--space-3);
  border: 1px solid color-mix(in srgb, var(--color-accent) 28%, var(--color-border));
  border-radius: var(--radius-md);
  background: var(--color-accent-soft);
}

.studio__publish .button {
  inline-size: 100%;
}

.studio__muted code,
.studio__fork code {
  padding-block: 1px;
  padding-inline: var(--space-1);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);

  font-family: var(--font-mono);
  font-size: var(--text-xs);
  color: var(--color-text);

  background: var(--color-surface);
}

.studio__main {
  display: block flex;
  flex-direction: column;
  min-inline-size: 0;
  min-block-size: 0;
}

.studio__tabs {
  display: block flex;
  gap: 2px;

  padding-block: var(--space-1);
  padding-inline: var(--space-3);
  border-block-end: 1px solid var(--color-border);

  background: var(--color-surface-2);
}

.studio__tab {
  cursor: pointer;

  display: inline flex;
  flex: 1;
  gap: var(--space-1-5);
  align-items: center;
  justify-content: center;

  min-block-size: var(--control-md);
  padding-block: 0;
  padding-inline: var(--space-2);
  border: 1px solid transparent;
  border-radius: var(--radius-sm);

  font-family: inherit;
  font-size: var(--text-md);
  font-weight: 500;
  color: var(--color-text-secondary);

  background: transparent;
}

.studio__tab:hover {
  background: var(--color-surface-3);
}

.studio__tab--active {
  border-color: var(--color-border);

  font-weight: 600;
  color: var(--color-text);

  background: var(--color-surface);
  box-shadow:
    inset 0 -2px 0 var(--color-accent),
    var(--shadow-1);
}

.studio__tab .ui-badge {
  flex: none;
}

.studio__panel {
  overflow-block: auto;
  display: block flex;
  flex-direction: column;
  gap: var(--space-3);

  min-block-size: 0;
  padding: var(--space-3);
}

.studio__panel--source {
  overflow: hidden;
  flex: 1;
}

.studio__source-toolbar {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
}

.studio__source-status {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}

.studio__preview {
  overflow: hidden;

  block-size: min(26rem, 48dvb);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);

  background: var(--color-surface-2);
}

.studio__group {
  display: block grid;
  gap: var(--space-2);
}

.studio__textarea {
  resize: block;

  inline-size: 100%;
  padding-block: var(--space-1-5);
  padding-inline: var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);

  font-family: var(--font-mono);
  font-size: var(--text-sm);
  color: var(--color-text);

  background: var(--color-surface);
}

.studio__data-grid {
  display: block grid;
  grid-template-columns: repeat(auto-fit, minmax(18rem, 1fr));
  gap: var(--space-3);
}

.studio__data-card {
  overflow: hidden;
  display: block flex;
  flex-direction: column;

  min-inline-size: 0;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);

  background: var(--color-surface);
}

.studio__data-head {
  display: block flex;
  gap: var(--space-2);
  align-items: center;
  justify-content: space-between;

  padding-block: var(--space-2);
  padding-inline: var(--space-3) var(--space-2);
  border-block-end: 1px solid var(--color-border);

  background: var(--color-surface-2);
}

.studio__pre {
  overflow: auto;

  max-block-size: min(22rem, 36dvb);
  margin: 0;
  padding: var(--space-3);

  font-family: var(--font-mono);
  font-size: var(--text-xs);
  line-height: var(--leading-normal);
  color: var(--color-text);
  overflow-wrap: anywhere;
  white-space: pre-wrap;

  background: var(--color-surface);
}

.studio__errors {
  display: block grid;
  gap: var(--space-1);

  margin: 0;
  padding: 0;

  list-style: none;
}

.studio__error {
  padding: var(--space-2);
  border: 1px solid color-mix(in srgb, var(--color-danger) 24%, transparent);
  border-radius: var(--radius-sm);

  font-size: var(--text-sm);
  color: var(--color-danger);

  background: var(--color-danger-soft);
}

.studio__error--link {
  cursor: pointer;

  display: block flex;
  gap: var(--space-2);
  align-items: baseline;
  justify-content: space-between;

  inline-size: 100%;

  font-family: inherit;
  font-size: var(--text-sm);
  text-align: start;
}

.studio__error--link:disabled {
  cursor: default;
}

.studio__error-site {
  flex: none;
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  opacity: 0.8;
}

.studio__logs {
  display: block grid;
  gap: var(--space-1-5);

  margin: 0;
  padding: 0;

  list-style: none;
}

.studio__log {
  display: block grid;
  grid-template-columns: 5.5rem 5.5rem minmax(0, 1fr);
  gap: var(--space-2);
  align-items: baseline;

  padding: var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);

  background: var(--color-surface-2);
}

.studio__log .ui-badge {
  justify-self: start;
}

.studio__log-time {
  font-size: var(--text-xs);
  font-variant-numeric: tabular-nums;
  color: var(--color-text-secondary);
  white-space: nowrap;
}

.studio__log-message {
  min-inline-size: 0;
  font-size: var(--text-sm);
  overflow-wrap: anywhere;
}

.studio__empty-state {
  display: block grid;
  place-content: center;

  min-block-size: 12rem;
  padding: var(--space-6);
  border: 1px dashed var(--color-border);
  border-radius: var(--radius-md);

  font-size: var(--text-sm);
  color: var(--color-text-secondary);
  text-align: center;
}

.studio__empty {
  display: block grid;
  gap: var(--space-2);
  place-content: center;
  justify-items: center;

  padding: var(--space-6);

  color: var(--color-text-secondary);
  text-align: center;
}

.studio__empty h2 {
  margin: 0;
  font-size: var(--text-lg);
  color: var(--color-text);
}

.studio__empty p {
  margin: 0;
}

.studio__danger {
  color: var(--color-danger);
}

@media (width <= 60rem) {
  .studio__grid {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto minmax(0, 1fr);
  }

  .studio__sidebar {
    max-block-size: 40dvb;
    padding-block: var(--space-2);
    padding-inline: var(--space-3);
    border-block-end: 1px solid var(--color-border);
    border-inline-end: 0;
  }

  .studio__tabs {
    padding-block: var(--space-1);
    padding-inline: var(--space-2);
  }

  .studio__panel {
    padding: var(--space-2);
  }

  .studio__preview {
    block-size: min(22rem, 42dvb);
  }
}

@media (width <= 40rem) {
  .studio__header {
    flex-wrap: wrap;
    padding: var(--space-2);
  }

  .studio__header-actions {
    justify-content: flex-end;
    inline-size: 100%;
  }

  .studio__title {
    font-size: var(--text-lg);
  }

  .studio__tab {
    gap: var(--space-1);
    padding-block: 0;
    padding-inline: var(--space-1);
    font-size: var(--text-sm);
  }

  .studio__data-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .studio__log {
    grid-template-columns: 5.5rem minmax(0, 1fr);
  }

  .studio__log-message {
    grid-column: 1 / -1;
  }

  .studio__publish {
    padding: var(--space-2);
  }
}
</style>
