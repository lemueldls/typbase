<script setup lang="ts">
const emit = defineEmits<{ (e: "close"): void }>();
</script>

<template>
  <div class="files-view">
    <div class="files-view__toolbar" data-tauri-drag-region="deep">
      <slot name="nav-toggle" />
      <slot name="scope" />
      <span class="files-view__title">{{ $t("explorer.title") }}</span>
      <div class="files-view__actions">
        <UiIconButton icon="close" :label="$t('common.close')" @click="emit('close')" />
      </div>
    </div>

    <div class="files-view__body">
      <StorageExplorer bare initial-view="files" />
    </div>
  </div>
</template>

<style>
.files-view {
  display: flex;
  flex: 1;
  flex-direction: column;

  min-width: 0;
  min-height: 0;
}

.files-view__toolbar {
  display: flex;
  gap: var(--space-2);
  align-items: center;

  min-height: var(--pane-header-height);
  padding: var(--pane-header-pad-x);

  background: var(--color-surface-2);
}

.files-view__title {
  overflow: hidden;

  min-width: 0;

  font-size: var(--text-xl);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.files-view__toolbar .files-view__title:first-child {
  margin-left: var(--space-2);
}

.files-view__actions {
  display: inline-flex;
  align-items: center;
  margin-left: auto;
}

.files-view__body {
  overflow-y: auto;
  flex: 1;

  min-height: 0;
  padding: var(--pane-header-pad-x);

  background: var(--color-surface);
}

.files-view__body .explorer {
  max-width: 64rem;
  margin: 0 auto;
}
</style>
