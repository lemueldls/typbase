<script setup lang="ts">
import AtMarkSticker from "./stickers/AtMark.vue";
import ConstellationSticker from "./stickers/Constellation.vue";
import MoonSticker from "./stickers/Moon.vue";
import SunSticker from "./stickers/Sun.vue";
import TypstGlyphSticker from "./stickers/TypstGlyph.vue";
</script>

<template>
  <section class="band band-ideas" id="features">
    <span class="band-paper" aria-hidden="true" />
    <div class="wrap">
      <!-- <RingedPlanetSticker class="pos float" style="width: 118px; top: 8px; left: 2%" /> -->
      <SunSticker class="pos float only-light" style="width: 100px; top: 2px; left: 20px" />
      <MoonSticker class="pos float only-dark" style="width: 90px; top: 8px; left: 24px" />

      <h2>Why Typbase</h2>
      <!-- <p class="ideas-lead">Plain-text notes on your device, connected when you want them.</p> -->
      <div class="xps">
        <article class="xp">
          <h3>
            <a href="https://typst.app/docs" target="_blank" rel="noopener noreferrer"
              >Write in Typst</a
            >
          </h3>
          <p>
            Typst is a document language. Write headings, math, and figures in plain text, and it
            handles the layout.
          </p>
          <TypstGlyphSticker
            class="pos"
            style="width: 80px; top: -36px; right: -8px; rotate: -6deg"
          />
        </article>
        <article class="xp">
          <h3>
            <a href="https://atproto.com" target="_blank" rel="noopener noreferrer"
              >Sync and publish</a
            >
          </h3>
          <p>
            Sign in with an Atmosphere account to sync or publish. The same account works across any
            app built on the AT Protocol.
          </p>
          <AtMarkSticker class="pos" style="width: 80px; top: -36px; right: -8px; rotate: 7deg" />
        </article>
        <article class="xp">
          <h3>
            <a href="https://docs.typbase.at" target="_blank" rel="noopener noreferrer"
              >Live pages</a
            >
          </h3>
          <p>
            Queries read pages, daily notes, backlinks, and sections, so index pages stay up to date
            automatically.
          </p>
          <ConstellationSticker
            class="pos"
            style="width: 80px; top: -36px; right: -8px; rotate: -6deg"
          />
        </article>
      </div>
    </div>
  </section>
</template>
