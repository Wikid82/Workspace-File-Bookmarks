import * as path from 'node:path';
import * as vscode from 'vscode';

const STORAGE_KEY_BOOKMARKS = 'fileBookmarks.bookmarks';
const STORAGE_KEY_FOLDERS = 'fileBookmarks.folders';
const STORAGE_KEY_VIEW_MODE = 'fileBookmarks.viewMode';
const VIEW_MODE_CONTEXT_KEY = 'workspace-file-bookmarks.viewMode';
const TAG_FILTER_CONTEXT_KEY = 'workspace-file-bookmarks.tagFilterActive';
const SEARCH_FILTER_CONTEXT_KEY = 'workspace-file-bookmarks.searchFilterActive';

type ViewMode = 'tree' | 'list';

export interface Bookmark {
  id: string;
  uri: string;
  label: string;
  relativePath: string;
  workspaceFolderName: string;
  folderId: string | null;
  createdAt: number;
  order?: number;
  tags?: string[];
  /** 1-based, inclusive. Present only for a bookmark scoped to a line/selection rather than the whole file. */
  lineStart?: number;
  /** 1-based, inclusive. Equal to `lineStart` for a single-line bookmark. */
  lineEnd?: number;
}

export interface BookmarkFolder {
  id: string;
  name: string;
  createdAt: number;
  order?: number;
  parentId?: string | null;
  /** A codicon id (e.g. `server`), shown instead of the default folder icon. */
  icon?: string;
  /** A theme color id (e.g. `charts.red`) tinting the folder's icon. */
  color?: string;
}

/** Codicons offered when customizing a folder's icon. */
export const FOLDER_ICON_CHOICES: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'folder', label: 'Folder' },
  { id: 'server', label: 'Server' },
  { id: 'database', label: 'Database' },
  { id: 'beaker', label: 'Beaker' },
  { id: 'bug', label: 'Bug' },
  { id: 'checklist', label: 'Checklist' },
  { id: 'eye', label: 'In Review' },
  { id: 'flame', label: 'Flame' },
  { id: 'gear', label: 'Gear' },
  { id: 'globe', label: 'Globe' },
  { id: 'heart', label: 'Heart' },
  { id: 'lock', label: 'Lock' },
  { id: 'rocket', label: 'Rocket' },
  { id: 'star-full', label: 'Star' },
  { id: 'tag', label: 'Tag' },
  { id: 'tools', label: 'Tools' },
];

/** Theme colors offered when customizing a folder's icon color. */
export const FOLDER_COLOR_CHOICES: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'charts.red', label: 'Red' },
  { id: 'charts.orange', label: 'Orange' },
  { id: 'charts.yellow', label: 'Yellow' },
  { id: 'charts.green', label: 'Green' },
  { id: 'charts.blue', label: 'Blue' },
  { id: 'charts.purple', label: 'Purple' },
];

/** Folders may nest up to this many levels deep (root-level folders are depth 1). */
export const MAX_FOLDER_DEPTH = 3;

export const BOOKMARK_DND_MIME_TYPE = 'application/vnd.code.tree.workspace-file-bookmarks-view';

/** Sorts by explicit `order` when set (ascending), falling back for items without one. Items with an order always sort before items without. */
export function sortByOrder<T extends { order?: number }>(
  items: T[],
  fallbackCompare: (a: T, b: T) => number,
): T[] {
  return items.slice().sort((a, b) => {
    if (a.order !== undefined && b.order !== undefined) {
      return a.order - b.order;
    }
    if (a.order !== undefined) {
      return -1;
    }
    if (b.order !== undefined) {
      return 1;
    }
    return fallbackCompare(a, b);
  });
}

/** Computes the ordered id list for a drag-and-drop scope: `draggedId` removed then reinserted before `beforeId` (or appended when `beforeId` is null). */
export function computeReorderedIds<T extends { id: string; order?: number }>(
  scopeItems: T[],
  draggedId: string,
  beforeId: string | null,
  fallbackCompare: (a: T, b: T) => number,
): string[] {
  const ids = sortByOrder(scopeItems, fallbackCompare)
    .filter((item) => item.id !== draggedId)
    .map((item) => item.id);
  const insertAt = beforeId ? ids.indexOf(beforeId) : -1;
  if (insertAt === -1) {
    ids.push(draggedId);
  } else {
    ids.splice(insertAt, 0, draggedId);
  }
  return ids;
}

const bookmarkFallbackCompare = (a: Bookmark, b: Bookmark) => b.createdAt - a.createdAt;
const folderFallbackCompare = (a: BookmarkFolder, b: BookmarkFolder) =>
  a.name.localeCompare(b.name);

function folderParentId(folder: BookmarkFolder): string | null {
  return folder.parentId ?? null;
}

/** Number of ancestor folders above `parentId` (0 if `parentId` is null/root). */
function ancestorDepth(folders: BookmarkFolder[], parentId: string | null): number {
  const byId = new Map(folders.map((f) => [f.id, f]));
  let depth = 0;
  let current = parentId;
  const seen = new Set<string>();
  while (current && !seen.has(current)) {
    seen.add(current);
    depth++;
    current = byId.get(current)?.parentId ?? null;
  }
  return depth;
}

/** Height of the subtree rooted at `folderId` (0 for a folder with no child folders). */
export function folderSubtreeHeight(folders: BookmarkFolder[], folderId: string): number {
  const children = folders.filter((f) => folderParentId(f) === folderId);
  if (children.length === 0) {
    return 0;
  }
  return 1 + Math.max(...children.map((c) => folderSubtreeHeight(folders, c.id)));
}

/** Whether `candidateId` is `ancestorId` itself or one of its descendants. */
export function isDescendantFolder(
  folders: BookmarkFolder[],
  ancestorId: string,
  candidateId: string,
): boolean {
  const byId = new Map(folders.map((f) => [f.id, f]));
  let current: string | null = candidateId;
  const seen = new Set<string>();
  while (current && !seen.has(current)) {
    if (current === ancestorId) {
      return true;
    }
    seen.add(current);
    current = byId.get(current)?.parentId ?? null;
  }
  return false;
}

/** Whether nesting a folder (or a subtree of the given height) under `parentId` stays within MAX_FOLDER_DEPTH. */
export function canNestUnder(
  folders: BookmarkFolder[],
  parentId: string | null,
  subtreeHeight = 0,
): boolean {
  return ancestorDepth(folders, parentId) + 1 + subtreeHeight <= MAX_FOLDER_DEPTH;
}

/** Folders eligible to be a parent: excludes a folder (and its own descendants, via `excludeFolderId`) and any folder where nesting would exceed MAX_FOLDER_DEPTH. */
export function eligibleParentFolders(
  store: BookmarkStore,
  options: { excludeFolderId?: string } = {},
): BookmarkFolder[] {
  const folders = store.getAllFolders();
  const subtreeHeight = options.excludeFolderId
    ? folderSubtreeHeight(folders, options.excludeFolderId)
    : 0;
  return folders.filter((f) => {
    if (
      options.excludeFolderId &&
      (f.id === options.excludeFolderId ||
        isDescendantFolder(folders, options.excludeFolderId, f.id))
    ) {
      return false;
    }
    return canNestUnder(folders, f.id, subtreeHeight);
  });
}

/** Breadcrumb label for a folder, e.g. "Backend › Auth Service". A root-level folder's breadcrumb is just its name. */
export function folderBreadcrumb(folders: BookmarkFolder[], folderId: string): string {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const parts: string[] = [];
  let current: string | null = folderId;
  const seen = new Set<string>();
  while (current && !seen.has(current)) {
    const folder = byId.get(current);
    if (!folder) {
      break;
    }
    parts.unshift(folder.name);
    seen.add(current);
    current = folderParentId(folder);
  }
  return parts.join(' › ');
}

/** Shape written by `exportBookmarks` and read back by `importBookmarks`. */
export interface BookmarkExportData {
  version: 1;
  exportedAt: string;
  bookmarks: Bookmark[];
  folders: BookmarkFolder[];
}

function isBookmarkExportData(data: unknown): data is BookmarkExportData {
  return (
    typeof data === 'object' &&
    data !== null &&
    Array.isArray((data as BookmarkExportData).bookmarks) &&
    Array.isArray((data as BookmarkExportData).folders)
  );
}

function generateId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/** The extension's public API, returned from `activate()` — used by e2e tests to inspect state that isn't reachable through the tree view UI alone. */
export interface ExtensionApi {
  store: BookmarkStore;
  provider: BookmarksTreeProvider;
  listExtensionActions: (uri: vscode.Uri) => Promise<ExtensionAction[]>;
}

export function activate(context: vscode.ExtensionContext): ExtensionApi {
  const store = new BookmarkStore(context);
  const provider = new BookmarksTreeProvider(store, context);

  const treeView = vscode.window.createTreeView('workspace-file-bookmarks-view', {
    treeDataProvider: provider,
    showCollapseAll: true,
    canSelectMany: true,
    dragAndDropController: provider,
  });

  vscode.commands.executeCommand('setContext', VIEW_MODE_CONTEXT_KEY, provider.getViewMode());
  vscode.commands.executeCommand(
    'setContext',
    TAG_FILTER_CONTEXT_KEY,
    provider.getTagFilter() !== null,
  );
  vscode.commands.executeCommand(
    'setContext',
    SEARCH_FILTER_CONTEXT_KEY,
    provider.getSearchFilter() !== null,
  );

  context.subscriptions.push(
    treeView,
    vscode.commands.registerCommand('workspace-file-bookmarks.addBookmark', () =>
      addActiveFileBookmark(store),
    ),
    vscode.commands.registerCommand('workspace-file-bookmarks.addBookmarkForSelection', () =>
      addActiveSelectionBookmark(store),
    ),
    vscode.commands.registerCommand(
      'workspace-file-bookmarks.addBookmarkFromExplorer',
      (uri: vscode.Uri | undefined, uris: vscode.Uri[] | undefined) =>
        addBookmarksForUris(store, uri, uris),
    ),
    vscode.commands.registerCommand(
      'workspace-file-bookmarks.addBookmarkToFolder',
      (uri: vscode.Uri | undefined, uris: vscode.Uri[] | undefined) =>
        addBookmarksToFolder(store, uri, uris),
    ),
    vscode.commands.registerCommand(
      'workspace-file-bookmarks.removeBookmark',
      (item: BookmarkTreeItem, selection?: readonly TreeNode[]) =>
        store.removeBookmarks(resolveBookmarkTargets(item, selection).map((b) => b.id)),
    ),
    vscode.commands.registerCommand(
      'workspace-file-bookmarks.renameBookmark',
      (item: BookmarkTreeItem) => renameBookmark(store, item),
    ),
    vscode.commands.registerCommand(
      'workspace-file-bookmarks.extensionActions',
      (item: BookmarkTreeItem) => showExtensionActions(item),
    ),
    vscode.commands.registerCommand('workspace-file-bookmarks.editTags', (item: BookmarkTreeItem) =>
      editBookmarkTags(store, item),
    ),
    vscode.commands.registerCommand('workspace-file-bookmarks.filterByTag', () =>
      filterByTag(store, provider),
    ),
    vscode.commands.registerCommand('workspace-file-bookmarks.clearTagFilter', () =>
      provider.setTagFilter(null),
    ),
    vscode.commands.registerCommand('workspace-file-bookmarks.filterBookmarks', () =>
      filterBookmarks(provider),
    ),
    vscode.commands.registerCommand('workspace-file-bookmarks.clearSearchFilter', () =>
      provider.setSearchFilter(null),
    ),
    vscode.commands.registerCommand('workspace-file-bookmarks.openBookmark', (bookmark: Bookmark) =>
      openBookmark(bookmark, store),
    ),
    vscode.commands.registerCommand('workspace-file-bookmarks.removeBrokenBookmarks', () =>
      removeBrokenBookmarks(store),
    ),
    vscode.commands.registerCommand('workspace-file-bookmarks.createFolder', () =>
      createFolder(store),
    ),
    vscode.commands.registerCommand(
      'workspace-file-bookmarks.createSubfolder',
      (item: FolderGroupItem) => createSubfolder(store, item),
    ),
    vscode.commands.registerCommand(
      'workspace-file-bookmarks.moveFolderToParent',
      (item: FolderGroupItem) => moveFolderToParent(store, item),
    ),
    vscode.commands.registerCommand(
      'workspace-file-bookmarks.renameFolder',
      (item: FolderGroupItem) => renameFolder(store, item),
    ),
    vscode.commands.registerCommand(
      'workspace-file-bookmarks.setFolderAppearance',
      (item: FolderGroupItem) => setFolderAppearance(store, item),
    ),
    vscode.commands.registerCommand(
      'workspace-file-bookmarks.deleteFolder',
      (item: FolderGroupItem) => deleteFolder(store, item),
    ),
    vscode.commands.registerCommand(
      'workspace-file-bookmarks.moveToFolder',
      (item: BookmarkTreeItem, selection?: readonly TreeNode[]) =>
        moveToFolder(store, item, selection),
    ),
    vscode.commands.registerCommand(
      'workspace-file-bookmarks.openAllInFolder',
      (item: FolderGroupItem) => openAllInFolder(store, item),
    ),
    vscode.commands.registerCommand('workspace-file-bookmarks.setViewModeList', () =>
      provider.setViewMode('list'),
    ),
    vscode.commands.registerCommand('workspace-file-bookmarks.setViewModeTree', () =>
      provider.setViewMode('tree'),
    ),
    vscode.commands.registerCommand('workspace-file-bookmarks.exportBookmarks', () =>
      exportBookmarks(store),
    ),
    vscode.commands.registerCommand('workspace-file-bookmarks.importBookmarks', () =>
      importBookmarks(store),
    ),
    vscode.commands.registerCommand('workspace-file-bookmarks.goToBookmark', () =>
      goToBookmark(store),
    ),
    vscode.commands.registerCommand(
      'workspace-file-bookmarks.copyBookmarkPath',
      (item: BookmarkTreeItem) => copyBookmarkPath(item.bookmark),
    ),
    vscode.commands.registerCommand(
      'workspace-file-bookmarks.copyBookmarkRelativePath',
      (item: BookmarkTreeItem) => copyBookmarkRelativePath(item.bookmark),
    ),
    vscode.commands.registerCommand(
      'workspace-file-bookmarks.revealBookmarkInExplorer',
      (item: BookmarkTreeItem) => revealBookmarkInExplorer(item.bookmark),
    ),
    vscode.commands.registerCommand(
      'workspace-file-bookmarks.revealBookmarkInFileManager',
      (item: BookmarkTreeItem) => revealBookmarkInFileManager(item.bookmark),
    ),
  );

  return { store, provider, listExtensionActions };
}

export function deactivate() {}

export class BookmarkStore {
  private readonly _onDidChange = new vscode.EventEmitter<void>();
  readonly onDidChange = this._onDidChange.event;

  /** Ids of bookmarks whose target was found missing. In-memory only: re-derived lazily, never persisted. */
  private staleIds = new Set<string>();

  constructor(private readonly context: vscode.ExtensionContext) {}

  isStale(id: string): boolean {
    return this.staleIds.has(id);
  }

  /** Replaces the set of stale bookmark ids and refreshes the tree if it changed. */
  setStaleIds(ids: Iterable<string>) {
    const next = new Set(ids);
    if (next.size === this.staleIds.size && [...next].every((id) => this.staleIds.has(id))) {
      return;
    }
    this.staleIds = next;
    this._onDidChange.fire();
  }

  /** Removes every bookmark currently marked stale, in a single write. */
  removeStaleBookmarks() {
    const stale = this.staleIds;
    this.staleIds = new Set();
    this.setBookmarks(this.getAllBookmarks().filter((b) => !stale.has(b.id)));
  }

  markStale(id: string) {
    this.setStaleIds([...this.staleIds, id]);
  }

  clearStale(id: string) {
    this.setStaleIds([...this.staleIds].filter((staleId) => staleId !== id));
  }

  getAllBookmarks(): Bookmark[] {
    return this.context.workspaceState.get<Bookmark[]>(STORAGE_KEY_BOOKMARKS, []);
  }

  getAllFolders(): BookmarkFolder[] {
    return this.context.workspaceState.get<BookmarkFolder[]>(STORAGE_KEY_FOLDERS, []);
  }

  addBookmark(bookmark: Bookmark) {
    const existing = this.getAllBookmarks();
    if (
      existing.some(
        (b) =>
          b.uri === bookmark.uri &&
          b.lineStart === bookmark.lineStart &&
          b.lineEnd === bookmark.lineEnd,
      )
    ) {
      vscode.window.showInformationMessage(`Already bookmarked: ${bookmark.label}`);
      return;
    }
    this.setBookmarks([bookmark, ...existing]);
  }

  removeBookmark(id: string) {
    this.setBookmarks(this.getAllBookmarks().filter((b) => b.id !== id));
  }

  /** Removes several bookmarks in one write, so the tree refreshes once. */
  removeBookmarks(ids: string[]) {
    const idSet = new Set(ids);
    this.setBookmarks(this.getAllBookmarks().filter((b) => !idSet.has(b.id)));
  }

  moveBookmarkToFolder(id: string, folderId: string | null) {
    this.moveBookmarksToFolder([id], folderId);
  }

  /** Moves several bookmarks to a folder (or the root) in one write. */
  moveBookmarksToFolder(ids: string[], folderId: string | null) {
    const idSet = new Set(ids);
    this.setBookmarks(
      this.getAllBookmarks().map((b) => (idSet.has(b.id) ? { ...b, folderId } : b)),
    );
  }

  renameBookmark(id: string, label: string) {
    this.setBookmarks(this.getAllBookmarks().map((b) => (b.id === id ? { ...b, label } : b)));
  }

  setBookmarkTags(id: string, tags: string[]) {
    this.setBookmarks(this.getAllBookmarks().map((b) => (b.id === id ? { ...b, tags } : b)));
  }

  /** Every distinct tag across all bookmarks, sorted alphabetically. */
  getAllTags(): string[] {
    const tags = new Set<string>();
    for (const bookmark of this.getAllBookmarks()) {
      for (const tag of bookmark.tags ?? []) {
        tags.add(tag);
      }
    }
    return [...tags].sort((a, b) => a.localeCompare(b));
  }

  /** Assigns sequential `order` values to the bookmarks named in `orderedIds`; bookmarks outside that set are untouched. */
  reorderBookmarks(orderedIds: string[]) {
    const orderById = new Map(orderedIds.map((id, index) => [id, index]));
    this.setBookmarks(
      this.getAllBookmarks().map((b) =>
        orderById.has(b.id) ? { ...b, order: orderById.get(b.id) } : b,
      ),
    );
  }

  /** Assigns sequential `order` values to the folders named in `orderedIds`; folders outside that set are untouched. */
  reorderFolders(orderedIds: string[]) {
    const orderById = new Map(orderedIds.map((id, index) => [id, index]));
    this.setFolders(
      this.getAllFolders().map((f) =>
        orderById.has(f.id) ? { ...f, order: orderById.get(f.id) } : f,
      ),
    );
  }

  createFolder(name: string, parentId: string | null = null): BookmarkFolder {
    const folder: BookmarkFolder = {
      id: generateId(),
      name,
      createdAt: Date.now(),
      parentId,
    };
    this.setFolders([...this.getAllFolders(), folder]);
    return folder;
  }

  renameFolder(id: string, name: string) {
    this.setFolders(this.getAllFolders().map((f) => (f.id === id ? { ...f, name } : f)));
  }

  /** Sets a folder's icon and/or color; `undefined` for either clears it back to the default. */
  setFolderAppearance(id: string, appearance: { icon?: string; color?: string }) {
    this.setFolders(
      this.getAllFolders().map((f) => {
        if (f.id !== id) {
          return f;
        }
        const updated: BookmarkFolder = { ...f };
        delete updated.icon;
        delete updated.color;
        if (appearance.icon) {
          updated.icon = appearance.icon;
        }
        if (appearance.color) {
          updated.color = appearance.color;
        }
        return updated;
      }),
    );
  }

  moveFolderToParent(id: string, parentId: string | null) {
    this.setFolders(this.getAllFolders().map((f) => (f.id === id ? { ...f, parentId } : f)));
  }

  /** Deletes a folder, promoting its direct bookmarks and child folders to the root rather than deleting them. */
  deleteFolder(id: string) {
    this.setFolders(
      this.getAllFolders()
        .filter((f) => f.id !== id)
        .map((f) => (f.parentId === id ? { ...f, parentId: null } : f)),
    );
    this.setBookmarks(
      this.getAllBookmarks().map((b) => (b.folderId === id ? { ...b, folderId: null } : b)),
    );
  }

  /** Replaces all bookmarks and folders wholesale, e.g. importing over the existing set. */
  replaceAll(bookmarks: Bookmark[], folders: BookmarkFolder[]) {
    this.setFolders(folders);
    this.setBookmarks(bookmarks);
  }

  /**
   * Merges an imported bookmark/folder set into the existing store, appending rather than
   * replacing. Every imported folder and bookmark gets a freshly generated id (and folder ids
   * on both folders and bookmarks are remapped to match) so imported ids never collide with
   * local ones; the imported folder hierarchy itself is preserved as-is. Bookmarks that already
   * exist at the same uri/line range are skipped, mirroring `addBookmark`'s de-dupe.
   */
  mergeImport(
    importedBookmarks: Bookmark[],
    importedFolders: BookmarkFolder[],
  ): { addedBookmarks: number; addedFolders: number } {
    const folderIdMap = new Map<string, string>(importedFolders.map((f) => [f.id, generateId()]));
    const remapFolderId = (id: string | null | undefined): string | null =>
      (id && folderIdMap.get(id)) ?? null;

    const newFolders = importedFolders.map((folder) => ({
      ...folder,
      id: folderIdMap.get(folder.id) as string,
      parentId: remapFolderId(folder.parentId),
    }));

    const existingBookmarks = this.getAllBookmarks();
    const newBookmarks = importedBookmarks
      .filter(
        (b) =>
          !existingBookmarks.some(
            (e) => e.uri === b.uri && e.lineStart === b.lineStart && e.lineEnd === b.lineEnd,
          ),
      )
      .map((b) => ({ ...b, id: generateId(), folderId: remapFolderId(b.folderId) }));

    this.setFolders([...this.getAllFolders(), ...newFolders]);
    this.setBookmarks([...newBookmarks, ...existingBookmarks]);

    return { addedBookmarks: newBookmarks.length, addedFolders: newFolders.length };
  }

  private setBookmarks(bookmarks: Bookmark[]) {
    this.context.workspaceState.update(STORAGE_KEY_BOOKMARKS, bookmarks);
    this._onDidChange.fire();
  }

  private setFolders(folders: BookmarkFolder[]) {
    this.context.workspaceState.update(STORAGE_KEY_FOLDERS, folders);
    this._onDidChange.fire();
  }
}

export class FolderGroupItem extends vscode.TreeItem {
  constructor(
    public readonly folder: BookmarkFolder,
    public readonly bookmarks: Bookmark[],
    public readonly childFolders: BookmarkFolder[] = [],
  ) {
    super(folder.name, vscode.TreeItemCollapsibleState.Expanded);
    this.contextValue = 'bookmarkFolder';
    this.iconPath = new vscode.ThemeIcon(
      folder.icon ?? 'folder',
      folder.color ? new vscode.ThemeColor(folder.color) : undefined,
    );
    this.description =
      childFolders.length > 0
        ? `${bookmarks.length} • ${childFolders.length} subfolder${childFolders.length === 1 ? '' : 's'}`
        : `${bookmarks.length}`;
  }
}

export class BookmarkTreeItem extends vscode.TreeItem {
  constructor(
    public readonly bookmark: Bookmark,
    descriptionParts: string[],
    public readonly stale = false,
  ) {
    super(bookmark.label, vscode.TreeItemCollapsibleState.None);
    this.description = (stale ? ['missing', ...descriptionParts] : descriptionParts).join(' • ');
    const location =
      bookmark.lineStart !== undefined
        ? `${bookmark.relativePath}:${formatLineRange({ lineStart: bookmark.lineStart, lineEnd: bookmark.lineEnd })}`
        : bookmark.relativePath;
    this.tooltip = stale ? `${location}\nThis file no longer exists.` : location;
    // resourceUri lets the user's file icon theme (and git/problem decorations) apply.
    this.resourceUri = vscode.Uri.parse(bookmark.uri);
    this.iconPath = stale
      ? new vscode.ThemeIcon('warning', new vscode.ThemeColor('list.warningForeground'))
      : vscode.ThemeIcon.File;
    this.contextValue = 'bookmarkItem';
    this.command = {
      command: 'workspace-file-bookmarks.openBookmark',
      title: 'Open Bookmark',
      arguments: [bookmark],
    };
  }
}

type TreeNode = FolderGroupItem | BookmarkTreeItem;

export class BookmarksTreeProvider
  implements vscode.TreeDataProvider<TreeNode>, vscode.TreeDragAndDropController<TreeNode>
{
  private readonly _onDidChangeTreeData = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  private viewMode: ViewMode;
  private tagFilter: string | null = null;
  private searchFilter: string | null = null;

  constructor(
    private readonly store: BookmarkStore,
    private readonly context: vscode.ExtensionContext,
  ) {
    this.viewMode = this.context.workspaceState.get<ViewMode>(STORAGE_KEY_VIEW_MODE, 'tree');
    store.onDidChange(() => this._onDidChangeTreeData.fire());
  }

  getViewMode(): ViewMode {
    return this.viewMode;
  }

  setViewMode(mode: ViewMode) {
    this.viewMode = mode;
    this.context.workspaceState.update(STORAGE_KEY_VIEW_MODE, mode);
    vscode.commands.executeCommand('setContext', VIEW_MODE_CONTEXT_KEY, mode);
    this._onDidChangeTreeData.fire();
  }

  getTagFilter(): string | null {
    return this.tagFilter;
  }

  setTagFilter(tag: string | null) {
    this.tagFilter = tag;
    vscode.commands.executeCommand('setContext', TAG_FILTER_CONTEXT_KEY, tag !== null);
    this._onDidChangeTreeData.fire();
  }

  getSearchFilter(): string | null {
    return this.searchFilter;
  }

  setSearchFilter(text: string | null) {
    this.searchFilter = text && text.trim() ? text : null;
    vscode.commands.executeCommand(
      'setContext',
      SEARCH_FILTER_CONTEXT_KEY,
      this.searchFilter !== null,
    );
    this._onDidChangeTreeData.fire();
  }

  getTreeItem(element: TreeNode): vscode.TreeItem {
    return element;
  }

  getChildren(element?: TreeNode): TreeNode[] {
    const isMultiRoot = (vscode.workspace.workspaceFolders?.length ?? 0) > 1;
    const folders = this.store.getAllFolders();
    const tagFilter = this.tagFilter;
    const searchFilter = this.searchFilter;
    let bookmarks = this.store.getAllBookmarks();
    if (tagFilter) {
      bookmarks = bookmarks.filter((b) => (b.tags ?? []).includes(tagFilter));
    }
    if (searchFilter) {
      bookmarks = bookmarks.filter((b) => matchesSearchFilter(b, searchFilter));
    }

    const makeItem = (b: Bookmark, folderName: string | null) =>
      new BookmarkTreeItem(
        b,
        describeBookmark(b, isMultiRoot, folderName),
        this.store.isStale(b.id),
      );

    if (this.viewMode === 'list') {
      if (element) {
        return [];
      }
      return sortByOrder(bookmarks, bookmarkFallbackCompare).map((b) =>
        makeItem(b, folderBreadcrumb(folders, b.folderId ?? '') || null),
      );
    }

    const buildFolderNode = (folder: BookmarkFolder): FolderGroupItem =>
      new FolderGroupItem(
        folder,
        bookmarks.filter((b) => b.folderId === folder.id),
        folders.filter((f) => (f.parentId ?? null) === folder.id),
      );

    if (element instanceof FolderGroupItem) {
      const childFolderNodes = sortByOrder(element.childFolders, folderFallbackCompare).map(
        buildFolderNode,
      );
      const childBookmarkNodes = sortByOrder(element.bookmarks, bookmarkFallbackCompare).map((b) =>
        makeItem(b, null),
      );
      return [...childFolderNodes, ...childBookmarkNodes];
    }

    if (element) {
      return [];
    }

    const folderNodes = sortByOrder(
      folders.filter((f) => (f.parentId ?? null) === null),
      folderFallbackCompare,
    ).map(buildFolderNode);

    const ungrouped = sortByOrder(
      bookmarks.filter((b) => !b.folderId),
      bookmarkFallbackCompare,
    ).map((b) => makeItem(b, null));

    return [...folderNodes, ...ungrouped];
  }

  get dropMimeTypes(): string[] {
    return [BOOKMARK_DND_MIME_TYPE];
  }

  get dragMimeTypes(): string[] {
    return [BOOKMARK_DND_MIME_TYPE];
  }

  handleDrag(source: readonly TreeNode[], dataTransfer: vscode.DataTransfer): void {
    const item = source[0];
    if (!item) {
      return;
    }
    const payload =
      item instanceof BookmarkTreeItem
        ? { kind: 'bookmark' as const, id: item.bookmark.id }
        : { kind: 'folder' as const, id: item.folder.id };
    dataTransfer.set(BOOKMARK_DND_MIME_TYPE, new vscode.DataTransferItem(JSON.stringify(payload)));
  }

  async handleDrop(target: TreeNode | undefined, dataTransfer: vscode.DataTransfer): Promise<void> {
    const transferItem = dataTransfer.get(BOOKMARK_DND_MIME_TYPE);
    if (!transferItem) {
      return;
    }
    const payload = JSON.parse(await transferItem.asString()) as {
      kind: 'bookmark' | 'folder';
      id: string;
    };
    if (payload.kind === 'folder') {
      dropFolder(this.store, payload.id, target);
    } else {
      dropBookmark(this.store, payload.id, target, this.viewMode);
    }
  }
}

/** A context key's value while judging another extension's menu rule; `undefined` means unknown. */
export type ContextLookup = (key: string) => { value: unknown } | undefined;

/** `undefined` is "cannot tell", which callers treat as not met. */
type Truth = boolean | undefined;

const WHEN_TOKEN =
  /\s*(=~\s*\/(?:\\.|[^/\\])*\/[a-z]*|&&|\|\||[=!]==?|[<>]=?|[!()]|'[^']*'|[^\s!=<>()&|']+)/y;

function tokenizeWhen(clause: string): string[] | undefined {
  const tokens: string[] = [];
  const source = clause.trimEnd();
  WHEN_TOKEN.lastIndex = 0;
  while (WHEN_TOKEN.lastIndex < source.length) {
    const match = WHEN_TOKEN.exec(source);
    if (!match) {
      return undefined;
    }
    // VS Code accepts `===` and `!==` as spellings of `==` and `!=`.
    tokens.push(match[1].replace(/^([=!])==$/, '$1='));
  }
  return tokens;
}

function negate(value: Truth): Truth {
  return value === undefined ? undefined : !value;
}

/** Three-valued AND (`decisive` false) or OR (`decisive` true). */
function combine(left: Truth, right: Truth, decisive: boolean): Truth {
  if (left === decisive || right === decisive) {
    return decisive;
  }
  return left === undefined || right === undefined ? undefined : !decisive;
}

function matchesRegex(literal: string, value: unknown): Truth {
  const end = literal.lastIndexOf('/');
  try {
    const flags = literal.slice(end + 1).replace(/[gy]/g, '');
    return new RegExp(literal.slice(literal.indexOf('/') + 1, end), flags).test(
      String(value ?? ''),
    );
  } catch {
    return undefined;
  }
}

function compareWhen(value: unknown, operator: string, expected: string): boolean {
  switch (operator) {
    case '==':
      return String(value ?? '') === expected;
    case '!=':
      return String(value ?? '') !== expected;
    case '<':
      return Number(value) < Number(expected);
    case '<=':
      return Number(value) <= Number(expected);
    case '>':
      return Number(value) > Number(expected);
    default:
      return Number(value) >= Number(expected);
  }
}

/**
 * Evaluates a VS Code `when` clause against what we know about a file. Anything
 * unparseable, or resting on a key `lookup` cannot answer, is `undefined`.
 */
export function evaluateWhen(clause: string | undefined, lookup: ContextLookup): Truth {
  // Clauses come from other extensions' manifests, which may hold anything.
  if (clause !== undefined && clause !== null && typeof clause !== 'string') {
    return undefined;
  }
  if (!clause?.trim()) {
    return true;
  }
  const tokens = tokenizeWhen(clause);
  if (!tokens) {
    return undefined;
  }
  let position = 0;
  let malformed = false;

  const parseOr = (): Truth => {
    let result = parseAnd();
    while (tokens[position] === '||') {
      position++;
      result = combine(result, parseAnd(), true);
    }
    return result;
  };

  const parseAnd = (): Truth => {
    let result = parseTerm();
    while (tokens[position] === '&&') {
      position++;
      result = combine(result, parseTerm(), false);
    }
    return result;
  };

  const parseTerm = (): Truth => {
    const token = tokens[position++];
    if (token === '!') {
      return negate(parseTerm());
    }
    if (token === '(') {
      const inner = parseOr();
      if (tokens[position++] !== ')') {
        malformed = true;
      }
      return inner;
    }
    if (token === undefined || /^(&&|\|\||\)|[=!<>]=|[<>])/.test(token)) {
      malformed = true;
      return undefined;
    }
    if (token === 'true' || token === 'false') {
      return token === 'true';
    }
    return parseComparison(token);
  };

  const parseComparison = (key: string): Truth => {
    const operator = tokens[position] ?? '';
    if (operator === 'in' || (operator === 'not' && tokens[position + 1] === 'in')) {
      position += operator === 'in' ? 2 : 3;
      return undefined;
    }
    const known = lookup(key);
    if (operator.startsWith('=~')) {
      position++;
      return known && matchesRegex(operator, known.value);
    }
    if (/^([=!<>]=|[<>])$/.test(operator)) {
      const expected = tokens[position + 1];
      position += 2;
      if (expected === undefined) {
        malformed = true;
        return undefined;
      }
      return known && compareWhen(known.value, operator, expected.replace(/^'|'$/g, ''));
    }
    return known && Boolean(known.value);
  };

  const result = parseOr();
  return malformed || position !== tokens.length ? undefined : result;
}

/** One thing another extension offers on a file in the Explorer. */
export interface ExtensionAction {
  command: string;
  title: string;
  extensionName: string;
}

interface ContributedCommand {
  command: string;
  title: string | { value: string };
  enablement?: string;
}

interface ContributedMenuItem {
  command?: string;
  submenu?: string;
  when?: string;
}

interface ExtensionManifest {
  name?: string;
  displayName?: string;
  contributes?: {
    commands?: ContributedCommand | ContributedCommand[];
    submenus?: Array<{ id: string; label: string }>;
    menus?: Record<string, ContributedMenuItem[]>;
  };
}

/** The object entries of `value`, or none: VS Code does not clean up a bad `packageJSON`. */
function manifestEntries<T>(value: unknown): T[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is T => typeof entry === 'object' && entry !== null)
    : [];
}

function commandTitle(command: ContributedCommand): string | undefined {
  const title: unknown = typeof command.title === 'object' ? command.title?.value : command.title;
  return typeof title === 'string' ? title : undefined;
}

/** The `explorer/context` entries of every other extension whose rules are met. */
export function collectExtensionActions(
  extensions: ReadonlyArray<{ id: string; packageJSON: ExtensionManifest }>,
  ownId: string,
  lookup: ContextLookup,
): ExtensionAction[] {
  const commands = new Map(
    extensions
      .flatMap(({ packageJSON }) =>
        manifestEntries<ContributedCommand>([packageJSON.contributes?.commands ?? []].flat()),
      )
      .map((command) => [command.command, command]),
  );
  const actions = new Map<string, ExtensionAction>();

  for (const { id, packageJSON } of extensions) {
    if (id.toLowerCase() === ownId.toLowerCase()) {
      continue;
    }
    const menus = packageJSON.contributes?.menus;
    const submenus = manifestEntries<{ id: string; label: string }>(
      packageJSON.contributes?.submenus,
    );
    const { displayName, name } = packageJSON;
    const extensionName =
      typeof displayName === 'string' ? displayName : typeof name === 'string' ? name : id;

    const walk = (menuId: string, prefix: string, visited: Set<string>) => {
      for (const item of manifestEntries<ContributedMenuItem>(menus?.[menuId])) {
        if (evaluateWhen(item.when, lookup) !== true) {
          continue;
        }
        const submenu = submenus.find((s) => s.id === item.submenu);
        if (submenu && !visited.has(submenu.id)) {
          walk(submenu.id, `${prefix}${submenu.label}: `, new Set([...visited, submenu.id]));
        }
        const command = item.command ? commands.get(item.command) : undefined;
        const title = command && commandTitle(command);
        if (
          !command ||
          title === undefined ||
          actions.has(command.command) ||
          evaluateWhen(command.enablement, lookup) !== true
        ) {
          continue;
        }
        actions.set(command.command, {
          command: command.command,
          title: `${prefix}${title}`,
          extensionName,
        });
      }
    };
    walk('explorer/context', '', new Set());
  }

  return [...actions.values()].sort((a, b) => a.extensionName.localeCompare(b.extensionName));
}

const EXTENSION_ID = 'Wikid82.workspace-file-bookmarks';

/** What `uri` would look like to a `when` clause if it were selected in the Explorer. */
async function explorerContext(uri: vscode.Uri): Promise<ContextLookup> {
  let languageId: string | undefined;
  try {
    languageId = (await vscode.workspace.openTextDocument(uri)).languageId;
  } catch {
    // Not openable as text (e.g. binary): rules about the language stay unknown.
  }
  const facts = new Map<string, unknown>([
    ['resource', uri.toString()],
    ['resourceScheme', uri.scheme],
    ['resourcePath', uri.fsPath],
    ['resourceFilename', path.posix.basename(uri.path)],
    ['resourceExtname', path.posix.extname(uri.path)],
    ['resourceDirname', path.dirname(uri.fsPath)],
    ['resourceSet', true],
    ['explorerViewletVisible', true],
    ['explorerResourceIsFolder', false],
    ['explorerResourceIsRoot', false],
    ['listMultiSelection', false],
    ['isWeb', false],
    ['virtualWorkspace', false],
    ['shellExecutionSupported', true],
    ['isLinux', process.platform === 'linux'],
    ['isMac', process.platform === 'darwin'],
    ['isWindows', process.platform === 'win32'],
    ['remoteName', vscode.env.remoteName ?? ''],
    ['isWorkspaceTrusted', vscode.workspace.isTrusted],
  ]);
  if (languageId) {
    facts.set('resourceLangId', languageId);
  }
  const configuration = vscode.workspace.getConfiguration(undefined, uri);
  return (key) => {
    if (key.startsWith('config.')) {
      return { value: configuration.get(key.slice('config.'.length)) };
    }
    return facts.has(key) ? { value: facts.get(key) } : undefined;
  };
}

export async function listExtensionActions(uri: vscode.Uri): Promise<ExtensionAction[]> {
  return collectExtensionActions(vscode.extensions.all, EXTENSION_ID, await explorerContext(uri));
}

export async function showExtensionActions(item: BookmarkTreeItem): Promise<void> {
  const { label } = item.bookmark;
  const uri = vscode.Uri.parse(item.bookmark.uri);
  try {
    await vscode.workspace.fs.stat(uri);
  } catch {
    vscode.window.showInformationMessage(`"${label}" no longer exists.`);
    return;
  }
  const actions = await listExtensionActions(uri);
  if (actions.length === 0) {
    vscode.window.showInformationMessage(`No extension actions for "${label}".`);
    return;
  }
  const picked = await vscode.window.showQuickPick(
    actions.map((action) => ({
      label: action.title,
      description: action.extensionName,
      action,
    })),
    { placeHolder: `Extension actions for ${label}` },
  );
  if (!picked) {
    return;
  }
  try {
    await vscode.commands.executeCommand(picked.action.command, uri, [uri]);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    vscode.window.showErrorMessage(`Could not run "${picked.action.title}": ${reason}`);
  }
}

/** Case-insensitive substring match against a bookmark's label, relative path, and workspace folder name. */
export function matchesSearchFilter(bookmark: Bookmark, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) {
    return true;
  }
  return [bookmark.label, bookmark.relativePath, bookmark.workspaceFolderName].some((field) =>
    field.toLowerCase().includes(needle),
  );
}

/** Formats a 1-based, inclusive line range, e.g. "L12" for a single line or "L12-18" for a span. */
export function formatLineRange(range: { lineStart: number; lineEnd?: number }): string {
  const end = range.lineEnd ?? range.lineStart;
  return range.lineStart === end ? `L${range.lineStart}` : `L${range.lineStart}-${end}`;
}

export function describeBookmark(
  bookmark: Bookmark,
  isMultiRoot: boolean,
  folderName: string | null,
): string[] {
  const parts: string[] = [];
  if (folderName) {
    parts.push(folderName);
  }
  if (isMultiRoot) {
    parts.push(bookmark.workspaceFolderName);
  }
  parts.push(bookmark.relativePath);
  if (bookmark.lineStart !== undefined) {
    parts.push(formatLineRange({ lineStart: bookmark.lineStart, lineEnd: bookmark.lineEnd }));
  }
  if (bookmark.tags && bookmark.tags.length > 0) {
    parts.push(bookmark.tags.map((tag) => `#${tag}`).join(' '));
  }
  return parts;
}

/** A 1-based, inclusive line range to scope a bookmark to, instead of the whole file. */
export interface LineSelection {
  lineStart: number;
  lineEnd: number;
}

export function toBookmark(uri: vscode.Uri, selection?: LineSelection): Bookmark {
  const workspaceFolder = vscode.workspace.getWorkspaceFolder(uri);
  const workspaceFolderName = workspaceFolder?.name ?? 'Workspace';
  const relativePath = workspaceFolder ? vscode.workspace.asRelativePath(uri, false) : uri.fsPath;
  const fileName = relativePath.split('/').pop() || relativePath;
  const label = selection ? `${fileName}:${formatLineRange(selection)}` : fileName;

  return {
    id: generateId(),
    uri: uri.toString(),
    label,
    relativePath,
    workspaceFolderName,
    folderId: null,
    createdAt: Date.now(),
    ...(selection ? { lineStart: selection.lineStart, lineEnd: selection.lineEnd } : {}),
  };
}

export function addActiveFileBookmark(store: BookmarkStore) {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    vscode.window.showWarningMessage('Open a file to bookmark it.');
    return;
  }
  store.addBookmark(toBookmark(editor.document.uri));
}

/** Bookmarks the active editor's current line, or its full selection when one spans multiple lines. */
export function addActiveSelectionBookmark(store: BookmarkStore) {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    vscode.window.showWarningMessage('Open a file to bookmark a line or selection.');
    return;
  }
  const { selection } = editor;
  store.addBookmark(
    toBookmark(editor.document.uri, {
      lineStart: selection.start.line + 1,
      lineEnd: selection.end.line + 1,
    }),
  );
}

export function addBookmarksForUris(
  store: BookmarkStore,
  uri: vscode.Uri | undefined,
  uris: vscode.Uri[] | undefined,
) {
  const targets = uris && uris.length > 0 ? uris : uri ? [uri] : [];
  for (const target of targets) {
    store.addBookmark(toBookmark(target));
  }
}

/** Whether the file a bookmark points at still exists (a lightweight `fs.stat`, no content read). */
export async function bookmarkTargetExists(bookmark: Bookmark): Promise<boolean> {
  try {
    await vscode.workspace.fs.stat(vscode.Uri.parse(bookmark.uri));
    return true;
  } catch {
    return false;
  }
}

/**
 * Opens a bookmark. When a `store` is given, a failed open whose target no longer exists marks the
 * bookmark stale (greyed with a warning icon in the tree), and a successful open clears any stale
 * mark. A failure for another reason (e.g. a binary file) is reported but not marked stale.
 */
export async function openBookmark(bookmark: Bookmark, store?: BookmarkStore) {
  try {
    const uri = vscode.Uri.parse(bookmark.uri);
    const document = await vscode.workspace.openTextDocument(uri);
    const editor = await vscode.window.showTextDocument(document, { preview: false });
    if (bookmark.lineStart !== undefined && editor) {
      const startLine = bookmark.lineStart - 1;
      const endLine = (bookmark.lineEnd ?? bookmark.lineStart) - 1;
      const range = new vscode.Range(startLine, 0, endLine, 0);
      editor.selection = new vscode.Selection(range.start, range.end);
      editor.revealRange(range, vscode.TextEditorRevealType.InCenter);
    }
    store?.clearStale(bookmark.id);
  } catch {
    if (store && !(await bookmarkTargetExists(bookmark))) {
      store.markStale(bookmark.id);
    }
    vscode.window.showErrorMessage(
      `Could not open "${bookmark.relativePath}". The file may have been moved or deleted.`,
    );
  }
}

/**
 * Sweeps every bookmark with one `fs.stat` per distinct file, marks the missing ones stale, and —
 * after a confirmation showing the count — removes them. Declining leaves them marked so they
 * stay visible in the tree. On-demand only; nothing polls in the background.
 */
export async function removeBrokenBookmarks(store: BookmarkStore): Promise<void> {
  const bookmarks = store.getAllBookmarks();
  const existsByUri = new Map<string, boolean>();
  await Promise.all(
    [...new Set(bookmarks.map((b) => b.uri))].map(async (uri) => {
      const exists = await bookmarkTargetExists(bookmarks.find((b) => b.uri === uri) as Bookmark);
      existsByUri.set(uri, exists);
    }),
  );

  const broken = bookmarks.filter((b) => existsByUri.get(b.uri) === false);
  store.setStaleIds(broken.map((b) => b.id));

  if (broken.length === 0) {
    vscode.window.showInformationMessage('No broken bookmarks found.');
    return;
  }

  const confirm = await vscode.window.showWarningMessage(
    `Remove ${broken.length} broken bookmark(s) whose files no longer exist?`,
    { modal: true },
    'Remove',
  );
  if (confirm !== 'Remove') {
    return;
  }
  store.removeStaleBookmarks();
  vscode.window.showInformationMessage(`Removed ${broken.length} broken bookmark(s).`);
}

/** Copies the bookmarked file's absolute path to the clipboard. */
export async function copyBookmarkPath(bookmark: Bookmark): Promise<void> {
  await vscode.env.clipboard.writeText(vscode.Uri.parse(bookmark.uri).fsPath);
}

/** Copies the bookmarked file's workspace-relative path to the clipboard. */
export async function copyBookmarkRelativePath(bookmark: Bookmark): Promise<void> {
  await vscode.env.clipboard.writeText(bookmark.relativePath);
}

/** Reveals the bookmarked file in VS Code's Explorer view. */
export async function revealBookmarkInExplorer(bookmark: Bookmark): Promise<void> {
  await vscode.commands.executeCommand('revealInExplorer', vscode.Uri.parse(bookmark.uri));
}

/** Reveals the bookmarked file in the OS file manager. */
export async function revealBookmarkInFileManager(bookmark: Bookmark): Promise<void> {
  await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.parse(bookmark.uri));
}

export async function openAllInFolder(store: BookmarkStore, item: FolderGroupItem) {
  if (item.bookmarks.length === 0) {
    vscode.window.showInformationMessage(`"${item.folder.name}" has no bookmarks.`);
    return;
  }
  for (const bookmark of item.bookmarks) {
    await openBookmark(bookmark, store);
  }
}

export async function createFolder(store: BookmarkStore) {
  const name = await vscode.window.showInputBox({
    prompt: 'New bookmark folder name',
    placeHolder: 'e.g. Backend, In Review, TODO',
    validateInput: (value) =>
      value.trim().length === 0 ? 'Folder name cannot be empty.' : undefined,
  });
  if (name) {
    store.createFolder(name.trim());
  }
}

/** Creates a subfolder directly under `item.folder`, skipping the parent picker since the parent is implied by the context menu. */
export async function createSubfolder(store: BookmarkStore, item: FolderGroupItem) {
  if (!canNestUnder(store.getAllFolders(), item.folder.id)) {
    vscode.window.showWarningMessage(
      `Can't create a subfolder here — maximum folder depth (${MAX_FOLDER_DEPTH}) reached.`,
    );
    return;
  }
  const name = await vscode.window.showInputBox({
    prompt: `New subfolder in "${item.folder.name}"`,
    placeHolder: 'e.g. Auth Service, Billing Service',
    validateInput: (value) =>
      value.trim().length === 0 ? 'Folder name cannot be empty.' : undefined,
  });
  if (name) {
    store.createFolder(name.trim(), item.folder.id);
  }
}

/** Reparents an existing folder under a chosen parent (or back to the root), via a picker that excludes the folder itself, its descendants, and any parent that would exceed MAX_FOLDER_DEPTH. */
export async function moveFolderToParent(store: BookmarkStore, item: FolderGroupItem) {
  const parentId = await pickParentFolder(
    store,
    `Move "${item.folder.name}" to...`,
    item.folder.id,
  );
  if (parentId === undefined) {
    return;
  }
  store.moveFolderToParent(item.folder.id, parentId);
}

export async function renameFolder(store: BookmarkStore, item: FolderGroupItem) {
  const name = await vscode.window.showInputBox({
    prompt: 'Rename bookmark folder',
    value: item.folder.name,
    validateInput: (value) =>
      value.trim().length === 0 ? 'Folder name cannot be empty.' : undefined,
  });
  if (name) {
    store.renameFolder(item.folder.id, name.trim());
  }
}

const DEFAULT_APPEARANCE_PICK = '$(discard) Default';

/** Two-step quick-pick (icon, then color) that stores the chosen look on the folder. Cancelling either step leaves the folder unchanged. */
export async function setFolderAppearance(store: BookmarkStore, item: FolderGroupItem) {
  const iconItems = [
    { label: DEFAULT_APPEARANCE_PICK, iconId: undefined as string | undefined },
    ...FOLDER_ICON_CHOICES.map((c) => ({ label: `$(${c.id}) ${c.label}`, iconId: c.id })),
  ];
  const pickedIcon = await vscode.window.showQuickPick(iconItems, {
    placeHolder: `Icon for "${item.folder.name}"`,
  });
  if (!pickedIcon) {
    return;
  }

  const colorItems = [
    { label: DEFAULT_APPEARANCE_PICK, colorId: undefined as string | undefined },
    ...FOLDER_COLOR_CHOICES.map((c) => ({ label: c.label, colorId: c.id })),
  ];
  const pickedColor = await vscode.window.showQuickPick(colorItems, {
    placeHolder: `Color for "${item.folder.name}"`,
  });
  if (!pickedColor) {
    return;
  }

  store.setFolderAppearance(item.folder.id, {
    icon: pickedIcon.iconId,
    color: pickedColor.colorId,
  });
}

export async function renameBookmark(store: BookmarkStore, item: BookmarkTreeItem) {
  const label = await vscode.window.showInputBox({
    prompt: 'Rename bookmark',
    value: item.bookmark.label,
    validateInput: (value) =>
      value.trim().length === 0 ? 'Bookmark label cannot be empty.' : undefined,
  });
  if (label) {
    store.renameBookmark(item.bookmark.id, label.trim());
  }
}

const ADD_NEW_TAG_PICK = '$(add) Add New Tag...';

/** Opens a multi-select quick-pick of existing tags (pre-checked to the bookmark's current ones), with a fallback input box to type a brand-new tag. */
export async function editBookmarkTags(
  store: BookmarkStore,
  item: BookmarkTreeItem,
): Promise<void> {
  const currentTags = new Set(item.bookmark.tags ?? []);
  const items: vscode.QuickPickItem[] = [
    ...store.getAllTags().map((tag) => ({ label: tag, picked: currentTags.has(tag) })),
    { label: ADD_NEW_TAG_PICK },
  ];

  const picked = await vscode.window.showQuickPick(items, {
    placeHolder: `Tags for "${item.bookmark.label}"`,
    canPickMany: true,
  });
  if (!picked) {
    return;
  }

  const tags = picked.map((p) => p.label).filter((label) => label !== ADD_NEW_TAG_PICK);

  if (picked.some((p) => p.label === ADD_NEW_TAG_PICK)) {
    const newTag = await vscode.window.showInputBox({
      prompt: 'New tag name',
      validateInput: (value) =>
        value.trim().length === 0 ? 'Tag name cannot be empty.' : undefined,
    });
    if (newTag) {
      tags.push(newTag.trim());
    }
  }

  store.setBookmarkTags(item.bookmark.id, [...new Set(tags)]);
}

/** Prompts for a tag to filter the tree by (or to clear the active filter). No-ops with a message if no tags exist yet. */
export async function filterByTag(
  store: BookmarkStore,
  provider: BookmarksTreeProvider,
): Promise<void> {
  const tags = store.getAllTags();
  if (tags.length === 0) {
    vscode.window.showInformationMessage('No tags yet — tag a bookmark first.');
    return;
  }

  const CLEAR_FILTER_PICK = '$(clear-all) Clear Filter';
  const items = provider.getTagFilter() ? [CLEAR_FILTER_PICK, ...tags] : tags;
  const picked = await vscode.window.showQuickPick(items, {
    placeHolder: 'Filter bookmarks by tag',
  });
  if (picked === undefined) {
    return;
  }
  provider.setTagFilter(picked === CLEAR_FILTER_PICK ? null : picked);
}

/**
 * Opens a live search box that narrows the tree as the user types (label, relative path, or repo
 * name). Enter keeps the current filter active and closes the box; Escape (or any other dismissal
 * without accepting) clears it. Returns the input box so tests can drive it without a real UI.
 */
export function filterBookmarks(provider: BookmarksTreeProvider): vscode.InputBox {
  const inputBox = vscode.window.createInputBox();
  inputBox.placeholder = 'Filter bookmarks by name, path, or repo';
  inputBox.value = provider.getSearchFilter() ?? '';

  let accepted = false;
  inputBox.onDidChangeValue((value) => provider.setSearchFilter(value));
  inputBox.onDidAccept(() => {
    accepted = true;
    inputBox.hide();
  });
  inputBox.onDidHide(() => {
    if (!accepted) {
      provider.setSearchFilter(null);
    }
    inputBox.dispose();
  });

  inputBox.show();
  return inputBox;
}

export async function deleteFolder(store: BookmarkStore, item: FolderGroupItem) {
  if (item.bookmarks.length > 0 || item.childFolders.length > 0) {
    const parts: string[] = [];
    if (item.bookmarks.length > 0) {
      parts.push(`${item.bookmarks.length} bookmark(s) will move to the root list`);
    }
    if (item.childFolders.length > 0) {
      parts.push(`${item.childFolders.length} subfolder(s) will move to the root`);
    }
    const confirm = await vscode.window.showWarningMessage(
      `Delete folder "${item.folder.name}"? ${parts.join(' and ')}.`,
      { modal: true },
      'Delete',
    );
    if (confirm !== 'Delete') {
      return;
    }
  }
  store.deleteFolder(item.folder.id);
}

const NEW_FOLDER_PICK = '$(new-folder) New Folder...';
const NO_FOLDER_PICK = '$(circle-slash) No Folder (root)';

/** Prompts the user to choose a bookmark folder. Returns `undefined` if cancelled, `null` for root. */
export async function pickFolder(
  store: BookmarkStore,
  placeHolder: string,
): Promise<string | null | undefined> {
  const folders = store.getAllFolders();
  const breadcrumbById = new Map(folders.map((f) => [f.id, folderBreadcrumb(folders, f.id)]));
  const picked = await vscode.window.showQuickPick(
    [NO_FOLDER_PICK, ...folders.map((f) => breadcrumbById.get(f.id) as string), NEW_FOLDER_PICK],
    { placeHolder },
  );
  if (!picked) {
    return undefined;
  }

  if (picked === NO_FOLDER_PICK) {
    return null;
  }

  if (picked === NEW_FOLDER_PICK) {
    const name = await vscode.window.showInputBox({
      prompt: 'New bookmark folder name',
      validateInput: (value) =>
        value.trim().length === 0 ? 'Folder name cannot be empty.' : undefined,
    });
    if (!name) {
      return undefined;
    }
    return store.createFolder(name.trim()).id;
  }

  return folders.find((f) => breadcrumbById.get(f.id) === picked)?.id ?? undefined;
}

const NO_PARENT_PICK = '$(circle-slash) No Parent (root)';

/** Prompts the user to choose a parent folder for another folder. Returns `undefined` if cancelled, `null` for root. `excludeFolderId` excludes that folder and its descendants (for reparenting), and folders where nesting would exceed MAX_FOLDER_DEPTH are left out entirely. */
export async function pickParentFolder(
  store: BookmarkStore,
  placeHolder: string,
  excludeFolderId?: string,
): Promise<string | null | undefined> {
  const eligible = eligibleParentFolders(store, { excludeFolderId });
  const allFolders = store.getAllFolders();
  const breadcrumbById = new Map(eligible.map((f) => [f.id, folderBreadcrumb(allFolders, f.id)]));

  const picked = await vscode.window.showQuickPick(
    [NO_PARENT_PICK, ...eligible.map((f) => breadcrumbById.get(f.id) as string)],
    {
      placeHolder,
    },
  );
  if (!picked) {
    return undefined;
  }
  if (picked === NO_PARENT_PICK) {
    return null;
  }
  return eligible.find((f) => breadcrumbById.get(f.id) === picked)?.id ?? undefined;
}

/**
 * Handles a folder dropped onto `target`: dropping onto another folder always nests the dragged
 * folder as that folder's last child (moving folders can't be reordered onto each other the way
 * bookmarks are — there's no way to tell "reorder before" from "nest into" from a single drop
 * target, so nesting wins since it's the primary reason to drag a folder here). A no-op message
 * is shown if nesting there would exceed MAX_FOLDER_DEPTH or create a cycle. Dropping on empty
 * space moves the folder to the root and appends it at the end of the root-level list.
 */
export function dropFolder(store: BookmarkStore, draggedId: string, target: TreeNode | undefined) {
  const folders = store.getAllFolders();
  const dragged = folders.find((f) => f.id === draggedId);
  if (!dragged) {
    return;
  }

  if (target instanceof BookmarkTreeItem) {
    return;
  }

  if (target instanceof FolderGroupItem) {
    if (
      target.folder.id === draggedId ||
      isDescendantFolder(folders, draggedId, target.folder.id)
    ) {
      return;
    }
    const height = folderSubtreeHeight(folders, draggedId);
    if (!canNestUnder(folders, target.folder.id, height)) {
      vscode.window.showWarningMessage(
        `Can't nest "${dragged.name}" there — maximum folder depth (${MAX_FOLDER_DEPTH}) reached.`,
      );
      return;
    }
    if ((dragged.parentId ?? null) !== target.folder.id) {
      store.moveFolderToParent(draggedId, target.folder.id);
    }
    const scope = store.getAllFolders().filter((f) => (f.parentId ?? null) === target.folder.id);
    store.reorderFolders(computeReorderedIds(scope, draggedId, null, folderFallbackCompare));
    return;
  }

  if ((dragged.parentId ?? null) !== null) {
    store.moveFolderToParent(draggedId, null);
  }
  const scope = store.getAllFolders().filter((f) => (f.parentId ?? null) === null);
  store.reorderFolders(computeReorderedIds(scope, draggedId, null, folderFallbackCompare));
}

/**
 * Handles a bookmark dropped onto `target`: dropping onto a folder moves the bookmark into it
 * (appended at the end); dropping onto another bookmark reorders within that bookmark's scope,
 * moving folders too in tree view (list view reorders in place without touching folderId);
 * dropping on empty space appends to the end of the root/list scope.
 */
export function dropBookmark(
  store: BookmarkStore,
  draggedId: string,
  target: TreeNode | undefined,
  viewMode: ViewMode,
) {
  const dragged = store.getAllBookmarks().find((b) => b.id === draggedId);
  if (!dragged) {
    return;
  }

  if (target instanceof FolderGroupItem) {
    if (dragged.folderId !== target.folder.id) {
      store.moveBookmarkToFolder(draggedId, target.folder.id);
    }
    const scope = store.getAllBookmarks().filter((b) => b.folderId === target.folder.id);
    store.reorderBookmarks(computeReorderedIds(scope, draggedId, null, bookmarkFallbackCompare));
    return;
  }

  if (target instanceof BookmarkTreeItem && target.bookmark.id === draggedId) {
    return;
  }

  const beforeId = target instanceof BookmarkTreeItem ? target.bookmark.id : null;
  // List view is a flat scope: reorder in place without ever reassigning folderId.
  const destinationFolderId =
    viewMode === 'list'
      ? dragged.folderId
      : target instanceof BookmarkTreeItem
        ? target.bookmark.folderId
        : null;

  if (destinationFolderId !== dragged.folderId) {
    store.moveBookmarkToFolder(draggedId, destinationFolderId);
  }

  const scope = store
    .getAllBookmarks()
    .filter((b) => (viewMode === 'list' ? true : b.folderId === destinationFolderId));
  store.reorderBookmarks(computeReorderedIds(scope, draggedId, beforeId, bookmarkFallbackCompare));
}

/**
 * The bookmarks a tree command should act on. When the command is invoked from a multi-selected
 * context menu, VS Code passes the clicked item plus the whole selection; if the clicked item is
 * part of that selection the action applies to every selected bookmark (folders in the selection
 * are ignored), otherwise just to the clicked item.
 */
export function resolveBookmarkTargets(
  item: BookmarkTreeItem,
  selection?: readonly TreeNode[],
): Bookmark[] {
  const selected = (selection ?? []).filter((node): node is BookmarkTreeItem => 'bookmark' in node);
  if (selected.length > 1 && selected.some((n) => n.bookmark.id === item.bookmark.id)) {
    return selected.map((n) => n.bookmark);
  }
  return [item.bookmark];
}

export async function moveToFolder(
  store: BookmarkStore,
  item: BookmarkTreeItem,
  selection?: readonly TreeNode[],
) {
  const targets = resolveBookmarkTargets(item, selection);
  const placeHolder =
    targets.length > 1
      ? `Move ${targets.length} bookmarks to...`
      : `Move "${item.bookmark.label}" to...`;
  const folderId = await pickFolder(store, placeHolder);
  if (folderId === undefined) {
    return;
  }
  store.moveBookmarksToFolder(
    targets.map((b) => b.id),
    folderId,
  );
}

/** Writes all bookmarks and folders to a JSON file the user picks via a save dialog. */
export async function exportBookmarks(store: BookmarkStore): Promise<void> {
  const data: BookmarkExportData = {
    version: 1,
    exportedAt: new Date().toISOString(),
    bookmarks: store.getAllBookmarks(),
    folders: store.getAllFolders(),
  };

  const uri = await vscode.window.showSaveDialog({
    filters: { JSON: ['json'] },
    saveLabel: 'Export Bookmarks',
    defaultUri: vscode.Uri.file('workspace-file-bookmarks.json'),
  });
  if (!uri) {
    return;
  }

  try {
    await vscode.workspace.fs.writeFile(uri, Buffer.from(JSON.stringify(data, null, 2), 'utf8'));
    vscode.window.showInformationMessage(
      `Exported ${data.bookmarks.length} bookmark(s) and ${data.folders.length} folder(s).`,
    );
  } catch {
    vscode.window.showErrorMessage('Could not write the export file.');
  }
}

const IMPORT_MERGE_PICK = 'Merge with existing bookmarks';
const IMPORT_REPLACE_PICK = 'Replace existing bookmarks';

/**
 * Reads bookmarks and folders from a JSON file the user picks via an open dialog, then either
 * merges them into the current store or (after a confirmation, since it's destructive) replaces
 * the current store outright.
 */
export async function importBookmarks(store: BookmarkStore): Promise<void> {
  const uris = await vscode.window.showOpenDialog({
    filters: { JSON: ['json'] },
    canSelectMany: false,
    openLabel: 'Import Bookmarks',
  });
  const uri = uris?.[0];
  if (!uri) {
    return;
  }

  let data: unknown;
  try {
    const bytes = await vscode.workspace.fs.readFile(uri);
    data = JSON.parse(Buffer.from(bytes).toString('utf8'));
  } catch {
    vscode.window.showErrorMessage('Could not read or parse the import file.');
    return;
  }
  if (!isBookmarkExportData(data)) {
    vscode.window.showErrorMessage('That file is not a valid Workspace File Bookmarks export.');
    return;
  }

  const mode = await vscode.window.showQuickPick([IMPORT_MERGE_PICK, IMPORT_REPLACE_PICK], {
    placeHolder: `Import ${data.bookmarks.length} bookmark(s) and ${data.folders.length} folder(s)`,
  });
  if (!mode) {
    return;
  }

  if (mode === IMPORT_REPLACE_PICK) {
    const confirm = await vscode.window.showWarningMessage(
      'Replace all existing bookmarks and folders with the imported set? This cannot be undone.',
      { modal: true },
      'Replace',
    );
    if (confirm !== 'Replace') {
      return;
    }
    store.replaceAll(data.bookmarks, data.folders);
    vscode.window.showInformationMessage(
      `Imported ${data.bookmarks.length} bookmark(s) and ${data.folders.length} folder(s).`,
    );
    return;
  }

  const { addedBookmarks, addedFolders } = store.mergeImport(data.bookmarks, data.folders);
  vscode.window.showInformationMessage(
    `Merged ${addedBookmarks} bookmark(s) and ${addedFolders} folder(s); duplicates were skipped.`,
  );
}

export async function addBookmarksToFolder(
  store: BookmarkStore,
  uri: vscode.Uri | undefined,
  uris: vscode.Uri[] | undefined,
) {
  const targets = uris && uris.length > 0 ? uris : uri ? [uri] : [];
  if (targets.length === 0) {
    return;
  }
  const placeHolder =
    targets.length > 1
      ? `Add ${targets.length} files to...`
      : `Add "${toBookmark(targets[0]).label}" to...`;
  const folderId = await pickFolder(store, placeHolder);
  if (folderId === undefined) {
    return;
  }
  for (const target of targets) {
    store.addBookmark({ ...toBookmark(target), folderId });
  }
}

export interface BookmarkQuickPickItem extends vscode.QuickPickItem {
  bookmark: Bookmark;
}

/** Opens a quick-pick listing all bookmarks, opening the selected one. */
export async function goToBookmark(store: BookmarkStore): Promise<void> {
  const bookmarks = store.getAllBookmarks();
  if (bookmarks.length === 0) {
    vscode.window.showInformationMessage('No bookmarks yet — add a bookmark first.');
    return;
  }
  const isMultiRoot = (vscode.workspace.workspaceFolders?.length ?? 0) > 1;
  const folders = store.getAllFolders();

  const items: BookmarkQuickPickItem[] = bookmarks.map((b) => ({
    label: b.label,
    description: describeBookmark(
      b,
      isMultiRoot,
      folderBreadcrumb(folders, b.folderId ?? '') || null,
    ).join(' • '),
    bookmark: b,
  }));

  const picked = await vscode.window.showQuickPick(items, {
    placeHolder: 'Go to bookmark',
  });
  if (picked) {
    await openBookmark(picked.bookmark, store);
  }
}
