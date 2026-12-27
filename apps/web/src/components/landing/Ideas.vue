<script setup lang="ts">
import AtMarkSticker from "./stickers/AtMark.vue";
import ConstellationSticker from "./stickers/Constellation.vue";
import HouseSticker from "./stickers/House.vue";
import TealPlanetSticker from "./stickers/TealPlanet.vue";
import TypstGlyphSticker from "./stickers/TypstGlyph.vue";
</script>

<template>
  <section class="wrap" id="explain">
    <!-- <TealPlanetSticker class="pos float" style="width: 118px; top: 8px; left: 2%" /> -->
    <h2>How Typbase works</h2>
    <div class="xps">
      <article class="xp">
        <TypstGlyphSticker style="width: 72px" />
        <h3>Typst documents</h3>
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
        <h3>Atmosphere sync</h3>
        <p>
          Sign in with an Atmosphere account to sync or publish. The same account works across any
          app built on the AT Protocol.
        </p>
      </article>
      <article class="xp">
        <ConstellationSticker style="width: 72px" />
        <h3>Live queries</h3>
        <p>
          Queries read pages, daily notes, backlinks, and sections, so index pages stay up to date
          automatically.
        </p>
      </article>
    </div>
  </section>
</template>
