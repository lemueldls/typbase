<script setup lang="ts">
import { presenceInitials } from "~/lib/presence";

const props = withDefaults(
  defineProps<{
    name: string;
    color: string;
    avatar?: string | null;
    size?: "xs" | "sm" | "md";
  }>(),
  { avatar: null, size: "sm" },
);

const failed = ref(false);
watch(
  () => props.avatar,
  () => {
    failed.value = false;
  },
);

const initials = computed(() => presenceInitials(props.name));
const showImage = computed(() => Boolean(props.avatar) && !failed.value);
</script>

<template>
  <span
    class="presence-avatar"
    :class="`presence-avatar--${size}`"
    :style="{ '--peer-color': color }"
    aria-hidden="true"
  >
    <img
      v-if="showImage"
      class="presence-avatar__image"
      :src="avatar ?? undefined"
      alt=""
      @error="failed = true"
    />
    <span v-else class="presence-avatar__initials">{{ initials }}</span>
  </span>
</template>

<style>
.presence-avatar {
  --presence-avatar-size: 1.25rem;

  overflow: hidden;
  display: inline flex;
  flex: none;
  align-items: center;
  justify-content: center;

  inline-size: var(--presence-avatar-size);
  block-size: var(--presence-avatar-size);
  border-radius: 50%;

  font-family: var(--font-mono);
  font-size: 0.625rem;
  font-weight: 600;
  line-height: 1;
  color: #fff;

  background: color-mix(in srgb, var(--peer-color) 78%, #111);
  box-shadow: 0 0 0 2px var(--color-surface);
}

.presence-avatar--xs {
  --presence-avatar-size: 1.125rem;

  font-size: 0.5rem;
  box-shadow: 0 0 0 1.5px var(--color-surface);
}

.presence-avatar--md {
  --presence-avatar-size: 1.75rem;

  font-size: 0.6875rem;
}

.presence-avatar__image {
  display: block flow;
  inline-size: 100%;
  block-size: 100%;
  object-fit: cover;
}

.presence-avatar__initials {
  pointer-events: none;
  user-select: none;
}
</style>
