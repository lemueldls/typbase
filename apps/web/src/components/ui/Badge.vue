<script setup lang="ts">
withDefaults(
  defineProps<{
    /** Semantic color pair. */
    tone?: "neutral" | "accent" | "ok" | "warning" | "danger" | "info";
    /** Soft fills a tinted surface, solid fills the tone, outline is transparent. */
    variant?: "soft" | "solid" | "outline";
    /** Small uses the 2xs text step, default uses xs. */
    size?: "small" | "default";
    /** Pill is the default, rounded uses the small corner radius. */
    shape?: "pill" | "rounded";
  }>(),
  { tone: "neutral", variant: "soft", size: "small", shape: "pill" },
);
</script>

<template>
  <span
    class="ui-badge"
    :class="[
      `ui-badge--${tone}`,
      `ui-badge--${variant}`,
      `ui-badge--${size}`,
      { 'ui-badge--rounded': shape === 'rounded' },
    ]"
  >
    <slot />
  </span>
</template>
