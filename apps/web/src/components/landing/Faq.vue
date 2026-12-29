<script setup lang="ts">
import { ref } from "vue";

import { SPACES_BETA_URL } from "~/lib/projectLinks";

import BalloonSticker from "./stickers/Balloon.vue";

const open = ref<string>();
</script>

<template>
  <section class="band band-faq" id="faq">
    <span class="band-paper" aria-hidden="true">
      <span class="band-paper-edge" />
    </span>
    <div class="wrap">
      <BalloonSticker
        class="pos float"
        style="inset-block-start: 0; inset-inline-end: 3%; inline-size: 140px"
      />
      <h2>Frequently asked questions</h2>
      <UiAccordion v-model:open="open" class="faq">
        <UiAccordionItem value="account">
          <template #trigger>Do I need an account?</template>
          <p>
            No. You can write locally without signing in. An Atmosphere account is only needed for
            sync, collaboration, and publishing.
          </p>
        </UiAccordionItem>
        <UiAccordionItem value="offline">
          <template #trigger>Does it work offline?</template>
          <p>
            Yes. Writing, search, and rendering work without a connection. Sync and publishing need
            one.
          </p>
        </UiAccordionItem>
        <UiAccordionItem value="storage">
          <template #trigger>Where are my notes stored?</template>
          <p>
            In your browser’s private storage on the web, or on your own disk in the desktop and
            mobile apps.
          </p>
        </UiAccordionItem>
        <UiAccordionItem value="privacy">
          <template #trigger>Who can read my synced notes?</template>
          <p>
            Synced workspaces live in a
            <a :href="SPACES_BETA_URL" target="_blank" rel="noopener noreferrer"
              >permissioned atproto Space</a
            >
            on your account, separate from public data. Only you and accounts you invite to a
            workspace can read it, and it isn’t posted publicly. Your account provider can still
            read it, and data isn’t end-to-end encrypted. Pages and sites you publish are public.
            See <a href="/privacy">Privacy</a> for details.
          </p>
        </UiAccordionItem>
        <UiAccordionItem value="export">
          <template #trigger>Can I export my notes?</template>
          <p>
            Yes. Export pages as HTML, PDF, SVG, or Markdown, or export a complete Typst project
            with every file it needs.
          </p>
        </UiAccordionItem>
        <UiAccordionItem value="typst">
          <template #trigger>Do I need to know Typst?</template>
          <p>
            Not much. The basics take a few minutes to learn, and the
            <a href="https://typst.app/docs" target="_blank" rel="noopener noreferrer"
              >Typst docs</a
            >
            cover the rest.
          </p>
        </UiAccordionItem>
        <UiAccordionItem value="plugins">
          <template #trigger>Can I add plugins?</template>
          <p>Yes. Plugins are written in Typst and can add sidebar widgets, panes, and windows.</p>
        </UiAccordionItem>
        <UiAccordionItem value="platforms">
          <template #trigger>What platforms does Typbase run on?</template>
          <p>The web, macOS, Windows, Linux, and Android.</p>
        </UiAccordionItem>
      </UiAccordion>
    </div>
  </section>
</template>
