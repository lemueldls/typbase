<script setup lang="ts">
import SyncStatus from "~/components/account/SyncStatus.vue";

const { atprotoStatus, atprotoReady } = useWorkspace();
const accountDialog = useAccountDialog();
const settingsDialog = useSettingsDialog();

const { t } = useI18n();
const open = ref(false);

const profile = computed(() => atprotoStatus.value.profile);
const activeAccount = computed(() =>
  atprotoStatus.value.accounts.find((account) => account.did === atprotoStatus.value.did),
);
const avatar = computed(() => profile.value?.avatar ?? activeAccount.value?.avatar ?? null);
const avatarFailed = ref(false);
watch(avatar, () => {
  avatarFailed.value = false;
});
const accountName = computed(
  () =>
    profile.value?.displayName ||
    activeAccount.value?.displayName ||
    profile.value?.handle ||
    activeAccount.value?.handle ||
    atprotoStatus.value.did ||
    "",
);
const handle = computed(() => profile.value?.handle ?? activeAccount.value?.handle ?? null);
const roleLabel = computed(() => {
  const role = atprotoStatus.value.spaceRole;
  if (role === "editor") return t("settings.syncEditor");
  if (role === "viewer") return t("settings.syncViewer");

  return null;
});

function manageAccount(): void {
  open.value = false;
  accountDialog.show(atprotoStatus.value.signedIn ? "accounts" : "signin");
}

function openProfile(): void {
  const did = atprotoStatus.value.did;
  if (!did) return;

  open.value = false;
  navigateFromLayer(`/u/${did}`);
}

function openSyncSettings(): void {
  open.value = false;
  settingsDialog.show("sync");
}

const icon = computed<"account_circle" | "cloud_done" | "cloud_off" | "sync" | "sync_disabled">(
  () => {
    if (!atprotoReady.value) return "account_circle";
    if (atprotoStatus.value.error) return "sync_disabled";
    if (!atprotoStatus.value.signedIn) return "account_circle";
    if (atprotoStatus.value.syncing) return "sync";

    return "cloud_off";
  },
);

const tone = computed(() => {
  if (atprotoStatus.value.error) return "app-bar-account--error";
  if (atprotoStatus.value.signedIn) return "app-bar-account--on";

  return "";
});

const label = computed(() => {
  if (!atprotoReady.value) return t("nav.accountUnavailable");
  if (atprotoStatus.value.error) return t("nav.accountSyncError");
  if (!atprotoStatus.value.signedIn) return t("nav.accountSignedOut");
  if (atprotoStatus.value.syncing) return t("nav.accountSyncing");

  return accountName.value
    ? t("nav.accountSignedInAs", { name: accountName.value })
    : t("nav.accountSignedIn");
});
</script>

<template>
  <UiPopover v-if="atprotoStatus.signedIn" v-model:open="open" align="end" class="app-bar-account">
    <template #trigger>
      <UiTooltip :text="label">
        <button type="button" class="app-bar-account__trigger" :class="tone" :aria-label="label">
          <img
            v-if="avatar && !avatarFailed"
            class="app-bar-account__avatar"
            :src="avatar"
            alt=""
            @error="avatarFailed = true"
          />
          <MsIcon v-else :name="icon" :size="18" />
        </button>
      </UiTooltip>
    </template>

    <div class="app-bar-account__card">
      <div class="app-bar-account__identity">
        <img
          v-if="avatar && !avatarFailed"
          class="app-bar-account__card-avatar"
          :src="avatar"
          alt=""
          @error="avatarFailed = true"
        />
        <MsIcon
          v-else
          class="app-bar-account__card-avatar app-bar-account__card-avatar--placeholder"
          name="account_circle"
          :size="40"
        />
        <div class="app-bar-account__copy">
          <span class="app-bar-account__name">{{ accountName }}</span>
          <span v-if="handle" class="app-bar-account__handle">@{{ handle }}</span>
          <span class="app-bar-account__did">{{ atprotoStatus.did }}</span>
        </div>
      </div>

      <SyncStatus plain />

      <div v-if="roleLabel || atprotoStatus.readOnly" class="app-bar-account__tags">
        <UiBadge v-if="roleLabel" tone="accent">{{ roleLabel }}</UiBadge>
        <UiBadge v-if="atprotoStatus.readOnly" tone="warning">
          <MsIcon name="lock" :size="12" />
          {{ $t("settings.syncReadOnlyBadge") }}
        </UiBadge>
      </div>

      <UiButton variant="primary" class="app-bar-account__wide" @click="manageAccount">
        {{ $t("account.manage") }}
      </UiButton>

      <!-- <div class="app-bar-account__links">
        <UiButton type="button" class="app-bar-account__link" @click="openProfile">
          {{ $t("account.viewProfile") }}
        </UiButton>
        <UiButton type="button" class="app-bar-account__link" @click="openSyncSettings">
          {{ $t("settings.tabSync") }}
        </UiButton>
      </div> -->
    </div>
  </UiPopover>

  <!-- Signed out: the corner opens the account dialog directly instead of a
       one-button popover that only repeats the sign-in offer. -->
  <UiTooltip v-else :text="label">
    <button
      type="button"
      class="app-bar-account__trigger"
      :class="tone"
      :aria-label="label"
      @click="manageAccount"
    >
      <MsIcon name="account_circle" :size="18" />
    </button>
  </UiTooltip>
</template>

<style>
.app-bar-account {
  z-index: 65;

  overflow-block: auto;
  display: block flex;
  flex-direction: column;

  inline-size: min(360px, calc(100vi - var(--space-4)));
  max-block-size: calc(100dvb - var(--app-bar-height) - var(--space-8));
  padding: var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);

  background: var(--color-surface);
  box-shadow: var(--shadow-2);

  animation: ui-overlay-fade-in var(--motion-fast);
}

.app-bar-account__card {
  display: block flex;
  flex-direction: column;
  gap: var(--space-3);
}

.app-bar-account__identity {
  display: block flex;
  gap: var(--space-3);
  align-items: center;
}

.app-bar-account__card-avatar {
  flex: none;

  inline-size: 40px;
  block-size: 40px;
  border-radius: 50%;

  object-fit: cover;
}

.app-bar-account__card-avatar--placeholder {
  color: var(--color-text-secondary);
}

.app-bar-account__copy {
  display: block flex;
  flex-direction: column;
  min-inline-size: 0;
}

.app-bar-account__name {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--color-text);
}

.app-bar-account__handle {
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
  overflow-wrap: anywhere;
}

.app-bar-account__did {
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
  overflow-wrap: anywhere;
}

.app-bar-account__tags {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-1);
}

.app-bar-account__wide {
  inline-size: 100%;
}

.app-bar-account__links {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-4);
}

.app-bar-account__trigger {
  cursor: pointer;

  display: inline flex;
  align-items: center;
  justify-content: center;

  inline-size: var(--control-sm);
  block-size: var(--control-sm);
  border: none;
  border-radius: var(--radius-md);

  color: var(--color-text-secondary);

  background: transparent;

  transition:
    background var(--motion-fast),
    color var(--motion-fast);
}

.app-bar-account__trigger:hover {
  color: var(--color-text);
  background: var(--color-surface-2);
}

.app-bar-account--on {
  color: var(--color-accent);
}

.app-bar-account--error {
  color: var(--color-danger);
}

.app-bar-account__avatar {
  inline-size: 75%;
  block-size: 75%;
  border-radius: 50%;
  object-fit: cover;
}
</style>
