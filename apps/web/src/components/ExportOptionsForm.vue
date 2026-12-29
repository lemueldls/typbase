<script setup lang="ts">
import type { ExportOptions } from "~/lib/exportPage";

const props = withDefaults(defineProps<{ options: ExportOptions; disabled?: boolean }>(), {
  disabled: false,
});

const emit = defineEmits<{ "update:options": [value: ExportOptions] }>();

const { t } = useI18n();

function applyOptions(value: ExportOptions): void {
  emit("update:options", value);
}
</script>

<template>
  <div class="export-form">
    <section class="export-section">
      <div class="export-section__heading">
        <h3 class="export-section__title">{{ t("exportPage.formatsTitle") }}</h3>
        <p class="export-section__hint">{{ t("exportPage.formatsHint") }}</p>
      </div>
      <ExportFormats
        :options="props.options"
        :disabled="props.disabled"
        @update:options="applyOptions"
      />
    </section>

    <section class="export-section">
      <div class="export-section__heading">
        <h3 class="export-section__title">{{ t("exportPage.renderingTitle") }}</h3>
        <p class="export-section__hint">{{ t("exportPage.renderingHint") }}</p>
      </div>
      <ExportRendering
        :options="props.options"
        :disabled="props.disabled"
        @update:options="applyOptions"
      />
    </section>
  </div>
</template>

<style>
.export-form {
  display: block flex;
  flex-direction: column;
  gap: var(--space-4);
}

.export-section {
  display: block flex;
  flex-direction: column;
  gap: var(--space-3);
}

.export-section__heading {
  display: block flex;
  flex-direction: column;
  gap: var(--space-0-5);
}

.export-section__title {
  margin: 0;
  font-size: var(--text-lg);
  font-weight: 600;
}

.export-section__hint {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}
</style>
