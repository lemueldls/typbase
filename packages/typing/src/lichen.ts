/** One wiki target a workspace exports to, scoped to the exporting account. */
export interface LichenWikiTarget {
  /** AT-URI of the wiki.lichen.wiki record. */
  uri: string;
  did: string;
  /** Permanent wiki slug, also the record key. */
  slug: string;
  name: string;
}

/** Persistent binding between one Typbase page and one Lichen note. */
export interface LichenPageBinding {
  /** AT-URI of the wiki.lichen.note record. */
  noteUri: string;
  /** Permanent note slug. */
  slug: string;
  /** Timestamp copied into the wiki.lichen.note record on creation. */
  noteCreatedAt?: string;
  /** Head observed by this device after the last confirmed export. */
  headRevisionUri?: string;
  /** Last revision written for this binding, while the appview catches up. */
  pendingRevisionUri?: string;
  pendingContentHash?: string;
  pendingTitle?: string;
  /** Hash of the exported content with stable asset placeholders. */
  contentHash?: string;
  title?: string;
  updatedAt: number;
}

export interface LichenAccountBinding {
  wiki?: LichenWikiTarget;
  pages: Record<string, LichenPageBinding>;
}
