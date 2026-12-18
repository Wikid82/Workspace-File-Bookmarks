import { describe, it, expect } from 'vitest';
import {
  BookmarkStore,
  BookmarksTreeProvider,
  FolderGroupItem,
  BookmarkTreeItem,
  type Bookmark,
} from '../extension';
import { createFakeContext } from './fakeContext';
import { commands, workspace, ThemeIcon, Uri } from './vscode-mock';

function makeBookmark(overrides: Partial<Bookmark> = {}): Bookmark {
  const id = overrides.id ?? 'id-1';
  return {
    id,
    uri: `file:///repo/src/${id}.ts`,
    label: `${id}.ts`,
    relativePath: `src/${id}.ts`,
    workspaceFolderName: 'repo',
    folderId: null,
    createdAt: 0,
    ...overrides,
  };
}

function newProvider() {
  const context = createFakeContext();
  const store = new BookmarkStore(context as any);
  const provider = new BookmarksTreeProvider(store, context as any);
  return { store, provider };
}

describe('BookmarksTreeProvider', () => {
  it('defaults to tree view mode', () => {
    const { provider } = newProvider();
    expect(provider.getViewMode()).toBe('tree');
  });

  it('switches view mode and persists it', () => {
    const { provider } = newProvider();
    provider.setViewMode('list');
    expect(provider.getViewMode()).toBe('list');
  });

  it('getTreeItem returns the element unchanged', () => {
    const { provider } = newProvider();
    const item = new BookmarkTreeItem(makeBookmark(), ['src/a.ts']);
    expect(provider.getTreeItem(item)).toBe(item);
  });

  describe('bookmark icons', () => {
    it('uses the file icon theme, including for line bookmarks', () => {
      for (const extra of [{}, { lineStart: 3, lineEnd: 3 }]) {
        const item = new BookmarkTreeItem(makeBookmark(extra), []);
        expect(item.iconPath).toBe(ThemeIcon.File);
        expect(item.resourceUri?.toString()).toBe(makeBookmark().uri);
      }
    });

    it('keeps the warning icon for a missing file', () => {
      const item = new BookmarkTreeItem(makeBookmark(), [], true);
      expect(item.iconPath).toMatchObject({ id: 'warning' });
    });
  });

  describe('tag filter', () => {
    it('defaults to no filter', () => {
      const { provider } = newProvider();
      expect(provider.getTagFilter()).toBeNull();
    });

    it('sets and reports the active tag filter, updating the context key', () => {
      const { provider } = newProvider();
      provider.setTagFilter('auth');
      expect(provider.getTagFilter()).toBe('auth');
      expect(commands.executeCommand).toHaveBeenCalledWith(
        'setContext',
        'workspace-file-bookmarks.tagFilterActive',
        true,
      );
    });

    it('clears the filter and updates the context key', () => {
      const { provider } = newProvider();
      provider.setTagFilter('auth');
      provider.setTagFilter(null);
      expect(provider.getTagFilter()).toBeNull();
      expect(commands.executeCommand).toHaveBeenCalledWith(
        'setContext',
        'workspace-file-bookmarks.tagFilterActive',
        false,
      );
    });

    it('narrows list mode to bookmarks carrying the active tag', () => {
      const { store, provider } = newProvider();
      provider.setViewMode('list');
      store.addBookmark(makeBookmark({ id: 'tagged', tags: ['auth'] }));
      store.addBookmark(makeBookmark({ id: 'untagged' }));

      provider.setTagFilter('auth');
      const children = provider.getChildren() as BookmarkTreeItem[];

      expect(children.map((c) => c.bookmark.id)).toEqual(['tagged']);
    });

    it('narrows tree mode, including bookmarks nested in folders', () => {
      const { store, provider } = newProvider();
      const folder = store.createFolder('Backend');
      store.addBookmark(makeBookmark({ id: 'tagged', folderId: folder.id, tags: ['auth'] }));
      store.addBookmark(makeBookmark({ id: 'untagged', folderId: folder.id }));

      provider.setTagFilter('auth');
      const [folderNode] = provider.getChildren();
      const children = provider.getChildren(folderNode) as BookmarkTreeItem[];

      expect(children.map((c) => c.bookmark.id)).toEqual(['tagged']);
    });
  });

  describe('search filter', () => {
    it('defaults to no filter', () => {
      const { provider } = newProvider();
      expect(provider.getSearchFilter()).toBeNull();
    });

    it('sets and reports the active search filter, updating the context key', () => {
      const { provider } = newProvider();
      provider.setSearchFilter('auth');
      expect(provider.getSearchFilter()).toBe('auth');
      expect(commands.executeCommand).toHaveBeenCalledWith(
        'setContext',
        'workspace-file-bookmarks.searchFilterActive',
        true,
      );
    });

    it('treats an empty or blank string as clearing the filter', () => {
      const { provider } = newProvider();
      provider.setSearchFilter('auth');
      provider.setSearchFilter('   ');
      expect(provider.getSearchFilter()).toBeNull();
      expect(commands.executeCommand).toHaveBeenCalledWith(
        'setContext',
        'workspace-file-bookmarks.searchFilterActive',
        false,
      );
    });

    it('narrows list mode by label, relative path, or repo name', () => {
      const { store, provider } = newProvider();
      provider.setViewMode('list');
      store.addBookmark(makeBookmark({ id: 'match', label: 'auth-service.ts' }));
      store.addBookmark(makeBookmark({ id: 'no-match', label: 'other.ts' }));

      provider.setSearchFilter('auth');
      const children = provider.getChildren() as BookmarkTreeItem[];

      expect(children.map((c) => c.bookmark.id)).toEqual(['match']);
    });

    it('narrows tree mode, including bookmarks nested in folders', () => {
      const { store, provider } = newProvider();
      const folder = store.createFolder('Backend');
      store.addBookmark(
        makeBookmark({ id: 'match', folderId: folder.id, label: 'auth-service.ts' }),
      );
      store.addBookmark(makeBookmark({ id: 'no-match', folderId: folder.id, label: 'other.ts' }));

      provider.setSearchFilter('auth');
      const [folderNode] = provider.getChildren();
      const children = provider.getChildren(folderNode) as BookmarkTreeItem[];

      expect(children.map((c) => c.bookmark.id)).toEqual(['match']);
    });

    it('combines with an active tag filter', () => {
      const { store, provider } = newProvider();
      store.addBookmark(makeBookmark({ id: 'both', label: 'auth-service.ts', tags: ['review'] }));
      store.addBookmark(makeBookmark({ id: 'tag-only', label: 'other.ts', tags: ['review'] }));
      store.addBookmark(makeBookmark({ id: 'search-only', label: 'auth-utils.ts' }));

      provider.setTagFilter('review');
      provider.setSearchFilter('auth');
      const children = provider.getChildren() as BookmarkTreeItem[];

      expect(children.map((c) => c.bookmark.id)).toEqual(['both']);
    });
  });

  describe('list mode', () => {
    it('returns all bookmarks newest-first, ignoring folders', () => {
      const { store, provider } = newProvider();
      provider.setViewMode('list');
      store.createFolder('Backend');
      store.addBookmark(makeBookmark({ id: 'old', createdAt: 1 }));
      store.addBookmark(makeBookmark({ id: 'new', createdAt: 2 }));

      const children = provider.getChildren() as BookmarkTreeItem[];

      expect(children.map((c) => c.bookmark.id)).toEqual(['new', 'old']);
    });

    it('returns no children for any element (flat list)', () => {
      const { provider } = newProvider();
      provider.setViewMode('list');
      const item = new BookmarkTreeItem(makeBookmark(), []);

      expect(provider.getChildren(item)).toEqual([]);
    });
  });

  describe('tree mode', () => {
    it('groups bookmarks under their folder, alphabetized, and lists ungrouped ones after', () => {
      const { store, provider } = newProvider();
      const zFolder = store.createFolder('Zeta');
      const aFolder = store.createFolder('Alpha');
      store.addBookmark(makeBookmark({ id: 'grouped', folderId: aFolder.id }));
      store.addBookmark(makeBookmark({ id: 'ungrouped-old', folderId: null, createdAt: 1 }));
      store.addBookmark(makeBookmark({ id: 'ungrouped-new', folderId: null, createdAt: 2 }));

      const children = provider.getChildren();

      expect(
        children
          .filter((c): c is FolderGroupItem => c instanceof FolderGroupItem)
          .map((f) => f.folder.name),
      ).toEqual(['Alpha', 'Zeta']);
      expect(
        children
          .filter((c): c is BookmarkTreeItem => c instanceof BookmarkTreeItem)
          .map((b) => b.bookmark.id),
      ).toEqual(['ungrouped-new', 'ungrouped-old']);
      void zFolder;
    });

    it('returns the bookmarks inside a folder, newest first, when expanded', () => {
      const { store, provider } = newProvider();
      const folder = store.createFolder('Backend');
      store.addBookmark(makeBookmark({ id: 'old', folderId: folder.id, createdAt: 1 }));
      store.addBookmark(makeBookmark({ id: 'new', folderId: folder.id, createdAt: 2 }));

      const [folderNode] = provider.getChildren();
      const children = provider.getChildren(folderNode) as BookmarkTreeItem[];

      expect(children.map((c) => c.bookmark.id)).toEqual(['new', 'old']);
    });

    it('returns no children for a leaf bookmark node', () => {
      const { store, provider } = newProvider();
      store.addBookmark(makeBookmark());
      const [bookmarkNode] = provider.getChildren();

      expect(provider.getChildren(bookmarkNode)).toEqual([]);
    });

    it('includes the workspace folder name in a multi-root workspace', () => {
      const { store, provider } = newProvider();
      workspace.workspaceFolders = [
        { name: 'repo-a', uri: Uri.file('/repo-a') },
        { name: 'repo-b', uri: Uri.file('/repo-b') },
      ];
      store.addBookmark(makeBookmark());

      const [bookmarkNode] = provider.getChildren() as BookmarkTreeItem[];

      expect(bookmarkNode.description).toContain('repo');
    });

    describe('nested folders', () => {
      it('shows only root-level folders at the top level', () => {
        const { store, provider } = newProvider();
        const parent = store.createFolder('Backend');
        store.createFolder('Auth Service', parent.id);

        const children = provider.getChildren();

        expect(
          children
            .filter((c): c is FolderGroupItem => c instanceof FolderGroupItem)
            .map((f) => f.folder.name),
        ).toEqual(['Backend']);
      });

      it('lists child folders (alphabetized) before direct bookmarks when a folder is expanded', () => {
        const { store, provider } = newProvider();
        const parent = store.createFolder('Backend');
        store.createFolder('Zeta Service', parent.id);
        store.createFolder('Alpha Service', parent.id);
        store.addBookmark(makeBookmark({ id: 'direct', folderId: parent.id }));

        const [parentNode] = provider.getChildren();
        const children = provider.getChildren(parentNode);

        expect(
          children.map((c) =>
            c instanceof FolderGroupItem ? c.folder.name : (c as BookmarkTreeItem).bookmark.id,
          ),
        ).toEqual(['Alpha Service', 'Zeta Service', 'direct']);
      });

      it('recurses through multiple levels of nesting', () => {
        const { store, provider } = newProvider();
        const l1 = store.createFolder('L1');
        const l2 = store.createFolder('L2', l1.id);
        store.addBookmark(makeBookmark({ id: 'deep', folderId: l2.id }));

        const [l1Node] = provider.getChildren();
        const [l2Node] = provider.getChildren(l1Node) as FolderGroupItem[];
        const l2Children = provider.getChildren(l2Node) as BookmarkTreeItem[];

        expect(l2Node.folder.id).toBe(l2.id);
        expect(l2Children.map((c) => c.bookmark.id)).toEqual(['deep']);
      });

      it('shows a subfolder count in the description alongside the bookmark count', () => {
        const { store } = newProvider();
        const parent = store.createFolder('Backend');
        store.createFolder('Auth Service', parent.id);
        store.addBookmark(makeBookmark({ folderId: parent.id }));

        const node = new FolderGroupItem(
          parent,
          [makeBookmark({ folderId: parent.id })],
          [{ id: 'child', name: 'Auth Service', createdAt: 0, parentId: parent.id }],
        );

        expect(node.description).toBe('1 • 1 subfolder');
      });

      it('marks stale bookmarks with a warning icon and "missing" description in list and tree views', () => {
        const { store, provider } = newProvider();
        store.addBookmark(makeBookmark({ id: 'a', uri: 'file:///repo/a.ts' }));
        store.addBookmark(makeBookmark({ id: 'b', uri: 'file:///repo/b.ts' }));
        store.markStale('a');

        for (const mode of ['tree', 'list'] as const) {
          provider.setViewMode(mode);
          const items = provider.getChildren() as BookmarkTreeItem[];
          const stale = items.find((i) => i.bookmark.id === 'a') as BookmarkTreeItem;
          const fresh = items.find((i) => i.bookmark.id === 'b') as BookmarkTreeItem;
          expect(stale.stale).toBe(true);
          expect(stale.description).toMatch(/^missing/);
          expect(stale.iconPath).toMatchObject({ id: 'warning' });
          expect(stale.tooltip).toContain('no longer exists');
          expect(fresh.stale).toBe(false);
          expect(fresh.iconPath).toMatchObject({ id: 'file' });
        }
      });

      it('uses the default folder icon when no icon or color is set', () => {
        const node = new FolderGroupItem({ id: 'f', name: 'Backend', createdAt: 0 }, []);

        expect(node.iconPath).toMatchObject({ id: 'folder', color: undefined });
      });

      it('applies a custom icon and theme color to the folder', () => {
        const node = new FolderGroupItem(
          { id: 'f', name: 'Backend', createdAt: 0, icon: 'server', color: 'charts.red' },
          [],
        );

        expect(node.iconPath).toMatchObject({ id: 'server', color: { id: 'charts.red' } });
      });

      it('uses the plural "subfolders" when there is more than one', () => {
        const parent = { id: 'p', name: 'Backend', createdAt: 0, parentId: null };
        const node = new FolderGroupItem(
          parent,
          [],
          [
            { id: 'c1', name: 'A', createdAt: 0, parentId: 'p' },
            { id: 'c2', name: 'B', createdAt: 0, parentId: 'p' },
          ],
        );

        expect(node.description).toBe('0 • 2 subfolders');
      });

      it('shows a breadcrumb path for a nested folder in list mode', () => {
        const { store, provider } = newProvider();
        provider.setViewMode('list');
        const parent = store.createFolder('Backend');
        const child = store.createFolder('Auth Service', parent.id);
        store.addBookmark(makeBookmark({ folderId: child.id }));

        const [bookmarkNode] = provider.getChildren() as BookmarkTreeItem[];

        expect(bookmarkNode.description).toContain('Backend › Auth Service');
      });
    });
  });
});
