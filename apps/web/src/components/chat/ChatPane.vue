<script setup lang="ts">
import type { ChatMessage } from "@typbase/typing";

import { useChat, takeChatSeed } from "~/composables/chat";
import { pushToast } from "~/composables/toasts";
import { useWorkspace } from "~/composables/workspace";
import { engineAvailable } from "~/lib/engineHealth";
import { sectionsOf } from "~/lib/engineSyntax";
import { refreshSections, toSections } from "~/lib/sections";

const props = defineProps<{ threadId: string; docked?: boolean }>();

const emit = defineEmits<{
  (e: "close"): void;
  (e: "expand"): void;
  (e: "openPage", id: string): void;
  (e: "openThread", id: string): void;
}>();

const { t } = useI18n();
const {
  threads,
  chatRevision,
  startThread,
  readMessages: readChatMessages,
  send,
  stop,
  repair,
  deleteThread,
  isStreaming,
  rendered,
  tools,
  providers,
} = useChat();
const { workspace } = useWorkspace();
const { confirm } = useConfirm();

const messages = ref<ChatMessage[]>([]);
const draft = ref("");
const selection = ref<string | null>(null);
const contextPageId = ref<string | null>(null);
const confirmDeleteOpen = ref(false);
const threadMenuOpen = ref(false);
const bodyRef = useTemplateRef<HTMLElement>("body");

const seed = takeChatSeed();
if (seed && seed.threadId === props.threadId) {
  selection.value = seed.selection;
  contextPageId.value = seed.pageId;
}

/**
 * Thread metadata lives in the workspace doc's `chats` map, so title,
 * provider, model, and page edits show up without an engine event.
 */
const thread = useWorkspaceValue(workspace, ["chats"], (store) => store.getChat(props.threadId));

const threadTitle = computed(() => thread.value?.title ?? t("chat.title"));
const busy = computed(() => isStreaming(props.threadId));
/** The page this thread is about. The open seed can override the stored id. */
const contextPage = useWorkspaceValue(
  workspace,
  ["pages"],
  (store) => {
    const id = contextPageId.value ?? thread.value?.pageId ?? null;

    return id ? (store.getPage(id) ?? null) : null;
  },
  null,
);
const pageTitle = computed(() => contextPage.value?.title ?? null);
/** All pages, for the composer's page picker. */
const pages = useWorkspaceValue(workspace, ["pages"], (store) => store.listPages(), []);

const providerId = computed(() => thread.value?.providerId ?? null);
const model = computed(() => thread.value?.model ?? null);
async function reload(): Promise<void> {
  messages.value = await readChatMessages(props.threadId);
}

async function scrollToBottom(smooth = false): Promise<void> {
  await nextTick();
  const body = bodyRef.value;
  if (!body) return;
  body.scrollTo({ top: body.scrollHeight, behavior: smooth ? "smooth" : "auto" });
}

watch(
  () => props.threadId,
  async () => {
    messages.value = [];
    await reload();
    await scrollToBottom();
  },
  { immediate: true },
);

watch(
  () => chatRevision.value,
  async () => {
    await reload();
    if (busy.value) await scrollToBottom();
  },
);

// Remote sync or another window can change the thread doc.
let offDoc: (() => void) | undefined;
watch(
  () => props.threadId,
  (id) => {
    offDoc?.();
    offDoc = undefined;
    const store = workspace.value;
    if (!store) return;

    void store
      .onChatDocChange(id, () => void reload())
      .then((off) => {
        if (props.threadId === id) offDoc = off;
        else off();
      });
  },
  { immediate: true },
);

onScopeDispose(() => offDoc?.());

async function onSend(): Promise<void> {
  const text = draft.value.trim();
  if (!text || busy.value) return;
  if (!engineAvailable()) {
    pushToast({ titleKey: "chat.engineDown", variant: "danger", duration: 4000 });

    return;
  }

  draft.value = "";
  await scrollToBottom(true);
  try {
    await send(props.threadId, text, {
      pageId: contextPageId.value ?? thread.value?.pageId ?? null,
      selection: selection.value,
    });
  } catch (error) {
    console.error("[chat] send failed:", error);
    pushToast({ titleKey: "chat.sendFailed", variant: "danger", duration: 6000 });
    draft.value = text;
  }
}

function onStop(): void {
  stop(props.threadId);
}

function updateProvider(value: string): void {
  const store = workspace.value;
  if (!store) return;
  store.updateChat(props.threadId, { providerId: value });
}

function updateModel(value: string): void {
  const store = workspace.value;
  if (!store) return;
  store.updateChat(props.threadId, { model: value || null });
}

/**
 * Re-grounds the thread on another page. A selection came from the old page
 * and would be read against the wrong text.
 */
function updateContextPage(id: string | null): void {
  const current = contextPageId.value ?? thread.value?.pageId ?? null;
  contextPageId.value = id;
  if (id !== current) selection.value = null;
  workspace.value?.updateChat(props.threadId, { pageId: id });
}

async function insertMessage(message: ChatMessage): Promise<void> {
  const store = workspace.value;
  const pageId = contextPageId.value ?? thread.value?.pageId ?? null;
  if (!store || !pageId || !store.getPage(pageId)) {
    pushToast({ titleKey: "chat.needPage", variant: "warning", duration: 4000 });

    return;
  }

  // Only the acceptance gate makes a reply safe to graft into a note. The
  // user can still insist, but the warning names the risk.
  if (message.status !== "verified") {
    const insert = await confirm({
      title: t("chat.insertUnverifiedTitle"),
      description: t("chat.insertUnverified"),
      confirmLabel: t("chat.insert"),
      danger: false,
    });
    if (!insert) return;
  }

  const next = await store.appendPageText(pageId, message.source);

  const typstState = await useTypst().catch(() => null);
  if (typstState) {
    await refreshSections(store, pageId, next, (source) =>
      engineAvailable() ? toSections(sectionsOf(typstState, source), source) : null,
    );
  }
  pushToast({ titleKey: "chat.inserted", variant: "ok", duration: 2500 });
}

async function createPageFrom(message: ChatMessage): Promise<void> {
  const store = workspace.value;
  if (!store) return;

  const heading = message.source
    .split("\n")
    .find((line) => /^=+\s+/.test(line.trim()))
    ?.replace(/^=+\s+/, "")
    .trim();
  const page = await store.createPage({
    title: heading || t("chat.newPageTitle"),
    content: message.source,
  });
  emit("openPage", page.id);
}

async function newThread(): Promise<void> {
  const created = await startThread({
    pageId: contextPageId.value ?? thread.value?.pageId ?? null,
    providerId: providerId.value,
    model: model.value,
  });
  emit("openThread", created.id);
}

async function openThread(id: string): Promise<void> {
  threadMenuOpen.value = false;
  emit("openThread", id);
}

async function confirmDelete(): Promise<void> {
  await deleteThread(props.threadId);
  confirmDeleteOpen.value = false;
  emit("close");
}

const suggestions = computed(() => [
  t("chat.suggestionSummarize"),
  t("chat.suggestionFind"),
  t("chat.suggestionExplain"),
]);

function applySuggestion(text: string): void {
  draft.value = text;
}
</script>

<template>
  <div class="chat-pane" :class="{ 'chat-pane--docked': docked }">
    <div class="chat-pane__toolbar" data-tauri-drag-region="deep">
      <slot name="nav-toggle" />
      <slot name="scope" />
      <!-- <MsIcon name="forum" :size="20" /> -->
      <UiTruncatedText class="chat-pane__title" :text="threadTitle" />

      <UiTooltip v-if="contextPage" :text="$t('chat.openContextPage')">
        <button type="button" class="chat-pane__context" @click="emit('openPage', contextPage.id)">
          <MsIcon name="description" :size="14" />
          <span class="chat-pane__context-title">
            {{ $t("chat.aboutPage", { title: contextPage.title }) }}
          </span>
        </button>
      </UiTooltip>

      <div class="chat-pane__actions">
        <slot name="rail-actions" />
        <UiMenu v-model:open="threadMenuOpen">
          <template #trigger>
            <UiIconButton icon="history" :label="$t('chat.threads')" />
          </template>
          <UiMenuItem v-for="entry in threads" :key="entry.id" @select="openThread(entry.id)">
            <MsIcon :name="entry.id === threadId ? 'forum' : 'chat_bubble'" :size="20" />
            <span class="chat-pane__thread-name">{{ entry.title }}</span>
          </UiMenuItem>
          <UiMenuSeparator />
          <UiMenuItem @select="newThread">
            <MsIcon name="add" :size="20" />
            {{ $t("chat.newThread") }}
          </UiMenuItem>
        </UiMenu>

        <UiIconButton icon="add_comment" :label="$t('chat.newThread')" @click="newThread" />
        <UiIconButton
          icon="delete"
          :label="$t('chat.deleteThread')"
          @click="confirmDeleteOpen = true"
        />
        <UiIconButton
          v-if="docked"
          icon="open_in_full"
          :label="$t('chat.expand')"
          @click="emit('expand')"
        />
        <UiIconButton icon="close" :label="$t('common.close')" @click="emit('close')" />
      </div>
    </div>

    <div ref="body" class="chat-pane__body">
      <div v-if="!messages.length" class="chat-pane__empty">
        <MsIcon name="forum" :size="32" />
        <p class="chat-pane__empty-title">{{ $t("chat.emptyTitle") }}</p>
        <p class="chat-pane__empty-hint">{{ $t("chat.emptyHint") }}</p>
        <div class="chat-pane__suggestions">
          <button
            v-for="suggestion in suggestions"
            :key="suggestion"
            type="button"
            class="chat-pane__suggestion"
            @click="applySuggestion(suggestion)"
          >
            {{ suggestion }}
          </button>
        </div>
      </div>

      <ChatMessage
        v-for="message in messages"
        :key="message.id"
        :message="message"
        :html="rendered(message.id)"
        :tools="tools(message.id)"
        :streaming="message.status === 'streaming' || message.status === 'verifying'"
        @insert="insertMessage(message)"
        @create-page="createPageFrom(message)"
        @repair="repair(threadId, message.id)"
      />
    </div>

    <ChatComposer
      v-model="draft"
      :busy="busy"
      :providers="providers"
      :provider-id="providerId"
      :model="model"
      :page-title="pageTitle"
      :pages="pages"
      :selection="selection"
      @send="onSend"
      @stop="onStop"
      @update:provider-id="updateProvider"
      @update:model="updateModel"
      @update:page="updateContextPage"
      @clear-selection="selection = null"
    />

    <UiConfirmDialog
      v-model:open="confirmDeleteOpen"
      :title="$t('chat.deleteThread')"
      :description="$t('chat.deleteConfirm')"
      @confirm="confirmDelete"
    />
  </div>
</template>

<style>
.chat-pane {
  display: block flex;
  flex-direction: column;

  min-inline-size: 0;
  block-size: 100%;
  min-block-size: 0;
}

.chat-pane__toolbar {
  display: block flex;
  gap: var(--space-2);
  align-items: center;

  min-block-size: var(--pane-header-height);
  padding: var(--pane-header-pad-x);

  background: var(--color-surface-2);
}

.chat-pane__title {
  flex: 1 1 auto;

  min-inline-size: 0;

  font-size: var(--text-xl);
  font-weight: 600;
  white-space: nowrap;
}

/* With no nav toggle or crumb before it, keep the inset the toolbar gap
   gives when they are present. */
.chat-pane__toolbar .chat-pane__title:first-child {
  margin-inline-start: var(--space-2);
}

.chat-pane__context {
  cursor: pointer;

  display: inline flex;
  flex: 0 1 auto;
  gap: var(--space-1);
  align-items: center;

  min-inline-size: 0;
  max-inline-size: 16rem;
  margin-inline-start: var(--space-2);
  padding-block: var(--space-0-5);
  padding-inline: var(--space-1-5);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);

  font-family: inherit;
  font-size: var(--text-xs);
  color: var(--color-text-secondary);

  background: var(--color-surface-2);
}

.chat-pane__context:hover,
.chat-pane__context:focus-visible {
  border-color: var(--color-accent);
  color: var(--color-text);
}

.chat-pane__context-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* The dock is narrow: a smaller title leaves room for the page chip. */
.chat-pane--docked .chat-pane__title {
  font-size: var(--text-lg);
}

.chat-pane--docked .chat-pane__context {
  max-inline-size: 10rem;
}

.chat-pane__actions {
  display: inline flex;
  gap: var(--space-2);
  align-items: center;
  margin-inline-start: auto;
}

.chat-pane__thread-name {
  overflow: hidden;
  max-inline-size: 16rem;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* .chat-pane--docked .chat-pane__actions .button--icon {
  width: var(--control-sm);
  height: var(--control-sm);
} */

.chat-pane--docked .chat-composer__row {
  flex-wrap: wrap;
}

.chat-pane--docked .chat-composer__field {
  flex: 1 1 7rem;
  min-inline-size: 0;
}

.chat-pane--docked .chat-composer__field--model {
  flex: 1 1 9rem;
  min-inline-size: 0;
}

.chat-pane--docked .chat-composer__spacer {
  display: none;
}

.chat-pane__body {
  overflow-block: auto;
  display: block flex;
  flex: 1;
  flex-direction: column;
  gap: var(--space-3);

  min-inline-size: 0;
  min-block-size: 0;
  padding-block: var(--space-3-5);
  padding-inline: var(--space-4);
}

.chat-pane__empty {
  display: block grid;
  gap: var(--space-2);
  justify-items: center;

  max-inline-size: 100%;
  margin: auto;

  color: var(--color-text-secondary);
  text-align: center;
}

.chat-pane__empty-title {
  margin: 0;
  font-weight: 600;
  color: var(--color-text);
}

.chat-pane__empty-hint {
  max-inline-size: 28rem;
  margin: 0;
  font-size: var(--text-sm);
}

.chat-pane__suggestions {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-1-5);
  justify-content: center;

  margin-block-start: var(--space-2);
}

.chat-pane__suggestion {
  cursor: pointer;

  padding-block: var(--space-1-5);
  padding-inline: var(--space-2-5);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-full);

  font-family: inherit;
  font-size: var(--text-sm);
  color: var(--color-text);

  background: var(--color-surface-2);
}

.chat-pane__suggestion:hover {
  background: var(--color-surface-3);
}
</style>
