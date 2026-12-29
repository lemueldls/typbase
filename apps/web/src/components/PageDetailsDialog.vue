<script setup lang="ts">
import type { WorkspaceStore } from "@typbase/storage";

import { useWorkspaceValue } from "~/composables/loro";

const props = defineProps<{
  pageId: string;
  store: WorkspaceStore;
}>();

const open = defineModel<boolean>("open", { default: false });

const { t } = useI18n();
const meta = useWorkspaceValue(
  () => props.store,
  ["pages"],
  (store) => store.getPage(props.pageId),
);

const description = ref("");
const tags = ref<string[]>([]);
const aliases = ref<string[]>([]);
const lang = ref("");
const cover = ref("");
const busy = ref(false);
const error = ref("");

const coverPreview = computed(() => validCoverUrl(cover.value));
const coverInvalid = computed(() => cover.value.trim() !== "" && coverPreview.value === null);

function syncFields(): void {
  const page = meta.value;
  if (!page) return;

  description.value = page.description ?? "";
  tags.value = [...page.tags];
  aliases.value = [...(page.aliases ?? [])];
  lang.value = page.lang ?? "";
  cover.value = page.cover ?? "";
}

watch(
  [open, () => meta.value?.id],
  ([value]) => {
    if (!value) return;

    error.value = "";
    syncFields();
  },
  { immediate: true },
);

watch(
  () => props.pageId,
  () => {
    open.value = false;
    error.value = "";
  },
);

function validCoverUrl(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;

    return url.toString();
  } catch {
    return null;
  }
}

async function submit(): Promise<void> {
  if (busy.value || !meta.value) return;

  const coverUrl = cover.value.trim() ? validCoverUrl(cover.value) : null;
  if (cover.value.trim() && !coverUrl) {
    error.value = t("pageView.detailsCoverInvalid");

    return;
  }

  busy.value = true;
  error.value = "";
  try {
    await props.store.updatePageDetails(props.pageId, {
      description: description.value,
      tags: tags.value,
      aliases: aliases.value,
      lang: lang.value.trim() || null,
      cover: coverUrl,
    });
    open.value = false;
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <UiDialog
    v-model:open="open"
    class="page-details-dialog"
    :title="t('pageView.detailsTitle')"
    :description="t('pageView.detailsHint')"
  >
    <form class="dialog__form" @submit.prevent="submit">
      <label class="dialog__field">
        {{ t("pageView.detailsDescription") }}
        <textarea
          v-model="description"
          class="page-details-dialog__textarea"
          rows="3"
          maxlength="2000"
          :placeholder="t('pageView.detailsDescriptionPlaceholder')"
          :disabled="busy"
        ></textarea>
      </label>

      <div class="dialog__field">
        <span>{{ t("pageView.detailsTags") }}</span>
        <UiTagsInput
          v-model="tags"
          :label="t('pageView.detailsTags')"
          :placeholder="t('pageView.detailsTagsPlaceholder')"
          :disabled="busy"
        />
      </div>

      <div class="dialog__field">
        <span>{{ t("pageView.detailsAliases") }}</span>
        <UiTagsInput
          v-model="aliases"
          :label="t('pageView.detailsAliases')"
          :placeholder="t('pageView.detailsAliasesPlaceholder')"
          :disabled="busy"
        />
      </div>

      <div class="dialog__field">
        <span>{{ t("pageView.detailsLang") }}</span>
        <LanguagePicker
          v-model="lang"
          :label="t('pageView.detailsLang')"
          :placeholder="t('pageView.detailsLangInherit')"
          :inherit-label="t('pageView.detailsLangInherit')"
          :search-placeholder="t('pageView.detailsLangSearch')"
          :disabled="busy"
        />
      </div>

      <label class="dialog__field">
        {{ t("pageView.detailsCover") }}
        <UiTextField
          v-model="cover"
          type="url"
          inputmode="url"
          :aria-label="t('pageView.detailsCover')"
          :placeholder="t('pageView.detailsCoverPlaceholder')"
          maxlength="2048"
          :disabled="busy"
        />
        <span
          class="page-details-dialog__hint"
          :class="{ 'page-details-dialog__hint--error': coverInvalid }"
        >
          {{ coverInvalid ? t("pageView.detailsCoverInvalid") : t("pageView.detailsCoverHint") }}
        </span>
        <img v-if="coverPreview" :src="coverPreview" alt="" class="page-details-dialog__cover" />
      </label>

      <p v-if="error" class="dialog__error" role="alert">{{ error }}</p>

      <div class="dialog__actions">
        <UiButton variant="ghost" :disabled="busy" @click="open = false">
          {{ t("common.cancel") }}
        </UiButton>
        <UiButton variant="primary" type="submit" :disabled="busy || coverInvalid">
          {{ busy ? t("common.working") : t("common.save") }}
        </UiButton>
      </div>
    </form>
  </UiDialog>
</template>

<style>
.page-details-dialog {
  inline-size: min(32rem, calc(100vi - var(--space-8)));
}

.page-details-dialog__textarea {
  resize: block;

  inline-size: 100%;
  min-block-size: 4.5rem;
  padding-block: var(--space-2);
  padding-inline: var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);

  font: inherit;
  font-size: var(--text-md);
  color: var(--color-text);

  background: var(--color-surface);
}

.page-details-dialog__textarea:focus {
  border-color: var(--color-accent);
  outline: none;
  box-shadow: 0 0 0 2px var(--color-focus-ring);
}

.page-details-dialog__hint {
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
}

.page-details-dialog__hint--error {
  color: var(--color-danger);
}

.page-details-dialog__cover {
  inline-size: 100%;
  max-block-size: 9rem;
  margin-block-start: var(--space-1);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);

  object-fit: cover;
  background: var(--color-surface-2);
}
</style>
