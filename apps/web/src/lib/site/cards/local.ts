import type { SiteCardTemplateRef, SiteCustomCardTemplate, SiteSettings } from "@typbase/typing";

import { STARTER_CARD_TEMPLATE } from "@typbase/typing";

export { STARTER_CARD_TEMPLATE };

export const CUSTOM_CARD_TEMPLATE_PREFIX = "custom:";
export const MAX_SITE_CARD_TEMPLATES = 24;
export const MAX_CARD_TEMPLATE_NAME = 80;

export function customCardTemplateRef(id: string): SiteCardTemplateRef {
  return `${CUSTOM_CARD_TEMPLATE_PREFIX}${id}`;
}

export function customCardTemplateId(ref: string | null | undefined): string | null {
  if (!ref?.startsWith(CUSTOM_CARD_TEMPLATE_PREFIX)) return null;
  const id = ref.slice(CUSTOM_CARD_TEMPLATE_PREFIX.length).trim();

  return id || null;
}

export function findCustomCardTemplate(
  site: Pick<SiteSettings, "cardTemplates">,
  ref: string | null | undefined,
): { id: string; template: SiteCustomCardTemplate } | null {
  const id = customCardTemplateId(ref);
  if (!id) return null;
  const template = site.cardTemplates?.[id];
  if (!template || typeof template.source !== "string" || !template.source.trim()) return null;

  return {
    id,
    template: {
      ...template,
      name: typeof template.name === "string" ? template.name : "",
      source: template.source,
    },
  };
}

/** Applies editor changes while keeping provenance metadata. */
export function editCustomCardTemplate(
  template: SiteCustomCardTemplate,
  name: string,
  source: string,
): SiteCustomCardTemplate {
  return {
    ...template,
    name,
    source,
    ...(template.registry ? { modified: true } : {}),
  };
}
