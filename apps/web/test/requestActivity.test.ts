import { describe, expect, it } from "vitest";

import {
  createActivityReporter,
  describeRequest,
  type RequestActivity,
} from "../src/lib/requestActivity";

describe("describeRequest", () => {
  it("classifies typbase request paths", () => {
    expect(describeRequest({ type: "source", value: "/typbase/src/abc.typ" })).toEqual({
      kind: "page",
      name: "typbase/src/abc.typ",
      fraction: null,
    });
    expect(describeRequest({ type: "file", value: "/typbase/query/pages.json" }).kind).toBe("data");
    expect(describeRequest({ type: "source", value: "/typbase/plugin/demo/main.typ" }).kind).toBe(
      "plugin",
    );
    expect(describeRequest({ type: "file", value: "/typbase/blob/abc.png" }).kind).toBe("asset");
    expect(describeRequest({ type: "source", value: "/typbase/lib.typ" }).kind).toBe("path");
  });

  it("names packages by their spec", () => {
    expect(
      describeRequest({
        type: "package",
        value: { namespace: "preview", name: "cetz", version: "0.3.4" },
      }),
    ).toEqual({ kind: "package", name: "@preview/cetz:0.3.4", fraction: null });
  });
});

describe("createActivityReporter", () => {
  it("keeps a package download visible while another pass resolves", () => {
    const seen: Array<RequestActivity | null> = [];
    const reporter = createActivityReporter((activity) => seen.push(activity));
    const packagePass = reporter.begin();
    const localPass = reporter.begin();

    packagePass({ kind: "package", name: "@preview/cetz:0.3.4", fraction: 0.5 });
    localPass({ kind: "data", name: "typbase/query/pages.json", fraction: null });
    localPass(null);
    packagePass(null);

    expect(seen).toEqual([{ kind: "package", name: "@preview/cetz:0.3.4", fraction: 0.5 }, null]);
  });

  it("emits only when the selected activity changes", () => {
    const seen: Array<RequestActivity | null> = [];
    const reporter = createActivityReporter((activity) => seen.push(activity));
    const pass = reporter.begin();

    pass({ kind: "package", name: "@preview/a:1.0.0", fraction: 0.1 });
    pass({ kind: "package", name: "@preview/a:1.0.0", fraction: 0.1 });
    pass({ kind: "package", name: "@preview/a:1.0.0", fraction: 0.2 });
    pass(null);

    expect(seen).toEqual([
      { kind: "package", name: "@preview/a:1.0.0", fraction: 0.1 },
      { kind: "package", name: "@preview/a:1.0.0", fraction: 0.2 },
      null,
    ]);
  });
});
