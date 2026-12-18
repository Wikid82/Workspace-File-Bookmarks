# Bookmark Theme Icons and Extension Actions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bookmarks show the user's file icons, and offer other extensions' Explorer actions from their right-click menu.

**Architecture:** Icons come from `TreeItem.resourceUri` plus `ThemeIcon.File`. Actions are read from every installed extension's manifest, filtered by a small three-valued evaluator for `when` clauses, and shown in a QuickPick. All product code stays in `extension.ts`.

**Tech Stack:** TypeScript, VS Code extension API, vitest (`test/vscode-mock.ts`), mocha e2e.

**Spec:** `docs/superpowers/specs/2026-12-17-bookmark-icons-and-extension-actions-design.md`

## Global Constraints

- Two PRs into `development`, each titled `feat:`. PR 1 is Task 1 on `feature/bookmark-file-icons`; PR 2 is Tasks 2 and 3 on `feature/bookmark-extension-actions`, branched from `development` after PR 1 merges.
- Before each PR: `npm run lint`, `npm run format:check`, `npm run test:coverage`, `npm run build`, `npm run test:e2e`, `scripts/local-patch-report.sh` (patch and project coverage at least 85%).
- No new runtime dependencies.
- A rule that depends on an unknown value is not met. Negating it does not make it true.
- Actions are called with `(uri, [uri])`.
- Menu title, exactly: `Extension Actions...`.

## Review Focus

- A malformed `when` clause in another extension: only that entry is hidden (Task 2).
- A manifest naming a command it never declares, or submenus that contain each other: skipped, no crash or hang (Task 2).
- A binary file VS Code cannot open as text: entries that don't depend on language still list (Task 3).
- A file deleted after the tree was drawn: a message, not an action on a missing file (Task 3).
- A multi-root workspace with per-folder settings: `config.*` is read for the bookmarked file (Task 3).

---

### Task 1: Theme file icons (PR 1)

**Files:**
- Modify: `extension.ts` (`BookmarkTreeItem`), `test/vscode-mock.ts`, `test/treeProvider.test.ts`, `test/e2e/extension.e2e.test.ts`, `README.md`

**Interfaces:**
- Produces: `BookmarkTreeItem.resourceUri` is `vscode.Uri.parse(bookmark.uri)`.

- [ ] **Step 1:** In the mock add `resourceUri?: Uri` to `TreeItem` and `static File = new ThemeIcon('file')` to `ThemeIcon`.
- [ ] **Step 2: Write the failing tests** in `test/treeProvider.test.ts`. Change the existing "fresh" expectation from `bookmark` to `file`, and add:

```ts
it('uses the file icon theme, including for line bookmarks', () => {
  for (const extra of [{}, { lineStart: 3, lineEnd: 3 }]) {
    const item = new BookmarkTreeItem(makeBookmark(extra), []);
    expect(item.iconPath).toBe(vscode.ThemeIcon.File);
    expect(item.resourceUri?.toString()).toBe(makeBookmark().uri);
  }
});

it('keeps the warning icon for a missing file', () => {
  const item = new BookmarkTreeItem(makeBookmark(), [], true);
  expect(item.iconPath).toMatchObject({ id: 'warning' });
});
```

- [ ] **Step 3:** Run `npx vitest run test/treeProvider.test.ts`. Expected: FAIL on the icon assertions.
- [ ] **Step 4:** In the constructor set `resourceUri`, and use `vscode.ThemeIcon.File` for the non-stale icon.
- [ ] **Step 5:** Add an e2e test: bookmark a fixture file through `store`, take the node from `provider.getChildren()`, assert `node.resourceUri?.toString() === uri.toString()` and `(node.iconPath as vscode.ThemeIcon).id === 'file'`.
- [ ] **Step 6:** Note the theme icons in `README.md`. Run the full Global Constraints checks. Expected: all pass.
- [ ] **Step 7:** Commit: `feat: show file theme icons on bookmarks`.

---

### Task 2: Rule evaluation and action list (PR 2)

**Files:**
- Modify: `extension.ts`
- Create: `test/extensionActions.test.ts`

**Interfaces:**
- Produces:

```ts
export type ContextLookup = (key: string) => { value: unknown } | undefined; // undefined = unknown
export function evaluateWhen(clause: string | undefined, lookup: ContextLookup): boolean | undefined;
export interface ExtensionAction { command: string; title: string; extensionName: string; }
export function collectExtensionActions(
  extensions: ReadonlyArray<{ id: string; packageJSON: any }>,
  ownId: string,
  lookup: ContextLookup,
): ExtensionAction[];
```

- `evaluateWhen` supports `! && || ( )`, `== != < <= > >=`, `=~ /re/flags`, and the literals `true` and `false`. `in`, `not in` and anything unparseable give `undefined`. An empty clause is `true`.
- `collectExtensionActions` reads `contributes.menus['explorer/context']`, follows `submenu` entries (title `Label: Title`, submenu `when` applies too), and keeps an entry only if both `when` and the command's `enablement` are `true`. `extensionName` is `displayName`, else `name`. Titles may be a string or `{ value }`. Sorted by extension name, then manifest order; one row per command id.

- [ ] **Step 1: Write the failing tests.** `lookup` below knows `resourceLangId: 'shellscript'` and `isWorkspaceTrusted: true` only.

```ts
it.each([
  [undefined, true],
  ['resourceLangId == shellscript && isWorkspaceTrusted', true],
  ["resourceLangId == 'python' || (isWorkspaceTrusted && !false)", true],
  ['resourceLangId =~ /^(shell|bat)/', true],
  ['resourceLangId != shellscript', false],
  ['mystery', undefined],
  ['!mystery', undefined],
  ['mystery && false', false],
  ['mystery || true', true],
  ['resource in some.list', undefined],
  ['(resourceLangId ==', undefined],
])('evaluates %s', (clause, expected) => {
  expect(evaluateWhen(clause, lookup)).toBe(expected);
});
```

Also, with small fake manifests, one test each asserting the exact returned array:
- a matching entry gives `{ command: 'a.run', title: 'Run', extensionName: 'A' }`;
- `ownId` is excluded;
- a false `enablement` hides the entry;
- a submenu entry is titled `Tools: Run`, and a submenu that contains itself returns without hanging;
- an entry whose command is undeclared is skipped;
- the same command listed twice appears once;
- a broken `when` hides only its own entry.

- [ ] **Step 2:** Run `npx vitest run test/extensionActions.test.ts`. Expected: FAIL, functions not exported.
- [ ] **Step 3:** Implement both functions. The evaluator is a recursive-descent parser (`||` below `&&` below `!`) over three-valued logic.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: collect other extensions' explorer actions`.

---

### Task 3: The "Extension Actions..." command (PR 2)

**Files:**
- Modify: `extension.ts`, `package.json`, `test/vscode-mock.ts`, `test/extensionActions.test.ts`, `test/e2e/extension.e2e.test.ts`, `README.md`

**Interfaces:**
- Consumes: Task 2's `ContextLookup`, `ExtensionAction`, `collectExtensionActions`; Task 1's `BookmarkTreeItem`.
- Produces: `listExtensionActions(uri: vscode.Uri): Promise<ExtensionAction[]>`, also on `ExtensionApi`; `showExtensionActions(item: BookmarkTreeItem): Promise<void>`; command `workspace-file-bookmarks.extensionActions`.

- The lookup inside `listExtensionActions` knows:
  - File: `resource`, `resourceScheme`, `resourcePath`, `resourceFilename`, `resourceExtname` (with the dot), `resourceDirname`, `resourceLangId` (from `openTextDocument`; unknown if it throws).
  - As selected in the Explorer: `resourceSet`, `explorerViewletVisible` true; `explorerResourceIsFolder`, `explorerResourceIsRoot`, `listMultiSelection` false.
  - Desktop: `isWeb`, `virtualWorkspace` false; `shellExecutionSupported` true; `isLinux`, `isMac`, `isWindows` from `process.platform`; `remoteName` from `env.remoteName ?? ''`.
  - `isWorkspaceTrusted`, and `config.*` through `workspace.getConfiguration(undefined, uri).get(key)`.
- The manifest entry goes in `view/item/context`, group `4_extensions@1`, `when`: `view == workspace-file-bookmarks-view && viewItem == bookmarkItem && isWorkspaceTrusted && !listMultiSelection`. Hide it from `commandPalette` with `"when": "false"`.
- QuickPick rows: `label` is the title, `description` the extension name.
- Messages: missing file (checked with `workspace.fs.stat`) `"<label>" no longer exists.`; empty list `No extension actions for "<label>".`; failure `Could not run "<title>": <error message>`.

- [ ] **Step 1:** Extend the mock with `extensions.all`, `workspace.getConfiguration`, `workspace.isTrusted` and `env.remoteName`.
- [ ] **Step 2: Write the failing tests:**

```ts
it('runs the picked action the way the Explorer does', async () => {
  // fake extension A contributes a.run; showQuickPick resolves to the first item
  await showExtensionActions(item);
  expect(vscode.commands.executeCommand).toHaveBeenCalledWith('a.run', uri, [uri]);
});
```

Also assert:
- `stat` rejects: the missing-file message, and `showQuickPick` not called;
- no extensions: the empty-list message;
- `executeCommand` rejects with `new Error('boom')`: `showErrorMessage('Could not run "Run": boom')`;
- dismissed picker: `executeCommand` not called;
- `openTextDocument` rejects: an entry with no `when` is listed and a `resourceLangId` entry is not;
- `getConfiguration` was called with `(undefined, uri)`.

- [ ] **Step 3:** Run `npx vitest run test/extensionActions.test.ts`. Expected: FAIL.
- [ ] **Step 4:** Implement the functions, register the command, add it to `ExtensionApi` and `package.json`.
- [ ] **Step 5:** Run the same command. Expected: PASS.
- [ ] **Step 6:** E2e: add the command id to the registration list. Write a `.md` fixture file and assert that `listExtensionActions` of it includes `markdown.findAllFileReferences` (built into VS Code) with a title that does not start with `%`, and that a `.txt` file's list does not include it.
- [ ] **Step 7:** Document the menu entry and its limits in `README.md`. Run the full Global Constraints checks. Expected: all pass.
- [ ] **Step 8:** Hand check with the built extension installed: Run Code on an `.sh` bookmark, Compose Up on a compose bookmark, Run Python File on a `.py` bookmark. Record the results in the PR description. An action that fails here blocks the merge.
- [ ] **Step 9:** Commit: `feat: add Extension Actions to the bookmark menu`.
