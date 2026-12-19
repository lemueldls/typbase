import type { TypstRequest } from "@typbase/engine";

import { specString } from "~/lib/packages";

export type RequestActivityKind = "package" | "page" | "data" | "plugin" | "asset" | "path";

/** One host resolution the editor or a plugin surface is waiting on. */
export interface RequestActivity {
  kind: RequestActivityKind;
  /** Package spec or root-relative request path. */
  name: string;
  /** 0..1 while package bytes stream; null when indeterminate. */
  fraction: number | null;
}

/** Describes one engine request for status UI. */
export function describeRequest(request: TypstRequest): RequestActivity {
  if (request.type === "package") {
    return {
      kind: "package",
      name: specString({
        namespace: request.value.namespace,
        name: request.value.name,
        version: request.value.version,
      }),
      fraction: null,
    };
  }

  const path = request.value.replace(/^\//, "");
  const kind: RequestActivityKind = path.startsWith("typbase/src/")
    ? "page"
    : path.startsWith("typbase/query/")
      ? "data"
      : path.startsWith("typbase/plugin/") || path === "typbase/ui.typ"
        ? "plugin"
        : path.startsWith("typbase/blob/")
          ? "asset"
          : "path";

  return { kind, name: path, fraction: null };
}

function sameActivity(left: RequestActivity | null, right: RequestActivity | null): boolean {
  return (
    left === right ||
    (left !== null &&
      right !== null &&
      left.kind === right.kind &&
      left.name === right.name &&
      left.fraction === right.fraction)
  );
}

function summary(active: Map<number, RequestActivity>): RequestActivity | null {
  const entries = [...active.values()];
  if (entries.length === 0) return null;

  // Package downloads win so a concurrent local lookup cannot hide progress.
  return (
    entries.find((entry) => entry.kind === "package" && entry.fraction !== null) ??
    entries.find((entry) => entry.kind === "package") ??
    entries[entries.length - 1]!
  );
}

/**
 * Coalesces overlapping resolution passes into one activity for the UI. The
 * editor, linter, and preview can ask for the same sources at the same time.
 */
export function createActivityReporter(emit: (activity: RequestActivity | null) => void) {
  const active = new Map<number, RequestActivity>();
  let next = 1;
  let last: RequestActivity | null = null;

  function publish(): void {
    const nextActivity = summary(active);
    if (sameActivity(last, nextActivity)) return;
    last = nextActivity;
    emit(nextActivity);
  }

  return {
    /** Starts one pass. Call the returned callback with null when it settles. */
    begin(): (activity: RequestActivity | null) => void {
      const id = next++;
      return (activity) => {
        if (activity) active.set(id, activity);
        else active.delete(id);
        publish();
      };
    },
  };
}
