<script setup lang="ts">
import type { PluginInstance } from "@typbase/typing";
import type { MaterialSymbol } from "material-symbols";

const props = defineProps<{
  activeInstanceId?: string | null;
  readOnly?: boolean;
}>();

const emit = defineEmits<{ (e: "openPlugin", instanceId: string): void }>();

const plugins = usePlugins();
const { t } = useI18n();
const { confirm } = useConfirm();

const managerOpen = ref(false);
const renameOpen = ref(false);
const renameTarget = ref<PluginInstance>();
const renameTitle = ref("");

const widgets = computed(() => plugins.instancesWithSurface("widget"));
/** Instances that open in a pane or a floating window get one sidebar row. */
const rows = computed(() => {
  const panes = plugins.instancesWithSurface("pane");
  const paneIds = new Set(panes.map((instance) => instance.id));

  return [
    ...panes,
    ...plugins.instancesWithSurface("window").filter((instance) => !paneIds.has(instance.id)),
  ];
});

function titleOf(instance: PluginInstance): string {
  return plugins.manifestOf(instance.pluginId)?.name ?? instance.title;
}

function iconOf(instance: PluginInstance): MaterialSymbol {
  const icon = instance.icon || plugins.manifestOf(instance.pluginId)?.icon;
  return (icon as MaterialSymbol | undefined) ?? "extension";
}

function hasProblems(instance: PluginInstance): boolean {
  return plugins.errorsFor(instance.pluginId).length > 0;
}

function openRow(instance: PluginInstance): void {
  if (plugins.surfaceOf(instance.id, "pane")) emit("openPlugin", instance.id);
  else plugins.openWindow(instance.id);
}

function openInstanceById(instanceId: string): void {
  const instance = plugins.instanceById(instanceId);
  if (instance) openRow(instance);
}

function canOpenWindow(instance: PluginInstance): boolean {
  return Boolean(
    plugins.surfaceOf(instance.id, "pane") && plugins.surfaceOf(instance.id, "window"),
  );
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

async function removeInstance(instance: PluginInstance): Promise<void> {
  const remove = await confirm({
    title: t("plugins.removeInstance"),
    description: t("plugins.confirmRemove", { name: instance.title }),
    confirmLabel: t("plugins.removeInstance"),
  });
  if (remove) await plugins.removeInstance(instance.id);
}
</script>

<template>
  <div class="plugin-sidebar">
    <div class="plugin-sidebar__header">
      <span>{{ $t("plugins.title") }}</span>
      <UiIconButton
        icon="widgets"
        :size="20"
        :label="$t('plugins.manage')"
        variant="ghost"
        @click="managerOpen = true"
      />
    </div>

    <div class="plugin-sidebar__body">
      <div v-for="instance in widgets" :key="instance.id" class="plugin-sidebar__widget">
        <PluginSurface
          :instance-id="instance.id"
          surface="widget"
          :title="titleOf(instance)"
          auto-height
        />
      </div>

      <ul v-if="rows.length" class="plugin-sidebar__list">
        <li v-for="instance in rows" :key="instance.id" class="plugin-sidebar__item">
          <button
            type="button"
            class="plugin-sidebar__row"
            :class="{ 'plugin-sidebar__row--active': instance.id === props.activeInstanceId }"
            :aria-current="instance.id === props.activeInstanceId ? 'true' : undefined"
            @click="openRow(instance)"
          >
            <MsIcon :name="iconOf(instance)" :size="20" />
            <UiTruncatedText class="plugin-sidebar__label" :text="instance.title" />
            <span
              v-if="hasProblems(instance)"
              class="plugin-sidebar__problem"
              :title="t('plugins.issues')"
            />
          </button>

          <UiMenu>
            <template #trigger>
              <UiIconButton
                icon="more_vert"
                :size="20"
                :label="t('sidebar.actions', { title: instance.title })"
                variant="ghost"
                class="button--tiny plugin-sidebar__row-more"
              />
            </template>
            <UiMenuItem
              v-if="canOpenWindow(instance)"
              icon="open_in_new"
              @select="plugins.openWindow(instance.id)"
            >
              {{ $t("plugins.openWindow") }}
            </UiMenuItem>
            <UiMenuItem icon="edit" :disabled="readOnly" @select="startRename(instance)">
              {{ $t("plugins.renameInstance") }}
            </UiMenuItem>
            <UiMenuItem
              danger
              icon="delete"
              :disabled="readOnly"
              @select="removeInstance(instance)"
            >
              {{ $t("plugins.removeInstance") }}
            </UiMenuItem>
          </UiMenu>
        </li>
      </ul>
    </div>

    <UiDialog
      :open="managerOpen"
      :title="$t('plugins.manage')"
      class="plugin-sidebar__dialog"
      mobile-fullscreen
      @update:open="managerOpen = $event"
    >
      <PluginManager @open-instance="openInstanceById" />
    </UiDialog>

    <UiDialog
      :open="renameOpen"
      :title="$t('plugins.renameInstance')"
      layer="top"
      :closable="false"
      @update:open="renameOpen = $event"
    >
      <div class="plugin-sidebar__rename">
        <UiTextField v-model="renameTitle" :label="$t('plugins.instanceName')" />
        <div class="plugin-sidebar__rename-actions">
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
.plugin-sidebar {
  display: block flex;
  flex-direction: column;
  gap: var(--space-1-5);
}

.plugin-sidebar__body {
  display: block flex;
  flex-direction: column;
  gap: var(--space-1-5);
}

.plugin-sidebar__header {
  position: sticky;
  z-index: 1;
  inset-block-start: 0;

  display: block flex;
  gap: var(--space-2);
  align-items: center;
  justify-content: space-between;

  margin-block-end: calc(-1 * var(--space-1-5));
  padding-block: var(--space-2) var(--space-1-5);
  padding-inline: var(--space-2) 0;

  font-size: var(--text-md);
  font-weight: 600;
  color: var(--color-text-secondary);
  text-transform: uppercase;
  letter-spacing: 0.04em;

  background: var(--sidebar-bg, var(--color-surface));
}

/* Desktop scrolls the body under a fixed title, so the title needs no fill
   and the backdrop texture stays continuous through the sidebar. */
@media (width >= 48.0625rem) {
  .plugin-sidebar {
    flex: 1 1 auto;
    min-block-size: 0;
  }

  .plugin-sidebar__header {
    position: static;
    background: transparent;
  }

  .plugin-sidebar__body {
    overflow-block: auto;
    flex: 1 1 auto;
    min-block-size: 0;
  }
}

.plugin-sidebar__widget {
  margin-block-end: var(--space-1);
}

.plugin-sidebar__list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.plugin-sidebar__item {
  display: block flex;
  gap: var(--space-0-5);
  align-items: center;

  padding-inline-end: var(--space-1-5);
  border-radius: var(--radius-sm);

  transition: background var(--motion-fast);
}

.plugin-sidebar__item:hover {
  background: var(--color-surface-2);
}

.plugin-sidebar__item .plugin-sidebar__row:hover {
  background: transparent;
}

.plugin-sidebar__item .plugin-sidebar__row-more {
  flex: none;
  border-radius: var(--radius-xs);
  opacity: 0;
  transition: opacity var(--motion-fast);
}

.plugin-sidebar__item .plugin-sidebar__row-more:hover,
.plugin-sidebar__item .plugin-sidebar__row-more[data-state="open"] {
  background: color-mix(in srgb, var(--color-text) 10%, transparent);
}

.plugin-sidebar__item:hover .plugin-sidebar__row-more,
.plugin-sidebar__item .plugin-sidebar__row-more:focus-visible,
.plugin-sidebar__item .plugin-sidebar__row-more[data-state="open"] {
  opacity: 1;
}

@media (hover: none) {
  .plugin-sidebar__item .plugin-sidebar__row-more {
    opacity: 1;
  }
}

.plugin-sidebar__row {
  cursor: pointer;

  display: block flex;
  flex: 1;
  gap: var(--space-2);
  align-items: center;

  inline-size: 100%;
  min-inline-size: 0;
  padding: var(--space-2);
  border: none;
  border-radius: var(--radius-sm);

  font-family: inherit;
  font-size: var(--text-md);
  color: var(--color-text);
  text-align: start;

  background: transparent;
}

.plugin-sidebar__row--active,
.plugin-sidebar__row--active:hover {
  background: var(--color-accent-soft);
}

.plugin-sidebar__label {
  flex: 1;
  min-inline-size: 0;
}

.plugin-sidebar__problem {
  flex: none;

  inline-size: 6px;
  block-size: 6px;
  border-radius: var(--radius-full);

  background: var(--color-danger);
}

.dialog.plugin-sidebar__dialog {
  overflow-block: auto;
  inline-size: min(44rem, 92vi);
  max-block-size: 82dvb;
}

.plugin-sidebar__rename {
  display: block grid;
  gap: var(--space-3);
}

.plugin-sidebar__rename-actions {
  display: block flex;
  gap: var(--space-2);
  justify-content: flex-end;
}
</style>
