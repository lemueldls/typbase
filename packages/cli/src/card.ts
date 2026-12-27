import {
  cardSlug,
  cardSourceHash,
  cardSourceSize,
  publishCard,
  resolveCard,
  validateCardSource,
} from "@typbase/spaces/card-registry";
import {
  CARD_TEMPLATE_FORMAT,
  CARD_TEMPLATE_SCHEMA,
  MAX_CARD_TEMPLATE_BYTES,
  STARTER_CARD_TEMPLATE,
} from "@typbase/typing";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";

import { publishSession, type AuthOptions } from "./auth";

interface CardRegistryMetadata {
  listing: string;
  release: string;
  version: string;
  sha256: string;
}

export interface CardMetadata {
  name?: string;
  description?: string;
  license?: string;
  homepage?: string;
  repository?: string;
  tags?: string[];
  source?: string;
  forkedFrom?: string;
  registry?: CardRegistryMetadata;
}

export interface CardPackage {
  target: string;
  sourcePath: string;
  source: string;
  metadata: CardMetadata;
}

export interface CardVerification {
  ok: boolean;
  target: string;
  sourcePath: string;
  name: string;
  schema: string;
  format: string;
  hash: string;
  size: number;
  errors: string[];
  warnings: string[];
}

function parseMetadata(raw: unknown): CardMetadata {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("card.json must be a JSON object");
  }
  const value = raw as Record<string, unknown>;
  const text = (key: string): string | undefined => {
    const entry = value[key];
    if (entry === undefined) return undefined;
    if (typeof entry !== "string") throw new Error(`card.json ${key} must be a string`);
    return entry;
  };
  const tags = value.tags;
  if (tags !== undefined && (!Array.isArray(tags) || tags.some((tag) => typeof tag !== "string"))) {
    throw new Error("card.json tags must be a list of strings");
  }
  const registryRaw = value.registry;
  let registry: CardRegistryMetadata | undefined;
  if (registryRaw !== undefined) {
    if (!registryRaw || typeof registryRaw !== "object" || Array.isArray(registryRaw)) {
      throw new Error("card.json registry must be an object");
    }
    const entry = registryRaw as Record<string, unknown>;
    if (
      typeof entry.listing !== "string" ||
      typeof entry.release !== "string" ||
      typeof entry.version !== "string" ||
      typeof entry.sha256 !== "string"
    ) {
      throw new Error("card.json registry needs listing, release, version, and sha256 strings");
    }
    registry = {
      listing: entry.listing,
      release: entry.release,
      version: entry.version,
      sha256: entry.sha256,
    };
  }

  return {
    ...(text("name") !== undefined ? { name: text("name") } : {}),
    ...(text("description") !== undefined ? { description: text("description") } : {}),
    ...(text("license") !== undefined ? { license: text("license") } : {}),
    ...(text("homepage") !== undefined ? { homepage: text("homepage") } : {}),
    ...(text("repository") !== undefined ? { repository: text("repository") } : {}),
    ...(tags !== undefined ? { tags: tags as string[] } : {}),
    ...(text("source") !== undefined ? { source: text("source") } : {}),
    ...(text("forkedFrom") !== undefined ? { forkedFrom: text("forkedFrom") } : {}),
    ...(registry ? { registry } : {}),
  };
}

/** Reads a `.typ` file or a package directory with `card.json`. */
export async function loadCardPackage(target: string): Promise<CardPackage> {
  const resolved = path.resolve(target);
  const info = await stat(resolved);
  if (!info.isDirectory()) {
    return {
      target: resolved,
      sourcePath: resolved,
      source: await readFile(resolved, "utf8"),
      metadata: {},
    };
  }

  const metadataPath = path.join(resolved, "card.json");
  let metadata: CardMetadata;
  try {
    metadata = parseMetadata(JSON.parse(await readFile(metadataPath, "utf8")));
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    throw new Error(`card.json: ${message}`, { cause });
  }
  const sourceName = metadata.source?.trim() || "card.typ";
  const sourcePath = path.resolve(resolved, sourceName);
  if (sourcePath !== resolved && !sourcePath.startsWith(`${resolved}${path.sep}`)) {
    throw new Error("card.json source must stay inside the card directory");
  }

  return {
    target: resolved,
    sourcePath,
    source: await readFile(sourcePath, "utf8"),
    metadata,
  };
}

function readmeCard(name: string): string {
  return `# ${name}

A Typbase card template. Edit \`card.typ\`, then verify and publish it.

\`\`\`sh
typbase card verify .
typbase card publish . --identifier you.bsky.social
\`\`\`

The template exports \`#let render(card)\`. The host supplies the 1200 x 630
page and the card fields, including \`palette\`, \`palettes\`, \`theme\`, \`icon\`,
and \`fontFamily\`.

The registry accepts source up to ${MAX_CARD_TEMPLATE_BYTES / 1024} KB.
`;
}

export async function initCard(dir: string, name: string, force: boolean): Promise<void> {
  await mkdir(dir, { recursive: force });
  const metadata: CardMetadata = {
    name,
    description: "",
    license: "MIT",
    tags: ["custom"],
    source: "card.typ",
  };
  await writeFile(path.join(dir, "card.json"), `${JSON.stringify(metadata, null, 2)}\n`);
  await writeFile(path.join(dir, "card.typ"), STARTER_CARD_TEMPLATE);
  await writeFile(path.join(dir, "README.md"), readmeCard(name));
  await writeFile(path.join(dir, "LICENSE"), "MIT\n");
}

export async function verifyCard(target: string): Promise<CardVerification> {
  let pkg: CardPackage;
  try {
    pkg = await loadCardPackage(target);
  } catch (cause) {
    return {
      ok: false,
      target,
      sourcePath: "",
      name: "",
      schema: "",
      format: "",
      hash: "",
      size: 0,
      errors: [cause instanceof Error ? cause.message : String(cause)],
      warnings: [],
    };
  }

  const errors = validateCardSource(pkg.source);
  const warnings: string[] = [];
  if (!/#let\s+render\s*\(\s*card\s*\)/.test(pkg.source)) {
    warnings.push("source does not define #let render(card)");
  }
  const size = cardSourceSize(pkg.source);
  const hash = await cardSourceHash(pkg.source);

  return {
    ok: errors.length === 0,
    target,
    sourcePath: pkg.sourcePath,
    name: pkg.metadata.name?.trim() || "",
    schema: CARD_TEMPLATE_SCHEMA,
    format: CARD_TEMPLATE_FORMAT,
    hash,
    size,
    errors,
    warnings,
  };
}

export interface PublishCardOptions extends AuthOptions {
  slug?: string;
  name?: string;
  description?: string;
  license?: string;
  tags?: string[];
  homepage?: string;
  repository?: string;
  forkedFrom?: string;
  version?: string;
  changelog?: string;
}

function textOrUndefined(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function didFromUri(uri: string | undefined): string | null {
  if (!uri) return null;
  const match = /^at:\/\/([^/]+)/.exec(uri);
  return match?.[1] ?? null;
}

export async function publishCardTarget(
  target: string,
  options: PublishCardOptions,
): Promise<{
  listingUri: string;
  releaseUri: string;
  version: string;
  sha256: string;
  size: number;
}> {
  const pkg = await loadCardPackage(target);
  const errors = validateCardSource(pkg.source);
  if (errors.length) throw new Error(errors.join("; "));

  const name =
    textOrUndefined(options.name) ??
    textOrUndefined(pkg.metadata.name) ??
    path.basename(pkg.sourcePath, path.extname(pkg.sourcePath)) ??
    "Card";
  const slug = options.slug ?? cardSlug(name);
  const version = options.version ?? "1.0.0";
  const { session, did, service } = await publishSession(options);

  let forkedFrom = textOrUndefined(options.forkedFrom) ?? textOrUndefined(pkg.metadata.forkedFrom);
  const installedFrom = pkg.metadata.registry?.listing;
  if (!forkedFrom && installedFrom && didFromUri(installedFrom) !== did) {
    forkedFrom = installedFrom;
  }

  const description =
    textOrUndefined(options.description) ?? textOrUndefined(pkg.metadata.description);
  const license = textOrUndefined(options.license) ?? textOrUndefined(pkg.metadata.license);
  const homepage = textOrUndefined(options.homepage) ?? textOrUndefined(pkg.metadata.homepage);
  const repository =
    textOrUndefined(options.repository) ?? textOrUndefined(pkg.metadata.repository);
  const tags = options.tags ?? pkg.metadata.tags;

  return publishCard(session, did, {
    slug,
    version,
    name,
    ...(description ? { description } : {}),
    ...(license ? { license } : {}),
    ...(homepage ? { homepage } : {}),
    ...(repository ? { repository } : {}),
    ...(tags?.length ? { tags } : {}),
    ...(forkedFrom ? { forkedFrom } : {}),
    source: pkg.source,
    ...(options.changelog ? { changelog: options.changelog } : {}),
    service,
  });
}

export interface InstallCardOptions {
  force?: boolean;
  service?: string;
}

export async function installCardUri(
  uri: string,
  dir?: string,
  options: InstallCardOptions = {},
): Promise<{
  dir: string;
  file: string;
  listingUri: string;
  releaseUri: string;
  version: string;
  sha256: string;
}> {
  const service = options.service ?? process.env.ATP_SERVICE;
  const resolved = await resolveCard(uri, service ? { service } : {});
  const slug = uri.split("/").at(-1) || cardSlug(resolved.listing.name);
  const target = path.resolve(dir ?? slug);
  const cardPath = path.join(target, "card.typ");
  const metadataPath = path.join(target, "card.json");

  if (!options.force) {
    for (const file of [cardPath, metadataPath]) {
      if (await fileExists(file)) {
        throw new Error(
          `${path.relative(process.cwd(), file)} already exists; pass --force to overwrite`,
        );
      }
    }
  }

  await mkdir(target, { recursive: true });
  const metadata: CardMetadata = {
    name: resolved.listing.name,
    ...(resolved.listing.description ? { description: resolved.listing.description } : {}),
    ...(resolved.listing.license ? { license: resolved.listing.license } : {}),
    ...(resolved.listing.homepage ? { homepage: resolved.listing.homepage } : {}),
    ...(resolved.listing.repository ? { repository: resolved.listing.repository } : {}),
    ...(resolved.listing.tags?.length ? { tags: resolved.listing.tags } : {}),
    source: "card.typ",
    registry: {
      listing: resolved.uri,
      release: resolved.releaseUri,
      version: resolved.release.version,
      sha256: resolved.release.sha256,
    },
  };
  await writeFile(metadataPath, `${JSON.stringify(metadata, null, 2)}\n`);
  await writeFile(cardPath, resolved.source);

  return {
    dir: target,
    file: cardPath,
    listingUri: resolved.uri,
    releaseUri: resolved.releaseUri,
    version: resolved.release.version,
    sha256: resolved.release.sha256,
  };
}

export interface ForkCardOptions extends AuthOptions {
  slug?: string;
  name?: string;
  version?: string;
  changelog?: string;
}

/** Resolves a published card and publishes a copy for the signed-in account. */
export async function forkCard(
  uri: string,
  options: ForkCardOptions,
): Promise<{
  listingUri: string;
  releaseUri: string;
  version: string;
  sha256: string;
  size: number;
  forkedFrom: string;
}> {
  const resolveService = options.service ?? process.env.ATP_SERVICE;
  const source = await resolveCard(uri, resolveService ? { service: resolveService } : {});
  const { session, did, service } = await publishSession(options);
  const slug = options.slug ?? uri.split("/").at(-1) ?? cardSlug(source.listing.name);
  const name = options.name ?? source.listing.name;
  const version = options.version ?? source.release.version;
  const published = await publishCard(session, did, {
    slug,
    version,
    name,
    ...(source.listing.description ? { description: source.listing.description } : {}),
    ...(source.listing.license ? { license: source.listing.license } : {}),
    ...(source.listing.homepage ? { homepage: source.listing.homepage } : {}),
    ...(source.listing.repository ? { repository: source.listing.repository } : {}),
    ...(source.listing.tags?.length ? { tags: source.listing.tags } : {}),
    forkedFrom: source.uri,
    source: source.source,
    ...(options.changelog ? { changelog: options.changelog } : {}),
    service,
  });

  return { ...published, forkedFrom: source.uri };
}

async function fileExists(file: string): Promise<boolean> {
  try {
    await stat(file);
    return true;
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw cause;
  }
}
