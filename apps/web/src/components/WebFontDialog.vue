<script setup lang="ts">
import type { WorkspaceStore } from "@typbase/storage";
import type { FontProperties } from "unifont";

import { pushToast } from "~/composables/toasts";
import {
  type FontFilter,
  installWebFontFamily,
  listWebFonts,
  resolveWebFont,
  webFontCategories,
  webFontProperties,
} from "~/lib/webFonts";

const props = withDefaults(
  defineProps<{
    store: WorkspaceStore;
    apiBase: string;
    initialFilter?: FontFilter;
  }>(),
  { initialFilter: "all" },
);

const open = defineModel<boolean>("open", { default: false });
const emit = defineEmits<{ (e: "installed", family: string): void }>();
const { t } = useI18n();

const families = ref<string[]>([]);
const loading = ref(false);
const loadError = ref("");
const query = ref("");
const selected = ref<string | null>(null);
const properties = ref<FontProperties & { provider?: string }>();
const previewReady = ref(false);
const previewError = ref("");
const adding = ref(false);
const addError = ref("");
let previewFace: FontFace | undefined;
let previewToken = 0;

const ROW_HEIGHT = 36;
const OVERSCAN = 8;
const MATH_FONT = /math(?:\b|$)|xits|asana|neo euler|stix.*math/i;
const CODE_FONT =
  /mono|code|courier|consol|menlo|iosevka|jetbrains|fira|hack|inconsolata|cascadia|typewriter|terminal|fixed|anonymous pro|coding/i;
const listElement = useTemplateRef<HTMLElement>("webFontList");
const scrollTop = ref(0);
const viewport = ref(560);
const filter = ref<FontFilter>(props.initialFilter);
const fontCategories = ref(new Map<string, string>());
const filterOptions = computed<Array<{ value: FontFilter; label: string }>>(() => [
  { value: "all", label: t("settings.webFontsFilterAll") },
  { value: "text", label: t("settings.webFontsFilterText") },
  { value: "code", label: t("settings.webFontsFilterCode") },
  { value: "math", label: t("settings.webFontsFilterMath") },
]);

function isCodeFont(family: string): boolean {
  if (/symbol|icon/i.test(family)) return false;

  return /monospace/i.test(fontCategories.value.get(family) ?? "") || CODE_FONT.test(family);
}

function isMathFont(family: string): boolean {
  return MATH_FONT.test(family);
}

const matches = computed(() => {
  const needle = query.value.trim().toLocaleLowerCase();

  return families.value.filter((family) => {
    if (needle && !family.toLocaleLowerCase().includes(needle)) return false;
    if (filter.value === "math") return isMathFont(family);
    if (filter.value === "code") return isCodeFont(family);
    if (filter.value === "text") return !isMathFont(family) && !isCodeFont(family);

    return true;
  });
});
const rendered = computed(() => {
  const start = Math.max(0, Math.floor(scrollTop.value / ROW_HEIGHT) - OVERSCAN);
  const end = Math.min(
    matches.value.length,
    Math.ceil((scrollTop.value + viewport.value) / ROW_HEIGHT) + OVERSCAN,
  );

  return matches.value
    .slice(start, end)
    .map((family, offset) => ({ family, index: start + offset }));
});
const previewStyle = computed(() =>
  selected.value
    ? { fontFamily: `"${selected.value.replaceAll('"', '\\"')}", var(--font-sans)` }
    : {},
);

function onListScroll(event: Event): void {
  scrollTop.value = (event.target as HTMLElement).scrollTop;
}

function resetList(): void {
  const element = listElement.value;
  if (element) {
    viewport.value = element.clientHeight || viewport.value;
    element.scrollTop = 0;
  }
  scrollTop.value = 0;
}

watch([open, loading, families, query, filter, fontCategories], () => void nextTick(resetList));

function compactList(values: string[] | undefined, limit = 4): string {
  const entries = values ?? [];
  if (!entries.length) return "";
  const shown = entries.slice(0, limit).join(", ");

  return entries.length > limit ? `${shown} +${entries.length - limit}` : shown;
}

function clearPreview(): void {
  if (previewFace) document.fonts.delete(previewFace);
  previewFace = undefined;
  previewReady.value = false;
}

watch(open, (value) => {
  if (!value) {
    previewToken += 1;
    clearPreview();
    return;
  }

  query.value = "";
  filter.value = props.initialFilter;
  selected.value = null;
  properties.value = undefined;
  loadError.value = "";
  addError.value = "";
  clearPreview();
  if (!fontCategories.value.size) {
    void webFontCategories(props.apiBase)
      .then((map) => {
        fontCategories.value = map;
      })
      .catch(() => undefined);
  }
  if (families.value.length || loading.value) return;

  loading.value = true;
  void listWebFonts(props.apiBase)
    .then((names) => {
      families.value = names;
    })
    .catch((cause) => {
      loadError.value = cause instanceof Error ? cause.message : String(cause);
    })
    .finally(() => {
      loading.value = false;
    });
});

onBeforeUnmount(() => {
  previewToken += 1;
  clearPreview();
});

async function selectFamily(family: string): Promise<void> {
  const token = ++previewToken;
  selected.value = family;
  properties.value = undefined;
  addError.value = "";
  previewError.value = "";
  clearPreview();

  try {
    const info = await webFontProperties(props.apiBase, family);
    if (token !== previewToken) return;
    properties.value = info;

    const weights = (info?.weights ?? []).filter((weight) => !weight.includes(" "));
    const weight = weights.includes("400") ? "400" : (weights[0] ?? "400");
    const subset = info?.subsets?.includes("latin") ? "latin" : (info?.subsets?.[0] ?? "latin");
    const resolved = await resolveWebFont(props.apiBase, family, {
      weights: [weight],
      styles: ["normal"],
      subsets: [subset],
      formats: ["woff2", "ttf"],
    });
    if (token !== previewToken) return;

    const source = resolved?.fonts[0]?.src.find((entry) => "url" in entry);
    if (!source || !("url" in source)) {
      previewError.value = t("settings.webFontsPreviewUnavailable");
      return;
    }

    const face = new FontFace(family, `url("${source.url}")`);
    await face.load();
    if (token !== previewToken) return;
    document.fonts.add(face);
    previewFace = face;
    previewReady.value = true;
  } catch {
    if (token === previewToken) previewError.value = t("settings.webFontsPreviewUnavailable");
  }
}

async function addSelected(): Promise<void> {
  const family = selected.value;
  if (!family || adding.value) return;

  adding.value = true;
  addError.value = "";
  try {
    const result = await installWebFontFamily(props.store, props.apiBase, family);
    if (!result.added) {
      addError.value = result.unavailable
        ? t("settings.webFontsUnavailable")
        : t("settings.webFontsAddFailed");
      return;
    }

    pushToast({ titleKey: "settings.webFontsAdded", variant: "ok", duration: 3500 });
    emit("installed", family);
    open.value = false;
  } catch (cause) {
    addError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    adding.value = false;
  }
}
</script>

<template>
  <UiDialog
    v-model:open="open"
    class="web-fonts-dialog"
    layer="top"
    :title="$t('settings.webFonts')"
    mobile-fullscreen
  >
    <p class="web-fonts__hint">{{ $t("settings.webFontsDialogHint") }}</p>

    <UiTextField
      v-model="query"
      :label="$t('settings.webFontsSearch')"
      :placeholder="$t('settings.webFontsSearch')"
    >
      <template #leading><MsIcon name="search" :size="20" /></template>
    </UiTextField>

    <div class="web-fonts__filters" role="group" :aria-label="$t('settings.webFontsFilter')">
      <button
        v-for="option in filterOptions"
        :key="option.value"
        type="button"
        class="web-fonts__filter"
        :class="{ 'web-fonts__filter--active': filter === option.value }"
        :aria-pressed="filter === option.value"
        @click="filter = option.value"
      >
        {{ option.label }}
      </button>
    </div>

    <div v-if="loading" class="web-fonts__placeholder">
      <p class="web-fonts__state">{{ $t("settings.webFontsLoading") }}</p>
    </div>
    <div v-else-if="loadError" class="web-fonts__placeholder">
      <p class="web-fonts__error" role="alert">{{ loadError }}</p>
    </div>

    <div v-else class="web-fonts__layout">
      <div ref="webFontList" class="web-fonts__list" @scroll="onListScroll">
        <div
          v-if="matches.length"
          class="web-fonts__list-inner"
          :style="{ height: `${matches.length * ROW_HEIGHT}px` }"
        >
          <button
            v-for="row in rendered"
            :key="row.family"
            type="button"
            class="web-fonts__family"
            :class="{ 'web-fonts__family--active': selected === row.family }"
            :style="{ transform: `translateY(${row.index * ROW_HEIGHT}px)` }"
            @click="selectFamily(row.family)"
          >
            <UiTruncatedText :text="row.family" />
          </button>
        </div>
        <p v-else class="web-fonts__state">
          {{ $t("settings.webFontsEmpty") }}
        </p>
      </div>

      <div class="web-fonts__detail">
        <template v-if="selected">
          <p
            class="web-fonts__sample"
            :class="{ 'web-fonts__sample--ready': previewReady }"
            :style="previewStyle"
          >
            Aa Bb Cc 0123
          </p>
          <p v-if="previewError" class="web-fonts__muted">{{ previewError }}</p>

          <dl class="web-fonts__properties">
            <div>
              <dt>{{ $t("settings.webFontsWeights") }}</dt>
              <dd>{{ compactList(properties?.weights) || "400" }}</dd>
            </div>
            <div>
              <dt>{{ $t("settings.webFontsStyles") }}</dt>
              <dd>{{ compactList(properties?.styles, 2) || "normal" }}</dd>
            </div>
            <div v-if="properties?.subsets?.length">
              <dt>{{ $t("settings.webFontsSubsets") }}</dt>
              <dd>{{ compactList(properties.subsets.filter((subset) => subset !== "menu")) }}</dd>
            </div>
            <div v-if="properties?.provider">
              <dt>{{ $t("settings.webFontsProvider") }}</dt>
              <dd>{{ properties.provider }}</dd>
            </div>
          </dl>

          <p v-if="addError" class="web-fonts__error" role="alert">{{ addError }}</p>
          <div class="web-fonts__detail-footer">
            <p class="web-fonts__muted">{{ $t("settings.webFontsInstallHint") }}</p>
            <UiButton variant="primary" :disabled="adding" @click="addSelected">
              {{ adding ? $t("settings.webFontsAdding") : $t("settings.webFontsAdd") }}
            </UiButton>
          </div>
        </template>
        <p v-else class="web-fonts__state">{{ $t("settings.webFontsChoose") }}</p>
      </div>
    </div>
  </UiDialog>
</template>

<style>
.dialog.web-fonts-dialog {
  inline-size: min(56rem, calc(100vi - var(--space-8)));
}

.web-fonts__hint {
  margin-block: 0 var(--space-3);
  margin-inline: 0;
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}

.web-fonts__filters {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-0-5);
  margin-block-start: var(--space-2);
}

.web-fonts__filter {
  cursor: pointer;

  padding-block: var(--space-1);
  padding-inline: var(--space-2);
  border: 1px solid transparent;
  border-radius: var(--radius-full);

  font: inherit;
  font-size: var(--text-sm);
  color: var(--color-text-secondary);

  background: transparent;
}

.web-fonts__filter:hover {
  background: var(--color-surface-2);
}

.web-fonts__filter--active {
  border-color: var(--color-border);
  color: var(--color-text);
  background: var(--color-surface);
}

.web-fonts__layout {
  display: block grid;
  grid-template-columns: minmax(0, 0.9fr) minmax(0, 1.1fr);
  gap: var(--space-3);

  block-size: min(52vb, 28rem);
  min-block-size: 16rem;
  margin-block-start: var(--space-3);
}

.web-fonts__placeholder {
  overflow: auto;
  display: block grid;
  place-items: center;

  block-size: min(52vb, 28rem);
  min-block-size: 16rem;
  margin-block-start: var(--space-3);
  padding: var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
}

.web-fonts__list {
  position: relative;

  overflow-block: auto;

  block-size: 100%;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
}

.web-fonts__list-inner {
  position: relative;
}

.web-fonts__family {
  cursor: pointer;

  position: absolute;
  inset-block-start: 0;
  inset-inline: 0;

  display: block flex;
  align-items: center;

  inline-size: 100%;
  block-size: 36px;
  padding-block: 0;
  padding-inline: var(--space-2);
  border: 0;
  border-radius: var(--radius-sm);

  font: inherit;
  font-size: var(--text-sm);
  color: var(--color-text);
  text-align: start;

  background: transparent;
}

.web-fonts__family:hover {
  background: var(--color-surface-2);
}

.web-fonts__family--active {
  color: var(--color-accent);
  background: var(--color-accent-soft);
}

.web-fonts__detail {
  overflow: hidden;
  display: block flex;
  flex-direction: column;
  gap: var(--space-3);

  min-inline-size: 0;
  min-block-size: 0;
  padding: var(--space-3);
  border-radius: var(--radius-md);

  background: var(--color-surface-2);
}

.web-fonts__detail > .web-fonts__state {
  margin: auto;
}

.web-fonts__sample {
  margin: 0;

  font-size: var(--text-3xl);
  line-height: var(--leading-tight);

  opacity: 0.35;

  transition: opacity var(--motion-fast);
}

.web-fonts__sample--ready {
  opacity: 1;
}

.web-fonts__properties {
  overflow-block: auto;
  display: block grid;
  flex: 1;
  gap: var(--space-1);
  align-content: start;

  min-block-size: 0;
  margin: 0;

  font-size: var(--text-xs);
}

.web-fonts__properties div {
  display: block grid;
  grid-template-columns: 6rem minmax(0, 1fr);
  gap: var(--space-2);
}

.web-fonts__properties dt {
  color: var(--color-text-secondary);
}

.web-fonts__properties dd {
  margin: 0;
  overflow-wrap: anywhere;
}

.web-fonts__state,
.web-fonts__muted {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}

.web-fonts__state {
  padding-block: var(--space-4);
  padding-inline: var(--space-2);
  text-align: center;
}

.web-fonts__error {
  margin: 0;
  padding: var(--space-2);
  border-radius: var(--radius-sm);

  font-size: var(--text-sm);
  color: var(--color-danger);

  background: var(--color-danger-soft);
}

.web-fonts__detail-footer {
  display: block flex;
  flex-direction: column;
  gap: var(--space-2);
  align-items: flex-end;

  margin-block-start: auto;
  padding-block-start: var(--space-3);
  border-block-start: 1px solid var(--color-border);
}

.web-fonts__detail-footer .button {
  flex: none;
}

@media (width <= 48rem) {
  .web-fonts__layout {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(0, 0.42fr) minmax(0, 0.58fr);
    block-size: min(68vb, 36rem);
    min-block-size: 0;
  }

  .web-fonts__placeholder {
    block-size: min(68vb, 36rem);
    min-block-size: 0;
  }

  .web-fonts__detail-footer .button {
    justify-content: center;
    inline-size: 100%;
  }
}
</style>
