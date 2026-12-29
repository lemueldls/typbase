<script setup lang="ts">
import type { ComboboxOption } from "~/components/ui/Combobox.vue";

const props = withDefaults(
  defineProps<{
    options: ComboboxOption[];
    label?: string;
    placeholder?: string;
    /** Value used when the setting means "follow the text font". */
    fallback?: string;
    /** Optional footer action that opens the filtered web font loader. */
    browseLabel?: string;
    disabled?: boolean;
  }>(),
  {
    label: "",
    placeholder: "",
    fallback: "",
    browseLabel: "",
    disabled: false,
  },
);

const value = defineModel<string>({ default: "" });
const open = defineModel<boolean>("open", { default: false });
const query = defineModel<string>("query", { default: "" });

const emit = defineEmits<{
  (e: "select", value: string): void;
  (e: "browse"): void;
}>();

const current = computed(() => props.options.find((option) => option.value === value.value));

/** The combobox sets `ignoreFilter`, so the caller narrows the list. */
const filtered = computed(() => {
  const needle = query.value.trim().toLowerCase();
  if (!needle) return props.options;

  return props.options.filter(
    (option) =>
      option.label.toLowerCase().includes(needle) ||
      (option.description ?? "").toLowerCase().includes(needle),
  );
});

// Every open starts from the full list: reka toggles `open` on the trigger.
watch(open, (isOpen) => {
  if (isOpen) query.value = "";
});

function pick(next: string): void {
  value.value = next;
  open.value = false;
  emit("select", next);
}

function browse(): void {
  open.value = false;
  emit("browse");
}
</script>

<template>
  <div class="font-picker">
    <UiCombobox
      v-model:open="open"
      v-model="query"
      :options="filtered"
      :label="label"
      :placeholder="placeholder"
      :disabled="disabled"
      @select="pick"
    >
      <template #trigger>
        <UiButton type="button" class="font-picker__trigger" :disabled="disabled">
          <span class="font-picker__value">{{ current?.label ?? value ?? fallback }}</span>
          <MsIcon name="keyboard_arrow_down" :size="18" />
        </UiButton>
      </template>
      <template v-if="browseLabel" #footer>
        <div class="font-picker__actions">
          <button type="button" class="font-picker__action" @click.stop="browse">
            {{ browseLabel }}
          </button>
        </div>
      </template>
    </UiCombobox>
  </div>
</template>

<style>
.font-picker {
  width: 100%;
}

/* The anchor is `inline-flex`, which shrinks to the label. A picker in a form
   row has to fill it, so the anchor stretches and the button takes the width.
   The class cannot go on `UiCombobox` itself: it forwards attrs to its content,
   so it would style the dropdown instead of the trigger. */
.font-picker .combobox__anchor {
  display: flex;
  width: 100%;
}

.font-picker__trigger {
  gap: var(--space-2);
  justify-content: space-between;
  width: 100%;
  text-align: left;
}

.font-picker__value {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.font-picker__actions {
  display: flex;
  flex-direction: column;
  gap: 2px;

  padding-top: var(--space-1);
  border-top: 1px solid var(--color-border);
}

.font-picker__action {
  cursor: pointer;

  width: 100%;
  padding: var(--space-2);
  border: 0;
  border-radius: var(--radius-sm);

  font: inherit;
  font-size: var(--text-sm);
  color: var(--color-text);
  text-align: left;

  background: transparent;
}

.font-picker__action:hover {
  background: var(--color-surface-2);
}
</style>
