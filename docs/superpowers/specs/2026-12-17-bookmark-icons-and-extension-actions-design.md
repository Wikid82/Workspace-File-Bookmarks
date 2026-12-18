# Theme file icons and "Extension Actions..." on bookmarks

## Intent

A bookmark should look and act like the file in the Explorer. Actions that
installed extensions offer there (Run Code, Compose Up) should work from a
bookmark, without this extension having to support each one by name.

## Goals

- Bookmarks show the icon from the user's file icon theme.
- A bookmark's right-click menu has "Extension Actions...", listing what
  installed extensions offer for that file in the Explorer.
- The existing menu entries stay as they are.

## Non-goals

- Explorer file operations (cut, copy, delete, rename on disk).
- Direct menu entries for particular extensions. Possible later.
- A trust or confirmation prompt. The user picks every action, and the
  extension that owns it is already installed and trusted.
- Changes to bookmark folder icons or colors.

## Approaches

| Approach | Trade-off |
| --- | --- |
| A. Hand-built entries for chosen extensions | One click, but every extension needs work from us |
| **B. A picker built from installed extensions (chosen)** | One extra click, and we interpret their show/hide rules |
| C. Both | Most work |

B was chosen: it covers extensions we have never heard of, and the extra
click is acceptable.

## PR 1: theme icons (`feat:`)

- A bookmark item sets `resourceUri` to the file and uses
  `ThemeIcon.File`. Label, description and tooltip stay as now.
- The Explorer's decorations (git colors, problem badges) come with it.
- A missing file keeps the warning icon.
- Line bookmarks use the file icon too; the `L12` text tells them apart.

## PR 2: Extension Actions (`feat:`)

- A new command in the bookmark's context menu, in its own group.
- **Source:** `explorer/context` entries from every extension in
  `vscode.extensions.all`, except this one. Submenus are expanded, with the
  submenu name in front of the title.
- **Each row:** the command title, with the extension's display name beside
  it. Duplicates are listed once.
- **Filtering:** evaluate the entry's `when` and the command's `enablement`
  against the bookmarked file, as if it were selected in the Explorer.
  - Cover file facts (name, extension, language, scheme), settings
    (`config.*`), workspace trust, and fixed desktop facts such as
    `isWeb` and `shellExecutionSupported`.
  - A rule that depends on anything else is treated as not met, and the
    entry is hidden. Negating an unknown value does not make it true.
- **Running:** call the command with the arguments the Explorer passes,
  `(uri, [uri])`. A failure shows an error naming the action.
- **Empty list or missing file:** say so in a message.
- **Untrusted workspace:** the command is not offered.

## Known limits

- Some entries will be missing because their rules use information private
  to the extension. Git History's "View File History" is likely one.
- An extension may expect something only the Explorer provides. Run Code
  and Compose Up need checking by hand.

## Testing

Unit tests for the rule evaluation and list building, and an e2e test for
each PR, per the project's Definition of Done. Run Code and Compose Up are
checked by hand before PR 2 merges.

## Left to the builder

Command ids, menu group position, message wording, and how the code is laid
out in `extension.ts`.
