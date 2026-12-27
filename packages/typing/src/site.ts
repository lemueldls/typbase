/**
 * A site is a public projection of a workspace. The workspace stays the
 * editable source. These settings say which pages leave it, how they are laid
 * out, and where the built files are hosted.
 */

/** Whether a page is built into the site. */
export type SiteVisibility = "public" | "unlisted" | "private";

/** How the generated pages are styled. */
export type SiteTheme = "light" | "workspace";

/** Navigation placement in the generated shell. */
export type SiteNavigation = "sidebar" | "top" | "both" | "none";

/** Published shell layout. Docs keeps navigation in a left rail and context in a right rail. */
export type SiteLayout = "classic" | "docs";

/** Where generated social cards are used. */
export type SiteSocialImages = "page" | "site" | "off";

/** Built-in artwork for generated social cards. */
export type SiteCardTemplateId = "notebook";

/** Reference to a built-in or workspace-local card template. */
export type SiteCardTemplateRef = SiteCardTemplateId | `custom:${string}`;

/** Palette mode used for generated cards. "match" follows the site default. */
export type SiteCardTheme = "match" | "light" | "dark";

/** A Typst card template stored in the workspace. */
export interface SiteCustomCardTemplate {
  name: string;
  source: string;
  /** Present while this copy tracks a published registry listing. */
  registry?: {
    listingUri: string;
    releaseUri: string;
    version: string;
    sha256: string;
  };
  /** Listing this copy was forked from; stops automatic registry updates. */
  forkedFrom?: string;
  /** True after a tracked copy is edited locally. */
  modified?: boolean;
}

export interface SitePageSettings {
  /**
   * Public pages appear in navigation, search, feeds, and the sitemap.
   * Unlisted pages are built and reachable but stay out of all of those.
   * Private pages are not built at all.
   */
  visibility?: SiteVisibility;
  /** Path segment override. Without one the page path supplies the URL. */
  slug?: string;
  /** Title override for the website and Standard.site records. */
  title?: string;
  description?: string;
  tags?: string[];
  hiddenFromNav?: boolean;
  includeInSearch?: boolean;
  includeInFeed?: boolean;
  /** Card template override; unset inherits the site template. */
  cardTemplate?: SiteCardTemplateRef;
}

export interface SiteDeployState {
  url: string;
  wispUri: string;
  manifestCid: string | null;
  deployedAt: number;
  buildHash: string;
  pageCount: number;
  fileCount: number;
  totalBytes: number;
  standardPublicationUri: string | null;
}

export interface SiteWispSettings {
  /** Hosting service, defaulting to the public wisp.place instance. */
  serviceUrl: string;
  /** Service DID used for the domain XRPC audience. */
  serviceDid: string;
  /** Record key of the `place.wisp.fs` record. */
  siteRkey: string;
  /** Claimed `<label>.wisp.place` subdomain, when there is one. */
  subdomain: string;
  /** Custom domain, when there is one. */
  customDomain: string;
  domainStatus: "none" | "pending" | "verified" | "error";
  domainError: string;
  /** DNS records wisp.place returned for a pending custom domain. */
  domainDns: { txtName: string; txtValue: string; cnameTarget: string } | null;
  /** Account that publishes the site. Only that account may deploy. */
  publisherDid: string | null;
  lastDeploy: SiteDeployState | null;
  /**
   * SHA-256 per published file path. Synced with the workspace so another
   * device can reuse wisp.place blobs instead of uploading every file again.
   */
  fileHashes?: Record<string, string>;
}

export interface SiteStandardSettings {
  /** Write `site.standard.publication` and `site.standard.document` records. */
  enabled: boolean;
  /** Stable TID of the publication record. */
  publicationRkey: string | null;
  publicationUri: string | null;
  /** Page id to document rkey. Kept so updates reuse the same records. */
  documentRkeys: Record<string, string>;
  /** Whether the publication may appear in Standard.site discovery feeds. */
  showInDiscover: boolean;
}

export interface SiteSettings {
  /** Display name. Empty follows the workspace name. */
  name: string;
  description: string;
  /** Explicit byline for generated cards, such as @alice.example. */
  author: string;
  /** URL-safe site name, also the wisp.place site rkey. */
  slug: string;
  /** Page shown at `/`. Empty follows the workspace home page. */
  homePageId: string | null;
  theme: SiteTheme;
  /** Generate one card per page, one shared site card, or none. */
  socialImages: SiteSocialImages;
  /** Site-wide artwork for generated social cards. */
  cardTemplate: SiteCardTemplateRef;
  /** Workspace-local Typst card templates keyed by id. */
  cardTemplates: Record<string, SiteCustomCardTemplate>;
  /** Light or dark card palette. "match" follows the site default. */
  cardTheme: SiteCardTheme;
  /** Visibility for pages without an explicit override. */
  defaultVisibility: SiteVisibility;
  pages: Record<string, SitePageSettings>;
  navigation: SiteNavigation;
  /** Desktop shell layout. */
  layout: SiteLayout;
  showSearch: boolean;
  showToc: boolean;
  showDates: boolean;
  /** Use Material Symbols for site chrome and the workspace icon. */
  showIcons: boolean;
  /** Show the "Made with Typbase" footer. */
  showFooter: boolean;
  /** Show the site name beside the Typbase footer link. */
  showFooterName: boolean;
  /** Show an interactive graph of links between public pages. */
  showGraph: boolean;
  /**
   * Render each source line as its own block, keeping the editor's line
   * spacing. Without it pages compile as ordinary Typst, so single line
   * breaks join and blank lines separate paragraphs.
   */
  preserveNewlines: boolean;
  /** Write sitemap.xml and robots.txt. */
  includeSitemap: boolean;
  /** Write feed.xml. */
  includeFeed: boolean;
  wisp: SiteWispSettings;
  standard: SiteStandardSettings;
}

export const DEFAULT_SITE_SETTINGS: SiteSettings = {
  name: "",
  description: "",
  author: "",
  slug: "",
  homePageId: null,
  theme: "workspace",
  socialImages: "page",
  cardTemplate: "notebook",
  cardTemplates: {},
  cardTheme: "match",
  defaultVisibility: "private",
  pages: {},
  navigation: "sidebar",
  layout: "docs",
  showSearch: true,
  showToc: true,
  showDates: true,
  showIcons: false,
  showFooter: true,
  showFooterName: true,
  showGraph: false,
  preserveNewlines: false,
  includeSitemap: true,
  includeFeed: true,
  wisp: {
    serviceUrl: "https://wisp.place",
    serviceDid: "did:web:wisp.place",
    siteRkey: "",
    subdomain: "",
    customDomain: "",
    domainStatus: "none",
    domainError: "",
    domainDns: null,
    publisherDid: null,
    lastDeploy: null,
  },
  standard: {
    enabled: true,
    publicationRkey: null,
    publicationUri: null,
    documentRkeys: {},
    showInDiscover: true,
  },
};
