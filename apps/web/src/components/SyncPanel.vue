<script setup lang="ts">
import type { WorkspaceSpaceRef, WorkspaceSpaceRole } from "@typbase/typing";
import type { MaterialSymbol } from "material-symbols";

import {
  parseWorkspaceInvite,
  parseWorkspaceSpaceRef,
  workspaceInviteUri,
  workspaceSpaceRef,
} from "@typbase/spaces";

import type { ActorSuggestion, PublicProfile } from "~/lib/actor";
import type { AtprotoStatus, WorkspaceSpaceSummary } from "~/lib/atproto";

import ActorTypeahead from "~/components/account/ActorTypeahead.vue";
import SyncStatus from "~/components/account/SyncStatus.vue";
import SettingsSection from "~/components/settings/SettingsSection.vue";
import { normalizeAccountHandle, shortDid } from "~/lib/accountHandle";
import { hasSpaceManageScope, scopesForGroups } from "~/lib/accountScopes";
import { fetchPublicProfile, resolveActorDid } from "~/lib/actor";
import { openExternal } from "~/lib/openExternal";
import { SPACES_BETA_URL } from "~/lib/projectLinks";
import { DEFAULT_WORKSPACE_ICON } from "~/lib/symbols";

type Member = AtprotoStatus["members"][number];

/**
 * Sync status and Spaces. Account sign-in, switching, and the data label live
 * in the shared account dialog so every surface uses one account flow.
 */
const { t } = useI18n();
const {
  atproto,
  atprotoStatus,
  atprotoReady,
  atprotoError,
  retryAtproto,
  deleteAccountWorkspace,
  deleteWorkspace,
} = useWorkspace();
const {
  spaces,
  spacesLoading,
  spacesError: spacesLoadError,
  syncScopeMissing,
  refreshSpaces,
  localSpace,
  isCurrentSpace,
  spaceRole,
  spaceName,
  knownSpace,
  openSpaceRef,
  openSpace: joinAccountSpace,
  actorLabel,
} = useAccountSpaces();
const settingsDialog = useSettingsDialog();
const accountDialog = useAccountDialog();
const { confirm } = useConfirm();

const profile = computed(() => atprotoStatus.value.profile);
const activeAccount = computed(
  () =>
    atprotoStatus.value.accounts.find((account) => account.did === atprotoStatus.value.did) ?? null,
);
const activeHandle = computed(() => profile.value?.handle ?? activeAccount.value?.handle ?? null);
const activeAvatar = computed(() => profile.value?.avatar ?? activeAccount.value?.avatar ?? null);
const profileName = computed(
  () =>
    profile.value?.displayName ||
    activeAccount.value?.displayName ||
    profile.value?.handle ||
    activeAccount.value?.handle ||
    shortDid(atprotoStatus.value.did),
);

/** Account switching lives in the account dialog, so the panel only needs readiness. */
const accountBusy = computed(() => !atprotoReady.value);

/** The service names Spaces when the PDS cannot host the workspace space. */
const spacesUnsupported = computed(() => /spaces/i.test(atprotoStatus.value.error ?? ""));

const grantingSync = ref(false);
const syncScopeError = ref("");

async function grantSyncAccess(): Promise<void> {
  if (!atproto.value || grantingSync.value) return;

  grantingSync.value = true;
  syncScopeError.value = "";
  try {
    await atproto.value.ensureScopes(scopesForGroups(["sync"]));
  } catch (cause) {
    syncScopeError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    grantingSync.value = false;
  }
}

const grantingDelete = ref(false);
const deleteScopeError = ref("");
const canDeleteSpace = computed(() => hasSpaceManageScope(atprotoStatus.value.scopes, "delete"));
const hasOwnedSpace = computed(() =>
  spaces.value.some((space) => space.ownerDid === atprotoStatus.value.did),
);

async function grantDeleteAccess(): Promise<void> {
  if (!atproto.value || grantingDelete.value) return;

  grantingDelete.value = true;
  deleteScopeError.value = "";
  try {
    await atproto.value.ensureScopes(scopesForGroups(["sync"]));
  } catch (cause) {
    deleteScopeError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    grantingDelete.value = false;
  }
}

const spaceUri = computed(() => atprotoStatus.value.spaceUri);
const isOwner = computed(() => atprotoStatus.value.spaceRole === "owner");
const readOnly = computed(() => atprotoStatus.value.readOnly);
const sharedRole = computed(() => {
  const role = atprotoStatus.value.spaceRole;

  return role === "editor" || role === "viewer" ? role : null;
});
const roleLabel = computed(() => {
  if (sharedRole.value === "editor") return t("settings.syncEditor");
  if (sharedRole.value === "viewer") return t("settings.syncViewer");

  return "";
});

const actionError = ref("");
const spacesError = computed(() => actionError.value || spacesLoadError.value);
const deletingSpace = ref<string | null>(null);
const copiedSpace = ref<string | null>(null);
let copiedSpaceTimer: ReturnType<typeof setTimeout> | undefined;

function spaceLabel(space: WorkspaceSpaceSummary): string {
  return spaceName(space) || `${t("settings.syncSharedWorkspace")} ${space.id}`;
}

function roleLabelFor(space: WorkspaceSpaceSummary): string {
  const role = spaceRole(space);
  if (role === "owner") return t("settings.syncOwnerRole");
  if (role === "editor") return t("settings.syncEditor");
  if (role === "viewer") return t("settings.syncViewer");

  return "";
}

function spaceIcon(space: WorkspaceSpaceSummary): MaterialSymbol {
  const icon = localSpace(space)?.icon;

  return (icon as MaterialSymbol | undefined) ?? DEFAULT_WORKSPACE_ICON;
}

function spaceStyle(space: WorkspaceSpaceSummary): Record<string, string> | undefined {
  const accent = localSpace(space)?.accent;

  return accent ? { "--ws-accent": accent } : undefined;
}

async function copySpaceUri(space: WorkspaceSpaceSummary): Promise<void> {
  try {
    await navigator.clipboard.writeText(space.uri);
    copiedSpace.value = space.uri;
    clearTimeout(copiedSpaceTimer);
    copiedSpaceTimer = setTimeout(() => {
      if (copiedSpace.value === space.uri) copiedSpace.value = null;
    }, 1600);
  } catch (cause) {
    actionError.value = cause instanceof Error ? cause.message : String(cause);
  }
}

async function removeLocalSpace(space: WorkspaceSpaceSummary): Promise<void> {
  const local = localSpace(space);
  if (!local || deletingSpace.value) return;
  const name = spaceLabel(space);
  const shared = space.ownerDid !== atprotoStatus.value.did;
  const remove = await confirm(
    shared
      ? {
          title: t("switcher.leaveTitle"),
          description: t("switcher.leaveConfirm", { name }),
          details: [t("switcher.leaveDetail1"), t("switcher.leaveDetail2")],
          confirmLabel: t("switcher.leave"),
        }
      : {
          title: t("switcher.removeDeviceTitle"),
          description: t("switcher.removeDeviceConfirm", { name }),
          details: [t("switcher.removeDeviceDetail1"), t("switcher.removeDeviceDetail2")],
          confirmLabel: t("switcher.removeDevice"),
        },
  );
  if (!remove) return;

  deletingSpace.value = space.uri;
  actionError.value = "";
  try {
    await deleteWorkspace(local.id);
    await refreshSpaces();
  } catch (cause) {
    actionError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    deletingSpace.value = null;
  }
}

async function deleteRemoteSpace(space: WorkspaceSpaceSummary): Promise<void> {
  if (!atproto.value || deletingSpace.value) return;
  const name = spaceLabel(space);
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
  actionError.value = "";
  deleteScopeError.value = "";
  try {
    await deleteAccountWorkspace({ ownerDid: space.ownerDid, skey: space.id });
    await refreshSpaces();
  } catch (cause) {
    actionError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    deletingSpace.value = null;
  }
}

const joinInput = ref("");
const joining = ref(false);

async function openRef(
  ref: WorkspaceSpaceRef,
  role: WorkspaceSpaceRole,
  name: string,
): Promise<void> {
  if (!atproto.value || joining.value || accountBusy.value) return;
  joining.value = true;
  actionError.value = "";
  try {
    if (!knownSpace(ref) && !(await atproto.value.workspaceSpaceExists(ref))) {
      actionError.value = t("settings.syncJoinNotFound");

      return;
    }
    await openSpaceRef(ref, role, name);
    settingsDialog.hide();
  } catch (cause) {
    actionError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    joining.value = false;
  }
}

async function openAccountSpace(space: WorkspaceSpaceSummary): Promise<void> {
  if (!atproto.value || joining.value || accountBusy.value) return;
  joining.value = true;
  actionError.value = "";
  try {
    await joinAccountSpace(space);
    settingsDialog.hide();
  } catch (cause) {
    actionError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    joining.value = false;
  }
}

async function onJoin(): Promise<void> {
  const value = joinInput.value.trim();
  const invite = parseWorkspaceInvite(value);
  if (invite) {
    const role: WorkspaceSpaceRole =
      invite.ownerDid === atprotoStatus.value.did ? "owner" : invite.role;
    await openRef(invite, role, t("settings.syncSharedWorkspace"));

    return;
  }

  const did = atprotoStatus.value.did;
  const id = value.replace(/^\/+|\/+$/g, "");
  if (!did || !id || id.includes("/")) {
    actionError.value = t("settings.syncJoinInvalid");

    return;
  }
  await openRef(workspaceSpaceRef(did, id), "owner", t("settings.syncSharedWorkspace"));
}

const memberQuery = ref("");
const memberDid = ref("");
const memberSelection = ref<ActorSuggestion | null>(null);
const memberRole = ref<"editor" | "viewer">("viewer");
const memberBusy = ref(false);
const sharingError = ref("");
const inviteCopied = ref<string | null>(null);
const memberProfiles = ref<Record<string, PublicProfile | null>>({});
const memberProfilesLoading = new Set<string>();
const memberRoleOptions = computed(() => [
  { value: "editor", label: t("settings.syncEditor") },
  { value: "viewer", label: t("settings.syncViewer") },
]);
let inviteTimer: ReturnType<typeof setTimeout> | undefined;

async function loadMemberProfiles(): Promise<void> {
  await Promise.all(
    atprotoStatus.value.members.map(async (member) => {
      if (member.did in memberProfiles.value || memberProfilesLoading.has(member.did)) return;

      memberProfilesLoading.add(member.did);
      const resolved = await fetchPublicProfile(member.did);
      memberProfilesLoading.delete(member.did);
      memberProfiles.value = { ...memberProfiles.value, [member.did]: resolved };
    }),
  );
}

watch(
  () => atprotoStatus.value.members.map((member) => member.did).join("|"),
  () => void loadMemberProfiles(),
  { immediate: true },
);

function memberProfile(member: Member): PublicProfile | null {
  return memberProfiles.value[member.did] ?? null;
}

function memberName(member: Member): string {
  const resolved = memberProfiles.value[member.did];

  return resolved?.displayName || member.handle || resolved?.handle || shortDid(member.did);
}

function memberHandle(member: Member): string | null {
  return member.handle ?? memberProfiles.value[member.did]?.handle ?? null;
}

watch(memberQuery, (value) => {
  if (memberSelection.value && value !== memberSelection.value.handle) {
    memberSelection.value = null;
    memberDid.value = "";
  }
});

function pickMember(suggestion: ActorSuggestion): void {
  memberSelection.value = suggestion;
  memberDid.value = suggestion.did;
}

async function addMember(): Promise<void> {
  const client = atproto.value;
  const query = memberQuery.value.trim();
  if (!client || memberBusy.value || !query) return;

  memberBusy.value = true;
  sharingError.value = "";
  try {
    const did = memberDid.value.trim() || (await resolveActorDid(normalizeAccountHandle(query)));
    if (!did) {
      sharingError.value = t("settings.syncUnknownHandle", { identifier: query });

      return;
    }
    await client.putMember(did, { read: true, write: memberRole.value === "editor" });
    memberQuery.value = "";
    memberSelection.value = null;
    memberDid.value = "";
  } catch (cause) {
    sharingError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    memberBusy.value = false;
  }
}

async function removeMember(did: string): Promise<void> {
  if (!atproto.value) return;
  memberBusy.value = true;
  sharingError.value = "";
  try {
    await atproto.value.removeMember(did);
  } catch (cause) {
    sharingError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    memberBusy.value = false;
  }
}

async function setMemberRole(did: string, role: string): Promise<void> {
  const client = atproto.value;
  if (!client || memberBusy.value) return;

  const member = atprotoStatus.value.members.find((entry) => entry.did === did);
  const write = role === "editor";
  if (!member || member.write === write) return;

  memberBusy.value = true;
  sharingError.value = "";
  try {
    await client.putMember(did, { read: true, write });
  } catch (cause) {
    sharingError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    memberBusy.value = false;
  }
}

async function copyMemberLink(member: Member): Promise<void> {
  const ref = spaceUri.value ? parseWorkspaceSpaceRef(spaceUri.value) : null;
  if (!ref) return;

  const role = member.write ? "editor" : "viewer";
  try {
    await navigator.clipboard.writeText(workspaceInviteUri(ref, role));
  } catch (cause) {
    sharingError.value = cause instanceof Error ? cause.message : String(cause);

    return;
  }
  clearTimeout(inviteTimer);
  inviteCopied.value = member.did;
  inviteTimer = setTimeout(() => {
    if (inviteCopied.value === member.did) inviteCopied.value = null;
  }, 1600);
}

onBeforeUnmount(() => {
  clearTimeout(inviteTimer);
  clearTimeout(copiedSpaceTimer);
});
</script>

<template>
  <div class="sync">
    <template v-if="atprotoReady && atproto">
      <SettingsSection v-if="!atprotoStatus.signedIn" :title="$t('settings.tabSync')">
        <div class="sync__body">
          <p class="sync__hint">{{ $t("settings.syncSignInHint") }}</p>

          <p v-if="atprotoStatus.error" class="sync__hint sync__hint--error" role="alert">
            {{ atprotoStatus.error }}
          </p>

          <UiButton variant="primary" size="large" @click="accountDialog.show('signin')">
            {{ $t("account.signIn") }}
          </UiButton>

          <p class="sync__note">
            <MsIcon name="info" :size="18" />
            <span>
              {{ $t("settings.syncBeta") }}
              <a
                class="sync__link"
                :href="SPACES_BETA_URL"
                rel="noopener noreferrer"
                @click.prevent="openExternal(SPACES_BETA_URL)"
              >
                {{ $t("settings.syncLearnMore") }}
              </a>
            </span>
          </p>
        </div>
      </SettingsSection>

      <template v-else>
        <SettingsSection :title="$t('settings.syncAccount')" anchor="sync-account">
          <div class="sync__body">
            <div class="sync__account">
              <img v-if="activeAvatar" class="sync__avatar" :src="activeAvatar" alt="" />
              <MsIcon
                v-else
                class="sync__avatar sync__avatar--placeholder"
                name="account_circle"
                :size="44"
              />
              <div class="sync__account-info">
                <span class="sync__account-name">{{ profileName }}</span>
                <span v-if="activeHandle" class="sync__handle">@{{ activeHandle }}</span>
                <span class="sync__did">{{ atprotoStatus.did }}</span>
              </div>
              <UiIconButton
                class="sync__manage"
                icon="manage_accounts"
                :size="20"
                :label="$t('account.manage')"
                :disabled="!atprotoReady"
                @click="accountDialog.show('accounts')"
              />
            </div>
          </div>
        </SettingsSection>

        <SettingsSection :title="$t('settings.syncStatusTitle')" anchor="sync-status">
          <div class="sync__body">
            <SyncStatus />

            <p v-if="syncScopeMissing" class="sync__hint">
              {{ $t("settings.syncScopeMissing") }}
              <button
                type="button"
                class="sync__link sync__link--button"
                :disabled="grantingSync"
                @click="grantSyncAccess"
              >
                {{ $t("settings.syncGrant") }}
              </button>
            </p>
            <p v-if="syncScopeError" class="sync__hint sync__hint--error" role="alert">
              {{ syncScopeError }}
            </p>

            <p v-else-if="spacesUnsupported" class="sync__hint">
              {{ $t("settings.syncBeta") }}
              <a
                class="sync__link"
                :href="SPACES_BETA_URL"
                rel="noopener noreferrer"
                @click.prevent="openExternal(SPACES_BETA_URL)"
              >
                {{ $t("settings.syncLearnMore") }}
              </a>
            </p>
          </div>
        </SettingsSection>

        <SettingsSection
          v-if="atprotoStatus.syncing && (isOwner || atprotoStatus.spaceRole)"
          :title="$t('settings.syncSharing')"
          anchor="sync-sharing"
        >
          <div class="sync__body">
            <template v-if="isOwner">
              <p class="sync__hint">{{ $t("settings.syncPlaintext") }}</p>

              <div class="sync__block">
                <div class="sync__block-head">
                  <p class="sync__label">{{ $t("settings.syncMembers") }}</p>
                  <UiBadge v-if="atprotoStatus.members.length">
                    {{ atprotoStatus.members.length }}
                  </UiBadge>
                </div>

                <ul v-if="atprotoStatus.members.length" class="sync__members">
                  <li
                    v-for="member in atprotoStatus.members"
                    :key="member.did"
                    class="sync__member"
                  >
                    <img
                      v-if="memberProfile(member)?.avatar"
                      class="sync__member-avatar"
                      :src="memberProfile(member)?.avatar ?? ''"
                      alt=""
                    />
                    <MsIcon
                      v-else
                      class="sync__member-avatar sync__member-avatar--placeholder"
                      name="account_circle"
                      :size="32"
                    />
                    <span class="sync__member-copy">
                      <span class="sync__member-name">{{ memberName(member) }}</span>
                      <span class="sync__member-meta">
                        <span v-if="memberHandle(member)" class="sync__member-handle">
                          @{{ memberHandle(member) }}
                        </span>
                        <span class="sync__member-did">{{ shortDid(member.did) }}</span>
                      </span>
                    </span>
                    <UiSelect
                      class="sync__member-role"
                      :model-value="member.write ? 'editor' : 'viewer'"
                      :label="`${$t('settings.syncRole')}: ${memberName(member)}`"
                      :options="memberRoleOptions"
                      :disabled="memberBusy"
                      @update:model-value="(role) => setMemberRole(member.did, role)"
                    />
                    <UiIconButton
                      :icon="inviteCopied === member.did ? 'check' : 'link'"
                      :size="16"
                      :label="
                        inviteCopied === member.did
                          ? $t('settings.syncInviteCopied')
                          : $t('settings.syncCopyInvite')
                      "
                      :disabled="memberBusy"
                      @click="copyMemberLink(member)"
                    />
                    <UiIconButton
                      icon="person_remove"
                      :size="16"
                      :label="$t('settings.syncRemoveMember')"
                      :disabled="memberBusy"
                      @click="removeMember(member.did)"
                    />
                  </li>
                </ul>
                <p v-else class="sync__hint">{{ $t("settings.syncNoMembers") }}</p>
              </div>

              <div class="sync__block">
                <p class="sync__label">{{ $t("settings.syncAddMember") }}</p>

                <form class="sync__member-form" @submit.prevent="addMember">
                  <ActorTypeahead
                    v-model="memberQuery"
                    icon="person_search"
                    :label="$t('settings.syncAddMember')"
                    :placeholder="$t('settings.syncMemberPlaceholder')"
                    autocapitalize="none"
                    spellcheck="false"
                    :disabled="memberBusy"
                    @select="pickMember"
                  />
                  <UiSelect
                    v-model="memberRole"
                    :label="$t('settings.syncRole')"
                    :options="memberRoleOptions"
                  />
                  <UiButton
                    variant="primary"
                    type="submit"
                    :disabled="memberBusy || !memberQuery.trim()"
                  >
                    {{ $t("settings.syncAddMemberAction") }}
                  </UiButton>
                </form>
                <p class="sync__hint">{{ $t("settings.syncAddMemberHint") }}</p>
              </div>

              <!-- <div class="sync__block">
                <p class="sync__label">{{ $t("settings.syncInviteTitle") }}</p>
                <p class="sync__hint">{{ $t("settings.syncInviteHint") }}</p>
              </div> -->

              <p v-if="sharingError" class="sync__hint sync__hint--error" role="alert">
                {{ sharingError }}
              </p>
            </template>

            <template v-else>
              <p class="sync__hint">
                {{ $t("settings.syncRoleHint", { role: atprotoStatus.spaceRole }) }}
              </p>
              <p v-if="readOnly" class="sync__warning">
                <MsIcon name="lock" :size="18" />
                <span>{{ $t("settings.syncReadOnly") }}</span>
              </p>

              <div class="sync__block">
                <div class="sync__block-head">
                  <p class="sync__label">{{ $t("settings.syncMembers") }}</p>
                  <UiBadge v-if="atprotoStatus.members.length">
                    {{ atprotoStatus.members.length }}
                  </UiBadge>
                </div>
                <ul v-if="atprotoStatus.members.length" class="sync__members">
                  <li
                    v-for="member in atprotoStatus.members"
                    :key="member.did"
                    class="sync__member"
                  >
                    <img
                      v-if="memberProfile(member)?.avatar"
                      class="sync__member-avatar"
                      :src="memberProfile(member)?.avatar ?? ''"
                      alt=""
                    />
                    <MsIcon
                      v-else
                      class="sync__member-avatar sync__member-avatar--placeholder"
                      name="account_circle"
                      :size="32"
                    />
                    <span class="sync__member-copy">
                      <span class="sync__member-name">{{ memberName(member) }}</span>
                      <span class="sync__member-meta">
                        <span v-if="memberHandle(member)" class="sync__member-handle">
                          @{{ memberHandle(member) }}
                        </span>
                        <span class="sync__member-did">{{ shortDid(member.did) }}</span>
                      </span>
                    </span>
                    <UiBadge :tone="member.write ? 'accent' : 'neutral'">
                      {{ member.write ? $t("settings.syncEditor") : $t("settings.syncViewer") }}
                    </UiBadge>
                  </li>
                </ul>
                <p v-else class="sync__hint">{{ $t("settings.syncNoMembers") }}</p>
              </div>
            </template>
          </div>
        </SettingsSection>

        <SettingsSection :title="$t('settings.syncSpacesTitle')" anchor="sync-spaces">
          <div class="sync__body">
            <div v-if="spaceUri" class="sync__block">
              <div class="sync__block-head">
                <p class="sync__label">{{ $t("settings.syncSpace") }}</p>
                <UiBadge v-if="roleLabel" tone="accent">{{ roleLabel }}</UiBadge>
              </div>
              <p class="sync__hint">{{ $t("settings.syncSpaceHint") }}</p>
              <UiCodeBlock :text="spaceUri" :label="$t('settings.syncCopySpace')" truncate />
            </div>

            <div class="sync__block">
              <p class="sync__label">{{ $t("settings.syncJoinTitle") }}</p>
              <form class="sync__join-form" @submit.prevent="onJoin">
                <UiTextField
                  v-model="joinInput"
                  :label="$t('settings.syncJoinTitle')"
                  :placeholder="$t('settings.syncJoinPlaceholder')"
                  autocapitalize="none"
                  spellcheck="false"
                  :disabled="joining || accountBusy"
                />
                <UiButton
                  variant="primary"
                  type="submit"
                  :disabled="joining || accountBusy || !joinInput.trim()"
                >
                  {{ $t("settings.syncJoin") }}
                </UiButton>
              </form>
              <p class="sync__hint">{{ $t("settings.syncJoinHint") }}</p>
            </div>

            <div class="sync__block">
              <div class="sync__block-head">
                <p class="sync__label">{{ $t("settings.syncSpaces") }}</p>
                <UiBadge v-if="spaces.length">{{ spaces.length }}</UiBadge>
              </div>

              <div v-if="!canDeleteSpace && hasOwnedSpace" class="sync__delete-scope">
                <p class="sync__hint">{{ $t("settings.syncDeleteNeedsScope") }}</p>
                <UiButton
                  variant="plain"
                  size="small"
                  :disabled="grantingDelete"
                  @click="grantDeleteAccess"
                >
                  {{ $t("settings.syncGrantDelete") }}
                </UiButton>
                <p v-if="deleteScopeError" class="sync__hint sync__hint--error" role="alert">
                  {{ deleteScopeError }}
                </p>
              </div>

              <ul v-if="spaces.length" class="sync__spaces">
                <li
                  v-for="space in spaces"
                  :key="space.uri"
                  class="sync__space-item"
                  :class="{ 'sync__space-item--current': isCurrentSpace(space) }"
                >
                  <span class="sync__space-main">
                    <span class="sync__space-icon" :style="spaceStyle(space)" aria-hidden="true">
                      <span
                        v-if="deletingSpace === space.uri"
                        class="sync__spinner"
                        aria-hidden="true"
                      />
                      <MsIcon v-else :name="spaceIcon(space)" :size="22" />
                    </span>
                    <span class="sync__space-copy">
                      <span class="sync__space-title">
                        <span class="sync__space-name">{{ spaceLabel(space) }}</span>
                        <!-- <UiBadge v-if="isCurrentSpace(space)" tone="accent">
                          {{ $t("settings.syncCurrent") }}
                        </UiBadge> -->
                      </span>
                      <span class="sync__space-meta">
                        <span class="sync__space-id">{{ space.id }}</span>
                        <span v-if="space.ownerDid !== atprotoStatus.did" class="sync__space-owner">
                          {{ $t("settings.syncOwner", { owner: actorLabel(space.ownerDid) }) }}
                        </span>
                        <UiBadge
                          v-if="roleLabelFor(space)"
                          :tone="spaceRole(space) === 'owner' ? 'accent' : 'neutral'"
                        >
                          {{ roleLabelFor(space) }}
                        </UiBadge>
                        <span
                          v-if="localSpace(space) && !isCurrentSpace(space)"
                          class="sync__space-local"
                        >
                          {{ $t("settings.syncOnDevice") }}
                        </span>
                      </span>
                    </span>
                  </span>
                  <span class="sync__space-actions">
                    <UiButton
                      v-if="!isCurrentSpace(space)"
                      variant="primary"
                      :disabled="joining || accountBusy"
                      @click="openAccountSpace(space)"
                    >
                      {{ localSpace(space) ? $t("settings.syncOpen") : $t("settings.syncJoin") }}
                    </UiButton>
                    <UiMenu>
                      <template #trigger>
                        <UiIconButton
                          icon="more_vert"
                          :size="18"
                          :label="$t('switcher.actions', { name: spaceLabel(space) })"
                        />
                      </template>
                      <UiMenuItem icon="content_copy" @select="copySpaceUri(space)">
                        {{
                          copiedSpace === space.uri
                            ? $t("common.copied")
                            : $t("settings.syncCopySpace")
                        }}
                      </UiMenuItem>
                      <UiMenuItem
                        v-if="localSpace(space)"
                        :icon="space.ownerDid !== atprotoStatus.did ? 'logout' : 'delete'"
                        :disabled="Boolean(deletingSpace) || joining"
                        @select="removeLocalSpace(space)"
                      >
                        {{
                          space.ownerDid !== atprotoStatus.did
                            ? $t("switcher.leave")
                            : $t("switcher.removeDevice")
                        }}
                      </UiMenuItem>
                      <template v-if="space.ownerDid === atprotoStatus.did && canDeleteSpace">
                        <UiMenuSeparator />
                        <UiMenuItem
                          icon="delete_forever"
                          danger
                          :disabled="Boolean(deletingSpace) || joining"
                          @select="deleteRemoteSpace(space)"
                        >
                          {{ $t("settings.syncDeleteSpaceAction") }}
                        </UiMenuItem>
                      </template>
                    </UiMenu>
                  </span>
                </li>
              </ul>

              <ul v-else-if="spacesLoading" class="sync__spaces" aria-hidden="true">
                <li
                  v-for="placeholder in 2"
                  :key="placeholder"
                  class="sync__space-item sync__space-item--skeleton"
                >
                  <span class="sync__space-main">
                    <span class="sync__space-icon sync__skeleton sync__skeleton--icon" />
                    <span class="sync__space-copy">
                      <span class="sync__skeleton sync__skeleton--name" />
                      <span class="sync__skeleton sync__skeleton--id" />
                    </span>
                  </span>
                </li>
              </ul>

              <p v-else class="sync__hint">{{ $t("settings.syncNoSpaces") }}</p>
              <p v-if="spacesError" class="sync__hint sync__hint--error">{{ spacesError }}</p>
            </div>
          </div>
        </SettingsSection>
      </template>
    </template>

    <template v-else-if="atprotoError">
      <SettingsSection :title="$t('settings.tabSync')">
        <div class="sync__body">
          <div class="sync__state sync__state--error" role="alert">
            <span class="sync__state-icon" aria-hidden="true">
              <MsIcon name="error" :size="20" />
            </span>
            <div class="sync__state-copy">
              <p class="sync__state-title">{{ $t("settings.syncLoadFailed") }}</p>
              <p class="sync__hint">{{ atprotoError }}</p>
            </div>
          </div>
          <div>
            <UiButton variant="primary" icon="refresh" @click="retryAtproto">
              {{ $t("settings.syncRetry") }}
            </UiButton>
          </div>
        </div>
      </SettingsSection>
    </template>

    <template v-else>
      <SettingsSection :title="$t('settings.tabSync')">
        <div class="sync__body">
          <div class="sync__loading" role="status" aria-live="polite">
            <div class="sync__loading-head">
              <span class="sync__spinner" aria-hidden="true" />
              <span>{{ $t("settings.syncLoading") }}</span>
            </div>
            <div class="sync__loading-card" aria-hidden="true">
              <span class="sync__skeleton sync__skeleton--avatar" />
              <span class="sync__loading-lines">
                <span class="sync__skeleton sync__skeleton--name" />
                <span class="sync__skeleton sync__skeleton--id" />
              </span>
            </div>
          </div>
        </div>
      </SettingsSection>
    </template>
  </div>
</template>

<style>
.sync {
  display: block flex;
  flex-direction: column;
  gap: var(--space-4);
}

.sync__body {
  display: block flex;
  flex-direction: column;
  gap: var(--space-3);
  padding: var(--space-3);
}

.sync__account {
  display: block flex;
  gap: var(--space-3);
  align-items: center;
  min-inline-size: 0;
}

.sync__manage {
  flex: none;
  margin-inline-start: auto;
}

.sync__avatar {
  flex: none;

  inline-size: 44px;
  block-size: 44px;
  border-radius: 50%;

  object-fit: cover;
}

.sync__avatar--placeholder {
  color: var(--color-text-secondary);
}

.sync__account-info {
  display: block flex;
  flex-direction: column;
  gap: 1px;
  min-inline-size: 0;
}

.sync__account-name {
  overflow: hidden;

  font-size: var(--text-md);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sync__handle {
  font-size: var(--text-sm);
  color: var(--color-accent);
}

.sync__did {
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
  overflow-wrap: anywhere;
}

.sync__hint {
  margin: 0;
  font-size: var(--text-sm);
  line-height: var(--leading-normal);
  color: var(--color-text-secondary);
}

.sync__hint--error {
  color: var(--color-danger);
}

.sync__state {
  display: block flex;
  gap: var(--space-2);
  align-items: flex-start;
}

.sync__state-copy {
  display: block flex;
  flex-direction: column;
  gap: var(--space-1);
  min-inline-size: 0;
}

.sync__state-title {
  margin: 0;

  font-size: var(--text-sm);
  font-weight: 600;
  line-height: var(--leading-snug);
  color: var(--color-text);
}

.sync__state--error .sync__state-title {
  color: var(--color-danger);
}

.sync__state-icon {
  display: block grid;
  flex: none;
  place-items: center;

  inline-size: 2rem;
  block-size: 2rem;
  border-radius: 50%;

  color: var(--color-danger);

  background: var(--color-danger-soft);
}

.sync__loading {
  display: block flex;
  flex-direction: column;
  gap: var(--space-3);
}

.sync__loading-head {
  display: block flex;
  gap: var(--space-2);
  align-items: center;

  font-size: var(--text-sm);
  font-weight: 550;
  color: var(--color-text);
}

.sync__loading-card {
  display: block flex;
  gap: var(--space-3);
  align-items: center;

  padding: var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);

  background: var(--color-surface);
}

.sync__loading-lines {
  display: block flex;
  flex: 1;
  flex-direction: column;
  gap: var(--space-2);

  min-inline-size: 0;
}

.sync__label {
  margin: 0;
  font-size: var(--text-sm);
  font-weight: 550;
}

.sync__block {
  display: block flex;
  flex-direction: column;
  gap: var(--space-2);
}

.sync__block + .sync__block {
  padding-block-start: var(--space-3);
  border-block-start: 1px solid var(--color-border);
}

.sync__block-head {
  display: block flex;
  gap: var(--space-1-5);
  align-items: center;
}

.sync__join-form {
  display: block flex;
  gap: var(--space-2);
  align-items: center;
  min-inline-size: 0;
}

.sync__join-form .ui-text-field {
  flex: 1;
  min-inline-size: 0;
}

.sync__spaces {
  display: block flex;
  flex-direction: column;
  gap: var(--space-2);

  margin: 0;
  padding: 0;

  list-style: none;
}

.sync__space-item {
  display: block flex;
  gap: var(--space-3);
  align-items: center;
  justify-content: space-between;

  min-inline-size: 0;
  min-block-size: var(--control-sm);
  padding-block: var(--space-2);
  padding-inline: var(--space-2-5) var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);

  background: var(--color-surface);
}

.sync__space-item--current {
  border-color: transparent;
  background: var(--color-accent-soft);
}

.sync__space-item--skeleton {
  pointer-events: none;
}

.sync__space-main {
  display: block flex;
  flex: 1;
  gap: var(--space-1-5);
  align-items: center;

  min-inline-size: 0;
}

.sync__space-icon {
  display: block grid;
  flex: none;
  place-content: center;

  inline-size: var(--control-sm);
  block-size: var(--control-sm);
  border-radius: var(--radius-sm);

  color: var(--ws-accent, var(--color-accent));

  background: color-mix(in srgb, var(--ws-accent, var(--color-accent)) 16%, transparent);
}

.sync__space-item--current .sync__space-icon {
  background: var(--color-surface);
}

.sync__space-copy {
  display: block flex;
  flex-direction: column;
  gap: var(--space-1);
  min-inline-size: 0;
}

.sync__space-title {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-1-5);
  align-items: center;

  min-inline-size: 0;
}

.sync__space-name {
  overflow: hidden;
  display: block flow;

  min-inline-size: 0;

  font-size: var(--text-sm);
  font-weight: 550;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sync__space-meta {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-2);
  align-items: center;

  min-inline-size: 0;

  font-size: var(--text-xs);
  line-height: var(--leading-snug);
}

.sync__space-id {
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
}

.sync__space-owner,
.sync__space-local {
  overflow: hidden;

  font-size: var(--text-xs);
  color: var(--color-text-secondary);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sync__space-actions {
  display: block flex;
  flex: none;
  gap: var(--space-2);
  align-items: center;
}

.sync__spinner {
  inline-size: 1rem;
  block-size: 1rem;
  border: 2px solid currentcolor;
  border-inline-end-color: transparent;
  border-radius: 50%;

  animation: sync-spin 0.7s linear infinite;
}

@keyframes sync-spin {
  to {
    transform: rotate(360deg);
  }
}

.sync__delete-scope {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-2);
  align-items: center;
}

.sync__skeleton {
  display: block flow;
  border-radius: var(--radius-xs);
  background: var(--color-surface-3);
  animation: sync-pulse 1.4s ease-in-out infinite;
}

.sync__skeleton--avatar {
  flex: none;
  inline-size: 44px;
  block-size: 44px;
  border-radius: 50%;
}

.sync__skeleton--icon {
  inline-size: var(--control-sm);
  block-size: var(--control-sm);
  border-radius: var(--radius-sm);
}

.sync__skeleton--name {
  inline-size: 9rem;
  block-size: 0.7rem;
}

.sync__skeleton--id {
  inline-size: 5rem;
  block-size: 0.55rem;
}

@keyframes sync-pulse {
  0%,
  100% {
    opacity: 0.45;
  }

  50% {
    opacity: 1;
  }
}

.sync__warning {
  display: block flex;
  gap: var(--space-2);
  align-items: flex-start;

  margin: 0;
  padding: var(--space-2);
  border-radius: var(--radius-sm);

  font-size: var(--text-sm);
  color: var(--color-warning);
  overflow-wrap: anywhere;

  background: var(--color-warning-soft);
}

.sync__warning .ms-icon {
  flex: none;
  margin-block-start: 0.1rem;
}

.sync__note {
  display: block flex;
  gap: var(--space-2);
  align-items: flex-start;

  margin: 0;
  padding: var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);

  font-size: var(--text-sm);
  line-height: var(--leading-normal);
  color: var(--color-text-secondary);

  background: var(--color-surface);
}

.sync__note .ms-icon {
  flex: none;
  margin-block-start: 0.1rem;
  color: var(--color-accent);
}

.sync__link {
  color: var(--color-accent);
  text-decoration: underline;
  text-underline-offset: 2px;
}

.sync__link--button {
  cursor: pointer;

  padding: 0;
  border: 0;

  font: inherit;

  background: transparent;
}

.sync__link--button:disabled {
  cursor: default;
  opacity: 0.55;
}

.sync__members {
  margin: 0;
  padding: 0;
  list-style: none;
}

.sync__member {
  display: block flex;
  gap: var(--space-2);
  align-items: center;

  padding-block: var(--space-2);
  padding-inline: 0;
  border-block-end: 1px solid var(--color-border);
}

.sync__member:last-child {
  border-block-end: none;
}

.sync__member-avatar {
  flex: none;

  inline-size: 32px;
  block-size: 32px;
  border-radius: 50%;

  object-fit: cover;
}

.sync__member-avatar--placeholder {
  color: var(--color-text-secondary);
}

.sync__member-copy {
  display: block flex;
  flex: 1;
  flex-direction: column;
  gap: 1px;

  min-inline-size: 0;
}

.sync__member-name {
  overflow: hidden;

  font-size: var(--text-sm);
  font-weight: 550;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sync__member-meta {
  display: block flex;
  flex-wrap: wrap;
  gap: 1px var(--space-2);

  min-inline-size: 0;

  font-size: var(--text-xs);
}

.sync__member-handle {
  color: var(--color-accent);
  overflow-wrap: anywhere;
}

.sync__member-did {
  font-family: var(--font-mono);
  font-size: var(--text-2xs);
  color: var(--color-text-secondary);
  overflow-wrap: anywhere;
}

.sync__member-role {
  flex: none;
  inline-size: 7.5rem;
}

.sync__member-form {
  display: block grid;
  grid-template-columns: minmax(0, 1fr) 8rem auto;
  gap: var(--space-2);
  align-items: center;
}

.sync__member-form .actor-typeahead {
  min-inline-size: 0;
}

.sync__member-form .ui-select__trigger {
  inline-size: 100%;
}

@media (width <= 48rem) {
  .sync__member-form {
    grid-template-columns: minmax(0, 1fr) auto;
  }

  .sync__member-form .actor-typeahead {
    grid-column: 1 / -1;
  }
}

@media (width <= 40rem) {
  .sync__member {
    flex-wrap: wrap;
  }

  .sync__member-copy {
    flex-basis: calc(100% - 2.5rem);
  }

  .sync__member-role {
    margin-inline-start: calc(32px + var(--space-2));
  }
}

@media (prefers-reduced-motion: reduce) {
  .sync__skeleton,
  .sync__spinner {
    animation: none;
  }
}
</style>
