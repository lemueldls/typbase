import type { SiteCustomCardTemplate } from "@typbase/typing";

export interface RegistryCardEntry {
  uri: string;
  publisher: string;
  name: string;
  description: string;
  license: string;
  homepage: string;
  repository: string;
  tags: string[];
  forkedFrom: string;
  version: string | null;
  schema: string | null;
  format: string | null;
  release: string | null;
  sha256: string | null;
  size: number | null;
  error: string | null;
}

export interface RegistryCardRelease {
  listingUri: string;
  releaseUri: string;
  version: string;
  sha256: string;
  name: string;
  source: string;
}

export interface InstalledRegistryCardInput {
  id: string;
  listingUri: string;
  releaseUri: string;
  version: string;
  sha256: string;
  name: string;
  source: string;
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function nullableText(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

function tags(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];
}

function parseEntry(value: unknown): RegistryCardEntry | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const uri = text(raw.uri).trim();
  if (!uri) return null;

  return {
    uri,
    publisher: text(raw.publisher),
    name: text(raw.name) || uri,
    description: text(raw.description),
    license: text(raw.license),
    homepage: text(raw.homepage),
    repository: text(raw.repository),
    tags: tags(raw.tags),
    forkedFrom: text(raw.forkedFrom),
    version: nullableText(raw.version),
    schema: nullableText(raw.schema),
    format: nullableText(raw.format),
    release: nullableText(raw.release),
    sha256: nullableText(raw.sha256),
    size: typeof raw.size === "number" ? raw.size : null,
    error: nullableText(raw.error),
  };
}

export async function listRegistryCards(base: string): Promise<{
  cards: RegistryCardEntry[];
  warnings: string[];
}> {
  const root = base.replace(/\/+$/, "");
  if (!root) return { cards: [], warnings: [] };

  const response = await fetch(`${root}/api/cards`);
  if (!response.ok) throw new Error(`Card registry request failed (${response.status}).`);
  const data = (await response.json()) as { cards?: unknown; warnings?: unknown };
  const cards = Array.isArray(data.cards)
    ? data.cards.map(parseEntry).filter((entry): entry is RegistryCardEntry => entry !== null)
    : [];

  return {
    cards,
    warnings: Array.isArray(data.warnings)
      ? data.warnings.filter((entry): entry is string => typeof entry === "string")
      : [],
  };
}

export function filterRegistryCards(
  cards: readonly RegistryCardEntry[],
  query: string,
): RegistryCardEntry[] {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return [...cards];

  return cards.filter((entry) =>
    [entry.name, entry.description, entry.publisher, entry.license, ...entry.tags]
      .join(" ")
      .toLocaleLowerCase()
      .includes(needle),
  );
}

export function findInstalledRegistryCard(
  templates: Record<string, SiteCustomCardTemplate>,
  listingUri: string,
): { id: string; template: SiteCustomCardTemplate } | null {
  for (const [id, template] of Object.entries(templates)) {
    if (template.registry?.listingUri === listingUri) return { id, template };
  }

  return null;
}

export function registryCardUpdateAvailable(
  entry: Pick<RegistryCardEntry, "release">,
  template: SiteCustomCardTemplate | null | undefined,
): boolean {
  if (!entry.release || !template?.registry) return false;

  return entry.release !== template.registry.releaseUri;
}

export function installRegistryCardTemplate(
  templates: Record<string, SiteCustomCardTemplate>,
  input: InstalledRegistryCardInput,
): { templates: Record<string, SiteCustomCardTemplate>; id: string; updated: boolean } {
  const existing = findInstalledRegistryCard(templates, input.listingUri);
  const id = existing?.id ?? input.id;
  const next: Record<string, SiteCustomCardTemplate> = {
    ...templates,
    [id]: {
      ...(existing?.template ?? {}),
      name: input.name,
      source: input.source,
      registry: {
        listingUri: input.listingUri,
        releaseUri: input.releaseUri,
        version: input.version,
        sha256: input.sha256,
      },
      modified: false,
    },
  };

  return { templates: next, id, updated: Boolean(existing) };
}

export function forkRegistryCardTemplate(
  templates: Record<string, SiteCustomCardTemplate>,
  input: { id: string; listingUri: string; name: string; source: string },
): Record<string, SiteCustomCardTemplate> {
  return {
    ...templates,
    [input.id]: {
      name: input.name,
      source: input.source,
      forkedFrom: input.listingUri,
    },
  };
}
