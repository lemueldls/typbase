<script setup lang="ts">
const { displayed, open, settle } = useConfirm();
</script>

<template>
  <UiConfirmDialog
    :open="open"
    :title="displayed?.title ?? ''"
    :description="displayed?.description"
    :details="displayed?.details"
    :confirm-label="displayed?.confirmLabel"
    :cancel-label="displayed?.cancelLabel"
    :danger="displayed?.danger"
    @update:open="(value) => !value && settle(false)"
    @confirm="settle(true)"
  />
</template>
