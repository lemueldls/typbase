<script setup lang="ts">
import type { PresenceViewer } from "~/lib/presence";

import { viewerEditing } from "~/lib/presence";

const props = withDefaults(
  defineProps<{
    peers: readonly PresenceViewer[];
    mode?: "page" | "workspace";
    pageTitles?: ReadonlyMap<string, string>;
    compact?: boolean;
  }>(),
  { mode: "page", pageTitles: () => new Map<string, string>(), compact: false },
);

const emit = defineEmits<{
  (e: "select-page", pageId: string): void;
  (e: "select-peer", peer: PresenceViewer): void;
}>();

const { t } = useI18n();
const open = ref(false);
const MAX_VISIBLE = 3;

const visible = computed(() => props.peers.slice(0, MAX_VISIBLE));
const hidden = computed(() => Math.max(0, props.peers.length - MAX_VISIBLE));
watch(
  () => props.peers.length,
  (length) => {
    if (!length) open.value = false;
  },
);
const heading = computed(() =>
  props.mode === "workspace" ? t("presence.inWorkspace") : t("presence.onThisPage"),
);
const summary = computed(() => {
  const count = props.peers.length;
  if (props.mode === "workspace") {
    return count === 1 ? t("presence.workspaceOne") : t("presence.workspaceOther", { count });
  }
  return count === 1 ? t("presence.hereOne") : t("presence.hereOther", { count });
});

function status(peer: PresenceViewer): string {
  if (props.mode === "page") {
    return viewerEditing(peer) ? t("presence.editing") : t("presence.viewing");
  }
  if (!peer.pageId) return t("presence.noPage");
  const title = props.pageTitles.get(peer.pageId) ?? peer.pageId;
  return viewerEditing(peer)
    ? t("presence.editingPage", { title })
    : t("presence.viewingPage", { title });
}

function viewerHasCursor(peer: PresenceViewer): boolean {
  return Boolean(peer.cursor) && peer.cursor?.docId === peer.pageId;
}

function selectable(peer: PresenceViewer): boolean {
  return props.mode === "workspace" ? Boolean(peer.pageId) : viewerHasCursor(peer);
}

function selectPeer(peer: PresenceViewer): void {
  if (props.mode === "workspace") {
    if (!peer.pageId) return;
    open.value = false;
    emit("select-page", peer.pageId);
    return;
  }
  if (!viewerHasCursor(peer)) return;
  open.value = false;
  emit("select-peer", peer);
}
</script>

<template>
  <UiPopover v-if="peers.length" v-model:open="open" align="center" class="presence-popover">
    <template #trigger>
      <UiTooltip :text="summary">
        <button
          type="button"
          class="presence-avatars"
          :class="{ 'presence-avatars--compact': compact }"
        >
          <PresenceAvatar
            v-for="peer in visible"
            :key="peer.peer"
            :name="peer.name"
            :color="peer.color"
            :avatar="peer.avatar"
            :size="compact ? 'xs' : 'sm'"
          />
          <span v-if="hidden" class="presence-avatars__more">+{{ hidden }}</span>
        </button>
      </UiTooltip>
    </template>

    <div class="presence-popover__heading">{{ heading }}</div>
    <ul class="presence-popover__list">
      <li v-for="peer in peers" :key="peer.peer">
        <button
          v-if="selectable(peer)"
          type="button"
          class="presence-peer presence-peer--button"
          @click="selectPeer(peer)"
        >
          <PresenceAvatar :name="peer.name" :color="peer.color" :avatar="peer.avatar" size="sm" />
          <span class="presence-peer__copy">
            <span class="presence-peer__name">{{ peer.name }}</span>
            <span class="presence-peer__meta">{{ status(peer) }}</span>
          </span>
          <MsIcon
            :name="mode === 'workspace' ? 'arrow_forward' : 'my_location'"
            :size="16"
            class="presence-peer__go"
          />
        </button>
        <div v-else class="presence-peer">
          <PresenceAvatar :name="peer.name" :color="peer.color" :avatar="peer.avatar" size="sm" />
          <span class="presence-peer__copy">
            <span class="presence-peer__name">{{ peer.name }}</span>
            <span class="presence-peer__meta">{{ status(peer) }}</span>
          </span>
        </div>
      </li>
    </ul>
  </UiPopover>
</template>

<style>
.presence-avatars {
  cursor: pointer;

  display: inline flex;
  flex: none;
  gap: 0;
  align-items: center;

  block-size: var(--control-sm);
  padding: var(--space-1);
  border: none;
  border-radius: var(--radius-full);

  font: inherit;
  color: inherit;

  background: transparent;

  transition: background var(--motion-fast);
}

.presence-avatars:hover,
.presence-avatars[data-state="open"] {
  background: var(--color-surface-3);
}

.presence-avatars .presence-avatar + .presence-avatar,
.presence-avatars .presence-avatar + .presence-avatars__more {
  margin-inline-start: -0.35rem;
}

.presence-avatars--compact {
  block-size: auto;
  padding: 0;
}

.presence-avatars__more {
  display: inline flex;
  align-items: center;
  justify-content: center;

  min-inline-size: 1.25rem;
  block-size: 1.25rem;
  padding-block: 0;
  padding-inline: var(--space-1);
  border-radius: var(--radius-full);

  font-family: var(--font-mono);
  font-size: var(--text-2xs);
  font-weight: 600;
  line-height: 1;
  color: var(--color-text-secondary);

  background: var(--color-surface-3);
  box-shadow: 0 0 0 2px var(--color-surface);
}

.presence-avatars--compact .presence-avatars__more {
  min-inline-size: 1.125rem;
  block-size: 1.125rem;
  font-size: 0.5rem;
  box-shadow: 0 0 0 1.5px var(--color-surface);
}

.presence-popover {
  z-index: 65;

  inline-size: min(15rem, calc(100vi - var(--space-4)));
  padding: var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);

  background: var(--color-surface);
  box-shadow: var(--shadow-2);

  animation: ui-overlay-fade-in var(--motion-fast);
}

.presence-popover__heading {
  padding-block: var(--space-1) var(--space-2);
  padding-inline: var(--space-1-5);

  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--color-text-secondary);
}

.presence-popover__list {
  display: block flex;
  flex-direction: column;
  gap: 2px;

  margin: 0;
  padding: 0;

  list-style: none;
}

.presence-peer {
  display: block flex;
  gap: var(--space-2);
  align-items: center;

  inline-size: 100%;
  min-inline-size: 0;
  padding: var(--space-1-5);
  border: none;
  border-radius: var(--radius-sm);

  font: inherit;
  color: inherit;
  text-align: start;

  background: transparent;
}

.presence-peer--button {
  cursor: pointer;
}

.presence-peer--button:hover,
.presence-peer--button:focus-visible {
  background: var(--color-surface-2);
}

.presence-peer__copy {
  display: block flex;
  flex: 1;
  flex-direction: column;
  min-inline-size: 0;
}

.presence-peer__name {
  overflow: hidden;

  font-size: var(--text-sm);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.presence-peer__meta {
  overflow: hidden;

  font-size: var(--text-xs);
  color: var(--color-text-secondary);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.presence-peer__go {
  flex: none;
  color: var(--color-text-secondary);
}
</style>
