<script setup lang="ts">
import BalloonSticker from "./stickers/Balloon.vue";
import HouseSticker from "./stickers/House.vue";
import PaperPlaneSticker from "./stickers/PaperPlane.vue";
</script>

<template>
  <section class="band band-notes" id="yours">
    <span class="band-paper" aria-hidden="true"><span class="band-paper-deep" /></span>
    <div class="wrap">
      <h2 style="text-align: center">You own your notes</h2>
      <div class="cards">
        <div class="cw rise">
          <div class="card">
            <h3>Saved on your device</h3>
            <p>
              Typbase keeps notes in your browser’s private storage on the web, or on your own disk
              in the apps. They keep working offline.
            </p>
          </div>
          <HouseSticker class="pos" style="width: 86px; top: -39px; right: -8px; rotate: 8deg" />
        </div>
        <div class="cw rise">
          <div class="card">
            <h3>Export any time</h3>
            <p>
              Export pages as HTML, PDF, SVG, or Markdown, or as a complete Typst project with every
              file it needs.
            </p>
          </div>
          <PaperPlaneSticker
            class="pos"
            style="width: 86px; top: -39px; right: -8px; rotate: 8deg"
          />
        </div>
        <div class="cw rise">
          <div class="card">
            <h3>No sign-up required</h3>
            <p>
              Start writing without an account. Typbase is open source, so you can see how it works.
            </p>
          </div>
          <BalloonSticker class="pos" style="width: 86px; top: -39px; right: -8px; rotate: 8deg" />
        </div>
      </div>
    </div>
  </section>
</template>
