<script setup lang="ts">
import type { SelectOption } from "~/components/ui/Select.vue";
import type { ExportOptions } from "~/lib/exportPage";

const props = defineProps<{ options: ExportOptions }>();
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
  <div class="export-form">
    <section class="export-section">
      <!-- <div class="export-section__heading">
        <h3 class="export-section__title">{{ $t("exportPage.formatsTitle") }}</h3>
        <p class="export-section__hint">{{ $t("exportPage.formatsHint") }}</p>
      </div> -->

      <div class="export-formats">
        <UiCheckboxCard
          :model-value="options.html"
          :label="$t('exportPage.html')"
          :hint="$t('exportPage.htmlHint')"
          @update:model-value="(value) => update('html', value)"
        />

        <UiCheckboxCard
          :model-value="options.pdf"
          :label="$t('exportPage.pdf')"
          :hint="$t('exportPage.pdfHint')"
          @update:model-value="(value) => update('pdf', value)"
        />

        <UiCheckboxCard
          :model-value="options.svg"
          :label="$t('exportPage.svg')"
          :hint="$t('exportPage.svgHint')"
          @update:model-value="(value) => update('svg', value)"
        >
          <UiCheckbox
            :model-value="options.svgMerged"
            :label="$t('exportPage.svgMerged')"
            @update:model-value="(value) => update('svgMerged', value)"
          />
        </UiCheckboxCard>

        <UiCheckboxCard
          :model-value="options.markdown"
          :label="$t('exportPage.markdown')"
          :hint="$t('exportPage.markdownHint')"
          @update:model-value="(value) => update('markdown', value)"
        >
          <div class="export-field export-field--compact">
            <span class="export-field__label">{{ $t("exportPage.markdownDialect") }}</span>
            <UiSelect
              :model-value="options.markdownDialect"
              :options="markdownOptions"
              :label="$t('exportPage.markdownDialect')"
              @update:model-value="(value) => update('markdownDialect', value)"
            />
          </div>
          <UiCheckbox
            :model-value="options.markdownEmbedHtml"
            :label="$t('exportPage.markdownEmbedHtml')"
            :disabled="options.markdownDialect === 'lichen'"
            @update:model-value="(value) => update('markdownEmbedHtml', value)"
          />
        </UiCheckboxCard>

        <UiCheckboxCard
          :model-value="options.project"
          :label="$t('exportPage.project')"
          :hint="$t('exportPage.projectHint')"
          @update:model-value="(value) => update('project', value)"
        >
          <UiCheckbox
            :model-value="options.fonts"
            :label="$t('exportPage.fonts')"
            @update:model-value="(value) => update('fonts', value)"
          />
        </UiCheckboxCard>
      </div>
    </section>

    <section class="export-section">
      <!-- <div class="export-section__heading">
        <h3 class="export-section__title">{{ $t("exportPage.renderingTitle") }}</h3>
        <p class="export-section__hint">{{ $t("exportPage.renderingHint") }}</p>
      </div> -->

      <div class="export-fields">
        <div class="export-field">
          <span class="export-field__label">{{ $t("exportPage.theme") }}</span>
          <UiSelect
            :model-value="options.theme"
            :options="themeOptions"
            :label="$t('exportPage.theme')"
            @update:model-value="(value) => update('theme', value)"
          />
        </div>

        <div class="export-field">
          <span class="export-field__label">{{ $t("exportPage.pageSize") }}</span>
          <UiSelect
            :model-value="options.pageSize"
            :options="pageSizeOptions"
            :label="$t('exportPage.pageSize')"
            @update:model-value="(value) => update('pageSize', value)"
          />
        </div>

        <div class="export-toggle">
          <UiSwitch
            :model-value="options.documentStyle"
            class="export-toggle__switch"
            @update:model-value="(value) => update('documentStyle', value)"
          >
            <span class="export-toggle__copy">
              <span class="export-field__label">{{ $t("settings.documentStyle") }}</span>
              <span class="export-field__hint">{{ $t("settings.documentStyleHint") }}</span>
            </span>
          </UiSwitch>
        </div>

        <div class="export-toggle">
          <UiSwitch
            :model-value="options.preserveNewlines"
            class="export-toggle__switch"
            @update:model-value="(value) => update('preserveNewlines', value)"
          >
            <span class="export-toggle__copy">
              <span class="export-field__label">{{ $t("exportPage.preserveNewlines") }}</span>
              <span class="export-field__hint">{{ $t("exportPage.preserveNewlinesHint") }}</span>
            </span>
          </UiSwitch>
        </div>
      </div>
    </section>
  </div>
</template>

<style>
.export-form {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.export-section {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.export-section__heading {
  display: flex;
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

.export-formats {
  display: flex;
  flex-direction: column;
  gap: var(--space-2-5);
}

.export-form .ui-checkbox-card__body > .export-field {
  flex: 1 1 14rem;
  max-width: 24rem;
}

.export-fields {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(13rem, 1fr));
  gap: var(--space-3);
  align-items: start;
}

.export-field {
  display: flex;
  flex-direction: column;
  gap: var(--space-1-5);
  min-width: 0;
}

.export-field--compact {
  gap: var(--space-1);
}

.export-toggle {
  grid-column: 1 / -1;
  padding-top: var(--space-2);
  border-top: 1px solid var(--color-border);
}

.export-toggle__switch {
  width: 100%;
}

.export-toggle__copy {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
  min-width: 0;
}

.export-field__label {
  font-size: var(--text-sm);
  font-weight: 500;
  color: var(--color-text);
}

.export-field__hint {
  margin: 0;
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
}

.export-field .ui-select__trigger,
.export-field--compact .ui-select__trigger {
  width: 100%;
}
</style>
