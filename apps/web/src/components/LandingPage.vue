<script setup lang="ts">
import { useTemplateRef } from "vue";

import "~/assets/css/landing.css";
import { useLandingPage } from "~/composables/landing";

import StickerDefs from "./landing/stickers/Defs.vue";

const root = useTemplateRef<HTMLElement>("root");
useLandingPage(root);

useSeoMeta({
  title: "Typbase: a local-first knowledge base built on Typst",
  description:
    "A local-first knowledge base built on Typst. Write and link notes on your device, with optional sync, sharing, and publishing over the Atmosphere.",
  ogTitle: "Typbase",
  ogDescription: "A local-first knowledge base built on Typst.",
});
</script>

<template>
  <div ref="root" class="landing">
    <StickerDefs />
    <LandingHeader />
    <main id="top">
      <LandingHero />
      <LandingFeatures />
      <LandingAtmosphere />
      <LandingFaq />
      <LandingDownload />
    </main>
    <LandingFooter />
  </div>
</template>
