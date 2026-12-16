<script setup lang="ts">
import type { MaterialSymbol } from "material-symbols";

import { DEFAULT_SETTINGS, type WorkspaceInfo } from "@typbase/typing";

import { DEFAULT_WORKSPACE_ICON } from "~/lib/symbols";

const props = defineProps<{
  mode: "create" | "edit";
  /** Required in edit mode. The name/icon are seeded from it. */
  workspace?: WorkspaceInfo | null;
}>();

const open = defineModel<boolean>("open", { default: false });

const { createWorkspace, renameWorkspace, setWorkspaceIcon } = useWorkspace();
const { t } = useI18n();

const name = ref("");
const icon = ref<MaterialSymbol>(DEFAULT_WORKSPACE_ICON);
const busy = ref(false);
const error = ref("");
const nameInput = useTemplateRef<{ focus: () => void }>("nameInput");
const coarsePointer = useCoarsePointer();

const canSubmit = computed(() => name.value.trim().length > 0 && !busy.value);

watch(open, (isOpen) => {
  if (!isOpen) return;
  busy.value = false;
  error.value = "";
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
    :title="mode === 'create' ? t('switcher.createTitle') : t('switcher.renameTitle')"
    :closable="false"
    @open-auto-focus="onOpenAutoFocus"
  >
    <div class="ws-dialog__preview" aria-hidden="true">
      <span class="ws-dialog__preview-icon">
        <MsIcon :name="icon" :size="22" />
      </span>
      <span class="ws-dialog__preview-name">
        {{ name.trim() || props.workspace?.name || DEFAULT_SETTINGS.name }}
      </span>
    </div>

    <form class="dialog__form" @submit.prevent="submit">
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

      <div class="dialog__actions">
        <UiButton variant="ghost" @click="open = false">
          {{ $t("switcher.renameCancel") }}
        </UiButton>
        <UiButton variant="primary" type="submit" :disabled="!canSubmit">
          {{ mode === "create" ? t("switcher.create") : t("switcher.renameSave") }}
        </UiButton>
      </div>
    </form>

    <p v-if="error" class="dialog__error" role="alert">{{ error }}</p>
  </UiDialog>
</template>

<style>
.ws-dialog__preview {
  display: flex;
  align-items: center;
  gap: var(--space-2-5);
  margin-bottom: var(--space-4);
  padding: var(--space-2-5) var(--space-3);
  background: var(--color-surface-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
}

.ws-dialog__preview-icon {
  display: grid;
  place-content: center;
  width: var(--control-sm);
  height: var(--control-sm);
  flex: none;
  color: var(--color-accent);
  background: var(--color-accent-soft);
  border-radius: var(--radius-sm);
}

.ws-dialog__preview-name {
  min-width: 0;
  overflow: hidden;
  font-size: var(--text-xl);
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 600;
}

.dialog__field-label {
  font-size: var(--text-md);
  color: var(--color-text-secondary);
}
</style>
