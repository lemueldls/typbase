<script setup lang="ts">
import type { NotebookSession } from "~/lib/notebook";

const props = defineProps<{
  session: NotebookSession;
  disabled: boolean;
}>();

const emit = defineEmits<{
  (e: "addCell"): void;
  (e: "releaseAll"): void;
}>();
</script>

<template>
  <div class="notebook-toolbar">
    <UiButton
      variant="ghost"
      icon="add"
      class="notebook-toolbar__add"
      :aria-label="$t('notebook.addCell')"
      :disabled="disabled"
      data-notebook-add-cell
      @click="emit('addCell')"
    >
      <span class="notebook-toolbar__add-label">{{ $t("notebook.addCell") }}</span>
    </UiButton>

    <div class="notebook-toolbar__actions">
      <UiIconButton
        variant="ghost"
        icon="play_arrow"
        :label="$t('notebook.releaseAll')"
        :disabled="disabled || Object.keys(props.session.held).length === 0"
        @click="emit('releaseAll')"
      />
    </div>
  </div>
</template>

<style>
.notebook-toolbar {
  scrollbar-width: none;

  overflow-inline: auto;
  display: block flex;
  gap: var(--space-2);
  align-items: center;

  padding-block: 0 var(--space-2);
  padding-inline: var(--pane-header-pad-x);

  background: var(--color-surface-2);
}

.notebook-toolbar::-webkit-scrollbar {
  display: none;
}

.notebook-toolbar > * {
  flex: none;
}

.notebook-toolbar__actions {
  display: inline flex;
  gap: var(--space-1);
  align-items: center;
  margin-inline-start: auto;
}
</style>
