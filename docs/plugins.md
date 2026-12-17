# Writing a plugin

A plugin is a folder of Typst and CSS plus a `plugin.json`. The host compiles
its surfaces to sandboxed HTML, wires interactions back as actions, and stores
the plugin's records in a Loro doc that syncs like a page.

## Where plugins live

- First-party plugins ship in `plugins/<slug>/` and are
  always in the catalog. The app bundles them at build time.
- Local plugins live in `plugins/<slug>/` inside the workspace storage root.
  Import a folder from the plugin manager, create one in the studio, or write
  the files by hand; the storage watcher picks up external edits where the
  backend supports it (Tauri, picked folder).
- `plugins/` is a reserved root: its `.typ` files are plugin sources, never
  pages.

```
plugins/my-plugin/
  plugin.json    manifest
  main.typ       entry module
  style.css      optional, injected into the surface shadow root
```

## Manifest

```json
{
  "id": "local:my-plugin",
  "name": "My plugin",
  "version": "0.1.0",
  "description": "What it does.",
  "api": "typbase.host.v2",
  "entry": "main.typ",
  "icon": "extension",
  "capabilities": ["plugin.data"],
  "collections": {
    "notes": {
      "fields": {
        "text": { "type": "string" },
        "x": { "type": "number" },
        "y": { "type": "number" }
      }
    }
  },
  "hostComponents": ["canvas"],
  "surfaces": [
    { "kind": "widget", "fn": "widget", "title": "My plugin", "icon": "extension" },
    { "kind": "pane", "fn": "pane", "title": "My plugin", "icon": "extension" },
    { "kind": "window", "fn": "window", "title": "My plugin", "icon": "extension" }
  ]
}
```

- `api` is exactly `typbase.host.v2`. v1 manifests are rejected.
- `id` is `local:<name>` or a published listing URI, for example
  `at://did:plc:.../at.typbase.plugin/my-plugin`. The `<slug>` a note imports from
  is derived from the id, so `local:my-plugin` becomes
  `/typbase/plugin/my-plugin/`. An Atmosphere id keeps its whole form, because
  two authors can both publish the same plugin name.
- `version` is compared against the installed record on every catalog refresh.
  Editing a plugin updates the sidebar and the studio without reopening the
  workspace.
- A field marked `optional: true` may be omitted. An absent required field is
  reported as missing rather than as a type error, and an `append` is checked
  for the fields it left out while a `merge` only sends the fields it changes.
- `hostComponents` may only name components the host implements, today `canvas`.
  An unknown name is rejected when the manifest is parsed, so the mistake shows
  up in the studio rather than as a missing element in a surface.
- `plugin.data` gates the instance's synced collections both ways. Without it a
  surface sees `ctx.state` as empty and its patches are refused, which is
  reported as an error on the surface. Add `site.publish` when a public page
  may embed the data. Site builds block every other plugin's `plugin-data`
  query so a page cannot publish private records by naming another instance.
  The diagrams plugin declares it for node and edge embeds.
- `surfaces` declares at most one `widget` (sidebar), `pane` (main area), and
  `window` (floating window) per plugin. Every instance of the plugin renders
  all of them from the same data.
- `collections` declares the fields a patch may write. `id` is reserved and
  never listed.

Installing a plugin creates one instance. A second instance is an independent
copy with its own data doc; both sync to the Atmosphere like pages. The plugin
manager renames instances; the new name shows in the sidebar, the window
title, and `ctx.instance.title`. A `window` instance also gets a host-chrome
close and drag; a `pane` instance opens from the sidebar row.

## A surface

A surface function receives `ctx` and returns `surface(ui, state, view)`; `ui`
is the content and the other two are patch fields:

```typst
#import "/typbase/ui.typ": *

#let step(state, view, action, ctx) = {
  if action.name == "note.bump" {
    ops-view((count: view.at("count", default: 0) + 1))
  } else {
    (:)
  }
}

#let pane(ctx) = {
  let patch = if ctx.action != none { step(ctx.state, ctx.view, ctx.action, ctx) } else { (:) }

  surface(
    [
      #panel(title: "Counter", body: [
        #muted(body: "Count: " + str(ctx.view.at("count", default: 0)))
        #button("Bump", action: "counter.bump", kind: "primary")
      ])
    ],
    ..patch,
  )
}
```

- `state` ops mutate the synced plugin doc. `view` merges into device-local
  state (open month, brush color, revealed card) that never syncs.
- The host applies the patch and renders the surface once more without an
  action, so a step function only describes the change.
- Plugin actions that do not start with `app.` or `ai.` come back to the
  surface as `ctx.action`. Host actions return `ctx.result`
  (`action`, `ok`, `message`, `data`) on the follow-up render.
- Fields inside `#form(...)` are collected into `action.fields`; a standalone
  field sends only its own value.

## Context

`ctx` is JSON at `/typbase/plugin/ctx.json`:

| Key                      | Contents                                                  |
| ------------------------ | --------------------------------------------------------- |
| `plugin`                 | `id`, `slug`, `name`, `version`                           |
| `instance`               | `id`, `title`                                             |
| `surface`                | `kind`, `title` of the surface being rendered             |
| `state`                  | collection name to records, from the instance doc         |
| `view`                   | device-local state                                        |
| `action` / `result`      | the action being rendered, and the host action result     |
| `config`                 | per-instance config JSON                                  |
| `page`                   | the open page id, gated by `pages.read`                   |
| `data`                   | pages, categories, and daily pages, gated by `pages.read` |
| `theme`                  | resolved palette tokens under camelCase names             |
| `locale`, `now`, `today` | render environment                                        |

`ctx.theme` is the workspace palette (`text`, `textSecondary`, `accent`,
`accentSoft`, `surface`, `surface2`, `red`, `orange`, `yellow`, `green`,
`cyan`, `blue`, `violet`, `code`, ...) as hex strings. Use it for values that
leave Typst, like canvas stroke colors; the CSS variables below cover the rest.

## `ui.typ`

| Helper                                                                                                    | Notes                                                                                                                                                                                                                           |
| --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `surface(ui, state, view)`                                                                                | the return value                                                                                                                                                                                                                |
| `ops-state` / `ops-view` / `ops-both`                                                                     | patch builders                                                                                                                                                                                                                  |
| `button(label, action: ..., actions: ..., args: ..., kind: ..., size: ..., selected: ..., disabled: ...)` | `kind` is `default`, `primary`, `danger`, or `ghost`; `size` is `default`, `small`, `tiny`, or `large`; `actions` chains host actions. Typst cannot bind optional parameters positionally, so name every argument after `label` |
| `action-link(label, action, args)`                                                                        | button styled as a text link; the name keeps Typst's `link` available for embeds                                                                                                                                                |
| `icon-button(name, action: ..., args: ..., label: ..., size: ...)`                                        | icon-only button; size tiers match the Vue controls                                                                                                                                                                             |
| `swatch(color, action, args, selected, label)`                                                            | color chip; set the color with `--tb-swatch`                                                                                                                                                                                    |
| `icon(name, size)`                                                                                        | Material Symbols ligature                                                                                                                                                                                                       |
| `field` / `textarea` / `select` / `checkbox` / `form`                                                     | inputs; `#form` scopes field collection and takes `gap`                                                                                                                                                                         |
| `panel` / `card` / `stack` / `row` / `grid` / `toolbar` / `muted` / `empty`                               | layout                                                                                                                                                                                                                          |
| `badge(body, tone: ..., variant: ..., size: ..., shape: ...)`                                             | status marker; tone `neutral` / `accent` / `ok` / `warning` / `danger` / `info`, variant `soft` / `solid` / `outline`                                                                                                           |
| `board` / `movable` / `draggable` / `droppable`                                                           | drag components; `movable` sends x/y on drop                                                                                                                                                                                    |
| `canvas(action, strokes, color, width, height, tool, erase-action, erase-width)`                          | drawing surface; `tool: "erase"` emits `erase-action` with the ids the eraser touched; requires the `canvas` host component                                                                                                     |
| `op-append` / `op-set` / `op-merge` / `op-inc` / `op-remove`                                              | state ops                                                                                                                                                                                                                       |
| `ai-complete` / `ai-stream`                                                                               | AI calls; `format: "typst"` runs the dialect check                                                                                                                                                                              |

`#import "/typbase/lib.typ" as typbase` gives the note stdlib, so a plugin can
call `typbase.query(...)` and `typbase.embed(...)`; the host answers requests
like it does for pages. `plugin-data` queries are scoped to the calling
plugin.

An embed can read `sys.inputs.target`: `html` for published pages, chat, link
resolution, and HTML export, `paged` for the editor, PDF, SVG, and project
exports. CeTZ and Fletcher layouts do not survive the HTML renderer, so the
diagrams plugin emits an inline SVG for `html` and a Fletcher diagram for
`paged`. The drawing plugin does the same: inline SVG for `html`, vector curves
for `paged`. A project exported as Typst source has no `sys.inputs`; pick the
paged branch as the default.

The diagrams plugin stores colors as tokens such as `@surface2`, `@borderStrong`,
and `@text`. The editor resolves them through `ctx.theme`; an embed resolves them
through the optional `theme` argument. The insert action writes
`theme: theme`, so a diagram follows the workspace palette in the editor,
exports, and published sites.

`canvas` draws the strokes it is given and, in erase mode, hit-tests the
pointer path against them. Every stroke needs an `id` so the eraser can name
what it touched, and one action includes the ids. The drawing plugin is the
reference.

## Undo history

History is device-local, so it belongs in `ctx.view`, not in the synced
collections. One entry stores the ops that undo and redo one edit, and
replaying the entry is the whole undo step. The drawing plugin's
`history.undo` pops the last entry from `view.undo`, applies `entry.undo`,
and pushes the entry onto `view.redo`.

View patches merge one level deep, so return the complete `undo` and `redo`
arrays on every edit. A new edit clears `redo`. The stacks cap at 50 entries
because a cleared board stores every removed record in one entry, and the
history is written to `local.json` with the rest of the device state.

## Publishing and installing

Typbase plugins can travel as an `at.typbase.plugin` listing plus immutable
`at.typbase.pluginRelease` records in a publisher's public repo. The listing
points at the latest release. The release includes the plugin manifest, an
artifact blob, its SHA-256, size, API version, and capabilities.

Build the artifact with `@typbase/plugin-sdk` (a `.tbplugin` file):

```ts
import { createPluginBundle } from "@typbase/plugin-sdk";

const bytes = createPluginBundle(manifest, [
  { path: "main.typ", text: mainSource },
  { path: "style.css", text: styleSource },
]);
```

The manifest id inside a published artifact is the listing URI, not
`local:...`. The plugin studio's **Publish to Atmosphere** action builds the
artifact, uploads it, and writes both records from the signed-in account.
Publishing needs `repo:at.typbase.plugin` and `repo:at.typbase.pluginRelease`
scopes, so an older session must reconnect once.

Install from a listing URI in the plugin manager. Typbase resolves the
listing and release from the publisher's PDS, downloads the artifact, verifies
its size and SHA-256, validates the manifest, shows the requested
capabilities, and only then writes `plugins/<slug>/` locally. No catalog is
required.

For a local round trip, run `pnpm dev:pds` in
`/home/lemuel/Projects/airspace` and point the integration test at the printed
account:

```sh
PDS_SERVICE=http://localhost:2583 \
PDS_ALICE_HANDLE=alice.test \
PDS_ALICE_PASSWORD=hunter2 \
pnpm --filter @typbase/web test:unit -- test/pluginRegistry.integration.test.ts
```

The optional registry in `apps/registry` is a discovery service. It indexes
configured publisher DIDs and never stores the publishable records. Anyone can
run their own copy:

```sh
REGISTRY_PUBLISHERS=did:plc:...,did:web:... pnpm dev:registry
```

First-party plugins stay in `plugins/` for offline
first-run availability. They are normal plugins and can be forked and
published through the same flow.

## Styling

Host styles live in `apps/web/src/lib/plugins/surface.css` and the shared
`apps/web/src/assets/css/controls.css`. The shared file holds the button and
badge primitives used by both the Vue components and plugin surfaces, so those
classes stay in step. A plugin's `style.css` is injected after both and can
override anything. Theme variables inherit through the shadow boundary:
`--color-*`, `--font-*`, `--text-*`, `--space-*`, `--radius-*`, `--control-*`,
`--pane-header-height`. Buttons and inputs use the same `--control-*` heights
and radius tokens as the Vue primitives, and `button` / `icon-button` take the
same `default` / `small` / `tiny` / `large` size tiers.

`icon` and `icon-button` emit `.tb-icon`, which uses the Material Symbols
Rounded face with ligatures, the same as the app's `MsIcon`.

The helpers emit both the app's `.button` / `.ui-badge` classes and the
plugin-facing `.tb-*` hooks. The `.tb-*` names are the stable plugin contract;
the app classes are how the shared visuals are applied.

Prefer the variables over hardcoded colors so a theme switch applies without a
recompile. The surface CSS already handles this; a plugin stylesheet only
needs rules for its own classes. The host sheet also mirrors the app reset,
focus ring, placeholder, touch feedback, and reduced-motion rules inside the
shadow root.

The host root is an inline-size container, so `@container (max-width: ...)` in
a plugin stylesheet follows the surface width instead of the window width. The
calendar uses this for its one-column layout, and the diagrams pane uses it
for its narrow-pane hint.

The host wraps the UI in `.tb-surface` and spaces its top-level blocks with
`--space-3`. `ui.typ`'s layout helpers cover everything else: `stack(body: ...,
gap: ...)` and `row(body: ..., gap: ...)` set a flex `gap`, `grid(columns,
body: ..., gap: ...)` sets a grid one, and `toolbar(body: ...)` groups controls
tightly. Use them for inner groups; the top-level spacing is the host's.

## Host actions

| Action                                 | Capability                  | Effect                                                                 |
| -------------------------------------- | --------------------------- | ---------------------------------------------------------------------- |
| `app.open-page`                        | `pages.read`                | open a page by id                                                      |
| `app.create-page`                      | `pages.create`              | create a page and open it                                              |
| `app.create-daily`                     | `daily.write`               | create/open a daily note                                               |
| `app.page-append`                      | `pages.write`               | append text to a page (or daily date) and toast                        |
| `app.page-insert`                      | `pages.write`               | insert at the note caret, or the last caret, and toast                 |
| `app.close`                            | -                           | close the calling surface and its pane                                 |
| `app.open-plugin`                      | -                           | open an instance: pane or window                                       |
| `app.link`                             | `pages.read`, `ui.external` | route `typbase://` and external links                                  |
| `app.toast`                            | -                           | show a toast (`message`, `tone`: `ok` / `warning` / `danger` / `info`) |
| `app.window-open` / `app.window-close` | -                           | show or hide the instance's window                                     |
| `ai.complete` / `ai.stream`            | `plugin.ai`                 | AI calls                                                               |

`button(actions: ((name: "app.page-insert", args: (:)), (name: "app.close")))`
runs several in order from one click. `app.page-insert` inserts through the
open editor when the note is visible, so undo covers the insert. A plugin pane
replaces the note, so there it writes at the caret the page reported before it
closed and asks the shell to reveal the result. Both page-write actions accept an
optional `prefix`, which the calendar uses to write `- ` before a daily-note
line.

## Windows

A `window` surface renders inside a host-managed floating window: the host
draws the frame, handles dragging, resizing, stacking, and closing, and stores
the geometry in device-local state. Plugin code never positions fixed
elements.

## Embedding in notes

Notes import a plugin module through the normal Typst channel. Import the module
and alias it, rather than pulling one function into the note's namespace:

```typst
#import "/typbase/plugin/my-plugin/main.typ" as my-plugin
#my-plugin.embed("<instance-id>")
```

The host serves plugin modules under `/typbase/plugin/<slug>/`, so the same
sources compile in the app and in the generated project. `<slug>` is
`ctx.plugin.slug`, which is the manifest id without a `local:` scheme, so a note
with the embed keeps working after the plugin is forked or renamed.

## The studio

`/plugins` (also reachable from the plugin manager) edits local plugins:
file list, syntax-highlighted source editor for Typst, JSON, and CSS, manifest
validation, live preview per surface, an action dispatcher, state/view
inspection, and per-plugin logs. Compile errors that map into a plugin file
include `file:line` and open that file at the line. Bundled plugins are
read-only until copied into `plugins/<slug>/`.

## Authoring outside the app

The app's studio is the full authoring environment. The CLI checks and
publishes the same files for editors and CI:

```sh
typbase plugin init my-plugin
typbase plugin verify my-plugin
typbase plugin build my-plugin
typbase plugin publish my-plugin --identifier you.bsky.social
```

The manifest and bundle validators live in `@typbase/plugin-sdk`, so the app,
the registry, and the CLI reject the same input. `plugin build` writes
`dist/<slug>.tbplugin`. `plugin publish` rewrites `local:<slug>` to
`at://<did>/at.typbase.plugin/<slug>`, rebuilds the bundle with that id, and
writes the immutable release plus the listing.

Publishing uses `--password`/`ATP_PASSWORD` and `--service`/`ATP_SERVICE`. Use
an app password, not the account password. The default service is
`https://bsky.social`.
