<script setup lang="ts">
import type { PluginSurfaceKind } from "@typbase/typing";

import type { PluginSurfaceState } from "~/composables/plugins";

import { attachPluginSurface, type PluginSurfaceHandle } from "~/lib/plugins/surface";

const props = withDefaults(
  defineProps<{
    instanceId: string;
    /** Which manifest surface to render for this instance. */
    surface: PluginSurfaceKind;
    title?: string;
    /** Widgets size to their content. Panes and windows fill. */
    autoHeight?: boolean;
    minHeight?: number;
    maxHeight?: number;
  }>(),
  { minHeight: 72, maxHeight: 460, autoHeight: false },
);

const plugins = usePlugins();
const router = useRouter();
const host = useTemplateRef<HTMLDivElement>("host");
const height = ref(props.minHeight);
const state = shallowRef<PluginSurfaceState>();
const showLoading = ref(false);
let loadingTimer: ReturnType<typeof setTimeout> | undefined;

/** Plugin compiles are usually quick. Hold the placeholder back to avoid a flash. */
const LOADING_DELAY_MS = 150;

let handle: PluginSurfaceHandle | undefined;
let unsubscribe: (() => void) | undefined;

watch(
  () => state.value?.status,
  (status) => {
    if (loadingTimer) clearTimeout(loadingTimer);
    loadingTimer = undefined;

    if (status !== "loading") {
      showLoading.value = false;
      return;
    }
    if (showLoading.value) return;

    loadingTimer = setTimeout(() => {
      loadingTimer = undefined;
      if (state.value?.status === "loading") showLoading.value = true;
    }, LOADING_DELAY_MS);
  },
);

function openStudio(): void {
  const instance = plugins.instanceById(props.instanceId);
  void router.push({
    path: "/plugins",
    query: instance ? { plugin: instance.pluginId } : undefined,
  });
}

onMounted(() => {
  const element = host.value;
  if (!element) return;

  handle = attachPluginSurface(element, {
    styles: state.value?.styles,
    components: plugins.hostComponentsOf(props.instanceId),
    onAction: (action) => void plugins.dispatch(props.instanceId, props.surface, action),
    onError: (message) => console.warn(`[plugins] ${message}`),
    onHeight: props.autoHeight
      ? (next) => {
          height.value = Math.max(props.minHeight, Math.min(props.maxHeight, next));
        }
      : undefined,
  });

  unsubscribe = plugins.subscribe(props.instanceId, props.surface, (next) => {
    state.value = next;
    if (next.status === "ok") handle?.render(next.html, next.styles);
  });
});

onBeforeUnmount(() => {
  if (loadingTimer) clearTimeout(loadingTimer);
  loadingTimer = undefined;
  unsubscribe?.();
  handle?.destroy();
});
</script>

<template>
  <div
    class="plugin-surface-wrap"
    :class="{ 'plugin-surface-wrap--auto': autoHeight }"
    :style="autoHeight ? { minHeight: `${minHeight}px`, maxHeight: `${maxHeight}px` } : undefined"
  >
    <div v-if="state?.status === 'error'" class="plugin-surface__error">
      <p class="plugin-surface__error-text">
        {{ state.error || $t("plugins.renderFailed") }}
      </p>
      <UiButton size="small" variant="ghost" @click="openStudio">
        {{ $t("plugins.develop") }}
      </UiButton>
    </div>
    <div
      v-show="state?.status !== 'error'"
      ref="host"
      class="plugin-surface"
      :class="{ 'plugin-surface--auto': autoHeight }"
      :style="autoHeight ? { height: `${height}px` } : undefined"
      :title="title"
    />

    <div
      v-if="state?.status === 'loading' && showLoading"
      class="plugin-surface__loading"
      role="status"
      aria-live="polite"
    >
      <span class="plugin-surface__spinner" aria-hidden="true" />
      <span>{{ $t("plugins.loading") }}</span>
    </div>
  </div>
</template>

<style>
.plugin-surface-wrap {
  position: relative;

  display: block flex;
  flex-direction: column;

  inline-size: 100%;
  block-size: 100%;
  min-block-size: 0;
}

.plugin-surface-wrap--auto {
  block-size: auto;
}

.plugin-surface {
  display: block flow;
  inline-size: 100%;
  block-size: 100%;
  min-block-size: 0;
}

.plugin-surface-wrap--auto .plugin-surface {
  block-size: auto;
  min-block-size: 4rem;
}

.plugin-surface__error {
  display: block grid;
  gap: var(--space-2);
  justify-items: start;

  padding: var(--space-3);
  border-radius: max(0px, calc(var(--radius-md) - var(--space-1-5)));

  font-size: var(--text-sm);
  color: var(--color-danger);

  background: var(--color-danger-soft);
}

.plugin-surface__error-text {
  margin: 0;
  overflow-wrap: anywhere;
}

.plugin-surface__loading {
  pointer-events: none;

  position: absolute;
  z-index: 1;
  inset: 0;

  display: block flex;
  gap: var(--space-2);
  align-items: center;
  justify-content: center;

  padding: var(--space-3);

  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}

.plugin-surface__spinner {
  flex: none;

  inline-size: calc(0.95rem * var(--ui-size));
  block-size: calc(0.95rem * var(--ui-size));
  border: 2px solid color-mix(in srgb, var(--color-accent) 25%, transparent);
  border-block-start-color: var(--color-accent);
  border-radius: 50%;

  animation: plugin-surface-spin 0.7s linear infinite;
}

@keyframes plugin-surface-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .plugin-surface__spinner {
    animation-duration: 1.6s;
  }
}
</style>
