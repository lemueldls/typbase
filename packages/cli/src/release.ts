import { createAirspace, defineCollections, type DidString } from "airspace";
import { defineLexicons, field, l } from "airspace/lexicon";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

import { publishSession, type AuthOptions } from "./auth";

const GITHUB_API = "https://api.github.com";
const PLACEHOLDER_DID = "did:plc:aaaaaaaaaaaaaaaaaaaaaaaa";

type ReleaseOs = "linux" | "macos" | "windows" | "android" | "ios";
type ReleaseArch = "amd64" | "arm64" | "386" | "arm";

const releaseTarget = l.typedObject(
  "software.release.defs",
  "target",
  l.object({
    os: l.optional(
      l.string({
        minLength: 1,
        knownValues: ["linux", "macos", "windows", "android", "ios"],
      }),
    ),
    architectures: l.optional(
      l.array(
        l.string({
          minLength: 1,
          knownValues: ["amd64", "arm64", "386"],
        }),
        { minLength: 1 },
      ),
    ),
  }),
);

const httpArtifact = l.typedObject(
  "software.release.defs",
  "httpArtifact",
  l.object({
    fileName: l.string({ minLength: 1, maxLength: 255 }),
    url: l.string({ format: "uri" }),
    cid: l.string({ format: "cid" }),
    size: l.integer({ minimum: 0 }),
    mimeType: l.optional(l.string({ minLength: 1 })),
    target: l.optional(l.ref(() => releaseTarget)),
  }),
);

/**
 * The release.software records Typbase writes. The lexicons are previews, so
 * the schemas stay local to the CLI until the definitions settle.
 */
const releaseLexicons = defineLexicons("software.release", {
  project: {
    key: "any",
    name: field.text({ max: 64 }),
    renamedTo: field.text({ max: 2000, format: "at-uri" }).optional(),
    parent: field.text({ max: 2000, format: "at-uri" }).optional(),
  },
  manifest: {
    key: "tid",
    project: field.text({ max: 2000, format: "at-uri" }),
    artifacts: field.raw(l.array(l.union([() => httpArtifact], { closed: false }))),
  },
  version: {
    key: "any",
    project: field.text({ max: 2000, format: "at-uri" }),
    version: field.text({ max: 64 }),
    changelog: field.text({ max: 2000, format: "uri" }).optional(),
    manifest: field.ref("manifest"),
  },
  channel: {
    key: "any",
    project: field.text({ max: 2000, format: "at-uri" }),
    name: field.text({ max: 64 }),
    version: field.ref("version"),
  },
});

const releaseCollections = defineCollections(releaseLexicons);

type ReleaseSession = NonNullable<Parameters<typeof createAirspace>[0]["session"]>;

interface StrongRef {
  uri: string;
  cid: string;
}

export interface ReleaseArtifact {
  $type: "software.release.defs#httpArtifact";
  fileName: string;
  url: string;
  cid: string;
  size: number;
  mimeType?: string;
  target?: {
    os: ReleaseOs;
    architectures?: ReleaseArch[];
  };
}

interface GitHubAsset {
  name: string;
  size: number;
  digest: string | null;
  browserDownloadUrl: string;
  state: string | null;
}

interface GitHubRelease {
  tag: string;
  draft: boolean;
  htmlUrl: string | null;
  assets: GitHubAsset[];
}

export interface ReleasePlan {
  did: string;
  tag: string;
  project: string;
  version: string;
  channel: string;
  projectUri: string;
  versionUri: string;
  channelUri: string;
  versionRkey: string;
  channelRkey: string;
  projectRecord: { name: string };
  manifestRecord: { project: string; artifacts: ReleaseArtifact[] };
  versionRecord: { project: string; version: string; changelog?: string };
  channelRecord: { project: string; name: string };
  artifacts: ReleaseArtifact[];
  skipped: Array<{ name: string; reason: string }>;
  warnings: string[];
}

export interface ReleaseResult extends ReleasePlan {
  published: boolean;
  manifestUri: string | null;
  manifestCid: string | null;
  versionCreated: boolean | null;
  channelChanged: boolean | null;
}

export interface ReleaseOptions extends AuthOptions {
  repo: string;
  tag: string;
  project?: string;
  channel?: string;
  releaseJson?: string;
  githubToken?: string;
  did?: string;
  dryRun?: boolean;
}

/** Lowercase base32 without padding, as CIDv1 spells it. */
function base32Lower(bytes: Uint8Array): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz234567";
  let bits = 0;
  let buffer = 0;
  let out = "";

  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += alphabet[(buffer >>> (bits - 5)) & 31];
      bits -= 5;
    }
    buffer &= (1 << bits) - 1;
  }
  if (bits > 0) out += alphabet[(buffer << (5 - bits)) & 31];

  return out;
}

/** CIDv1 raw SHA-256, the form software.release.defs#httpArtifact requires. */
export function cidForSha256(hex: string): string {
  if (!/^[0-9a-f]{64}$/i.test(hex)) throw new Error(`not a SHA-256 digest: ${hex}`);
  const digest = Buffer.from(hex, "hex");
  const cidBytes = Buffer.concat([Buffer.from([0x01, 0x55, 0x12, 0x20]), digest]);

  return `b${base32Lower(cidBytes)}`;
}

function validateName(value: string, kind: string): string {
  if (value.length > 64) throw new Error(`${kind} "${value}" is longer than 64 characters`);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)) {
    throw new Error(`${kind} "${value}" must be lowercase alphanumerics with interior hyphens`);
  }

  return value;
}

function versionFromTag(tag: string, project: string): string {
  const prefix = `${project}-`;
  const version = tag.startsWith(`${prefix}v`)
    ? tag.slice(prefix.length)
    : tag.startsWith("v")
      ? tag
      : null;
  if (!version) {
    throw new Error(`tag "${tag}" must be ${project}-vX.Y.Z or vX.Y.Z`);
  }
  if (version.length > 64) throw new Error(`version "${version}" is longer than 64 characters`);
  if (!/^v?[a-z0-9]+(?:[.-][a-z0-9]+)*$/.test(version)) {
    throw new Error(
      `version "${version}" must be lowercase alphanumerics, dots, and interior hyphens`,
    );
  }

  return version;
}

function validateFileName(value: string): string {
  if (!value || value.length > 255)
    throw new Error(`asset file name "${value}" has an invalid length`);
  // Control characters are exactly what this check is for.
  // oxlint-disable-next-line no-control-regex
  if (value === "." || value === ".." || /[/\\\u0000-\u001f\u007f]/.test(value)) {
    throw new Error(`asset file name "${value}" is not a safe file name`);
  }

  return value;
}

function validateHttpsUrl(value: string): string {
  const url = new URL(value);
  if (url.protocol !== "https:") throw new Error(`asset URL is not HTTPS: ${value}`);

  return url.href;
}

function parseRepo(repo: string): { owner: string; name: string } {
  const parts = repo.split("/");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new Error(`GitHub repo "${repo}" must be owner/name`);
  }
  if (!/^[\w.-]+$/.test(parts[0]) || !/^[\w.-]+$/.test(parts[1])) {
    throw new Error(`GitHub repo "${repo}" has invalid characters`);
  }

  return { owner: parts[0], name: parts[1] };
}

function parseGitHubAsset(raw: unknown): GitHubAsset {
  if (!raw || typeof raw !== "object") throw new Error("release asset is not an object");
  const record = raw as Record<string, unknown>;
  const name = record.name;
  const size = record.size;
  const url = record.browser_download_url;
  if (typeof name !== "string") throw new Error("release asset has no name");
  if (typeof size !== "number" || !Number.isSafeInteger(size) || size < 0) {
    throw new Error(`release asset "${name}" has an invalid size`);
  }
  if (typeof url !== "string") throw new Error(`release asset "${name}" has no download URL`);

  return {
    name: validateFileName(name),
    size,
    digest: typeof record.digest === "string" ? record.digest : null,
    browserDownloadUrl: validateHttpsUrl(url),
    state: typeof record.state === "string" ? record.state : null,
  };
}

function parseGitHubRelease(raw: unknown, tag: string): GitHubRelease {
  if (!raw || typeof raw !== "object") throw new Error("GitHub release is not an object");
  const record = raw as Record<string, unknown>;
  const tagName = record.tag_name;
  if (typeof tagName !== "string") throw new Error("GitHub release has no tag_name");
  if (tagName !== tag) throw new Error(`GitHub release is ${tagName}, not ${tag}`);
  if (!Array.isArray(record.assets)) throw new Error("GitHub release has no assets array");

  return {
    tag: tagName,
    draft: record.draft === true,
    htmlUrl: typeof record.html_url === "string" ? record.html_url : null,
    assets: record.assets.map(parseGitHubAsset),
  };
}

async function loadRelease(options: ReleaseOptions): Promise<GitHubRelease> {
  if (options.releaseJson) {
    const text = await readFile(options.releaseJson, "utf8");
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      throw new Error(`${options.releaseJson} is not JSON`);
    }

    return parseGitHubRelease(raw, options.tag);
  }

  const { owner, name } = parseRepo(options.repo);
  const headers: Record<string, string> = {
    accept: "application/vnd.github+json",
    "user-agent": "typbase-cli",
  };
  if (options.githubToken) headers.authorization = `Bearer ${options.githubToken}`;

  const response = await fetch(
    `${GITHUB_API}/repos/${owner}/${name}/releases/tags/${encodeURIComponent(options.tag)}`,
    { headers },
  );
  if (!response.ok) {
    const body = await response.text();
    throw new Error(
      `GitHub release ${options.tag} failed (${response.status}): ${body.slice(0, 300)}`,
    );
  }

  return parseGitHubRelease(await response.json(), options.tag);
}

type ArtifactKind = "dmg" | "exe" | "msi" | "appimage" | "deb" | "rpm" | "xbps" | "apk";

function artifactKind(name: string): ArtifactKind | null {
  const lower = name.toLowerCase();
  if (lower.endsWith(".dmg")) return "dmg";
  if (lower.endsWith(".exe")) return "exe";
  if (lower.endsWith(".msi")) return "msi";
  if (lower.endsWith(".appimage")) return "appimage";
  if (lower.endsWith(".deb")) return "deb";
  if (lower.endsWith(".rpm")) return "rpm";
  if (lower.endsWith(".xbps")) return "xbps";
  if (lower.endsWith(".apk")) return "apk";

  return null;
}

function skipReason(name: string): string | null {
  const lower = name.toLowerCase();
  if (/\.(sig|asc|sha256|sha512)$/.test(lower)) return "signature or checksum";
  if (lower === "latest.json" || lower === "android.json") return "update manifest";
  if (lower.endsWith(".aab")) return "Play bundle";
  if (lower.startsWith("binary_")) return "plain binary";
  if (lower.endsWith(".app.tar.gz")) return "updater payload";

  return null;
}

function archFromName(name: string): ReleaseArch | null {
  const lower = name.toLowerCase();
  if (/(?:x86_64|amd64|x64)/.test(lower)) return "amd64";
  if (/(?:aarch64|arm64)/.test(lower)) return "arm64";
  if (/(?:i[3-6]86|i386|i686|x86)/.test(lower)) return "386";
  if (/(?:armv7|armeabi|arm)/.test(lower)) return "arm";

  return null;
}

function androidArchFromName(name: string): ReleaseArch | null {
  const lower = name.toLowerCase();
  if (lower.includes("arm64-v8a")) return "arm64";
  if (lower.includes("armeabi-v7a")) return "arm";
  if (lower.includes("x86_64")) return "amd64";
  if (lower.includes("x86")) return "386";

  return null;
}

function targetFor(kind: ArtifactKind, name: string): ReleaseArtifact["target"] {
  switch (kind) {
    case "dmg":
      return {
        os: "macos",
        architectures: name.toLowerCase().includes("universal")
          ? ["amd64", "arm64"]
          : [archFromName(name) ?? "amd64"],
      };
    case "exe":
    case "msi":
      return { os: "windows", architectures: [archFromName(name) ?? "amd64"] };
    case "appimage":
    case "deb":
    case "rpm":
    case "xbps":
      return { os: "linux", architectures: [archFromName(name) ?? "amd64"] };
    case "apk": {
      const arch = androidArchFromName(name);
      return arch ? { os: "android", architectures: [arch] } : { os: "android" };
    }
    default:
      return undefined;
  }
}

function mimeFor(kind: ArtifactKind): string | undefined {
  switch (kind) {
    case "dmg":
      return "application/x-apple-diskimage";
    case "exe":
      return "application/vnd.microsoft.portable-executable";
    case "msi":
      return "application/x-msi";
    case "appimage":
      return "application/x-executable";
    case "deb":
      return "application/vnd.debian.binary-package";
    case "rpm":
      return "application/x-rpm";
    case "apk":
      return "application/vnd.android.package-archive";
    case "xbps":
      return undefined;
    default:
      return undefined;
  }
}

function digestFromGitHub(value: string | null): string | null {
  if (!value) return null;
  const [algorithm, hex, ...rest] = value.split(":");
  if (algorithm !== "sha256" || !hex || rest.length) {
    throw new Error(`GitHub asset digest "${value}" is not SHA-256`);
  }
  if (!/^[0-9a-f]{64}$/i.test(hex)) throw new Error(`GitHub asset digest "${value}" is malformed`);

  return hex.toLowerCase();
}

async function downloadSha256(url: string): Promise<{ sha256: string; size: number }> {
  const response = await fetch(url, { redirect: "follow" });
  if (!response.ok) throw new Error(`download ${url} failed (${response.status})`);
  if (new URL(response.url).protocol !== "https:") {
    throw new Error(`download ${url} redirected to a non-HTTPS URL`);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());

  return {
    sha256: createHash("sha256").update(bytes).digest("hex"),
    size: bytes.byteLength,
  };
}

async function artifactFromAsset(
  asset: GitHubAsset,
): Promise<{ artifact: ReleaseArtifact } | { skipped: { name: string; reason: string } }> {
  if (asset.state && asset.state !== "uploaded") {
    return { skipped: { name: asset.name, reason: `asset state is ${asset.state}` } };
  }

  const skip = skipReason(asset.name);
  if (skip) return { skipped: { name: asset.name, reason: skip } };

  const kind = artifactKind(asset.name);
  if (!kind) return { skipped: { name: asset.name, reason: "unknown artifact type" } };

  let sha256 = digestFromGitHub(asset.digest);
  let size = asset.size;
  if (!sha256) {
    const downloaded = await downloadSha256(asset.browserDownloadUrl);
    sha256 = downloaded.sha256;
    size = downloaded.size;
    if (asset.size !== downloaded.size) {
      throw new Error(
        `asset ${asset.name} is ${downloaded.size} bytes, GitHub reports ${asset.size}`,
      );
    }
  }

  const mimeType = mimeFor(kind);

  return {
    artifact: {
      $type: "software.release.defs#httpArtifact",
      fileName: asset.name,
      url: asset.browserDownloadUrl,
      cid: cidForSha256(sha256),
      size,
      ...(mimeType ? { mimeType } : {}),
      target: targetFor(kind, asset.name),
    },
  };
}

async function collectArtifacts(
  release: GitHubRelease,
): Promise<{ artifacts: ReleaseArtifact[]; skipped: Array<{ name: string; reason: string }> }> {
  const artifacts: ReleaseArtifact[] = [];
  const skipped: Array<{ name: string; reason: string }> = [];
  const names = new Set<string>();

  for (const asset of release.assets) {
    if (names.has(asset.name)) throw new Error(`release has two assets named ${asset.name}`);
    names.add(asset.name);

    const result = await artifactFromAsset(asset);
    if ("artifact" in result) artifacts.push(result.artifact);
    else skipped.push(result.skipped);
  }

  if (artifacts.length === 0) throw new Error(`release ${release.tag} has no installable assets`);

  artifacts.sort((left, right) =>
    left.fileName < right.fileName ? -1 : left.fileName > right.fileName ? 1 : 0,
  );

  return { artifacts, skipped };
}

function changelogFor(release: GitHubRelease, repo: string): string {
  if (release.htmlUrl) return validateHttpsUrl(release.htmlUrl);
  const { owner, name } = parseRepo(repo);

  return `https://github.com/${owner}/${name}/releases/tag/${encodeURIComponent(release.tag)}`;
}

function buildPlan(
  release: GitHubRelease,
  options: ReleaseOptions,
  did: string,
  artifacts: ReleaseArtifact[],
  skipped: Array<{ name: string; reason: string }>,
): ReleasePlan {
  const project = validateName(options.project ?? "typbase", "project");
  const channel = validateName(options.channel ?? "latest", "channel");
  const version = versionFromTag(release.tag, project);
  const projectUri = `at://${did}/software.release.project/${project}`;
  const versionRkey = `${project}:${version}`;
  const channelRkey = `${project}:${channel}`;
  const changelog = changelogFor(release, options.repo);

  return {
    did,
    tag: release.tag,
    project,
    version,
    channel,
    projectUri,
    versionUri: `at://${did}/software.release.version/${versionRkey}`,
    channelUri: `at://${did}/software.release.channel/${channelRkey}`,
    versionRkey,
    channelRkey,
    projectRecord: { name: project },
    manifestRecord: { project: projectUri, artifacts },
    versionRecord: {
      project: projectUri,
      version,
      changelog,
    },
    channelRecord: { project: projectUri, name: channel },
    artifacts,
    skipped,
    warnings: [
      ...(did === PLACEHOLDER_DID
        ? ["dry run uses a placeholder DID; pass --did to inspect the real record URIs"]
        : []),
      ...(release.draft && options.dryRun
        ? ["release is still a draft; its asset URLs are not public yet"]
        : []),
    ],
  };
}

function createReleaseClient(did: string, session: ReleaseSession, service: string) {
  return createAirspace({
    identity: { did: did as DidString, service },
    collections: releaseCollections,
    session,
  });
}

type ReleaseClient = ReturnType<typeof createReleaseClient>;

/** Catch schema drift before a write, and give dry runs something worth checking. */
function validatePlan(plan: ReleasePlan): void {
  const placeholder: StrongRef = {
    uri: plan.versionUri,
    cid: "bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku",
  };
  const records = [
    [
      "project",
      releaseCollections.project.schema,
      { $type: "software.release.project", ...plan.projectRecord },
    ],
    [
      "manifest",
      releaseCollections.manifest.schema,
      { $type: "software.release.manifest", ...plan.manifestRecord },
    ],
    [
      "version",
      releaseCollections.version.schema,
      { $type: "software.release.version", ...plan.versionRecord, manifest: placeholder },
    ],
    [
      "channel",
      releaseCollections.channel.schema,
      { $type: "software.release.channel", ...plan.channelRecord, version: placeholder },
    ],
  ] as const;
  const issues = records.flatMap(([name, schema, record]) => {
    const result = schema.safeValidate(record);
    if (result.success) return [];

    return result.reason.issues.map(
      (issue) => `${name} ${issue.path.map(String).join(".")}: ${issue.message}`,
    );
  });
  if (issues.length) throw new Error(`release records are invalid: ${issues.join("; ")}`);
}

async function ensureProject(client: ReleaseClient, plan: ReleasePlan): Promise<void> {
  const existing = await client.project.get(plan.project);
  if (!existing) {
    await client.project.create(plan.projectRecord, { rkey: plan.project });
    return;
  }
  if (existing.value.renamedTo) {
    throw new Error(`project ${plan.project} has been renamed to ${existing.value.renamedTo}`);
  }
  if (existing.value.name !== plan.project) {
    throw new Error(`project record ${plan.project} names itself ${existing.value.name}`);
  }
}

async function ensureVersion(
  client: ReleaseClient,
  plan: ReleasePlan,
): Promise<{ version: StrongRef; manifest: StrongRef; created: boolean }> {
  const existing = await client.version.get(plan.versionRkey);
  if (existing) {
    if (existing.value.project !== plan.projectUri) {
      throw new Error(`version ${plan.versionRkey} belongs to ${existing.value.project}`);
    }
    if (existing.value.version !== plan.version) {
      throw new Error(`version record ${plan.versionRkey} contains ${existing.value.version}`);
    }

    return {
      version: { uri: existing.uri, cid: existing.cid },
      manifest: existing.value.manifest,
      created: false,
    };
  }

  const manifest = await client.manifest.create(plan.manifestRecord);
  const version = await client.version.create(
    {
      ...plan.versionRecord,
      manifest: { uri: manifest.uri, cid: manifest.cid },
    },
    { rkey: plan.versionRkey },
  );

  return {
    version: { uri: version.uri, cid: version.cid },
    manifest: { uri: manifest.uri, cid: manifest.cid },
    created: true,
  };
}

async function ensureChannel(
  client: ReleaseClient,
  plan: ReleasePlan,
  version: StrongRef,
): Promise<{ uri: string; changed: boolean }> {
  const existing = await client.channel.get(plan.channelRkey);
  if (existing) {
    if (existing.value.project !== plan.projectUri) {
      throw new Error(`channel ${plan.channelRkey} belongs to ${existing.value.project}`);
    }
    if (existing.value.name !== plan.channel) {
      throw new Error(`channel record ${plan.channelRkey} names itself ${existing.value.name}`);
    }
    if (existing.value.version.uri === version.uri && existing.value.version.cid === version.cid) {
      return { uri: existing.uri, changed: false };
    }
  }

  const written = await client.channel.put(plan.channelRkey, {
    ...plan.channelRecord,
    version,
  });

  return { uri: written.uri, changed: true };
}

export async function publishRelease(options: ReleaseOptions): Promise<ReleaseResult> {
  if (!options.dryRun && options.did) throw new Error("--did only applies to --dry-run");
  const release = await loadRelease(options);
  if (!options.dryRun && release.draft) {
    throw new Error(
      `release ${release.tag} is still a draft; undraft it before publishing records`,
    );
  }

  const { artifacts, skipped } = await collectArtifacts(release);
  if (options.dryRun) {
    if (options.did && !options.did.startsWith("did:")) {
      throw new Error("--did must be a DID");
    }
    const plan = buildPlan(release, options, options.did ?? PLACEHOLDER_DID, artifacts, skipped);
    validatePlan(plan);

    return {
      ...plan,
      published: false,
      manifestUri: null,
      manifestCid: null,
      versionCreated: null,
      channelChanged: null,
    };
  }

  const { session, did, service } = await publishSession(options);
  const plan = buildPlan(release, options, did, artifacts, skipped);
  validatePlan(plan);
  const client = createReleaseClient(did, session, service);

  await ensureProject(client, plan);
  const version = await ensureVersion(client, plan);
  const channel = await ensureChannel(client, plan, version.version);

  return {
    ...plan,
    published: true,
    manifestUri: version.manifest.uri,
    manifestCid: version.manifest.cid,
    versionCreated: version.created,
    channelChanged: channel.changed,
  };
}
