<script setup lang="ts">
import HouseSticker from "./stickers/House.vue";
import PaperPlaneSticker from "./stickers/PaperPlane.vue";
</script>

<template>
  <footer class="band band-footer" data-theme="dark">
    <span class="band-paper" aria-hidden="true">
      <span class="band-paper-edge" />
    </span>
    <div class="wrap">
      <div class="closing">
        <HouseSticker class="pos closing__house" />
        <PaperPlaneSticker class="pos closing__plane" />
        <div class="closing__copy">
          <h2>Give your notes a home</h2>
          <p>Export any time. No account needed.</p>
        </div>
      </div>
      <div class="cols">
        <div>
          <strong>Get Typbase</strong>
          <a href="/app">Web app</a>
          <a
            href="https://github.com/lemueldls/typbase/releases/latest"
            target="_blank"
            rel="noopener noreferrer"
          >
            Releases
          </a>
          <a
            href="https://github.com/lemueldls/typbase/blob/main/CHANGELOG.md"
            target="_blank"
            rel="noopener noreferrer"
          >
            Changelog
          </a>
        </div>
        <div>
          <strong>Learn</strong>
          <a href="https://docs.typbase.at" target="_blank" rel="noopener noreferrer">Docs</a>
          <a href="https://typst.app/docs" target="_blank" rel="noopener noreferrer">Typst docs</a>
          <a href="#faq">FAQ</a>
        </div>
        <div>
          <strong>Community</strong>
          <a href="https://github.com/lemueldls/typbase" target="_blank" rel="noopener noreferrer">
            GitHub
          </a>
          <a
            href="https://github.com/lemueldls/typbase/issues"
            target="_blank"
            rel="noopener noreferrer"
          >
            Issues
          </a>
          <a
            href="https://colibri.social/invite/did:plc:bylqgpgdxklrlsdoqfltyqwm/aJ7xhQcpee"
            target="_blank"
            rel="noopener noreferrer"
          >
            Colibri
          </a>
        </div>
        <!-- <div>
          <strong>Works with</strong>
          <a href="https://wisp.place" target="_blank" rel="noopener noreferrer">wisp.place</a>
          <a href="https://standard.site" target="_blank" rel="noopener noreferrer">
            Standard.site
          </a>
          <a href="https://lichen.wiki" target="_blank" rel="noopener noreferrer">Lichen</a>
        </div> -->
        <div>
          <strong>Legal</strong>
          <a href="/privacy">Privacy</a>
          <a
            href="https://github.com/lemueldls/typbase/blob/main/LICENSE"
            target="_blank"
            rel="noopener noreferrer"
          >
            License
          </a>
        </div>
      </div>
    </div>
  </footer>
</template>
