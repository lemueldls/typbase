<script setup lang="ts">
import LogoSticker from "./stickers/LogoSticker.vue";
</script>

<template>
  <footer class="band band-footer" data-theme="dark">
    <span class="band-paper" aria-hidden="true"><span class="band-paper-deep" /></span>
    <div class="wrap">
      <LogoSticker class="footer-logo" />
      <div class="cols">
        <div>
          <strong>Get Typbase</strong>
          <a href="/app">Web app</a>
          <a href="https://github.com/lemueldls/typbase/releases/latest">Releases</a>
          <a href="https://github.com/lemueldls/typbase/blob/main/CHANGELOG.md">Changelog</a>
        </div>
        <div>
          <strong>Learn</strong>
          <a href="https://docs.typbase.at">Docs</a>
          <a href="https://typst.app/docs">Typst</a>
        </div>
        <div>
          <strong>Community</strong>
          <a href="https://github.com/lemueldls/typbase">GitHub</a>
          <a href="https://atproto.com">Atmosphere</a>
          <a href="/privacy">Privacy</a>
        </div>
      </div>
    </div>
  </footer>
</template>
