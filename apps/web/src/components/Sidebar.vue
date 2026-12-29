<script setup lang="ts">
import type { PagePathMovePreview, WorkspaceStore } from "@typbase/storage";
import type { Category, PageMeta, SiteVisibility } from "@typbase/typing";
import type { MaterialSymbol } from "material-symbols";

import { pagePathError } from "@typbase/typing";

import type { PresenceViewer } from "~/lib/presence";

import { categoryHue, hueColorVar } from "~/lib/categoryAccent";
import { dailyDate, recentDailyNotes } from "~/lib/dailyNav";
import { todayISO } from "~/lib/format";
import { movePagePath, previewPagePathMove } from "~/lib/pagePathMove";
import { viewersByPage } from "~/lib/presence";
import { DEFAULT_WORKSPACE_ICON } from "~/lib/symbols";

const props = defineProps<{
  store: WorkspaceStore;
  currentPageId: string | null;
  /** Whether the page pane is showing. Workspace views mute the page highlight. */
  pageActive: boolean;
  /** The narrow shell renders this as a drawer, so the close action is a close. */
  drawer?: boolean;
  /** The plugin pane currently in the main view, so its row can show active. */
  activePluginId?: string | null;
}>();

const emit = defineEmits<{
  (e: "select", pageId: string): void;
  (e: "openPlugin", instanceId: string): void;
  /** Opens the command palette and closes the drawer. */
  (e: "search"): void;
  /** Opens the chat pane (last thread or a new one). */
  (e: "chat"): void;
  /** Opens the workspace graph pane. */
  (e: "graph"): void;
  /** Opens the workspace website dashboard. */
  (e: "openSite"): void;
  /** Opens the storage explorer. */
  (e: "openFiles"): void;
  /** Opens the account dialog and closes the drawer. */
  (e: "openAccount"): void;
  /** Collapses the desktop panel / closes the mobile drawer. */
  (e: "collapseRequest"): void;
}>();

const { workspaces, activeWorkspaceId, presence } = useWorkspace();
const { t, locale } = useI18n();

const pagePresence = computed(() => viewersByPage(presence.value));
const pagePeers = (pageId: string | null | undefined): PresenceViewer[] =>
  pageId ? (pagePresence.value.get(pageId) ?? []) : [];
const presenceTitle = (peers: readonly PresenceViewer[]): string =>
  peers.length
    ? t("presence.namesOnPage", { names: peers.map((peer) => peer.name).join(", ") })
    : "";

const workspaceIcon = computed<MaterialSymbol>(() => {
  const info = workspaces.value.find((entry) => entry.id === activeWorkspaceId.value);
  return (info?.icon as MaterialSymbol | undefined) ?? DEFAULT_WORKSPACE_ICON;
});

const pages = useWorkspaceValue(
  () => props.store,
  ["pages"],
  (store) => store.listPages(),
);

const categories = useWorkspaceValue(
  () => props.store,
  ["categories"],
  (store) => store.listCategories(),
);

const settings = useWorkspaceValue(
  () => props.store,
  ["settings"],
  (store) => store.getSettings(),
);

/** Rows highlight only while the page pane is in the main view. */
const highlightedPageId = computed(() => (props.pageActive ? props.currentPageId : ""));

const regularPages = computed(() => pages.value.filter((page) => !page.path.startsWith("daily/")));

/** Pages grouped by category, `null` for the General group, in list order. */
const pageGroups = computed(() => {
  const groups = new Map<string | null, PageMeta[]>();
  for (const page of regularPages.value) {
    const key = page.categoryId ?? null;
    const group = groups.get(key);
    if (group) group.push(page);
    else groups.set(key, [page]);
  }

  return groups;
});

function pagesForCategory(categoryId: string | null): PageMeta[] {
  return pageGroups.value.get(categoryId) ?? [];
}

/** Drag list key for a page group: a category, or the General group. */
function groupKey(categoryId: string | null): string {
  return categoryId ? `category:${categoryId}` : "general";
}

/** Today's daily note when it exists. The Today row's menu deletes it. */
const todayPage = computed(() =>
  pages.value.find((page) => page.path === `daily/${todayISO()}.typ`),
);

/** Recent day notes plus the open note when it is older than the window. */
const recentDays = computed(() =>
  recentDailyNotes(pages.value, todayISO(), 3, highlightedPageId.value),
);

function categoryAccent(category: Category): string {
  return hueColorVar(categoryHue(category.id, category.color));
}

function dayLabel(page: PageMeta): string {
  const iso = dailyDate(page.path);
  if (!iso) return page.title;

  const sameYear = iso.slice(0, 4) === todayISO().slice(0, 4);
  return new Intl.DateTimeFormat(locale.value, {
    weekday: "long",
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
    timeZone: "UTC",
  }).format(new Date(`${iso}T00:00:00Z`));
}

async function openToday() {
  const page = await props.store.createDailyNote(todayISO());
  emit("select", page.id);
}

const renameTarget = ref<PageMeta>();
const renameTitle = ref("");
const renamePath = ref("");
const renamePathError = ref("");
const renameError = ref("");
const renameBusy = ref(false);
const renamePreview = ref<PagePathMovePreview>();
const renamePreviewLoading = ref(false);
let renamePreviewSeq = 0;
let renamePreviewTimer: ReturnType<typeof setTimeout> | undefined;
const detailsTarget = ref<PageMeta>();
const detailsOpen = ref(false);
/**
 * Page queued for deletion. The confirm handler clears it before deleting, so
 * a confirm click does not act on a target the dialog's close already dropped.
 */
const pendingDelete = ref<PageMeta>();
const confirmOpen = ref(false);

const renamePathChanged = computed(() =>
  Boolean(renameTarget.value && renamePath.value.trim() !== renameTarget.value.path),
);

function clearRenamePreview(): void {
  renamePreviewSeq += 1;
  if (renamePreviewTimer !== undefined) {
    clearTimeout(renamePreviewTimer);
    renamePreviewTimer = undefined;
  }
  renamePreview.value = undefined;
  renamePreviewLoading.value = false;
  renamePathError.value = "";
}

async function loadRenamePreview(pageId: string, nextPath: string, seq: number): Promise<void> {
  try {
    const preview = await previewPagePathMove(props.store, pageId, nextPath);
    if (seq !== renamePreviewSeq || renameTarget.value?.id !== pageId) return;
    renamePreview.value = preview;
  } catch (cause) {
    if (seq !== renamePreviewSeq || renameTarget.value?.id !== pageId) return;
    renamePathError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    if (seq === renamePreviewSeq) renamePreviewLoading.value = false;
  }
}

function scheduleRenamePreview(): void {
  clearRenamePreview();
  const target = renameTarget.value;
  if (!target) return;

  const nextPath = renamePath.value.trim();
  if (nextPath === target.path) return;

  const invalid = pagePathError(nextPath);
  if (invalid) {
    renamePathError.value = invalid;
    return;
  }

  const seq = renamePreviewSeq;
  renamePreviewLoading.value = true;
  renamePreviewTimer = setTimeout(() => {
    renamePreviewTimer = undefined;
    void loadRenamePreview(target.id, nextPath, seq);
  }, 200);
}

watch([renameTarget, renamePath], () => {
  renameError.value = "";
  scheduleRenamePreview();
});

onBeforeUnmount(() => {
  if (renamePreviewTimer !== undefined) clearTimeout(renamePreviewTimer);
  renamePreviewSeq += 1;
});

async function rename() {
  const target = renameTarget.value;
  if (!target || renameBusy.value) return;

  const title = renameTitle.value.trim();
  if (!title) {
    renameError.value = t("newPage.givingTitle");
    return;
  }

  const nextPath = renamePath.value.trim();
  const pathChanged = nextPath !== target.path;
  if (pathChanged) {
    const invalid = pagePathError(nextPath);
    if (invalid) {
      renamePathError.value = invalid;
      return;
    }
  }

  renameBusy.value = true;
  renameError.value = "";
  try {
    if (pathChanged) await movePagePath(props.store, target.id, nextPath);
    await props.store.updatePageTitle(target.id, title);
    renameTarget.value = undefined;
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    if (pathChanged) renamePathError.value = message;
    else renameError.value = message;
  } finally {
    renameBusy.value = false;
  }
}

async function setHome(page: PageMeta) {
  await props.store.updateSettings({ homePageId: page.id });
}

/** Moves a page into a category, or out of one, from its row menu. */
function setCategory(page: PageMeta, categoryId: string | null): void {
  void props.store.updatePageCategory(page.id, categoryId);
}

/** The page's visibility in the workspace site. */
function siteVisibility(page: PageMeta): SiteVisibility {
  return settings.value.site.pages[page.id]?.visibility ?? settings.value.site.defaultVisibility;
}

function setSiteVisibility(page: PageMeta, visibility: SiteVisibility): void {
  props.store.updateSettings({
    site: {
      ...settings.value.site,
      pages: {
        ...settings.value.site.pages,
        [page.id]: { ...settings.value.site.pages[page.id], visibility },
      },
    },
  });
}

/** Flips a page between document and notebook. The source is untouched. */
function convertPage(page: PageMeta, kind: PageMeta["kind"]): void {
  void props.store.updatePageKind(page.id, kind);
}

/**
 * Applies one group's new order to the store's single page order: the group's
 * slots are refilled in the new sequence and every other page keeps its spot.
 */
function applyPageOrder(key: string, ids: string[]): void {
  const categoryId = key === "general" ? null : key.slice("category:".length);
  const inGroup = new Set(pagesForCategory(categoryId).map((page) => page.id));
  const queue = [...ids];
  const next = pages.value.map((page) => (inGroup.has(page.id) ? queue.shift()! : page.id));

  void props.store.reorderPages(next);
}

const pageDragKey = ref("");
const pageDragIds = ref<string[]>([]);
const {
  dragging: draggingPage,
  gapIndex: pageGapIndex,
  rowHeight: pageRowHeight,
  dragged: pageDragged,
  start: startPageDragBase,
} = useListDrag({
  itemSelector: "[data-drag-page]",
  container: () => document.querySelector<HTMLElement>(`[data-drag-list="${pageDragKey.value}"]`),
  ids: () => pageDragIds.value,
  onReorder: (ids) => applyPageOrder(pageDragKey.value, ids),
});

/** True when the page drag's open slot sits at this index of this group. */
function pageGapAt(key: string, index: number): boolean {
  return pageDragKey.value === key && pageGapIndex.value === index;
}

const pageGapStyle = computed(() => ({ height: `${pageRowHeight.value ?? 0}px` }));

function startPageDrag(event: PointerEvent, page: PageMeta): void {
  pageDragKey.value = groupKey(page.categoryId);
  pageDragIds.value = pagesForCategory(page.categoryId).map((entry) => entry.id);
  startPageDragBase(event, page.id);
}

function selectPage(page: PageMeta): void {
  // A drop still fires a click on whatever sits under the pointer.
  if (pageDragged.value) return;
  emit("select", page.id);
}

function movePage(page: PageMeta, delta: -1 | 1): void {
  const ids = pagesForCategory(page.categoryId).map((entry) => entry.id);
  const from = ids.indexOf(page.id);
  const to = from + delta;
  if (from === -1 || to < 0 || to >= ids.length) return;

  ids.splice(from, 1);
  ids.splice(to, 0, page.id);
  applyPageOrder(groupKey(page.categoryId), ids);
}

const {
  dragging: draggingCategory,
  gapIndex: categoryGapIndex,
  rowHeight: categoryRowHeight,
  start: startCategoryDrag,
} = useListDrag({
  itemSelector: "[data-drag-group]",
  container: () => document.querySelector<HTMLElement>("[data-drag-groups]"),
  ids: () => categories.value.map((category) => category.id),
  onReorder: (ids) => void props.store.reorderCategories(ids),
});

/**
 * A category is a whole group of rows, so its gap is capped to a short band
 * instead of the group's full height.
 */
const categoryGapStyle = computed(() => ({
  height: `${Math.min(categoryRowHeight.value ?? 0, 56)}px`,
}));

function askRemove(page: PageMeta) {
  pendingDelete.value = page;
  confirmOpen.value = true;
}

async function confirmRemove() {
  const page = pendingDelete.value;
  if (!page) return;
  pendingDelete.value = undefined;
  confirmOpen.value = false;

  await props.store.deletePage(page.id);
  if (props.currentPageId === page.id) emit("select", "");
}

function onRenameOpenChange(open: boolean) {
  if (!open) renameTarget.value = undefined;
}

/** Opens the rename dialog for a page. */
function askRename(page: PageMeta): void {
  renameTarget.value = page;
  renameTitle.value = page.title;
  renamePath.value = page.path;
  renameError.value = "";
  renamePathError.value = "";
  renamePreview.value = undefined;
}

function askDetails(page: PageMeta): void {
  detailsTarget.value = page;
  detailsOpen.value = true;
}

function onCreated(page: PageMeta) {
  emit("select", page.id);
}
</script>

<template>
  <aside class="sidebar">
    <header class="sidebar__header" data-tauri-drag-region="deep">
      <WorkspaceSwitcher mode="menu">
        <UiTooltip :text="$t('sidebar.switchWorkspace')">
          <button type="button" class="sidebar__workspace">
            <span class="sidebar__icon">
              <MsIcon :name="workspaceIcon" :size="22" />
            </span>
            <span class="sidebar__name">{{ settings.name }}</span>
            <MsIcon name="keyboard_arrow_down" :size="20" class="sidebar__chevron" />
          </button>
        </UiTooltip>
      </WorkspaceSwitcher>
      <div class="sidebar__header-actions">
        <WorkspaceActions
          @search="emit('search')"
          @account="emit('openAccount')"
          @graph="emit('graph')"
          @chat="emit('chat')"
          @site="emit('openSite')"
          @files="emit('openFiles')"
        />
        <UiIconButton
          v-if="!drawer"
          icon="left_panel_close"
          :label="$t('sidebar.hideSidebar')"
          :size="20"
          class="sidebar__collapse"
          @click="emit('collapseRequest')"
        />
      </div>
    </header>

    <div class="sidebar__sections">
      <div class="sidebar__section sidebar__section--pages" data-drag-groups>
        <div class="sidebar__section-title">
          <span>{{ $t("sidebar.pages") }}</span>
          <div class="sidebar__section-actions">
            <CategoriesDialog v-if="!store.readOnly" :store="store">
              <UiIconButton
                icon="category"
                :label="$t('sidebar.categories')"
                variant="ghost"
                :size="20"
              />
            </CategoriesDialog>
            <NewPageDialog v-if="!store.readOnly" :store="store" @created="onCreated">
              <UiIconButton icon="add" :label="$t('sidebar.newPage')" variant="ghost" :size="20" />
            </NewPageDialog>
          </div>
        </div>

        <div class="sidebar__section-body">
          <!-- <button
          v-if="settings.homePageId"
          type="button"
          class="sidebar__row sidebar__row--home"
          @click="emit('select', settings.homePageId)"
        >
          <MsIcon name="home" :size="20" />
          {{ $t("sidebar.home") }}
        </button> -->

          <div v-if="pagesForCategory(null).length" class="sidebar__group">
            <!-- <span class="sidebar__group-title">{{ $t("sidebar.general") }}</span> -->
            <ul class="sidebar__list" data-drag-list="general">
              <template v-for="(page, pageIndex) in pagesForCategory(null)" :key="page.id">
                <li
                  v-if="pageGapAt('general', pageIndex)"
                  class="sidebar__placeholder"
                  data-drag-gap
                  :style="pageGapStyle"
                  aria-hidden="true"
                />
                <SidebarPageRow
                  :page="page"
                  :categories="categories"
                  :current="page.id === highlightedPageId"
                  :home="settings.homePageId === page.id"
                  :first="pageIndex === 0"
                  :last="pageIndex === pagesForCategory(null).length - 1"
                  :dragging="draggingPage === page.id"
                  :site-visibility="siteVisibility(page)"
                  :read-only="store.readOnly"
                  :presence="pagePeers(page.id)"
                  @select="selectPage(page)"
                  @rename="askRename(page)"
                  @edit-details="askDetails(page)"
                  @set-home="setHome(page)"
                  @set-category="(id) => setCategory(page, id)"
                  @set-site-visibility="(value) => setSiteVisibility(page, value)"
                  @convert="(kind) => convertPage(page, kind)"
                  @remove="askRemove(page)"
                  @move="(delta) => movePage(page, delta)"
                  @drag-start="(event) => startPageDrag(event, page)"
                />
              </template>
              <li
                v-if="pageGapAt('general', pagesForCategory(null).length)"
                class="sidebar__placeholder"
                data-drag-gap
                :style="pageGapStyle"
                aria-hidden="true"
              />
            </ul>
          </div>

          <template v-for="(category, index) in categories" :key="category.id">
            <div
              v-if="categoryGapIndex === index"
              class="sidebar__placeholder"
              data-drag-gap
              :style="categoryGapStyle"
              aria-hidden="true"
            />

            <div
              class="sidebar__group"
              data-drag-group
              :class="{ 'sidebar__group--drag': draggingCategory === category.id }"
            >
              <span
                class="sidebar__group-title"
                @pointerdown="startCategoryDrag($event, category.id)"
              >
                <!-- <MsIcon name="drag_indicator" :size="16" class="sidebar__group-grip" /> -->
                <span
                  class="sidebar__accent-line"
                  :style="{ background: categoryAccent(category) }"
                  aria-hidden="true"
                />
                {{ category.name }}
              </span>
              <ul class="sidebar__list" :data-drag-list="`category:${category.id}`">
                <template v-for="(page, pageIndex) in pagesForCategory(category.id)" :key="page.id">
                  <li
                    v-if="pageGapAt(`category:${category.id}`, pageIndex)"
                    class="sidebar__placeholder"
                    data-drag-gap
                    :style="pageGapStyle"
                    aria-hidden="true"
                  />
                  <SidebarPageRow
                    :page="page"
                    :categories="categories"
                    :current="page.id === highlightedPageId"
                    :home="settings.homePageId === page.id"
                    :first="pageIndex === 0"
                    :last="pageIndex === pagesForCategory(category.id).length - 1"
                    :dragging="draggingPage === page.id"
                    :site-visibility="siteVisibility(page)"
                    :read-only="store.readOnly"
                    :presence="pagePeers(page.id)"
                    @select="selectPage(page)"
                    @rename="askRename(page)"
                    @edit-details="askDetails(page)"
                    @set-home="setHome(page)"
                    @set-category="(id) => setCategory(page, id)"
                    @set-site-visibility="(value) => setSiteVisibility(page, value)"
                    @convert="(kind) => convertPage(page, kind)"
                    @remove="askRemove(page)"
                    @move="(delta) => movePage(page, delta)"
                    @drag-start="(event) => startPageDrag(event, page)"
                  />
                </template>
                <li
                  v-if="pageGapAt(`category:${category.id}`, pagesForCategory(category.id).length)"
                  class="sidebar__placeholder"
                  data-drag-gap
                  :style="pageGapStyle"
                  aria-hidden="true"
                />
              </ul>
            </div>
            <div
              v-if="draggingCategory === category.id && categoryGapIndex !== index"
              class="sidebar__group-seat"
              aria-hidden="true"
            />
          </template>
          <div
            v-if="categoryGapIndex === categories.length"
            class="sidebar__placeholder"
            data-drag-gap
            :style="categoryGapStyle"
            aria-hidden="true"
          />

          <p v-if="pages.length === 0" class="sidebar__empty">{{ $t("sidebar.noPages") }}</p>
        </div>
      </div>

      <div class="sidebar__section sidebar__section--daily">
        <div class="sidebar__section-title">
          <span>{{ $t("sidebar.daily") }}</span>
          <div class="sidebar__section-actions">
            <CalendarDialog :store="store" @select="emit('select', $event)">
              <UiIconButton icon="calendar_month" :label="$t('sidebar.calendar')" variant="ghost" />
            </CalendarDialog>
          </div>
        </div>

        <div class="sidebar__section-body">
          <ul class="sidebar__list">
            <li
              class="sidebar__item"
              :class="{ 'sidebar__item--active': todayPage && todayPage.id === highlightedPageId }"
            >
              <button
                type="button"
                class="sidebar__row sidebar__row--today"
                :aria-current="todayPage && todayPage.id === highlightedPageId ? 'page' : undefined"
                @click="openToday"
              >
                <MsIcon name="calendar_today" :size="20" />
                {{ $t("sidebar.today") }}
                <span
                  v-if="todayPage && pagePeers(todayPage.id).length"
                  class="sidebar__row-presence"
                  :title="presenceTitle(pagePeers(todayPage.id))"
                >
                  <PresenceAvatar
                    v-for="viewer in pagePeers(todayPage.id).slice(0, 2)"
                    :key="viewer.peer"
                    :name="viewer.name"
                    :color="viewer.color"
                    :avatar="viewer.avatar"
                    size="xs"
                  />
                  <span
                    v-if="pagePeers(todayPage.id).length > 2"
                    class="sidebar__row-presence-more"
                  >
                    +{{ pagePeers(todayPage.id).length - 2 }}
                  </span>
                </span>
              </button>
              <UiMenu v-if="todayPage">
                <template #trigger>
                  <UiIconButton
                    icon="more_vert"
                    :size="20"
                    :label="t('sidebar.actions', { title: todayPage.title })"
                    variant="ghost"
                    class="button--tiny sidebar__row-more"
                  />
                </template>
                <UiMenuItem danger icon="delete" @select="askRemove(todayPage)">
                  {{ $t("sidebar.delete") }}
                </UiMenuItem>
              </UiMenu>
            </li>

            <!-- Day notes, most recent first. Tapping opens the note. The Today
             row above creates today's lazily on first tap. -->
            <li
              v-for="day in recentDays"
              :key="day.id"
              class="sidebar__item"
              :class="{ 'sidebar__item--active': day.id === highlightedPageId }"
            >
              <button
                type="button"
                class="sidebar__row"
                :aria-current="day.id === highlightedPageId ? 'page' : undefined"
                @click="emit('select', day.id)"
              >
                <MsIcon name="event_note" :size="20" />
                <UiTruncatedText class="sidebar__day-label" :text="dayLabel(day)" />
                <span
                  v-if="pagePeers(day.id).length"
                  class="sidebar__row-presence"
                  :title="presenceTitle(pagePeers(day.id))"
                >
                  <PresenceAvatar
                    v-for="viewer in pagePeers(day.id).slice(0, 2)"
                    :key="viewer.peer"
                    :name="viewer.name"
                    :color="viewer.color"
                    :avatar="viewer.avatar"
                    size="xs"
                  />
                  <span v-if="pagePeers(day.id).length > 2" class="sidebar__row-presence-more">
                    +{{ pagePeers(day.id).length - 2 }}
                  </span>
                </span>
              </button>
              <UiMenu>
                <template #trigger>
                  <UiIconButton
                    icon="more_vert"
                    :size="20"
                    :label="t('sidebar.actions', { title: day.title })"
                    variant="ghost"
                    class="button--tiny sidebar__row-more"
                  />
                </template>
                <UiMenuItem danger icon="delete" @select="askRemove(day)">
                  {{ $t("sidebar.delete") }}
                </UiMenuItem>
              </UiMenu>
            </li>
          </ul>
        </div>
      </div>

      <div class="sidebar__section sidebar__section--plugins">
        <PluginSidebar
          :active-instance-id="activePluginId"
          :read-only="store.readOnly"
          @open-plugin="emit('openPlugin', $event)"
        />
      </div>
    </div>

    <!-- rename dialog -->
    <UiDialog
      :open="renameTarget !== undefined"
      :title="$t('sidebar.renameTitle')"
      :closable="false"
      @update:open="onRenameOpenChange"
    >
      <form class="dialog__form" @submit.prevent="rename">
        <Label class="dialog__field">
          <span>{{ $t("sidebar.title") }}</span>
          <UiTextField v-model="renameTitle" :disabled="renameBusy" />
        </Label>

        <label class="dialog__field">
          <span>{{ $t("sidebar.renamePath") }}</span>
          <UiTextField
            v-model="renamePath"
            :aria-label="$t('sidebar.renamePath')"
            maxlength="512"
            :disabled="renameBusy || store.readOnly"
          />
          <span class="dialog__hint" :class="{ dialog__error: renamePathError }">
            {{ renamePathError || $t("sidebar.renamePathHint") }}
          </span>
        </label>

        <div v-if="renamePathChanged && !renamePathError" class="dialog__field">
          <span>{{ $t("sidebar.affectedFiles") }}</span>
          <span v-if="renamePreviewLoading" class="dialog__hint">
            {{ $t("sidebar.affectedLoading") }}
          </span>
          <ul
            v-else-if="
              renamePreview && (renamePreview.affected.length || renamePreview.updatesPrelude)
            "
            class="sidebar__rename-list"
          >
            <li
              v-for="entry in renamePreview.affected"
              :key="entry.pageId"
              class="sidebar__rename-item"
            >
              <span class="sidebar__rename-name">{{ entry.title || entry.path }}</span>
              <span class="sidebar__rename-meta">
                {{ entry.path }} ·
                {{ $t("sidebar.affectedReferences", { count: entry.references }) }}
              </span>
            </li>
            <li v-if="renamePreview?.updatesPrelude" class="sidebar__rename-item">
              <span class="sidebar__rename-name">{{ $t("sidebar.affectedPrelude") }}</span>
            </li>
          </ul>
          <span v-else-if="renamePreview" class="dialog__hint">
            {{ $t("sidebar.affectedNone") }}
          </span>
        </div>

        <p v-if="renameError" class="dialog__error" role="alert">{{ renameError }}</p>

        <div class="dialog__actions">
          <UiButton variant="ghost" :disabled="renameBusy" @click="renameTarget = undefined">
            {{ $t("common.cancel") }}
          </UiButton>
          <UiButton variant="primary" type="submit" :disabled="renameBusy || !!renamePathError">
            {{ renameBusy ? $t("common.working") : $t("sidebar.rename") }}
          </UiButton>
        </div>
      </form>
    </UiDialog>

    <UiConfirmDialog
      :open="confirmOpen"
      :title="$t('sidebar.deleteTitle')"
      :description="$t('sidebar.deleteConfirm', { title: pendingDelete?.title ?? '' })"
      @update:open="(value) => !value && (confirmOpen = false)"
      @confirm="confirmRemove"
    />

    <PageDetailsDialog
      v-if="detailsTarget && detailsOpen"
      v-model:open="detailsOpen"
      :page-id="detailsTarget.id"
      :store="store"
    />
  </aside>
</template>

<style>
.sidebar {
  display: block flex;
  flex-direction: column;

  block-size: 100%;
  min-block-size: 0;
  padding-block: var(--safe-top) var(--safe-bottom);
  padding-inline: var(--safe-left) var(--safe-right);

  background: transparent;
}

/* Matches the page toolbar's min-height so the app chrome lines up. */
.sidebar__header {
  display: block flex;
  gap: var(--space-2);
  align-items: center;
  justify-content: space-between;

  min-block-size: var(--pane-header-height);
  padding: var(--space-2);

  background: transparent;
}

.sidebar__workspace {
  cursor: pointer;

  display: inline flex;
  flex: 1;
  gap: var(--space-3);
  align-items: center;

  min-inline-size: 0;
  block-size: var(--control-md);
  padding-block: var(--space-1);
  padding-inline: var(--space-1) var(--space-2);
  border: none;
  border-radius: var(--radius-sm);

  font-family: inherit;
  font-size: var(--text-lg);
  color: var(--color-text);

  background: transparent;
}

.sidebar__workspace:hover,
.sidebar__workspace[data-state="open"] {
  background: var(--color-surface-3);
}

.sidebar__icon {
  display: block grid;
  flex: none;
  place-content: center;

  inline-size: var(--control-sm);
  block-size: var(--control-sm);
  border-radius: var(--radius-sm);

  color: var(--color-accent);

  background: var(--color-accent-soft);
}

.sidebar__chevron {
  flex: none;
  color: var(--color-text-secondary);
}

.sidebar__name {
  overflow: hidden;
  flex: 1;

  min-inline-size: 0;

  font-size: var(--text-lg);
  font-weight: 650;
  text-align: start;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sidebar__header-actions {
  display: inline flex;
  gap: var(--space-1);
  align-items: center;
}

.sidebar__sections {
  overflow-block: auto;
  display: block flex;
  flex: 1;
  flex-direction: column;

  min-block-size: 0;
}

.sidebar__section {
  display: block flex;
  flex-direction: column;
  gap: var(--space-1-5);

  padding-block: 0 var(--space-2);
  padding-inline: var(--space-2);
}

/* .sidebar__section:not(:last-child) {
  border-bottom: 1px solid var(--color-border);
} */
.sidebar__section {
  border-block-start: 1px solid var(--color-border);
}

.sidebar__section-body {
  display: block flex;
  flex-direction: column;
  gap: var(--space-1-5);
}

/* Desktop gives each section its own scroll area: Daily and Plugins cap at
   40% (so Pages keeps at least 20%) and Pages takes the rest. Mobile keeps
   one column scroll for the whole sidebar, with the headers stacking as they
   stick. The sections themselves must stay non-scrolling so a sticky header
   anchors to the sidebar's scroll area, not to a section that never scrolls. */
@media (width >= 48.0625rem) {
  .sidebar__sections {
    overflow: hidden;
  }

  .sidebar__section {
    overflow: hidden;
    min-block-size: 0;
  }

  .sidebar__section-body {
    overflow-block: auto;
    flex: 1 1 auto;
    min-block-size: 0;
  }

  .sidebar__section--daily,
  .sidebar__section--plugins {
    flex: none;
    max-block-size: 40%;
  }

  .sidebar__section--pages {
    flex: 1 1 auto;
    min-block-size: 0;
  }
}

.sidebar__section-title {
  position: sticky;
  z-index: 1;
  inset-block-start: 0;

  display: block flex;
  gap: var(--space-2);
  align-items: center;
  justify-content: space-between;

  margin-block-end: calc(-1 * var(--space-1-5));
  padding-block: var(--space-2) var(--space-1-5);
  padding-inline: var(--space-2) 0;

  font-size: var(--text-md);
  font-weight: 600;
  color: var(--color-text-secondary);
  text-transform: uppercase;
  letter-spacing: 0.04em;

  background: var(--sidebar-bg, var(--color-surface));
}

/* Desktop scrolls the body under a fixed title, so the title needs no fill
   and the backdrop texture stays continuous through the sidebar. */
@media (width >= 48.0625rem) {
  .sidebar__section-title {
    position: static;
    background: transparent;
  }
}

.sidebar__section-label {
  display: inline flex;
  gap: var(--space-1-5);
  align-items: center;
}

.sidebar__accent-line {
  flex: none;
  inline-size: 2px;
  block-size: 0.8rem;
  border-radius: var(--radius-full);
}

.sidebar__section-actions {
  display: inline flex;
  gap: var(--space-2);
  align-items: center;
}

.sidebar__list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.sidebar__day-label {
  min-inline-size: 0;
}

.sidebar__item {
  display: block flex;
  gap: var(--space-0-5);
  align-items: center;

  padding-inline-end: var(--space-1-5);
  border-radius: var(--radius-sm);

  transition: background var(--motion-fast);
}

/* The highlight covers the whole item, menu button included, so the row and
   its actions read as one surface. */
.sidebar__item:hover {
  background: var(--color-surface-2);
}

.sidebar__item--active,
.sidebar__item--active:hover {
  background: var(--color-accent-soft);
}

.sidebar__item .sidebar__row:hover {
  background: transparent;
}

/* The row's trailing menu button keeps its icon from flexing with the label. */
.sidebar__row .ms-icon {
  flex: none;
}

.sidebar__row {
  cursor: pointer;

  display: block flex;
  flex: 1;
  gap: var(--space-2);
  align-items: center;

  inline-size: 100%;
  min-inline-size: 0;
  padding-block: var(--space-2);
  padding-inline: var(--space-2) var(--space-1-5);
  border: none;
  border-radius: var(--radius-sm);

  font-family: inherit;
  font-size: var(--text-md);
  color: var(--color-text);
  text-align: start;

  background: transparent;
}

.sidebar__row:hover {
  background: var(--color-surface-2);
}

.sidebar__item .sidebar__row-more {
  flex: none;
  border-radius: var(--radius-xs);
  opacity: 0;
  transition: opacity var(--motion-fast);
}

.sidebar__item .sidebar__row-more:hover,
.sidebar__item .sidebar__row-more[data-state="open"] {
  background: color-mix(in srgb, var(--color-text) 10%, transparent);
}

.sidebar__item:hover .sidebar__row-more,
.sidebar__item .sidebar__row-more:focus-visible,
.sidebar__item .sidebar__row-more[data-state="open"] {
  opacity: 1;
}

@media (hover: none) {
  .sidebar__item .sidebar__row-more {
    opacity: 1;
  }
}

.sidebar__row--today,
.sidebar__row--calendar {
  font-weight: 600;
}

.sidebar__row-label {
  min-inline-size: 0;
}

.sidebar__row-kind {
  flex: none;
  margin-inline-end: var(--space-1);

  /* color: var(--color-text-secondary); */
}

.sidebar__row-home {
  color: var(--color-text-secondary);
}

.sidebar__row-presence {
  display: inline flex;
  flex: none;
  align-items: center;
  margin-inline-start: auto;
}

.sidebar__row-presence .presence-avatar + .presence-avatar,
.sidebar__row-presence .presence-avatar + .sidebar__row-presence-more {
  margin-inline-start: -0.3rem;
}

.sidebar__row-presence-more {
  display: inline flex;
  align-items: center;
  justify-content: center;

  min-inline-size: 1.125rem;
  block-size: 1.125rem;
  padding-block: 0;
  padding-inline: var(--space-0-5);
  border-radius: var(--radius-full);

  font-family: var(--font-mono);
  font-size: 0.5rem;
  font-weight: 600;
  line-height: 1;
  color: var(--color-text-secondary);

  background: var(--color-surface-3);
  box-shadow: 0 0 0 1.5px var(--color-surface);
}

.sidebar__group-title {
  cursor: grab;

  display: block flex;
  gap: var(--space-1);
  align-items: center;

  padding: var(--space-1-5);

  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--color-text-secondary);
}

/* The category grip only shows when the header is hovered or the group is
   being dragged, so the title stays quiet until it can be used. */
.sidebar__group-grip {
  flex: none;
  opacity: 0;
  transition: opacity var(--motion-fast);
}

.sidebar__group-title:hover .sidebar__group-grip,
.sidebar__group--drag .sidebar__group-grip {
  opacity: 1;
}

@media (hover: none) {
  .sidebar__group-grip {
    opacity: 0.5;
  }
}

/* A dragged category is a whole group of rows, so it lifts like one. */
.sidebar__group--drag {
  z-index: 2;
  transform: scale(0.99);

  border-radius: var(--radius-sm);

  background: var(--color-surface);
  box-shadow: 0 6px 16px rgb(0 0 0 / 18%);
}

.sidebar__placeholder {
  flex: none;
  border: 1px dashed var(--color-accent);
  border-radius: var(--radius-sm);
  background: var(--color-accent-soft);
}

.sidebar__group-seat {
  flex: none;
  block-size: 0;
}

.sidebar__empty {
  padding: var(--space-2);
  font-size: var(--text-md);
  color: var(--color-text-secondary);
}

.sidebar__rename-list {
  display: block flex;
  flex-direction: column;
  gap: var(--space-1);

  margin: 0;
  padding: 0;

  list-style: none;
}

.sidebar__rename-item {
  display: block flex;
  flex-direction: column;
  gap: 2px;

  padding: var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);

  background: var(--color-surface-2);
}

.sidebar__rename-name {
  font-size: var(--text-sm);
  color: var(--color-text);
}

.sidebar__rename-meta {
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
  overflow-wrap: anywhere;
}
</style>
