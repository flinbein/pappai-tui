import assert from 'node:assert/strict';
import test from 'node:test';
import { openShell } from '../src/shell.mjs';
import { testScreen } from '../src/testing.mjs';

async function world(t, size, extra = {}) {
  const s = await testScreen(size);
  t.after(() => s.close());
  const log = [], state = {name: '', badge: null};
  let saved = '';
  const shell = openShell(s.renderer, {
    title: ['Thing', 'setup'],
    pages: [
      {id: 'one', title: 'First', hint: 'About the first', render: (ui, p) => { ui.input(p, {key: 'name', label: 'Name', value: state.name, onInput: v => { state.name = v; }}); ui.input(p, {key: 'other', label: 'Other'}); }},
      {id: 'two', title: 'Second', hint: 'About the second', badge: () => state.badge, render: (ui, p, {wide}) => { ui.text(p, wide ? 'wide page' : 'narrow page'); for (let i = 0; i < 40; i++) ui.checkbox(p, {key: `c${i}`, label: `Box ${i}.`}); }},
    ],
    isDirty: () => state.name !== saved,
    onSave: async () => { log.push('save'); saved = state.name; },
    onDiscard: () => { log.push('discard'); state.name = saved; },
    onExit: () => log.push('exit'),
    ...extra,
  });
  await s.frame();
  return {...s, shell, log, state};
}
const ctrl = {ctrl: true};

test('the navigation is a sidebar when wide and tabs when narrow; a resize keeps the page, the focus and the text', async t => {
  const w = await world(t);
  let f = await w.frame();
  assert.match(f, /Thing {2}› {2}setup.*✓ saved/);
  assert.notEqual((await w.at('First')).y, (await w.at('Second')).y);
  assert.equal(w.shell.ui.focused().key, 'name');
  await w.type('hello');
  f = await w.resize(70, 24);
  assert.equal((await w.at('First')).y, (await w.at('Second')).y);
  assert.match(f, /hello/);
  assert.match(f, /● unsaved/);
  assert.equal(w.shell.ui.focused().key, 'name');
  await w.type('!');
  assert.equal(w.state.name, 'hello!');
  await w.click('Second');
  assert.match(await w.frame(), /narrow page/);
  assert.match(await w.resize(120, 36), /wide page/);
  w.shell.go('one', 'other');
  await w.frame();
  assert.equal(w.shell.ui.focused().key, 'other');
});

test('Ctrl+S saves once while a save is running, and tells why it failed', async t => {
  let release, calls = 0;
  const w = await world(t, undefined, {onSave: () => { calls++; return new Promise((_, no) => { release = no; }); }});
  await w.type('x');
  await w.key('s', ctrl); await w.key('s', ctrl);
  await w.click('Save  ^S');
  assert.equal(calls, 1);
  release(new Error('The server is away'));
  assert.match(await w.frame(), /The server is away/);
  await w.key('s', ctrl);
  assert.equal(calls, 2);
});

test('nothing can be edited while a save is running, and the focus comes back', async t => {
  let release;
  const w = await world(t, undefined, {onSave: () => new Promise(r => { release = r; })});
  await w.type('x');
  await w.key('s', ctrl);
  await w.resize(118, 36);
  await w.type('lost'); await w.paste('lost'); await w.click('Second');
  assert.equal(w.state.name, 'x');
  assert.match(await w.frame(), /About the first/);
  release();
  await w.frame();
  await w.type('y');
  assert.equal(w.state.name, 'xy');
});

test('a question of a save that is called off gives the focus back', async t => {
  const w = await world(t, undefined, {onSave: async () => { await w.shell.ask('Really?', [{label: 'Yes', value: 1}]); }});
  await w.type('x'); await w.key('s', ctrl); await w.key('escape');
  await w.type('y');
  assert.equal(w.state.name, 'xy');
});

test('Discard gives the saved text back', async t => {
  const w = await world(t);
  await w.type('abc');
  await w.click('Discard');
  assert.deepEqual(w.log, ['discard']);
  assert.match(await w.frame(), /✓ saved/);
  assert.doesNotMatch(await w.frame(), /abc/);
});

test('Ctrl+C leaves at once when everything is saved', async t => {
  const w = await world(t);
  await w.key('c', ctrl);
  assert.deepEqual(w.log, ['exit']);
});

test('Ctrl+C asks for a second one when there are changes, and any other key calls it off', async t => {
  const w = await world(t);
  await w.type('x');
  assert.match(await w.key('c', ctrl), /Unsaved changes\. Press Ctrl\+C again to quit\./);
  assert.doesNotMatch(await w.type('y'), /Unsaved changes/);
  await w.key('c', ctrl);
  assert.deepEqual(w.log, []);
  await w.key('c', ctrl);
  assert.deepEqual(w.log, ['exit']);
});

test('a question is answered with a button, the keys or Esc, and outlives a resize', async t => {
  const w = await world(t);
  const options = [{label: 'Load theirs', value: 'load'}, {label: 'Overwrite', value: 'over', kind: 'danger'}];
  let answer = w.shell.ask('Changed elsewhere.', options);
  assert.match(await w.frame(), /Changed elsewhere\./);
  await w.click('Overwrite');
  assert.equal(await answer, 'over');
  assert.equal(w.shell.ui.focused().key, 'name');
  answer = w.shell.ask('Changed elsewhere.', options);
  await w.key('tab');
  assert.match(await w.resize(70, 24), /Changed elsewhere\./);
  await w.type('q');
  await w.key('enter');
  assert.equal(await answer, 'over');
  answer = w.shell.ask('Changed elsewhere.', options);
  assert.doesNotMatch(await w.key('escape'), /Changed elsewhere/);
  assert.equal(await answer, null);
  assert.equal(w.state.name, '');
});

test('a window that is too small says so and gives the form back', async t => {
  const w = await world(t);
  await w.type('kept');
  let f = await w.resize(40, 10);
  assert.match(f, /The window is too small/);
  assert.doesNotMatch(f, /Name/);
  f = await w.resize(120, 36);
  assert.match(f, /kept/);
  assert.equal(w.shell.ui.focused().key, 'name');
});

test('building the page again or moving the mouse does not scroll it back', async t => {
  const w = await world(t);
  w.shell.go('two', 'c0');
  await w.frame();
  w.shell.ui.scroll.scrollTo(20);
  assert.match(await w.frame(), /Box 30\./);
  const p = await w.at('Box 30.');
  w.shell.ui.paintFocus();
  assert.deepEqual(await w.at('Box 30.'), p);
  w.shell.refresh();
  assert.deepEqual(await w.at('Box 30.'), p);
  w.shell.refresh('c0');
  assert.match(await w.frame(), /Box 0\./);
});

test('a control that was in view stays in view when the page grows above it', async t => {
  let extra = 0, w;
  w = await world(t, undefined, {pages: [{id: 'p', title: 'P', render: (ui, p) => {
    for (let i = 0; i < extra; i++) ui.input(p, {key: `x${i}`, label: 'New'});
    for (let i = 0; i < 90; i++) ui.checkbox(p, {key: `c${i}`, label: `Box ${i}.`, onChange: () => { extra = 5; w.shell.refresh(); }});
  }}]});
  w.shell.ui.focusKey('c60');
  await w.frame();
  await w.key('space');
  assert.match(await w.frame(), /Box 60\./);
});

test('badges and long messages are shown whole', async t => {
  const w = await world(t, {width: 70, height: 24});
  w.state.badge = 'err';
  w.shell.refresh();
  assert.match(await w.frame(), /Second ●/);
  w.shell.note('A long message about what the server said that does not fit into one line END', 'err');
  assert.match(await w.frame(), /END/);
  const work = w.shell.busy('Testing…', new Promise(r => setTimeout(r, 30, 7)));
  assert.match(await w.frame(), /Testing…/);
  assert.equal(await work, 7);
  assert.doesNotMatch(await w.frame(), /Testing…/);
});

for (const [what, act] of [['a click', w => w.click('Other', 5, 2)], ['a paste', w => w.paste('z')], ['another page', w => w.click('Second')]])
  test(`${what} calls the quitting off`, async t => {
    const w = await world(t);
    await w.type('x');
    await w.key('c', ctrl);
    await act(w);
    assert.doesNotMatch(await w.frame(), /again to quit/);
    await w.key('c', ctrl);
    assert.deepEqual(w.log, []);
    assert.match(await w.frame(), /again to quit/);
  });

test('Ctrl works in another layout: the terminal names the key by its place', async t => {
  const w = await world(t);
  await w.type('x');
  const press = async code => { w.renderer.stdin.emit('data', Buffer.from(`\x1b[${code};5u`)); await w.frame(); };
  await press('1099::115');
  assert.deepEqual(w.log, ['save']);
  await press('1089::99');
  assert.deepEqual(w.log, ['save', 'exit']);
});

test('the form stays held when a question of a save is answered', async t => {
  let release;
  const w = await world(t, undefined, {onSave: async () => { await w.shell.ask('Really?', [{label: 'Yes', value: 1}]); await new Promise(r => { release = r; }); }});
  await w.type('x'); await w.key('s', ctrl); await w.key('enter');
  await w.click('Name', 5, 2); await w.type('lost');
  assert.equal(w.state.name, 'x');
  release(); await w.frame(); await w.type('y');
  assert.equal(w.state.name, 'xy');
});

test('a resize with an open list keeps the focus on its field', async t => {
  const w = await world(t, undefined, {pages: [{id: 'p', title: 'P', render: (ui, p) => { ui.input(p, {key: 'a', label: 'A'}); ui.dropdown(p, {key: 'd', label: 'D', value: 1, options: [{name: 'One', value: 1}]}); }}]});
  assert.equal(w.shell.page, 'p');
  await w.click('One');
  assert.ok(w.shell.ui.overlay);
  await w.resize(80, 30);
  assert.equal(w.shell.ui.focused().key, 'd');
});

test('a form with nothing to save has no Save, no Discard and no state, and quits at once', async t => {
  const w = await world(t, undefined, {isDirty: undefined, onSave: undefined, onDiscard: undefined}), f = await w.frame();
  for (const text of ['Save', 'Discard', 'saved', 'Ctrl+S']) assert.ok(!f.includes(text), text);
  assert.match(f, /Ctrl\+C quit/);
  await w.key('s', ctrl);
  assert.deepEqual(w.log, []);
  await w.type('typed');
  await w.key('c', ctrl);
  assert.deepEqual(w.log, ['exit']);
  assert.match(await w.resize(70, 24), /Ctrl\+C quit/);
});

test('an answer that comes after the end of the form changes nothing', async () => {
  const s = await testScreen();
  const shell = openShell(s.renderer, {title: ['X'], pages: [{id: 'a', title: 'A', render: (ui, page) => ui.button(page, {key: 'b', label: 'B', onPress: () => {}})}], onExit: () => {}});
  const late = shell.busy('Working…', new Promise(resolve => setTimeout(resolve, 20, 'done')));
  await s.close();
  assert.equal(await late, 'done');
  shell.refresh(); shell.go('a'); shell.note('late');
  void shell.ask('Sure?', [{label: 'Yes', value: true}]);
});

test('a page that saves nothing has no Save, but the changes of the others are seen and Ctrl+S works', async t => {
  let saved = 0, dirty = true;
  const pages = [{id: 'list', title: 'List', saves: false, render: (ui, p) => ui.input(p, {key: 'find'})}, {id: 'set', title: 'Settings', render: (ui, p) => ui.input(p, {key: 'x'})}];
  const w = await world(t, undefined, {pages, isDirty: () => dirty, onSave: async () => { saved++; dirty = false; }});
  let f = await w.frame();
  assert.match(f, /● unsaved/); assert.doesNotMatch(f, /Discard|Ctrl\+S/);
  await w.key('s', ctrl);
  assert.equal(saved, 1);
  f = await w.click('Settings');
  assert.match(f, /Discard/);
});

test('the form starts on the page that is asked for, and a hidden one is left', async t => {
  let hidden = false;
  const pages = ['a', 'b', 'c'].map(id => ({id, title: `Page ${id}`, ...(id === 'b' ? {hidden: () => hidden} : {}), render: (ui, p) => ui.input(p, {key: id})}));
  const w = await world(t, undefined, {pages, start: 'b'});
  assert.equal(w.shell.page, 'b');
  hidden = true;
  w.shell.refresh();
  const f = await w.frame();
  assert.deepEqual([w.shell.page, w.shell.ui.focused().key, f.includes('Page b')], ['a', 'a', false]);
});
