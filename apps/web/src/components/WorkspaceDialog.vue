<script setup lang="ts">
import type { MaterialSymbol } from "material-symbols";

import { DEFAULT_SETTINGS, type WorkspaceInfo } from "@typbase/typing";

import type { TabOption } from "~/components/ui/Tabs.vue";

import WorkspaceImportForm from "~/components/WorkspaceImportForm.vue";
import { DEFAULT_WORKSPACE_ICON } from "~/lib/symbols";

const props = defineProps<{
  mode: "create" | "edit";
  /** Required in edit mode. The name/icon are seeded from it. */
  workspace?: WorkspaceInfo | null;
}>();

const open = defineModel<boolean>("open", { default: false });
const emit = defineEmits<{ (e: "imported", pageId?: string): void }>();

const { createWorkspace, renameWorkspace, setWorkspaceIcon } = useWorkspace();
const { t } = useI18n();

type CreateMode = "create" | "import";

const createMode = ref<CreateMode>("create");
const name = ref("");
const icon = ref<MaterialSymbol>(DEFAULT_WORKSPACE_ICON);
const busy = ref(false);
const error = ref("");
const nameInput = useTemplateRef<{ focus: () => void }>("nameInput");
const coarsePointer = useCoarsePointer();

const createOptions = computed<TabOption<CreateMode>[]>(() => [
  { value: "create", label: t("switcher.create") },
  { value: "import", label: t("importDialog.menu") },
]);

const title = computed(() => {
  if (props.mode === "edit") return t("switcher.renameTitle");
  if (createMode.value === "import") return t("importDialog.title");

  return t("switcher.createTitle");
});

const importing = computed(() => props.mode === "create" && createMode.value === "import");

const canSubmit = computed(() => name.value.trim().length > 0 && !busy.value);

watch(open, (isOpen) => {
  if (!isOpen) return;
  busy.value = false;
  error.value = "";
  createMode.value = "create";
  if (props.mode === "edit" && props.workspace) {
    name.value = props.workspace.name;
    icon.value = (props.workspace.icon as MaterialSymbol | undefined) ?? DEFAULT_WORKSPACE_ICON;
  } else {
    name.value = "";
    icon.value = DEFAULT_WORKSPACE_ICON;
  }
});

function onOpenAutoFocus(event: Event) {
  event.preventDefault();
  if (coarsePointer.value) return;
  nameInput.value?.focus();
}

function onImported(pageId?: string): void {
  open.value = false;
  emit("imported", pageId);
}

async function submit() {
  if (busy.value || !name.value.trim()) return;
  busy.value = true;
  error.value = "";
  try {
    if (props.mode === "create") {
      await createWorkspace(name.value, icon.value);
    } else if (props.workspace) {
      await renameWorkspace(props.workspace.id, name.value);
      const current =
        (props.workspace.icon as MaterialSymbol | undefined) ?? DEFAULT_WORKSPACE_ICON;
      if (icon.value !== current) await setWorkspaceIcon(props.workspace.id, icon.value);
    }
    open.value = false;
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <UiDialog
    v-model:open="open"
    class="workspace-dialog"
    :class="{ 'workspace-dialog--create': mode === 'create' }"
    :title="title"
    :closable="false"
    @open-auto-focus="onOpenAutoFocus"
  >
    <div v-if="mode === 'create'" class="workspace-dialog__tabs">
      <UiTabs v-model="createMode" :options="createOptions" :label="t('switcher.createTitle')" />
    </div>

    <div
      class="workspace-dialog__pane"
      :class="{ 'workspace-dialog__pane--create': mode === 'create' }"
    >
      <WorkspaceImportForm v-if="importing" @done="onImported" @cancel="open = false" />

      <form v-else class="dialog__form workspace-dialog__form" @submit.prevent="submit">
        <!-- <div class="ws-dialog__preview" aria-hidden="true">
          <span class="ws-dialog__preview-icon">
            <MsIcon :name="icon" :size="22" />
          </span>
          <span class="ws-dialog__preview-name">
            {{ name.trim() || props.workspace?.name || DEFAULT_SETTINGS.name }}
          </span>
        </div> -->

        <Label class="dialog__field">
          {{ $t("switcher.renameName") }}
          <UiTextField
            ref="nameInput"
            v-model="name"
            :aria-label="$t('switcher.renameName')"
            :maxlength="80"
          />
        </Label>

        <div class="dialog__field">
          <span class="dialog__field-label">{{ $t("switcher.iconLabel") }}</span>
          <IconPicker v-model="icon" />
        </div>

        <div class="workspace-dialog__actions">
          <UiButton variant="ghost" @click="open = false">
            {{ $t("switcher.renameCancel") }}
          </UiButton>
          <UiButton variant="primary" type="submit" :disabled="!canSubmit">
            {{ mode === "create" ? t("switcher.create") : t("switcher.renameSave") }}
          </UiButton>
        </div>
      </form>

      <p v-if="!importing && error" class="dialog__error" role="alert">{{ error }}</p>
    </div>
  </UiDialog>
</template>

<style>
.dialog.workspace-dialog--create {
  inline-size: min(38rem, calc(100vi - var(--space-8)));
}

.workspace-dialog__tabs {
  margin-block-end: var(--space-4);
}

.workspace-dialog__pane {
  display: block flex;
  flex-direction: column;
}

.workspace-dialog__pane--create {
  min-block-size: 27rem;
}

.workspace-dialog__pane > .workspace-dialog__form,
.workspace-dialog__pane > .import-form {
  flex: 1;
  min-block-size: 0;
}

.workspace-dialog__form {
  display: block flex;
  flex-direction: column;
  gap: var(--space-3);
}

.workspace-dialog__actions {
  display: block flex;
  gap: var(--space-2);
  align-items: center;
  justify-content: flex-end;

  margin-block-start: auto;
  padding-block-start: var(--space-3);
  border-block-start: 1px solid var(--color-border);
}

.ws-dialog__preview {
  display: block flex;
  gap: var(--space-2-5);
  align-items: center;

  margin-block-end: var(--space-4);
  padding-block: var(--space-2-5);
  padding-inline: var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);

  background: var(--color-surface-2);
}

.ws-dialog__preview-icon {
  display: block grid;
  flex: none;
  place-content: center;

  inline-size: var(--control-sm);
  block-size: var(--control-sm);
  border-radius: var(--radius-sm);

  color: var(--color-accent);

  background: var(--color-accent-soft);
}

.ws-dialog__preview-name {
  overflow: hidden;

  min-inline-size: 0;

  font-size: var(--text-xl);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dialog__field-label {
  font-size: var(--text-md);
  color: var(--color-text-secondary);
}
</style>
