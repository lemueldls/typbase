<script setup lang="ts">
import type { WorkspaceStore } from "@typbase/storage";
import type { ThemeMode } from "@typbase/typing";

import { todayISO } from "~/lib/format";
import { shortcutLabel } from "~/lib/keybindings";
import { openExternal } from "~/lib/openExternal";
import { presenceViewers } from "~/lib/presence";
import { appOrigin, appResourceGroups } from "~/lib/projectLinks";
import { resolveTheme } from "~/lib/themes";

const props = defineProps<{
  store: WorkspaceStore;
  /** "Back to Linear algebra" when the mirror knows the destination. */
  backLabel: string;
  forwardLabel: string;
  /** Whether the sidebar is showing, which the view menu names. */
  sidebarVisible: boolean;
  /** Whether focus mode is on, so the view menu can offer the way out. */
  zen: boolean;
}>();

const emit = defineEmits<{
  (e: "openPage", pageId: string): void;
  (e: "toggleSidebar"): void;
  (e: "openGraph"): void;
  (e: "openFiles"): void;
  (e: "openSite"): void;
  (e: "toggleZen"): void;
}>();

const config = useRuntimeConfig();
const helpGroups = computed(() => appResourceGroups(appOrigin(String(config.public.appUrl ?? ""))));

const nav = useNavHistory();
const { show: showSearch } = useSearchPalette();
const { presence, dataRevision } = useWorkspace();
const shortcuts = useShortcutsDialog();
const settings = useSettingsDialog();
const workspaceSwitcher = useWorkspaceSwitcher();
const workspaceCreate = useWorkspaceCreateDialog();
const appUpdates = useAppUpdates();

const workspacePresence = computed(() => presenceViewers(presence.value));
const pageTitles = computed(() => {
  void dataRevision.value;
  return new Map(props.store.listPages().map((page) => [page.id, page.title]));
});

/** reka's menubar root stores the value of whichever menu is open. */
const openMenu = ref("");
const newPageOpen = ref(false);
const packagesOpen = ref(false);

const backTitle = computed(() => {
  const chord = shortcutLabel("back");
  return chord ? `${props.backLabel} (${chord})` : props.backLabel;
});
const forwardTitle = computed(() => {
  const chord = shortcutLabel("forward");
  return chord ? `${props.forwardLabel} (${chord})` : props.forwardLabel;
});
const updateReady = computed(() => appUpdates.status.value === "available");
const sidebarLabel = computed(() =>
  props.sidebarVisible ? "sidebar.hideSidebar" : "sidebar.showSidebar",
);
const sidebarIcon = computed(() => (props.sidebarVisible ? "left_panel_close" : "left_panel_open"));

const themeSettings = useWorkspaceValue(
  () => props.store,
  ["settings"],
  (store) => store.getSettings(),
);
const resolvedTheme = computed(() => resolveTheme(themeSettings.value));
const themeIcon = computed(() =>
  resolvedTheme.value.mode === "dark" ? "dark_mode" : "light_mode",
);

function setTheme(theme: ThemeMode): void {
  props.store.updateSettings({ theme });
  bumpRenderRevision();
}

function onCreated(page: { id: string }): void {
  emit("openPage", page.id);
}

/** Creates today's daily note when it is missing, then opens it. */
async function openToday(): Promise<void> {
  const page = await props.store.createDailyNote(todayISO());
  emit("openPage", page.id);
}
</script>

<template>
  <div class="app-bar" data-tauri-drag-region="deep">
    <div class="app-bar__side">
      <UiMenubar v-model:open="openMenu">
        <UiMenubarMenu :label="$t('nav.menuFile')" value="file">
          <UiMenubarItem icon="note_add" @select="newPageOpen = true">
            <span class="app-bar__menu-label">{{ $t("sidebar.newPage") }}</span>
          </UiMenubarItem>
          <UiMenubarItem icon="calendar_today" @select="openToday">
            <span class="app-bar__menu-label">{{ $t("nav.menuToday") }}</span>
            <UiKbd class="app-bar__menu-key">{{ shortcutLabel("today") }}</UiKbd>
          </UiMenubarItem>

          <UiMenubarSeparator />

          <UiMenubarItem icon="folder_zip" @select="settings.show('export')">
            <span class="app-bar__menu-label">{{ $t("exportWorkspace.title") }}</span>
          </UiMenubarItem>
        </UiMenubarMenu>

        <UiMenubarMenu :label="$t('nav.menuWorkspace')" value="workspace">
          <UiMenubarItem icon="swap_horiz" @select="workspaceSwitcher.show()">
            <span class="app-bar__menu-label">{{ $t("switcher.switchAria") }}</span>
          </UiMenubarItem>
          <UiMenubarItem icon="add" @select="workspaceCreate.show()">
            <span class="app-bar__menu-label">{{ $t("switcher.add") }}</span>
          </UiMenubarItem>
          <UiMenubarSeparator />

          <UiMenubarItem icon="hub" @select="emit('openGraph')">
            <span class="app-bar__menu-label">{{ $t("graph.title") }}</span>
          </UiMenubarItem>

          <UiMenubarSeparator />

          <UiMenubarItem icon="public" @select="emit('openSite')">
            <span class="app-bar__menu-label">{{ $t("site.title") }}</span>
          </UiMenubarItem>
          <UiMenubarItem icon="folder_open" @select="emit('openFiles')">
            <span class="app-bar__menu-label">{{ $t("explorer.title") }}</span>
            <UiKbd class="app-bar__menu-key">{{ shortcutLabel("files") }}</UiKbd>
          </UiMenubarItem>
          <UiMenubarItem icon="package_2" @select="packagesOpen = true">
            <span class="app-bar__menu-label">{{ $t("packages.title") }}</span>
          </UiMenubarItem>
          <UiMenubarItem icon="settings" @select="settings.show()">
            <span class="app-bar__menu-label">{{ $t("sidebar.workspaceSettings") }}</span>
            <UiKbd class="app-bar__menu-key">{{ shortcutLabel("settings") }}</UiKbd>
          </UiMenubarItem>
        </UiMenubarMenu>

        <UiMenubarMenu :label="$t('nav.menuView')" value="view">
          <UiMenubarItem :icon="sidebarIcon" @select="emit('toggleSidebar')">
            <span class="app-bar__menu-label">{{ $t(sidebarLabel) }}</span>
            <UiKbd class="app-bar__menu-key">{{ shortcutLabel("sidebar") }}</UiKbd>
          </UiMenubarItem>

          <UiMenubarSeparator />

          <UiMenubarItem icon="fullscreen" @select="emit('toggleZen')">
            <span class="app-bar__menu-label">{{ zen ? $t("zen.exit") : $t("zen.enter") }}</span>
            <UiKbd class="app-bar__menu-key">{{ shortcutLabel("focus") }}</UiKbd>
          </UiMenubarItem>
        </UiMenubarMenu>

        <UiMenubarMenu :label="$t('shortcuts.menu')" value="help">
          <UiMenubarItem icon="keyboard" @select="shortcuts.show()">
            <span class="app-bar__menu-label">{{ $t("shortcuts.title") }}</span>
            <UiKbd class="app-bar__menu-key">{{ shortcutLabel("shortcuts") }}</UiKbd>
          </UiMenubarItem>

          <template v-for="group in helpGroups" :key="group.id">
            <UiMenubarSeparator />
            <UiMenubarItem
              v-for="link in group.links"
              :key="link.id"
              :icon="link.icon"
              @select="openExternal(link.href)"
            >
              <span class="app-bar__menu-label">{{ $t(link.labelKey) }}</span>
            </UiMenubarItem>
          </template>
        </UiMenubarMenu>
      </UiMenubar>
    </div>

    <div class="app-bar__center">
      <UiIconButton
        icon="arrow_back"
        :label="backTitle"
        :disabled="!nav.canBack.value"
        variant="ghost"
        class="app-bar__nav button--small"
        @click="nav.goBack()"
      />
      <UiIconButton
        icon="arrow_forward"
        :label="forwardTitle"
        :disabled="!nav.canForward.value"
        variant="ghost"
        class="app-bar__nav button--small"
        @click="nav.goForward()"
      />

      <UiTooltip :text="$t('nav.search')">
        <button type="button" class="app-bar__search" @click="showSearch()">
          <MsIcon name="search" :size="18" class="app-bar__search-icon" />
          <span class="app-bar__search-label">{{ $t("nav.search") }}</span>
          <!-- <UiKbd v-if="searchHint" class="app-bar__search-hint">{{ searchHint }}</UiKbd> -->
        </button>
      </UiTooltip>
    </div>

    <div class="app-bar__side app-bar__side--end">
      <UiButton
        v-if="updateReady"
        variant="primary"
        size="small"
        class="app-bar__update"
        @click="appUpdates.open.value = true"
      >
        {{ $t("nav.updateReady") }}
      </UiButton>

      <span v-if="workspacePresence.length" class="app-bar__presence">
        <PresenceAvatars
          :peers="workspacePresence"
          mode="workspace"
          :page-titles="pageTitles"
          @select-page="emit('openPage', $event)"
        />
      </span>

      <AppBarEngine />
      <UiMenu align="end">
        <template #trigger>
          <UiIconButton
            :icon="themeIcon"
            :label="$t('settings.themeMode')"
            variant="ghost"
            class="button--small"
            :size="18"
          />
        </template>
        <UiMenuItem :checked="themeSettings.theme === 'auto'" @select="setTheme('auto')">
          {{ $t("settings.auto") }}
        </UiMenuItem>
        <UiMenuItem :checked="themeSettings.theme === 'light'" @select="setTheme('light')">
          {{ $t("settings.light") }}
        </UiMenuItem>
        <UiMenuItem :checked="themeSettings.theme === 'dark'" @select="setTheme('dark')">
          {{ $t("settings.dark") }}
        </UiMenuItem>
      </UiMenu>
      <AppBarAccount />
    </div>

    <NewPageDialog v-model:open="newPageOpen" :store="store" @created="onCreated" />
    <PackageBrowser v-if="store" v-model:open="packagesOpen" :store="store" />
  </div>
</template>

<style>
.app-bar {
  display: block grid;
  grid-template-columns: 1fr 2fr 1fr;
  gap: var(--space-2);
  align-items: center;

  min-block-size: var(--app-bar-height);
}

/* Showing and hiding collapse the bar's row instead of dropping it in one
   frame. The negative margin gives back the content gap in the same step, so
   the body rises with the bar rather than jumping when the node leaves. */
.app-bar-enter-active,
.app-bar-leave-active {
  overflow: hidden;
  align-content: center;
  min-block-size: 0;
  transition:
    block-size var(--motion-base),
    margin-block-end var(--motion-base),
    opacity var(--motion-fast);
}

.app-bar-leave-active {
  pointer-events: none;
}

.app-bar-enter-from,
.app-bar-leave-to {
  block-size: 0;
  margin-block-end: calc(-1 * var(--island-gap));
  opacity: 0;
}

.app-bar-enter-to,
.app-bar-leave-from {
  block-size: var(--app-bar-height);
  margin-block-end: 0;
  opacity: 1;
}

.app-bar__side {
  display: block flex;
  gap: var(--space-1);
  align-items: center;
  min-inline-size: 0;
}

.app-bar__side--end {
  justify-content: flex-end;
}

.app-bar__presence {
  display: inline flex;
  flex: none;
  align-items: center;
}

.app-bar__center {
  display: block flex;
  gap: var(--space-1);
  align-items: center;
  justify-content: center;

  min-inline-size: 0;
}

.app-bar__nav {
  flex: none;
  color: var(--color-text-secondary);
}

.app-bar__nav:not(:disabled):hover {
  color: var(--color-text);
}

/* A field that is not an input: the palette takes the typing, so the bar only
   has to look like somewhere you could. */
.app-bar__search {
  cursor: pointer;

  display: block flex;
  flex: 0 1 var(--app-bar-search-width);
  gap: var(--space-2);
  align-items: center;

  min-inline-size: var(--control-md);
  block-size: var(--control-sm);
  margin-inline-start: var(--space-1);
  padding-block: 0;
  padding-inline: var(--space-2) var(--space-0-5);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);

  font-family: inherit;
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
  text-align: start;

  background: var(--color-surface);

  transition:
    background var(--motion-fast),
    border-color var(--motion-fast);
}

.app-bar__search:hover {
  border-color: var(--color-border-strong);
  color: var(--color-text);
  background: var(--color-surface-2);
}

.app-bar__search:focus-visible {
  border-color: var(--color-accent);
  box-shadow: 0 0 0 2px var(--color-focus-ring);
}

.app-bar__search-icon {
  flex: none;
}

.app-bar__search-label {
  overflow: hidden;
  min-inline-size: 0;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.app-bar__search-hint {
  flex: none;
  margin-inline-start: auto;
}

.app-bar__menu-label {
  overflow: hidden;
  flex: 1;

  min-inline-size: 0;

  text-overflow: ellipsis;
  white-space: nowrap;
}

.app-bar__menu-key {
  margin-inline-start: var(--space-1);
}

@media (hover: none) and (pointer: coarse) {
  .app-bar__menu-key,
  .app-bar__search-hint {
    display: none;
  }
}
</style>
