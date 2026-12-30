<script setup lang="ts">
import heroPoster from "../../../../../docs/images/hero-poster.png?url";
import heroMarkers from "../../../../../docs/video/hero-markers.json";
import heroVideo from "../../../../../docs/video/hero.mp4?url";
import LogoSticker from "./stickers/Logo.vue";

type HeroChapterId = keyof typeof heroMarkers.chapters;

const chapterCopy: Array<{ id: HeroChapterId; title: string; body: string }> = [
  {
    id: "link",
    title: "Link pages",
    body: "Type a page title to link it. Autocomplete finds the target for you.",
  },
  {
    id: "write",
    title: "Write inline",
    body: "Edit prose, math, and code inline. Typbase renders it as you type.",
  },
  {
    id: "compute",
    title: "Compute and format",
    body: "Change a value and tables update. Restyle headings with one Typst rule.",
  },
  {
    id: "backlinks",
    title: "Follow backlinks",
    body: "See what links here, then open the graph to explore your workspace.",
  },
];

const chapters = chapterCopy
  .map((chapter) => ({ ...chapter, ...heroMarkers.chapters[chapter.id] }))
  .sort((a, b) => a.start - b.start);
</script>

<template>
  <section class="band band-hero">
    <span class="band-paper" aria-hidden="true">
      <span class="band-paper-edge" />
    </span>
    <div class="wrap hero2">
      <div class="hero-head">
        <div class="hero-copy">
          <h1>
            A local-first knowledge base for
            <a href="https://typst.app" target="_blank" rel="noopener noreferrer">Typst</a>
          </h1>
          <p class="lead">
            Write pages in Typst, stored in your browser or on your disk, and edit them inline.
            Prose, math, and code render as you type. Add an
            <a href="https://atproto.com" target="_blank" rel="noopener noreferrer">Atmosphere</a>
            account to sync across devices, share workspaces, and publish pages and sites.
          </p>
          <div class="buttons">
            <UiButton as="a" href="/app" variant="primary" size="large">
              Open in your browser
            </UiButton>
            <UiButton as="a" href="#download" size="large">Download</UiButton>
          </div>
        </div>
        <LogoSticker class="hero-logo" />
      </div>
      <div class="media">
        <div class="frame">
          <video
            id="tourv"
            muted
            playsinline
            webkit-playsinline
            controls
            preload="auto"
            :poster="heroPoster"
            aria-label="Typbase walkthrough in four chapters"
          >
            <source :src="heroVideo" type="video/mp4" />
            <p>Your browser cannot play this video. <a :href="heroVideo">Download it</a>.</p>
          </video>
        </div>
      </div>
      <ul class="chap chaps">
        <li v-for="chapter in chapters" :key="chapter.id">
          <UiButton :data-a="chapter.start" :data-b="chapter.end" aria-pressed="false">
            <b>{{ chapter.title }}</b>
            <span>{{ chapter.body }}</span>
          </UiButton>
        </li>
      </ul>
    </div>
  </section>
</template>
