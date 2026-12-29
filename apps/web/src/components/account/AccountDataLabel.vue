<script setup lang="ts">
import { DATA_LABEL_GROUPS, NOT_COLLECTED_KEYS, type DataLabelVisibility } from "~/lib/dataLabel";
import { openExternal } from "~/lib/openExternal";

withDefaults(
  defineProps<{
    signedIn?: boolean;
    busy?: boolean;
    canDeleteInstall?: boolean;
  }>(),
  { signedIn: false, busy: false, canDeleteInstall: true },
);

const emit = defineEmits<{
  (e: "deleteInstall"): void;
}>();

const visibilityKeys: Record<DataLabelVisibility, string> = {
  device: "dataLabel.visibility.device",
  workspace: "dataLabel.visibility.workspace",
  public: "dataLabel.visibility.public",
  "third-party": "dataLabel.visibility.thirdParty",
};
</script>

<template>
  <div class="account-label">
    <!-- <p class="account-label__intro">
      {{ $t("dataLabel.intro") }}
    </p> -->

    <section v-for="group in DATA_LABEL_GROUPS" :key="group.id" class="account-label__group">
      <h3 class="account-label__heading">{{ $t(group.titleKey) }}</h3>
      <p class="account-label__group-intro">{{ $t(group.introKey) }}</p>

      <ul class="account-label__entries">
        <li v-for="entry in group.entries" :key="entry.id" class="account-label__entry">
          <div class="account-label__entry-head">
            <h4 class="account-label__entry-title">{{ $t(entry.titleKey) }}</h4>
            <UiBadge shape="rounded" :tone="entry.visibility === 'public' ? 'warning' : 'neutral'">
              {{ $t(visibilityKeys[entry.visibility]) }}
            </UiBadge>
          </div>
          <p class="account-label__body">{{ $t(entry.bodyKey) }}</p>

          <UiCollapsible
            v-if="entry.collections?.length"
            class="account-label__technical"
            :label="`${$t('dataLabel.recordTypes')} (${entry.collections.length})`"
          >
            <ul class="account-label__records">
              <li v-for="collection in entry.collections" :key="collection">
                <code>{{ collection }}</code>
              </li>
            </ul>
          </UiCollapsible>

          <p class="account-label__removal">
            <span class="account-label__removal-label">{{ $t("dataLabel.removeLabel") }}</span>
            {{ $t(entry.removalKey) }}
          </p>

          <UiButton
            v-if="entry.action === 'delete-install' && signedIn && canDeleteInstall"
            variant="plain"
            size="small"
            :disabled="busy"
            :aria-busy="busy || undefined"
            @click="emit('deleteInstall')"
          >
            <span v-if="busy" class="account-label__spinner" aria-hidden="true" />
            {{ busy ? $t("common.working") : $t("dataLabel.deleteInstall") }}
          </UiButton>
        </li>
      </ul>
    </section>

    <section class="account-label__group">
      <h3 class="account-label__heading">{{ $t("dataLabel.notCollectedTitle") }}</h3>
      <ul class="account-label__checks">
        <li v-for="key in NOT_COLLECTED_KEYS" :key="key">
          <MsIcon name="check" :size="16" />
          <span>{{ $t(key) }}</span>
        </li>
      </ul>
    </section>

    <div class="account-label__note">
      <p>
        {{ $t("dataLabel.note") }}
      </p>
      <p>
        {{ $t("dataLabel.browse") }}
        <button type="button" class="account-label__link" @click="openExternal('https://aturi.to')">
          aturi.to</button
        >.
      </p>
    </div>
  </div>
</template>

<style>
.account-label {
  display: block flex;
  flex-direction: column;
  gap: var(--space-6);
}

.account-label__intro,
.account-label__group-intro,
.account-label__body,
.account-label__removal,
.account-label__note {
  margin: 0;
  line-height: var(--leading-normal);
  color: var(--color-text-secondary);
}

.account-label__intro {
  font-size: var(--text-md);
}

.account-label__group-intro,
.account-label__removal,
.account-label__note {
  font-size: var(--text-sm);
}

.account-label__body {
  font-size: var(--text-md);
}

.account-label__group {
  display: block flex;
  flex-direction: column;
  gap: var(--space-2);
}

.account-label__heading {
  margin: 0;
  font-size: var(--text-lg);
  font-weight: 600;
  color: var(--color-text);
}

.account-label__entries {
  display: block flex;
  flex-direction: column;
  gap: var(--space-2-5);

  margin: 0;
  padding: 0;

  list-style: none;
}

.account-label__entry {
  display: block flex;
  flex-direction: column;
  gap: var(--space-2);

  padding: var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);

  background: var(--color-surface-2);
}

.account-label__entry-head {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
  justify-content: space-between;
}

.account-label__entry-title {
  margin: 0;
  font-size: var(--text-md);
  font-weight: 600;
  color: var(--color-text);
}

.account-label__records {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-1);

  margin-block: var(--space-2) 0;
  margin-inline: 0;
  padding: 0;

  list-style: none;
}

.account-label__records li {
  padding-block: 1px;
  padding-inline: var(--space-2);
  border-radius: var(--radius-sm);

  font-family: var(--font-mono);
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
  overflow-wrap: anywhere;

  background: var(--color-surface-3);
}

.account-label__records code {
  font-family: inherit;
  font-size: inherit;
  color: inherit;
}

.account-label__technical {
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
}

.account-label__technical .ui-collapsible__trigger {
  gap: var(--space-1);
  justify-content: flex-start;

  inline-size: auto;
  padding-block: var(--space-1);
  padding-inline: 0;
}

.account-label__technical .ui-collapsible__trigger:hover {
  color: var(--color-text);
}

.account-label__spinner {
  flex: none;

  inline-size: 0.85rem;
  block-size: 0.85rem;
  border: 1.5px solid currentcolor;
  border-inline-end-color: transparent;
  border-radius: 50%;

  animation: account-label-spin 0.7s linear infinite;
}

@keyframes account-label-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .account-label__spinner {
    animation-duration: 1.8s;
  }
}

.account-label__removal-label {
  margin-inline-end: var(--space-1);
  font-weight: 500;
  color: var(--color-text-secondary);
}

.account-label__checks {
  display: block flex;
  flex-direction: column;
  gap: var(--space-1-5);

  margin: 0;
  padding: 0;

  font-size: var(--text-sm);
  color: var(--color-text-secondary);
  list-style: none;
}

.account-label__checks li {
  display: block flex;
  gap: var(--space-2);
  align-items: flex-start;
}

.account-label__checks .ms-icon {
  flex: none;
  margin-block-start: 0.15rem;
  color: var(--color-success);
}

.account-label__note {
  padding-block-start: var(--space-4);
  border-block-start: 1px solid var(--color-border);
}

.account-label__link {
  cursor: pointer;

  padding: 0;
  border: 0;

  font: inherit;
  color: var(--color-accent);
  text-decoration: underline;

  background: transparent;
}
</style>
