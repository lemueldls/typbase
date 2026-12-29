<script setup lang="ts">
import type { PostValue, PublicSite } from "@typbase/spaces";

import { createPublicPostsClient, listPublicSites } from "@typbase/spaces";

import type { PublicProfile } from "~/lib/actor";

import { fetchPublicProfile } from "~/lib/actor";
import { APP_NAME, formatDocumentTitle } from "~/lib/documentTitle";
import { openExternal } from "~/lib/openExternal";
import { postPath, postRkey } from "~/lib/publicPost";

const routeDid = useRouteParams<string>("did");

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
const posts = ref<Array<{ uri: string; value: PostValue }>>([]);
const sites = ref<PublicSite[]>([]);

watchImmediate(routeDid, async (input) => {
  if (!input) {
    error.value = "Missing DID";
    loading.value = false;

    return;
  }

  try {
    // The posts client resolves handle -> DID -> PDS. The AppView profile is
    // optional and adds the display name, avatar, and bio when the account has
    // one. The PDS identity still supplies the canonical DID and handle.
    const client = createPublicPostsClient(input);
    const [identity, rich] = await Promise.all([client.identity(), fetchPublicProfile(input)]);
    author.value = {
      did: identity.did,
      handle: rich?.handle ?? identity.handle ?? null,
      displayName: rich?.displayName ?? null,
      description: rich?.description ?? null,
      avatar: rich?.avatar ?? null,
      banner: rich?.banner ?? null,
    };

    const [siteList, records] = await Promise.all([
      listPublicSites(identity).catch(() => []),
      client.post.list(),
    ]);

    sites.value = siteList;

    // Post keys are page ids, not TIDs, so order by the record's timestamps.
    posts.value = records
      .map((record) => ({ uri: record.uri, value: record.value }))
      .sort((a, b) =>
        String(b.value.updatedAt ?? b.value.createdAt ?? "").localeCompare(
          String(a.value.updatedAt ?? a.value.createdAt ?? ""),
        ),
      );
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    loading.value = false;
  }
});

function formatDate(value: unknown): string {
  const parsed = new Date(String(value ?? ""));

  return Number.isNaN(parsed.getTime()) ? "" : parsed.toLocaleDateString();
}

function tagList(value: unknown): string[] {
  return Array.isArray(value) ? value.map(String) : [];
}

const { t } = useI18n();

/** Display name, then handle, then DID as the identity fallback. */
const profileName = computed(
  () => author.value.displayName || author.value.handle || author.value.did,
);

/** Public profile title: "Author · Typbase". */
const profileTitle = computed(() => formatDocumentTitle(profileName.value, APP_NAME));

const profileDescription = computed(
  () =>
    author.value.description ||
    (profileName.value ? t("profile.description", { name: profileName.value }) : undefined),
);

const blueskyUrl = computed(() =>
  author.value.handle || author.value.did
    ? `https://bsky.app/profile/${author.value.handle ?? author.value.did}`
    : "",
);

useSeoMeta({
  title: () => profileTitle.value,
  ogTitle: () => profileTitle.value,
  ogType: "profile",
  description: () => profileDescription.value,
  ogDescription: () => profileDescription.value,
});

definePageMeta({ ssr: false });
</script>

<template>
  <main class="profile">
    <header class="profile__topbar">
      <NuxtLink to="/" class="profile__brand">
        <MsIcon name="arrow_back" :size="16" />
        Typbase
      </NuxtLink>
    </header>

    <header class="profile__card">
      <img v-if="author.banner" class="profile__banner" :src="author.banner" alt="" />
      <div class="profile__body">
        <img v-if="author.avatar" class="profile__avatar" :src="author.avatar" alt="" />
        <MsIcon
          v-else
          class="profile__avatar profile__avatar--placeholder"
          name="account_circle"
          :size="88"
        />
        <div class="profile__identity">
          <h1>{{ profileName }}</h1>
          <p v-if="author.handle" class="profile__handle">@{{ author.handle }}</p>
          <!-- <p class="profile__sub">{{ author.did }}</p> -->
          <p v-if="author.description" class="profile__bio">{{ author.description }}</p>
          <!-- <div class="profile__actions">
            <a
              v-if="blueskyUrl"
              class="profile__link"
              :href="blueskyUrl"
              rel="noopener noreferrer"
              @click.prevent="openExternal(blueskyUrl)"
            >
              {{ $t("profile.viewBluesky") }}
            </a>
            <span v-if="sites.length" class="profile__count">
              {{ $t("profile.websiteCount", { count: sites.length }, sites.length) }}
            </span>
            <span v-if="posts.length" class="profile__count">
              {{ $t("profile.publishedCount", { count: posts.length }, posts.length) }}
            </span>
          </div> -->
        </div>
      </div>
    </header>

    <p v-if="loading" class="profile__status">Loading...</p>
    <p v-else-if="error" class="profile__error">{{ error }}</p>

    <template v-else>
      <section v-if="sites.length" class="profile__sites">
        <h2 class="profile__section-title">{{ $t("profile.websites") }}</h2>
        <ul class="profile__site-list">
          <li v-for="site in sites" :key="site.uri" class="profile__site">
            <a
              class="profile__site-link"
              :href="site.url"
              rel="noopener noreferrer"
              @click.prevent="openExternal(site.url)"
            >
              <span class="profile__site-icon" aria-hidden="true">
                <MsIcon name="public" :size="20" />
              </span>
              <span class="profile__site-copy">
                <span class="profile__site-name">{{ site.name }}</span>
                <span class="profile__site-url">{{ site.url }}</span>
                <span v-if="site.description" class="profile__site-description">
                  {{ site.description }}
                </span>
              </span>
              <MsIcon class="profile__site-open" name="open_in_new" :size="20" />
            </a>
          </li>
        </ul>
      </section>

      <p v-if="!sites.length && posts.length === 0" class="profile__status">
        {{ $t("profile.nothing") }}
      </p>

      <section v-if="posts.length" class="profile__posts">
        <h2 class="profile__section-title">{{ $t("profile.posts") }}</h2>
        <article v-for="post in posts" :key="post.uri" class="profile__post">
          <div class="profile__post-head">
            <h2>
              <NuxtLink class="profile__post-title" :to="postPath(author.did, postRkey(post.uri))">
                {{ post.value.title }}
              </NuxtLink>
            </h2>
            <div class="profile__meta">
              <span v-if="post.value.updatedAt">{{
                $t("profile.updated", { date: formatDate(post.value.updatedAt) })
              }}</span>
            </div>
          </div>
          <div v-if="post.value.summary" class="profile__summary">
            {{ post.value.summary }}
          </div>
          <div class="profile__tags">
            <span v-for="tag in tagList(post.value.tags)" :key="tag" class="profile__tag">
              #{{ tag }}
            </span>
          </div>
          <UiButton
            as="a"
            :href="postPath(author.did, postRkey(post.uri))"
            variant="plain"
            class="profile__post-read"
            @click.prevent="navigateTo(postPath(author.did, postRkey(post.uri)))"
          >
            {{ $t("profile.readPost") }}
            <MsIcon name="arrow_forward" :size="18" />
          </UiButton>
        </article>
      </section>
    </template>
  </main>
</template>

<style>
.profile {
  max-inline-size: 780px;
  margin-block: 0;
  margin-inline: auto;
  padding-block: calc(var(--space-4) + var(--safe-top)) calc(var(--space-12) + var(--safe-bottom));
  padding-inline: calc(var(--space-4) + var(--safe-left)) calc(var(--space-4) + var(--safe-right));
}

.profile__topbar {
  display: block flex;
  gap: var(--space-2);
  align-items: center;
  justify-content: space-between;

  margin-block-end: var(--space-3);
}

.profile__brand {
  display: inline flex;
  gap: var(--space-1);
  align-items: center;

  font-size: var(--text-sm);
  font-weight: 500;
  color: var(--color-text-secondary);
  text-decoration: none;
}

.profile__open:hover {
  text-decoration: underline;
}

.profile__card {
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  background: var(--color-surface);
}

.profile__banner {
  display: block flow;

  inline-size: 100%;
  block-size: 132px;

  object-fit: cover;
  background: var(--color-surface-2);
}

.profile__body {
  display: block flex;
  gap: var(--space-4);
  align-items: flex-start;
  padding: var(--space-5);
}

.profile__avatar {
  flex: none;

  inline-size: 88px;
  block-size: 88px;
  border-radius: 50%;

  object-fit: cover;
  background: var(--color-surface-2);
}

.profile__avatar--placeholder {
  color: var(--color-text-secondary);
}

.profile__identity {
  display: block flex;
  flex-direction: column;
  gap: var(--space-1);
  min-inline-size: 0;
}

.profile__identity h1 {
  margin: 0;
  font-size: var(--text-3xl);
  font-weight: 600;
  letter-spacing: -0.02em;
}

.profile__handle {
  margin: 0;
  font-size: var(--text-md);
  color: var(--color-accent);
}

.profile__sub {
  margin: 0;
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
  overflow-wrap: anywhere;
}

.profile__bio {
  max-inline-size: 42rem;
  margin-block: var(--space-1) 0;
  margin-inline: 0;

  font-size: var(--text-md);
  line-height: var(--leading-normal);
  color: var(--color-text-secondary);
  white-space: pre-wrap;
}

.profile__actions {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: center;

  margin-block-start: var(--space-1);
}

.profile__link {
  font-size: var(--text-sm);
  color: var(--color-accent);
  text-decoration: none;
}

.profile__link:hover {
  text-decoration: underline;
}

.profile__count {
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}

.profile__status {
  margin-block: var(--space-6) 0;
  margin-inline: 0;

  font-size: var(--text-md);
  color: var(--color-text-secondary);
  text-align: center;
}

.profile__error {
  margin-block: var(--space-6) 0;
  margin-inline: 0;
  color: var(--color-danger);
  text-align: center;
}

.profile__sites,
.profile__posts {
  margin-block-start: var(--space-6);
}

.profile__section-title {
  margin-block: 0 var(--space-3);
  margin-inline: 0;
  font-size: var(--text-xl);
  font-weight: 600;
}

.profile__site-list {
  display: block flex;
  flex-direction: column;
  gap: var(--space-2);

  margin: 0;
  padding: 0;

  list-style: none;
}

.profile__site-link {
  display: block flex;
  gap: var(--space-3);
  align-items: flex-start;

  padding: var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);

  color: inherit;
  text-decoration: none;

  background: var(--color-surface);
}

.profile__site-link:hover {
  border-color: var(--color-border-strong);
}

.profile__site-icon {
  display: block grid;
  flex: none;
  place-content: center;

  inline-size: var(--control-md);
  block-size: var(--control-md);
  border-radius: var(--radius-sm);

  color: var(--color-accent);

  background: var(--color-accent-soft);
}

.profile__site-copy {
  display: block flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;

  min-inline-size: 0;
}

.profile__site-name {
  font-size: var(--text-md);
  font-weight: 600;
}

.profile__site-url {
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
  overflow-wrap: anywhere;
}

.profile__site-description {
  margin-block-start: var(--space-1);

  /* color: var(--color-text-secondary); */
  font-size: var(--text-sm);
  line-height: var(--leading-normal);
}

.profile__site-open {
  flex: none;

  /* margin-top: 0.2rem; */
  color: var(--color-text-secondary);
}

.profile__posts {
  display: block flow;
}

.profile__post + .profile__post {
  margin-block-start: var(--space-3);
}

.profile__post {
  padding: var(--space-4);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
}

.profile__post-head {
  display: block flex;
  gap: var(--space-4);
  align-items: baseline;
  justify-content: space-between;
}

.profile__post-head h2 {
  margin: 0;
  font-size: var(--text-xl);
  font-weight: 600;
}

.profile__post-title {
  color: inherit;
  text-decoration: none;
}

.profile__post-title:hover {
  color: var(--color-accent);
}

.profile__meta {
  display: block flex;
  gap: var(--space-3);
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
}

.profile__link {
  color: var(--color-accent);
}

.profile__summary {
  margin-block: var(--space-1-5);
  margin-inline: 0;
  font-size: var(--text-md);
  color: var(--color-text-secondary);
}

.profile__tags {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-1-5);
  margin-block-end: var(--space-2-5);
}

.profile__tag {
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
}

.profile__post-read {
  align-self: flex-start;
  margin-block-start: var(--space-1);
}

@media (width <= 48rem) {
  .profile {
    padding-block-start: calc(var(--space-3) + var(--safe-top));
  }

  .profile__banner {
    block-size: 104px;
  }

  .profile__body {
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-4);
  }

  .profile__avatar {
    inline-size: 64px;
    block-size: 64px;
  }

  .profile__identity h1 {
    font-size: var(--text-2xl);
  }
}
</style>
