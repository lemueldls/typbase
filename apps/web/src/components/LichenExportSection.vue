<script setup lang="ts">
import type { WorkspaceStore } from "@typbase/storage";

const props = defineProps<{ store: WorkspaceStore }>();
const { t } = useI18n();
const open = ref(false);
</script>

<template>
  <SettingsSection>
    <SettingsRow
      :label="$t('lichen.sectionTitle')"
      :hint="$t('lichen.description')"
      anchor="lichen"
    >
      <UiButton variant="plain" @click="open = true">
        {{ t("lichen.export") }}
      </UiButton>
    </SettingsRow>
  </SettingsSection>

  <LichenExportDialog v-if="props.store" v-model:open="open" :store="props.store" />
</template>
