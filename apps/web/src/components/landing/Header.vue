<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";

import { toggleLandingTheme, watchLandingTheme, type LandingTheme } from "~/lib/landing/theme";

const theme = ref<LandingTheme>("light");
const menuOpen = ref(false);
const themeIcon = computed(() => (theme.value === "dark" ? "light_mode" : "dark_mode"));
const themeLabel = computed(() =>
  theme.value === "dark" ? "Switch to light theme" : "Switch to dark theme",
);

let stopThemeWatch: (() => void) | undefined;
let desktopQuery: MediaQueryList | undefined;

function onThemeClick(): void {
  theme.value = toggleLandingTheme();
}

function closeMenu(): void {
  menuOpen.value = false;
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === "Escape") closeMenu();
}

function onDesktopChange(event: MediaQueryListEvent): void {
  if (event.matches) closeMenu();
}

onMounted(() => {
  stopThemeWatch = watchLandingTheme((next) => {
    theme.value = next;
  });
  window.addEventListener("keydown", onKeydown);
  desktopQuery = window.matchMedia("(min-width: 53.8125rem)");
  desktopQuery.addEventListener("change", onDesktopChange);
});

onBeforeUnmount(() => {
  stopThemeWatch?.();
  window.removeEventListener("keydown", onKeydown);
  desktopQuery?.removeEventListener("change", onDesktopChange);
});
</script>

<template>
  <header :class="{ 'nav-open': menuOpen }">
    <div class="wrap">
      <a class="brand" href="/welcome" aria-label="Typbase home">
        <!-- <img src="/typbase.svg" alt="" width="44" height="44" /> -->
        <span>Typ<b>base</b></span>
      </a>
      <nav id="landing-nav" aria-label="Main" @click="closeMenu">
        <a href="#features">Features</a>
        <!-- <a href="#yours">Your notes</a> -->
        <a href="#atmosphere">Sync</a>
        <a href="#faq">FAQ</a>
        <a href="#download">Download</a>
        <a href="https://docs.typbase.at" target="_blank" rel="noopener noreferrer">Docs</a>
        <a href="https://github.com/lemueldls/typbase" target="_blank" rel="noopener noreferrer"
          >GitHub</a
        >
      </nav>
      <div class="header-actions">
        <UiIconButton
          class="theme"
          variant="plain"
          :icon="themeIcon"
          :label="themeLabel"
          :size="20"
          @click="onThemeClick"
        />
        <UiIconButton
          class="nav-toggle"
          variant="plain"
          :icon="menuOpen ? 'close' : 'menu'"
          :label="menuOpen ? 'Close navigation' : 'Open navigation'"
          :size="20"
          :aria-expanded="menuOpen"
          aria-controls="landing-nav"
          @click="menuOpen = !menuOpen"
        />
      </div>
    </div>
  </header>
</template>
