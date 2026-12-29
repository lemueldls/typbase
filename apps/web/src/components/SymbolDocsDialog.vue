<script setup lang="ts">
import type { TypstDocs } from "@typbase/engine";

import { sanitizeTypstHtml } from "@typbase/codemirror";

import type { DocsOutlineNode } from "~/lib/docsOutline";
import type { DocsHeading } from "~/lib/docsOutline";

import { buildDocsOutline } from "~/lib/docsOutline";

interface PreparedBody {
  html: string;
  headings: DocsHeading[];
}

interface ExampleJob {
  code: string;
  preview: HTMLElement;
  content: HTMLElement;
}

const props = defineProps<{
  docs: TypstDocs | null;
  renderExample?: (code: string) => string | null;
}>();
const open = defineModel<boolean>("open", { default: false });

const { t } = useI18n();
const openExternal = useExternalLink();
const bodyRef = useTemplateRef<HTMLElement>("docsBody");
const layoutRef = useTemplateRef<HTMLElement>("docsLayout");
const exampleCache = new Map<string, string | null>();
let examplesObserver: IntersectionObserver | null = null;

const searchInput = useTemplateRef<HTMLInputElement>("searchInput");
const searchQuery = ref("");
const outlineOpen = ref(true);
const searchCount = ref(0);
const searchIndex = ref(-1);
let searchMarks: HTMLElement[] = [];
let searchTimer: number | undefined;

const searchStatus = computed(() => {
  if (!searchQuery.value.trim()) return "";
  if (searchCount.value === 0) return t("symbolDocs.searchNoMatches");

  return t("symbolDocs.searchCount", {
    current: searchIndex.value + 1,
    total: searchCount.value,
  });
});

function clearMarks(): void {
  const parents = new Set<Node>();
  for (const mark of searchMarks) {
    const parent = mark.parentNode;
    if (!parent) continue;
    parent.replaceChild(document.createTextNode(mark.textContent ?? ""), mark);
    parents.add(parent);
  }
  for (const parent of parents) parent.normalize();
  searchMarks = [];
  searchCount.value = 0;
  searchIndex.value = -1;
}

function setActiveMatch(index: number): void {
  if (searchMarks.length === 0) {
    searchIndex.value = -1;

    return;
  }

  const next = ((index % searchMarks.length) + searchMarks.length) % searchMarks.length;
  searchMarks[searchIndex.value]?.classList.remove("symbol-docs-match--active");
  searchIndex.value = next;
  const mark = searchMarks[next]!;
  mark.classList.add("symbol-docs-match--active");
  mark.scrollIntoView({ block: "center" });
}

function applySearch(): void {
  clearMarks();

  const query = searchQuery.value.trim().toLocaleLowerCase();
  const root = bodyRef.value;
  if (!query || !root) return;

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;
      if (parent.closest(".docs-example-preview")) return NodeFilter.FILTER_REJECT;
      if (!node.textContent?.trim()) return NodeFilter.FILTER_REJECT;

      return NodeFilter.FILTER_ACCEPT;
    },
  });
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);

  const marks: HTMLElement[] = [];
  for (const node of nodes) {
    const text = node.textContent ?? "";
    const lower = text.toLocaleLowerCase();
    let selectionStart = 0;
    let index = lower.indexOf(query);
    if (index < 0) continue;

    const fragment = document.createDocumentFragment();
    while (index >= 0) {
      if (index > selectionStart) fragment.append(text.slice(selectionStart, index));
      const mark = document.createElement("mark");
      mark.className = "symbol-docs-match";
      mark.textContent = text.slice(index, index + query.length);
      fragment.append(mark);
      marks.push(mark);
      selectionStart = index + query.length;
      index = lower.indexOf(query, selectionStart);
    }
    if (selectionStart < text.length) fragment.append(text.slice(selectionStart));
    node.replaceWith(fragment);
  }

  searchMarks = marks;
  searchCount.value = marks.length;
  if (marks.length > 0) setActiveMatch(0);
}

function stepMatch(direction: number): void {
  if (searchMarks.length === 0) {
    applySearch();

    return;
  }
  setActiveMatch(searchIndex.value + direction);
}

function clearSearch(): void {
  if (searchTimer !== undefined) {
    clearTimeout(searchTimer);
    searchTimer = undefined;
  }
  searchQuery.value = "";
  clearMarks();
}

function onSearchEscape(event: KeyboardEvent): void {
  if (!searchQuery.value) return;
  event.preventDefault();
  event.stopPropagation();
  clearSearch();
}

function onWindowKeydown(event: KeyboardEvent): void {
  if (!open.value || event.defaultPrevented) return;
  if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "f") return;

  event.preventDefault();
  searchInput.value?.focus();
  searchInput.value?.select();
}

watch(searchQuery, (value) => {
  if (searchTimer !== undefined) clearTimeout(searchTimer);
  if (!value.trim()) {
    clearMarks();

    return;
  }
  searchTimer = window.setTimeout(() => {
    searchTimer = undefined;
    applySearch();
  }, 80);
});

function prepareBody(raw: string): PreparedBody {
  const clean = sanitizeTypstHtml(raw);
  if (!clean || typeof DOMParser === "undefined") return { html: clean, headings: [] };

  const doc = new DOMParser().parseFromString(clean, "text/html");
  const headings: DocsHeading[] = [];
  const used = new Set<string>();

  for (const element of doc.body.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6")) {
    const text = (element.textContent ?? "").replace(/\s+/g, " ").trim();
    if (!text) continue;

    let id = element.id;
    if (!id || used.has(id)) {
      let index = headings.length;
      do {
        id = `symbol-docs-heading-${index++}`;
      } while (used.has(id) || doc.getElementById(id));
    }
    element.id = id;
    used.add(id);
    headings.push({ id, text, level: Math.min(Number(element.tagName.slice(1)), 4) });
  }

  return { html: doc.body.innerHTML, headings };
}

const body = computed(() => prepareBody(props.docs?.html ?? ""));
const params = computed(() =>
  (props.docs?.params ?? []).map((param) => ({
    ...param,
    html: sanitizeTypstHtml(param.html ?? ""),
  })),
);
const definitions = computed(() =>
  (props.docs?.definitions ?? []).map((definition) => ({
    ...definition,
    html: sanitizeTypstHtml(definition.html ?? ""),
    params: definition.params.map((param) => ({
      ...param,
      html: sanitizeTypstHtml(param.html ?? ""),
    })),
  })),
);
const outline = computed<DocsOutlineNode[]>(() => {
  const nodes: DocsOutlineNode[] = [
    {
      id: "symbol-docs-summary",
      text: t("symbolDocs.summary"),
      level: 1,
      children: [],
    },
    ...buildDocsOutline(body.value.headings),
  ];

  if (params.value.length > 0) {
    nodes.push({
      id: "symbol-docs-parameters",
      text: t("symbolDocs.parameters"),
      level: 1,
      children: params.value.map((param) => ({
        id: `symbol-docs-param-${param.name}`,
        text: param.name,
        level: 2,
        children: [],
      })),
    });
  }

  if (definitions.value.length > 0) {
    nodes.push({
      id: "symbol-docs-definitions",
      text: t("symbolDocs.definitions"),
      level: 1,
      children: definitions.value.map((definition) => ({
        id: `symbol-docs-def-${definition.name}`,
        text: definition.title || definition.name,
        level: 2,
        children: definition.params.map((param) => ({
          id: `symbol-docs-def-${definition.name}-${param.name}`,
          text: param.name,
          level: 3,
          children: [],
        })),
      })),
    });
  }

  return nodes;
});

function openTypstDocs(): void {
  const url = props.docs?.url;
  if (url) void openExternal(url);
}

function scrollToHeading(id: string): void {
  const root = bodyRef.value;
  if (!root) return;

  if (id === "symbol-docs-summary") {
    (layoutRef.value ?? root).scrollTo({ top: 0 });

    return;
  }

  const target = [...root.querySelectorAll<HTMLElement>("[id]")].find(
    (element) => element.id === id,
  );
  target?.scrollIntoView({ block: "start" });
}

function onDocsClick(event: MouseEvent, root: HTMLElement): void {
  const anchor = (event.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
  if (!anchor) return;

  event.preventDefault();
  const href = anchor.getAttribute("href") ?? "";
  if (/^(https?:|mailto:|tel:)/i.test(href)) {
    void openExternal(href);

    return;
  }
  if (href.startsWith("#")) {
    const id = decodeURIComponent(href.slice(1));
    const target = [...root.querySelectorAll<HTMLElement>("[id]")].find(
      (element) => element.id === id,
    );
    target?.scrollIntoView({ block: "start" });
  }
}

function showExample(job: ExampleJob): void {
  let html = exampleCache.get(job.code);
  if (html === undefined) {
    let rendered: string | null = null;
    try {
      rendered = props.renderExample?.(job.code) ?? null;
    } catch (error) {
      console.error("[typst] example render panicked:", error);
    }
    html = rendered;
    exampleCache.set(job.code, html);
  }

  if (!html) {
    job.preview.remove();

    return;
  }

  job.content.innerHTML = sanitizeTypstHtml(html);
  job.preview.hidden = false;
}

function setupExamples(): void {
  examplesObserver?.disconnect();
  examplesObserver = null;

  const root = bodyRef.value;
  if (!root) return;

  const scrollRoot = layoutRef.value ?? root;
  const jobs = new Map<Element, ExampleJob>();

  for (const example of root.querySelectorAll<HTMLElement>("[data-docs-example]")) {
    if (example.querySelector(".docs-example-preview:not([hidden])")) continue;

    const code = example.getAttribute("data-docs-code") ?? "";
    if (!code.trim() || !props.renderExample) continue;

    example.querySelector(".docs-example-preview")?.remove();

    const preview = document.createElement("div");
    preview.className = "docs-example-preview";
    preview.hidden = true;

    const label = document.createElement("div");
    label.className = "docs-example-preview__label";
    label.textContent = t("symbolDocs.preview");

    const content = document.createElement("div");
    content.className = "typst-docs-html typst-docs-html--example";

    preview.append(label, content);
    example.append(preview);

    if (exampleCache.has(code)) {
      const cached = exampleCache.get(code);
      if (cached) {
        content.innerHTML = sanitizeTypstHtml(cached);
        preview.hidden = false;
      } else {
        preview.remove();
      }
      continue;
    }

    const job = { code, preview, content };
    if (typeof IntersectionObserver === "undefined") {
      showExample(job);
      continue;
    }
    jobs.set(example, job);
  }

  if (jobs.size === 0) return;

  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;

        const job = jobs.get(entry.target);
        if (!job) continue;

        jobs.delete(entry.target);
        observer.unobserve(entry.target);
        showExample(job);
      }
      if (jobs.size === 0) observer.disconnect();
    },
    { root: scrollRoot, rootMargin: "160px 0px" },
  );
  examplesObserver = observer;
  for (const example of jobs.keys()) observer.observe(example);
}

watch(
  () => props.docs,
  async () => {
    clearSearch();
    await nextTick();
    layoutRef.value?.scrollTo({ top: 0 });
    setupExamples();
  },
  { flush: "post" },
);

watch(open, (isOpen) => {
  if (!isOpen) {
    examplesObserver?.disconnect();
    examplesObserver = null;
    clearSearch();

    return;
  }
  void nextTick(() => setupExamples());
});

onMounted(() => {
  window.addEventListener("keydown", onWindowKeydown);
});

onBeforeUnmount(() => {
  window.removeEventListener("keydown", onWindowKeydown);
  if (searchTimer !== undefined) clearTimeout(searchTimer);
  examplesObserver?.disconnect();
});
</script>

<template>
  <UiDialog v-model:open="open" class="symbol-docs-dialog" :title="docs?.title || docs?.name || ''">
    <div v-if="docs" class="symbol-docs">
      <div ref="docsLayout" class="symbol-docs__layout">
        <aside class="symbol-docs__sidebar">
          <!-- <code class="symbol-docs__name">{{ docs.name }}</code> -->
          <div class="symbol-docs__search">
            <MsIcon name="search" :size="16" aria-hidden="true" />
            <input
              ref="searchInput"
              v-model="searchQuery"
              class="symbol-docs__search-input"
              type="search"
              autocomplete="off"
              :placeholder="t('symbolDocs.searchPlaceholder')"
              :aria-label="t('symbolDocs.searchPlaceholder')"
              @keydown.enter.prevent="stepMatch($event.shiftKey ? -1 : 1)"
              @keydown.esc="onSearchEscape"
            />
            <template v-if="searchCount > 0">
              <button
                type="button"
                class="symbol-docs__search-nav"
                :aria-label="t('symbolDocs.searchPrevious')"
                :title="t('symbolDocs.searchPrevious')"
                @click="stepMatch(-1)"
              >
                <MsIcon name="keyboard_arrow_up" :size="16" />
              </button>
              <button
                type="button"
                class="symbol-docs__search-nav"
                :aria-label="t('symbolDocs.searchNext')"
                :title="t('symbolDocs.searchNext')"
                @click="stepMatch(1)"
              >
                <MsIcon name="keyboard_arrow_down" :size="16" />
              </button>
            </template>
          </div>
          <div
            v-if="searchQuery.trim()"
            class="symbol-docs__search-status"
            role="status"
            aria-live="polite"
          >
            {{ searchStatus }}
          </div>

          <UiCollapsible
            v-if="outline.length > 1"
            v-model:open="outlineOpen"
            class="symbol-docs__outline-section"
          >
            <template #trigger>
              <span class="symbol-docs__outline-label">
                <MsIcon name="toc" :size="16" aria-hidden="true" />
                <span>{{ t("symbolDocs.outline") }}</span>
              </span>
            </template>
            <nav
              id="symbol-docs-outline"
              class="symbol-docs__outline"
              :aria-label="t('symbolDocs.outline')"
            >
              <SymbolDocsOutline :nodes="outline" @select="scrollToHeading" />
            </nav>
          </UiCollapsible>
        </aside>

        <div ref="docsBody" class="symbol-docs__body">
          <section v-if="body.html" class="symbol-docs__section">
            <div
              class="typst-docs-html"
              v-html="body.html"
              @click="onDocsClick($event, $event.currentTarget as HTMLElement)"
            />
          </section>

          <section
            v-if="params.length > 0"
            id="symbol-docs-parameters"
            class="symbol-docs__section"
          >
            <h3 class="symbol-docs__section-title">{{ t("symbolDocs.parameters") }}</h3>
            <dl class="symbol-docs__params">
              <div
                v-for="param in params"
                :id="`symbol-docs-param-${param.name}`"
                :key="param.name"
                class="symbol-docs__param"
              >
                <dt class="symbol-docs__param-name">
                  <code>{{ param.name }}</code>
                  <span v-if="param.required" class="symbol-docs__tag">
                    {{ t("symbolDocs.required") }}
                  </span>
                  <span v-if="param.default !== undefined" class="symbol-docs__default">
                    {{ t("symbolDocs.defaultValue", { value: param.default }) }}
                  </span>
                </dt>
                <dd v-if="param.html" class="symbol-docs__param-docs">
                  <div
                    class="typst-docs-html typst-docs-html--compact"
                    v-html="param.html"
                    @click="onDocsClick($event, $event.currentTarget as HTMLElement)"
                  />
                </dd>
              </div>
            </dl>
          </section>

          <section
            v-if="definitions.length > 0"
            id="symbol-docs-definitions"
            class="symbol-docs__section"
          >
            <h3 class="symbol-docs__section-title">{{ t("symbolDocs.definitions") }}</h3>
            <div class="symbol-docs__definitions">
              <div
                v-for="definition in definitions"
                :id="`symbol-docs-def-${definition.name}`"
                :key="definition.name"
                class="symbol-docs__definition"
              >
                <div class="symbol-docs__definition-head">
                  <code>{{ definition.name }}</code>
                  <span class="symbol-docs__definition-title">{{ definition.title }}</span>
                </div>
                <div
                  v-if="definition.html"
                  class="typst-docs-html typst-docs-html--compact"
                  v-html="definition.html"
                  @click="onDocsClick($event, $event.currentTarget as HTMLElement)"
                />
                <dl v-if="definition.params.length > 0" class="symbol-docs__params">
                  <div
                    v-for="param in definition.params"
                    :id="`symbol-docs-def-${definition.name}-${param.name}`"
                    :key="param.name"
                    class="symbol-docs__param"
                  >
                    <dt class="symbol-docs__param-name">
                      <code>{{ param.name }}</code>
                      <span v-if="param.required" class="symbol-docs__tag">
                        {{ t("symbolDocs.required") }}
                      </span>
                      <span v-if="param.default !== undefined" class="symbol-docs__default">
                        {{ t("symbolDocs.defaultValue", { value: param.default }) }}
                      </span>
                    </dt>
                    <dd v-if="param.html" class="symbol-docs__param-docs">
                      <div
                        class="typst-docs-html typst-docs-html--compact"
                        v-html="param.html"
                        @click="onDocsClick($event, $event.currentTarget as HTMLElement)"
                      />
                    </dd>
                  </div>
                </dl>
              </div>
            </div>
          </section>
        </div>
      </div>

      <div class="dialog__actions symbol-docs__actions">
        <UiButton v-if="docs.url" icon="open_in_new" variant="plain" @click="openTypstDocs">
          {{ t("symbolDocs.openExternal") }}
        </UiButton>
        <UiButton variant="ghost" @click="open = false">
          {{ t("common.close") }}
        </UiButton>
      </div>
    </div>
  </UiDialog>
</template>

<style>
.dialog.symbol-docs-dialog {
  overflow: hidden;
  display: block flex;
  flex-direction: column;
  inline-size: min(54rem, calc(100vi - var(--space-8)));
}

.dialog.symbol-docs-dialog .dialog__body {
  overflow: hidden;
  display: block flex;
  flex-direction: column;
}

.symbol-docs {
  display: block flex;
  flex: 1 1 auto;
  flex-direction: column;

  /* gap: var(--space-3); */
  min-block-size: 0;
}

.symbol-docs__layout {
  overflow-block: auto;
  overscroll-behavior: contain;
  display: block flex;
  flex: 1 1 auto;
  gap: var(--space-3);

  min-block-size: 0;
}

.symbol-docs__sidebar {
  position: sticky;
  inset-block-start: 0;

  display: block flex;
  flex: 0 0 14rem;
  flex-direction: column;
  gap: var(--space-2);
  align-self: flex-start;

  padding: var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);

  background: var(--color-surface-2);
}

.symbol-docs__search {
  display: block flex;
  flex: none;
  gap: var(--space-1);
  align-items: center;

  block-size: var(--control-md);
  min-block-size: var(--control-md);
  padding-block: 0;
  padding-inline: var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);

  color: var(--color-text-secondary);

  background: var(--color-surface);
}

.symbol-docs__search:focus-within {
  border-color: var(--color-accent);
  box-shadow: 0 0 0 2px var(--color-focus-ring);
}

.symbol-docs__search-input {
  flex: 1 1 auto;

  min-inline-size: 0;
  padding-block: var(--space-1);
  padding-inline: 0;
  border: 0;

  font: inherit;
  font-size: var(--text-md);
  color: var(--color-text);

  background: transparent;
  outline: none;
}

.symbol-docs__search-input::placeholder {
  color: var(--color-text-secondary);
}

.symbol-docs__search-status {
  margin-block-start: calc(var(--space-1) * -1);
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
}

.symbol-docs__search-nav {
  cursor: pointer;

  display: block grid;
  flex: none;
  place-items: center;

  inline-size: 1.5rem;
  block-size: 1.5rem;
  padding: 0;
  border: 0;
  border-radius: var(--radius-xs);

  color: var(--color-text-secondary);

  background: transparent;
}

.symbol-docs__search-nav:hover {
  color: var(--color-text);
  background: var(--color-surface-3);
}

.symbol-docs__outline-section {
  gap: var(--space-1);
}

.symbol-docs__outline-section .ui-collapsible__trigger {
  padding-block: 2px;
  padding-inline: 0;

  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--color-text-secondary);
}

.symbol-docs__outline-section .ui-collapsible__trigger:hover {
  color: var(--color-text);
}

.symbol-docs__outline-label {
  display: inline flex;
  gap: var(--space-1);
  align-items: center;
}

.symbol-docs__outline {
  display: block flex;
  flex-direction: column;
  padding-block-start: var(--space-1);
}

.symbol-docs__outline-list {
  display: block flex;
  flex-direction: column;
  gap: 1px;

  margin: 0;
  padding-block: 0;
  padding-inline: var(--space-2) 0;
  border-inline-start: 1px solid var(--color-border);

  list-style: none;
}

.symbol-docs__outline > .symbol-docs__outline-list {
  overflow-block: auto;
  max-block-size: min(40vb, 16rem);
  padding-inline-end: var(--space-1);
}

.symbol-docs__outline-node {
  min-inline-size: 0;
}

.symbol-docs__outline-node > .symbol-docs__outline-list {
  margin-block-start: 1px;
}

.symbol-docs__outline-item {
  cursor: pointer;

  display: block flow;

  inline-size: 100%;
  padding-block: 2px;
  padding-inline: var(--space-1);
  border: 0;
  border-radius: var(--radius-xs);

  font: inherit;
  font-size: var(--text-sm);
  line-height: 1.3;
  color: var(--color-text-secondary);
  text-align: start;

  background: transparent;
}

.symbol-docs__outline-item:hover {
  color: var(--color-text);
  background: var(--color-surface-3);
}

.symbol-docs__outline-item:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: 1px;
}

.symbol-docs__name {
  align-self: flex-start;

  padding-block: var(--space-1);
  padding-inline: var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);

  font-family: var(--font-mono);
  font-size: var(--text-md);
  color: var(--color-accent);

  background: var(--color-surface-2);
}

.symbol-docs__body {
  display: block flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: var(--space-4);

  min-inline-size: 0;
  padding-inline-end: var(--space-1);
}

.symbol-docs__body :where(.symbol-docs-match) {
  padding: 0;
  border-radius: 2px;
  color: inherit;
  background: color-mix(in srgb, var(--color-warning) 35%, transparent);
}

.symbol-docs__body :where(.symbol-docs-match--active) {
  color: var(--color-surface);
  background: var(--color-warning);
}

.symbol-docs__section {
  scroll-margin-block-start: var(--space-2);
  display: block flex;
  flex-direction: column;
  gap: var(--space-2);
}

.symbol-docs__section-title {
  margin: 0;

  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--color-text-secondary);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.symbol-docs__params {
  display: block flex;
  flex-direction: column;
  gap: var(--space-3);
  margin: 0;
}

.symbol-docs__param {
  scroll-margin-block-start: var(--space-2);

  display: block flex;
  flex-direction: column;
  gap: var(--space-1);

  padding-block-end: var(--space-3);
}

.symbol-docs__definitions {
  display: block flex;
  flex-direction: column;
  gap: var(--space-4);
}

.symbol-docs__definition {
  scroll-margin-block-start: var(--space-2);

  display: block flex;
  flex-direction: column;
  gap: var(--space-2);

  padding-block-start: var(--space-3);
  border-block-start: 1px solid var(--color-border);
}

.symbol-docs__definition:first-child {
  padding-block-start: 0;
  border-block-start: 0;
}

.symbol-docs__definition-head {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: baseline;
}

.symbol-docs__definition-head code {
  font-family: var(--font-mono);
  font-size: var(--text-sm);
  color: var(--color-accent);
}

.symbol-docs__definition-title {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--color-text);
}

.symbol-docs__param-name {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: baseline;
}

.symbol-docs__param-name > code {
  font-family: var(--font-mono);
  font-size: var(--text-sm);
  color: var(--color-text);
}

.symbol-docs__tag {
  padding-block: 0;
  padding-inline: var(--space-1);
  border-radius: var(--radius-xs);

  font-size: var(--text-xs);
  color: var(--color-warning);

  background: color-mix(in srgb, var(--color-warning) 12%, transparent);
}

.symbol-docs__default {
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
}

.symbol-docs__param-docs {
  margin: 0;
}

.symbol-docs__actions {
  flex: none;
  margin-block-start: 0;
  padding-block-start: var(--space-2-5);
  border-block-start: 1px solid var(--color-border);
}

.typst-docs-html {
  font-size: var(--text-md);
  line-height: var(--leading-normal);
  color: var(--color-text);
}

.typst-docs-html--compact {
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}

.typst-docs-html :where(p) {
  margin-block: 0 var(--space-3);
  margin-inline: 0;
}

.typst-docs-html :where(ul, ol) {
  display: block flex;
  flex-direction: column;
  gap: var(--space-1);

  margin-block: 0 var(--space-3);
  margin-inline: 0;
  padding-inline-start: 1.25rem;
}

.typst-docs-html :where(li) {
  margin: 0;
}

.typst-docs-html :where(h1, h2, h3, h4, h5, h6) {
  scroll-margin-block-start: var(--space-2);

  margin-block: var(--space-4) var(--space-2);
  margin-inline: 0;

  font-weight: 600;
  line-height: var(--leading-tight);
}

/* .typst-docs-html :where(h5, h6) {
  padding-left: var(--space-2);
  border-left: 3px solid var(--color-accent);
} */

.typst-docs-html :where(h1) {
  font-size: var(--text-3xl);
}

.typst-docs-html :where(h2) {
  font-size: var(--text-2xl);
}

.typst-docs-html :where(h3) {
  font-size: var(--text-xl);
}

.typst-docs-html :where(h4) {
  font-size: var(--text-lg);
}

.typst-docs-html :where(h5, h6) {
  font-size: var(--text-md);
}

.typst-docs-html > :first-child {
  margin-block-start: 0;
}

.typst-docs-html > :last-child {
  margin-block-end: 0;
}

.typst-docs-html :where(a) {
  color: var(--color-accent);

  /* Typst's link show rule wraps the anchor in an underlined span. */
  text-decoration: none;
}

.typst-docs-html :where(em) {
  font-style: italic;
}

.typst-docs-html :where(strong) {
  font-weight: 600;
}

.typst-docs-html :where(code) {
  font-family: var(--font-mono);
}

.typst-docs-html :where(:not(pre) > code) {
  padding-block: 0.1em;
  padding-inline: 0.35em;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xs);

  font-size: 0.88em;
  color: var(--color-accent);

  background: var(--color-surface-2);
}

.typst-docs-html :where(pre) {
  overflow-inline: auto;

  margin-block: 0 var(--space-3);
  margin-inline: 0;
  padding: var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);

  font-family: var(--font-mono);
  font-size: var(--text-sm);
  line-height: var(--leading-normal);

  background: var(--color-surface-2);
}

.typst-docs-html :where(pre code) {
  color: var(--color-text);
  white-space: pre;
}

.typst-docs-html :where(table) {
  border-collapse: collapse;

  inline-size: 100%;
  margin-block: 0 var(--space-3);
  margin-inline: 0;

  font-size: var(--text-sm);
}

.typst-docs-html :where(th, td) {
  padding-block: var(--space-1);
  padding-inline: 0 var(--space-3);
  border-block-end: 1px solid var(--color-border);

  text-align: start;
  vertical-align: top;
}

.typst-docs-html :where(th) {
  font-weight: 600;
}

.typst-docs-html :where(img, svg) {
  max-inline-size: 100%;
}

.typst-docs-html :where(blockquote) {
  margin-block: 0 var(--space-3);
  margin-inline: 0;
  padding-inline-start: var(--space-3);
  border-inline-start: 3px solid var(--color-border-strong);

  color: var(--color-text-secondary);
}

.typst-docs-html .docs-example {
  margin-block: 0 var(--space-4);
  margin-inline: 0;
}

.typst-docs-html .docs-example-title {
  margin-block: 0 var(--space-1);
  margin-inline: 0;

  font-size: var(--text-md);
  font-weight: 600;
  color: var(--color-text);
}

.typst-docs-html .docs-example > pre {
  margin: 0;
}

.typst-docs-html .docs-example-preview {
  overflow-inline: auto;

  margin-block-start: var(--space-2);
  padding: var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);

  background: var(--color-surface);
}

.typst-docs-html .docs-example-preview__label {
  margin-block: 0 var(--space-2);
  margin-inline: 0;

  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--color-text-secondary);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.typst-docs-html--example :where(h1, h2, h3, h4, h5, h6) {
  margin-block: var(--space-2);
  margin-inline: 0;
}

.typst-docs-html--example > :first-child {
  margin-block-start: 0;
}

.typst-docs-html--example > :last-child {
  margin-block-end: 0;
}

@media (width <= 44rem) {
  .symbol-docs__layout {
    flex-direction: column;
    gap: var(--space-2);
  }

  .symbol-docs__sidebar {
    position: static;
    flex: none;
    inline-size: 100%;
  }

  .symbol-docs__outline > .symbol-docs__outline-list {
    overflow-block: auto;
    max-block-size: 8rem;
  }
}
</style>
