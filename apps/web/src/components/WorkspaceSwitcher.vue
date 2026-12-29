<script setup lang="ts">
import type { WorkspaceInfo } from "@typbase/typing";
import type { MaterialSymbol } from "material-symbols";

import type { WorkspaceSpaceSummary } from "~/lib/atproto";

import { pushToast } from "~/composables/toasts";
import { hasSpaceManageScope } from "~/lib/accountScopes";

const props = defineProps<{ mode: "screen" | "menu" }>();

const {
  workspaces,
  activeWorkspaceId,
  switching,
  switchWorkspace,
  deleteWorkspace,
  deleteAccountWorkspace,
  reorderWorkspaces,
  atprotoStatus,
} = useWorkspace();
const {
  spaces,
  spacesLoaded,
  spacesLoading,
  remoteSpaces,
  refreshSpaces,
  openSpace,
  actorLabel,
  spaceRole,
  spaceName,
} = useAccountSpaces();
const { confirm } = useConfirm();

const {
  dragging: draggingWorkspace,
  gapIndex: workspaceGapIndex,
  rowHeight: workspaceRowHeight,
  dragged: workspaceDragged,
  start: startWorkspaceDrag,
} = useListDrag({
  itemSelector: "[data-drag-workspace]",
  container: () => document.querySelector<HTMLElement>('[data-drag-list="workspaces"]'),
  ids: () => workspaces.value.map((info) => info.id),
  onReorder: (ids) => void reorderWorkspaces(ids),
});

/** The open slot, sized to the dragged row. */
const workspaceGapStyle = computed(() => ({ height: `${workspaceRowHeight.value ?? 0}px` }));

/** Moves one workspace a slot. The registry array is the order. */
function moveWorkspace(index: number, delta: -1 | 1): void {
  const ids = workspaces.value.map((info) => info.id);
  const to = index + delta;
  if (to < 0 || to >= ids.length) return;

  const [id] = ids.splice(index, 1);
  ids.splice(to, 0, id!);
  void reorderWorkspaces(ids);
}

const { t, locale } = useI18n();
function formatOpened(timestamp: number): string {
  return new Intl.DateTimeFormat(locale.value).format(new Date(timestamp));
}

const busy = ref(false);
const error = ref("");
const openingSpace = ref<string | null>(null);
const deletingSpace = ref<string | null>(null);
const canDeleteSpace = computed(() => hasSpaceManageScope(atprotoStatus.value.scopes, "delete"));

const newOpen = defineModel<boolean>("open", { default: false });
const workspaceCreate = useWorkspaceCreateDialog();

const dialogOpen = ref(false);
const editing = ref<WorkspaceInfo | null>(null);

type RemovalKind = "leave" | "remove" | "delete";

/**
 * Workspace queued for deletion. The confirm handler clears it before
 * deleting, so a confirm click does not act on a target the dialog's close
 * already dropped.
 */
const pendingDelete = ref<WorkspaceInfo | null>(null);
const pendingDeleteKind = ref<RemovalKind>("delete");
const confirmOpen = ref(false);

function isSyncedWorkspace(info: WorkspaceInfo): boolean {
  if (info.space) return true;
  if (!atprotoStatus.value.signedIn || !spacesLoaded.value) return false;
  const did = atprotoStatus.value.did ?? "";

  return spaces.value.some((space) => space.ownerDid === did && space.id === info.id);
}

function removalKind(info: WorkspaceInfo): RemovalKind {
  const did = atprotoStatus.value.did;
  if (info.space && did && info.space.ownerDid !== did) return "leave";
  if (info.space || isSyncedWorkspace(info)) return "remove";

  return "delete";
}

function removeLabelFor(info: WorkspaceInfo): string {
  const kind = removalKind(info);
  if (kind === "leave") return t("switcher.leave");
  if (kind === "remove") return t("switcher.removeDevice");

  return t("common.delete");
}

function removeIconFor(info: WorkspaceInfo): MaterialSymbol {
  return removalKind(info) === "leave" ? "logout" : "delete";
}

function askDelete(info: WorkspaceInfo) {
  pendingDelete.value = info;
  pendingDeleteKind.value = removalKind(info);
  confirmOpen.value = true;
}

const deleteCopy = computed(() => {
  const name = pendingDelete.value?.name ?? "";
  if (pendingDeleteKind.value === "leave") {
    return {
      title: t("switcher.leaveTitle"),
      description: t("switcher.leaveConfirm", { name }),
      details: [t("switcher.leaveDetail1"), t("switcher.leaveDetail2")],
      confirmLabel: t("switcher.leave"),
    };
  }
  if (pendingDeleteKind.value === "remove") {
    return {
      title: t("switcher.removeDeviceTitle"),
      description: t("switcher.removeDeviceConfirm", { name }),
      details: [t("switcher.removeDeviceDetail1"), t("switcher.removeDeviceDetail2")],
      confirmLabel: t("switcher.removeDevice"),
    };
  }

  return {
    title: t("switcher.deleteTitle"),
    description: t("switcher.deleteConfirm", { name }),
    details: [t("switcher.deleteDetail1"), t("switcher.deleteDetail2")],
    confirmLabel: t("common.delete"),
  };
});

function remoteLabel(space: WorkspaceSpaceSummary): string {
  return spaceName(space) || `${t("settings.syncSharedWorkspace")} ${space.id}`;
}

function remoteMeta(space: WorkspaceSpaceSummary): string {
  const role = spaceRole(space);
  const roleLabel =
    role === "owner"
      ? t("settings.syncOwnerRole")
      : role === "editor"
        ? t("settings.syncEditor")
        : role === "viewer"
          ? t("settings.syncViewer")
          : "";
  if (space.ownerDid === atprotoStatus.value.did) return roleLabel;
  const owner = actorLabel(space.ownerDid);

  return roleLabel ? `${owner} · ${roleLabel}` : owner;
}

async function onOpenRemote(space: WorkspaceSpaceSummary): Promise<void> {
  if (busy.value || openingSpace.value) return;
  openingSpace.value = space.uri;
  error.value = "";
  try {
    await openSpace(space);
    if (props.mode === "menu") newOpen.value = false;
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    openingSpace.value = null;
  }
}

async function copySpaceUri(space: WorkspaceSpaceSummary): Promise<void> {
  try {
    await navigator.clipboard.writeText(space.uri);
    pushToast({ titleKey: "common.copied", variant: "ok", duration: 1800 });
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  }
}

async function deleteRemoteSpace(space: WorkspaceSpaceSummary): Promise<void> {
  if (!atprotoStatus.value.signedIn || deletingSpace.value) return;
  const name = remoteLabel(space);
  const remove = await confirm({
    title: t("settings.syncDeleteSpaceTitle"),
    description: t("settings.syncDeleteSpaceConfirm", { name }),
    details: [
      t("settings.syncDeleteSpaceDetail1"),
      t("settings.syncDeleteSpaceDetail2"),
      t("settings.syncDeleteSpaceDetail3"),
      t("settings.syncDeleteSpaceDetail4"),
    ],
    confirmLabel: t("settings.syncDeleteSpaceAction"),
  });
  if (!remove) return;

  deletingSpace.value = space.uri;
  error.value = "";
  try {
    await deleteAccountWorkspace({ ownerDid: space.ownerDid, skey: space.id });
    await refreshSpaces();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    deletingSpace.value = null;
  }
}

function openCreate() {
  if (props.mode === "menu") newOpen.value = false;
  workspaceCreate.show();
}

function openRename(info: WorkspaceInfo) {
  if (props.mode === "menu") newOpen.value = false;
  editing.value = info;
  dialogOpen.value = true;
}

async function onSwitch(id: string) {
  // A drop still fires a click on whatever sits under the pointer.
  if (id === activeWorkspaceId.value || busy.value || workspaceDragged.value) return;
  busy.value = true;
  error.value = "";
  try {
    await switchWorkspace(id);
    if (props.mode === "menu") newOpen.value = false;
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busy.value = false;
  }
}

async function confirmDelete() {
  const info = pendingDelete.value;
  if (!info) return;
  pendingDelete.value = null;
  confirmOpen.value = false;

  try {
    if (props.mode === "menu") newOpen.value = false;
    await deleteWorkspace(info.id);
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  }
}

function active(id: string | null): boolean {
  return id != null && id === activeWorkspaceId.value;
}

function statusFor(info: WorkspaceInfo): string {
  return t("switcher.opened", { date: formatOpened(info.lastOpenedAt) });
}
</script>

<template>
  <div v-if="mode === 'screen'" class="ws-screen">
    <header class="ws-screen__header" data-tauri-drag-region="deep">
      <h1 class="ws-screen__title">{{ $t("switcher.title") }}</h1>
      <p class="ws-screen__subtitle">{{ $t("switcher.hint") }}</p>
    </header>

    <section v-if="workspaces.length" class="ws-screen__group">
      <div class="ws-screen__group-head">
        <h2 class="ws-screen__section">{{ $t("switcher.heading") }}</h2>
        <span class="ws-screen__count">{{ workspaces.length }}</span>
      </div>

      <ul class="ws-screen__list" data-drag-list="workspaces">
        <template v-for="(info, index) in workspaces" :key="info.id">
          <li
            v-if="workspaceGapIndex === index"
            class="ws-gap"
            data-drag-gap
            :style="workspaceGapStyle"
            aria-hidden="true"
          />
          <li>
            <WorkspaceRow
              :info="info"
              :active="active(info.id)"
              :switching="switching === info.id"
              :disabled="busy"
              :status="statusFor(info)"
              :first="index === 0"
              :last="index === workspaces.length - 1"
              :dragging="draggingWorkspace === info.id"
              :remove-label="removeLabelFor(info)"
              :remove-icon="removeIconFor(info)"
              @select="onSwitch(info.id)"
              @rename="openRename(info)"
              @remove="askDelete(info)"
              @move="(delta) => moveWorkspace(index, delta)"
              @drag-start="(event) => startWorkspaceDrag(event, info.id)"
            />
          </li>
        </template>
        <li
          v-if="workspaceGapIndex === workspaces.length"
          class="ws-gap"
          data-drag-gap
          :style="workspaceGapStyle"
          aria-hidden="true"
        />
      </ul>
    </section>

    <p v-if="!workspaces.length && !remoteSpaces.length && !spacesLoading" class="ws-screen__hint">
      {{ $t("switcher.noWorkspaces") }}
    </p>

    <section
      v-if="remoteSpaces.length || (spacesLoading && atprotoStatus.signedIn)"
      class="ws-screen__group"
    >
      <div class="ws-screen__group-head">
        <h2 class="ws-screen__section">{{ $t("switcher.accountSpaces") }}</h2>
        <span v-if="remoteSpaces.length" class="ws-screen__count">{{ remoteSpaces.length }}</span>
      </div>

      <ul v-if="remoteSpaces.length" class="ws-screen__list">
        <li v-for="space in remoteSpaces" :key="space.uri">
          <div class="ws-row ws-row--remote">
            <button
              type="button"
              class="ws-row__open"
              :disabled="busy || Boolean(openingSpace) || deletingSpace === space.uri"
              @click="onOpenRemote(space)"
            >
              <span class="ws-row__icon" aria-hidden="true">
                <MsIcon name="cloud" :size="22" />
              </span>
              <span class="ws-row__text">
                <UiTruncatedText class="ws-row__name" :text="remoteLabel(space)" />
                <span class="ws-row__meta">{{ remoteMeta(space) }}</span>
              </span>
              <span
                v-if="openingSpace === space.uri || deletingSpace === space.uri"
                class="ws-row__spinner"
                aria-hidden="true"
              />
            </button>
            <UiMenu>
              <template #trigger>
                <UiIconButton
                  icon="more_vert"
                  :size="20"
                  :label="$t('switcher.actions', { name: remoteLabel(space) })"
                  variant="ghost"
                  class="button--small ws-row__more"
                  :disabled="busy || Boolean(openingSpace) || deletingSpace === space.uri"
                  @click.stop
                />
              </template>
              <UiMenuItem icon="login" @select="onOpenRemote(space)">
                {{ $t("settings.syncJoin") }}
              </UiMenuItem>
              <UiMenuItem icon="content_copy" @select="copySpaceUri(space)">
                {{ $t("settings.syncCopySpace") }}
              </UiMenuItem>
              <template v-if="space.ownerDid === atprotoStatus.did && canDeleteSpace">
                <UiMenuSeparator />
                <UiMenuItem
                  icon="delete_forever"
                  danger
                  :disabled="Boolean(deletingSpace)"
                  @select="deleteRemoteSpace(space)"
                >
                  {{ $t("settings.syncDeleteSpaceAction") }}
                </UiMenuItem>
              </template>
            </UiMenu>
          </div>
        </li>
      </ul>
      <p v-else class="ws-screen__hint">{{ $t("switcher.accountSpacesLoading") }}</p>
    </section>

    <UiButton variant="primary" class="ws-screen__add" :disabled="busy" @click="openCreate">
      <MsIcon name="add" :size="20" />
      {{ $t("switcher.add") }}
    </UiButton>

    <p v-if="error" class="ws-screen__error" role="alert">{{ error }}</p>
  </div>

  <template v-else>
    <UiPopover v-model:open="newOpen" class="menu ws-menu" align="start">
      <template #trigger>
        <slot>
          <UiIconButton icon="swap_horiz" :label="$t('switcher.switchAria')" />
        </slot>
      </template>

      <div class="ws-menu__header">
        <span>{{ $t("switcher.heading") }}</span>
        <span class="ws-menu__count">{{ workspaces.length }}</span>
      </div>

      <ul class="ws-menu__list" data-drag-list="workspaces">
        <template v-for="(info, index) in workspaces" :key="info.id">
          <li
            v-if="workspaceGapIndex === index"
            class="ws-gap"
            data-drag-gap
            :style="workspaceGapStyle"
            aria-hidden="true"
          />
          <li>
            <WorkspaceRow
              :info="info"
              :active="active(info.id)"
              :switching="switching === info.id"
              :disabled="busy"
              :status="statusFor(info)"
              :first="index === 0"
              :last="index === workspaces.length - 1"
              :dragging="draggingWorkspace === info.id"
              :remove-label="removeLabelFor(info)"
              :remove-icon="removeIconFor(info)"
              @select="onSwitch(info.id)"
              @rename="openRename(info)"
              @remove="askDelete(info)"
              @move="(delta) => moveWorkspace(index, delta)"
              @drag-start="(event) => startWorkspaceDrag(event, info.id)"
            />
          </li>
        </template>
        <li
          v-if="workspaceGapIndex === workspaces.length"
          class="ws-gap"
          data-drag-gap
          :style="workspaceGapStyle"
          aria-hidden="true"
        />
      </ul>

      <div class="ws-menu__separator" />

      <button type="button" class="menu__item ws-menu__add" @click="openCreate">
        <MsIcon name="add" :size="20" />
        {{ $t("switcher.add") }}
      </button>

      <template v-if="remoteSpaces.length">
        <div class="ws-menu__separator" />
        <div class="ws-menu__header">
          <span>{{ $t("switcher.accountSpaces") }}</span>
          <span class="ws-menu__count">{{ remoteSpaces.length }}</span>
        </div>
        <ul class="ws-menu__list">
          <li v-for="space in remoteSpaces" :key="space.uri">
            <div class="ws-row ws-row--remote">
              <button
                type="button"
                class="ws-row__open"
                :disabled="busy || Boolean(openingSpace) || deletingSpace === space.uri"
                @click="onOpenRemote(space)"
              >
                <span class="ws-row__icon" aria-hidden="true">
                  <MsIcon name="cloud" :size="22" />
                </span>
                <span class="ws-row__text">
                  <UiTruncatedText class="ws-row__name" :text="remoteLabel(space)" />
                  <span class="ws-row__meta">{{ remoteMeta(space) }}</span>
                </span>
                <span
                  v-if="openingSpace === space.uri || deletingSpace === space.uri"
                  class="ws-row__spinner"
                  aria-hidden="true"
                />
              </button>
              <UiMenu>
                <template #trigger>
                  <UiIconButton
                    icon="more_vert"
                    :size="20"
                    :label="$t('switcher.actions', { name: remoteLabel(space) })"
                    variant="ghost"
                    class="button--small ws-row__more"
                    :disabled="busy || Boolean(openingSpace) || deletingSpace === space.uri"
                    @click.stop
                  />
                </template>
                <UiMenuItem icon="login" @select="onOpenRemote(space)">
                  {{ $t("settings.syncJoin") }}
                </UiMenuItem>
                <UiMenuItem icon="content_copy" @select="copySpaceUri(space)">
                  {{ $t("settings.syncCopySpace") }}
                </UiMenuItem>
                <template v-if="space.ownerDid === atprotoStatus.did && canDeleteSpace">
                  <UiMenuSeparator />
                  <UiMenuItem
                    icon="delete_forever"
                    danger
                    :disabled="Boolean(deletingSpace)"
                    @select="deleteRemoteSpace(space)"
                  >
                    {{ $t("settings.syncDeleteSpaceAction") }}
                  </UiMenuItem>
                </template>
              </UiMenu>
            </div>
          </li>
        </ul>
      </template>
      <p v-else-if="spacesLoading && atprotoStatus.signedIn" class="ws-menu__hint">
        {{ $t("switcher.accountSpacesLoading") }}
      </p>

      <p v-if="error" class="ws-menu__error" role="alert">{{ error }}</p>
      <!-- <p class="ws-menu__hint">{{ $t("switcher.hint") }}</p> -->
    </UiPopover>
  </template>

  <WorkspaceDialog v-model:open="dialogOpen" mode="edit" :workspace="editing" />

  <UiConfirmDialog
    :open="confirmOpen"
    :title="deleteCopy.title"
    :description="deleteCopy.description"
    :details="deleteCopy.details"
    :confirm-label="deleteCopy.confirmLabel"
    @update:open="(value) => !value && (confirmOpen = false)"
    @confirm="confirmDelete"
  />
</template>

<style>
.ws-screen {
  display: block flex;
  flex-direction: column;
  gap: var(--space-4);
  align-items: stretch;

  inline-size: min(30rem, calc(100vi - var(--space-8) - var(--safe-left) - var(--safe-right)));
  min-inline-size: 0;
  margin-block: 0;
  margin-inline: auto;
}

.ws-screen__header {
  display: block flex;
  flex-direction: column;
  gap: var(--space-1);
  text-align: center;
}

.ws-screen__title {
  margin: 0;
  font-size: var(--text-2xl);
}

.ws-screen__subtitle {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}

.ws-screen__group {
  display: block flex;
  flex-direction: column;
  gap: var(--space-2);
  min-inline-size: 0;
}

.ws-screen__group-head {
  display: block flex;
  gap: var(--space-2);
  align-items: center;
  justify-content: space-between;

  padding-block: 0;
  padding-inline: var(--space-1);
}

.ws-screen__section {
  margin: 0;

  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--color-text-secondary);
  text-transform: uppercase;
  letter-spacing: 0.05em;
}

.ws-screen__count {
  font-size: var(--text-xs);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--color-text-secondary);
}

.ws-screen__list {
  scrollbar-gutter: stable;

  overflow-block: auto;
  overscroll-behavior: contain;
  display: block flex;
  flex-direction: column;
  gap: var(--space-1-5);

  inline-size: 100%;
  max-block-size: min(42vb, 22rem);
  margin: 0;
  padding: 0;

  list-style: none;
}

.ws-screen__list > li {
  overflow: hidden;
  flex: none;

  inline-size: 100%;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);

  background: var(--color-surface);
}

.ws-screen__list > .ws-gap,
.ws-menu__list > .ws-gap {
  flex: none;
  border: 1px dashed var(--color-accent);
  border-radius: var(--radius-sm);
  background: var(--color-accent-soft);
}

.ws-screen__list > li .ws-row {
  inline-size: 100%;
  border-radius: 0;
}

.ws-screen__list .ws-row__open {
  padding-block: var(--space-2-5);
  padding-inline: var(--space-3);
}

.ws-screen__hint {
  margin: 0;
  padding-block: var(--space-4);
  padding-inline: var(--space-3);
  border: 1px dashed var(--color-border);
  border-radius: var(--radius-md);

  font-size: var(--text-sm);
  color: var(--color-text-secondary);
  text-align: center;

  background: var(--color-surface);
}

.ws-screen__add {
  justify-content: center;
  inline-size: 100%;
}

.ws-screen__error {
  margin: 0;
  padding-block: var(--space-2);
  padding-inline: var(--space-3);
  border: 1px solid color-mix(in srgb, var(--color-danger) 30%, var(--color-border));
  border-radius: var(--radius-sm);

  font-size: var(--text-sm);
  color: var(--color-danger);
  text-align: center;

  background: var(--color-danger-soft);
}

.ws-menu__error {
  margin: 0;
  font-size: var(--text-md);
  color: var(--color-danger);
}

.ws-menu {
  overflow-block: auto;
  overscroll-behavior: contain;
  inline-size: min(340px, calc(100vi - var(--space-8)));
  max-block-size: min(34rem, calc(100dvb - var(--space-8)));
}

.ws-menu__header {
  display: block flex;
  align-items: center;
  justify-content: space-between;

  padding: var(--space-1-5);

  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--color-text-secondary);
  text-transform: uppercase;
  letter-spacing: 0.05em;
}

.ws-menu__count {
  font-weight: 500;
}

.ws-menu__separator {
  flex: none;

  block-size: 1px;
  margin-block: var(--space-0-5);
  margin-inline: 0;

  background: var(--color-border);
}

.ws-menu__list {
  display: block flex;
  flex-direction: column;
  gap: var(--space-1);

  margin: 0;
  padding: 0;

  list-style: none;
}

.ws-menu__add {
  display: block flex;
  gap: var(--space-2);
  align-items: center;

  inline-size: 100%;

  font-weight: 600;
  color: var(--color-accent);
}

.ws-menu__hint {
  margin: 0;
  padding-block: var(--space-1-5);
  padding-inline: var(--space-2-5);

  font-size: var(--text-xs);
  line-height: var(--leading-tight);
  color: var(--color-text-secondary);
}
</style>
