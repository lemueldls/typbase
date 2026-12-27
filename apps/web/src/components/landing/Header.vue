<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";

import { toggleLandingTheme, watchLandingTheme, type LandingTheme } from "~/lib/landing/theme";

const theme = ref<LandingTheme>("light");
const themeIcon = computed(() => (theme.value === "dark" ? "light_mode" : "dark_mode"));
const themeLabel = computed(() =>
  theme.value === "dark" ? "Switch to light theme" : "Switch to dark theme",
);

let stopThemeWatch: (() => void) | undefined;

function onThemeClick(): void {
  theme.value = toggleLandingTheme();
}

onMounted(() => {
  stopThemeWatch = watchLandingTheme((next) => {
    theme.value = next;
  });
});

onBeforeUnmount(() => {
  stopThemeWatch?.();
});
</script>

<template>
  <header>
    <div class="wrap">
      <a class="brand" href="/welcome" aria-label="Typbase home">
        <!-- <img src="/typbase.svg" alt="" width="44" height="44" /> -->
        <span>Typ<b>base</b></span>
      </a>
      <nav aria-label="Main">
        <a href="#explain">Features</a>
        <!-- <a href="#yours">Your notes</a> -->
        <a href="#atmosphere">Sync</a>
        <a href="#faq">FAQ</a>
        <a href="#download">Download</a>
        <a href="https://docs.typbase.at" target="_blank" rel="noopener noreferrer">Docs</a>
        <a href="https://github.com/lemueldls/typbase" target="_blank" rel="noopener noreferrer"
          >GitHub</a
        >
      </nav>
      <UiIconButton
        class="theme"
        variant="plain"
        :icon="themeIcon"
        :label="themeLabel"
        :size="20"
        @click="onThemeClick"
      />
    </div>
  </header>
</template>
