<script setup lang="ts">
/**
 * Canonical landing page at `/`. Returning visitors with saved app state are
 * sent to `/app`; `/welcome` renders the same view as an explicit escape hatch.
 */
</script>

<template>
  <LandingPage />
  <div class="app-redirect-splash" aria-hidden="true">
    <BootSplash :steps="[]" />
  </div>
</template>
