import { describe, it, expect } from 'vitest';
import { evaluateWhen, collectExtensionActions, type ContextLookup } from '../extension';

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
