import type { DidString, RecordOf } from "airspace";

import {
  CARD_TEMPLATE_FORMAT,
  CARD_TEMPLATE_SCHEMA,
  MAX_CARD_TEMPLATE_BYTES,
} from "@typbase/typing";
import { createAirspace, defineCollections, parseAtUri } from "airspace";
import { defineLexicons, field } from "airspace/lexicon";

/**
 * Public card templates. A release carries the Typst source directly, so the
 * listing, release, and content hash all live in the publisher's public repo.
 */
const cardLexicons = defineLexicons("at.typbase", {
  card: {
    key: "any",
    name: field.text({ max: 200 }),
    description: field.text({ max: 2000 }).optional(),
    license: field.text({ max: 100 }).optional(),
    homepage: field.url().optional(),
    repository: field.url().optional(),
    tags: field.list(field.text({ max: 40 })).optional(),
    forkedFrom: field.text({ max: 2000 }).optional(),
    latest: field.text({ max: 2000 }),
    createdAt: field.datetime(),
    updatedAt: field.datetime().optional(),
  },
  cardRelease: {
    key: "any",
    card: field.text({ max: 2000 }),
    version: field.text({ max: 100 }),
    schema: field.text({ max: 100 }),
    format: field.text({ max: 32 }),
    source: field.text({ max: MAX_CARD_TEMPLATE_BYTES }),
    sha256: field.text({ max: 128 }),
    size: field.number({ min: 0 }),
    changelog: field.text({ max: 10_000 }).optional(),
    createdAt: field.datetime(),
  },
});

export const cardCollections = defineCollections(cardLexicons);

export type CardListing = RecordOf<typeof cardCollections.card>;
export type CardRelease = RecordOf<typeof cardCollections.cardRelease>;

export interface CardCatalogEntry {
  /** Listing record URI, the value a user installs or forks from. */
  uri: string;
  publisher: string;
  listing: CardListing["value"];
  releaseUri: string | null;
  version: string | null;
  schema: string | null;
  format: string | null;
  sha256: string | null;
  size: number | null;
  error: string | null;
}

export interface ResolvedCard {
  uri: string;
  listing: CardListing["value"];
  releaseUri: string;
  release: CardRelease["value"];
  source: string;
}

export interface PublishedCard {
  listingUri: string;
  releaseUri: string;
  version: string;
  sha256: string;
  size: number;
}

type CardClient = ReturnType<typeof createCardClient>;

const clients = new Map<string, CardClient>();

function createCardClient(identity: string, service?: string) {
  return createAirspace({
    identity: service ? { did: identity as DidString, service } : (identity as DidString),
    collections: {
      card: cardCollections.card,
      cardRelease: cardCollections.cardRelease,
    },
  });
}

function clientFor(identity: string, service?: string): CardClient {
  const key = `${identity}\n${service ?? ""}`;
  let client = clients.get(key);
  if (!client) {
    client = createCardClient(identity, service);
    clients.set(key, client);
  }

  return client;
}

function releaseClient(uri: string, service?: string): { client: CardClient; rkey: string } {
  const ref = parseAtUri(uri);
  if (ref.collection !== "at.typbase.cardRelease" || !ref.rkey) {
    throw new Error(`Not a card release URI: ${uri}`);
  }

  return { client: clientFor(ref.authority, service), rkey: ref.rkey };
}

async function readRelease(
  uri: string,
  service?: string,
): Promise<{ uri: string; value: CardRelease["value"] }> {
  const { client, rkey } = releaseClient(uri, service);
  const record = await client.cardRelease.get(rkey);
  if (!record) throw new Error(`Card release not found: ${uri}`);

  return { uri, value: record.value };
}

/** Derive a default listing rkey from a display name. */
export function cardSlug(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);

  return slug || "card";
}

/** UTF-8 byte length of a template source. */
export function cardSourceSize(source: string): number {
  return byteLength(source);
}

/** SHA-256 hex digest of a template source, encoded as UTF-8. */
export async function cardSourceHash(source: string): Promise<string> {
  return sha256Hex(source);
}

/** Errors that make a template source unpublishable or unusable. */
export function validateCardSource(source: string): string[] {
  const errors: string[] = [];
  if (!source.trim()) errors.push("card source is empty");
  const size = byteLength(source);
  if (size > MAX_CARD_TEMPLATE_BYTES) {
    errors.push(`card source is ${size} bytes, over ${MAX_CARD_TEMPLATE_BYTES}`);
  }

  return errors;
}

async function parseCardRelease(
  listingUri: string,
  release: CardRelease["value"],
): Promise<string> {
  if (release.card !== listingUri) {
    throw new Error("card release points at a different listing");
  }
  if (release.format !== CARD_TEMPLATE_FORMAT) {
    throw new Error(`unsupported card format: ${release.format}`);
  }
  if (release.schema !== CARD_TEMPLATE_SCHEMA) {
    throw new Error(`unsupported card schema: ${release.schema}`);
  }

  const errors = validateCardSource(release.source);
  if (errors.length) throw new Error(errors.join("; "));
  const size = byteLength(release.source);
  if (release.size !== size) {
    throw new Error("card release size does not match its source");
  }
  const hash = await sha256Hex(release.source);
  if (hash !== release.sha256) {
    throw new Error("card checksum does not match its release record");
  }

  return release.source;
}

/** Every card template a publisher lists, with its latest release metadata. */
export async function listPublisherCards(
  publisher: string,
  service?: string,
): Promise<CardCatalogEntry[]> {
  const client = clientFor(publisher, service);
  const records = await client.card.list();
  const entries: CardCatalogEntry[] = [];

  for (const record of records) {
    const listing = record.value;
    let releaseUri: string | null = null;
    let version: string | null = null;
    let schema: string | null = null;
    let format: string | null = null;
    let sha256: string | null = null;
    let size: number | null = null;
    let error: string | null = null;

    if (listing.latest) {
      try {
        const release = await readRelease(listing.latest, service);
        await parseCardRelease(record.uri, release.value);
        releaseUri = release.uri;
        version = release.value.version;
        schema = release.value.schema;
        format = release.value.format;
        sha256 = release.value.sha256;
        size = release.value.size;
      } catch (cause) {
        error = cause instanceof Error ? cause.message : String(cause);
      }
    } else {
      error = "card has no release";
    }

    entries.push({
      uri: record.uri,
      publisher: record.author ?? publisher,
      listing,
      releaseUri,
      version,
      schema,
      format,
      sha256,
      size,
      error,
    });
  }

  return entries;
}

/**
 * Resolves a card listing and its latest release from the publisher's PDS.
 * The checksum, size, format, and schema are checked before returning source.
 */
export async function resolveCard(
  uri: string,
  options: { service?: string } = {},
): Promise<ResolvedCard> {
  const ref = parseAtUri(uri);
  if (ref.collection !== "at.typbase.card" || !ref.rkey) {
    throw new Error(`Not a card listing URI: ${uri}`);
  }

  const client = clientFor(ref.authority, options.service);
  const listing = await client.card.get(ref.rkey);
  if (!listing) throw new Error(`Card not found: ${uri}`);
  if (!listing.value.latest) throw new Error(`Card has no release: ${uri}`);

  const release = await readRelease(listing.value.latest, options.service);
  const source = await parseCardRelease(uri, release.value);

  return {
    uri,
    listing: listing.value,
    releaseUri: release.uri,
    release: release.value,
    source,
  };
}

export const resolvePublishedCard = resolveCard;

/**
 * Publishes one immutable release and points the listing at it. The source is
 * hashed as UTF-8 bytes, so the same template hashes the same everywhere.
 */
export async function publishCard(
  session: NonNullable<Parameters<typeof createAirspace>[0]["session"]>,
  did: string,
  input: {
    slug: string;
    version: string;
    name: string;
    description?: string;
    license?: string;
    homepage?: string;
    repository?: string;
    tags?: string[];
    forkedFrom?: string;
    source: string;
    changelog?: string;
    service?: string;
  },
): Promise<PublishedCard> {
  const errors = validateCardSource(input.source);
  if (errors.length) throw new Error(errors.join("; "));

  const name = input.name.trim();
  if (!name) throw new Error("card name is required");
  if (!/^[a-z0-9][a-z0-9-]*$/.test(input.slug)) {
    throw new Error(`card slug "${input.slug}" must use lowercase letters, digits, and hyphens`);
  }
  if (!/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(input.version)) {
    throw new Error(`card version "${input.version}" is not semver`);
  }

  const listingUri = `at://${did}/at.typbase.card/${input.slug}`;
  const size = byteLength(input.source);
  const hash = await sha256Hex(input.source);
  const client = createAirspace({
    identity: input.service
      ? { did: did as DidString, service: input.service }
      : (did as DidString),
    collections: {
      card: cardCollections.card,
      cardRelease: cardCollections.cardRelease,
    },
    session,
  });
  const createdAt = new Date().toISOString();
  const releaseKey = `${input.version}-${hash.slice(0, 8)}`.replace(/[^A-Za-z0-9._~:-]+/g, "-");
  const release = await client.cardRelease.put(releaseKey, {
    card: listingUri,
    version: input.version,
    schema: CARD_TEMPLATE_SCHEMA,
    format: CARD_TEMPLATE_FORMAT,
    source: input.source,
    sha256: hash,
    size,
    ...(input.changelog ? { changelog: input.changelog } : {}),
    createdAt,
  });
  const existing = await client.card.get(input.slug);
  const listing = {
    name,
    ...(input.description ? { description: input.description } : {}),
    ...(input.license ? { license: input.license } : {}),
    ...(input.homepage ? { homepage: input.homepage } : {}),
    ...(input.repository ? { repository: input.repository } : {}),
    ...(input.tags?.length ? { tags: input.tags } : {}),
    ...(input.forkedFrom ? { forkedFrom: input.forkedFrom } : {}),
    latest: release.uri,
    createdAt: existing?.value.createdAt ?? createdAt,
    updatedAt: createdAt,
  };
  await client.card.put(input.slug, listing);

  return {
    listingUri,
    releaseUri: release.uri,
    version: input.version,
    sha256: hash,
    size,
  };
}

/** Deletes the listing. Releases stay as history and stop being listed. */
export async function unpublishCard(
  session: NonNullable<Parameters<typeof createAirspace>[0]["session"]>,
  did: string,
  slug: string,
  options: { service?: string } = {},
): Promise<void> {
  const client = createAirspace({
    identity: options.service
      ? { did: did as DidString, service: options.service }
      : (did as DidString),
    collections: { card: cardCollections.card },
    session,
  });
  await client.card.delete(slug);
}

/** A helper for registry pages that have a release URI but not the listing. */
export async function getCardRelease(uri: string): Promise<CardRelease["value"] | null> {
  try {
    return (await readRelease(uri)).value;
  } catch {
    return null;
  }
}

function byteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));

  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
