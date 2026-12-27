<script setup lang="ts">
import CloudSticker from "./stickers/Cloud.vue";
</script>

<template>
  <section class="wrap split" id="download">
    <div class="devices rise">
      <div class="device-desktop">
        <div class="device-bar" aria-hidden="true">
          <span class="device-dot" />
          <span class="device-dot" />
          <span class="device-dot" />
        </div>
        <img
          src="/landing/device-desktop.jpg"
          alt="Typbase desktop app showing a notebook page in split view"
          width="1280"
          height="800"
          loading="lazy"
        />
      </div>
      <div class="device-phone">
        <!-- <span class="device-notch" aria-hidden="true" /> -->
        <img
          src="/landing/device-phone.jpg"
          alt="Typbase mobile app showing the home page in dark mode"
          width="780"
          height="1688"
          loading="lazy"
        />
      </div>
      <CloudSticker class="pos float devices-cloud" />
    </div>
    <div class="copy">
      <h2>Download or try Typbase</h2>
      <p>
        Get Typbase for macOS, Windows, Linux, or Android. Install it with winget on Windows, the
        AUR on Arch Linux, or the Void Linux packages, or try it in your browser first.
      </p>
      <p>
        <a class="more" href="https://github.com/lemueldls/typbase/blob/main/CHANGELOG.md"
          >See what’s new</a
        >
      </p>
      <div class="buttons">
        <UiButton
          as="a"
          href="https://github.com/lemueldls/typbase/releases/latest"
          variant="primary"
          size="large"
        >
          Download
        </UiButton>
        <UiButton as="a" href="/app" size="large">Try in your browser</UiButton>
      </div>
    </div>
  </section>
</template>
