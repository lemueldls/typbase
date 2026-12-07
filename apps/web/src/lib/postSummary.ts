const DEFAULT_SUMMARY_LIMIT = 800;

/**
 * Plain-text summary from the first prose paragraph that has content. Joins
 * soft-wrapped lines and skips headings, comments, and code directives so the
 * public card starts with readable prose instead of markup.
 */
export function summarize(source: string, limit = DEFAULT_SUMMARY_LIMIT): string {
  for (const paragraph of source.split(/\n\s*\n/)) {
    const lines = paragraph
      .split("\n")
      .map((line) => line.trim())
      .filter(
        (line) =>
          line.length > 0 &&
          !line.startsWith("=") &&
          !line.startsWith("//") &&
          !line.startsWith("#"),
      );

    const plain = lines
      .join(" ")
      .replace(/[*_`$]/g, "")
      .replace(/\s+/g, " ")
      .trim();

    if (plain) return cap(plain, limit);
  }

  return "";
}

function cap(text: string, limit: number): string {
  if (text.length <= limit) return text;

  const cut = text.slice(0, limit - 3).trimEnd();
  const boundary = cut.lastIndexOf(" ");
  const sentence = cut.search(/[.!?][^.!?]*$/);
  const end = sentence >= limit / 2 ? sentence + 1 : boundary >= limit / 2 ? boundary : cut.length;

  return `${cut.slice(0, end).trimEnd()}...`;
}
