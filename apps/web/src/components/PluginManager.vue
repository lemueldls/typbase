<script setup lang="ts">
import type { PluginCapability, PluginInstance } from "@typbase/typing";
import type { MaterialSymbol } from "material-symbols";

import { isFsaSupported } from "@typbase/storage";

/**
 * Install, enable, and shape plugin instances. Shared by the sidebar dialog
 * and the debug lab (the lab renders it inline). Compile problems live in the
 * studio. This list only shows a per-plugin issue count.
 */
const emit = defineEmits<{ (e: "openInstance", instanceId: string): void }>();

const plugins = usePlugins();
const router = useRouter();
const { t } = useI18n();
const { confirm } = useConfirm();
const canImportFolder = isFsaSupported();
const compact = useMediaQuery("(max-width: 40rem)");

const renameOpen = ref(false);
const renameTarget = ref<PluginInstance>();
const renameTitle = ref("");
const installUri = ref("");
const installUriError = ref("");
const installingUri = ref(false);

async function installFromUri(): Promise<void> {
  const uri = installUri.value.trim();
  if (!uri || installingUri.value) return;
  installUriError.value = "";
  installingUri.value = true;
  try {
    await plugins.installFromUri(uri);
    installUri.value = "";
  } catch (error) {
    installUriError.value = error instanceof Error ? error.message : String(error);
  } finally {
    installingUri.value = false;
  }
}

function startRename(instance: PluginInstance): void {
  renameTarget.value = instance;
  renameTitle.value = instance.title;
  renameOpen.value = true;
}

async function confirmRename(): Promise<void> {
  const target = renameTarget.value;
  renameOpen.value = false;
  renameTarget.value = undefined;
  if (target) await plugins.renameInstance(target.id, renameTitle.value);
}

const CAPABILITY_LABELS: Record<PluginCapability, string> = {
  "pages.read": "plugins.capPagesRead",
  "pages.create": "plugins.capPagesCreate",
  "pages.write": "plugins.capPagesWrite",
  "daily.write": "plugins.capDailyWrite",
  "plugin.data": "plugins.capData",
  "plugin.ai": "plugins.capAi",
  "site.publish": "plugins.capSitePublish",
  "ui.external": "plugins.capExternal",
};

function installOf(pluginId: string) {
  return plugins.installs.value.find((install) => install.id === pluginId);
}

function instancesOf(pluginId: string) {
  return plugins.instances.value.filter((instance) => instance.pluginId === pluginId);
}

async function removePlugin(pluginId: string, name: string) {
  const remove = await confirm({
    title: t("plugins.remove"),
    description: t("plugins.confirmRemove", { name }),
    confirmLabel: t("plugins.remove"),
  });
  if (!remove) return;

  await plugins.uninstall(pluginId);
}

function develop(pluginId: string) {
  void router.push({ path: "/plugins", query: { plugin: pluginId } });
}

function openInstance(instance: PluginInstance) {
  emit("openInstance", instance.id);
}
</script>

<template>
  <div class="plugin-manager">
    <section class="plugin-manager__group">
      <h3 class="plugin-manager__title">{{ $t("plugins.installFromAtmosphere") }}</h3>
      <p class="plugin-manager__description">{{ $t("plugins.installFromAtmosphereHint") }}</p>
      <div class="plugin-manager__tools plugin-manager__tools--install">
        <UiTextField
          v-model="installUri"
          class="plugin-manager__uri"
          :placeholder="$t('plugins.installUriPlaceholder')"
          :aria-label="$t('plugins.installUri')"
          @keyup.enter="installFromUri"
        />
        <UiButton
          variant="primary"
          icon="download"
          :disabled="!installUri.trim() || installingUri"
          @click="installFromUri"
        >
          {{ installingUri ? $t("common.working") : $t("plugins.installUri") }}
        </UiButton>
      </div>
      <p v-if="installUriError" class="plugin-manager__error" role="alert">{{ installUriError }}</p>
    </section>

    <section class="plugin-manager__group">
      <div class="plugin-manager__section-head">
        <h3 class="plugin-manager__title">{{ $t("plugins.available") }}</h3>
        <UiButton
          v-if="!compact"
          size="small"
          variant="ghost"
          icon="refresh"
          @click="plugins.refreshCatalog()"
        >
          {{ $t("plugins.reload") }}
        </UiButton>
        <UiIconButton
          v-else
          icon="refresh"
          control="small"
          :label="$t('plugins.reload')"
          @click="plugins.refreshCatalog()"
        />
      </div>

      <div v-if="canImportFolder" class="plugin-manager__tools">
        <UiButton
          size="small"
          variant="plain"
          icon="folder_open"
          @click="plugins.installFromFolder()"
        >
          {{ $t("plugins.installFolder") }}
        </UiButton>
      </div>

      <p v-if="plugins.catalog.value.length === 0" class="plugin-manager__empty">
        {{ $t("plugins.noCatalog") }}
      </p>

      <article
        v-for="entry in plugins.catalog.value"
        :key="entry.manifest.id"
        class="plugin-manager__entry"
      >
        <header class="plugin-manager__entry-head">
          <span class="plugin-manager__identity">
            <MsIcon
              :name="(entry.manifest.icon as MaterialSymbol | undefined) ?? 'extension'"
              :size="20"
            />
            <span class="plugin-manager__name">{{ entry.manifest.name }}</span>
            <UiBadge size="small" variant="outline">v{{ entry.manifest.version }}</UiBadge>
            <UiBadge v-if="entry.source === 'local'" size="small" tone="accent">
              {{ $t("plugins.sourceLocal") }}
            </UiBadge>
            <UiBadge v-if="plugins.errorsFor(entry.manifest.id).length" size="small" tone="danger">
              {{ $t("plugins.issues") }}
            </UiBadge>
          </span>

          <span class="plugin-manager__actions">
            <UiButton
              v-if="!installOf(entry.manifest.id)"
              variant="primary"
              size="small"
              icon="download"
              @click="plugins.install(entry.manifest.id)"
            >
              {{ $t("plugins.install") }}
            </UiButton>
            <template v-else>
              <UiSwitch
                :model-value="installOf(entry.manifest.id)?.enabled ?? false"
                :aria-label="entry.manifest.name"
                @update:model-value="(value) => plugins.setEnabled(entry.manifest.id, value)"
              />
              <UiButton
                variant="ghost"
                size="small"
                icon="code"
                @click="develop(entry.manifest.id)"
              >
                {{ $t("plugins.develop") }}
              </UiButton>
              <UiButton
                variant="ghost"
                size="small"
                icon="delete"
                class="plugin-manager__danger"
                @click="removePlugin(entry.manifest.id, entry.manifest.name)"
              >
                {{ $t("plugins.remove") }}
              </UiButton>
            </template>
          </span>
        </header>

        <p v-if="entry.manifest.description" class="plugin-manager__description">
          {{ entry.manifest.description }}
        </p>

        <div v-if="entry.manifest.capabilities.length" class="plugin-manager__chips">
          <UiChip v-for="capability in entry.manifest.capabilities" :key="capability" size="small">
            {{ $t(CAPABILITY_LABELS[capability]) }}
          </UiChip>
        </div>

        <div v-if="installOf(entry.manifest.id)" class="plugin-manager__instances">
          <div
            v-for="instance in instancesOf(entry.manifest.id)"
            :key="instance.id"
            class="plugin-manager__instance"
          >
            <span class="plugin-manager__instance-name">
              <span class="plugin-manager__instance-icon">
                <MsIcon
                  :name="(entry.manifest.icon as MaterialSymbol | undefined) ?? 'extension'"
                  :size="18"
                />
              </span>
              <span class="plugin-manager__instance-title" :title="instance.title">
                {{ instance.title }}
              </span>
            </span>
            <span class="plugin-manager__instance-surfaces">
              <UiChip
                v-for="surface in plugins.surfacesOf(instance.id)"
                :key="surface.kind"
                size="small"
                class="plugin-manager__surface"
              >
                {{ surface.kind }}
              </UiChip>
            </span>
            <span class="plugin-manager__instance-actions">
              <UiButton
                v-if="
                  plugins.surfaceOf(instance.id, 'pane') || plugins.surfaceOf(instance.id, 'window')
                "
                variant="ghost"
                size="small"
                icon="open_in_new"
                @click="openInstance(instance)"
              >
                {{ $t("plugins.open") }}
              </UiButton>
              <UiIconButton
                icon="edit"
                :size="18"
                control="small"
                :label="$t('plugins.renameInstance')"
                @click="startRename(instance)"
              />
              <UiIconButton
                icon="delete"
                :size="18"
                control="small"
                danger
                :label="$t('plugins.removeInstance')"
                @click="plugins.removeInstance(instance.id)"
              />
            </span>
          </div>

          <div class="plugin-manager__add">
            <UiButton variant="ghost" icon="add" @click="plugins.addInstance(entry.manifest.id)">
              {{ $t("plugins.addInstance") }}
            </UiButton>
          </div>
        </div>
      </article>
    </section>

    <UiDialog
      :open="renameOpen"
      :title="$t('plugins.renameInstance')"
      layer="top"
      :closable="false"
      @update:open="renameOpen = $event"
    >
      <div class="plugin-manager__rename">
        <UiTextField v-model="renameTitle" :label="$t('plugins.instanceName')" />
        <div class="plugin-manager__rename-actions">
          <UiButton variant="primary" :disabled="!renameTitle.trim()" @click="confirmRename">
            {{ $t("common.save") }}
          </UiButton>
          <UiButton @click="renameOpen = false">{{ $t("common.cancel") }}</UiButton>
        </div>
      </div>
    </UiDialog>
  </div>
</template>

<style>
.plugin-manager {
  display: block grid;
  gap: var(--space-4);
  min-inline-size: 0;
}

.plugin-manager__group {
  display: block grid;
  gap: var(--space-2);
  min-inline-size: 0;
}

.plugin-manager__section-head {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
  justify-content: space-between;

  min-inline-size: 0;
}

.plugin-manager__title {
  margin: 0;

  font-size: var(--text-sm);
  font-weight: 650;
  color: var(--color-text-secondary);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.plugin-manager__empty {
  margin: 0;
  font-size: var(--text-md);
  color: var(--color-text-secondary);
}

.plugin-manager__tools {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-1-5);
  align-items: center;

  min-inline-size: 0;
}

.plugin-manager__tools--install {
  display: block grid;
  grid-template-columns: minmax(0, 1fr) auto;
}

.plugin-manager__uri {
  inline-size: 100%;
  min-inline-size: 0;
}

.plugin-manager__error {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-danger);
  overflow-wrap: anywhere;
}

.plugin-manager__entry {
  display: block grid;
  gap: var(--space-2);

  min-inline-size: 0;
  padding: var(--space-2-5);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);

  background: var(--color-surface-2);
}

.plugin-manager__entry-head {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;

  min-inline-size: 0;
}

.plugin-manager__identity {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-1-5);
  align-items: center;

  min-inline-size: 0;
}

.plugin-manager__name {
  min-inline-size: 0;
  font-weight: 650;
  overflow-wrap: anywhere;
}

.plugin-manager__actions {
  display: inline flex;
  flex-wrap: wrap;
  gap: var(--space-1-5);
  align-items: center;

  margin-inline-start: auto;
}

.plugin-manager__danger {
  color: var(--color-danger);
}

.plugin-manager__description {
  margin: 0;
  font-size: var(--text-md);
  color: var(--color-text-secondary);
  overflow-wrap: anywhere;
}

.plugin-manager__chips {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-1);
}

.plugin-manager__instances {
  display: block grid;
  gap: var(--space-1);
}

.plugin-manager__instance {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;

  min-inline-size: 0;
  padding: var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);

  background: var(--color-surface);
}

.plugin-manager__instance-name {
  display: inline flex;
  flex: 0 1 auto;
  gap: var(--space-2);
  align-items: center;

  min-inline-size: 0;
}

.plugin-manager__instance-icon {
  display: block grid;
  flex: none;
  place-items: center;

  inline-size: var(--control-sm);
  block-size: var(--control-sm);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);

  color: var(--color-text-secondary);

  background: var(--color-surface-2);
}

.plugin-manager__instance-title {
  overflow: hidden;

  min-inline-size: 0;

  font-size: var(--text-md);
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.plugin-manager__instance-surfaces {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-1);
}

.plugin-manager__instance-actions {
  display: inline flex;
  gap: var(--space-1);
  align-items: center;
  margin-inline-start: auto;
}

.plugin-manager__add {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-1-5);
}

.plugin-manager__rename {
  display: block grid;
  gap: var(--space-3);
}

.plugin-manager__rename-actions {
  display: block flex;
  gap: var(--space-1-5);
  justify-content: flex-end;
}

@media (width <= 40rem) {
  .plugin-manager__tools--install {
    grid-template-columns: minmax(0, 1fr);
  }

  .plugin-manager__tools--install .button {
    inline-size: 100%;
  }

  .plugin-manager__entry-head {
    justify-content: space-between;
  }

  .plugin-manager__actions {
    margin-inline-start: 0;
  }

  .plugin-manager__instance {
    display: block grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
  }

  .plugin-manager__instance-name {
    grid-column: 1;
    grid-row: 1;
  }

  .plugin-manager__instance-surfaces {
    grid-column: 1 / -1;
    grid-row: 2;
  }

  .plugin-manager__instance-actions {
    grid-column: 2;
    grid-row: 1;
    justify-self: end;
    margin-inline-start: 0;
  }

  .plugin-manager__entry {
    padding: var(--space-2);
  }
}
</style>
