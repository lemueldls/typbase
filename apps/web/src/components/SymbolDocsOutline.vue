<script setup lang="ts">
import type { DocsOutlineNode } from "~/lib/docsOutline";

defineOptions({ name: "SymbolDocsOutline" });
defineProps<{ nodes: DocsOutlineNode[] }>();
const emit = defineEmits<{ (e: "select", id: string): void }>();
</script>

<template>
  <ul class="symbol-docs__outline-list">
    <li v-for="node in nodes" :key="node.id" class="symbol-docs__outline-node">
      <button type="button" class="symbol-docs__outline-item" @click="emit('select', node.id)">
        {{ node.text }}
      </button>
      <SymbolDocsOutline
        v-if="node.children.length > 0"
        :nodes="node.children"
        @select="emit('select', $event)"
      />
    </li>
  </ul>
</template>
