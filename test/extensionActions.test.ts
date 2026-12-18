import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  evaluateWhen,
  collectExtensionActions,
  listExtensionActions,
  showExtensionActions,
  BookmarkTreeItem,
  type ContextLookup,
} from '../extension';
import { commands, extensions, window, workspace, Uri } from './vscode-mock';

const known: Record<string, unknown> = {
  resourceLangId: 'shellscript',
  isWorkspaceTrusted: true,
};
const lookup: ContextLookup = (key) => (key in known ? { value: known[key] } : undefined);

function fake(name: string, contributes: object, displayName = name.toUpperCase()) {
  return { id: `pub.${name}`, packageJSON: { name, displayName, contributes } };
}

const run = { command: 'a.run', title: 'Run' };
const collect = (...extensions: ReturnType<typeof fake>[]) =>
  collectExtensionActions(extensions, 'pub.own', lookup);
const row = { command: 'a.run', title: 'Run', extensionName: 'A' };

describe('evaluateWhen', () => {
  it.each([
    [undefined, true],
    ['resourceLangId == shellscript && isWorkspaceTrusted', true],
    ["resourceLangId == 'python' || (isWorkspaceTrusted && !false)", true],
    ['resourceLangId =~ /^(shell|bat)/', true],
    ['resourceLangId != shellscript', false],
    ['mystery', undefined],
    ['!mystery', undefined],
    ['mystery != x', undefined],
    ['mystery && false', false],
    ['mystery || true', true],
    ['resourceLangId === shellscript', true],
    ['resourceLangId !== shellscript', false],
    ['resource in some.list', undefined],
    ['resource not in some.list', undefined],
    ['(resourceLangId ==', undefined],
    ['resourceLangId =~ /(/', undefined],
  ])('evaluates %s', (clause, expected) => {
    expect(evaluateWhen(clause, lookup)).toBe(expected);
  });
});

describe('collectExtensionActions', () => {
  it('lists a matching entry with its extension name', () => {
    const a = fake('a', {
      commands: [run],
      menus: {
        'explorer/context': [{ command: 'a.run', when: 'resourceLangId == shellscript' }],
      },
    });
    expect(collect(a)).toEqual([row]);
  });

  it('excludes this extension', () => {
    const own = fake('own', {
      commands: [run],
      menus: { 'explorer/context': [{ command: 'a.run' }] },
    });
    expect(collect(own)).toEqual([]);
  });

  it('hides an entry whose command is not enabled', () => {
    const a = fake('a', {
      commands: [{ ...run, enablement: 'mystery' }],
      menus: { 'explorer/context': [{ command: 'a.run' }] },
    });
    expect(collect(a)).toEqual([]);
  });

  it('expands submenus and survives one that contains itself', () => {
    const a = fake('a', {
      commands: [{ command: 'a.run', title: { value: 'Run' } }],
      submenus: [{ id: 'a.tools', label: 'Tools' }],
      menus: {
        'explorer/context': [{ submenu: 'a.tools' }],
        'a.tools': [{ command: 'a.run' }, { submenu: 'a.tools' }],
      },
    });
    expect(collect(a)).toEqual([{ ...row, title: 'Tools: Run' }]);
  });

  it('applies a submenu rule to its entries', () => {
    const a = fake('a', {
      commands: [run],
      submenus: [{ id: 'a.tools', label: 'Tools' }],
      menus: {
        'explorer/context': [{ submenu: 'a.tools', when: 'mystery' }],
        'a.tools': [{ command: 'a.run' }],
      },
    });
    expect(collect(a)).toEqual([]);
  });

  it('skips undeclared commands and lists a repeated one once', () => {
    const a = fake('a', {
      commands: [run],
      menus: {
        'explorer/context': [{ command: 'a.ghost' }, { command: 'a.run' }, { command: 'a.run' }],
      },
    });
    expect(collect(a)).toEqual([row]);
  });

  it('hides only the entry with a broken rule', () => {
    const a = fake('a', {
      commands: [run, { command: 'a.broken', title: 'Broken' }],
      menus: { 'explorer/context': [{ command: 'a.broken', when: '&& (' }, { command: 'a.run' }] },
    });
    expect(collect(a)).toEqual([row]);
  });

  const entry = { 'explorer/context': [{ command: 'b.run' }] };
  const declared = [{ command: 'b.run', title: 'Run' }];

  it.each([
    ['a menu that is not a list', { commands: declared, menus: { 'explorer/context': {} } }],
    ['null menus', { commands: declared, menus: null }],
    ['a null menu item', { commands: declared, menus: { 'explorer/context': [null] } }],
    [
      'a rule that is not text',
      { commands: declared, menus: { 'explorer/context': [{ command: 'b.run', when: 1 }] } },
    ],
    ['a command without a title', { commands: [{ command: 'b.run' }], menus: entry }],
    ['submenus that are not a list', { commands: declared, submenus: {}, menus: entry }],
    ['a null command', { commands: [null] }],
  ])('survives another extension with %s', (_name, contributes) => {
    const a = fake('a', { commands: [run], menus: { 'explorer/context': [{ command: 'a.run' }] } });
    expect(collect(fake('b', contributes), a)).toContainEqual(row);
  });

  it('survives a display name that is not text', () => {
    const a = fake('a', { commands: [run], menus: { 'explorer/context': [{ command: 'a.run' }] } });
    const b = fake('b', { commands: declared, menus: entry }, 5 as unknown as string);
    expect(collect(b, a).map((x) => x.extensionName)).toEqual(['A', 'b']);
  });

  it('sorts by extension name and ignores extensions without menus', () => {
    const b = fake('b', {
      commands: [{ command: 'b.run', title: 'Run' }],
      menus: { 'explorer/context': [{ command: 'b.run' }] },
    });
    const a = fake('a', { commands: [run], menus: { 'explorer/context': [{ command: 'a.run' }] } });
    const none = { id: 'pub.none', packageJSON: { name: 'none' } };
    expect(collect(b, none as ReturnType<typeof fake>, a).map((x) => x.extensionName)).toEqual([
      'A',
      'B',
    ]);
  });
});

describe('Extension Actions on a bookmark', () => {
  const uri = Uri.parse('file:///repo/src/a.sh');
  const item = new BookmarkTreeItem(
    {
      id: '1',
      uri: uri.toString(),
      label: 'a.sh',
      relativePath: 'src/a.sh',
      workspaceFolderName: 'repo',
      folderId: null,
      createdAt: 0,
    },
    [],
  );

  function install(...when: Array<string | undefined>) {
    extensions.all = when.map((clause, i) =>
      fake(`x${i}`, {
        commands: [{ command: `x${i}.run`, title: 'Run' }],
        menus: { 'explorer/context': [{ command: `x${i}.run`, when: clause }] },
      }),
    );
  }

  const listed = async () => (await listExtensionActions(uri as any)).map((a) => a.command);

  beforeEach(() => {
    install(undefined);
    workspace.fs.stat.mockResolvedValue({});
    workspace.openTextDocument.mockResolvedValue({ languageId: 'shellscript' });
    workspace.getConfiguration.mockReturnValue({ get: (key: string) => key === 'x.enabled' });
    window.showQuickPick.mockImplementation(async (rows: unknown[]) => rows[0]);
    commands.executeCommand.mockReset();
  });

  it('runs the picked action the way the Explorer does', async () => {
    await showExtensionActions(item);
    expect(window.showQuickPick).toHaveBeenCalledWith(
      [expect.objectContaining({ label: 'Run', description: 'X0' })],
      expect.anything(),
    );
    expect(commands.executeCommand).toHaveBeenCalledWith('x0.run', uri, [uri]);
  });

  it('does nothing when the picker is dismissed', async () => {
    window.showQuickPick.mockResolvedValue(undefined);
    await showExtensionActions(item);
    expect(commands.executeCommand).not.toHaveBeenCalled();
  });

  it('says so when the file no longer exists', async () => {
    workspace.fs.stat.mockRejectedValue(new Error('gone'));
    await showExtensionActions(item);
    expect(window.showInformationMessage).toHaveBeenCalledWith('"a.sh" no longer exists.');
    expect(window.showQuickPick).not.toHaveBeenCalled();
  });

  it('says so when nothing applies', async () => {
    extensions.all = [];
    await showExtensionActions(item);
    expect(window.showInformationMessage).toHaveBeenCalledWith('No extension actions for "a.sh".');
    expect(window.showQuickPick).not.toHaveBeenCalled();
  });

  it('names the action that failed', async () => {
    commands.executeCommand.mockRejectedValue(new Error('boom'));
    await showExtensionActions(item);
    expect(window.showErrorMessage).toHaveBeenCalledWith('Could not run "Run": boom');
  });

  it('knows the file, settings, trust and desktop facts', async () => {
    install(
      'resourceExtname == .sh && resourceFilename == a.sh && resourceScheme == file',
      'resourceDirname == /repo/src && resourcePath == /repo/src/a.sh',
      'config.x.enabled && isWorkspaceTrusted && shellExecutionSupported',
      'explorerViewletVisible && resourceSet && !explorerResourceIsFolder && !listMultiSelection',
      "!isWeb && !virtualWorkspace && !explorerResourceIsRoot && remoteName == ''",
      'resource =~ /a\\.sh$/ && (isLinux || isMac || isWindows)',
    );
    expect(await listed()).toHaveLength(6);
    expect(vi.mocked(workspace.getConfiguration)).toHaveBeenCalledWith(undefined, uri);
  });

  it('still lists language-independent actions for a file it cannot open', async () => {
    workspace.openTextDocument.mockRejectedValue(new Error('binary'));
    install(undefined, 'resourceLangId == shellscript');
    expect(await listed()).toEqual(['x0.run']);
  });
});
