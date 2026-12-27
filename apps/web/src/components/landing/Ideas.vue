<script setup lang="ts">
import AtMarkSticker from "./stickers/AtMark.vue";
import ConstellationSticker from "./stickers/Constellation.vue";
// import CraterMoonSticker from "./stickers/CraterMoon.vue";
import HouseSticker from "./stickers/House.vue";
// import TealPlanetSticker from "./stickers/TealPlanet.vue";
import TypstGlyphSticker from "./stickers/TypstGlyph.vue";
</script>

<template>
  <section class="band band-ideas" id="explain">
    <span class="band-paper" aria-hidden="true"><span class="band-paper-deep" /></span>
    <div class="wrap">
      <!-- <TealPlanetSticker class="pos float" style="width: 118px; top: 8px; left: 2%" /> -->
      <!-- <CraterMoonSticker class="pos float" style="width: 118px; top: 8px; right: 2%" /> -->
      <h2>How it works</h2>
      <div class="xps">
        <article class="xp">
          <TypstGlyphSticker style="width: 72px" />
          <h3>
            <a href="https://typst.app/docs" target="_blank" rel="noopener noreferrer"
              >Typst documents</a
            >
          </h3>
          <p>
            Typst is a document language. Write headings, math, and figures in plain text, and it
            handles the layout.
          </p>
        </article>
        <article class="xp">
          <HouseSticker style="width: 72px" />
          <h3>Local-first storage</h3>
          <p>Typbase saves notes on your device first, so they keep working offline.</p>
        </article>
        <article class="xp">
          <AtMarkSticker style="width: 72px" />
          <h3>
            <a href="https://atproto.com" target="_blank" rel="noopener noreferrer"
              >Atmosphere sync</a
            >
          </h3>
          <p>
            Sign in with an Atmosphere account to sync or publish. The same account works across any
            app built on the AT Protocol.
          </p>
        </article>
        <article class="xp">
          <ConstellationSticker style="width: 72px" />
          <h3>
            <a href="https://docs.typbase.at" target="_blank" rel="noopener noreferrer"
              >Live queries</a
            >
          </h3>
          <p>
            Queries read pages, daily notes, backlinks, and sections, so index pages stay up to date
            automatically.
          </p>
        </article>
      </div>
    </div>
  </section>
</template>
