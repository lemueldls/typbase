<script setup lang="ts">
import type { ComboboxOption } from "~/components/ui/Combobox.vue";

const props = withDefaults(
  defineProps<{
    label: string;
    /** Shown on the trigger when no language is set. */
    placeholder?: string;
    /** Empty-value choice for following the workspace language. */
    inheritLabel?: string;
    /** Placeholder for the filtering input. */
    searchPlaceholder?: string;
    disabled?: boolean;
  }>(),
  {
    placeholder: "",
    inheritLabel: "",
    searchPlaceholder: "",
    disabled: false,
  },
);

const value = defineModel<string>({ default: "" });
const open = ref(false);
const query = ref("");
const { locale } = useI18n();

const INHERIT = "__inherit__";

const LANGUAGE_CODES = [
  "en",
  "en-US",
  "en-GB",
  "es",
  "es-ES",
  "fr",
  "fr-FR",
  "de",
  "de-DE",
  "zh",
  "zh-CN",
  "zh-TW",
  "ja",
  "ko",
  "pt",
  "pt-BR",
  "ru",
  "ar",
  "hi",
  "id",
  "tr",
  "pl",
  "nl",
  "sv",
  "uk",
  "vi",
  "th",
];

const names = computed<Intl.DisplayNames | null>(() => {
  try {
    return new Intl.DisplayNames([locale.value], { type: "language" });
  } catch {
    return null;
  }
});

function languageLabel(code: string): string {
  return names.value?.of(code) ?? code;
}

const options = computed<ComboboxOption[]>(() => {
  const list: ComboboxOption[] = [];
  if (props.inheritLabel) list.push({ value: INHERIT, label: props.inheritLabel });
  for (const code of LANGUAGE_CODES) {
    list.push({ value: code, label: languageLabel(code), description: code });
  }
  if (value.value && !LANGUAGE_CODES.includes(value.value)) {
    list.push({ value: value.value, label: languageLabel(value.value), description: value.value });
  }

  return list;
});

const filtered = computed<ComboboxOption[]>(() => {
  const needle = query.value.trim().toLowerCase();
  if (!needle) return options.value;

  const matches = options.value.filter(
    (option) =>
      option.label.toLowerCase().includes(needle) ||
      (option.description ?? "").toLowerCase().includes(needle),
  );
  if (
    /^[a-z]{2,3}(?:-[a-z]{4})?(?:-(?:[a-z]{2}|\d{3}))?(?:-[a-z0-9]{5,8})*$/i.test(needle) &&
    !options.value.some((option) => option.value.toLowerCase() === needle)
  ) {
    matches.unshift({
      value: query.value.trim(),
      label: languageLabel(query.value.trim()),
      description: query.value.trim(),
    });
  }

  return matches;
});

const current = computed(() => {
  if (!value.value) {
    return { label: props.placeholder, description: "" };
  }
  const label = languageLabel(value.value);

  return {
    label: label === value.value ? value.value : `${label} (${value.value})`,
    description: "",
  };
});

// Reka toggles the trigger, so a fresh open starts with the full list.
watch(open, (isOpen) => {
  if (isOpen) query.value = "";
});

function pick(next: string): void {
  value.value = next === INHERIT ? "" : next;
  open.value = false;
}
</script>

<template>
  <div class="language-picker">
    <UiCombobox
      v-model:open="open"
      v-model="query"
      :options="filtered"
      :label="label"
      :placeholder="searchPlaceholder"
      :disabled="disabled"
      @select="pick"
    >
      <template #trigger>
        <UiButton type="button" class="language-picker__trigger" :disabled="disabled">
          <span class="language-picker__value">{{ current.label }}</span>
          <MsIcon name="keyboard_arrow_down" :size="18" />
        </UiButton>
      </template>
    </UiCombobox>
  </div>
</template>

<style>
.language-picker {
  inline-size: 100%;
}

/* Same width rule as FontPicker: the anchor shrinks unless the trigger fills it. */
.language-picker .combobox__anchor {
  display: block flex;
  inline-size: 100%;
}

.language-picker__trigger {
  gap: var(--space-2);
  justify-content: space-between;
  inline-size: 100%;
  text-align: start;
}

.language-picker__value {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
