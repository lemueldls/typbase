<script setup lang="ts">
import type { MaterialSymbol } from "material-symbols";

import { DEFAULT_WORKSPACE_ICON } from "~/lib/symbols";

const emit = defineEmits<{
  (e: "search"): void;
  (e: "account"): void;
  (e: "graph"): void;
  (e: "chat"): void;
  (e: "site"): void;
  (e: "files"): void;
}>();

const { workspaces, activeWorkspaceId, workspace } = useWorkspace();
const settings = useWorkspaceValue(
  workspace,
  ["settings"],
  (store) => store.getSettings(),
  undefined,
);

const workspaceIcon = computed<MaterialSymbol>(() => {
  const info = workspaces.value.find((entry) => entry.id === activeWorkspaceId.value);
  return (info?.icon as MaterialSymbol | undefined) ?? DEFAULT_WORKSPACE_ICON;
});
</script>

<template>
  <WorkspaceActions
    align="start"
    @search="emit('search')"
    @account="emit('account')"
    @graph="emit('graph')"
    @chat="emit('chat')"
    @site="emit('site')"
    @files="emit('files')"
  >
    <UiTooltip :text="$t('sidebar.workspaceActions')">
      <button type="button" class="workspace-crumb" :aria-label="$t('sidebar.workspaceActions')">
        <span class="workspace-crumb__icon">
          <MsIcon :name="workspaceIcon" :size="22" />
        </span>
        <span class="workspace-crumb__name">{{ settings?.name }}</span>
        <MsIcon class="workspace-crumb__separator" name="keyboard_arrow_right" />
      </button>
    </UiTooltip>
  </WorkspaceActions>
</template>

<style>
.workspace-crumb {
  cursor: pointer;

  display: inline flex;
  flex: none;
  gap: var(--space-1-5);
  align-items: center;

  min-inline-size: 0;
  max-inline-size: 12rem;
  block-size: var(--control-md);
  padding-block: 0;
  padding-inline: var(--space-0-5);
  border: 0;
  border-radius: var(--radius-sm);

  font-family: inherit;
  font-size: var(--text-lg);
  color: var(--color-text-secondary);

  background: transparent;
}

.workspace-crumb:hover,
.workspace-crumb[data-state="open"] {
  color: var(--color-text);

  /* background: var(--color-surface-3); */
}

.workspace-crumb__icon {
  display: block grid;
  flex: none;
  place-content: center;

  inline-size: var(--control-sm);
  block-size: var(--control-sm);
  border-radius: var(--radius-sm);

  color: var(--color-accent);

  background: var(--color-accent-soft);
}

.workspace-crumb__name {
  overflow: hidden;

  min-inline-size: 0;

  font-weight: 500;
  color: var(--color-text-secondary);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.workspace-crumb:hover .workspace-crumb__name,
.workspace-crumb[data-state="open"] .workspace-crumb__name {
  color: var(--color-text);
}

.workspace-crumb__separator {
  flex: none;

  /* font-size: var(--text-md); */

  /* line-height: 1; */
  color: var(--color-text-secondary);
}

/* The name is the identity once there is room for it. The icon takes
   over when the name is hidden, so the left cluster keeps one leading glyph
   in the common case instead of an icon plus text. */
@media (width >= 40rem) {
  .workspace-crumb__icon {
    display: none;
  }
}

@media (width <= 40rem) {
  .workspace-crumb__name {
    display: none;
  }
}
</style>
