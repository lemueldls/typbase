import { parse as parseYaml } from "yaml";

export interface ParsedFrontmatter {
  data: Record<string, unknown>;
  body: string;
  error?: string;
}

const FRONTMATTER = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

/** Splits a leading YAML block from a markdown document. */
export function parseFrontmatter(markdown: string): ParsedFrontmatter {
  const source = markdown.replace(/\r\n/g, "\n");
  const match = FRONTMATTER.exec(source);
  if (!match) return { data: {}, body: source };
  let parsed: unknown;
  try {
    parsed = parseYaml(match[1] ?? "");
  } catch (cause) {
    return {
      data: {},
      body: source.slice(match[0].length),
      error: cause instanceof Error ? cause.message : String(cause),
    };
  }

  const data =
    parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};

  return { data, body: source.slice(match[0].length) };
}

export function frontmatterText(data: Record<string, unknown>, keys: readonly string[]): string {
  for (const key of keys) {
    const value = data[key];
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number" || typeof value === "boolean") return String(value);
  }

  return "";
}

export function frontmatterList(data: Record<string, unknown>, keys: readonly string[]): string[] {
  for (const key of keys) {
    const value = data[key];
    if (Array.isArray(value)) {
      return value
        .map((entry) =>
          typeof entry === "string" || typeof entry === "number" ? String(entry) : "",
        )
        .map((entry) => entry.trim())
        .filter(Boolean);
    }
    if (typeof value === "string") {
      return value
        .split(/[,\n]/)
        .map((entry) => entry.trim())
        .filter(Boolean);
    }
  }

  return [];
}
