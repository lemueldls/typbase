# Changelog

## [0.7.4] - 2026-12-29

### New

- Complete roundtrip for obsidian-style markdown
- CRDT-based undo/redo history
- Better dynamic link resolution
- Backlinks graph cluster view
- Support for RTL text direction

## [0.7.3] - 2026-12-29

### New

- More project links

### Fixed

- NFC normalization for page paths ([#14](https://github.com/lemueldls/typbase/issues/14))

## [0.7.2] - 2026-12-28

### New

- Backdrop texture settings
- Category color management
- Landing page
- Typst social card generation
- Custom card templates in site settings
- Author and host fields to social card templates

## [0.7.1] - 2026-12-25

### New

- Image previews and callout completion
- Internal library integration with theme and font
- Configure additional page meta details
- Code highlighting for constant autocomplete snippets
- Support for heading and label anchors in page links
- Better document revision tracking and completions in source mode
- Persistent tooltip dismissal
- More query filtering and completion
- Page imports and completion
- Go-to-definition and current-note references

### Fixed

- Restore distro source builds
- Presence management for collaborative editing
- Limit rendering for notebook views
- Source color contrast in editor
- Skip invisible frames in HTML rendering

## [0.7.0] - 2026-12-19

### New

- Better public post functionality
- Active text selection for find
- Duplicate page handling and inspection
- Show active daily notes
- SVG tooltips for HTML renderer
- Smoother caret glide effect
- Positional HTML math rendering
- Dynamic source styling rendering
- Accessible math output in HTML rendering
- Fuzzy search for settings
- Granular scope permissions
- Drag selection for rendered text
- Better vim key handling and yank highlights
- Local and remote workspace management
- Initial markdown exporter
- Pretty toast notifications
- Documentation lookup for standard library items
- Document style option in export settings
- HTML enumeration rendering
- Request activity progress tracking
- Support for installed package specs in autocomplete
- Initial wikilink completion

### Fixed

- Consistency text color and decoration
- Strip mathml styles for website
- Handle structural blocks in HTML renderer
- Promote sync from alpha to beta
- Byte mapping utf16 for HTML item frames
- Surface unsupported mathml warnings
- Content-free check for structural blocks
- Indentation for empty and comment lines
- Inline MathML and alignment in HTML rendering
- Source recovery race condition
- Confirm dialog pending race condition
- Block math alignment for SVG fallback
- Separate source styling with emphasis and color fields
- Same word highlight load order
- Date handling to use local calendar date
- Better mobile interactions
- Active workspace ID sync
- Image block layout in HTML
- Account synchronization flow
- Maintain tooltip accent during pending queries

### Improved

- Faster HTML and SVG rendering with improved source synchronization
- Frame widget optimize caching
- Tooltip caching for both renders
- Share mode source style

## [0.6.1] - 2026-12-06

### New

- Quick actions for plugin instances

### Fixed

- Equation popup tooltip interaction
- Height calculation for active frame size
- Font selection placement
- Frame size handling
- Scale bracket match highlight
- Wide page rendering overflow
- Empty item markers and comments
- Selection extension and visual column behavior

## [0.6.0] - 2026-12-05

### New

- Implement math variable highlighting
- Theme toggle in website export
- Experimental html-based renderer

### Fixed

- Flex spacing
- Workspace switching back navigation
- Caret positioning on click past HTML render
- Notebook compact view

## [0.5.5] - 2026-12-02

### Fixed

- Reindex mobile search overlay
- Separate workspace actions and switcher
- Order confirm dialog index
- Standardize plugin and app ui
- Remember caret for page inserts

## [0.5.4] - 2026-12-02

### New

- Safer splash engine loading
- Polish notebook interface
- Support the latest spaces alpha
- Android save file select

### Fixed

- Page link body rest argument
- Adaptive tooltip spacing
- Oauth spaces handling
- Handle discrepancies in did resolver
- Ensure workspace sharing permissions

## [0.5.3] - 2026-11-25

### New

- Option preserve newlines in document and website exports
- Animate showing/hiding the app bar

### Fixed

- Align styling of prelude, editor, and website
- Normalize website export article items spacing
- Resolve discrepancies in mobile header padding
- Website links render
- Normalize desktop header padding
- Backlink graph toolbar padding

## [0.5.2] - 2026-11-24

### New

- Navigation gestures

### Fixed

- Bundle icon font
- Align custom font
- Graph toolbar mobile wrapping
- Nix build cargo hash

## [0.5.1] - 2026-11-24

### New

- Initial custom autocomplete
- Host-supplied autocompletion
- Page id aware spellcheck

### Fixed

- Static font loading path
- Nix flake build

## [0.5.0] - 2026-11-24

### New

- Support the 2026-10-29 alpha
- Refreshed and shareable themes
- Expansive search queries
- Option complete account signup
- Better theme thumb
- Complete local search
- Fallback language fonts
- Add privacy page
- Mono font for scripting
- Agnostic codemirror theme
- New default brand fonts
- Support the 2026-11-17 alpha
- Link account dialog to sync settings
- Add credential-aware cross-account client
- Share workspaces across accounts
- Show websites in public profile

### Fixed

- Remote cursor display
- Update WASM stack size
- Sync all workspace assets
- Synchronize settings on workspace open
- Keep overlays inside replaced frames
- Compress oversized sync records
- Clear request files when a page unmounts
- Show chrome in the empty pane
- Consumable back nav
- Active visual indicators
- Permalink workspace ids
- Consistent dialog confirms
- Normalize dialog close
- Set the bundle publisher
- Custom font loading
- Hide menu edge separators
- Minimize svg render jump
- Tooltip rendering
- Theme `on` colors
- Normalize chip/badge components
- Dialog style order
- Back nav from layer
- Crdt batch delta editing
- Site graph font

### Improved

- Share svg defs markup
- Frame svg cache and hydration

## [0.4.8] - 2026-10-29

### New

- Asset sync and management
- Plugin SDK and first-party plugins
- Diagrams plugin
- Add installation record
- Open Graph image generation

### Fixed

- Use proxy for native builds
- File hashes to site settings
- Lint diagnostics handling

## [0.4.7] - 2026-10-27

### New

- System font management
- Account switching and management
- Site forking
- Website preserve newlines option
- Live relay and font proxy
- Web font management
- Additional site settings

### Fixed

- Presence cursor decor
- Workspace theme sync
- Proxy wisp site and uploads
- Handle fonts with detailed face information

## [0.4.6] - 2026-10-26

### New

- Space sync management

### Fixed

- Compact page header items
- Post rendering of list items
- Settings button sizings
- Sync state document retrieval
- Workspace deletion logic

## [0.4.5] - 2026-10-26

### New

- Smooth scroll sync between editor and preview panes
- Public and draft labels to site and styling for better visibility

### Fixed

- Scale row height with ui

## [0.4.4] - 2026-10-25

### Fixed

- Pin nix wasm-bindgen-cli to 0.2.129
- Wisp site namespace for directory records
- Update spa fallback
- Virtualize site css
- Oauth metadata checks
- Width constraints from site view
- Self-referring site pages
- Oauth callback and session restoration
- Static site preview nav

## [0.4.3] - 2026-10-24

### Fixed

- Wisp domain request handling

## [0.4.2] - 2026-10-23

### New

- Site publishing
- Sidebar toggle
- Adjustable writing column width
- More keyboard shortcuts

### Fixed

- Update deep link scheme
- Update handling
- Space handling before closing brackets

## [0.4.1] - 2026-10-22

### New

- Split scroll sync options
- Drawing history and eraser
- Add copy page id
- Zen mode
- Initial vim mode
- Initial storage explorer
- Table of contents view
- Vim mode status display
- Keyboard shortcuts dialog
- Render math and code in editor with monospaced font

### Fixed

- Empty state for icon picker
- Locale handling in typst and publish prelude
- Workspace export
- Folder size display in storage

## [0.4.0] - 2026-10-21

### New

- Allow reordering of sidebar items
- Initial app nav bar
- Plugin slug for path imports
- Custom font uploads
- Standalone editor settings
- Loading editor state
- Add accent property to workspace info

### Fixed

- Export config options
- Tooltip z ordering
- Sidebar plugin spacing
- Deep math discovery and partial rendering
- Source and diagnostics synchronization
- Handle page deletion and renaming cases
- Baseline reset styles
- Stale link re-rendering
- Plugin project export
- Hover syntax highlighting
- Plugin open event
- Search shortcut
- Scale text size for exports
- Stabilize package browser
- Disabled menu item state

### Improved

- Share SVG definitions

## [0.3.2] - 2026-09-28

### New

- Typst source field for settings

### Fixed

- Search input forwarding

## [0.3.1] - 2026-09-28

### New

- Asset picker actions
- Graph and chat context interactions

### Fixed

- Resolve native oauth
- Graph layout fitting logic

## [0.3.0] - 2026-09-27

### New

- Service worker caching
- Implement back navigation handling for overlays and pages
- Manage system bars for Android based on app theme
- Page context binding

### Fixed

- Page link insert
- Stabilize cursor on force recompile
- Font family consistency
- Tween graph zoom
- Allow changing page category
- Lazy loading of backlinks
- Action spelling of category

## [0.2.5] - 2026-09-26

## [0.2.4] - 2026-09-26

### New

- Dynamic app title
- Soft wrap editor option

### Fixed

- Android update handler
- Removed deprecated open graph tags
- Dialog layer ordering

## [0.2.3] - 2026-09-26

### New

- Add update management system

### Fixed

- Native mobile app design
- Calendar translations

## [0.2.2] - 2026-09-25

### New

- Add editor display options
- Initial page graph and backlinks

### Fixed

- App name spelling
- Remove scopes style

## [0.2.1] - 2026-09-24

### Fixed

- Bump the engine lock entry and keep the wasm-bindgen pin

## [0.2.0] - 2026-09-24

### New

- Publish releases to winget

### Fixed

- Build the frontend without moon
- Push the release commit as HEAD:master
- Build the 0.1.1 xbps
- Build the frontend in the sandbox and fill the 0.1.1 hashes
- Icon url
- Set default raw lang in prelude
- Error recovery for unmappable blocks and diagnostics

## [0.1.1] - 2026-09-23

First release. Typbase keeps a workspace of Typst files on your device, edits
them with an inline WYSIWYG preview, and reads its own data through Typst.

### New

- Local-first workspaces on OPFS, a picked folder, or the desktop filesystem
- CodeMirror editor with inline preview, split, source, and read modes
- Paged Typst preview from the wasm engine, with error recovery while typing
- Notebook pages: `// %%` markup and code cells with live output
- Search palette with optional semantic (embedding) search
- Daily notes, categories, a home page, and workspace switching
- Themes with light and dark seeds and custom palettes; UI size, density, and radius
- Bundled and system fonts, including math fonts
- Assets stored by content hash and embedded in notes
- Exports to HTML, PDF, page SVGs, and a compilable Typst project
- Typst Universe package browser
- Typst-authored plugins with sidebar, main, and overlay surfaces
- atproto Spaces sync, publishing, and blob upload
- AI chat grounded in the workspace, plus AI actions for plugins
- Spellcheck through the browser or Harper, with a synced personal dictionary
- Desktop (Linux, macOS, Windows), Android, and web builds

### Fixed

- Daily notes and navigation
- Editor width, text scaling, and heading line heights
- Workspace loading and source resolution
- Mobile editing and the mobile search sheet
- Search indexing and semantic model loading
- Sidebar and editor formatting
- Preview spacing for lists, headings, and paragraphs
- Autocomplete and hover inside recovered ranges
- Error recovery for empty attachments, degenerate tooltips, and broken delimiters
- Notebook auto-run and cell splitting
- Link editing and the page actions menu
