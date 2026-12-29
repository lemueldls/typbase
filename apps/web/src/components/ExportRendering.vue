<script setup lang="ts">
import type { SelectOption } from "~/components/ui/Select.vue";
import type { ExportOptions } from "~/lib/exportPage";

const props = withDefaults(defineProps<{ options: ExportOptions; disabled?: boolean }>(), {
  disabled: false,
});

const emit = defineEmits<{ "update:options": [value: ExportOptions] }>();

const { t } = useI18n();

const themeOptions = computed<SelectOption<ExportOptions["theme"]>[]>(() => [
  { value: "light", label: t("exportPage.themeLight") },
  { value: "workspace", label: t("exportPage.themeWorkspace") },
]);

const pageSizeOptions: SelectOption<ExportOptions["pageSize"]>[] = [
  { value: "a4", label: "A4" },
  { value: "letter", label: "Letter" },
];

function update<K extends keyof ExportOptions>(key: K, value: ExportOptions[K]): void {
  emit("update:options", { ...props.options, [key]: value });
}
</script>

<template>
  <div class="export-rendering">
    <div class="export-fields">
      <div class="export-field">
        <span class="export-field__label">{{ $t("exportPage.theme") }}</span>
        <UiSelect
          :model-value="options.theme"
          :options="themeOptions"
          :label="$t('exportPage.theme')"
          :disabled="disabled"
          @update:model-value="(value) => update('theme', value)"
        />
      </div>

      <div class="export-field">
        <span class="export-field__label">{{ $t("exportPage.pageSize") }}</span>
        <UiSelect
          :model-value="options.pageSize"
          :options="pageSizeOptions"
          :label="$t('exportPage.pageSize')"
          :disabled="disabled"
          @update:model-value="(value) => update('pageSize', value)"
        />
      </div>
    </div>

    <div class="export-toggles">
      <UiSwitchCard
        :model-value="options.documentStyle"
        :label="$t('settings.documentStyle')"
        :hint="$t('settings.documentStyleHint')"
        :disabled="disabled"
        @update:model-value="(value) => update('documentStyle', value)"
      />

      <UiSwitchCard
        :model-value="options.preserveNewlines"
        :label="$t('exportPage.preserveNewlines')"
        :hint="$t('exportPage.preserveNewlinesHint')"
        :disabled="disabled"
        @update:model-value="(value) => update('preserveNewlines', value)"
      />
    </div>
  </div>
</template>

<style>
.export-rendering {
  display: block flex;
  flex-direction: column;
  gap: var(--space-3);
}

.export-fields {
  display: block grid;
  grid-template-columns: repeat(auto-fit, minmax(13rem, 1fr));
  gap: var(--space-3);
  align-items: start;
}

.export-field {
  display: block flex;
  flex-direction: column;
  gap: var(--space-1-5);
  min-inline-size: 0;
}

.export-field__label {
  font-size: var(--text-sm);
  font-weight: 500;
  color: var(--color-text);
}

.export-field .ui-select__trigger {
  inline-size: 100%;
}

.export-toggles {
  display: block grid;
  grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr));
  gap: var(--space-2-5);
  align-items: stretch;
}
</style>
