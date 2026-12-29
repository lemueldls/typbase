<script setup lang="ts">
import type { MaterialSymbol } from "material-symbols";

type NoticeTone = "info" | "warning" | "danger" | "ok";

const props = withDefaults(
  defineProps<{
    tone?: NoticeTone;
    icon?: MaterialSymbol;
    title?: string;
  }>(),
  { tone: "info", icon: undefined, title: undefined },
);

const ICONS: Record<NoticeTone, MaterialSymbol> = {
  info: "info",
  warning: "warning",
  danger: "error",
  ok: "check_circle",
};

const iconName = computed(() => props.icon ?? ICONS[props.tone]);
</script>

<template>
  <div
    class="ui-notice"
    :class="`ui-notice--${tone}`"
    :role="tone === 'danger' ? 'alert' : undefined"
  >
    <MsIcon class="ui-notice__icon" :name="iconName" :size="20" />
    <div class="ui-notice__body">
      <span v-if="title || $slots.title" class="ui-notice__title">
        <slot name="title">{{ title }}</slot>
      </span>
      <div v-if="$slots.default" class="ui-notice__content"><slot /></div>
    </div>
    <div v-if="$slots.actions" class="ui-notice__actions"><slot name="actions" /></div>
  </div>
</template>

<style>
.ui-notice {
  --notice-color: var(--color-text-secondary);
  --notice-bg: var(--color-surface-2);
  --notice-border: var(--color-border);

  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: flex-start;

  padding: var(--space-3);
  border: 1px solid var(--notice-border);
  border-radius: var(--radius-sm);

  font-size: var(--text-sm);
  line-height: var(--leading-normal);
  color: var(--color-text);

  background: var(--notice-bg);
}

.ui-notice--warning {
  --notice-color: var(--color-warning);
  --notice-bg: var(--color-warning-soft);
  --notice-border: color-mix(in srgb, var(--color-warning) 30%, var(--color-border));
}

.ui-notice--danger {
  --notice-color: var(--color-danger);
  --notice-bg: var(--color-danger-soft);
  --notice-border: color-mix(in srgb, var(--color-danger) 30%, var(--color-border));
}

.ui-notice--ok {
  --notice-color: var(--color-ok);
  --notice-bg: var(--color-ok-soft);
  --notice-border: color-mix(in srgb, var(--color-ok) 30%, var(--color-border));
}

.ui-notice__icon {
  flex: none;
  margin-block-start: 1px;
  color: var(--notice-color);
}

.ui-notice__body {
  display: block flex;
  flex: 1;
  flex-direction: column;
  gap: var(--space-1);

  min-inline-size: 0;
}

.ui-notice__title {
  font-weight: 600;
  color: var(--notice-color);
}

.ui-notice__content {
  min-inline-size: 0;
  overflow-wrap: anywhere;
}

.ui-notice__actions {
  display: block flex;
  flex: none;
  gap: var(--space-2);
  align-items: center;

  margin-inline-start: auto;
}
</style>
