import { describe, expect, it } from "vitest";

import {
  detectDownloadPlatform,
  downloadLabel,
  groupReleaseDownloads,
  selectReleaseAsset,
  type LatestRelease,
} from "../src/lib/landing/downloads";

const assets = [
  "android.json",
  "binary_0.7.1_universal",
  "binary_0.7.1_x64",
  "binary_0.7.1_x64.exe",
  "Typbase_0.7.1_amd64.AppImage",
  "Typbase_0.7.1_amd64.AppImage.sig",
  "Typbase_0.7.1_amd64.deb",
  "Typbase_0.7.1_arm64-v8a.apk",
  "Typbase_0.7.1_armeabi-v7a.apk",
  "Typbase_0.7.1_x86.apk",
  "Typbase_0.7.1_x86_64.apk",
  "Typbase_0.7.1_universal.app.tar.gz",
  "Typbase_0.7.1_universal.dmg",
  "Typbase_0.7.1_x64.exe",
  "Typbase_0.7.1_x64.exe.sig",
  "Typbase_0.7.1_x86_64.rpm",
  "typbase-0.7.1_1.x86_64.xbps",
].map((name) => ({
  name,
  browser_download_url: `https://example.test/${name}`,
}));

const release: LatestRelease = {
  tag_name: "typbase-v0.7.1",
  html_url: "https://example.test/release",
  assets,
};

function picked(target: Parameters<typeof selectReleaseAsset>[1]): string | undefined {
  return selectReleaseAsset(release, target)?.name;
}

describe("landing downloads", () => {
  it("detects desktop and Android visitors", () => {
    expect(detectDownloadPlatform("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)")).toEqual({
      platform: "macos",
    });
    expect(detectDownloadPlatform("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toEqual({
      platform: "windows",
    });
    expect(detectDownloadPlatform("Mozilla/5.0 (X11; Linux x86_64)")).toEqual({
      platform: "linux",
    });
    expect(detectDownloadPlatform("Mozilla/5.0 (Linux; Android 14; Pixel 8)")).toEqual({
      platform: "android",
    });
    expect(
      detectDownloadPlatform("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)"),
    ).toBeNull();
    expect(detectDownloadPlatform("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 5)).toBeNull();
  });

  it("picks the direct installer for each platform", () => {
    expect(picked({ platform: "macos" })).toBe("Typbase_0.7.1_universal.dmg");
    expect(picked({ platform: "windows" })).toBe("Typbase_0.7.1_x64.exe");
    expect(picked({ platform: "linux" })).toBe("Typbase_0.7.1_amd64.AppImage");
    expect(picked({ platform: "android", abi: "armeabi-v7a" })).toBe(
      "Typbase_0.7.1_armeabi-v7a.apk",
    );
    expect(picked({ platform: "android", abi: "x86_64" })).toBe("Typbase_0.7.1_x86_64.apk");
    expect(picked({ platform: "android", abi: "unknown" })).toBe("Typbase_0.7.1_arm64-v8a.apk");
  });

  it("labels the platform CTA", () => {
    expect(downloadLabel({ platform: "macos" })).toBe("Download for macOS");
    expect(downloadLabel({ platform: "android" })).toBe("Download for Android");
  });

  it("groups all release downloads for the options disclosure", () => {
    const groups = groupReleaseDownloads(release);
    expect(groups.map((group) => group.label)).toEqual(["macOS", "Windows", "Linux", "Android"]);
    expect(groups[0]?.links.map((link) => link.label)).toEqual(["Universal DMG"]);
    expect(groups[1]?.links.map((link) => link.label)).toEqual(["x64 installer", "x64 portable"]);
    expect(groups[2]?.links.map((link) => link.label)).toEqual([
      "AppImage",
      ".deb package",
      ".rpm package",
      // "Void package (.xbps)",
    ]);
    expect(groups[3]?.links.map((link) => link.label)).toEqual([
      "arm64-v8a",
      "armeabi-v7a",
      "x86",
      "x86_64",
    ]);
    expect(groupReleaseDownloads(null)).toEqual([]);
  });
});
