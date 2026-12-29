/**
 * Normalizes a relative POSIX-style path: backslashes become slashes, empty
 * and dot segments are dropped, and parent segments are collapsed.
 */
export function normalizePosixPath(value: string): string {
  const stack: string[] = [];
  for (const part of value.replace(/\\/g, "/").split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (stack.length) stack.pop();
      continue;
    }
    stack.push(part);
  }

  return stack.join("/");
}

/** Last segment of a POSIX-style path. */
export function posixBasename(value: string): string {
  const normalized = normalizePosixPath(value);

  return normalized.slice(normalized.lastIndexOf("/") + 1);
}

/** Everything before the last segment of a POSIX-style path. */
export function posixDirname(value: string): string {
  const normalized = normalizePosixPath(value);
  const index = normalized.lastIndexOf("/");

  return index < 0 ? "" : normalized.slice(0, index);
}
