<script setup lang="ts">
import { backdropFor } from "@typbase/skin";

/** Colors a mini app window draws from. `backdrop` falls back to a derived plane. */
interface ThemeThumbPalette {
  surface: string;
  surface2: string;
  surface3: string;
  text: string;
  accent: string;
  code: string;
  backdrop?: string;
}

const props = defineProps<{
  palette: ThemeThumbPalette;
  mode: "light" | "dark";
}>();

const vars = computed(() => ({
  "--theme-thumb-backdrop": props.palette.backdrop ?? backdropFor(props.palette, props.mode),
  "--theme-thumb-surface": props.palette.surface,
  "--theme-thumb-surface-2": props.palette.surface2,
  "--theme-thumb-text": props.palette.text,
  "--theme-thumb-accent": props.palette.accent,
  "--theme-thumb-code": props.palette.code,
}));
</script>

<template>
  <span class="theme-thumb" :style="vars" aria-hidden="true">
    <span class="theme-thumb__rail">
      <span class="theme-thumb__mark" />
      <span class="theme-thumb__nav theme-thumb__nav--active" />
      <span class="theme-thumb__nav" />
      <span class="theme-thumb__nav theme-thumb__nav--short" />
    </span>
    <span class="theme-thumb__page">
      <span class="theme-thumb__heading" />
      <span class="theme-thumb__line" />
      <span class="theme-thumb__line theme-thumb__line--short" />
      <span class="theme-thumb__footer">
        <span class="theme-thumb__pill" />
        <span class="theme-thumb__code" />
      </span>
    </span>
  </span>
</template>

<style>
.theme-thumb {
  overflow: hidden;
  display: block grid;
  grid-template-columns: 1.4rem minmax(0, 1fr);
  gap: 0.35rem;

  block-size: 4.75rem;
  padding: 0.35rem;
  border: 1px solid rgb(127 127 127 / 24%);
  border-radius: var(--radius-sm);

  background: var(--theme-thumb-backdrop);
}

.theme-thumb__rail {
  display: block flex;
  flex-direction: column;
  gap: 0.3rem;
  padding-block-start: 0.1rem;
}

.theme-thumb__mark {
  inline-size: 0.55rem;
  block-size: 0.55rem;
  border-radius: calc(var(--radius-xs) * 0.8);
  background: var(--theme-thumb-accent);
}

.theme-thumb__nav {
  inline-size: 100%;
  block-size: 0.2rem;
  border-radius: var(--radius-full);
  background: color-mix(in srgb, var(--theme-thumb-text) 32%, transparent);
}

.theme-thumb__nav--active {
  block-size: 0.45rem;
  background: var(--theme-thumb-surface-2);
}

.theme-thumb__nav--short {
  inline-size: 68%;
}

.theme-thumb__page {
  display: block flex;
  flex-direction: column;
  gap: 0.28rem;

  min-inline-size: 0;
  padding-block: 0.4rem;
  padding-inline: 0.45rem;
  border: 1px solid color-mix(in srgb, var(--theme-thumb-text) 10%, transparent);
  border-radius: calc(var(--radius-sm) * 0.8);

  background: var(--theme-thumb-surface);
  box-shadow: 0 1px 2px rgb(0 0 0 / 14%);
}

.theme-thumb__heading {
  inline-size: 55%;
  block-size: 0.3rem;
  border-radius: var(--radius-full);

  opacity: 0.9;
  background: var(--theme-thumb-text);
}

.theme-thumb__line {
  block-size: 0.18rem;
  border-radius: var(--radius-full);
  opacity: 0.38;
  background: var(--theme-thumb-text);
}

.theme-thumb__line--short {
  inline-size: 65%;
}

.theme-thumb__footer {
  display: block flex;
  gap: 0.3rem;
  align-items: center;
  margin-block-start: auto;
}

.theme-thumb__pill {
  inline-size: 1.35rem;
  block-size: 0.4rem;
  border-radius: var(--radius-full);
  background: var(--theme-thumb-accent);
}

.theme-thumb__code {
  inline-size: 1.6rem;
  block-size: 0.4rem;
  border: 1px solid color-mix(in srgb, var(--theme-thumb-text) 12%, transparent);
  border-radius: calc(var(--radius-xs) * 0.8);

  background: var(--theme-thumb-code);
}
</style>
