// The frame of a setup application: a header with the state of the changes, navigation (a sidebar when wide, tabs when
// narrow), a scrolling page, and a footer with messages, Discard and Save. The screen is built again on navigation and
// resize, so a page keeps what was typed in its own state and gives it back as the `value` of its fields.
import { TextAttributes } from '@opentui/core';
import { Ui, isCtrl, theme } from './ui.mjs';

const WIDE = 100, MIN = {width: 50, height: 16};
const QUIT = 'Unsaved changes. Press Ctrl+C again to quit.';
const colors = {ok: theme.ok, warn: theme.warn, err: theme.err, info: theme.dim};

/**
 * @typedef {object} Page
 * @property {string} id
 * @property {string} title
 * @property {string} [hint]
 * @property {(ui: Ui, parent: any, size: {wide: boolean}) => void} render fills the scrolling page
 * @property {() => 'warn' | 'err' | null | undefined} [badge] a mark next to the title in the navigation
 * @property {() => boolean} [hidden] whether it is left out of the navigation now
 * @property {boolean} [saves] false: the page changes nothing that Save stores, so it has no buttons for it
 *
 * @param {import('@opentui/core').CliRenderer} renderer
 * @param {{title: string[], pages: Page[], isDirty?: () => boolean, onSave?: () => Promise<void>, onDiscard?: () => void, onExit: () => void, start?: string}} app start: the ID of the first page; without onSave there is nothing to save or discard
 */
export function openShell(renderer, {title, pages, isDirty = () => false, onSave, onDiscard, onExit, start}) {
  const ui = new Ui(renderer);
  let page = pages.find(p => p.id === start) ?? pages[0], message = {text: '', kind: 'ok'}, quitting = false, saving = false, question = null, lastKey;
  let paintStatus = () => {}, paintMessage = () => {};
  // An answer may come after the end of the form: there is nothing left to draw on.
  renderer.on('destroy', () => { paintStatus = paintMessage = () => {}; });
  ui.onEdit = () => { stay(); paintStatus(); };
  // Anything that is done after the first Ctrl+C calls the quitting off.
  const stay = () => { if (quitting) note(''); };

  function render(focusKey) {
    if (renderer.isDestroyed) return;
    if (page.hidden?.()) { page = pages.find(p => !p.hidden?.()); focusKey = ''; }
    // The small window has no controls: remember where the focus was.
    const anchor = ui.overlay?.anchor;
    lastKey = focusKey ?? ui.focused()?.key ?? (anchor && ui.ring.find(e => e.el === anchor)?.key) ?? lastKey;
    const small = renderer.width < MIN.width || renderer.height < MIN.height;
    const found = ui.rebuild(() => { ui.clear(renderer.root); if (small) buildSmall(); else build(); }, focusKey ?? (ui.focused() ? undefined : lastKey));
    if (!small && !found) (ui.ring.find(e => !/^(nav|shell):/.test(e.key)) ?? ui.ring[0]).el.focus();
    if (question && !small) openQuestion(); else if (saving) lock();
  }

  function buildSmall() {
    ui.scroll = null;
    paintStatus = paintMessage = () => {};
    ui.text(renderer.root, `The window is too small (needs ${MIN.width}×${MIN.height}).`, {wrapMode: 'word'});
  }

  function build() {
    const wide = renderer.width >= WIDE, saves = onSave && page.saves !== false;
    const root = ui.box(renderer.root, {width: '100%', height: '100%', flexDirection: 'column', backgroundColor: theme.bg});

    const header = ui.box(root, {height: 1, flexDirection: 'row', paddingX: 1, backgroundColor: theme.panel2, flexShrink: 0});
    ui.text(header, title[0], {attributes: TextAttributes.BOLD});
    ui.text(header, title.slice(1).map(t => '  ›  ' + t).join(''), {fg: theme.dim, flexGrow: 1});
    const status = ui.text(header, '');
    paintStatus = !onSave ? () => {} : () => { const d = isDirty(); status.content = d ? '● unsaved' : '✓ saved'; status.fg = d ? theme.warn : theme.ok; };
    paintStatus();

    const body = ui.box(root, {flexDirection: wide ? 'row' : 'column', flexGrow: 1, flexShrink: 1, minHeight: 0});
    const nav = wide ? ui.box(body, {width: 26, flexDirection: 'column', padding: 1, backgroundColor: theme.panel, flexShrink: 0})
      : ui.box(body, {height: 1, flexDirection: 'row', paddingX: 1, backgroundColor: theme.panel, flexShrink: 0});
    for (const p of pages) if (!p.hidden?.()) navItem(nav, p, wide);

    const main = ui.box(body, {flexDirection: 'column', flexGrow: 1, flexShrink: 1, minHeight: 0, paddingX: 1, paddingTop: 1});
    const heading = ui.box(main, {flexDirection: 'row', flexShrink: 0, marginBottom: 1});
    ui.text(heading, page.title, {attributes: TextAttributes.BOLD});
    if (page.hint) ui.text(heading, '  ' + page.hint, {fg: theme.dim, wrapMode: 'none', flexShrink: 1});
    ui.scroll = ui.scrollbox(main);
    page.render(ui, ui.scroll, {wide});

    const footer = ui.box(root, {height: 3, flexDirection: 'row', paddingX: 1, backgroundColor: theme.panel2, flexShrink: 0, alignItems: 'center', columnGap: 1});
    const help = ui.box(footer, {flexDirection: 'column', flexGrow: 1, flexShrink: 1, flexBasis: 0, maxHeight: 3, overflow: 'hidden'});
    const line = ui.text(help, '', {wrapMode: 'word'});
    const keys = ui.text(help, (wide ? ['Tab move', 'PgUp/PgDn scroll', 'Enter open', 'Space toggle', saves && 'Ctrl+S save', 'Ctrl+C quit'] : ['Tab move', saves ? 'Ctrl+S save' : 'Ctrl+C quit']).filter(Boolean).join(' · '), {fg: theme.faint, wrapMode: 'none'});
    paintMessage = () => {
      line.content = message.text;
      line.fg = colors[message.kind];
      line.visible = !!message.text;
      // A long message takes the place of the keys.
      keys.visible = message.text.length < renderer.width - 28;
    };
    paintMessage();
    ui.tail = 0;
    if (!saves) return;
    ui.button(footer, {key: 'shell:discard', label: 'Discard', onPress: () => { onDiscard(); ui.errors.clear(); note('Changes discarded.', 'warn'); render(); }});
    ui.button(footer, {key: 'shell:save', label: 'Save  ^S', kind: 'primary', onPress: save});
    ui.tail = 2;
  }

  function navItem(parent, p, vertical) {
    const active = p === page, key = `nav:${p.id}`, badge = p.badge?.();
    const frame = ui.box(parent, {height: 1, paddingX: 1, focusable: true, flexShrink: 0, flexDirection: 'row'});
    const label = ui.text(frame, (vertical ? (active ? '▍ ' : '  ') : '') + p.title, {attributes: active ? TextAttributes.BOLD : 0, wrapMode: 'none'});
    if (badge) ui.text(frame, ' ●', {fg: colors[badge]});
    const open = () => { if (p !== page) go(p.id, key); };
    const entry = ui.register(frame, frame, open, key);
    entry.paint = on => { frame.backgroundColor = on ? theme.selected : active ? theme.accentBg : 'transparent'; label.fg = on || active ? theme.text : theme.dim; };
    entry.paint(false);
    frame.onMouseDown = e => { e.preventDefault(); e.stopPropagation(); open(); };
  }

  function go(id, focusKey) {
    stay();
    const next = pages.find(p => p.id === id);
    if (next !== page) { page = next; focusKey ??= ''; }
    render(focusKey);
  }

  function note(text, kind = 'ok') { quitting = false; message = {text, kind}; paintMessage(); }

  /** Shows a text in the footer until the promise settles, and returns the promise. */
  async function busy(text, promise) {
    const mine = {text, kind: 'info'};
    note(text, 'info'); message = mine;
    try { return await promise; } finally { if (message === mine) note(''); }
  }

  async function save() {
    if (saving || !onSave) return;
    saving = true;
    lastKey = ui.focused()?.key ?? lastKey;
    lock();
    try { await onSave(); } catch (e) { note(e.message, 'err'); } finally {
      saving = false;
      if (!renderer.isDestroyed) ui.closeOverlay();
      if (!renderer.isDestroyed && !ui.focused()) ui.focusKey(lastKey);
      paintStatus();
    }
  }

  // What is saved must stay what is shown: a layer holds the mouse and the keys back.
  function lock() {
    ui.closeOverlay();
    ui.overlay = {els: ui.modalLayer(), dismiss: () => {}, onKey: () => true};
    renderer.currentFocusedRenderable?.blur();
  }

  /** Asks over the page; Esc or a click outside answers null. One question at a time. */
  function ask(text, options) {
    return new Promise(resolve => {
      question = {text, options, index: 0, resolve};
      if (!renderer.isDestroyed && renderer.width >= MIN.width && renderer.height >= MIN.height) openQuestion();
    });
  }

  function openQuestion() {
    const q = question, back = ui.focused()?.el ?? null;
    lastKey = ui.focused()?.key ?? lastKey;
    ui.closeOverlay();
    const answer = value => { question = null; ui.closeOverlay(back); if (saving) lock(); q.resolve(value); };
    const els = ui.modalLayer(true), width = Math.min(64, renderer.width - 4);
    const layer = ui.box(renderer.root, {position: 'absolute', left: 0, top: 0, width: '100%', height: '100%', zIndex: 100, alignItems: 'center', justifyContent: 'center'});
    layer.onMouseDown = e => { e.preventDefault(); answer(null); };
    els.push(layer);
    const panel = ui.box(layer, {width, border: true, borderStyle: 'rounded', borderColor: theme.focus, backgroundColor: theme.panel2, flexDirection: 'column', paddingX: 1});
    panel.onMouseDown = e => { e.preventDefault(); e.stopPropagation(); };
    ui.text(panel, q.text, {wrapMode: 'word', marginBottom: 1});
    const row = ui.box(panel, {flexDirection: 'row', flexWrap: 'wrap', columnGap: 1});
    const frames = q.options.map((o, i) => {
      const frame = ui.box(row, {border: true, borderStyle: 'rounded', height: 3, paddingX: 1, flexShrink: 0, backgroundColor: theme.panel});
      ui.text(frame, o.label, {fg: o.kind === 'danger' ? theme.err : theme.text});
      frame.onMouseDown = e => { e.preventDefault(); e.stopPropagation(); answer(o.value); };
      frame.onMouseOver = () => { q.index = i; paint(); };
      return frame;
    });
    const paint = () => frames.forEach((f, i) => { f.borderColor = i === q.index ? theme.focus : theme.border; });
    paint();
    ui.overlay = {els, dismiss: () => answer(null), onKey: key => {
      const n = q.options.length, step = key.name === 'tab' ? (key.shift ? -1 : 1) : {left: -1, up: -1, right: 1, down: 1}[key.name];
      if (step) { q.index = (q.index + step + n) % n; paint(); }
      else if (key.name === 'return' || key.name === 'space') answer(q.options[q.index].value);
      else if (key.name === 'escape') answer(null);
      return true;
    }};
    renderer.currentFocusedRenderable?.blur();
  }

  renderer.keyInput.prependListener('keypress', key => {
    if (isCtrl(key, 'c')) {
      key.preventDefault();
      if (quitting || !isDirty()) onExit(); else { note(QUIT, 'warn'); quitting = true; }
      return;
    }
    stay();
    if (ui.overlay) return;
    if (isCtrl(key, 's')) { key.preventDefault(); save(); }
    else if (key.name === 'escape') { key.preventDefault(); ui.focusKey(`nav:${page.id}`); }
  });
  renderer.keyInput.prependListener('paste', stay);
  renderer.on('focused_renderable', stay);
  renderer.on('resize', () => render());
  render();
  return {ui, go, refresh: render, note, busy, ask, /** the id of the page that is open */ get page() { return page.id; }};
}
