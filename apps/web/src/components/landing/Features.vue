<script setup lang="ts">
import CardSticker from "./stickers/Card.vue";
import ConstellationSticker from "./stickers/Constellation.vue";
import MoonSticker from "./stickers/Moon.vue";
import PuzzleSticker from "./stickers/Puzzle.vue";
import SunSticker from "./stickers/Sun.vue";
import TypstGlyphSticker from "./stickers/TypstGlyph.vue";
</script>

<template>
  <section class="band band-ideas" id="features">
    <span class="band-paper" aria-hidden="true">
      <span class="band-paper-edge" />
    </span>
    <div class="wrap">
      <SunSticker
        class="pos float only-light"
        style="inset-block-start: 2px; inset-inline-start: 20px; inline-size: 100px"
      />
      <MoonSticker
        class="pos float only-dark"
        style="inset-block-start: 8px; inset-inline-start: 24px; inline-size: 90px"
      />

      <h2>Why Typbase</h2>
      <!-- <p class="ideas-lead">Plain-text notes on your device, with optional sync.</p> -->
      <div class="xps">
        <article class="xp">
          <h3>
            <a href="https://typst.app/docs" target="_blank" rel="noopener noreferrer">
              Write in Typst
            </a>
          </h3>
          <p>
            Typst is a document language. Write headings, math, and figures in plain text, and it
            handles the layout.
          </p>
          <TypstGlyphSticker
            class="pos"
            style="
              inset-block-start: -36px;
              inset-inline-end: -8px;
              rotate: -6deg;
              inline-size: 80px;
            "
          />
        </article>
        <article class="xp">
          <h3>
            <a href="https://docs.typbase.at/queries/" target="_blank" rel="noopener noreferrer">
              Build live indexes
            </a>
          </h3>
          <p>
            Queries gather pages, categories, daily notes, backlinks, and sections into index pages
            that update automatically.
          </p>
          <ConstellationSticker
            class="pos"
            style="
              inset-block-start: -36px;
              inset-inline-end: -8px;
              rotate: -6deg;
              inline-size: 80px;
            "
          />
        </article>
        <article class="xp">
          <h3>
            <a
              href="https://github.com/lemueldls/typbase/blob/main/docs/plugins.md"
              target="_blank"
              rel="noopener noreferrer"
            >
              Extend with plugins
            </a>
          </h3>
          <p>
            Plugins are written in Typst and add sidebar widgets, panes, and windows. They can read
            workspace data and sync like pages.
          </p>
          <PuzzleSticker
            class="pos"
            style="
              inset-block-start: -36px;
              inset-inline-end: -8px;
              rotate: 7deg;
              inline-size: 80px;
            "
          />
        </article>
        <article class="xp">
          <h3>
            <a href="https://docs.typbase.at/appearance/" target="_blank" rel="noopener noreferrer">
              Themes and social cards
            </a>
          </h3>
          <p>
            Themes change the app palette, fonts, and spacing. For published pages, Typst templates
            design the social cards shown when a page is shared.
          </p>
          <CardSticker
            class="pos"
            style="
              inset-block-start: -36px;
              inset-inline-end: -8px;
              rotate: -6deg;
              inline-size: 80px;
            "
          />
        </article>
      </div>
    </div>
  </section>
</template>
