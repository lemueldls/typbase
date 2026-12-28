<script setup lang="ts">
import heroPoster from "../../../../../docs/images/hero-poster.png?url";
import heroMarkers from "../../../../../docs/video/hero-markers.json";
import heroVideo from "../../../../../docs/video/hero.mp4?url";
import LogoSticker from "./stickers/LogoSticker.vue";

type HeroChapterId = keyof typeof heroMarkers.chapters;

const chapterCopy: Array<{ id: HeroChapterId; title: string; body: string }> = [
  {
    id: "write",
    title: "Write",
    body: "Edit prose, math, and code inline. Typbase renders it as you type.",
  },
  {
    id: "link",
    title: "Link",
    body: "Type a page title to link it. Autocomplete finds the target for you.",
  },
  {
    id: "compute",
    title: "Compute and format",
    body: "Change a value and tables update. Restyle headings with one Typst rule.",
  },
  {
    id: "backlinks",
    title: "Backlinks and graph",
    body: "See what links here, then open the graph to explore your workspace.",
  },
];

const chapters = chapterCopy
  .map((chapter) => ({ ...chapter, ...heroMarkers.chapters[chapter.id] }))
  .sort((a, b) => a.start - b.start);
</script>

<template>
  <section class="band band-hero">
    <span class="band-paper" aria-hidden="true" />
    <div class="wrap hero2">
      <div class="hero-head">
        <div class="hero-copy">
          <h1>
            A local-first knowledge base built on
            <a href="https://typst.app" target="_blank" rel="noopener noreferrer">Typst</a>
          </h1>
          <p class="lead">
            Write notes in plain text. Typbase renders them as you go, links them together, and
            keeps them on your device. Sync over the
            <a href="https://atproto.com" target="_blank" rel="noopener noreferrer">Atmosphere</a>
            when you need it.
          </p>
          <div class="buttons">
            <UiButton as="a" href="/app" variant="primary" size="large"
              >Open in your browser</UiButton
            >
            <UiButton
              as="a"
              href="https://github.com/lemueldls/typbase/releases/latest"
              size="large"
              target="_blank"
              rel="noopener noreferrer"
            >
              Download
            </UiButton>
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
            controls
            preload="metadata"
            :poster="heroPoster"
            aria-label="Typbase walkthrough in four chapters"
          >
            <source :src="heroVideo" type="video/mp4" />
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
