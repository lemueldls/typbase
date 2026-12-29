<script setup lang="ts">
import type { WorkspaceStore } from "@typbase/storage";
import type { Category, CategoryHue } from "@typbase/typing";

import { CATEGORY_HUES } from "@typbase/typing";

import { categoryHue, hueColorVar } from "~/lib/categoryAccent";

const props = defineProps<{
  store: WorkspaceStore;
}>();

const open = defineModel<boolean>("open", { default: false });

const newName = ref("");
const error = ref<string>();

const categories = useWorkspaceValue(
  () => props.store,
  ["categories"],
  (store) => store.listCategories(),
);
const categoryCounts = useWorkspaceValue(
  () => props.store,
  ["pages"],
  (store) => {
    const counts = new Map<string, number>();
    for (const page of store.listPages()) {
      if (page.categoryId) {
        counts.set(page.categoryId, (counts.get(page.categoryId) ?? 0) + 1);
      }
    }

    return counts;
  },
);

async function add() {
  if (!newName.value.trim()) return;

  error.value = undefined;
  try {
    await props.store.addCategory(newName.value);
    newName.value = "";
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason);
  }
}

async function remove(id: string) {
  await props.store.removeCategory(id);
}

function swatchColor(category: Category): string {
  return hueColorVar(categoryHue(category.id, category.color));
}

function autoSwatchColor(category: Category): string {
  return hueColorVar(categoryHue(category.id));
}

function hueLabel(hue: CategoryHue): string {
  return hue.charAt(0).toUpperCase() + hue.slice(1);
}

async function setColor(category: Category, color: CategoryHue | null) {
  error.value = undefined;
  try {
    await props.store.setCategoryColor(category.id, color);
  } catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason);
  }
}

/** Moves one category a slot, which rewrites the group order in the sidebar. */
function move(index: number, delta: -1 | 1): void {
  const ids = categories.value.map((category) => category.id);
  const to = index + delta;
  if (to < 0 || to >= ids.length) return;

  const [id] = ids.splice(index, 1);
  ids.splice(to, 0, id!);
  void props.store.reorderCategories(ids);
}
</script>

<template>
  <UiDialog
    v-model:open="open"
    :title="$t('categories.title')"
    :description="$t('categories.description')"
    :closable="false"
  >
    <template #trigger>
      <slot />
    </template>

    <ul class="category-list">
      <li v-for="(category, index) in categories" :key="category.id" class="category-list__row">
        <UiMenu>
          <template #trigger>
            <button
              type="button"
              class="category-list__swatch"
              :style="{ background: swatchColor(category) }"
              :aria-label="$t('categories.colorAria', { name: category.name })"
              :title="$t('categories.colorAria', { name: category.name })"
            />
          </template>
          <UiMenuItem :checked="!category.color" @select="setColor(category, null)">
            <span
              class="category-list__swatch-dot"
              :style="{ background: autoSwatchColor(category) }"
              aria-hidden="true"
            />
            {{ $t("categories.autoColor") }}
          </UiMenuItem>
          <UiMenuItem
            v-for="hue in CATEGORY_HUES"
            :key="hue"
            :checked="category.color === hue"
            @select="setColor(category, hue)"
          >
            <span
              class="category-list__swatch-dot"
              :style="{ background: hueColorVar(hue) }"
              aria-hidden="true"
            />
            {{ hueLabel(hue) }}
          </UiMenuItem>
        </UiMenu>
        <span class="category-list__name">{{ category.name }}</span>
        <span class="category-list__count">{{ categoryCounts.get(category.id) ?? 0 }}</span>
        <UiIconButton
          icon="keyboard_double_arrow_up"
          :size="20"
          :disabled="index === 0"
          :label="$t('common.moveUp')"
          @click="move(index, -1)"
        />
        <UiIconButton
          icon="keyboard_double_arrow_down"
          :size="20"
          :disabled="index === categories.length - 1"
          :label="$t('common.moveDown')"
          @click="move(index, 1)"
        />
        <UiIconButton
          icon="delete"
          :size="20"
          :label="$t('categories.removeAria', { name: category.name })"
          @click="remove(category.id)"
        />
      </li>
      <li v-if="categories.length === 0" class="category-list__empty">
        {{ $t("categories.none") }}
      </li>
    </ul>

    <form class="dialog__form" @submit.prevent="add">
      <div class="dialog__field">
        <UiTextField v-model="newName" :placeholder="$t('categories.label')" />
      </div>
      <UiButton variant="primary" type="submit">{{ $t("categories.add") }}</UiButton>
    </form>
    <p v-if="error" class="dialog__error">{{ error }}</p>

    <div class="dialog__actions">
      <DialogClose as-child>
        <UiButton variant="ghost">{{ $t("common.close") }}</UiButton>
      </DialogClose>
    </div>
  </UiDialog>
</template>

<style>
.category-list {
  overflow-block: auto;
  display: block flex;
  flex-direction: column;
  gap: var(--space-1);

  max-block-size: 16rem;
  margin: 0;
  margin-block-end: var(--space-2);
  padding: 0;

  list-style: none;
}

.category-list__row {
  display: block flex;
  gap: var(--space-2);
  align-items: center;

  padding-block: var(--space-1);
  padding-inline: var(--space-1-5);
  border-radius: var(--radius-xs);
}

.category-list__row:hover {
  background: var(--color-surface-2);
}

.category-list__swatch {
  cursor: pointer;

  flex: none;

  inline-size: 1.1rem;
  block-size: 1.1rem;
  padding: 0;
  border: 1px solid color-mix(in srgb, var(--color-text) 26%, transparent);
  border-radius: var(--radius-full);
}

.category-list__swatch:hover {
  filter: brightness(1.08);
}

.category-list__swatch:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 2px;
}

.category-list__swatch-dot {
  flex: none;

  inline-size: 0.75rem;
  block-size: 0.75rem;
  border: 1px solid color-mix(in srgb, var(--color-text) 26%, transparent);
  border-radius: var(--radius-full);
}

.category-list__name {
  overflow: hidden;
  min-inline-size: 0;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.category-list__count {
  margin-inline-start: auto;
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}

.category-list__empty {
  padding-block: var(--space-2);
  padding-inline: var(--space-1);
  color: var(--color-text-secondary);
}
</style>
