export type DownloadPlatform = "android" | "linux" | "macos" | "windows";

export interface DownloadTarget {
  platform: DownloadPlatform;
  abi?: string;
}

export interface ReleaseAsset {
  name: string;
  browser_download_url: string;
}

export interface LatestRelease {
  tag_name?: string;
  html_url?: string;
  assets?: ReleaseAsset[];
}

export interface DownloadLink {
  label: string;
  href: string;
}

export interface DownloadGroup {
  label: string;
  links: DownloadLink[];
}

export interface LandingDownloadOptions {
  href: string;
  label: string;
  groups: DownloadGroup[];
}

export const RELEASES_URL = "https://github.com/lemueldls/typbase/releases/latest";

const RELEASE_API_URL = "https://api.github.com/repos/lemueldls/typbase/releases/latest";
const RELEASE_CACHE_KEY = "typbase:landingRelease";
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const ANDROID_ABI_ORDER = ["arm64-v8a", "armeabi-v7a", "x86", "x86_64"];

interface UserAgentDataLike {
  getHighEntropyValues?: (hints: string[]) => Promise<{
    architecture?: string;
    bitness?: string;
  }>;
}

interface NavigatorLike {
  userAgent?: string;
  userAgentData?: UserAgentDataLike;
}

export function detectDownloadPlatform(
  userAgent: string,
  maxTouchPoints = 0,
): DownloadTarget | null {
  if (/Android/i.test(userAgent)) return { platform: "android" };
  if (/iPhone|iPad|iPod/i.test(userAgent)) return null;
  if (/Macintosh/i.test(userAgent) && maxTouchPoints > 1) return null;
  if (/Windows/i.test(userAgent)) return { platform: "windows" };
  if (/Macintosh|Mac OS X/i.test(userAgent)) return { platform: "macos" };
  if (/CrOS/i.test(userAgent)) return null;
  if (/Linux/i.test(userAgent)) return { platform: "linux" };
  return null;
}

export function downloadLabel(target: DownloadTarget): string {
  switch (target.platform) {
    case "macos":
      return "Download for macOS";
    case "windows":
      return "Download for Windows";
    case "linux":
      return "Download for Linux";
    case "android":
      return "Download for Android";
    default:
      return "Download";
  }
}

export async function detectAndroidAbi(
  navigatorLike: NavigatorLike | undefined = typeof navigator === "undefined"
    ? undefined
    : navigator,
): Promise<string> {
  if (navigatorLike?.userAgentData?.getHighEntropyValues) {
    try {
      const values = await navigatorLike.userAgentData.getHighEntropyValues([
        "architecture",
        "bitness",
      ]);
      if (values.architecture === "arm") {
        return values.bitness === "32" ? "armeabi-v7a" : "arm64-v8a";
      }
      if (values.architecture === "x86") {
        return values.bitness === "32" ? "x86" : "x86_64";
      }
    } catch {
      // Fall back to the user agent when the hints are unavailable.
    }
  }
  const userAgent = navigatorLike?.userAgent ?? "";
  if (/armv7|armeabi/i.test(userAgent)) return "armeabi-v7a";
  if (/x86_64|x64/i.test(userAgent)) return "x86_64";
  return "arm64-v8a";
}

export function selectReleaseAsset(
  release: LatestRelease,
  target: DownloadTarget,
): ReleaseAsset | null {
  const assets = (release.assets ?? []).filter(
    (asset) => asset?.name && asset.browser_download_url && !asset.name.endsWith(".sig"),
  );

  if (target.platform === "macos") {
    const dmg = assets.filter((asset) => asset.name.endsWith(".dmg"));
    return dmg.find((asset) => /universal/i.test(asset.name)) ?? dmg[0] ?? null;
  }

  if (target.platform === "windows") {
    const installers = assets.filter(
      (asset) =>
        (asset.name.endsWith(".exe") || asset.name.endsWith(".msi")) &&
        !asset.name.startsWith("binary_"),
    );
    return (
      installers.find((asset) => /x64|amd64/i.test(asset.name) && asset.name.endsWith(".exe")) ??
      installers.find((asset) => asset.name.endsWith(".exe")) ??
      installers[0] ??
      null
    );
  }

  if (target.platform === "linux") {
    const appImages = assets.filter((asset) => asset.name.endsWith(".AppImage"));
    return appImages.find((asset) => /x64|amd64|x86_64/i.test(asset.name)) ?? appImages[0] ?? null;
  }

  const apks = assets.filter((asset) => asset.name.endsWith(".apk"));
  const matchAbi = (abi: string) => apks.find((asset) => asset.name.endsWith(`_${abi}.apk`));
  return (
    (target.abi ? matchAbi(target.abi) : undefined) ?? matchAbi("arm64-v8a") ?? apks[0] ?? null
  );
}

export function groupReleaseDownloads(release: LatestRelease | null): DownloadGroup[] {
  const assets = (release?.assets ?? []).filter(
    (asset) => asset?.name && asset.browser_download_url && !asset.name.endsWith(".sig"),
  );
  if (assets.length === 0) return [];

  const groups: DownloadGroup[] = [];
  const push = (label: string, links: DownloadLink[]) => {
    if (links.length > 0) groups.push({ label, links });
  };
  const link = (asset: ReleaseAsset, label: string): DownloadLink => ({
    label,
    href: asset.browser_download_url,
  });

  const macos = assets.filter((asset) => asset.name.endsWith(".dmg"));
  push(
    "macOS",
    macos.map((asset) => link(asset, /universal/i.test(asset.name) ? "Universal DMG" : "DMG")),
  );

  const windows = assets.filter(
    (asset) => asset.name.endsWith(".exe") || asset.name.endsWith(".msi"),
  );
  push("Windows", [
    ...windows
      .filter((asset) => !asset.name.startsWith("binary_") && asset.name.endsWith(".exe"))
      .map((asset) => link(asset, /x64|amd64/i.test(asset.name) ? "x64 installer" : "Installer")),
    ...windows
      .filter((asset) => !asset.name.startsWith("binary_") && asset.name.endsWith(".msi"))
      .map((asset) => link(asset, "MSI installer")),
    ...windows
      .filter((asset) => asset.name.startsWith("binary_") && asset.name.endsWith(".exe"))
      .map((asset) =>
        link(asset, /x64|amd64/i.test(asset.name) ? "x64 portable" : "Portable executable"),
      ),
  ]);

  push("Linux", [
    ...assets
      .filter((asset) => asset.name.endsWith(".AppImage"))
      .map((asset) => link(asset, "AppImage")),
    ...assets
      .filter((asset) => asset.name.endsWith(".deb"))
      .map((asset) => link(asset, ".deb package")),
    ...assets
      .filter((asset) => asset.name.endsWith(".rpm"))
      .map((asset) => link(asset, ".rpm package")),
    // ...assets
    //   .filter((asset) => asset.name.endsWith(".xbps"))
    //   .map((asset) => link(asset, "Void package (.xbps)")),
  ]);

  const android = assets
    .filter((asset) => asset.name.endsWith(".apk"))
    .map((asset) => {
      const abi =
        ANDROID_ABI_ORDER.find((value) => asset.name.endsWith(`_${value}.apk`)) ??
        asset.name.replace(/^.*_([^_]+)\.apk$/, "$1");
      return { asset, abi };
    })
    .sort((a, b) => {
      const aIndex = ANDROID_ABI_ORDER.indexOf(a.abi);
      const bIndex = ANDROID_ABI_ORDER.indexOf(b.abi);
      return (aIndex === -1 ? 99 : aIndex) - (bIndex === -1 ? 99 : bIndex);
    })
    .map(({ asset, abi }) => link(asset, abi));
  push("Android", android);

  return groups;
}

function readCachedRelease(): LatestRelease | null {
  try {
    const raw = localStorage.getItem(RELEASE_CACHE_KEY);
    if (!raw) return null;
    const cached = JSON.parse(raw) as { at?: number; release?: LatestRelease };
    if (!cached.release || typeof cached.at !== "number" || Date.now() - cached.at > CACHE_TTL_MS) {
      return null;
    }
    return cached.release;
  } catch {
    return null;
  }
}

function writeCachedRelease(release: LatestRelease): void {
  try {
    localStorage.setItem(RELEASE_CACHE_KEY, JSON.stringify({ at: Date.now(), release }));
  } catch {
    // Storage can be unavailable; the next visit simply fetches again.
  }
}

export async function fetchLatestRelease(
  fetcher: typeof fetch = fetch,
): Promise<LatestRelease | null> {
  const cached = readCachedRelease();
  if (cached) return cached;

  try {
    const response = await fetcher(RELEASE_API_URL, {
      headers: { Accept: "application/vnd.github+json" },
    });
    if (!response.ok) return null;
    const release = (await response.json()) as LatestRelease;
    const slim: LatestRelease = {
      tag_name: release.tag_name,
      html_url: release.html_url,
      assets: (release.assets ?? []).map(({ name, browser_download_url }) => ({
        name,
        browser_download_url,
      })),
    };
    writeCachedRelease(slim);
    return slim;
  } catch {
    return null;
  }
}

async function detectLandingTarget(): Promise<DownloadTarget | null> {
  if (typeof navigator === "undefined") return null;
  const target = detectDownloadPlatform(navigator.userAgent, navigator.maxTouchPoints ?? 0);
  if (target?.platform === "android") target.abi = await detectAndroidAbi();
  return target;
}

export async function loadLandingDownload(): Promise<LandingDownloadOptions> {
  const target = await detectLandingTarget();
  const release = await fetchLatestRelease();
  const asset = target && release ? selectReleaseAsset(release, target) : null;
  return {
    href: asset?.browser_download_url ?? RELEASES_URL,
    label: asset && target ? downloadLabel(target) : "Download",
    groups: groupReleaseDownloads(release),
  };
}
