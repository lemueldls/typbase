import type { SiteCardTemplateId, SiteCardTemplateRef, SiteSettings } from "@typbase/typing";

import type { SocialCardTemplate } from "./types";

import { customCardTemplateId, findCustomCardTemplate } from "./local";
import notebookSource from "./notebook.typ?raw";

export const DEFAULT_SOCIAL_CARD_TEMPLATE: SiteCardTemplateId = "notebook";

const BUILT_IN_SOCIAL_CARD_TEMPLATES: Record<SiteCardTemplateId, SocialCardTemplate> = {
  notebook: {
    id: "notebook",
    revision: 6,
    source: notebookSource,
  },
};

/** The product card fallback, independent of site settings. */
export function defaultSocialCardTemplate(): SocialCardTemplate {
  return BUILT_IN_SOCIAL_CARD_TEMPLATES[DEFAULT_SOCIAL_CARD_TEMPLATE];
}

export function resolveSocialCardTemplate(
  site: Pick<SiteSettings, "cardTemplate" | "cardTemplates">,
  ref?: string | null,
): SocialCardTemplate {
  const requested = (ref ?? site.cardTemplate ?? DEFAULT_SOCIAL_CARD_TEMPLATE).trim();
  const direct = templateForRef(site, requested);
  if (direct) return direct;

  const siteDefault = site.cardTemplate?.trim() || DEFAULT_SOCIAL_CARD_TEMPLATE;
  if (requested !== siteDefault) {
    const fallback = templateForRef(site, siteDefault);
    if (fallback) return fallback;
  }

  return defaultSocialCardTemplate();
}

export function socialCardTemplateKey(template: SocialCardTemplate): string {
  return `${template.id}:${template.revision}:${hashString(template.source)}`;
}

function templateForRef(
  site: Pick<SiteSettings, "cardTemplates">,
  ref: string,
): SocialCardTemplate | null {
  if (ref in BUILT_IN_SOCIAL_CARD_TEMPLATES) {
    return BUILT_IN_SOCIAL_CARD_TEMPLATES[ref as SiteCardTemplateId];
  }
  if (!customCardTemplateId(ref)) return null;
  const found = findCustomCardTemplate(site, ref);
  if (!found) return null;

  return {
    id: ref as SiteCardTemplateRef,
    revision: 1,
    source: found.template.source,
  };
}

function hashString(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }

  return (hash >>> 0).toString(16).padStart(8, "0");
}

export * from "./local";
export type { SocialCardInput, SocialCardTemplate } from "./types";
