import { defineHandler } from "nitro";

import { registryCatalog } from "../../lib/catalog";

export default defineHandler(async () => {
  const catalog = await registryCatalog();

  return {
    publishers: catalog.publishers,
    warnings: catalog.warnings,
    cards: catalog.cards.map((entry) => ({
      uri: entry.uri,
      publisher: entry.publisher,
      name: entry.listing.name,
      description: entry.listing.description ?? "",
      license: entry.listing.license ?? "",
      homepage: entry.listing.homepage ?? "",
      repository: entry.listing.repository ?? "",
      tags: entry.listing.tags ?? [],
      forkedFrom: entry.listing.forkedFrom ?? "",
      version: entry.version,
      schema: entry.schema,
      format: entry.format,
      release: entry.releaseUri,
      sha256: entry.sha256,
      size: entry.size,
      error: entry.error,
    })),
  };
});
