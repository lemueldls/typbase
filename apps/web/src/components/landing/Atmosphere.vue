<script setup lang="ts">
// import CloudSticker from "./stickers/Cloud.vue";
// import GoldStarsSticker from "./stickers/GoldStars.vue";
import CometSticker from "./stickers/Comet.vue";
// import CraterMoonSticker from "./stickers/CraterMoon.vue";
import SatelliteSticker from "./stickers/Satellite.vue";
// import TealPlanetSticker from "./stickers/TealPlanet.vue";
</script>

<template>
  <section class="band band-atmosphere night" id="atmosphere">
    <span class="band-paper" aria-hidden="true"><span class="band-paper-deep" /></span>
    <div class="wrap split">
      <!-- <TealPlanetSticker class="pos float" style="width: 126px; left: -14px; top: -4px" /> -->
      <!-- <CraterMoonSticker class="pos float" style="width: 82px; right: 3%; top: 2px" /> -->
      <CometSticker class="pos float" style="width: 82px; right: 3%; top: 2px" />
      <!-- <GoldStarsSticker class="pos float" style="width: 74px; right: 36%; bottom: 4px" /> -->
      <!-- <CloudSticker class="pos float" style="width: 128px; left: 26%; bottom: -4px" /> -->
      <SatelliteSticker class="float rise" style="width: 360px; flex: 0 1 360px" />
      <div class="copy">
        <h2>Sync across the Atmosphere</h2>
        <p>
          Typbase works without an account. Sign in with an Atmosphere account to sync across
          devices, collaborate, publish pages, or host a site. Your account is portable across apps
          built on the AT Protocol.
        </p>
        <div class="buttons">
          <UiButton as="a" href="/app" variant="primary" size="large">Sign in to sync</UiButton>
          <UiButton
            as="a"
            href="https://atproto.com"
            variant="plain"
            size="large"
            target="_blank"
            rel="noopener noreferrer"
          >
            About the AT Protocol
          </UiButton>
        </div>
      </div>
    </div>
  </section>
</template>
