<script setup lang="ts">
import type { PageMeta } from "@typbase/typing";

import type { ViewModeId } from "~/lib/view";

import { todayISO } from "~/lib/format";

defineProps<{
  pageId: string | null;
  pluginInstanceId?: string | null;
  chatThreadId?: string | null;
  graphOpen?: boolean;
  filesOpen?: boolean;
  siteOpen?: boolean;
  linksOpen: boolean;
  modelValue: ViewModeId;
}>();

const emit = defineEmits<{
  (e: "update:modelValue", mode: ViewModeId): void;
  (e: "update:linksOpen", open: boolean): void;
  (e: "openPage", id: string): void;
  (e: "openPlugin", id: string): void;
  (e: "closePlugin"): void;
  (e: "openThread", id: string): void;
  (e: "closeChat"): void;
  (e: "openGraph"): void;
  (e: "closeGraph"): void;
  (e: "openFiles"): void;
  (e: "closeFiles"): void;
  (e: "closeSite"): void;
}>();

/** The empty pane's actions need the workspace the chooser left behind. */
const { workspace: store } = useWorkspace();
const workspaceName = useWorkspaceValue(
  store,
  ["settings"],
  (workspace) => workspace.getSettings().name,
  "",
);

function onCreated(page: PageMeta): void {
  emit("openPage", page.id);
}

/** Creates today's daily note when it is missing, then opens it. */
async function openToday(): Promise<void> {
  if (!store.value) return;

  const page = await store.value.createDailyNote(todayISO());
  emit("openPage", page.id);
}
</script>

<template>
  <div class="main-pane">
    <div class="main-pane__primary">
      <ChatPane
        v-if="chatThreadId"
        :key="chatThreadId"
        :thread-id="chatThreadId"
        @close="emit('closeChat')"
        @open-page="emit('openPage', $event)"
        @open-thread="emit('openThread', $event)"
      >
        <template #nav-toggle>
          <slot name="nav-toggle" />
        </template>
        <template #scope>
          <slot name="scope" />
        </template>
      </ChatPane>

      <PluginView
        v-else-if="pluginInstanceId"
        :key="pluginInstanceId"
        :instance-id="pluginInstanceId"
        @close="emit('closePlugin')"
      >
        <template #nav-toggle>
          <slot name="nav-toggle" />
        </template>
        <template #scope>
          <slot name="scope" />
        </template>
      </PluginView>

      <GraphView
        v-else-if="graphOpen"
        :page-id="pageId"
        @open-page="emit('openPage', $event)"
        @close="emit('closeGraph')"
      >
        <template #nav-toggle>
          <slot name="nav-toggle" />
        </template>
        <template #scope>
          <slot name="scope" />
        </template>
      </GraphView>

      <FilesView v-else-if="filesOpen" @close="emit('closeFiles')">
        <template #nav-toggle>
          <slot name="nav-toggle" />
        </template>
        <template #scope>
          <slot name="scope" />
        </template>
      </FilesView>

      <SiteView
        v-else-if="siteOpen && store"
        :store="store"
        @close="emit('closeSite')"
        @open-page="emit('openPage', $event)"
      >
        <template #nav-toggle>
          <slot name="nav-toggle" />
        </template>
        <template #scope>
          <slot name="scope" />
        </template>
      </SiteView>

      <PageView
        v-else-if="pageId"
        :key="pageId"
        :page-id="pageId"
        :model-value="modelValue"
        :links-open="linksOpen"
        @update:model-value="emit('update:modelValue', $event)"
        @update:links-open="emit('update:linksOpen', $event)"
        @open-page="emit('openPage', $event)"
        @open-plugin="emit('openPlugin', $event)"
        @open-graph="emit('openGraph')"
      >
        <template #nav-toggle>
          <slot name="nav-toggle" />
        </template>
        <template #scope>
          <slot name="scope" />
        </template>
      </PageView>

      <div v-else class="app__empty">
        <div class="app__empty-toolbar" data-tauri-drag-region="deep">
          <slot name="nav-toggle" />
          <slot name="scope" />
          <!-- <span v-if="store" class="app__empty-toolbar-title">{{ workspaceName }}</span> -->
        </div>

        <div class="app__empty-body">
          <div v-if="store" class="app__empty-panel">
            <MsIcon name="note_stack" :size="44" class="app__empty-mark" />
            <p class="app__empty-title">{{ $t("empty.title") }}</p>
            <p class="app__empty-hint">{{ $t("empty.body") }}</p>

            <div class="app__empty-actions">
              <NewPageDialog :store="store" @created="onCreated">
                <UiButton variant="primary" icon="note_add">{{ $t("sidebar.newPage") }}</UiButton>
              </NewPageDialog>
              <UiButton variant="plain" icon="calendar_today" @click="openToday">
                {{ $t("empty.today") }}
              </UiButton>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style>
.main-pane {
  display: block flex;
  min-inline-size: 0;
  block-size: 100%;
  min-block-size: 0;
}

.main-pane__primary {
  display: block flex;
  flex: 1;
  flex-direction: column;

  min-inline-size: 0;
  min-block-size: 0;
}

.main-pane__primary > * {
  flex: 1;
  min-block-size: 0;
}

.app__empty {
  display: block flex;
  flex: 1;
  flex-direction: column;

  min-block-size: 0;

  color: var(--color-text-secondary);
}

.app__empty-toolbar {
  display: block flex;
  gap: var(--space-2);
  align-items: center;

  min-block-size: var(--pane-header-height);
  padding: var(--pane-header-pad-x);

  background: var(--color-surface-2);
}

.app__empty-toolbar-title {
  overflow: hidden;

  min-inline-size: 0;

  /* margin-left: var(--space-2); */
  font-size: var(--text-2xl);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.app__empty-body {
  display: block grid;
  flex: 1;
  place-content: center;
  justify-items: center;

  padding: var(--space-6);

  text-align: center;
}

.app__empty-panel {
  display: block flex;
  flex-direction: column;
  gap: var(--space-2);
  align-items: center;

  max-inline-size: 28rem;
}

.app__empty-mark {
  color: var(--color-text-secondary);
  opacity: 0.6;
}

.app__empty-title {
  margin: 0;
  font-size: var(--text-xl);
  font-weight: 600;
  color: var(--color-text);
}

.app__empty-hint {
  margin: 0;
}

.app__empty-actions {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  justify-content: center;

  margin-block-start: var(--space-2);
}
</style>
