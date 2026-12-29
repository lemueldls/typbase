<script setup lang="ts">
import type { WorkspaceStore } from "@typbase/storage";
import type { InstalledPackage } from "@typbase/typing";
import type { MaterialSymbol } from "material-symbols";

import { pushToast } from "~/composables/toasts";
import { engineAvailable } from "~/lib/engineHealth";
import {
  PACKAGE_NAMESPACE,
  fetchPackageBytes,
  highlightSegments,
  latestVersion,
  loadPackageIndex,
  samePackage,
  searchPackages,
  specString,
  type PackageEntry,
} from "~/lib/packages";
import { uiScale } from "~/lib/themes";

import { openExternal } from "../lib/openExternal";

const props = defineProps<{
  store: WorkspaceStore;
}>();

const open = defineModel<boolean>("open", { default: false });
const { t } = useI18n();

const entries = shallowRef<PackageEntry[]>([]);
const loading = ref(false);
const indexError = ref<string>();
const actionError = ref<string>();
const query = ref("");
const installedOnly = ref(false);
const sort = ref<"relevance" | "name" | "updated">("relevance");
const sortOptions = computed(() => [
  { value: "relevance" as const, label: t("packages.sortRelevance") },
  { value: "name" as const, label: t("packages.sortName") },
  { value: "updated" as const, label: t("packages.sortUpdated") },
]);
const busy = ref<string>();
const copied = ref<string>();
const selected = reactive<Record<string, string>>({});
const settings = useWorkspaceValue(
  () => props.store,
  ["settings"],
  (store) => store.getSettings(),
);
const installed = computed(() => settings.value.installedPackages);

const needle = computed(() => query.value.trim().toLowerCase());

const filtered = computed(() => {
  let list = searchPackages(entries.value, query.value);

  if (installedOnly.value) {
    list = list.filter((entry) => installed.value.some((pkg) => pkg.name === entry.name));
  }

  if (sort.value === "name") {
    list = [...list].sort((left, right) => left.name.localeCompare(right.name));
  } else if (sort.value === "updated") {
    list = [...list].sort(
      (left, right) =>
        (latestVersion(right)?.updatedAt ?? 0) - (latestVersion(left)?.updatedAt ?? 0) ||
        left.name.localeCompare(right.name),
    );
  }

  return list;
});

const compact = useMediaQuery("(max-width: 40rem)");

const rowHeight = computed(() => {
  const { size, density } = uiScale(settings.value);
  const content = compact.value ? 146 : 103;

  return Math.round(content * size + 16 * density + 1);
});
const rowHeightPx = computed(() => `${rowHeight.value}px`);

const { list, containerProps, wrapperProps } = useVirtualList(filtered, {
  itemHeight: () => rowHeight.value,
  overscan: 6,
});

watch(open, (value) => {
  if (!value) return;

  if (entries.value.length > 0 || loading.value) return;

  void loadIndex(false);
});

async function loadIndex(force: boolean) {
  loading.value = true;
  indexError.value = undefined;

  try {
    entries.value = await loadPackageIndex(force);
    // Version picks from the previous index may no longer exist.
    for (const key of Object.keys(selected)) delete selected[key];
  } catch (cause) {
    indexError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    loading.value = false;
  }
}

function versionFor(entry: PackageEntry): string {
  return selected[entry.name] ?? latestVersion(entry)?.version ?? "";
}

function onVersionChange(entry: PackageEntry, value: string) {
  if (value) selected[entry.name] = value;
}

function actionIcon(entry: PackageEntry): MaterialSymbol {
  const version = versionFor(entry);
  if (isInstalled(entry.name, version)) return "delete";
  if (version === latestVersion(entry)?.version && hasUpdate(entry)) return "update";

  return "download";
}

function specFor(entry: PackageEntry, version: string): InstalledPackage {
  return { namespace: PACKAGE_NAMESPACE, name: entry.name, version };
}

function rowKey(entry: PackageEntry): string {
  return specString(specFor(entry, versionFor(entry)));
}

function installedFor(name: string): InstalledPackage[] {
  return installed.value.filter((pkg) => pkg.name === name);
}

function isInstalled(name: string, version: string): boolean {
  return installedFor(name).some((pkg) => pkg.version === version);
}

/** True when an older version is installed and the newest one is not. */
function hasUpdate(entry: PackageEntry): boolean {
  const newest = latestVersion(entry)?.version;
  if (!newest) return false;

  const versions = installedFor(entry.name);
  return versions.length > 0 && !versions.some((pkg) => pkg.version === newest);
}

function actionLabel(entry: PackageEntry): string {
  const version = versionFor(entry);
  if (busy.value === specString(specFor(entry, version))) return t("packages.working");
  if (isInstalled(entry.name, version)) return t("packages.remove");
  if (version === latestVersion(entry)?.version && hasUpdate(entry)) return t("packages.update");

  return t("packages.install");
}

function updatedLabel(entry: PackageEntry): string {
  const updatedAt = latestVersion(entry)?.updatedAt;
  if (!updatedAt) return "";

  const days = Math.max(0, Date.now() / 1000 - updatedAt) / 86400;
  if (days < 1) return t("packages.updatedToday");
  if (days < 2) return t("packages.updatedYesterday");
  if (days < 30) return t("packages.updatedDays", { count: Math.floor(days) });
  if (days < 365) return t("packages.updatedMonths", { count: Math.floor(days / 30) });

  return t("packages.updatedYears", { count: Math.floor(days / 365) });
}

async function install(spec: InstalledPackage) {
  if (!engineAvailable()) {
    actionError.value = t("engine.failedBody");

    return;
  }

  const key = specString(spec);
  busy.value = key;
  actionError.value = undefined;

  const toastId = `package:${key}`;
  let lastPercent = -1;
  const report = (progress: number | null) => {
    pushToast({
      id: toastId,
      titleKey: "packages.downloading",
      params: { spec: key },
      duration: 0,
      progress,
    });
  };
  report(null);

  try {
    const bytes = await fetchPackageBytes(spec, (fraction) => {
      const percent = Math.round(fraction * 100);
      if (percent === lastPercent) return;
      lastPercent = percent;
      report(fraction);
    });
    const typstState = await useTypst();
    typstState.installPackage(key, bytes);

    if (!isInstalled(spec.name, spec.version)) {
      props.store.updateSettings({
        installedPackages: [...props.store.getSettings().installedPackages, spec],
      });
    }

    // Open editors recompile on the revision bump, so a just-installed
    // package shows up without a manual edit.
    bumpRenderRevision();
    pushToast({
      id: toastId,
      titleKey: "packages.installed",
      params: { spec: key },
      variant: "ok",
      duration: 3000,
    });
  } catch (cause) {
    actionError.value = cause instanceof Error ? cause.message : String(cause);
    pushToast({
      id: toastId,
      titleKey: "packages.installFailed",
      params: { spec: key },
      variant: "danger",
      duration: 5000,
    });
  } finally {
    busy.value = undefined;
  }
}

async function remove(spec: InstalledPackage) {
  if (!engineAvailable()) {
    actionError.value = t("engine.failedBody");

    return;
  }

  busy.value = specString(spec);
  actionError.value = undefined;

  try {
    const typstState = await useTypst();
    typstState.removePackage(specString(spec));
    props.store.updateSettings({
      installedPackages: props.store
        .getSettings()
        .installedPackages.filter((pkg) => !samePackage(pkg, spec)),
    });
    bumpRenderRevision();
  } catch (cause) {
    actionError.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busy.value = undefined;
  }
}

async function toggle(entry: PackageEntry) {
  const spec = specFor(entry, versionFor(entry));
  if (isInstalled(spec.name, spec.version)) await remove(spec);
  else await install(spec);
}

async function copySpec(entry: PackageEntry) {
  const spec = specString(specFor(entry, versionFor(entry)));

  try {
    await navigator.clipboard.writeText(spec);
  } catch {
    // Clipboard API is missing outside secure contexts. The textarea trick
    // still works in the Tauri webview.
    const area = document.createElement("textarea");
    area.value = spec;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.append(area);
    area.select();
    document.execCommand("copy");
    area.remove();
  }

  copied.value = entry.name;
  window.setTimeout(() => {
    if (copied.value === entry.name) copied.value = undefined;
  }, 1200);
}

function openRepository(entry: PackageEntry) {
  const url = latestVersion(entry)?.repository;
  if (url) openExternal(url);
}
</script>

<template>
  <UiDialog
    v-model:open="open"
    class="package-dialog"
    :style="{ '--package-row-height': rowHeightPx }"
    :title="$t('packages.title')"
    :description="$t('packages.description')"
    mobile-fullscreen
  >
    <template v-if="$slots.default" #trigger>
      <slot />
    </template>

    <div class="package-browser__toolbar">
      <UiTextField
        v-model="query"
        class="package-browser__search"
        type="search"
        :placeholder="$t('packages.search')"
      />
      <UiCheckbox v-model="installedOnly" :label="$t('packages.installedOnly')" />
      <UiSelect v-model="sort" :options="sortOptions" :label="$t('packages.sort')" />
      <UiIconButton
        icon="refresh"
        :size="20"
        :label="$t('packages.refresh')"
        :disabled="loading"
        @click="loadIndex(true)"
      />
    </div>

    <p class="package-browser__count">
      <template v-if="!indexError && entries.length > 0">
        {{ $t("packages.showing", { shown: filtered.length, total: entries.length }) }}
      </template>
      <template v-else>&nbsp;</template>
    </p>

    <p v-if="actionError || (indexError && entries.length > 0)" class="package-browser__banner">
      {{ actionError ?? indexError }}
    </p>

    <div v-if="loading && entries.length === 0" class="package-browser__list">
      <UiSkeleton
        v-for="index in 6"
        :key="index"
        class="package-browser__skeleton"
        :height="rowHeightPx"
        radius="0"
      />
    </div>

    <div v-else-if="indexError && entries.length === 0" class="package-browser__state">
      <p class="package-browser__error">{{ indexError }}</p>
      <UiButton variant="ghost" size="small" @click="loadIndex(true)">
        {{ $t("packages.retry") }}
      </UiButton>
    </div>

    <div v-else-if="filtered.length === 0" class="package-browser__state">
      <p class="package-browser__note">{{ $t("packages.empty") }}</p>
      <UiButton v-if="query" variant="ghost" size="small" @click="query = ''">
        {{ $t("packages.clear") }}
      </UiButton>
    </div>

    <div v-else v-bind="containerProps" class="package-browser__list">
      <div v-bind="wrapperProps">
        <div v-for="{ data: entry } in list" :key="entry.name" class="package-browser__row">
          <div class="package-browser__info">
            <span class="package-browser__title">
              <span class="package-browser__name">
                <template
                  v-for="(part, index) in highlightSegments(entry.name, needle)"
                  :key="index"
                >
                  <mark v-if="part.match">{{ part.text }}</mark>
                  <template v-else>{{ part.text }}</template>
                </template>
              </span>
              <UiBadge v-if="hasUpdate(entry)" tone="accent">
                {{ $t("packages.updateAvailable") }}
              </UiBadge>
              <!-- <span
                v-for="pkg in installedFor(entry.name)"
                :key="specString(pkg)"
                class="package-browser__chip"
              >
                {{ pkg.version }}
                <UiIconButton
                  icon="close"
                  :size="12"
                  variant="ghost"
                  :label="$t('packages.removeVersion', { version: pkg.version })"
                  :disabled="busy === specString(pkg)"
                  @click="remove(pkg)"
                />
              </span> -->
              <UiSelect
                class="package-browser__select"
                :model-value="versionFor(entry)"
                :options="
                  entry.versions.map((version) => ({
                    value: version.version,
                    label: version.version,
                  }))
                "
                :label="$t('packages.version')"
                :disabled="busy === rowKey(entry)"
                @update:model-value="(value: string) => onVersionChange(entry, value)"
              />
            </span>

            <span class="package-browser__description">
              <template
                v-for="(part, index) in highlightSegments(entry.description, needle)"
                :key="index"
              >
                <mark v-if="part.match">{{ part.text }}</mark>
                <template v-else>{{ part.text }}</template>
              </template>
            </span>

            <span class="package-browser__meta">
              <span>v{{ latestVersion(entry)?.version }}</span>
              <template v-if="latestVersion(entry)?.license">
                <span>·</span>
                <span>{{ latestVersion(entry)?.license }}</span>
              </template>
              <template v-if="updatedLabel(entry)">
                <span>·</span>
                <span>{{ updatedLabel(entry) }}</span>
              </template>
            </span>
          </div>

          <div class="package-browser__actions">
            <UiIconButton
              v-if="latestVersion(entry)?.repository"
              icon="open_in_new"
              :size="20"
              :label="$t('packages.repository')"
              @click="openRepository(entry)"
            />
            <UiIconButton
              :icon="copied === entry.name ? 'check' : 'content_copy'"
              :size="20"
              :label="copied === entry.name ? $t('packages.copied') : $t('packages.copySpec')"
              @click="copySpec(entry)"
            />

            <UiButton
              class="package-browser__action"
              :variant="isInstalled(entry.name, versionFor(entry)) ? 'plain' : 'primary'"
              :disabled="busy === rowKey(entry)"
              @click="toggle(entry)"
            >
              <span
                v-if="busy === rowKey(entry)"
                class="package-browser__spinner"
                aria-hidden="true"
              />
              <MsIcon v-else :name="actionIcon(entry)" :size="20" />
              {{ actionLabel(entry) }}
            </UiButton>
          </div>
        </div>
      </div>
    </div>
  </UiDialog>
</template>

<style>
.dialog.package-dialog {
  --package-list-height: min(60vb, 26rem);

  inline-size: min(760px, calc(100vi - var(--space-8)));
}

.package-browser__toolbar {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-2-5);
  align-items: center;

  margin-block-end: var(--space-1-5);
}

.package-browser__search {
  flex: 1;
  min-inline-size: 0;
}

.package-browser__count {
  margin-block: 0 var(--space-1-5);
  margin-inline: 0;
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}

.package-browser__list {
  overflow-block: auto;
  block-size: var(--package-list-height);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
}

.package-browser__row {
  display: block flex;
  gap: var(--space-2);
  align-items: end;
  justify-content: space-between;

  box-sizing: border-box;
  block-size: var(--package-row-height);
  padding: var(--space-2);
  border-block-end: 1px solid var(--color-border);
}

.package-browser__info {
  display: block flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: var(--space-1);

  min-inline-size: 0;
  block-size: 100%;
}

.package-browser__title {
  display: block flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: start;

  min-inline-size: 0;
}

.package-browser__name {
  overflow: hidden;

  min-inline-size: 0;

  font-size: var(--text-xl);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.package-browser__description {
  overflow: hidden;
  display: -webkit-box;
  flex: 1 1 auto;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
  line-clamp: 3;

  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}

.package-browser__meta {
  overflow: hidden;
  display: block flex;
  gap: var(--space-1);
  align-items: center;

  min-inline-size: 0;

  font-size: var(--text-xs);
  color: var(--color-text-secondary);
  white-space: nowrap;
}

.package-browser__chip {
  display: inline flex;
  flex: none;
  gap: var(--space-0-5);
  align-items: center;

  padding-block: 0;
  padding-inline: var(--space-1-5) var(--space-0-5);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-full);
}

.package-browser__select {
  flex: none;
}

.package-browser__actions {
  display: block flex;
  flex-shrink: 0;
  flex-wrap: wrap;
  gap: var(--space-1);
  align-items: center;
}

.package-browser__action {
  flex: 1;
  justify-content: center;
  min-inline-size: 6.2rem;
}

.package-browser__spinner {
  inline-size: 0.8rem;
  block-size: 0.8rem;
  margin-inline-end: var(--space-1);
  border: 2px solid var(--color-text-secondary);
  border-block-start-color: transparent;
  border-radius: 50%;

  animation: package-browser-spin 0.7s linear infinite;
}

@keyframes package-browser-spin {
  to {
    transform: rotate(360deg);
  }
}

.package-browser__state {
  display: block flex;
  flex-direction: column;
  gap: var(--space-2);
  align-items: center;
  justify-content: center;

  block-size: var(--package-list-height);
  padding: var(--space-4);

  text-align: center;
}

.package-browser__note,
.package-browser__error {
  margin: 0;
  font-size: var(--text-md);
  color: var(--color-text-secondary);
}

.package-browser__banner {
  margin-block: 0 var(--space-1-5);
  margin-inline: 0;
  padding-block: var(--space-1-5);
  padding-inline: var(--space-2-5);
  border: 1px solid color-mix(in srgb, var(--color-danger, #b42828) 35%, transparent);
  border-radius: var(--radius-xs);

  font-size: var(--text-sm);
  color: var(--color-danger, #b42828);

  background: color-mix(in srgb, var(--color-danger, #b42828) 8%, transparent);
}

.package-browser__error {
  color: var(--color-danger, #b42828);
}

.package-browser__skeleton {
  border-block-end: 1px solid var(--color-border);
}

.package-browser__name mark,
.package-browser__description mark {
  padding: 0;
  border-radius: var(--radius-xs);
  color: inherit;
  background: color-mix(in srgb, var(--color-accent) 22%, transparent);
}

/* Narrow screens: the row stacks its actions under the text and the search
   takes its own line. The compact row height comes from the script's
   rowHeight, which the virtual list also uses. */
@media (width <= 40rem) {
  .package-browser__row {
    flex-direction: column;
    align-items: stretch;
  }

  .package-browser__search {
    flex: 1 1 100%;
  }
}
</style>
