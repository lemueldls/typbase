<script setup lang="ts">
import heroPoster from "../../../../../docs/images/hero-poster.png?url";
import heroVideo from "../../../../../docs/video/hero.mp4?url";
// import BalloonSticker from "./stickers/Balloon.vue";
// import CloudSticker from "./stickers/Cloud.vue";
// import KiteSticker from "./stickers/Kite.vue";
import LogoSticker from "./stickers/LogoSticker.vue";
// import MoonSticker from "./stickers/Moon.vue";
// import NeedleSticker from "./stickers/Needle.vue";
import RingedPlanetSticker from "./stickers/RingedPlanet.vue";
// import SunSticker from "./stickers/Sun.vue";
</script>

<template>
  <section class="band band-hero">
    <span class="band-paper" aria-hidden="true"><span class="band-paper-deep" /></span>
    <div class="wrap hero2">
      <div class="hero-head">
        <div class="hero-copy">
          <h1>
            A local-first knowledge base built on
            <a href="https://typst.app" target="_blank" rel="noopener noreferrer">Typst</a>
          </h1>
          <p class="lead">
            Write notes in plain text. Typbase renders them as you go, links them together, and
            keeps them on your device. Sync over the
            <a href="https://atproto.com" target="_blank" rel="noopener noreferrer">Atmosphere</a>
            when you need it.
          </p>
          <div class="buttons">
            <UiButton as="a" href="/app" variant="primary" size="large"
              >Open in your browser</UiButton
            >
            <UiButton
              as="a"
              href="https://github.com/lemueldls/typbase/releases/latest"
              size="large"
              target="_blank"
              rel="noopener noreferrer"
            >
              Download
            </UiButton>
          </div>
        </div>
        <LogoSticker class="hero-logo" />
      </div>
      <div class="media">
        <div class="frame">
          <video
            id="tourv"
            muted
            playsinline
            controls
            preload="metadata"
            :poster="heroPoster"
            aria-label="Typbase walkthrough in four chapters"
          >
            <source :src="heroVideo" type="video/mp4" />
          </video>
        </div>
        <RingedPlanetSticker class="pos float" style="width: 100px; top: -46px; left: -28px" />
        <!-- <BalloonSticker class="pos float" style="width: 100px; top: -46px; left: -28px" /> -->
        <!-- <NeedleSticker class="pos float" style="width: 104px; top: -60px; right: -40px" /> -->
        <!-- <SunSticker class="pos float only-light" style="width: 100px; top: -46px; left: -28px" /> -->
        <!-- <MoonSticker class="pos float only-dark" style="width: 90px; top: -40px; left: -24px" /> -->
        <!-- <CloudSticker class="pos float" style="width: 150px; bottom: -56px; right: -52px" /> -->
        <!-- <KiteSticker class="pos float" style="width: 116px; bottom: -60px; left: -34px" /> -->
      </div>
      <ul class="chap chaps">
        <li>
          <UiButton data-a="17.5" data-b="28" aria-pressed="false">
            <b>Write</b>
            <span>Edit prose, math, and code inline. Typbase renders it as you type.</span>
          </UiButton>
        </li>
        <li>
          <UiButton data-a="6" data-b="14" aria-pressed="false">
            <b>Link</b>
            <span>Type a page title to link it. Autocomplete finds the target for you.</span>
          </UiButton>
        </li>
        <li>
          <UiButton data-a="29" data-b="39" aria-pressed="false">
            <b>Compute and format</b>
            <span>Change a value and tables update. Restyle headings with one Typst rule.</span>
          </UiButton>
        </li>
        <li>
          <UiButton data-a="41" data-b="55.8" aria-pressed="false">
            <b>Backlinks and graph</b>
            <span>See what links here, then open the graph to explore your workspace.</span>
          </UiButton>
        </li>
      </ul>
    </div>
  </section>
</template>
