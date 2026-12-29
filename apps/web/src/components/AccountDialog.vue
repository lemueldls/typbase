<script setup lang="ts">
import type { AccountView } from "~/composables/accountDialog";
import type { AccountProvider, AccountProviderId } from "~/lib/accountProviders";
import type { AccountScopeGroup, AccountScopeGroupId } from "~/lib/accountScopes";
import type { ActorSuggestion } from "~/lib/actor";
import type { AtprotoAccount } from "~/lib/atproto";

import AccountDataLabel from "~/components/account/AccountDataLabel.vue";
import AccountProviderIcon from "~/components/account/AccountProviderIcon.vue";
import ActorTypeahead from "~/components/account/ActorTypeahead.vue";
import SyncStatus from "~/components/account/SyncStatus.vue";
import { pushToast } from "~/composables/toasts";
import { normalizeAccountHandle, shortDid } from "~/lib/accountHandle";
import {
  ACCOUNT_PROVIDER_DIRECTORY_URL,
  LOGIN_PROVIDERS,
  SIGNUP_PROVIDERS,
} from "~/lib/accountProviders";
import {
  ACCOUNT_SCOPE_GROUPS,
  DEFAULT_SCOPE_GROUP_IDS,
  defaultSignInScopes,
  grantedScopeGroups,
  scopesForGroups,
  withScopeGroup,
} from "~/lib/accountScopes";
import { openExternal } from "~/lib/openExternal";

interface PendingAuth {
  identifier: string;
  label: string;
  providerId: AccountProviderId | "handle";
}

const { t, locale } = useI18n();
const { open, view, hide } = useAccountDialog();
const settingsDialog = useSettingsDialog();
const { atproto, atprotoStatus, atprotoReady, atprotoError, retryAtproto } = useWorkspace();

const identifier = ref("");
const busy = ref(false);
const busyProvider = ref<AccountProviderId | null>(null);
const error = ref("");
const unknownHandle = ref(false);
const pendingAuth = ref<PendingAuth | null>(null);
const selectedGroups = ref<AccountScopeGroupId[]>([...DEFAULT_SCOPE_GROUP_IDS]);
const expandedScopes = ref<Set<AccountScopeGroupId>>(new Set());
const editingPermissions = ref(false);

const switching = ref<string | null>(null);
const signingOut = ref(false);
const removing = ref(false);
const accountError = ref("");
const removeTarget = ref<AtprotoAccount | null>(null);
const installBusy = ref(false);
const previousView = ref<AccountView>("accounts");
const dialogBody = useTemplateRef<HTMLElement>("dialogBody");
const coarsePointer = useCoarsePointer();

const activeAccount = computed(
  () =>
    atprotoStatus.value.accounts.find((account) => account.did === atprotoStatus.value.did) ?? null,
);
const listedAccounts = computed(() => {
  const activeDid = atprotoStatus.value.did;

  return [...atprotoStatus.value.accounts].sort(
    (left, right) =>
      Number(right.did === activeDid) - Number(left.did === activeDid) ||
      right.lastUsedAt - left.lastUsedAt,
  );
});
const activeName = computed(
  () =>
    atprotoStatus.value.profile?.displayName ||
    activeAccount.value?.displayName ||
    atprotoStatus.value.profile?.handle ||
    activeAccount.value?.handle ||
    shortDid(atprotoStatus.value.did),
);
const activeHandle = computed(
  () => atprotoStatus.value.profile?.handle ?? activeAccount.value?.handle ?? null,
);
const activeAvatar = computed(
  () => atprotoStatus.value.profile?.avatar ?? activeAccount.value?.avatar ?? null,
);
const sharedRole = computed(() => {
  const role = atprotoStatus.value.spaceRole;

  return role === "editor" || role === "viewer" ? role : null;
});
const sharedRoleLabel = computed(() => {
  if (sharedRole.value === "editor") return t("settings.syncEditor");
  if (sharedRole.value === "viewer") return t("settings.syncViewer");

  return "";
});

/** Account views without a session belong on the sign-in view. */
const effectiveView = computed<AccountView>(() =>
  !atprotoStatus.value.signedIn && (view.value === "accounts" || view.value === "switch")
    ? "signin"
    : view.value,
);
const compactView = computed(
  () =>
    !atprotoReady.value ||
    effectiveView.value === "signin" ||
    effectiveView.value === "create" ||
    effectiveView.value === "switch",
);

// Views share one scroll container. Keep the next view starting at its top
// instead of inheriting the previous view's scroll position.
watch(
  effectiveView,
  () => {
    const body = dialogBody.value?.closest<HTMLElement>(".dialog__body");
    if (body) body.scrollTop = 0;
  },
  { flush: "post" },
);

watch(
  () => atprotoStatus.value.error,
  (message) => {
    if (!message || atprotoStatus.value.signedIn) return;

    // A localized failure from authorize() is already shown.
    if (error.value) return;
    error.value = message;
    unknownHandle.value = false;
  },
  { immediate: true },
);

const titles: Record<AccountView, string> = {
  signin: "account.titleSignIn",
  create: "account.titleCreate",
  permissions: "account.titlePermissions",
  accounts: "account.titleAccounts",
  switch: "account.titleSwitchAccounts",
  data: "account.titleData",
};
const dialogTitle = computed(() => {
  if (!atprotoReady.value) {
    return atprotoError.value ? t("account.initFailedTitle") : t("account.notReady");
  }
  if (effectiveView.value === "signin" && atprotoStatus.value.signedIn) {
    return t("account.addAnother");
  }

  return t(titles[effectiveView.value]);
});
const grantedGroups = computed(() => grantedScopeGroups(atprotoStatus.value.scopes));
const grantedGroupEntries = computed(() =>
  ACCOUNT_SCOPE_GROUPS.filter((group) => grantedGroups.value.includes(group.id)),
);
const permissionsTarget = computed(() => {
  if (editingPermissions.value) return activeHandle.value || activeName.value;

  return pendingAuth.value?.label || t("account.yourAccount");
});
const canDeleteInstall = computed(() => grantedGroups.value.includes("install"));

const dialogBusy = computed(
  () =>
    (!atprotoReady.value && !atprotoError.value) ||
    busy.value ||
    Boolean(switching.value) ||
    signingOut.value ||
    removing.value ||
    installBusy.value,
);

function clearBusy(): void {
  busy.value = false;
  busyProvider.value = null;
}

const { start: resetBusy } = useTimeoutFn(clearBusy, 10_000, { immediate: false });

watch(
  () => atprotoStatus.value.did,
  (did) => {
    if (!did || !open.value) return;
    view.value = "accounts";
    resetSignIn();
  },
);

watch(open, (isOpen) => {
  if (isOpen) return;
  removeTarget.value = null;
  editingPermissions.value = false;
  selectedGroups.value = [...DEFAULT_SCOPE_GROUP_IDS];
  expandedScopes.value = new Set();
  clearBusy();
});

function resetSignIn(): void {
  identifier.value = "";
  error.value = "";
  unknownHandle.value = false;
  pendingAuth.value = null;
  selectedGroups.value = [...DEFAULT_SCOPE_GROUP_IDS];
  expandedScopes.value = new Set();
  editingPermissions.value = false;
  clearBusy();
  accountError.value = "";
}

function focusHandle(): void {
  // Touch WebViews skip the keyboard for script focus, so let the tap focus it.
  if (coarsePointer.value) return;
  void nextTick(() => document.getElementById("account-handle")?.focus());
}

function openSignIn(): void {
  resetSignIn();
  view.value = "signin";
  focusHandle();
}

function backFromPermissions(): void {
  error.value = "";
  unknownHandle.value = false;
  if (editingPermissions.value) {
    editingPermissions.value = false;
    selectedGroups.value = [...DEFAULT_SCOPE_GROUP_IDS];
    expandedScopes.value = new Set();
    view.value = "accounts";

    return;
  }
  view.value = "signin";
  focusHandle();
}

function openCreate(): void {
  error.value = "";
  unknownHandle.value = false;
  pendingAuth.value = null;
  editingPermissions.value = false;
  clearBusy();
  view.value = "create";
}

function openSwitchAccounts(): void {
  accountError.value = "";
  removeTarget.value = null;
  view.value = "switch";
}

function backToAccounts(): void {
  accountError.value = "";
  removeTarget.value = null;
  view.value = "accounts";
}

function openPermissionsEdit(): void {
  error.value = "";
  unknownHandle.value = false;
  pendingAuth.value = null;
  editingPermissions.value = true;
  selectedGroups.value = ACCOUNT_SCOPE_GROUPS.filter(
    (group) => group.required || grantedGroups.value.includes(group.id),
  ).map((group) => group.id);
  expandedScopes.value = new Set();
  view.value = "permissions";
}

function isGroupSelected(id: AccountScopeGroupId): boolean {
  return selectedGroups.value.includes(id);
}

function isGroupBlocked(group: AccountScopeGroup): boolean {
  return Boolean(group.requires && !isGroupSelected(group.requires));
}

function setGroupSelected(id: AccountScopeGroupId, enabled: boolean): void {
  if (busy.value) return;
  selectedGroups.value = withScopeGroup(selectedGroups.value, id, enabled);
}

function toggleScopeDetails(id: AccountScopeGroupId): void {
  const next = new Set(expandedScopes.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  expandedScopes.value = next;
}

function openData(): void {
  if (view.value !== "data") previousView.value = view.value;
  view.value = "data";
}

function closeData(): void {
  view.value = previousView.value;
}

function canSignIn(): boolean {
  return atprotoReady.value;
}

function startSignIn(): void {
  if (!canSignIn()) return;

  const handle = normalizeAccountHandle(identifier.value);
  if (!handle) return;

  identifier.value = handle;
  error.value = "";
  unknownHandle.value = false;
  pendingAuth.value = { identifier: handle, label: handle, providerId: "handle" };
  editingPermissions.value = false;
  view.value = "permissions";
}

function pickSuggestion(suggestion: ActorSuggestion): void {
  identifier.value = suggestion.handle;
  startSignIn();
}

function startProviderSignIn(provider: AccountProvider): void {
  if (!canSignIn()) return;

  error.value = "";
  unknownHandle.value = false;
  pendingAuth.value = {
    identifier: provider.serviceUrl,
    label: provider.name,
    providerId: provider.id,
  };
  editingPermissions.value = false;
  view.value = "permissions";
}

async function createWithProvider(provider: AccountProvider): Promise<void> {
  if (!atprotoReady.value || busy.value || !atproto.value) return;

  busy.value = true;
  busyProvider.value = provider.id;
  error.value = "";
  resetBusy();
  try {
    await atproto.value.signIn(provider.serviceUrl, {
      prompt: "create",
      scopes: defaultSignInScopes(),
    });
    view.value = "accounts";
  } catch {
    error.value = t("account.errorProviderSignup", { provider: provider.name });
  } finally {
    clearBusy();
  }
}

async function authorize(): Promise<void> {
  if (busy.value || !atproto.value || !atprotoReady.value) return;

  const scopes = scopesForGroups(selectedGroups.value);
  busy.value = true;
  busyProvider.value = null;
  error.value = "";
  unknownHandle.value = false;
  resetBusy();

  if (editingPermissions.value) {
    try {
      await atproto.value.reauthorize(scopes);
      editingPermissions.value = false;
      view.value = "accounts";
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : String(cause);
    } finally {
      clearBusy();
    }

    return;
  }

  const attempt = pendingAuth.value;
  if (!attempt) {
    clearBusy();

    return;
  }

  try {
    await atproto.value.signIn(attempt.identifier, { scopes });
    view.value = "accounts";
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    const isHandle = attempt.providerId === "handle";
    unknownHandle.value =
      isHandle &&
      /does not resolve to a DID|does not include the handle|Invalid handle|Unable to resolve handle/i.test(
        message,
      );
    if (unknownHandle.value) {
      error.value = t("settings.syncUnknownHandle", { identifier: attempt.label });
    } else if (isHandle) {
      error.value = message;
    } else {
      error.value = t("account.errorProvider", { provider: attempt.label });
    }
    pendingAuth.value = null;
    view.value = "signin";
  } finally {
    clearBusy();
  }
}

function accountName(account: AtprotoAccount): string {
  return account.displayName || account.handle || shortDid(account.did);
}

async function switchAccount(did: string): Promise<void> {
  if (switching.value || signingOut.value || removing.value) return;
  if (did === atprotoStatus.value.did) return;

  switching.value = did;
  accountError.value = "";
  try {
    await atproto.value?.switchAccount(did);
  } catch (cause) {
    accountError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    switching.value = null;
  }
}

function askRemoveAccount(account: AtprotoAccount): void {
  removeTarget.value = account;
}

async function confirmRemoveAccount(): Promise<void> {
  const account = removeTarget.value;
  if (!account) return;

  removeTarget.value = null;
  removing.value = true;
  accountError.value = "";
  try {
    await atproto.value?.removeAccount(account.did);
  } catch (cause) {
    accountError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    removing.value = false;
  }
}

async function signOut(): Promise<void> {
  if (signingOut.value) return;

  signingOut.value = true;
  accountError.value = "";
  try {
    await atproto.value?.signOut();
  } catch (cause) {
    accountError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    signingOut.value = false;
  }
}

async function deleteInstallRecord(): Promise<void> {
  if (installBusy.value || !atproto.value) return;

  installBusy.value = true;
  try {
    await atproto.value.deleteInstallRecord();
    pushToast({ titleKey: "account.installDeleted", variant: "ok", duration: 2500 });
  } catch (cause) {
    pushToast({
      title: cause instanceof Error ? cause.message : String(cause),
      variant: "danger",
      duration: 4000,
    });
  } finally {
    installBusy.value = false;
  }
}

function openProfile(): void {
  const did = atprotoStatus.value.did;
  if (!did) return;

  hide();
  navigateFromLayer(`/u/${did}`);
}

function openSyncSettings(): void {
  hide();
  settingsDialog.show("sync");
}

function ago(timestamp: number): string {
  return timestamp
    ? new Intl.DateTimeFormat(locale.value, { dateStyle: "medium" }).format(timestamp)
    : t("settings.syncNever");
}
</script>

<template>
  <UiDialog
    v-model:open="open"
    class="account-dialog"
    :class="{ 'account-dialog--compact': compactView }"
    layer="top"
    :title="dialogTitle"
    :aria-busy="dialogBusy || undefined"
  >
    <div
      v-if="!atprotoReady && !atprotoError"
      class="account-dialog__state"
      role="status"
      aria-live="polite"
    >
      <span class="account-dialog__spinner account-dialog__spinner--large" aria-hidden="true" />
      <p class="account-dialog__state-hint">{{ $t("account.loadingHint") }}</p>
    </div>

    <div v-else-if="!atprotoReady" class="account-dialog__state" role="alert">
      <span class="account-dialog__state-icon" aria-hidden="true">
        <MsIcon name="error" :size="24" />
      </span>
      <p class="account-dialog__state-hint">{{ $t("account.initFailedHint") }}</p>
      <p class="account-dialog__state-reason">{{ atprotoError }}</p>
      <UiButton variant="primary" icon="refresh" @click="retryAtproto">
        {{ $t("account.retry") }}
      </UiButton>
    </div>

    <div
      v-else-if="effectiveView === 'signin'"
      ref="dialogBody"
      class="account-dialog__view account-dialog__view--auth"
    >
      <form class="account-dialog__form" @submit.prevent="startSignIn">
        <div class="account-dialog__field">
          <label class="visually-hidden" for="account-handle">
            {{ $t("account.handle") }}
          </label>
          <ActorTypeahead
            id="account-handle"
            v-model="identifier"
            size="large"
            :label="$t('account.handle')"
            :placeholder="$t('account.handlePlaceholder')"
            autocomplete="username"
            autocapitalize="none"
            spellcheck="false"
            :disabled="busy || !atprotoReady"
            @select="pickSuggestion"
          />
        </div>

        <UiButton
          type="submit"
          variant="primary"
          size="large"
          class="account-dialog__wide"
          :disabled="busy || !atprotoReady || !identifier.trim()"
        >
          {{ $t("account.logIn") }}
        </UiButton>
      </form>

      <p v-if="error" class="account-dialog__error" role="alert">
        <MsIcon name="error" :size="18" />
        <span>
          {{ error }}
          <button
            v-if="unknownHandle"
            type="button"
            class="account-dialog__link"
            @click="openCreate"
          >
            {{ $t("account.createAccount") }}
          </button>
        </span>
      </p>

      <div class="account-dialog__divider">
        <span>{{ $t("account.orLogInWith") }}</span>
      </div>

      <div class="account-dialog__providers">
        <button
          v-for="provider in LOGIN_PROVIDERS"
          :key="provider.id"
          type="button"
          class="account-dialog__provider"
          :aria-label="$t('account.logInWith', { provider: provider.name })"
          :disabled="busy || !atprotoReady"
          @click="startProviderSignIn(provider)"
        >
          <AccountProviderIcon :provider="provider.id" />
          <span>{{ provider.name }}</span>
        </button>
      </div>

      <p class="account-dialog__footer">
        {{ $t("account.newHere") }}
        <button type="button" class="account-dialog__link" @click="openCreate">
          {{ $t("account.createAccount") }}
        </button>
      </p>
    </div>

    <div
      v-else-if="effectiveView === 'create'"
      ref="dialogBody"
      class="account-dialog__view account-dialog__view--auth"
    >
      <p class="account-dialog__intro">
        {{ $t("account.createIntro") }}
      </p>

      <div class="account-dialog__signup-list">
        <button
          v-for="provider in SIGNUP_PROVIDERS"
          :key="provider.id"
          type="button"
          class="account-dialog__signup"
          :aria-busy="busyProvider === provider.id || undefined"
          :disabled="busy || !atprotoReady"
          @click="createWithProvider(provider)"
        >
          <AccountProviderIcon :provider="provider.id" />
          <span class="account-dialog__signup-copy">
            <span class="account-dialog__signup-name">{{ provider.name }}</span>
            <span class="account-dialog__signup-note">{{ $t(provider.aboutKey) }}</span>
          </span>
          <span
            v-if="busyProvider === provider.id"
            class="account-dialog__spinner account-dialog__spinner--small"
            aria-hidden="true"
          />
        </button>
      </div>

      <p v-if="error" class="account-dialog__error" role="alert">
        <MsIcon name="error" :size="18" />
        <span>{{ error }}</span>
      </p>

      <p class="account-dialog__more-providers">
        {{ $t("account.moreProviders") }}
        <button
          type="button"
          class="account-dialog__link"
          @click="openExternal(ACCOUNT_PROVIDER_DIRECTORY_URL)"
        >
          {{ $t("account.moreProvidersLink") }}
        </button>
      </p>

      <p class="account-dialog__footer">
        {{ $t("account.alreadyHaveAccount") }}
        <button type="button" class="account-dialog__link" @click="openSignIn">
          {{ $t("account.logIn") }}
        </button>
      </p>
    </div>

    <div
      v-else-if="effectiveView === 'permissions'"
      ref="dialogBody"
      class="account-dialog__view account-dialog__view--auth"
    >
      <p class="account-dialog__intro">
        {{
          $t(editingPermissions ? "account.permissionsEditIntro" : "account.permissionsIntro", {
            handle: permissionsTarget,
          })
        }}
      </p>

      <ul class="account-dialog__scopes">
        <li
          v-for="group in ACCOUNT_SCOPE_GROUPS"
          :key="group.id"
          class="account-dialog__scope-item"
          :class="{
            'account-dialog__scope-item--off': !isGroupSelected(group.id),
            'account-dialog__scope-item--blocked': isGroupBlocked(group),
          }"
        >
          <div class="account-dialog__scope-head">
            <UiCheckbox
              class="account-dialog__scope-check"
              :model-value="isGroupSelected(group.id)"
              :aria-label="$t(group.titleKey)"
              :disabled="busy || group.required || isGroupBlocked(group)"
              @update:model-value="(value) => setGroupSelected(group.id, value)"
            />
            <button
              type="button"
              class="account-dialog__scope-label"
              :aria-expanded="expandedScopes.has(group.id)"
              :aria-controls="`account-scope-${group.id}`"
              @click="toggleScopeDetails(group.id)"
            >
              <span class="account-dialog__scope-label-row">
                <span class="account-dialog__scope-heading">
                  <span class="account-dialog__scope-title">{{ $t(group.titleKey) }}</span>
                  <span v-if="group.required" class="account-dialog__scope-tag">
                    {{ $t("account.scopeRequired") }}
                  </span>
                  <span v-else-if="isGroupBlocked(group)" class="account-dialog__scope-tag">
                    {{ $t("account.scopeRequiresSync") }}
                  </span>
                </span>
                <MsIcon
                  class="account-dialog__scope-chevron"
                  :class="{ 'account-dialog__scope-chevron--open': expandedScopes.has(group.id) }"
                  name="keyboard_arrow_down"
                  :size="18"
                />
              </span>
              <span class="account-dialog__scope-body">{{ $t(group.bodyKey) }}</span>
            </button>
          </div>
          <div
            v-if="expandedScopes.has(group.id)"
            :id="`account-scope-${group.id}`"
            class="account-dialog__scope-detail"
          >
            <ul class="account-dialog__scope-scopes">
              <li v-for="scope in group.scopes" :key="scope">
                <code>{{ scope }}</code>
              </li>
            </ul>
          </div>
        </li>
      </ul>

      <p class="account-dialog__hint">{{ $t("account.permissionsSelected") }}</p>

      <p v-if="error" class="account-dialog__error" role="alert">{{ error }}</p>

      <div class="account-dialog__actions">
        <UiButton variant="plain" @click="backFromPermissions">
          {{ $t("account.back") }}
        </UiButton>
        <UiButton
          variant="primary"
          :disabled="busy"
          :aria-busy="busy || undefined"
          @click="authorize"
        >
          <span
            v-if="busy"
            class="account-dialog__spinner account-dialog__spinner--small"
            aria-hidden="true"
          />
          {{
            busy
              ? $t("account.authorizing")
              : editingPermissions
                ? $t("account.updatePermissions")
                : $t("account.authorize")
          }}
        </UiButton>
      </div>

      <!-- <p class="account-dialog__footer">
        <button type="button" class="account-dialog__link" @click="openData">
          {{ $t("account.whatWrites") }}
        </button>
      </p> -->
    </div>

    <div v-else-if="effectiveView === 'accounts'" ref="dialogBody" class="account-dialog__view">
      <div class="account-dialog__active">
        <img v-if="activeAvatar" class="account-dialog__avatar" :src="activeAvatar" alt="" />
        <MsIcon
          v-else
          class="account-dialog__avatar account-dialog__avatar--placeholder"
          name="account_circle"
          :size="48"
        />
        <div class="account-dialog__active-copy">
          <span class="account-dialog__active-name">{{ activeName }}</span>
          <span v-if="activeHandle" class="account-dialog__handle">@{{ activeHandle }}</span>
          <span class="account-dialog__did">{{ atprotoStatus.did }}</span>
        </div>
        <UiIconButton
          :icon="signingOut ? undefined : 'logout'"
          variant="ghost"
          danger
          :size="20"
          :label="signingOut ? $t('account.signingOut') : $t('account.signOut')"
          :disabled="signingOut || Boolean(switching) || removing"
          @click="signOut"
        >
          <span
            v-if="signingOut"
            class="account-dialog__spinner account-dialog__spinner--small"
            aria-hidden="true"
          />
        </UiIconButton>
      </div>

      <section class="account-dialog__panel">
        <div class="account-dialog__panel-head">
          <div class="account-dialog__panel-title-group">
            <!-- <span class="account-dialog__panel-icon">
              <MsIcon name="sync" :size="16" />
            </span> -->
            <h3 class="account-dialog__panel-title">{{ $t("settings.tabSync") }}</h3>
          </div>
          <UiBadge v-if="sharedRole" tone="accent">{{ sharedRoleLabel }}</UiBadge>
        </div>

        <SyncStatus plain />

        <p v-if="atprotoStatus.readOnly" class="account-dialog__warning">
          <MsIcon name="lock" :size="18" />
          <span>{{ $t("settings.syncReadOnly") }}</span>
        </p>

        <UiButton icon="settings" class="account-dialog__wide" @click="openSyncSettings">
          {{ $t("account.syncSettings") }}
        </UiButton>
      </section>

      <section class="account-dialog__panel">
        <div class="account-dialog__panel-head">
          <div class="account-dialog__panel-title-group">
            <!-- <span class="account-dialog__panel-icon">
              <MsIcon name="verified_user" :size="16" />
            </span> -->
            <h3 class="account-dialog__panel-title">{{ $t("account.permissionsTitle") }}</h3>
          </div>
        </div>

        <ul class="account-dialog__granted">
          <li
            v-for="group in grantedGroupEntries"
            :key="group.id"
            class="account-dialog__granted-item"
          >
            <span class="account-dialog__granted-icon">
              <MsIcon :name="group.icon" :size="16" />
            </span>
            <span>{{ $t(group.titleKey) }}</span>
          </li>
        </ul>

        <UiButton icon="verified_user" class="account-dialog__wide" @click="openPermissionsEdit">
          {{ $t("account.managePermissions") }}
        </UiButton>
      </section>

      <div class="account-dialog__footer-actions">
        <UiButton icon="person" @click="openProfile">
          {{ $t("account.viewProfile") }}
        </UiButton>
        <UiButton icon="switch_account" @click="openSwitchAccounts">
          {{ $t("account.switchAccount") }}
        </UiButton>
      </div>
    </div>

    <div v-else-if="effectiveView === 'switch'" ref="dialogBody" class="account-dialog__view">
      <!-- <p class="account-dialog__intro">{{ $t("account.switchHint") }}</p> -->

      <ul v-if="listedAccounts.length" class="account-dialog__accounts">
        <li
          v-for="account in listedAccounts"
          :key="account.did"
          class="account-dialog__account"
          :class="{
            'account-dialog__account--active': account.did === atprotoStatus.did,
            'account-dialog__account--busy': switching === account.did,
          }"
        >
          <button
            type="button"
            class="account-dialog__account-pick"
            :disabled="
              account.did === atprotoStatus.did || Boolean(switching) || signingOut || removing
            "
            :aria-current="account.did === atprotoStatus.did ? 'true' : undefined"
            :aria-busy="switching === account.did || undefined"
            @click="switchAccount(account.did)"
          >
            <img
              v-if="account.avatar"
              class="account-dialog__account-avatar"
              :src="account.avatar"
              alt=""
            />
            <MsIcon
              v-else
              class="account-dialog__account-avatar account-dialog__account-avatar--placeholder"
              name="account_circle"
              :size="32"
            />
            <span class="account-dialog__account-copy">
              <span class="account-dialog__account-name">{{ accountName(account) }}</span>
              <span class="account-dialog__account-meta">
                <span v-if="account.handle" class="account-dialog__handle"
                  >@{{ account.handle }}</span
                >
                <span class="account-dialog__did">{{ shortDid(account.did) }}</span>
              </span>
              <span class="account-dialog__account-used">
                {{ $t("account.lastUsed", { time: ago(account.lastUsedAt) }) }}
              </span>
            </span>
            <span class="account-dialog__account-state">
              <UiBadge v-if="account.did === atprotoStatus.did" tone="accent">
                {{ $t("settings.syncCurrent") }}
              </UiBadge>
              <span v-else-if="switching === account.did" class="account-dialog__account-busy">
                <span
                  class="account-dialog__spinner account-dialog__spinner--small"
                  aria-hidden="true"
                />
                {{ $t("account.switching") }}
              </span>
              <MsIcon v-else name="chevron_right" :size="18" />
            </span>
          </button>
          <UiIconButton
            v-if="account.did !== atprotoStatus.did"
            icon="person_remove"
            variant="ghost"
            danger
            :size="18"
            :label="`${$t('account.remove')} ${accountName(account)}`"
            :disabled="Boolean(switching) || signingOut || removing"
            @click="askRemoveAccount(account)"
          />
        </li>
      </ul>

      <div v-if="removeTarget" class="account-dialog__inline-confirm" role="alertdialog">
        <p class="account-dialog__hint">
          {{ $t("account.removeConfirm", { name: accountName(removeTarget) }) }}
        </p>
        <div class="account-dialog__actions">
          <UiButton variant="plain" :disabled="removing" @click="removeTarget = null">
            {{ $t("common.cancel") }}
          </UiButton>
          <UiButton
            variant="danger"
            :disabled="removing"
            :aria-busy="removing || undefined"
            @click="confirmRemoveAccount"
          >
            <span
              v-if="removing"
              class="account-dialog__spinner account-dialog__spinner--small"
              aria-hidden="true"
            />
            {{ removing ? $t("account.removing") : $t("account.remove") }}
          </UiButton>
        </div>
      </div>

      <p v-if="accountError" class="account-dialog__error" role="alert">{{ accountError }}</p>

      <div class="account-dialog__actions">
        <UiButton
          variant="plain"
          :disabled="Boolean(switching) || signingOut || removing"
          @click="backToAccounts"
        >
          {{ $t("account.back") }}
        </UiButton>
        <UiButton
          variant="primary"
          icon="add"
          :disabled="Boolean(switching) || signingOut || removing"
          @click="openSignIn"
        >
          {{ $t("account.addAccount") }}
        </UiButton>
      </div>
    </div>

    <div v-else ref="dialogBody" class="account-dialog__view">
      <AccountDataLabel
        :signed-in="atprotoStatus.signedIn"
        :busy="installBusy"
        :can-delete-install="canDeleteInstall"
        @delete-install="deleteInstallRecord"
      />
      <div class="account-dialog__actions">
        <UiButton variant="plain" @click="closeData">
          {{ $t("account.back") }}
        </UiButton>
      </div>
    </div>
  </UiDialog>
</template>

<style>
.dialog.account-dialog {
  scrollbar-gutter: stable;
  inline-size: min(560px, calc(100vi - var(--space-8)));
  max-block-size: calc(100dvb - var(--space-12) - var(--safe-top) - var(--safe-bottom));
}

.dialog.account-dialog--compact {
  inline-size: min(420px, calc(100vi - var(--space-8)));
  padding: var(--space-6);
}

.dialog.account-dialog--compact .dialog__title {
  /* margin-bottom: 0; */
  padding-block: 0;
  padding-inline: var(--space-6);

  font-size: var(--text-xl);
  line-height: var(--leading-tight);
  text-align: center;
}

.account-dialog__state {
  display: block flex;
  flex-direction: column;
  gap: var(--space-3);
  align-items: center;
  justify-content: center;

  min-block-size: 11rem;
  padding-block: var(--space-4);
  padding-inline: var(--space-2);

  text-align: center;
}

.account-dialog__state-icon {
  display: block grid;
  place-items: center;

  inline-size: 2.75rem;
  block-size: 2.75rem;
  border-radius: 50%;

  color: var(--color-danger);

  background: var(--color-danger-soft);
}

.account-dialog__state-hint {
  max-inline-size: 22rem;
  margin: 0;

  font-size: var(--text-sm);
  line-height: var(--leading-normal);
  color: var(--color-text-secondary);
}

.account-dialog__state-reason {
  max-inline-size: 100%;
  margin: 0;
  padding: var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);

  font-family: var(--font-mono);
  font-size: var(--text-xs);
  line-height: var(--leading-snug);
  color: var(--color-text-secondary);
  overflow-wrap: anywhere;

  background: var(--color-surface-2);
}

.account-dialog__spinner {
  flex: none;

  inline-size: 1rem;
  block-size: 1rem;
  border: 2px solid currentcolor;
  border-inline-end-color: transparent;
  border-radius: 50%;

  color: var(--color-accent);

  animation: account-dialog-spin 0.7s linear infinite;
}

.account-dialog__spinner--large {
  inline-size: 1.75rem;
  block-size: 1.75rem;
  border-width: 2.5px;
}

.account-dialog__spinner--small {
  inline-size: 0.85rem;
  block-size: 0.85rem;
  border-width: 1.5px;
}

.button .account-dialog__spinner {
  color: inherit;
}

@keyframes account-dialog-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .account-dialog__spinner {
    animation-duration: 1.8s;
  }
}

.account-dialog__view {
  display: block flex;
  flex-direction: column;
  gap: var(--space-3);
}

.account-dialog__view--auth {
  gap: var(--space-4);
}

.account-dialog__intro,
.account-dialog__hint,
.account-dialog__bio {
  margin: 0;
  font-size: var(--text-sm);
  line-height: var(--leading-normal);
  color: var(--color-text-secondary);
}

.account-dialog__intro {
  text-align: center;
}

.account-dialog__wide {
  justify-content: center;
  inline-size: 100%;
}

.account-dialog__form {
  display: block flex;
  flex-direction: column;
  gap: var(--space-3);
}

.account-dialog__field {
  display: block flex;
  flex-direction: column;
  gap: var(--space-1-5);
}

.account-dialog__field .ui-text-field--large {
  block-size: calc(var(--control-lg) + var(--space-1));
}

.account-dialog__error {
  display: block flex;
  gap: var(--space-2);
  align-items: flex-start;

  margin: 0;
  padding: var(--space-2);
  border-radius: var(--radius-sm);

  font-size: var(--text-sm);
  color: var(--color-danger);
  overflow-wrap: anywhere;

  background: var(--color-danger-soft);
}

.account-dialog__error .ms-icon {
  flex: none;
  margin-block-start: 0.1rem;
}

.account-dialog__divider {
  display: block flex;
  gap: var(--space-3);
  align-items: center;

  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}

.account-dialog__divider::before,
.account-dialog__divider::after {
  content: "";
  flex: 1;
  block-size: 1px;
  background: var(--color-border-strong);
}

.account-dialog__providers {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  justify-content: center;
}

.account-dialog__provider {
  cursor: pointer;

  display: block flex;
  flex-direction: column;
  gap: var(--space-1);
  align-items: center;
  justify-content: center;

  inline-size: calc((100% - var(--space-4)) / 3);
  min-block-size: calc(var(--control-lg) + var(--space-3));
  padding-block: var(--space-2);
  padding-inline: var(--space-1);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);

  font: inherit;
  font-size: var(--text-xs);
  font-weight: 500;
  color: var(--color-text-secondary);

  background: var(--color-surface);

  transition:
    background var(--motion-fast),
    border-color var(--motion-fast),
    color var(--motion-fast);
}

.account-dialog__provider:hover:not(:disabled) {
  border-color: var(--color-border-strong);
  color: var(--color-text);
  background: var(--color-surface-2);
}

.account-dialog__provider:disabled,
.account-dialog__signup:disabled {
  cursor: default;
  opacity: 0.55;
}

.account-dialog__signup-list {
  display: block flex;
  flex-direction: column;
  gap: var(--space-2);
}

.account-dialog__signup {
  cursor: pointer;

  display: block flex;
  gap: var(--space-3);
  align-items: center;

  inline-size: 100%;
  padding: var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);

  font: inherit;
  color: var(--color-text-secondary);
  text-align: start;

  background: var(--color-surface);

  transition:
    background var(--motion-fast),
    border-color var(--motion-fast);
}

.account-dialog__signup:hover:not(:disabled) {
  border-color: var(--color-border-strong);
  background: var(--color-surface-2);
}

.account-dialog__signup-copy {
  display: block flex;
  flex: 1;
  flex-direction: column;
  gap: var(--space-0-5);

  min-inline-size: 0;
}

.account-dialog__signup-name {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--color-text);
}

.account-dialog__signup-note {
  font-size: var(--text-sm);
  line-height: var(--leading-snug);
  color: var(--color-text-secondary);
}

.account-dialog__more-providers,
.account-dialog__footer {
  margin: 0;

  font-size: var(--text-sm);
  line-height: var(--leading-normal);
  color: var(--color-text-secondary);
  text-align: center;
}

.account-dialog__more-providers {
  font-size: var(--text-xs);
}

.account-dialog__link {
  cursor: pointer;

  padding: 0;
  border: 0;

  font: inherit;
  color: var(--color-accent);
  text-align: start;

  background: transparent;
}

.account-dialog__link:hover {
  text-decoration: underline;
}

.account-dialog__actions {
  display: block flex;
  gap: var(--space-2);
  align-items: center;
  justify-content: space-between;
}

.account-dialog__actions--start {
  flex-wrap: wrap;
  justify-content: flex-start;
}

.account-dialog__scopes {
  overflow: hidden;
  display: block flex;
  flex-direction: column;

  margin: 0;
  padding: 0;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);

  list-style: none;

  background: var(--color-surface-2);
}

.account-dialog__scope-item {
  --scope-indent: calc(var(--space-3) + var(--space-2) + 1.15rem * var(--ui-size));

  transition: background var(--motion-fast);
}

.account-dialog__scope-item:has(.account-dialog__scope-head:hover) {
  background: var(--color-surface-3);
}

.account-dialog__scope-item + .account-dialog__scope-item {
  border-block-start: 1px solid var(--color-border);
}

.account-dialog__scope-head {
  display: block flex;
  align-items: flex-start;
}

.account-dialog__scope-check {
  flex: none;
  padding: var(--space-3);
  font-size: var(--text-sm);
}

.account-dialog__scope-check.ui-checkbox--disabled {
  cursor: default;
  opacity: 1;
}

.account-dialog__scope-item--blocked .account-dialog__scope-head {
  opacity: 0.55;
}

.account-dialog__scope-label {
  cursor: pointer;

  display: block flex;
  flex: 1;
  flex-direction: column;

  min-inline-size: 0;
  padding-block: 0;
  padding-inline: 0 var(--space-2-5);
  border: 0;

  font: inherit;
  color: inherit;
  text-align: start;

  background: transparent;
}

.account-dialog__scope-label:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: -2px;
}

.account-dialog__scope-label-row {
  display: block flex;
  gap: var(--space-2);
  align-items: center;

  inline-size: 100%;
  padding-block: var(--space-2-5) var(--space-1);
  padding-inline: 0;
}

.account-dialog__scope-heading {
  display: block flex;
  flex: 1;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;

  min-inline-size: 0;
}

.account-dialog__scope-title {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--color-text);
}

.account-dialog__scope-item--off .account-dialog__scope-title {
  color: var(--color-text-secondary);
}

.account-dialog__scope-tag {
  padding-block: 1px;
  padding-inline: var(--space-1-5);
  border-radius: var(--radius-full);

  font-size: var(--text-2xs);
  font-weight: 500;
  color: var(--color-text-secondary);

  background: var(--color-surface-3);
}

.account-dialog__scope-chevron {
  flex: none;
  color: var(--color-text-secondary);
  transition: transform var(--motion-fast) var(--ease-out);
}

.account-dialog__scope-label:hover .account-dialog__scope-chevron {
  color: var(--color-text);
}

.account-dialog__scope-chevron--open {
  transform: rotate(180deg);
}

.account-dialog__scope-detail {
  display: block flex;
  flex-direction: column;
  gap: var(--space-2);

  padding-block: 0 var(--space-3);
  padding-inline: var(--scope-indent) var(--space-3);
}

.account-dialog__scope-body {
  display: block flow;

  margin: 0;
  padding-block: 0 var(--space-2-5);
  padding-inline: 0;

  font-size: var(--text-sm);
  line-height: var(--leading-normal);
  color: var(--color-text-secondary);
}

.account-dialog__scope-scopes {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-1);

  margin: 0;
  padding: 0;

  list-style: none;
}

.account-dialog__scope-scopes li {
  display: block flex;
  align-items: center;

  padding-block: var(--space-0-5);
  padding-inline: var(--space-1-5);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);

  background: var(--color-surface-3);
}

.account-dialog__scope-scopes code {
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
  overflow-wrap: anywhere;
}

.account-dialog__active {
  display: block flex;
  gap: var(--space-3);
  align-items: center;

  padding: var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);

  background: var(--color-surface-2);
}

.account-dialog__avatar {
  flex: none;

  inline-size: 48px;
  block-size: 48px;
  border-radius: 50%;

  object-fit: cover;
}

.account-dialog__avatar--placeholder {
  color: var(--color-text-secondary);
}

.account-dialog__active-copy {
  display: block flex;
  flex: 1;
  flex-direction: column;
  min-inline-size: 0;
}

.account-dialog__active-name {
  font-size: var(--text-md);
  font-weight: 600;
  color: var(--color-text);
}

.account-dialog__handle {
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}

.account-dialog__did {
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
  overflow-wrap: anywhere;
}

.account-dialog__bio {
  font-size: var(--text-sm);
}

.account-dialog__panel {
  display: block flex;
  flex-direction: column;
  gap: var(--space-3);

  padding: var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);

  background: var(--color-surface-2);
}

.account-dialog__panel-head {
  display: block flex;
  gap: var(--space-2);
  align-items: center;
  justify-content: space-between;

  /* min-height: var(--control-sm); */
}

.account-dialog__panel-title-group {
  display: block flex;
  gap: var(--space-2);
  align-items: center;
  min-inline-size: 0;
}

.account-dialog__panel-icon,
.account-dialog__granted-icon {
  display: block grid;
  flex: none;
  place-items: center;

  border-radius: var(--radius-full);

  color: var(--color-accent);

  background: var(--color-accent-soft);
}

.account-dialog__panel-icon {
  inline-size: 1.75rem;
  block-size: 1.75rem;
}

.account-dialog__panel-title {
  margin: 0;
  font-size: var(--text-md);
  font-weight: 600;
  color: var(--color-text);
}

.account-dialog__granted {
  display: block grid;
  grid-template-columns: repeat(auto-fit, minmax(9.5rem, 1fr));
  gap: var(--space-2) var(--space-3);

  margin: 0;
  padding: 0;

  list-style: none;
}

.account-dialog__granted-item {
  display: block flex;
  gap: var(--space-2);
  align-items: center;

  min-inline-size: 0;

  font-size: var(--text-sm);
  color: var(--color-text);
}

.account-dialog__granted-icon {
  inline-size: 1.5rem;
  block-size: 1.5rem;
}

.account-dialog__footer-actions {
  display: block grid;
  grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr));
  gap: var(--space-2);
}

.account-dialog__footer-actions .button {
  inline-size: 100%;
}

.account-dialog__warning {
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

.account-dialog__warning .ms-icon {
  flex: none;
  margin-block-start: 0.1rem;
}

.account-dialog__inline-confirm {
  display: block flex;
  flex-direction: column;
  gap: var(--space-2);

  padding: var(--space-3);
  border: 1px solid var(--color-danger);
  border-radius: var(--radius-md);

  background: var(--color-danger-soft);
}

.account-dialog__accounts {
  display: block flex;
  flex-direction: column;
  gap: var(--space-2);

  margin: 0;
  padding: 0;

  list-style: none;
}

.account-dialog__account {
  display: block flex;
  gap: var(--space-1);
  align-items: center;

  padding: var(--space-1-5);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);

  background: var(--color-surface-2);

  transition:
    background var(--motion-fast),
    border-color var(--motion-fast);
}

.account-dialog__account--active {
  border-color: color-mix(in srgb, var(--color-accent) 35%, var(--color-border));
  background: var(--color-accent-soft);
}

.account-dialog__account--busy {
  border-color: color-mix(in srgb, var(--color-accent) 35%, var(--color-border));
}

.account-dialog__account-pick {
  cursor: pointer;

  display: block flex;
  flex: 1;
  gap: var(--space-2);
  align-items: center;

  min-inline-size: 0;
  padding: var(--space-1-5);
  border: 0;
  border-radius: var(--radius-sm);

  font: inherit;
  color: inherit;
  text-align: start;

  background: transparent;
}

.account-dialog__account-pick:hover:not(:disabled) {
  background: var(--color-surface-3);
}

.account-dialog__account--active .account-dialog__account-pick {
  cursor: default;
}

.account-dialog__account-pick:focus-visible {
  outline: 2px solid var(--color-accent);
  outline-offset: -2px;
}

.account-dialog__account-pick:disabled {
  cursor: default;
}

.account-dialog__account-avatar {
  flex: none;

  inline-size: 36px;
  block-size: 36px;
  border-radius: 50%;

  object-fit: cover;
}

.account-dialog__account-avatar--placeholder {
  color: var(--color-text-secondary);
}

.account-dialog__account-copy {
  display: block flex;
  flex: 1;
  flex-direction: column;
  min-inline-size: 0;
}

.account-dialog__account-name {
  font-size: var(--text-sm);
  font-weight: 600;
}

.account-dialog__account-meta {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-2);
  font-size: var(--text-xs);
}

.account-dialog__account-used {
  margin-block-start: var(--space-0-5);
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
}

.account-dialog__account-state {
  display: inline flex;
  flex: none;
  align-items: center;
  justify-content: flex-end;

  min-inline-size: 1.5rem;

  color: var(--color-text-secondary);
}

.account-dialog__account-busy {
  display: inline flex;
  gap: var(--space-1);
  align-items: center;

  font-size: var(--text-xs);
  color: var(--color-text-secondary);
  white-space: nowrap;
}

@media (width <= 40rem) {
  .dialog.account-dialog {
    inline-size: calc(100vi - var(--space-4));
    max-block-size: calc(100dvb - var(--space-8) - var(--safe-top) - var(--safe-bottom));
  }

  .dialog.account-dialog--compact {
    padding: var(--space-5);
  }

  .account-dialog__actions {
    flex-wrap: wrap;
  }
}
</style>
