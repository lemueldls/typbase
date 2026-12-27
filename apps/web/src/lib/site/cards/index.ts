import type { SiteCardTemplateId } from "@typbase/typing";

import type { SocialCardTemplate } from "./types";

import notebookSource from "./notebook.typ?raw";

export const DEFAULT_SOCIAL_CARD_TEMPLATE: SiteCardTemplateId = "notebook";

export const SOCIAL_CARD_TEMPLATES: Record<SiteCardTemplateId, SocialCardTemplate> = {
  notebook: {
    id: "notebook",
    revision: 3,
    source: notebookSource,
  },
};

export function resolveSocialCardTemplate(id: string | null | undefined): SocialCardTemplate {
  if (id && id in SOCIAL_CARD_TEMPLATES) {
    return SOCIAL_CARD_TEMPLATES[id as SiteCardTemplateId];
  }

  return SOCIAL_CARD_TEMPLATES[DEFAULT_SOCIAL_CARD_TEMPLATE];
}

export function socialCardTemplateKey(template: SocialCardTemplate): string {
  return `${template.id}:${template.revision}:${hashString(template.source)}`;
}

function hashString(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }

  return (hash >>> 0).toString(16).padStart(8, "0");
}

export type { SocialCardInput, SocialCardTemplate } from "./types";
