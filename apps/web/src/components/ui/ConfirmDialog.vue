<script setup lang="ts">
const open = defineModel<boolean>("open", { default: false });

// Back closes the confirm before it leaves the app.
useBackLayer(open);

const props = withDefaults(
  defineProps<{
    title: string;
    description?: string;
    /** Short bullet points that explain consequences. */
    details?: readonly string[];
    /** Defaults to "Cancel" / "Delete" from the common strings. */
    confirmLabel?: string;
    cancelLabel?: string;
    /** Danger styles the confirm button. Set false for a neutral confirm. */
    danger?: boolean;
  }>(),
  {
    description: undefined,
    details: undefined,
    confirmLabel: undefined,
    cancelLabel: undefined,
    danger: true,
  },
);

const emit = defineEmits<{ (e: "confirm"): void }>();

// Confirm runs before the dialog closes, so a handler can still read the state
// its request was built from. The promise-based useConfirm() relies on that
// order: it settles the request first and lets the close event be a no-op.
function confirm(): void {
  emit("confirm");
  open.value = false;
}

// Same reka-ui escape hatch as UiDialog: an empty description leaves the
// internal aria-describedby id pointing at nothing.
const describedBy = computed(() =>
  props.description || props.details?.length ? {} : { "aria-describedby": undefined },
);
</script>

<template>
  <AlertDialogRoot v-model:open="open">
    <AlertDialogPortal>
      <AlertDialogOverlay class="dialog-overlay dialog-overlay--confirm" />
      <AlertDialogContent v-bind="describedBy" class="dialog dialog--confirm">
        <header class="dialog__header">
          <AlertDialogTitle class="dialog__title">{{ title }}</AlertDialogTitle>
          <AlertDialogDescription v-if="description" class="dialog__description">
            {{ description }}
          </AlertDialogDescription>
        </header>

        <div class="dialog__body">
          <ul v-if="details?.length" class="dialog__details">
            <li v-for="detail in details" :key="detail">{{ detail }}</li>
          </ul>
          <div class="dialog__actions">
            <AlertDialogCancel as-child>
              <UiButton variant="ghost">
                {{ cancelLabel ?? $t("common.cancel") }}
              </UiButton>
            </AlertDialogCancel>
            <UiButton :variant="danger ? 'danger' : 'primary'" @click="confirm">
              {{ confirmLabel ?? $t("common.delete") }}
            </UiButton>
          </div>
        </div>
      </AlertDialogContent>
    </AlertDialogPortal>
  </AlertDialogRoot>
</template>

<style>
.dialog-overlay.dialog-overlay--confirm {
  z-index: var(--z-confirm-overlay);
}

.dialog.dialog--confirm {
  z-index: var(--z-confirm);
}

.dialog--confirm .dialog__description {
  margin-block-end: var(--space-3);
}

.dialog__details {
  display: block flex;
  flex-direction: column;
  gap: var(--space-1);

  margin-block: 0 var(--space-4);
  margin-inline: 0;
  padding-inline-start: 1.25rem;

  font-size: var(--text-sm);
  line-height: var(--leading-normal);
  color: var(--color-text-secondary);
}

.dialog__details li::marker {
  color: var(--color-text-tertiary, var(--color-text-secondary));
}
</style>
