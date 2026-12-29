<script setup lang="ts">
import type { TypstRename, TypstRenameKind } from "@typbase/engine";

const props = defineProps<{
  rename: TypstRename;
  validate: (kind: TypstRenameKind, name: string) => boolean;
  error?: string;
}>();

const emit = defineEmits<{
  (e: "confirm", name: string): void;
  (e: "cancel"): void;
}>();

const { t } = useI18n();
const value = ref(props.rename.name);
const root = useTemplateRef<HTMLElement>("root");
const input = useTemplateRef<{ focus: () => void; input?: HTMLInputElement | null }>("input");
const coarsePointer = useCoarsePointer();

watch(
  () => props.rename,
  (rename) => {
    value.value = rename.name;
  },
);

const trimmed = computed(() => value.value.trim());
const valid = computed(
  () => trimmed.value.length > 0 && props.validate(props.rename.kind, trimmed.value),
);

const localError = computed(() => {
  if (!props.rename || valid.value) return "";
  if (!trimmed.value) return t("pageView.renameSymbolEmpty");

  return props.rename.kind === "label"
    ? t("pageView.renameLabelInvalid")
    : t("pageView.renameIdentInvalid");
});
const shownError = computed(() => localError.value || props.error || "");

function cancel(): void {
  emit("cancel");
}

function submit(): void {
  if (!valid.value) return;
  emit("confirm", trimmed.value);
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key !== "Escape") return;
  event.preventDefault();
  event.stopPropagation();
  cancel();
}

function onPointerDown(event: PointerEvent): void {
  const element = root.value;
  if (!element || !(event.target instanceof Node) || element.contains(event.target)) return;
  cancel();
}

onMounted(() => {
  if (!coarsePointer.value) {
    const target = input.value?.input;
    target?.focus();
    target?.select();
  }
  window.addEventListener("keydown", onKeydown, true);
  document.addEventListener("pointerdown", onPointerDown, true);
});

onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKeydown, true);
  document.removeEventListener("pointerdown", onPointerDown, true);
});
</script>

<template>
  <div
    ref="root"
    class="rename-symbol-popup"
    role="dialog"
    :aria-label="t('pageView.renameSymbol')"
  >
    <span class="visually-hidden">{{ t("pageView.renameSymbolHint") }}</span>
    <form class="rename-symbol-popup__form" @submit.prevent="submit">
      <UiTextField
        ref="input"
        v-model="value"
        size="small"
        :label="t('pageView.renameSymbolLabel')"
        class="rename-symbol-popup__input"
        autocomplete="off"
        spellcheck="false"
      />
      <!-- <UiButton variant="primary" size="small" type="submit" :disabled="!valid">
        {{ t("common.rename") }}
      </UiButton> -->
      <!-- <UiIconButton icon="close" control="small" @click="cancel" :label="t('common.cancel')" /> -->
    </form>
    <p v-if="shownError" class="rename-symbol-popup__error" role="alert">{{ shownError }}</p>
  </div>
</template>

<style>
.rename-symbol-popup__form {
  display: block flex;
  gap: var(--space-1);
  align-items: center;
  padding: var(--space-1);
}

.rename-symbol-popup__form .ui-text-field {
  flex: 1 1 auto;
  inline-size: auto;
  min-inline-size: 0;
}

.rename-symbol-popup__form .ui-text-field__input {
  font-family: var(--font-mono);
}

.rename-symbol-popup__form .button {
  flex: none;
}

.rename-symbol-popup__input {
  border-radius: var(--radius-xs);
}

.rename-symbol-popup__error {
  margin: 0;
  padding-block: 0 var(--space-1-5);
  padding-inline: var(--space-2-5);

  font-size: var(--text-xs);
  color: var(--color-danger);
}
</style>
