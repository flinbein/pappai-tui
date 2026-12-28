import assert from 'node:assert/strict';
import test from 'node:test';
import { testScreen } from '../src/testing.mjs';
import { Ui, theme } from '../src/ui.mjs';

const sizes = [{width: 120, height: 36}, {width: 70, height: 24}];
async function screen(t, size, build) {
  const s = await testScreen(size);
  t.after(() => s.close());
  const ui = new Ui(s.renderer), page = ui.scrollbox(s.renderer.root);
  ui.scroll = page;
  build(ui, page);
  await s.frame();
  return {...s, ui, page};
}

for (const size of sizes) {
  const at = `${size.width}×${size.height}`;

  test(`a click on the frame of an input focuses it (${at})`, async t => {
    let value = '';
    const s = await screen(t, size, (ui, p) => { ui.input(p, {key: 'a', label: 'First'}); ui.input(p, {key: 'b', label: 'Second', onInput: v => { value = v; }}); });
    await s.click('Second', 30, 2);
    assert.equal(s.ui.focused().key, 'b');
    await s.type('hello');
    assert.equal(value, 'hello');
  });

  test(`Tab goes around in both directions (${at})`, async t => {
    const s = await screen(t, size, (ui, p) => { ui.input(p, {key: 'a'}); ui.checkbox(p, {key: 'b', label: 'B'}); ui.button(p, {key: 'c', label: 'C'}); });
    const seen = [];
    for (const [k, m] of [['tab'], ['tab'], ['tab'], ['tab'], ['tab', {shift: true}], ['tab', {shift: true}]]) { await s.key(k, m); seen.push(s.ui.focused().key); }
    assert.deepEqual(seen, ['a', 'b', 'c', 'a', 'c', 'b']);
  });

  test(`a dropdown takes the mouse and the keys (${at})`, async t => {
    const picked = [];
    const options = ['one', 'two', 'three'].map(v => ({name: `Item ${v}`, value: v}));
    const s = await screen(t, size, (ui, p) => ui.dropdown(p, {key: 'd', label: 'Pick', value: 'one', options, onChange: v => picked.push(v)}));
    await s.click('Item one');
    await s.click('Item three');
    assert.deepEqual(picked, ['three']);
    assert.equal(s.ui.focused().key, 'd');
    assert.match(await s.frame(), /Item three/);
    await s.key('enter'); await s.key('up'); await s.key('enter');
    assert.deepEqual(picked, ['three', 'two']);
    assert.match(await s.key('space'), /Item one/);
    assert.doesNotMatch(await s.key('escape'), /Item one/);
    assert.deepEqual(picked, ['three', 'two']);
    assert.equal(s.ui.focused().key, 'd');
  });

  test(`a secret is never shown (${at})`, async t => {
    let value;
    const s = await screen(t, size, (ui, p) => { ui.secret(p, {key: 's', label: 'Key', set: true, onInput: v => { value = v; }}); ui.input(p, {key: 'x'}); });
    assert.match(await s.frame(), /•••••• set, type to replace/);
    await s.click('Key', 10, 2);
    const frames = [await s.type('abc'), await s.paste('  tok en\n')];
    assert.equal(value, 'abctok en');
    for (const f of frames) { assert.doesNotMatch(f, /abc|tok|en\b/); assert.doesNotMatch(f, /type to replace/); }
    assert.match(frames[1], /•{9}/);
    await s.key('backspace');
    assert.equal(value, 'abctok e');
    await s.type(' z');
    assert.equal(value, 'abctok e z');
    await s.key('u', {ctrl: true});
    assert.equal(value, '');
    assert.match(await s.frame(), /set, type to replace/);
    await s.paste('k'.repeat(5000));
    assert.equal(value.length, 5000);
    assert.match(await s.frame(), /5000 characters/);
  });

  test(`an error stands under its field until the field changes (${at})`, async t => {
    const s = await screen(t, size, (ui, p) => { ui.input(p, {key: 'a', label: 'First', hint: 'Hint A'}); ui.input(p, {key: 'b', label: 'Second'}); ui.dropdown(p, {key: 'c', label: 'Third', options: [], value: null}); });
    s.ui.setError('a', 'Wrong A'); s.ui.setError('b', 'Wrong B');
    const f = await s.frame();
    assert.doesNotMatch(f, /Hint A/);
    const [a, b, second, third] = await Promise.all(['Wrong A', 'Wrong B', 'Second', 'Third'].map(x => s.at(x)));
    assert.ok(a.y < second.y && second.y < b.y && b.y < third.y);
    const [r, g] = await s.color('Wrong A');
    assert.ok(r > 200 && g < 130);
    await s.click('First', 5, 2); await s.type('x');
    assert.match(await s.frame(), /Hint A/);
    s.ui.setError('b', null);
    assert.doesNotMatch(await s.frame(), /Wrong/);
  });

  test(`a field that gets the focus is scrolled into view with its error (${at})`, async t => {
    const s = await screen(t, size, (ui, p) => { for (let i = 0; i < 40; i++) ui.input(p, {key: `f${i}`, label: `Field ${i}.`}); });
    assert.doesNotMatch(await s.frame(), /Field 35\./);
    s.ui.setError('f35', 'Wrong 35');
    s.ui.focusKey('f35');
    assert.match(await s.frame(), /Wrong 35/);
    s.ui.focusKey('f0');
    assert.match(await s.frame(), /Field 0\./);
  });
}

test('errors and the text cursor survive building the page again', async t => {
  let value = 'abcd', page;
  const build = (ui, p) => { page = p; ui.input(p, {key: 'a', label: 'First', value, onInput: v => { value = v; }}); };
  const s = await screen(t, sizes[0], build);
  s.ui.focusKey('a');
  await s.key('left'); await s.key('left');
  s.ui.setError('a', 'Wrong');
  s.ui.rebuild(() => { s.ui.clear(page); build(s.ui, page); });
  assert.match(await s.frame(), /Wrong/);
  await s.type('X');
  assert.equal(value, 'abXcd');
});

test('a checkbox can be set from outside without a change event', async t => {
  let box, changes = 0;
  const s = await screen(t, sizes[0], (ui, p) => { box = ui.checkbox(p, {key: 'a', label: 'Box', value: false, onChange: () => changes++}); });
  box.set(true);
  assert.match(await s.frame(), /\[✓\] Box/);
  await s.click('Box');
  assert.match(await s.frame(), /\[ \] Box/);
  assert.equal(changes, 1);
});

test('a checkbox has a tag beside its label and its detail below, cut after three lines', async t => {
  const detail = 'first words of a long description '.repeat(20) + 'END';
  const s = await screen(t, sizes[1], (ui, p) => { for (let i = 0; i < 40; i++) ui.checkbox(p, {key: `t${i}`, label: `tool_${i}`, tag: {text: 'destructive', fg: theme.err}, detail, value: true}); });
  const whole = f => {
    const lines = f.split('\n'), at = lines.flatMap((l, i) => (/\[✓\]/.test(l) ? [i] : []));
    assert.ok(at.length > 3, f);
    for (const i of at.slice(0, -1)) {
      assert.match(lines[i], /\[✓\] tool_\d+  destructive/, f);
      assert.match(lines[i + 1], / {4}first words/, f);
      assert.match(lines[i + 3], /…/, f);
      assert.match(lines[i + 4] ?? '[✓]', /\[✓\]/, f);
    }
    assert.doesNotMatch(f, /END/);
  };
  whole(await s.frame());
  assert.deepEqual((await s.color('destructive')).slice(0, 3), [0xf8, 0x51, 0x49]);
  whole(await s.wheel('first words', 'down', 7));
  assert.doesNotMatch(await s.frame(), /tool_0 /);
  whole(await s.resize(100, 30));
  whole(await s.resize(60, 24));
  whole(await s.wheel('first words', 'up', 3));
});

test('a short detail takes the lines that it needs', async t => {
  const s = await screen(t, sizes[0], (ui, p) => { ui.checkbox(p, {key: 'a', label: 'One', detail: 'short', value: false}); ui.checkbox(p, {key: 'b', label: 'Two', value: false}); });
  assert.equal((await s.at('Two')).y - (await s.at('One')).y, 2);
});

test('a disabled checkbox shows its value and takes no focus, click or key', async t => {
  const changes = [];
  const s = await screen(t, sizes[0], (ui, p) => { ui.input(p, {key: 'x'}); ui.checkbox(p, {key: 'a', label: 'Fixed', detail: 'why', value: true, disabled: true, onChange: v => changes.push(v)}); ui.button(p, {key: 'c', label: 'C'}); });
  assert.match(await s.click('Fixed'), /\[✓\] Fixed/);
  assert.deepEqual(changes, []);
  s.ui.focusKey('x');
  await s.key('tab');
  assert.equal(s.ui.focused().key, 'c');
});

test('a click does not scroll the page, also on a control at its edge; Tab does', async t => {
  const s = await screen(t, sizes[1], (ui, p) => { for (let i = 0; i < 30; i++) ui.checkbox(p, {key: `t${i}`, label: `tool_${i} `, detail: 'many words '.repeat(40), value: true}); });
  const top = () => s.page.scrollTop;
  await s.wheel('tool_1 ', 'down', 2);
  for (const nth of [0, 5]) {
    const before = top();
    await s.click(nth ? 'tool_6 ' : 'many words');
    assert.equal(top(), before);
  }
  assert.equal(s.ui.focused().key, 't6');
  const before = top();
  await s.key('tab');
  assert.ok(top() > before);
});

test('the focus scrolls the page only to a control that is not wholly in view', async t => {
  const s = await screen(t, sizes[1], (ui, p) => { for (let i = 0; i < 60; i++) ui.checkbox(p, {key: `t${i}`, label: `tool_${i} `, value: true}); });
  s.ui.focusKey('t0'); await s.frame();
  const seen = [];
  for (let i = 1; i < 30; i++) { await s.key('tab'); seen.push(s.page.scrollTop); }
  const height = s.page.viewport.height, still = seen.filter(y => y === 0).length;
  assert.equal(still, height - 1, `the first and the last line in view need no scroll: ${seen}`);
  // Back up: the page stays until the top line is passed.
  const top = s.page.scrollTop, first = top;
  for (let i = 28; i >= first; i--) { await s.key('tab', {shift: true}); assert.equal(s.page.scrollTop, top, `t${i}`); }
  await s.key('tab', {shift: true});
  assert.ok(s.page.scrollTop < top);
});

test('PgDn and PgUp scroll a page that has nothing to focus', async t => {
  const s = await screen(t, sizes[1], (ui, p) => { ui.input(p, {key: 'x'}); for (let i = 0; i < 60; i++) ui.checkbox(p, {key: `t${i}`, label: `tool_${i} `, value: true, disabled: true}); });
  s.ui.focusKey('x');
  assert.match(await s.frame(), /tool_0 /);
  const f = await s.key('pagedown');
  assert.doesNotMatch(f, /tool_0 /); assert.match(f, /tool_22 /);
  assert.match(await s.key('pageup'), /tool_0 /);
  assert.equal(s.ui.focused().key, 'x');
});

test('fields stand close in a column and share the width in a row', async t => {
  const s = await screen(t, sizes[0], (ui, p) => { ui.input(p, {key: 'a', label: 'First'}); const r = ui.row(p); ui.input(r, {key: 'b', label: 'Second'}); ui.input(r, {key: 'c', label: 'Third'}); });
  const [a, b, c] = await Promise.all(['First', 'Second', 'Third'].map(x => s.at(x)));
  assert.equal(b.y - a.y, 5);
  assert.equal(c.y, b.y);
  assert.ok(c.x > 50);
});

test('a pasted secret keeps its lines, the way a terminal sends them', async t => {
  let value;
  const s = await screen(t, sizes[0], (ui, p) => ui.secret(p, {key: 's', onInput: v => { value = v; }}));
  s.ui.focusKey('s');
  await s.paste('BEGIN\rabc\r\ndef\r');
  assert.equal(value, 'BEGIN\nabc\ndef');
});

test('a long value is not cut', async t => {
  let value;
  const s = await screen(t, sizes[0], (ui, p) => ui.input(p, {key: 'a', onInput: v => { value = v; }}));
  s.ui.focusKey('a');
  await s.paste('v'.repeat(30_000));
  assert.equal(value.length, 30_000);
});

test('controls that come later go before the last ones of the screen', async t => {
  const s = await screen(t, sizes[0], (ui, p) => { ui.input(p, {key: 'a'}); ui.button(p, {key: 'end', label: 'End'}); ui.tail = 1; });
  const late = s.ui.box(s.page);
  s.ui.button(late, {key: 'late', label: 'Late'});
  assert.deepEqual(s.ui.ring.map(e => e.key), ['a', 'late', 'end']);
  s.ui.clear(late);
  assert.deepEqual(s.ui.ring.map(e => e.key), ['a', 'end']);
});

const NODES = [{id: '~', name: 'Workspace', type: 'team', children: [{id: 'T', name: 'Tools', type: 'team', children: [{id: 'GH', name: 'github', type: 'app', note: 'issues'}, {id: 'WEB', name: 'web', type: 'app'}]}, {id: 'U', name: 'ann', type: 'user'}]}];
const apps = n => n.type === 'app';

for (const size of sizes) test(`a node is typed or chosen in a tree (${size.width}×${size.height})`, async t => {
  const values = [];
  const s = await screen(t, size, (ui, p) => ui.lookup(p, {key: 'n', label: 'APP', hint: 'Its ID', onInput: v => values.push(v), browse: async () => ({title: 'Choose an APP', roots: NODES, allow: apps}),
    describe: v => ({GH: {text: 'github'}, U: {text: 'ann is a user', kind: 'warn'}})[v] ?? {text: 'Unknown', kind: 'err'}}));
  assert.match(await s.frame(), /Its ID/);
  s.ui.focusKey('n');
  assert.match(await s.type('U'), /ann is a user/);
  await s.key('tab');
  await s.key('enter');
  let f = await s.frame();
  assert.match(f, /Choose an APP/); assert.match(f, /▸ Tools/);
  // Enter on what may not be chosen opens it.
  await s.key('up');
  f = await s.key('enter');
  assert.match(f, /github {2}issues/);
  await s.key('down'); await s.key('enter');
  assert.deepEqual([values, s.ui.focused().key], [['U', 'GH'], 'n']);
  assert.doesNotMatch(await s.frame(), /Choose an APP/);
  // It opens on what is chosen; the search finds by name, ID and note.
  await s.key('tab'); await s.key('enter');
  assert.match(await s.frame(), /Workspace \/ Tools \/ github/);
  f = await s.type('web');
  assert.match(f, /web/); assert.doesNotMatch(f, /github {2}issues/);
  await s.key('enter');
  assert.equal(values.at(-1), 'WEB');
  await s.key('tab'); await s.key('enter'); await s.key('escape');
  assert.deepEqual([values.length, s.ui.overlay, s.ui.focused().key], [3, null, 'n']);
});

test('a folder is read when it is opened, and one that cannot be read says why', async t => {
  const values = [], asked = [], folder = path => ({id: path, name: path.split('/').at(-1) || '/', lazy: true});
  const load = async n => { asked.push(n.id); if (n.id === '/w/closed') throw new Error('No access'); return n.id === '/w' ? [folder('/w/closed'), folder('/w/open')] : []; };
  const s = await screen(t, sizes[0], (ui, p) => ui.lookup(p, {key: 'f', label: 'Folder', onInput: v => values.push(v), browse: () => ({roots: [folder('/w')], load})}));
  await s.click('…');
  assert.deepEqual(asked, []);
  await s.key('right'); await s.key('down');
  assert.match(await s.key('right'), /No access/);
  await s.key('down'); await s.key('right');
  assert.doesNotMatch(await s.frame(), /▸ open/);
  await s.click('open', 1);
  assert.deepEqual([asked, values], [['/w', '/w/closed', '/w/open'], ['/w/open']]);
});

test('a tree that comes after its page was left does not open', async t => {
  const gate = Promise.withResolvers();
  const s = await screen(t, sizes[0], (ui, p) => ui.lookup(p, {key: 'f', label: 'Folder', browse: () => gate.promise}));
  await s.click('…');
  s.ui.clear(s.page);
  gate.resolve({roots: NODES});
  await s.frame();
  assert.equal(s.ui.overlay, null);
});
