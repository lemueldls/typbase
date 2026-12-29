<script setup lang="ts">
import type { WorkspaceStore } from "@typbase/storage";

import SettingsSection from "~/components/settings/SettingsSection.vue";

const props = defineProps<{ store: WorkspaceStore }>();
const { t } = useI18n();
const open = ref(false);
</script>

<template>
  <SettingsSection :title="t('lichen.sectionTitle')" anchor="lichen">
    <div class="lichen-section">
      <p class="lichen-section__hint">{{ t("lichen.description") }}</p>
      <UiButton variant="plain" @click="open = true">
        {{ t("lichen.export") }}
      </UiButton>
    </div>
  </SettingsSection>

  <LichenExportDialog v-if="props.store" v-model:open="open" :store="props.store" />
</template>

<style>
.lichen-section {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: center;
  justify-content: space-between;

  padding: var(--space-3);
}

.lichen-section__hint {
  max-inline-size: 34rem;
  margin: 0;

  font-size: var(--text-sm);
  line-height: var(--leading-normal);
  color: var(--color-text-secondary);
}
</style>
