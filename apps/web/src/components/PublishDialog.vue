<script setup lang="ts">
import type { WorkspaceStore } from "@typbase/storage";

import { pushToast } from "~/composables/toasts";
import { grantedScopeGroups, scopesForGroups } from "~/lib/accountScopes";
import { postPath } from "~/lib/publicPost";
import { publishPage, unpublishPage } from "~/lib/publish";

const props = defineProps<{
  pageId: string;
  store: WorkspaceStore;
}>();

const open = defineModel<boolean>("open", { default: false });

const { t, locale } = useI18n();
const { atproto, atprotoStatus } = useWorkspace();

const busy = ref(false);
const granting = ref(false);
const error = ref("");
const copied = ref(false);
const confirmOpen = ref(false);
const canPublish = computed(
  () =>
    atprotoStatus.value.signedIn &&
    grantedScopeGroups(atprotoStatus.value.scopes).includes("pages"),
);

const meta = useWorkspaceValue(
  () => props.store,
  ["pages"],
  (store) => store.getPage(props.pageId),
);

const langs = ref<string[]>([]);
const tags = ref<string[]>([]);
const includePdf = ref(false);

/** Options start from the page metadata, then workspace defaults. */
function syncOptions(): void {
  const defaults = props.store.getPublishSettings();
  const page = props.store.getPage(props.pageId);
  langs.value = page?.lang ? [page.lang] : [...defaults.langs];
  tags.value = page?.tags.length ? [...page.tags] : [...defaults.tags];
  includePdf.value = defaults.includePdf;
}

function formatPublished(timestamp: number): string {
  return new Intl.DateTimeFormat(locale.value).format(new Date(timestamp));
}

async function onPublish() {
  if (!atproto.value || busy.value || !canPublish.value) return;

  busy.value = true;
  error.value = "";
  try {
    await publishPage(props.store, atproto.value, props.pageId, {
      langs: langs.value,
      tags: tags.value,
      includePdf: includePdf.value,
    });
    open.value = false;
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busy.value = false;
  }
}

async function grantPageScope(): Promise<void> {
  if (!atproto.value || granting.value) return;

  granting.value = true;
  error.value = "";
  try {
    await atproto.value.ensureScopes(scopesForGroups(["pages"]));
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    granting.value = false;
  }
}

async function copyLink() {
  const service = atproto.value;
  const did = service?.status.did;
  const uri =
    service && did ? `${service.appUrl}${postPath(did, props.pageId)}` : meta.value?.publishUri;
  if (!uri) return;

  try {
    await navigator.clipboard.writeText(uri);
  } catch {
    // Clipboard API is missing outside secure contexts, so the textarea trick
    // still works in the Tauri webview.
    const area = document.createElement("textarea");
    area.value = uri;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.append(area);
    area.select();
    document.execCommand("copy");
    area.remove();
  }

  copied.value = true;
  setTimeout(() => (copied.value = false), 1500);
}

function askUnpublish() {
  open.value = false;
  confirmOpen.value = true;
}

async function onUnpublish() {
  if (!atproto.value || busy.value || !canPublish.value) return;

  busy.value = true;
  error.value = "";
  try {
    await unpublishPage(props.store, atproto.value, props.pageId);
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busy.value = false;
  }
}

function saveDefaults(): void {
  props.store.updateSettings({
    publish: {
      langs: langs.value,
      tags: tags.value,
      includePdf: includePdf.value,
    },
  });
  pushToast({ titleKey: "save.saved", variant: "ok", duration: 1800 });
}

watch(open, (value) => {
  if (!value) {
    copied.value = false;

    return;
  }

  error.value = "";
  copied.value = false;
  syncOptions();
});

watch(
  () => props.pageId,
  () => {
    open.value = false;
    error.value = "";
    copied.value = false;
    syncOptions();
  },
);
</script>

<template>
  <UiDialog
    v-model:open="open"
    class="publish-dialog"
    :title="t('pageView.publish')"
    :description="t('pageView.publishHint')"
  >
    <div v-if="meta?.publishedAt" class="publish__status">
      <MsIcon name="public" :size="20" />
      <span>
        {{ t("pageView.publishedStatus", { date: formatPublished(meta.publishedAt) }) }}
      </span>
    </div>

    <div class="publish__options">
      <p class="publish__section-title">{{ t("pageView.publishOptions") }}</p>
      <div class="publish__field">
        <span>{{ t("settings.langs") }}</span>
        <UiTagsInput
          v-model="langs"
          :label="t('settings.langs')"
          placeholder="en, de"
          :disabled="busy"
        />
      </div>
      <div class="publish__field">
        <span>{{ t("settings.tags") }}</span>
        <UiTagsInput
          v-model="tags"
          :label="t('settings.tags')"
          :placeholder="t('settings.tags')"
          :disabled="busy"
        />
      </div>
      <div class="publish__options-footer">
        <UiCheckbox
          :model-value="includePdf"
          :label="t('settings.includePdf')"
          :disabled="busy"
          @update:model-value="includePdf = $event"
        />
        <UiButton size="small" variant="ghost" :disabled="busy" @click="saveDefaults">
          {{ t("pageView.saveDefaults") }}
        </UiButton>
      </div>
    </div>

    <div v-if="atprotoStatus.signedIn && !canPublish" class="publish__scope">
      <span>{{ t("pageView.publishScopeMissing") }}</span>
      <UiButton variant="plain" :disabled="granting || busy" @click="grantPageScope">
        {{ t("pageView.grantPublishScope") }}
      </UiButton>
    </div>

    <p v-if="error" class="publish__error" role="alert">
      <MsIcon name="error" :size="20" />
      <span>{{ error }}</span>
    </p>

    <div class="dialog__actions publish-dialog__actions">
      <UiButton v-if="meta?.publishedAt" variant="ghost" :disabled="busy" @click="copyLink">
        <MsIcon :name="copied ? 'check' : 'content_copy'" :size="20" />
        {{ copied ? t("common.copied") : t("pageView.copyLink") }}
      </UiButton>
      <UiButton
        v-if="meta?.publishedAt"
        variant="danger"
        :disabled="busy || !atproto || !canPublish"
        @click="askUnpublish"
      >
        {{ t("pageView.unpublish") }}
      </UiButton>
      <UiButton variant="primary" :disabled="busy || !atproto || !canPublish" @click="onPublish">
        {{
          busy
            ? t("pageView.publishWorking")
            : meta?.publishedAt
              ? t("pageView.republish")
              : t("pageView.publishToAtproto")
        }}
      </UiButton>
    </div>
  </UiDialog>

  <UiConfirmDialog
    v-model:open="confirmOpen"
    :title="t('pageView.unpublish')"
    :description="t('pageView.publishConfirm')"
    :confirm-label="t('pageView.unpublish')"
    @confirm="onUnpublish"
  />
</template>

<style>
/* Wide enough for the tag fields without filling a phone screen. */
.dialog.publish-dialog {
  inline-size: min(30rem, calc(100vi - var(--space-8)));
}

.publish__options {
  display: block flex;
  flex-direction: column;
  gap: var(--space-2);
}

.publish__scope {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
  justify-content: space-between;

  padding-block: var(--space-2);
  padding-inline: var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);

  font-size: var(--text-sm);
  color: var(--color-text-secondary);

  background: var(--color-surface-2);
}

.publish__section-title {
  margin: 0;

  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--color-text-secondary);
  text-transform: uppercase;
  letter-spacing: 0.06em;
}

.publish__field {
  display: block flex;
  flex-direction: column;
  gap: var(--space-1);
  font-size: var(--text-sm);
}

.publish__options-footer {
  display: block flex;
  gap: var(--space-2);
  align-items: center;
  justify-content: space-between;
}

.publish-dialog__actions {
  flex-wrap: wrap;
}

/* Published state, above the options. */
.publish__status {
  display: block flex;
  gap: var(--space-2);
  align-items: center;

  margin-block-end: var(--space-3);
  padding: var(--space-2);
  border-radius: var(--radius-sm);

  font-size: var(--text-sm);
  color: var(--color-text-secondary);

  background: var(--color-surface-2);
}

.publish__status .ms-icon {
  flex: none;
  color: var(--color-accent);
}

/* Failures belong in the dialog, where the message can wrap. */
.publish__error {
  display: block flex;
  gap: var(--space-2);
  align-items: flex-start;

  margin-block: var(--space-2) 0;
  margin-inline: 0;
  padding: var(--space-2);
  border-radius: var(--radius-sm);

  font-size: var(--text-sm);
  color: var(--color-danger);
  overflow-wrap: anywhere;

  background: var(--color-danger-soft);
}

.publish__error .ms-icon {
  flex: none;
  margin-block-start: 0.1rem;
}
</style>
