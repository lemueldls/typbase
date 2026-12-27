<script setup lang="ts">
import { onMounted, ref } from "vue";

import { RELEASES_URL, loadLandingDownload, type DownloadGroup } from "~/lib/landing/downloads";

import CloudSticker from "./stickers/Cloud.vue";
import KiteSticker from "./stickers/Kite.vue";

const downloadHref = ref(RELEASES_URL);
const downloadLabel = ref("Download");
const downloadGroups = ref<DownloadGroup[]>([]);
const optionsOpen = ref(false);

onMounted(() => {
  void loadLandingDownload().then((options) => {
    downloadHref.value = options.href;
    downloadLabel.value = options.label;
    downloadGroups.value = options.groups;
  });
});
</script>

<template>
  <section class="band band-download" id="download">
    <span class="band-paper" aria-hidden="true"><span class="band-paper-deep" /></span>
    <div class="wrap split">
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
        <KiteSticker class="pos float devices-kite" />
      </div>
      <div class="copy">
        <h2>Download or try Typbase</h2>
        <p>Get Typbase for macOS, Windows, Linux, or Android, or try it in your browser first.</p>
        <p class="download-links">
          <a class="more" :href="RELEASES_URL">All downloads</a>
          <span aria-hidden="true">·</span>
          <a class="more" href="https://github.com/lemueldls/typbase/blob/main/CHANGELOG.md"
            >See what’s new</a
          >
        </p>
        <div class="buttons">
          <UiButton as="a" :href="downloadHref" variant="primary" size="large">
            {{ downloadLabel }}
          </UiButton>
          <UiButton as="a" href="/app" size="large">Try in your browser</UiButton>
        </div>
        <UiCollapsible
          v-model:open="optionsOpen"
          class="download-options"
          label="Other platforms and formats"
        >
          <div class="download-options__body">
            <div class="download-options__groups">
              <div
                v-for="group in downloadGroups"
                :key="group.label"
                class="download-options__group"
              >
                <strong>{{ group.label }}</strong>
                <a v-for="link in group.links" :key="link.href" :href="link.href">{{
                  link.label
                }}</a>
              </div>
              <div class="download-options__group">
                <strong>Package managers</strong>
                <a href="https://github.com/lemueldls/typbase#windows-winget">winget</a>
                <a href="https://aur.archlinux.org/packages/typbase-bin">AUR (typbase-bin)</a>
                <a href="https://github.com/lemueldls/typbase#void-linux">Void Linux repository</a>
              </div>
            </div>
            <p v-if="downloadGroups.length === 0" class="download-options__fallback">
              Latest installers are listed on <a :href="RELEASES_URL">GitHub Releases</a>.
            </p>
            <p class="download-options__all">
              <a :href="RELEASES_URL">All files and checksums on GitHub Releases</a>
            </p>
          </div>
        </UiCollapsible>
      </div>
    </div>
  </section>
</template>
