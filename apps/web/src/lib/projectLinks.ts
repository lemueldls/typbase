import type { MaterialSymbol } from "material-symbols";

/** Public project home, linked from the Help menu and Settings. */
export const PROJECT_URL = "https://github.com/lemueldls/typbase";

/** Canonical product home, linked from published sites. */
export const HOME_URL = "https://typbase.at/";

/** Public beta announcement for the permissioned spaces sync uses. */
export const SPACES_BETA_URL = "https://atproto.com/blog/the-spaces-public-beta-is-now-live";

export const ISSUES_URL = `${PROJECT_URL}/issues`;

export const DOCS_URL = "https://docs.typbase.at";

export const COLIBRI_URL =
  "https://colibri.social/invite/did:plc:bylqgpgdxklrlsdoqfltyqwm/aJ7xhQcpee";

export interface ResourceLink {
  id: string;
  labelKey: string;
  icon: MaterialSymbol;
  href: string;
}

export interface ResourceGroup {
  id: string;
  links: ResourceLink[];
}

/** App-shell resource links. The origin resolves the landing and privacy pages. */
export function appOrigin(configured: string): string {
  const value = configured.trim().replace(/\/+$/, "");
  if (value) return value;

  return typeof window !== "undefined" ? window.location.origin : HOME_URL.replace(/\/+$/, "");
}

export function appResourceGroups(origin: string): ResourceGroup[] {
  const base = origin.replace(/\/+$/, "");

  return [
    {
      id: "about",
      links: [
        { id: "welcome", labelKey: "nav.welcomePage", icon: "home", href: `${base}/welcome` },
        { id: "docs", labelKey: "nav.docs", icon: "menu_book", href: DOCS_URL },
      ],
    },
    {
      id: "community",
      links: [
        { id: "source", labelKey: "nav.sourceCode", icon: "code", href: PROJECT_URL },
        { id: "issues", labelKey: "nav.issues", icon: "bug_report", href: ISSUES_URL },
        { id: "colibri", labelKey: "nav.colibri", icon: "groups", href: COLIBRI_URL },
      ],
    },
    {
      id: "legal",
      links: [
        { id: "privacy", labelKey: "privacy.title", icon: "privacy_tip", href: `${base}/privacy` },
      ],
    },
  ];
}
