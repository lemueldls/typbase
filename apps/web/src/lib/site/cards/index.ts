import type { SiteCardTemplateId } from "@typbase/typing";

import type { SocialCardTemplate } from "./types";

import { classicCardHtml } from "./classic";
import { notebookCardHtml } from "./notebook";

export const DEFAULT_SOCIAL_CARD_TEMPLATE: SiteCardTemplateId = "notebook";

export const SOCIAL_CARD_TEMPLATES: Record<SiteCardTemplateId, SocialCardTemplate> = {
  notebook: { id: "notebook", revision: 1, renderHtml: notebookCardHtml },
  classic: { id: "classic", revision: 1, renderHtml: classicCardHtml },
};

export function resolveSocialCardTemplate(id: string | null | undefined): SocialCardTemplate {
  if (id && id in SOCIAL_CARD_TEMPLATES) {
    return SOCIAL_CARD_TEMPLATES[id as SiteCardTemplateId];
  }

  return SOCIAL_CARD_TEMPLATES[DEFAULT_SOCIAL_CARD_TEMPLATE];
}

export function socialCardTemplateKey(template: SocialCardTemplate): string {
  return `${template.id}:${template.revision}`;
}

export type { SocialCardInput, SocialCardPalette, SocialCardTemplate } from "./types";
export { socialCardPalette } from "./types";
