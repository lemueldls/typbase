<script setup lang="ts">
import type { PostValue } from "@typbase/spaces";

import { createPublicPostsClient } from "@typbase/spaces";

import type { PublicProfile } from "~/lib/actor";

import bundledFontCss from "~/assets/css/fonts.css?raw";
import { fetchPublicProfile } from "~/lib/actor";
import { APP_NAME, formatDocumentTitle } from "~/lib/documentTitle";
import { fetchPostHtml, injectHead, postPath } from "~/lib/publicPost";

const routeDid = useRouteParams<string>("did");
const routeRkey = useRouteParams<string>("rkey");

const { t } = useI18n();
const config = useRuntimeConfig();

const loading = ref(true);
const error = ref("");
const author = ref<PublicProfile>({
  did: "",
  handle: null,
  displayName: null,
  description: null,
  avatar: null,
  banner: null,
});
const post = ref<{
  uri: string;
  value: PostValue;
  html: string;
} | null>(null);

const SourceViewer = defineAsyncComponent(() => import("~/components/TypstSourceField.vue"));

const frame = useTemplateRef<HTMLIFrameElement>("frame");
const sourceOpen = ref(false);
const { copy, copied, isSupported } = useClipboard({
  source: () => post.value?.value.source ?? "",
  copiedDuring: 1600,
});
let frameObserver: ResizeObserver | null = null;

watch(
  [routeDid, routeRkey],
  async ([inputDid, inputRkey]) => {
    if (!inputDid || !inputRkey) {
      error.value = t("profile.postUnavailable");
      loading.value = false;

      return;
    }

    loading.value = true;
    error.value = "";

    try {
      const client = createPublicPostsClient(inputDid);
      const [identity, rich, record] = await Promise.all([
        client.identity(),
        fetchPublicProfile(inputDid).catch(() => null),
        client.post.get(inputRkey),
      ]);

      if (!record) throw new Error(t("profile.postUnavailable"));

      const html = await fetchPostHtml(client, record.value);
      if (!html) throw new Error(t("profile.postUnavailable"));

      author.value = {
        did: identity.did,
        handle: rich?.handle ?? identity.handle ?? null,
        displayName: rich?.displayName ?? null,
        description: rich?.description ?? null,
        avatar: rich?.avatar ?? null,
        banner: rich?.banner ?? null,
      };
      post.value = { uri: record.uri, value: record.value, html };
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : String(cause);
    } finally {
      loading.value = false;
    }
  },
  { immediate: true },
);

const profilePath = computed(() =>
  author.value.did ? `/u/${encodeURIComponent(author.value.did)}` : "/",
);

const title = computed(() => post.value?.value.title ?? t("profile.postUnavailable"));
const description = computed(() => post.value?.value.summary ?? undefined);
const copySourceLabel = computed(() =>
  copied.value ? t("common.copied") : t("profile.copySource"),
);

const sourceHeight = computed(() => {
  const lines = (post.value?.value.source ?? "").split("\n").length;

  return `${Math.max(6, Math.min(18, lines * 1.5 + 2))}rem`;
});

const canonical = computed(() => {
  const base = String(config.public.appUrl ?? "").replace(/\/+$/, "");
  const did = author.value.did || routeDid.value;
  if (!base || !did || !routeRkey.value) return undefined;

  return `${base}${postPath(did, routeRkey.value)}`;
});

useSeoMeta({
  title: () => formatDocumentTitle(title.value, APP_NAME),
  ogTitle: () => formatDocumentTitle(title.value, APP_NAME),
  ogType: "article",
  description: () => description.value,
  ogDescription: () => description.value,
});

useHead(() => ({
  link: canonical.value ? [{ rel: "canonical", href: canonical.value }] : [],
}));

const bundledFontFaces = bundledFontCss.match(/@font-face\s*\{[^}]*\}/g)?.join("\n") ?? "";

const frameHtml = computed(() =>
  post.value
    ? injectHead(
        post.value.html,
        `<base target="_blank"><style data-typbase-post>${bundledFontFaces}</style>`,
      )
    : "",
);

function syncFrameHeight(): void {
  const element = frame.value;
  const document = element?.contentDocument;
  if (!element || !document?.documentElement) return;

  const height = Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight ?? 0);
  if (height > 0) element.style.height = `${height}px`;
}

function watchFrame(): void {
  frameObserver?.disconnect();
  const document = frame.value?.contentDocument;
  if (!document?.body) return;

  frameObserver = new ResizeObserver(() => syncFrameHeight());
  frameObserver.observe(document.body);
  syncFrameHeight();
}

onBeforeUnmount(() => frameObserver?.disconnect());

function formatDate(value: unknown): string {
  const parsed = new Date(String(value ?? ""));

  return Number.isNaN(parsed.getTime()) ? "" : parsed.toLocaleDateString();
}

function tagList(value: unknown): string[] {
  return Array.isArray(value) ? value.map(String) : [];
}

definePageMeta({ ssr: false });
</script>

<template>
  <main class="post">
    <header class="post__topbar">
      <NuxtLink to="/" class="post__brand">
        <MsIcon name="arrow_back" :size="16" />
        Typbase
      </NuxtLink>
      <NuxtLink v-if="author.did" :to="profilePath" class="post__author">
        <img v-if="author.avatar" class="post__avatar" :src="author.avatar" alt="" />
        <MsIcon
          v-else
          class="post__avatar post__avatar--placeholder"
          name="account_circle"
          :size="28"
        />
        <span>{{ author.displayName || author.handle || author.did }}</span>
      </NuxtLink>
    </header>

    <p v-if="loading" class="post__status">{{ $t("profile.loading") }}</p>
    <p v-else-if="error" class="post__error">{{ error }}</p>

    <template v-else-if="post">
      <div class="post__meta">
        <span v-if="author.handle">@{{ author.handle }}</span>
        <span v-if="post.value.updatedAt">
          {{ $t("profile.updated", { date: formatDate(post.value.updatedAt) }) }}
        </span>
      </div>

      <div v-if="tagList(post.value.tags).length" class="post__tags">
        <span v-for="tag in tagList(post.value.tags)" :key="tag" class="post__tag">
          #{{ tag }}
        </span>
      </div>

      <iframe
        ref="frame"
        class="post__frame"
        :title="post.value.title"
        :srcdoc="frameHtml"
        sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
        @load="watchFrame"
      />

      <UiCollapsible
        v-if="post.value.source"
        v-model:open="sourceOpen"
        class="post__source"
        :style="{ '--source-height': sourceHeight }"
        :label="$t('profile.viewSource')"
      >
        <!-- <div class="post__source-actions">
          <UiIconButton
            :icon="copied ? 'check' : 'content_copy'"
            :label="copySourceLabel"
            variant="ghost"
            control="small"
            :disabled="!isSupported"
            @click="copy()"
          />
        </div> -->
        <SourceViewer
          v-if="sourceOpen"
          :value="post.value.source"
          :aria-label="$t('profile.viewSource')"
          readonly
        />
      </UiCollapsible>
    </template>
  </main>
</template>

<style>
.post {
  max-inline-size: 60rem;
  margin-block: 0;
  margin-inline: auto;
  padding-block: calc(var(--space-4) + var(--safe-top)) calc(var(--space-12) + var(--safe-bottom));
  padding-inline: calc(var(--space-4) + var(--safe-left)) calc(var(--space-4) + var(--safe-right));
}

.post__topbar {
  display: block flex;
  gap: var(--space-3);
  align-items: center;
  justify-content: space-between;

  margin-block-end: var(--space-3);
}

.post__brand,
.post__author {
  display: inline flex;
  gap: var(--space-2);
  align-items: center;

  min-inline-size: 0;

  font-size: var(--text-sm);
  font-weight: 500;
  color: var(--color-text-secondary);
  text-decoration: none;
}

.post__brand:hover,
.post__author:hover {
  color: var(--color-accent);
}

.post__author {
  overflow: hidden;
}

.post__author span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.post__avatar {
  flex: none;

  inline-size: 28px;
  block-size: 28px;
  border-radius: 50%;

  object-fit: cover;
}

.post__avatar--placeholder {
  color: var(--color-text-secondary);
}

.post__meta,
.post__tags {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-2);

  font-size: var(--text-xs);
  color: var(--color-text-secondary);
}

.post__meta {
  margin-block-end: var(--space-2);
}

.post__tags {
  margin-block-end: var(--space-3);
}

.post__tag {
  color: var(--color-text-secondary);
}

.post__frame {
  overflow: hidden;
  display: block flow;

  inline-size: 100%;
  min-block-size: 8rem;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);

  background: #fff;
}

.post__source {
  margin-block-start: var(--space-4);
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}

.post__source-actions {
  display: block flex;
  justify-content: flex-end;
}

.post__source .source-field {
  resize: block;

  overflow: auto;

  block-size: var(--source-height, 12rem);
  min-block-size: 6rem;
  max-block-size: 32rem;
  margin-block-start: var(--space-2);
}

.post__status,
.post__error {
  margin-block: var(--space-6);
  margin-inline: 0;
  color: var(--color-text-secondary);
  text-align: center;
}

.post__error {
  color: var(--color-danger);
}

@media (width <= 48rem) {
  .post {
    padding-block-start: calc(var(--space-3) + var(--safe-top));
  }

  .post__frame {
    min-block-size: 8rem;
  }
}
</style>
