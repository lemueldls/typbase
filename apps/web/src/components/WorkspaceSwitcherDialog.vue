<script setup lang="ts">
import type { WorkspaceInfo } from "@typbase/typing";
import type { MaterialSymbol } from "material-symbols";

import type { WorkspaceSpaceSummary } from "~/lib/atproto";

import { pushToast } from "~/composables/toasts";
import { hasSpaceManageScope } from "~/lib/accountScopes";
import { DEFAULT_WORKSPACE_ICON } from "~/lib/symbols";
import { workspaceRouteId } from "~/lib/workspaceRoute";

const { open } = useWorkspaceSwitcher();
const {
  workspaces,
  activeWorkspaceId,
  switching,
  switchWorkspace,
  deleteWorkspace,
  deleteAccountWorkspace,
  atprotoStatus,
} = useWorkspace();
const {
  spaces,
  spacesLoaded,
  remoteSpaces,
  spacesLoading,
  refreshSpaces,
  openSpace,
  actorLabel,
  spaceRole,
  spaceName,
} = useAccountSpaces();
const { confirm } = useConfirm();
const workspaceCreate = useWorkspaceCreateDialog();
const { t, locale } = useI18n();

function formatOpened(timestamp: number): string {
  return new Intl.DateTimeFormat(locale.value).format(new Date(timestamp));
}

const busy = ref(false);
const error = ref("");
const openingSpace = ref<string | null>(null);
const deletingSpace = ref<string | null>(null);
const canDeleteSpace = computed(() => hasSpaceManageScope(atprotoStatus.value.scopes, "delete"));

type RemovalKind = "leave" | "remove" | "delete";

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

function workspaceIcon(info: WorkspaceInfo): MaterialSymbol {
  return (info.icon as MaterialSymbol | undefined) ?? DEFAULT_WORKSPACE_ICON;
}

function workspaceStyle(info: WorkspaceInfo): Record<string, string> | undefined {
  return info.accent ? { "--ws-accent": info.accent } : undefined;
}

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

async function switchTo(info: WorkspaceInfo): Promise<void> {
  if (busy.value || switching.value || info.id === activeWorkspaceId.value) return;
  busy.value = true;
  error.value = "";
  try {
    await switchWorkspace(info.id);
    open.value = false;
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busy.value = false;
  }
}

async function joinRemote(space: WorkspaceSpaceSummary): Promise<void> {
  if (busy.value || openingSpace.value) return;
  openingSpace.value = space.uri;
  error.value = "";
  try {
    await openSpace(space);
    open.value = false;
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    openingSpace.value = null;
  }
}

async function copyWorkspaceId(info: WorkspaceInfo): Promise<void> {
  try {
    await navigator.clipboard.writeText(workspaceRouteId(info));
    pushToast({ titleKey: "common.copied", variant: "ok", duration: 1800 });
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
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

async function removeWorkspace(info: WorkspaceInfo): Promise<void> {
  if (busy.value || deletingSpace.value) return;
  const kind = removalKind(info);
  const name = info.name;
  const remove =
    kind === "leave"
      ? await confirm({
          title: t("switcher.leaveTitle"),
          description: t("switcher.leaveConfirm", { name }),
          details: [t("switcher.leaveDetail1"), t("switcher.leaveDetail2")],
          confirmLabel: t("switcher.leave"),
        })
      : kind === "remove"
        ? await confirm({
            title: t("switcher.removeDeviceTitle"),
            description: t("switcher.removeDeviceConfirm", { name }),
            details: [t("switcher.removeDeviceDetail1"), t("switcher.removeDeviceDetail2")],
            confirmLabel: t("switcher.removeDevice"),
          })
        : await confirm({
            title: t("switcher.deleteTitle"),
            description: t("switcher.deleteConfirm", { name }),
            details: [t("switcher.deleteDetail1"), t("switcher.deleteDetail2")],
            confirmLabel: t("common.delete"),
          });
  if (!remove) return;

  deletingSpace.value = info.id;
  error.value = "";
  try {
    await deleteWorkspace(info.id);
    open.value = false;
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    deletingSpace.value = null;
  }
}

function openCreate(): void {
  open.value = false;
  workspaceCreate.show();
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
</script>

<template>
  <UiDialog
    v-model:open="open"
    class="workspace-switcher-dialog"
    :title="$t('switcher.switchAria')"
    mobile-fullscreen
  >
    <div class="ws-quick">
      <section class="ws-quick__section">
        <h2 class="ws-quick__heading">{{ $t("switcher.heading") }}</h2>
        <ul v-if="workspaces.length" class="ws-quick__list">
          <li v-for="info in workspaces" :key="info.id">
            <div
              class="ws-quick__row"
              :class="{ 'ws-quick__row--active': info.id === activeWorkspaceId }"
            >
              <button
                type="button"
                class="ws-quick__open"
                :disabled="
                  busy ||
                  switching !== null ||
                  deletingSpace === info.id ||
                  info.id === activeWorkspaceId
                "
                :aria-current="info.id === activeWorkspaceId ? 'true' : undefined"
                @click="switchTo(info)"
              >
                <span class="ws-quick__icon" :style="workspaceStyle(info)" aria-hidden="true">
                  <MsIcon :name="workspaceIcon(info)" :size="20" />
                </span>
                <span class="ws-quick__text">
                  <UiTruncatedText class="ws-quick__name" :text="info.name" />
                  <span class="ws-quick__meta">
                    {{ $t("switcher.opened", { date: formatOpened(info.lastOpenedAt) }) }}
                  </span>
                </span>
                <span
                  v-if="switching === info.id || deletingSpace === info.id"
                  class="ws-quick__spinner"
                  aria-hidden="true"
                />
                <!-- <UiBadge v-else-if="info.id === activeWorkspaceId" tone="accent">
                  {{ $t("settings.syncCurrent") }}
                </UiBadge> -->
              </button>
              <UiMenu>
                <template #trigger>
                  <UiIconButton
                    icon="more_vert"
                    :size="20"
                    :label="$t('switcher.actions', { name: info.name })"
                    variant="ghost"
                    class="button--small ws-quick__more"
                    :disabled="busy || switching !== null || deletingSpace === info.id"
                    @click.stop
                  />
                </template>
                <UiMenuItem
                  icon="swap_horiz"
                  :disabled="info.id === activeWorkspaceId"
                  @select="switchTo(info)"
                >
                  {{ $t("switcher.switchAria") }}
                </UiMenuItem>
                <UiMenuItem icon="content_copy" @select="copyWorkspaceId(info)">
                  {{ $t("common.copyWorkspaceId") }}
                </UiMenuItem>
                <UiMenuSeparator />
                <UiMenuItem
                  :icon="removeIconFor(info)"
                  danger
                  :disabled="Boolean(deletingSpace)"
                  @select="removeWorkspace(info)"
                >
                  {{ removeLabelFor(info) }}
                </UiMenuItem>
              </UiMenu>
            </div>
          </li>
        </ul>
        <p v-else class="ws-quick__hint">{{ $t("switcher.noWorkspaces") }}</p>
      </section>

      <section
        v-if="remoteSpaces.length || (spacesLoading && atprotoStatus.signedIn)"
        class="ws-quick__section"
      >
        <h2 class="ws-quick__heading">{{ $t("switcher.accountSpaces") }}</h2>
        <ul v-if="remoteSpaces.length" class="ws-quick__list">
          <li v-for="space in remoteSpaces" :key="space.uri">
            <div class="ws-quick__row">
              <button
                type="button"
                class="ws-quick__open"
                :disabled="busy || openingSpace !== null || deletingSpace === space.uri"
                @click="joinRemote(space)"
              >
                <span class="ws-quick__icon ws-quick__icon--remote" aria-hidden="true">
                  <MsIcon name="cloud" :size="20" />
                </span>
                <span class="ws-quick__text">
                  <UiTruncatedText class="ws-quick__name" :text="remoteLabel(space)" />
                  <span class="ws-quick__meta">{{ remoteMeta(space) }}</span>
                </span>
                <span
                  v-if="openingSpace === space.uri || deletingSpace === space.uri"
                  class="ws-quick__spinner"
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
                    class="button--small ws-quick__more"
                    :disabled="busy || openingSpace !== null || deletingSpace === space.uri"
                    @click.stop
                  />
                </template>
                <UiMenuItem icon="login" @select="joinRemote(space)">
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
        <p v-else class="ws-quick__hint">{{ $t("switcher.accountSpacesLoading") }}</p>
      </section>

      <p v-if="error" class="ws-quick__error" role="alert">{{ error }}</p>

      <UiButton variant="plain" icon="add" class="ws-quick__create" @click="openCreate">
        {{ $t("switcher.add") }}
      </UiButton>
    </div>
  </UiDialog>
</template>

<style>
.dialog.workspace-switcher-dialog {
  inline-size: min(460px, calc(100vi - var(--space-8)));
}

.ws-quick {
  display: block flex;
  flex-direction: column;
  gap: var(--space-4);
}

.ws-quick__section {
  display: block flex;
  flex-direction: column;
  gap: var(--space-1-5);
}

.ws-quick__heading {
  margin: 0;
  padding-block: 0;
  padding-inline: var(--space-1);

  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--color-text-secondary);
  text-transform: uppercase;
  letter-spacing: 0.05em;
}

.ws-quick__list {
  overflow-block: auto;
  overscroll-behavior: contain;
  display: block flex;
  flex-direction: column;
  gap: var(--space-1);

  max-block-size: min(45dvb, 22rem);
  margin: 0;
  padding: 0;

  list-style: none;
}

.ws-quick__row {
  display: block flex;
  gap: var(--space-0-5);
  align-items: center;

  padding-inline-end: var(--space-2);
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
}

.ws-quick__row:hover {
  background: var(--color-surface-2);
}

.ws-quick__row--active,
.ws-quick__row--active:hover {
  background: var(--color-accent-soft);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--color-accent) 22%, transparent);
}

.ws-quick__open {
  cursor: pointer;

  display: block flex;
  flex: 1;
  gap: var(--space-2);
  align-items: center;

  min-inline-size: 0;
  padding: var(--space-2);
  border: none;
  border-radius: inherit;

  font: inherit;
  color: var(--color-text);
  text-align: start;

  background: transparent;
}

.ws-quick__open:disabled {
  cursor: default;
  opacity: 0.6;
}

.ws-quick__row--active .ws-quick__open:disabled {
  opacity: 1;
}

.ws-quick__open:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: -2px;
}

.ws-quick__more {
  flex: none;
  opacity: 0;
  transition: opacity var(--motion-fast);
}

.ws-quick__row:hover .ws-quick__more,
.ws-quick__more:focus-visible,
.ws-quick__more[data-state="open"] {
  opacity: 1;
}

@media (hover: none) {
  .ws-quick__more {
    opacity: 1;
  }
}

.ws-quick__icon {
  display: block grid;
  flex: none;
  place-content: center;

  inline-size: var(--control-sm);
  block-size: var(--control-sm);
  border-radius: var(--radius-sm);

  color: var(--ws-accent, var(--color-accent));

  background: color-mix(in srgb, var(--ws-accent, var(--color-accent)) 16%, transparent);
}

.ws-quick__icon--remote {
  color: var(--color-text-secondary);
  background: var(--color-surface-2);
}

.ws-quick__text {
  display: block flex;
  flex: 1;
  flex-direction: column;
  gap: 1px;

  min-inline-size: 0;
}

.ws-quick__name {
  font-size: var(--text-sm);
  font-weight: 600;
}

.ws-quick__meta {
  overflow: hidden;

  font-size: var(--text-xs);
  color: var(--color-text-secondary);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ws-quick__row--active .ws-quick__meta {
  color: var(--color-text);
}

.ws-quick__spinner {
  flex: none;

  inline-size: 1rem;
  block-size: 1rem;
  border: 2px solid currentcolor;
  border-inline-end-color: transparent;
  border-radius: 50%;

  color: var(--color-accent);

  animation: ws-quick-spin 0.7s linear infinite;
}

.ws-quick__hint,
.ws-quick__error {
  margin: 0;
  padding-block: 0;
  padding-inline: var(--space-1);

  font-size: var(--text-sm);
  line-height: var(--leading-normal);
  color: var(--color-text-secondary);
}

.ws-quick__error {
  color: var(--color-danger);
}

.ws-quick__create {
  justify-content: flex-start;
  inline-size: 100%;
  font-weight: 600;
  color: var(--color-accent);
}

@keyframes ws-quick-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .ws-quick__spinner {
    animation: none;
  }
}
</style>
