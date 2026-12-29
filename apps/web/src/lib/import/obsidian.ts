import { isFsaSupported, pickDirectory, sniffMime } from "@typbase/storage";
import { normalizePosixPath } from "@typbase/typing";
import { unzipSync } from "fflate";

import type { ImportAssetInput, ImportBundle, ImportNoteInput, ImportWarning } from "./types";

const MAX_ZIP_BYTES = 200 * 1024 * 1024;
const MAX_TOTAL_BYTES = 250 * 1024 * 1024;
const MAX_NOTE_BYTES = 10 * 1024 * 1024;
const MAX_ASSET_BYTES = 25 * 1024 * 1024;
const MAX_NOTES = 2000;
const IGNORED_SEGMENTS = new Set([".obsidian", ".trash", ".git", "__MACOSX", "node_modules"]);

interface SourceFile {
  path: string;
  bytes: Uint8Array;
}

function isIgnoredPath(path: string): boolean {
  const segments = path.split("/");
  if (segments.some((segment) => IGNORED_SEGMENTS.has(segment))) return true;
  if (segments.some((segment) => segment.startsWith(".") && segment !== "." && segment !== "..")) {
    return true;
  }

  return false;
}

function isMarkdown(path: string): boolean {
  return /\.(?:md|markdown)$/i.test(path);
}

function stripSharedRoot(files: SourceFile[]): { files: SourceFile[]; root?: string } {
  const firstSegments = new Set<string>();
  for (const file of files) {
    const segments = file.path.split("/");
    if (segments.length < 2) return { files };
    firstSegments.add(segments[0]!);
  }
  if (firstSegments.size !== 1) return { files };
  const [root] = firstSegments;
  if (!root) return { files };

  return {
    root,
    files: files.map((file) => ({ ...file, path: file.path.slice(root.length + 1) })),
  };
}

function decodeText(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

async function bundleFromFiles(
  input: SourceFile[],
  name: string,
  rootName?: string,
): Promise<ImportBundle> {
  const warnings: ImportWarning[] = [];
  const notes: ImportNoteInput[] = [];
  const assets: ImportAssetInput[] = [];
  const skipped = new Map<string, number>();
  let totalBytes = 0;
  let noteCount = 0;

  for (const file of input) {
    const path = normalizePosixPath(file.path);
    if (!path || isIgnoredPath(path)) continue;
    const bytes = file.bytes;
    totalBytes += bytes.byteLength;
    if (totalBytes > MAX_TOTAL_BYTES) {
      throw new Error("This vault is larger than the 250 MB import limit.");
    }

    if (isMarkdown(path)) {
      noteCount++;
      if (noteCount > MAX_NOTES) {
        throw new Error(
          `This vault has more than ${MAX_NOTES} markdown notes. Split it before importing.`,
        );
      }
      if (bytes.byteLength > MAX_NOTE_BYTES) {
        warnings.push({ file: path, message: "Note is larger than 10 MB and was skipped." });
        continue;
      }
      notes.push({
        key: `obsidian:${path}`,
        sourcePath: path,
        markdown: decodeText(bytes),
      });
      continue;
    }

    const extension = /\.([A-Za-z0-9]+)$/.exec(path)?.[1]?.toLowerCase() ?? "unknown";
    if (bytes.byteLength > MAX_ASSET_BYTES) {
      warnings.push({ file: path, message: "Attachment is larger than 25 MB and was skipped." });
      continue;
    }
    const mime = sniffMime(bytes);
    if (mime === "application/octet-stream") {
      skipped.set(extension, (skipped.get(extension) ?? 0) + 1);
      continue;
    }
    assets.push({
      key: `obsidian:${path}`,
      sourcePath: path,
      bytes,
      mime,
    });
  }

  for (const [extension, count] of skipped) {
    warnings.push({
      message: `Skipped ${count} unsupported .${extension} file${count === 1 ? "" : "s"}.`,
    });
  }
  if (!notes.length) throw new Error("No markdown notes were found in this vault.");

  return {
    kind: "obsidian",
    name: rootName?.trim() || name.trim() || "Obsidian vault",
    notes,
    assets,
    warnings,
  };
}

/** Reads an Obsidian-compatible zip (including Lichen's wiki export). */
export async function readObsidianZip(
  file: Blob & { name?: string },
  options: { name?: string } = {},
): Promise<ImportBundle> {
  if (file.size > MAX_ZIP_BYTES) {
    throw new Error("This zip is larger than the 200 MB import limit.");
  }
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(new Uint8Array(await file.arrayBuffer()));
  } catch (cause) {
    throw new Error(
      `Could not read this zip: ${cause instanceof Error ? cause.message : String(cause)}`,
      { cause },
    );
  }
  const files: SourceFile[] = Object.entries(entries)
    .filter(([path, bytes]) => !path.endsWith("/") && bytes.byteLength > 0)
    .map(([path, bytes]) => ({ path: normalizePosixPath(path), bytes }));
  const rootless = stripSharedRoot(files.filter((entry) => !isIgnoredPath(entry.path)));
  const rootName = rootless.root;
  const fallbackName = options.name ?? file.name?.replace(/\.zip$/i, "") ?? "Obsidian vault";

  return bundleFromFiles(rootless.files, fallbackName, rootName);
}

/** Collects a directory handle from the File System Access API. */
async function collectDirectory(
  dir: FileSystemDirectoryHandle,
  prefix = "",
): Promise<SourceFile[]> {
  const files: SourceFile[] = [];
  const entries = (
    dir as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }
  ).entries();
  for await (const [name, handle] of entries) {
    const path = prefix ? `${prefix}/${name}` : name;
    if (isIgnoredPath(path)) continue;
    if (handle.kind === "directory") {
      files.push(...(await collectDirectory(handle as FileSystemDirectoryHandle, path)));
      continue;
    }
    const file = await (handle as FileSystemFileHandle).getFile();
    files.push({ path, bytes: new Uint8Array(await file.arrayBuffer()) });
  }

  return files;
}

/** Reads an Obsidian vault from a File System Access directory handle. */
export async function readObsidianDirectory(
  directory: FileSystemDirectoryHandle,
): Promise<ImportBundle> {
  const files = await collectDirectory(directory);
  const rootless = stripSharedRoot(files.filter((entry) => !isIgnoredPath(entry.path)));

  return bundleFromFiles(rootless.files, directory.name, rootless.root);
}

/** Opens the browser folder picker and reads an Obsidian vault. */
export async function pickObsidianVault(): Promise<ImportBundle | null> {
  if (!isFsaSupported())
    throw new Error("Folder import needs the File System Access API. Use a zip instead.");
  const directory = await pickDirectory();
  if (!directory) return null;

  return readObsidianDirectory(directory);
}
