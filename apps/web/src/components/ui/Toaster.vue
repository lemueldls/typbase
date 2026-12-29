<script setup lang="ts">
import { dismissToast, useToasts } from "~/composables/toasts";

const toasts = useToasts();

function onOpenChange(id: string, open: boolean) {
  if (!open) dismissToast(id);
}
</script>

<template>
  <ToastProvider>
    <ToastViewport class="ui-toast__viewport">
      <ToastRoot
        v-for="toast in toasts"
        :key="toast.id"
        class="ui-toast"
        :class="toast.variant ? `ui-toast--${toast.variant}` : undefined"
        :duration="toast.duration"
        @update:open="(open) => onOpenChange(toast.id, open)"
      >
        <div class="ui-toast__body">
          <ToastTitle class="ui-toast__title">{{
            toast.title ?? $t(toast.titleKey ?? "", toast.params ?? {})
          }}</ToastTitle>
          <ToastDescription v-if="toast.descriptionKey" class="ui-toast__description">
            {{ $t(toast.descriptionKey, toast.params ?? {}) }}
          </ToastDescription>
          <div v-if="toast.progress !== undefined" class="ui-toast__progress">
            <UiProgress
              class="ui-toast__bar"
              :value="toast.progress === null ? null : toast.progress * 100"
            />
            <span v-if="toast.progress !== null" class="ui-toast__percent">
              {{ Math.round(toast.progress * 100) }}%
            </span>
          </div>
          <div v-if="toast.actions?.length" class="ui-toast__actions">
            <UiButton
              v-for="action in toast.actions"
              :key="action.labelKey"
              size="small"
              variant="ghost"
              @click="action.onClick()"
            >
              {{ $t(action.labelKey) }}
            </UiButton>
          </div>
        </div>
        <button
          type="button"
          class="ui-toast__close"
          :aria-label="$t('common.close')"
          @click="dismissToast(toast.id)"
        >
          <MsIcon name="close" :size="20" />
        </button>
      </ToastRoot>
    </ToastViewport>
  </ToastProvider>
</template>

<style>
.ui-toast {
  --toast-max-height: min(
    20rem,
    calc(100dvb - var(--space-8) - var(--safe-top) - var(--safe-bottom))
  );

  display: block flex;
  gap: var(--space-2);
  align-items: center;

  inline-size: min(22rem, calc(100vi - var(--space-8)));
  max-block-size: var(--toast-max-height);
  padding: var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);

  color: var(--color-text);

  background: var(--color-surface);
  box-shadow: var(--shadow-2);
}

.ui-toast--ok {
  --toast-tone: var(--color-ok);
}

.ui-toast--info {
  --toast-tone: var(--color-info);
}

.ui-toast--warning {
  --toast-tone: var(--color-warning);
}

.ui-toast--danger {
  --toast-tone: var(--color-danger);
}

.ui-toast:is(.ui-toast--ok, .ui-toast--info, .ui-toast--warning, .ui-toast--danger) {
  border-color: color-mix(in srgb, var(--toast-tone) 45%, var(--color-border));
}

.ui-toast:is(.ui-toast--ok, .ui-toast--info, .ui-toast--warning, .ui-toast--danger)
  .ui-toast__title {
  color: var(--toast-tone);
}

.ui-toast__body {
  overflow-block: auto;
  overscroll-behavior: contain;
  display: block flex;
  flex: 1;
  flex-direction: column;
  gap: var(--space-1);

  min-inline-size: 0;
  max-block-size: calc(var(--toast-max-height) - 2 * var(--space-3) - 2px);

  overflow-wrap: anywhere;
}

.ui-toast__title {
  font-size: var(--text-md);
  font-weight: 600;
}

.ui-toast__description {
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}

.ui-toast__progress {
  display: block flex;
  gap: var(--space-2);
  align-items: center;
  margin-block-start: var(--space-1);
}

.ui-progress.ui-toast__bar {
  flex: 1;
  block-size: 3px;
}

.ui-toast__percent {
  flex: none;

  min-inline-size: 3ch;

  font-size: var(--text-xs);
  font-variant-numeric: tabular-nums;
  color: var(--color-text-secondary);
  text-align: end;
}

.ui-toast__actions {
  display: block flex;
  gap: var(--space-1);
  margin-block-start: var(--space-1);
}

.ui-toast__close {
  cursor: pointer;

  display: inline flex;
  flex: none;
  align-items: center;
  align-self: flex-start;
  justify-content: center;

  inline-size: var(--control-xs);
  block-size: var(--control-xs);
  padding: 0;
  border: none;
  border-radius: var(--radius-sm);

  color: var(--color-text-secondary);

  background: transparent;
}

.ui-toast__close:hover {
  color: var(--color-text);
  background: var(--color-surface-2);
}

.ui-toast__viewport {
  position: fixed;
  z-index: var(--z-toast);
  inset-block-end: calc(var(--space-4) + var(--safe-bottom));
  inset-inline-end: calc(var(--space-4) + var(--safe-right));

  display: block flex;
  flex-direction: column;
  gap: var(--space-2);

  margin: 0;
  padding: 0;

  list-style: none;

  outline: none;
}

.ui-toast {
  animation: ui-overlay-fade-in var(--motion-fast);
}

.ui-toast[data-state="closed"] {
  animation: ui-overlay-fade-out var(--motion-exit);
}
</style>
