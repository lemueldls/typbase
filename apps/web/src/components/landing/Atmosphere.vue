<script setup lang="ts">
import AtMarkSticker from "./stickers/AtMark.vue";
import SatelliteSticker from "./stickers/Satellite.vue";
</script>

<template>
  <section class="band band-atmosphere night" id="connect">
    <span class="band-paper" aria-hidden="true">
      <span class="band-paper-edge" />
    </span>
    <div class="wrap">
      <div class="atmosphere-intro">
        <SatelliteSticker class="float atmosphere-satellite rise" />
        <div class="atmosphere-main">
          <div class="atmosphere-copy">
            <AtMarkSticker class="pos atmosphere-atmark" />
            <h2>Connect with the Atmosphere</h2>
            <p>
              You can use Typbase without an account. Add an Atmosphere account to keep your
              notes on every device, share workspaces, and publish pages and sites.
            </p>
          </div>
          <p class="atmosphere-about">
            The Atmosphere is a shared network of compatible apps built on the AT Protocol. Your
            account works across them, and Typbase doesn’t run its own account system.
            <a href="https://atproto.com" target="_blank" rel="noopener noreferrer"
              >Read more about the Atmosphere</a
            >.
          </p>
        </div>
      </div>
      <div class="atmosphere-functions">
        <article class="atmosphere-function">
          <h3>Sync across devices</h3>
          <p>
            Keep the same workspace on every device. Edits merge locally and sync through your
            account.
          </p>
        </article>
        <article class="atmosphere-function">
          <h3>Work together</h3>
          <p>
            Share a workspace with other Atmosphere accounts. See who’s editing and watch changes as
            they happen.
          </p>
        </article>
        <article class="atmosphere-function">
          <h3>Publish</h3>
          <p>
            Post pages or build a static site from your workspace. Generated sites can be hosted on
            <a href="https://wisp.place" target="_blank" rel="noopener noreferrer">wisp.place</a>.
          </p>
        </article>
      </div>
    </div>
  </section>
</template>
