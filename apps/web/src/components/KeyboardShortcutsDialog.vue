<script setup lang="ts">
import {
  APPLICATION_SHORTCUTS,
  EDITOR_SHORTCUTS,
  formatShortcut,
  type KeyboardShortcut,
} from "~/lib/keybindings";

/**
 * The app's shortcut reference. The application rows come from the same
 * registry the handlers match against. The editor rows mirror the CodeMirror
 * keymap, which lives in the published package.
 */
const open = defineModel<boolean>("open", { default: false });
const { t } = useI18n();

const groups = computed<Array<{ id: string; title: string; items: KeyboardShortcut[] }>>(() => [
  { id: "application", title: t("shortcuts.groupApp"), items: APPLICATION_SHORTCUTS },
  { id: "editor", title: t("shortcuts.groupEditor"), items: EDITOR_SHORTCUTS },
]);
</script>

<template>
  <UiDialog v-model:open="open" :title="t('shortcuts.title')" class="shortcuts-dialog">
    <p class="shortcuts__hint">{{ t("shortcuts.hint") }}</p>

    <div class="shortcuts__groups">
      <section v-for="group in groups" :key="group.id" class="shortcuts__group">
        <h3 class="shortcuts__group-title">{{ group.title }}</h3>
        <dl class="shortcuts__list">
          <div v-for="item in group.items" :key="item.id" class="shortcuts__row">
            <dt class="shortcuts__label">{{ t(item.labelKey) }}</dt>
            <dd class="shortcuts__keys">
              <UiKbd class="shortcuts__key">{{ formatShortcut(item) }}</UiKbd>
            </dd>
          </div>
        </dl>
      </section>
    </div>
  </UiDialog>
</template>

<style>
.dialog.shortcuts-dialog {
  inline-size: min(44rem, calc(100vi - var(--space-8)));
}

.shortcuts__hint {
  margin-block: 0 var(--space-3);
  margin-inline: 0;
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}

.shortcuts__groups {
  display: block grid;
  grid-template-columns: repeat(auto-fit, minmax(18rem, 1fr));
  gap: var(--space-4);
}

.shortcuts__group-title {
  margin-block: 0 var(--space-2);
  margin-inline: 0;

  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--color-text-secondary);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.shortcuts__list {
  margin: 0;
}

.shortcuts__row {
  display: block flex;
  gap: var(--space-3);
  align-items: center;
  justify-content: space-between;

  min-block-size: var(--control-sm);
  padding-block: var(--space-1);
  padding-inline: 0;
  border-block-end: 1px solid var(--color-border);
}

.shortcuts__row:last-child {
  border-block-end: none;
}

.shortcuts__label {
  min-inline-size: 0;
  font-size: var(--text-sm);
  color: var(--color-text);
}

.shortcuts__keys {
  flex: none;
  margin: 0;
}
</style>
