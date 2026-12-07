import { describe, expect, it } from "vitest";

import { injectHead, postPath, postRkey } from "../src/lib/publicPost";

describe("public posts", () => {
  it("derives the record key from a post URI", () => {
    expect(postRkey("at://did:plc:abc/at.typbase.post/page-1")).toBe("page-1");
  });

  it("builds an encoded post path", () => {
    expect(postPath("did:plc:abc", "page-1")).toBe("/p/did:plc:abc/page-1");
  });

  it("injects head content into a full document", () => {
    expect(injectHead("<html><head><title>x</title></head><body /></html>", "<base />")).toBe(
      "<html><head><base /><title>x</title></head><body /></html>",
    );
  });

  it("adds a head to a document without one", () => {
    expect(injectHead("<html><body /></html>", "<base />")).toBe(
      "<html><head><base /></head><body /></html>",
    );
  });

  it("prepends head content to a fragment", () => {
    expect(injectHead("<p>note</p>", "<base />")).toBe("<base /><p>note</p>");
  });
});
