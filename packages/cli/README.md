# @typbase/cli

Verify and publish Typbase themes, plugins, card templates, and release records.

```sh
typbase theme init my-theme
typbase theme verify my-theme/theme.json --strict
typbase theme publish my-theme/theme.json --identifier you.bsky.social

typbase plugin init my-plugin
typbase plugin verify my-plugin
typbase plugin build my-plugin
typbase plugin publish my-plugin --identifier you.bsky.social

typbase card init my-card
typbase card verify my-card
typbase card publish my-card --identifier you.bsky.social --release 1.0.0
typbase card install at://did:plc:.../at.typbase.card/my-card ./my-card
typbase card fork at://did:plc:.../at.typbase.card/my-card --identifier you.bsky.social

typbase release publish --tag typbase-v0.6.1 --identifier you.bsky.social
typbase release publish --tag typbase-v0.6.1 --release-json release.json --dry-run
```

Publishing accepts `--password` or `ATP_PASSWORD`, and `--service` or
`ATP_SERVICE`. The default service is `https://bsky.social`. Use an app
password, not your account password.

A card package is a directory with `card.json` and `card.typ`. The Typst source
exports `#let render(card)` and stays under 64 KB. `card publish` writes
`at.typbase.card` and `at.typbase.cardRelease` records; `card install` writes a
local package with its registry provenance; `card fork` publishes a copy with
`forkedFrom` pointing at the original listing.

`release publish` writes public `software.release.project`,
`software.release.manifest`, `software.release.version`, and
`software.release.channel` records for a GitHub release. Installer assets
become `httpArtifact` entries pointing at the GitHub download URLs, with a CIDv1
raw SHA-256 and byte size. Signature files, update manifests, Play bundles, and
plain portable binaries are skipped. The release page becomes the version's
changelog URI. Set `GITHUB_TOKEN` to read the release through the GitHub API,
or pass `--release-json` with a saved API response. `--dry-run` validates the
records without logging in. Add `--did` to a dry run when you want the real
record URIs.

The theme, plugin, and card validators live in `@typbase/skin`,
`@typbase/plugin-sdk`, and `@typbase/spaces`, so the app, registry, and CLI
reject the same input.
