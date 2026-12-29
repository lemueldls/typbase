<script setup lang="ts">
import type { EditorView } from "@codemirror/view";
import type { MaterialSymbol } from "material-symbols";

import {
  cycleHeading,
  toggleCode,
  toggleEmph,
  toggleEnum,
  toggleList,
  toggleMath,
  toggleStrong,
  toggleStrike,
  toggleUnderline,
} from "@typbase/codemirror";

const props = defineProps<{
  view?: EditorView | null;
  disabled?: boolean;
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: () => boolean;
  onRedo?: () => boolean;
}>();

interface ToolbarItem {
  id: string;
  run?: (view: EditorView) => void;
  icon: MaterialSymbol;
  label: string;
}

const groups: ToolbarItem[][] = [
  [
    { id: "undo", icon: "undo", label: "undo" },
    { id: "redo", icon: "redo", label: "redo" },
  ],
  [
    { id: "bold", run: toggleStrong, icon: "format_bold", label: "bold" },
    { id: "italic", run: toggleEmph, icon: "format_italic", label: "italic" },
    {
      id: "underline",
      run: toggleUnderline,
      icon: "format_underlined",
      label: "underline",
    },
    {
      id: "strike",
      run: toggleStrike,
      icon: "strikethrough_s",
      label: "strike",
    },
    { id: "code", run: toggleCode, icon: "code", label: "code" },
    { id: "math", run: toggleMath, icon: "functions", label: "math" },
    { id: "link", run: insertLink, icon: "link", label: "link" },
  ],
  [{ id: "heading", run: cycleHeading, icon: "format_h1", label: "heading" }],
  [
    {
      id: "bulletList",
      run: toggleList,
      icon: "format_list_bulleted",
      label: "bulletList",
    },
    {
      id: "orderedList",
      run: toggleEnum,
      icon: "format_list_numbered",
      label: "orderedList",
    },
  ],
];

/** Link insertion gets the URL placeholder selected for immediate typing. */
function insertLink(view: EditorView) {
  const { from, to } = view.state.selection.main;
  const text = view.state.sliceDoc(from, to);
  const url = "https://";
  const insert = `#link("${url}")[${text}]`;
  const urlFrom = from + '#link("'.length;

  view.dispatch({
    changes: { from, to, insert },
    selection: { anchor: urlFrom, head: urlFrom + url.length },
  });
}

const { workspace } = useWorkspace();
const { t } = useI18n();
const pickerOpen = ref(false);
const pickerQuery = ref("");

const pages = computed(() => {
  const store = workspace.value;
  if (!store) return [];

  const needle = pickerQuery.value.trim().toLowerCase();

  return store
    .listPages()
    .filter(
      (page) =>
        !needle ||
        page.title.toLowerCase().includes(needle) ||
        page.path.toLowerCase().includes(needle) ||
        (page.aliases ?? []).some((alias) => alias.toLowerCase().includes(needle)),
    )
    .slice(0, 50);
});

/** Options for the page-link autocomplete. UiCombobox takes them filtered. */
const pageOptions = computed(() =>
  pages.value.map((page) => ({
    value: page.id,
    label: page.title,
    description: page.aliases?.length ? `${page.path} · ${page.aliases.join(", ")}` : page.path,
  })),
);

// Every open starts from a full list, because reka's trigger toggles `open`.
watch(pickerOpen, (open) => {
  if (open) pickerQuery.value = "";
});

/** A picked page becomes `#typbase.page-link("<id>")`. A selection wraps. */
function insertPageLink(pageId: string): void {
  const view = props.view;
  if (!view) return;

  const { from, to } = view.state.selection.main;
  const text = view.state.sliceDoc(from, to);
  const insert = text
    ? `#typbase.page-link("${pageId}")[${text}]`
    : `#typbase.page-link("${pageId}")`;

  view.dispatch({
    changes: { from, to, insert },
    selection: { anchor: from + insert.length },
  });
  pickerOpen.value = false;
  view.focus();
}

function itemDisabled(item: ToolbarItem): boolean {
  if (props.disabled || !props.view) return true;
  if (item.id === "undo" && props.canUndo === false) return true;
  if (item.id === "redo" && props.canRedo === false) return true;

  return false;
}

function run(item: ToolbarItem) {
  const editor = props.view;
  if (!editor || props.disabled) return;

  if (item.id === "undo") props.onUndo?.();
  else if (item.id === "redo") props.onRedo?.();
  else item.run?.(editor);
  editor.focus();
}
</script>

<template>
  <ToolbarRoot
    class="edit-toolbar"
    :aria-label="$t('formatting.title')"
    :aria-disabled="disabled || undefined"
  >
    <template v-for="(group, index) in groups" :key="index">
      <ToolbarSeparator v-if="index > 0" class="edit-toolbar__separator" />
      <template v-for="item in group" :key="item.id">
        <UiTooltip :text="$t(`formatting.${item.label}`)">
          <ToolbarButton
            type="button"
            class="edit-toolbar__button"
            :aria-label="$t(`formatting.${item.label}`)"
            :disabled="itemDisabled(item)"
            @click="run(item)"
          >
            <MsIcon :name="item.icon" :size="18" />
          </ToolbarButton>
        </UiTooltip>

        <UiCombobox
          v-if="item.id === 'link'"
          v-model:open="pickerOpen"
          v-model="pickerQuery"
          :options="pageOptions"
          :label="$t('formatting.pageLink')"
          :placeholder="$t('links.searchPages')"
          :empty="$t('links.noPages')"
          :disabled="disabled || !view"
          class="edit-toolbar__picker"
          @select="insertPageLink"
        >
          <template #trigger>
            <ToolbarButton
              type="button"
              class="edit-toolbar__button"
              :aria-label="$t('formatting.pageLink')"
              :disabled="disabled || !view"
            >
              <MsIcon name="add_link" :size="18" />
            </ToolbarButton>
          </template>
        </UiCombobox>
      </template>
    </template>
  </ToolbarRoot>
</template>

<style>
.edit-toolbar {
  display: inline flex;
  gap: var(--space-0-5);
  align-items: center;
}

.edit-toolbar__button {
  cursor: pointer;

  display: inline flex;
  align-items: center;
  justify-content: center;

  inline-size: var(--control-sm);
  block-size: var(--control-sm);
  padding: 0;
  border: none;
  border-radius: var(--radius-sm);

  color: var(--color-text-secondary);

  background: transparent;
}

.edit-toolbar__button:hover:not(:disabled) {
  color: var(--color-text);
  background: var(--color-surface-3);
}

.edit-toolbar__button:disabled {
  cursor: default;
  opacity: 0.5;
}

.edit-toolbar__separator {
  inline-size: 1px;
  block-size: calc(1.2rem * var(--ui-size));
  margin-block: 0;
  margin-inline: var(--space-1);

  background: var(--color-border);
}

/* Page-link autocomplete: width only. UiCombobox provides the surface, input,
   list, and empty state, so only the picker's width differs from the base. */
.combobox.edit-toolbar__picker {
  inline-size: min(280px, calc(100vi - var(--space-8)));
}
</style>
