<script setup lang="ts">
import { useTemplateRef } from "vue";

import "~/assets/css/landing.css";
import { useLandingPage } from "~/composables/landing";

import StickerDefs from "./landing/stickers/Defs.vue";

/**
 * Shared landing view for `/` and `/welcome`. Keep workspace, engine, and sync
 * imports out so both routes prerender as static pages.
 */

const root = useTemplateRef<HTMLElement>("root");
useLandingPage(root);

useSeoMeta({
  title: "Typbase: a local-first knowledge base built on Typst",
  description:
    "A local-first knowledge base built on Typst. Write and link notes on your device, with optional sync over the Atmosphere.",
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
      <LandingIdeas />
      <!-- <LandingOwnership /> -->
      <LandingAtmosphere />
      <LandingFaq />
      <LandingDownload />
    </main>
    <LandingFooter />
  </div>
</template>
