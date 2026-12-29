<script setup lang="ts">
import type { ChatMessage as ChatMessageRecord, ChatToolRun } from "@typbase/typing";

import { summarizeDiagnostics } from "~/lib/ai/verify";

const props = defineProps<{
  message: ChatMessageRecord;
  /** HTML from the last progressive/final render, when there is one. */
  html?: string;
  tools: ChatToolRun[];
  streaming: boolean;
}>();

const emit = defineEmits<{
  (e: "insert"): void;
  (e: "createPage"): void;
  (e: "repair"): void;
}>();

const { t } = useI18n();
const sourceOpen = ref(false);
const toolsOpen = ref(false);
const toolNames = computed(() =>
  props.tools
    .map((tool) => tool.name)
    .join(", ")
    .slice(0, 80),
);

const isAssistant = computed(() => props.message.role === "assistant");
const hasSource = computed(() => props.message.source.trim().length > 0);
const busy = computed(
  () => props.message.status === "streaming" || props.message.status === "verifying",
);
const problem = computed(
  () => props.message.status === "unverified" || props.message.status === "error",
);

const statusLabel = computed(() => {
  switch (props.message.status) {
    case "streaming":
      return t("chat.statusStreaming");
    case "verifying":
      return t("chat.statusVerifying");
    case "repairing":
      return t("chat.statusRepairing");
    case "verified":
      return t("chat.statusVerified");
    case "unverified":
      return t("chat.statusUnverified");
    case "aborted":
      return t("chat.statusAborted");
    case "error":
      return t("chat.statusError");
    default:
      return "";
  }
});

async function copySource(): Promise<void> {
  try {
    await navigator.clipboard.writeText(props.message.source);
  } catch {
    // Clipboard permissions are optional. The source toggle still shows it.
  }
}
</script>

<template>
  <article
    v-if="message.role === 'user'"
    class="chat-message chat-message--user"
    :data-status="message.status"
  >
    <p class="chat-message__text">{{ message.source }}</p>
  </article>

  <article v-else class="chat-message chat-message--assistant" :data-status="message.status">
    <UiBadge v-if="message.repairOf" class="chat-message__badge">
      {{ $t("chat.repairBadge") }}
    </UiBadge>

    <div v-if="html" class="chat-message__render" v-html="html" />

    <div v-else-if="!hasSource && busy" class="chat-message__thinking" role="status">
      <span class="chat-message__spinner" aria-hidden="true" />
      <span>{{ statusLabel }}</span>
    </div>

    <pre v-else-if="hasSource" class="chat-message__raw">{{ message.source }}</pre>

    <UiCollapsible
      v-if="tools.length"
      v-model:open="toolsOpen"
      class="chat-message__tools"
      :chevron="false"
    >
      <template #trigger>
        {{ $t("chat.toolsUsed", { count: tools.length }) }}
        <span v-if="toolNames"> · {{ toolNames }}</span>
      </template>
      <div v-for="tool in tools" :key="tool.id" class="chat-message__tool">
        <code>{{ tool.name }}</code>
        <pre>{{ tool.output }}</pre>
      </div>
    </UiCollapsible>

    <div v-if="message.error" class="chat-message__error" role="alert">
      {{ message.error }}
    </div>

    <ul v-if="problem && message.diagnostics.length" class="chat-message__diagnostics">
      <li v-for="(diagnostic, index) in message.diagnostics.slice(0, 6)" :key="index">
        {{ diagnostic.message }}
      </li>
    </ul>

    <div class="chat-message__footer">
      <span class="chat-message__status" :data-status="message.status">
        <span v-if="busy" class="chat-message__spinner" aria-hidden="true" />
        <MsIcon
          v-else-if="message.status === 'verified'"
          name="check_circle"
          :size="14"
          aria-hidden="true"
        />
        <MsIcon v-else-if="problem" name="error" :size="14" aria-hidden="true" />
        <MsIcon v-else name="stop_circle" :size="14" aria-hidden="true" />
        {{ statusLabel }}
        <template v-if="message.status === 'unverified' && message.diagnostics.length">
          · {{ summarizeDiagnostics(message.diagnostics) }}
        </template>
      </span>

      <span class="chat-message__spacer" />

      <template v-if="isAssistant && hasSource && !streaming">
        <UiButton size="small" variant="ghost" @click="sourceOpen = !sourceOpen">
          {{ sourceOpen ? $t("chat.hideSource") : $t("chat.showSource") }}
        </UiButton>
        <UiButton size="small" variant="ghost" @click="copySource">
          {{ $t("chat.copy") }}
        </UiButton>
        <UiButton v-if="problem" size="small" variant="ghost" @click="emit('repair')">
          {{ $t("chat.repair") }}
        </UiButton>
        <UiButton size="small" variant="ghost" @click="emit('insert')">
          {{ $t("chat.insert") }}
        </UiButton>
        <UiButton size="small" variant="ghost" @click="emit('createPage')">
          {{ $t("chat.createPage") }}
        </UiButton>
      </template>
    </div>

    <pre v-if="sourceOpen" class="chat-message__source">{{ message.source }}</pre>
  </article>
</template>

<style>
.chat-message {
  display: block flex;
  flex-direction: column;
  gap: var(--space-2);

  padding-block: var(--space-3);
  padding-inline: var(--space-3-5);
  border-radius: var(--radius-md);

  overflow-wrap: anywhere;
}

.chat-message--user {
  align-self: flex-end;
  max-inline-size: min(85%, 42rem);
  border: 1px solid color-mix(in srgb, var(--color-accent) 25%, transparent);
  background: var(--color-accent-soft);
}

.chat-message--assistant {
  align-self: stretch;
  border: 1px solid var(--color-border);
  background: var(--color-surface-2);
}

.chat-message__text {
  margin: 0;
  white-space: pre-wrap;
}

.chat-message__render > * + * {
  margin-block-start: 0.6em;
}

.chat-message__render ul,
.chat-message__render ol {
  padding-inline-start: 1.4em;
}

.chat-message__render pre {
  overflow: auto;
  padding: var(--space-2);
  border-radius: var(--radius-sm);
  background: var(--color-code);
}

.chat-message__render a {
  color: var(--color-accent);
}

.chat-message__raw,
.chat-message__source {
  overflow: auto;

  margin: 0;
  padding: var(--space-2);
  border-radius: var(--radius-sm);

  font-family: var(--font-mono);
  font-size: var(--text-sm);
  white-space: pre-wrap;

  background: var(--color-code);
}

.chat-message__source {
  max-block-size: 20rem;
}

.chat-message__thinking {
  display: inline flex;
  gap: var(--space-2);
  align-items: center;

  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}

.chat-message__spinner {
  flex: none;

  inline-size: 0.85rem;
  block-size: 0.85rem;
  border: 2px solid color-mix(in srgb, var(--color-accent) 25%, transparent);
  border-block-start-color: var(--color-accent);
  border-radius: 50%;

  animation: chat-spin 0.7s linear infinite;
}

@keyframes chat-spin {
  to {
    transform: rotate(360deg);
  }
}

.chat-message__badge {
  align-self: flex-start;
}

.chat-message__tools {
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}

.chat-message__tool {
  margin-block-start: var(--space-1);
}

.chat-message__tool pre {
  overflow: auto;

  max-block-size: 12rem;
  margin-block: var(--space-1) 0;
  margin-inline: 0;
  padding: var(--space-1-5);
  border-radius: var(--radius-xs);

  font-family: var(--font-mono);
  font-size: var(--text-xs);
  white-space: pre-wrap;

  background: var(--color-code);
}

.chat-message__error {
  padding-block: var(--space-1-5);
  padding-inline: var(--space-2);
  border-radius: var(--radius-sm);

  font-size: var(--text-sm);
  color: var(--color-danger);

  background: var(--color-danger-soft);
}

.chat-message__diagnostics {
  margin: 0;
  padding-inline-start: var(--space-4);
  font-size: var(--text-sm);
  color: var(--color-danger);
}

.chat-message__footer {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-1);
  align-items: center;
}

.chat-message__spacer {
  flex: 1;
}

.chat-message__status {
  display: inline flex;
  gap: var(--space-1);
  align-items: center;

  font-size: var(--text-xs);
  color: var(--color-text-secondary);
}

.chat-message__status[data-status="unverified"],
.chat-message__status[data-status="error"] {
  color: var(--color-danger);
}
</style>
