<script setup lang="ts">
import type { RequestActivity } from "~/lib/requestActivity";

const props = defineProps<{
  activity: RequestActivity;
}>();

const { t, locale } = useI18n();

const ACTIVITY_KEYS = {
  page: "typst.resolvingPage",
  data: "typst.resolvingData",
  plugin: "typst.resolvingPlugin",
  asset: "typst.resolvingAsset",
  path: "typst.resolvingPath",
} as const;

const isPackage = computed(() => props.activity.kind === "package");

const text = computed(() => {
  const activity = props.activity;
  if (activity.kind === "package") {
    return t("typst.downloading", { package: activity.name });
  }

  return t(ACTIVITY_KEYS[activity.kind]);
});

const fraction = computed(() =>
  props.activity.kind === "package" ? props.activity.fraction : null,
);

const percentText = computed(() => {
  const value = fraction.value;
  if (value === null) return "";

  return new Intl.NumberFormat(locale.value, {
    style: "percent",
    maximumFractionDigits: 0,
  }).format(value);
});

const title = computed(() => (props.activity.kind !== "package" ? props.activity.name : undefined));
</script>

<template>
  <div
    class="typst-activity"
    :class="{ 'typst-activity--package': isPackage }"
    role="status"
    aria-live="polite"
    :title="title"
  >
    <div class="typst-activity__row">
      <span class="typst-activity__spinner" aria-hidden="true" />
      <span class="typst-activity__text">{{ text }}</span>
      <span v-if="isPackage" class="typst-activity__percent" aria-hidden="true">
        {{ percentText }}
      </span>
    </div>
    <UiProgress
      v-if="isPackage"
      class="typst-activity__progress"
      :value="fraction === null ? null : fraction * 100"
      :aria-label="text"
    />
  </div>
</template>

<style>
.typst-activity {
  display: block flex;
  flex-direction: column;

  inline-size: fit-content;
  max-inline-size: 100%;
  padding-block: var(--space-1);
  padding-inline: var(--space-2-5);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-full);

  font-size: var(--text-xs);
  color: var(--color-text-secondary);

  background: color-mix(in srgb, var(--color-surface) 88%, transparent);
}

.typst-activity--package {
  gap: var(--space-1-5);
  padding-block: var(--space-1-5) var(--space-2);
  padding-inline: var(--space-2-5);
  border-radius: var(--radius-md);
}

.typst-activity__row {
  display: block flex;
  gap: var(--space-1-5);
  align-items: center;
  min-inline-size: 0;
}

.typst-activity__spinner {
  flex: none;

  inline-size: calc(0.8rem * var(--ui-size));
  block-size: calc(0.8rem * var(--ui-size));
  border: 2px solid color-mix(in srgb, var(--color-accent) 25%, transparent);
  border-block-start-color: var(--color-accent);
  border-radius: 50%;

  animation: typst-activity-spin 0.7s linear infinite;
}

.typst-activity__text {
  overflow: hidden;
  min-inline-size: 0;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.typst-activity__percent {
  flex: none;

  min-inline-size: 5ch;

  font-size: var(--text-xs);
  font-variant-numeric: tabular-nums;
  text-align: end;
}

.typst-activity__progress {
  inline-size: 100%;
  block-size: 3px;
}

@keyframes typst-activity-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .typst-activity__spinner {
    animation-duration: 1.6s;
  }
}
</style>
