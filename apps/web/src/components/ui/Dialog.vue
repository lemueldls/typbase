<script setup lang="ts">
defineOptions({ inheritAttrs: false });

const props = withDefaults(
  defineProps<{
    title?: string;
    description?: string;
    /** "nested" stacks inside another dialog; "top" sits above all dialogs. */
    layer?: "default" | "nested" | "top";
    /** Show the corner close button. Footer Cancel/Close dialogs can opt out. */
    closable?: boolean;
    /** Fill the viewport on phones instead of floating as a card. */
    mobileFullscreen?: boolean;
  }>(),
  {
    title: undefined,
    description: undefined,
    layer: "default",
    closable: true,
    mobileFullscreen: false,
  },
);

const attrs = useAttrs();

const open = defineModel<boolean>("open", { default: false });

// Back closes the dialog before it leaves the app.
useBackLayer(open);

const emit = defineEmits<{ (e: "openAutoFocus", event: Event): void }>();

const coarsePointer = useCoarsePointer();

function onOpenAutoFocus(event: Event): void {
  // Mobile WebViews suppress the keyboard for script focus.
  if (coarsePointer.value) event.preventDefault();
  emit("openAutoFocus", event);
}

// reka-ui always puts an internal aria-describedby id on DialogContent.
const contentAttrs = computed(() => ({
  ...attrs,
  ...(!props.description && attrs["aria-describedby"] === undefined
    ? { "aria-describedby": undefined }
    : {}),
}));
</script>

<template>
  <DialogRoot v-model:open="open">
    <DialogTrigger v-if="$slots.trigger" as-child>
      <slot name="trigger" />
    </DialogTrigger>

    <DialogPortal>
      <DialogOverlay
        class="dialog-overlay"
        :class="{
          'dialog-overlay--nested': layer === 'nested',
          'dialog-overlay--top': layer === 'top',
        }"
      />
      <DialogContent
        v-bind="contentAttrs"
        class="dialog"
        :class="{
          'dialog--nested': layer === 'nested',
          'dialog--top': layer === 'top',
          'dialog--closable': closable,
          'dialog--mobile-fullscreen': mobileFullscreen,
        }"
        @open-auto-focus="onOpenAutoFocus"
      >
        <header v-if="title || description" class="dialog__header">
          <DialogTitle v-if="title" class="dialog__title">{{ title }}</DialogTitle>
          <DialogDescription v-if="description" class="dialog__description">
            {{ description }}
          </DialogDescription>
        </header>
        <div class="dialog__body">
          <slot />
        </div>
        <DialogClose
          v-if="closable"
          type="button"
          class="dialog__close"
          :aria-label="$t('common.close')"
        >
          <MsIcon name="close" :size="20" />
        </DialogClose>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<style>
/* Shared by UiDialog and UiConfirmDialog, which renders the same classes. */
.dialog-overlay {
  position: fixed;
  z-index: var(--z-overlay);
  inset: 0;
  background: var(--color-overlay);
}

/* Variants change the box with `.dialog.<variant>`: CSS chunks can load in any
   order, so an equal-specificity class would lose to this rule. */
.dialog {
  position: fixed;
  z-index: var(--z-dialog);
  inset-block-start: 50%;
  inset-inline-start: 50%;
  transform: translate(-50%, -50%);

  display: block flex;
  flex-direction: column;

  inline-size: min(420px, calc(100vi - var(--space-8)));
  max-block-size: calc(100dvb - var(--space-16) - var(--safe-top) - var(--safe-bottom));
  padding: var(--dialog-pad);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);

  background: var(--color-surface);
  box-shadow: var(--shadow-3);
}

.dialog:dir(rtl) {
  transform: translate(50%, -50%);
}

.dialog-overlay,
.dialog {
  animation: ui-overlay-fade-in var(--motion-fast);
}

.dialog-overlay[data-state="closed"],
.dialog[data-state="closed"] {
  animation: ui-overlay-fade-out var(--motion-exit);
}

.dialog__header {
  flex: none;
}

/* Negative margin + same padding keeps layout while giving outlines a gutter. */
.dialog__body {
  overflow-block: auto;
  flex: 1 1 auto;

  min-block-size: 0;
  margin: calc(var(--space-2) * -1);
  padding: var(--space-2);
}

@media (width <= 40rem) {
  /* Extra `.dialog` outranks per-dialog widths regardless of chunk order. */
  .dialog.dialog--mobile-fullscreen.dialog {
    inset-block-start: 0;
    inset-inline-start: 0;
    transform: none;

    inline-size: 100%;
    max-inline-size: none;
    block-size: 100dvb;
    max-block-size: none;
    padding-block: calc(var(--dialog-pad) + var(--safe-top))
      calc(var(--dialog-pad) + var(--safe-bottom));
    padding-inline: calc(var(--dialog-pad) + var(--safe-left))
      calc(var(--dialog-pad) + var(--safe-right));
    border: 0;
    border-radius: 0;

    box-shadow: none;
  }

  .dialog.dialog--mobile-fullscreen.dialog .dialog__close {
    inset-block-start: calc(var(--space-3) + var(--safe-top));
    inset-inline-end: calc(var(--space-3) + var(--safe-right));
  }
}

.dialog__title {
  margin-block: 0 var(--space-4);
  margin-inline: 0;
  font-size: var(--text-2xl);
}

.dialog--closable .dialog__title {
  padding-inline-end: calc(var(--control-sm) + var(--space-3));
}

.dialog__close {
  cursor: pointer;

  position: absolute;
  inset-block-start: var(--space-3);
  inset-inline-end: var(--space-3);

  display: block grid;
  place-items: center;

  inline-size: var(--control-md);
  block-size: var(--control-md);
  padding: 0;
  border: 0;
  border-radius: var(--radius-md);

  color: var(--color-text-secondary);

  background: transparent;
}

.dialog__close:hover {
  color: var(--color-text);
  background: var(--color-surface-2);
}

.dialog__close:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 2px;
}

.dialog-overlay--nested {
  z-index: calc(var(--z-dialog-top) - 7);
}

.dialog--nested {
  z-index: calc(var(--z-dialog-top) - 3);
}

.dialog-overlay--top {
  z-index: var(--z-dialog-top);
}

.dialog--top {
  z-index: calc(var(--z-dialog-top) + 5);
}

.dialog__description {
  margin-block: 0 var(--space-4);
  margin-inline: 0;

  font-size: var(--text-md);
  color: var(--color-text-secondary);
  overflow-wrap: anywhere;
}

.dialog__form {
  display: block flex;
  flex-direction: column;
  gap: var(--space-3);
}

.dialog__field {
  display: block flex;
  flex-direction: column;
  gap: var(--space-1);

  font-size: var(--text-md);
  color: var(--color-text-secondary);
}

.dialog__path {
  margin: 0;
  font-family: var(--font-mono);
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}

.dialog__error {
  margin: 0;
  font-size: var(--text-md);
  color: var(--color-danger);
}

/* Secondary line under a field, e.g. what a toggle will do. */
.dialog__hint {
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
  overflow-wrap: anywhere;
}

.dialog__actions {
  display: block flex;
  gap: var(--space-2);
  justify-content: flex-end;
  margin-block-start: var(--space-2);
}
</style>
