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
          <a
            href="https://github.com/lemueldls/typbase/releases/latest"
            target="_blank"
            rel="noopener noreferrer"
            >Releases</a
          >
          <a
            href="https://github.com/lemueldls/typbase/blob/main/CHANGELOG.md"
            target="_blank"
            rel="noopener noreferrer"
            >Changelog</a
          >
        </div>
        <div>
          <strong>Learn</strong>
          <a href="https://docs.typbase.at" target="_blank" rel="noopener noreferrer">Docs</a>
          <a href="https://typst.app/docs" target="_blank" rel="noopener noreferrer">Typst</a>
        </div>
        <div>
          <strong>Community</strong>
          <a href="https://github.com/lemueldls/typbase" target="_blank" rel="noopener noreferrer"
            >GitHub</a
          >
          <a href="https://atproto.com" target="_blank" rel="noopener noreferrer">Atmosphere</a>
          <a href="/privacy">Privacy</a>
        </div>
      </div>
    </div>
  </footer>
</template>
