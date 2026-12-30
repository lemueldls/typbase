<script setup lang="ts">
import type { SelectOption } from "~/components/ui/Select.vue";
import type { ExportOptions } from "~/lib/exportPage";

const props = withDefaults(defineProps<{ options: ExportOptions; disabled?: boolean }>(), {
  disabled: false,
});

const emit = defineEmits<{ "update:options": [value: ExportOptions] }>();

const { t } = useI18n();

const markdownOptions = computed<SelectOption<ExportOptions["markdownDialect"]>[]>(() => [
  { value: "obsidian", label: t("exportPage.markdownObsidian") },
  { value: "lichen", label: t("exportPage.markdownLichen") },
  { value: "gfm", label: t("exportPage.markdownGfm") },
]);

function update<K extends keyof ExportOptions>(key: K, value: ExportOptions[K]): void {
  emit("update:options", { ...props.options, [key]: value });
}
</script>

<template>
  <div class="export-formats">
    <UiCheckboxCard
      :model-value="options.html"
      icon="html"
      :label="$t('exportPage.html')"
      :hint="$t('exportPage.htmlHint')"
      :disabled="disabled"
      @update:model-value="(value) => update('html', value)"
    />

    <UiCheckboxCard
      :model-value="options.pdf"
      icon="picture_as_pdf"
      :label="$t('exportPage.pdf')"
      :hint="$t('exportPage.pdfHint')"
      :disabled="disabled"
      @update:model-value="(value) => update('pdf', value)"
    />

    <!-- <UiCheckboxCard
      :model-value="options.svg"
      icon="image"
      :label="$t('exportPage.svg')"
      :hint="$t('exportPage.svgHint')"
      :disabled="disabled"
      @update:model-value="(value) => update('svg', value)"
    >
      <UiCheckbox
        :model-value="options.svgMerged"
        :label="$t('exportPage.svgMerged')"
        :disabled="disabled"
        @update:model-value="(value) => update('svgMerged', value)"
      />
    </UiCheckboxCard> -->

    <UiCheckboxCard
      :model-value="options.markdown"
      icon="markdown"
      :label="$t('exportPage.markdown')"
      :hint="$t('exportPage.markdownHint')"
      :disabled="disabled"
      @update:model-value="(value) => update('markdown', value)"
    >
      <div class="export-field export-field--compact">
        <span class="export-field__label">{{ $t("exportPage.markdownDialect") }}</span>
        <UiSelect
          :model-value="options.markdownDialect"
          :options="markdownOptions"
          :label="$t('exportPage.markdownDialect')"
          :disabled="disabled"
          @update:model-value="(value) => update('markdownDialect', value)"
        />
      </div>
      <UiCheckbox
        :model-value="options.markdownEmbedHtml"
        :label="$t('exportPage.markdownEmbedHtml')"
        :disabled="disabled || options.markdownDialect === 'lichen'"
        @update:model-value="(value) => update('markdownEmbedHtml', value)"
      />
      <span v-if="options.markdownDialect === 'lichen'" class="export-field__hint">
        {{ $t("exportPage.markdownLichenNoHtml") }}
      </span>
    </UiCheckboxCard>

    <UiCheckboxCard
      :model-value="options.project"
      icon="folder_copy"
      :label="$t('exportPage.project')"
      :hint="$t('exportPage.projectHint')"
      :disabled="disabled"
      @update:model-value="(value) => update('project', value)"
    >
      <UiCheckbox
        :model-value="options.fonts"
        :label="$t('exportPage.fonts')"
        :disabled="disabled"
        @update:model-value="(value) => update('fonts', value)"
      />
    </UiCheckboxCard>
  </div>
</template>

<style>
.export-formats {
  display: block grid;
  grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr));
  gap: var(--space-2-5);
  align-items: start;
}

.export-formats .ui-checkbox-card__body > .export-field {
  flex: 1 1 14rem;
  max-inline-size: 24rem;
}

.export-field {
  display: block flex;
  flex-direction: column;
  gap: var(--space-1-5);
  min-inline-size: 0;
}

.export-field--compact {
  gap: var(--space-1);
}

.export-field__label {
  font-size: var(--text-sm);
  font-weight: 500;
  color: var(--color-text);
}

.export-field__hint {
  flex-basis: 100%;
  margin: 0;
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
}

.export-field--compact .ui-select__trigger {
  inline-size: 100%;
}
</style>
