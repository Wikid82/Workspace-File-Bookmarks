# Workspace File Bookmarks

<div style="text-align: center;">

[![Version](https://vsmarketplacebadges.dev/version/Wikid82.workspace-file-bookmarks.png?label=VS%20Code%20Marketplace)](https://marketplace.visualstudio.com/items?itemName=Wikid82.workspace-file-bookmarks)
[![Installs](https://vsmarketplacebadges.dev/installs-short/Wikid82.workspace-file-bookmarks.png)](https://marketplace.visualstudio.com/items?itemName=Wikid82.workspace-file-bookmarks)
[![Rating](https://vsmarketplacebadges.dev/rating-short/Wikid82.workspace-file-bookmarks.png)](https://marketplace.visualstudio.com/items?itemName=Wikid82.workspace-file-bookmarks)
[![License](https://img.shields.io/github/license/Wikid82/file_bookmarks)](LICENSE)</div>
<div style="text-align: center;">
<a href="https://app.aikido.dev/audit-report/external/vys4mwK7BOmHeifhnlOz1VIB/request">
  <img src="https://raw.githubusercontent.com/Wikid82/Workspace-File-Bookmarks/refs/heads/development/public/images/aikido.jpg" alt="Aikido Security Audit Report" width="50" />
</a></div>

Working across a multi-root or multi-repo workspace means the files you care about are scattered across folders you keep re-opening. **Workspace File Bookmarks** gives you one sidebar to pin the files you actually use — organized into your own folders, one click away, no matter which repo they live in.

<!--
TODO: add a screenshot or short GIF of the sidebar in action, save it as media/screenshot.png,
then uncomment the line below. This is the single biggest lever for Marketplace click-through —
listings with a visual convert far better than text-only ones.

![Workspace File Bookmarks sidebar showing bookmarked files grouped into folders](media/screenshot.png)
-->

## Features

- **Bookmark from anywhere** — the editor title bar, the command palette, or right-click in the Explorer, including multi-select to bookmark several files at once.
- **Bookmark a specific line or selection** — right-click inside a file (or run "Bookmark Line/Selection" from the command palette) to pin the current line or selected range, not just the whole file; opening it jumps straight back to that spot.
- **Organize into folders** — create, rename, delete, and move bookmarks between your own folders via right-click "Move to Folder...".
- **Open a whole folder at once** — right-click a bookmark folder to open every file inside it.
- **Looks like your Explorer** — bookmarks use your file icon theme and show the same git and problem decorations.
- **Extension Actions** — right-click a bookmark and choose "Extension Actions..." to run what your other extensions offer on that file in the Explorer, such as running a script or starting a Compose project. The list is worked out from each extension's own menu rules; a rule that depends on information only that extension has hides the entry (for example, Markdown's "Open Preview"). The Explorer's own file operations are not included, and the entry is hidden when several bookmarks are selected.
- **Tree or flat list** — toggle the sidebar view from the title bar to match how you think.
- **Multi-root aware** — each bookmark shows which repository/workspace folder it belongs to.
- **Persists per workspace** — bookmarks are stored in VS Code's workspace state, so they survive reloads.

## Installation

Search for **Workspace File Bookmarks** in the VS Code Extensions view, or install from the [Marketplace listing](https://marketplace.visualstudio.com/items?itemName=Wikid82.workspace-file-bookmarks).

## Feedback

This extension is early — I'm actively looking for feedback on what's useful and what's missing. If you hit a bug, want a feature, or just have thoughts, please [open an issue](https://github.com/Wikid82/file_bookmarks/issues). It genuinely helps shape what gets built next.

## Development

```bash
npm install
npm run build     # bundle extension.ts -> dist/extension.cjs
npm run watch      # rebuild on change
npm run lint       # type-check (tsc) + eslint
npm run format     # prettier --write
```

Press `F5` in VS Code to launch an Extension Development Host with the extension loaded.

`npm install` also wires up [lefthook](https://github.com/evilmartians/lefthook) to
run lint/format/test checks on `pre-commit`. See [CONTRIBUTING.md](CONTRIBUTING.md)
for the full workflow and Definition of Done.

## Packaging / local install

```bash
npm run package    # builds, packages a .vsix, and installs it into VS Code / Insiders if present
```

## Security

See [SECURITY.md](./SECURITY.md) to report a vulnerability privately and for the known
vulnerabilities list.

## Roadmap

Renaming/tagging bookmarks, reordering, drag-and-drop, a quick-filter search box, and nested (sub-)folders are all shipped.
