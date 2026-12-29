<script setup lang="ts">
defineOptions({ inheritAttrs: false });

withDefaults(
  defineProps<{
    /** Accessible name for the input. */
    label: string;
    placeholder?: string;
    disabled?: boolean;
    /** Maximum number of tags. Zero means no limit. */
    max?: number;
  }>(),
  { placeholder: undefined, disabled: false, max: 0 },
);

const tags = defineModel<string[]>({ default: () => [] });
</script>

<template>
  <TagsInputRoot
    v-model="tags"
    v-bind="$attrs"
    class="ui-tags-input"
    :add-on-paste="true"
    :add-on-blur="true"
    :add-on-tab="true"
    :duplicate="false"
    :disabled="disabled"
    :max="max"
  >
    <TagsInputItem v-for="tag in tags" :key="tag" :value="tag" class="ui-tags-input__item">
      <TagsInputItemText class="ui-tags-input__text" />
      <TagsInputItemDelete class="ui-tags-input__delete">
        <MsIcon name="close" :size="14" />
      </TagsInputItemDelete>
    </TagsInputItem>

    <TagsInputInput class="ui-tags-input__input" :placeholder="placeholder" :aria-label="label" />
  </TagsInputRoot>
</template>

<style>
.ui-tags-input {
  --field-pad-x: var(--space-3);
  --field-pad-start: var(--field-pad-x);
  --field-icon-inset: var(--space-1-5);

  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-1-5);
  align-items: center;

  inline-size: 100%;
  min-block-size: var(--control-md);
  padding-block: 0;
  padding-inline: var(--field-pad-start) var(--field-pad-x);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);

  font-size: var(--text-md);
  color: var(--color-text);

  background: var(--color-surface);
}

.ui-tags-input:has(> .ui-tags-input__item:first-child) {
  --field-pad-start: var(--field-icon-inset);
}

.ui-tags-input:focus-within {
  border-color: var(--color-accent);
  box-shadow: 0 0 0 2px var(--color-focus-ring);
}

.ui-tags-input[data-disabled] {
  opacity: 0.55;
}

.ui-tags-input__item {
  display: inline flex;
  gap: var(--space-0-5);
  align-items: center;

  max-inline-size: 100%;
  padding-block: var(--space-0-5);
  padding-inline: var(--space-2) var(--space-0-5);
  border-radius: 999px;

  font-size: var(--text-sm);
  color: var(--color-text);

  background: var(--color-accent-soft);
}

.ui-tags-input__item[data-state="active"] {
  outline: 2px solid var(--color-accent);
  outline-offset: 1px;
}

.ui-tags-input__text {
  overflow: hidden;
  min-inline-size: 0;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ui-tags-input__delete {
  cursor: pointer;

  display: inline grid;
  flex: none;
  place-content: center;

  inline-size: 1.25rem;
  block-size: 1.25rem;
  padding: 0;
  border: 0;
  border-radius: 50%;

  color: var(--color-text-secondary);

  background: transparent;
}

.ui-tags-input__delete:hover,
.ui-tags-input__delete:focus-visible {
  color: var(--color-text);
  background: color-mix(in srgb, var(--color-text) 10%, transparent);
  outline: none;
}

.ui-tags-input__input {
  flex: 1;

  min-inline-size: 6rem;
  padding-block: var(--space-0-5);
  padding-inline: 0;
  border: 0;

  font: inherit;
  color: inherit;

  background: transparent;
  outline: none;
}

.ui-tags-input__input::placeholder {
  color: var(--color-text-secondary);
}
</style>
