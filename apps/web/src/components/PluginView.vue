<script setup lang="ts">
import type { MaterialSymbol } from "material-symbols";

const props = defineProps<{ instanceId: string }>();

const emit = defineEmits<{ (e: "close"): void }>();

const plugins = usePlugins();

const instance = computed(() =>
  plugins.instances.value.find((candidate) => candidate.id === props.instanceId),
);

const title = computed(() => {
  if (!instance.value) return "";
  return plugins.manifestOf(instance.value.pluginId)?.name ?? instance.value.title;
});

const icon = computed<MaterialSymbol>(() => {
  const value = instance.value?.icon || plugins.manifestOf(instance.value?.pluginId ?? "")?.icon;
  return (value as MaterialSymbol | undefined) ?? "extension";
});

const hasWindow = computed(() =>
  plugins.surfacesOf(props.instanceId).some((surface) => surface.kind === "window"),
);
</script>

<template>
  <div class="plugin-view">
    <div class="plugin-view__toolbar" data-tauri-drag-region="deep">
      <slot name="nav-toggle" />
      <slot name="scope" />
      <!-- <MsIcon :name="icon" :size="20" class="plugin-view__icon" /> -->
      <UiTruncatedText class="plugin-view__title" :text="title" />
      <div class="plugin-view__actions">
        <UiIconButton
          v-if="hasWindow"
          icon="picture_in_picture_alt"
          :label="$t('plugins.openWindow')"
          @click="plugins.openWindow(instanceId)"
        />
        <UiIconButton icon="close" :label="$t('plugins.close')" @click="emit('close')" />
      </div>
    </div>

    <div class="plugin-view__body">
      <PluginSurface :instance-id="instanceId" surface="pane" />
    </div>
  </div>
</template>

<style>
.plugin-view {
  display: block flex;
  flex-direction: column;
  block-size: 100%;
  min-block-size: 0;
}

.plugin-view__toolbar {
  display: block flex;
  gap: var(--space-2);
  align-items: center;

  min-block-size: var(--pane-header-height);
  padding: var(--pane-header-pad-x);

  background: var(--color-surface-2);
}

.plugin-view__icon {
  flex: none;
  color: var(--color-text-secondary);
}

.plugin-view__title {
  min-inline-size: 0;
  font-size: var(--text-xl);
  font-weight: 600;
}

.plugin-view__actions {
  display: inline flex;
  gap: var(--space-1);
  align-items: center;
  margin-inline-start: auto;
}

.plugin-view__body {
  flex: 1;
  min-block-size: 0;
  padding: var(--pane-body-pad);
}
</style>
