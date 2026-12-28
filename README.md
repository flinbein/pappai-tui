# pappai-tui

Forms for terminal methods of [pappai](https://github.com/flinbein/pappai) APPs, over [OpenTUI](https://opentui.com). They look and work the same in a terminal and in the terminal of the pappai panel, with the keyboard and the mouse.

Needs Node 26.4 or newer, started with `--experimental-ffi`. The method needs `"streams": {"terminal": "required"}` and `"timeoutMs": null`.

## Example

```js
// setup.mjs: node --experimental-ffi --no-warnings setup.mjs
import { openScreen } from '@flinbein/pappai-tui/screen';

const screen = await openScreen();
// Everything that uses OpenTUI is imported after the screen is open.
const { openShell } = await import('@flinbein/pappai-tui/shell');

const saved = {name: 'demo'}, draft = {...saved};
const shell = openShell(screen.renderer, {
  title: ['Example', 'setup'],
  pages: [{
    id: 'main', title: 'General', hint: 'The basics',
    render(ui, page) {
      const section = ui.section(page, 'Name', 'How others see it.');
      ui.input(section, {key: 'name', label: 'Name', value: draft.name, onInput: v => { draft.name = v; }});
    },
  }],
  isDirty: () => draft.name !== saved.name,
  onSave: async () => {
    if (!draft.name) { shell.ui.setError('name', 'Enter a name'); shell.go('main', 'name'); return; }
    Object.assign(saved, draft);
    shell.note('Saved.');
  },
  onDiscard: () => Object.assign(draft, saved),
  onExit: () => screen.close(),
});
await screen.closed;
```

## `screen`

`openScreen()` returns `{renderer, closed, close(), runOutside(command, args, {env?, signal?})}`. `runOutside` puts the form away, runs a command on the plain terminal and brings the form back; it returns the exit code, 127 when the command cannot start. `signal` interrupts the command as Ctrl+C does. Print text for the plain terminal, such as a long address to copy, from such a command: the screen takes over what its own process prints.

## `ui`

A page builds its controls with `Ui`. Every control has a `key`, unique on the screen, and gives its value to `onInput` or `onChange`.

- Fields: `input`, `textarea`, `secret`, `dropdown`, `checkbox`. Fields in a `row` share its width and wrap when it is narrow.
- `checkbox` takes a `tag` (`{text, fg}`) beside its label and a `detail` below it, cut after three lines. `disabled` shows the value and takes no input.
- `secret` shows dots for what is typed. `set: true` says that a value is stored already. Pasted text loses the spaces and line breaks around it.
- `lookup` is an input with a button `…` that opens a tree: a node by its ID, a folder by its path. `describe(value)` gives the line below it, `browse()` the options of `openTree` (its `value` says where to begin, by default what is in the field), or `null` when there is nothing to show.
- `openTree({title, roots, allow, load, value, pick, anchor, icons, where})` shows a tree with a search over the page. A node is `{id, name, type?, note?, children?, lazy?}`. Nodes that `allow(node)` refuses are dim and only open. A `lazy` node asks `load(node)` for its children when it is opened, and the search finds only what is loaded.
- Layout: `section`, `row`, `callout`, `card`, `text`, `box`, and `button`.
- `setError(key, message)` shows an error under a field until the field changes. `focusKey(key)` focuses a control and scrolls to it.

## `shell`

`openShell(renderer, {title, pages, isDirty, onSave, onDiscard, onExit, start?})` draws the header, the navigation, the page and the footer. The screen is built again when the page or the window size changes, so keep what was typed in your own state and pass it back as `value`. Without `onSave` the form has nothing to save: no Save, no Discard, and Ctrl+C quits at once.

The form opens on the page `start`, or on the first one. A page with `saves: false` has no Save and no Discard: it changes nothing that Save stores. A page is left out of the navigation while its `hidden()` is true; call `refresh()` when that changes. `badge()` marks a page with `'warn'` or `'err'`.

It returns `ui`, `page` (the id of the open page), `go(pageId, key?)`, `refresh(key?)`, `note(text, kind?)`, `busy(text, promise)` and `ask(text, [{label, value, kind?}])`, which resolves to the chosen value, or `null` after Esc.

Keys: Tab and Shift+Tab move, PgUp and PgDn scroll, Enter and Space open or toggle, Esc closes, Ctrl+S saves, Ctrl+C quits and asks for a second press when there are unsaved changes.

## `testing`

`testScreen({width, height})` runs a form without a terminal: `frame()`, `click(text)`, `key(name)`, `type(text)`, `paste(text)`, `resize(width, height)`.
