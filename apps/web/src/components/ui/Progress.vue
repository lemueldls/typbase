<script setup lang="ts">
const props = withDefaults(
  defineProps<{
    /** Current value, or null for an indeterminate bar. */
    value: number | null;
    max?: number;
  }>(),
  { max: 100 },
);

const percent = computed(() =>
  props.value === null ? null : Math.min(100, Math.max(0, (props.value / props.max) * 100)),
);
</script>

<template>
  <ProgressRoot class="ui-progress" :model-value="value" :max="max">
    <ProgressIndicator
      class="ui-progress__indicator"
      :style="percent === null ? undefined : { width: `${percent}%` }"
    />
  </ProgressRoot>
</template>

<style>
.ui-progress {
  overflow: hidden;
  display: block flow;

  block-size: 2px;
  border-radius: 2px;

  background: var(--color-border);
}

.ui-progress__indicator {
  block-size: 100%;
  background: var(--color-accent);
  transition: inline-size var(--motion-base);
}

.ui-progress[data-state="indeterminate"] .ui-progress__indicator {
  inline-size: 35%;
  animation: ui-progress-indeterminate 1.1s ease-in-out infinite;
}

@keyframes ui-progress-indeterminate {
  from {
    transform: translateX(-100%);
  }

  to {
    transform: translateX(300%);
  }
}

:dir(rtl) .ui-progress[data-state="indeterminate"] .ui-progress__indicator {
  animation-name: ui-progress-indeterminate-rtl;
}

@keyframes ui-progress-indeterminate-rtl {
  from {
    transform: translateX(100%);
  }

  to {
    transform: translateX(-300%);
  }
}
</style>
