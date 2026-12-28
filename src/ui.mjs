// Form controls over @opentui/core that work like a web form: a label above a framed control, a hint or an error below,
// a focus ring for Tab and Shift+Tab, and the same actions with the mouse. Every control has a `key` that names it for
// focusKey and setError and stays the same when the page is built again.
import { BoxRenderable, InputRenderable, InputRenderableEvents, RGBA, ScrollBoxRenderable, TextAttributes, TextRenderable, TextareaRenderable, decodePasteBytes } from '@opentui/core';
import { theme } from './theme.mjs';

export { theme };
const DOTS = 24;
const DETAIL_LINES = 3;
const LONGEST = 1_000_000; // OpenTUI cuts an input at 1000 characters by default
/** Whether this is Ctrl with a letter, in any layout: some terminals name the key by its place (baseCode). */
export const isCtrl = (key, letter) => key.ctrl && (key.name === letter || key.baseCode === letter.charCodeAt(0));
const CONTROL = /[\0-\x1f\x7f]/;
const oneLine = text => String(text).replace(/[\0-\x1f\x7f-\x9f]+/g, ' ');

export class Ui {
  constructor(renderer) {
    this.r = renderer;
    this.ring = [];          // [{el, frame, activate?, key, note?, hint?}]
    this.tail = 0;           // how many controls at the end stay last when a page adds more
    this.errors = new Map(); // key => message
    this.rows = new WeakSet(); // in a row, fields share the width
    this.scroll = null;      // the page ScrollBox to keep the focus visible
    this.overlay = null;     // {els, anchor, onKey(key), dismiss?()}
    this.pointed = false;    // the focus comes from the mouse: what is clicked must stay under it
    this.onEdit = null;      // called after every change of a value
    renderer.on('focused_renderable', () => { this.paintFocus(); if (!this.pointed) this.reveal(); });
    renderer.keyInput.prependListener('keypress', key => { if (!key.defaultPrevented && this.onKey(key)) key.preventDefault(); });
  }

  // The keys that every form has; the rest goes to the focused control.
  onKey(key) {
    if (this.overlay) return this.overlay.onKey(key);
    if (key.name === 'tab') { this.move(key.shift ? -1 : 1); return true; }
    const page = {pageup: -1, pagedown: 1}[key.name];
    if (page && this.scroll && !this.scroll.isDestroyed) { this.scroll.scrollBy(page * Math.max(1, this.scroll.height - 2)); return true; }
    const f = this.focused();
    if (f?.activate && (key.name === 'return' || key.name === 'space')) { f.activate(); return true; }
    return false;
  }

  /** Builds the controls anew with `build` and gives the focus and the text cursor back, or the focus to `focusKey`. */
  rebuild(build, focusKey) {
    const top = focusKey === undefined && !this.scroll?.isDestroyed ? this.scroll?.scrollTop : undefined;
    const old = this.focused(), key = focusKey ?? old?.key, cursor = key && old?.key === key ? old.el.cursorOffset : undefined;
    const at = old && (old.frame ?? old.el), inView = top !== undefined && at && at.y + at.height > this.scroll.y && at.y < this.scroll.y + this.scroll.height;
    this.closeOverlay();
    this.ring = [];
    this.tail = 0;
    build();
    const found = key !== undefined && this.focusKey(key);
    if (found && cursor !== undefined) this.focused().el.cursorOffset = cursor;
    this.paintFocus();
    // The page stays where it was, unless that takes the focused control out of sight.
    if (top !== undefined) this.scroll?.scrollTo(top);
    if (top === undefined || inView) this.reveal();
    return found;
  }

  // ---- tree helpers
  box(parent, opts = {}) { const el = new BoxRenderable(this.r, {backgroundColor: 'transparent', ...opts}); parent.add(el); return el; }
  text(parent, content, opts = {}) { const el = new TextRenderable(this.r, {content, fg: theme.text, flexShrink: 0, ...opts}); parent.add(el); return el; }
  clear(parent) { for (const c of [...parent.getChildren()]) { parent.remove(c); c.destroyRecursively(); } this.ring = this.ring.filter(e => !e.el.isDestroyed); }

  // ---- focus ring
  // `whole` is what must be in view with the focus: the frame with its label and its error.
  register(el, frame, activate, key, {note, hint, whole = frame ?? el} = {}) {
    const e = {el, frame, activate, key, note, hint, whole};
    this.ring.splice(this.ring.length - this.tail, 0, e);
    if (note) this.paintNote(e);
    return e;
  }

  /** Shows an error under a control instead of its hint until the control changes; null takes it away. */
  setError(key, message) {
    if (message) this.errors.set(key, message); else if (!this.errors.delete(key)) return;
    const e = this.ring.find(e => e.key === key);
    if (e?.note) { this.paintNote(e); this.paintFocus(); if (e === this.focused()) this.reveal(); }
  }
  edit(key, change) { this.setError(key, null); change(); this.onEdit?.(); }
  paintNote(e) {
    const error = this.errors.get(e.key), text = error ?? e.hint;
    e.note.content = text ?? '';
    e.note.fg = error ? theme.err : e.hintColor ?? theme.faint;
    e.note.visible = !!text;
  }
  focused() { const f = this.r.currentFocusedRenderable; return this.ring.find(e => e.el === f) ?? null; }
  focusKey(key) { const e = this.ring.find(e => e.key === key); if (e) { e.el.focus(); return true; } return false; }
  point(el) { this.pointed = true; try { el.focus(); } finally { this.pointed = false; } }
  move(step) {
    if (!this.ring.length) return;
    const cur = this.focused(), i = cur ? this.ring.indexOf(cur) : -1;
    const next = this.ring[(i + step + this.ring.length) % this.ring.length];
    next.el.focus();
  }
  paintFocus() {
    const f = this.focused();
    for (const e of this.ring) {
      if (!e.frame || e.frame.isDestroyed) continue;
      const on = e === f;
      const error = e.note && this.errors.has(e.key);
      if (e.frame.border) e.frame.borderColor = error ? (on ? theme.errFocus : theme.err) : on ? theme.focus : e.hover ? theme.borderHover : theme.border;
      if (e.paint) e.paint(on);
    }
  }
  /** Scrolls the page to the focused control with its label and error; one that is wholly in view stays where it is. */
  reveal() {
    const f = this.focused();
    if (f && this.scroll && !this.scroll.isDestroyed && isInside(f.whole, this.scroll)) this.scroll.scrollChildIntoView(f.whole);
  }
  hoverable(entry) {
    const t = entry.frame;
    t.onMouseOver = () => { entry.hover = true; this.paintFocus(); };
    t.onMouseOut = () => { entry.hover = false; this.paintFocus(); };
  }

  // ---- controls
  // Label above, framed control, hint or error below — like a web form group.
  group(parent, {label, hint, grow = 1, width, minWidth = 16}) {
    const g = this.box(parent, {flexDirection: 'column', marginBottom: 1, width,
      ...(this.rows.has(parent) ? {flexGrow: width ? 0 : grow, flexShrink: 1, flexBasis: width ?? minWidth, minWidth} : {flexShrink: 0})});
    if (label) this.text(g, label, {fg: theme.dim});
    const slot = this.box(g, {flexDirection: 'column'});
    const note = this.text(g, '', {visible: false, wrapMode: 'word'});
    return {slot, note, hint, whole: g};
  }

  input(parent, {key, label, value, placeholder, hint, onInput, width, grow, minWidth}) {
    const group = this.group(parent, {label, hint, width, grow, minWidth});
    const frame = this.box(group.slot, {border: true, borderStyle: 'rounded', borderColor: theme.border, height: 3, paddingX: 1, backgroundColor: theme.panel});
    const el = new InputRenderable(this.r, {maxLength: LONGEST, value: value ?? '', placeholder, flexGrow: 1, backgroundColor: theme.panel, focusedBackgroundColor: theme.panel,
      textColor: theme.text, focusedTextColor: theme.text, placeholderColor: theme.faint, cursorColor: theme.accent});
    frame.add(el);
    el.on(InputRenderableEvents.INPUT, v => this.edit(key, () => onInput?.(v)));
    const entry = this.register(el, frame, null, key, group);
    this.hoverable(entry);
    frame.onMouseDown = e => { e.preventDefault(); this.point(el); };
    return {el, frame};
  }

  /**
   * An input with a button "…" that opens a tree to choose from: a node by its ID, a folder by its path. What is typed,
   * pasted or dropped works as well. `describe(value)` gives {text, kind?: 'warn' | 'err'} for the line below, null for the hint.
   * `browse()` gives the options of openTree, or null when there is nothing to show; without it there is no button.
   */
  lookup(parent, {key, label, value = '', placeholder, hint, onInput, describe = () => null, browse, width, grow, minWidth = 24}) {
    const group = this.group(parent, {label, hint, width, grow, minWidth});
    const line = this.box(group.slot, {flexDirection: 'row', columnGap: 1});
    const frame = this.box(line, {border: true, borderStyle: 'rounded', borderColor: theme.border, height: 3, paddingX: 1, backgroundColor: theme.panel, flexGrow: 1, flexShrink: 1});
    const el = new InputRenderable(this.r, {maxLength: LONGEST, value, placeholder, flexGrow: 1, backgroundColor: theme.panel, focusedBackgroundColor: theme.panel,
      textColor: theme.text, focusedTextColor: theme.text, placeholderColor: theme.faint, cursorColor: theme.accent});
    frame.add(el);
    const entry = this.register(el, frame, null, key, group);
    const tell = () => {
      const found = value ? describe(value) : null;
      entry.hint = found ? found.text : hint;
      entry.hintColor = {warn: theme.warn, err: theme.err}[found?.kind];
      this.paintNote(entry);
    };
    // A value that is set by the program comes through the event as well.
    const change = v => { v = v.trim(); if (v === value) return; value = v; this.edit(key, () => onInput?.(v)); tell(); };
    el.on(InputRenderableEvents.INPUT, change);
    this.hoverable(entry);
    frame.onMouseDown = e => { e.preventDefault(); this.point(el); };
    let opening = false;
    if (browse) this.button(line, {key: `${key}:browse`, label: '…', onPress: async () => {
      if (opening) return;
      opening = true;
      try {
        const tree = await browse();
        if (tree && !el.isDestroyed && !this.overlay) this.openTree({title: label ?? 'Choose', value, ...tree, anchor: el, pick: id => { el.value = id; change(id); }});
      } finally { opening = false; }
    }});
    tell();
    return {el, frame};
  }

  textarea(parent, {key, label, value, placeholder, hint, onInput, height = 4}) {
    const group = this.group(parent, {label, hint});
    const frame = this.box(group.slot, {border: true, borderStyle: 'rounded', borderColor: theme.border, height: height + 2, paddingX: 1, backgroundColor: theme.panel});
    let ready = false;
    const el = new TextareaRenderable(this.r, {initialValue: value ?? '', placeholder, flexGrow: 1, wrapMode: 'word', backgroundColor: theme.panel,
      focusedBackgroundColor: theme.panel, textColor: theme.text, focusedTextColor: theme.text, placeholderColor: theme.faint, cursorColor: theme.accent,
      onContentChange: () => { if (ready) this.edit(key, () => onInput?.(el.plainText)); }});
    frame.add(el);
    ready = true;
    const entry = this.register(el, frame, null, key, group);
    this.hoverable(entry);
    frame.onMouseDown = e => { e.preventDefault(); this.point(el); };
    return {el, frame};
  }

  // A value that is typed or pasted and never shown: dots stand for it. `set` says that one is stored already.
  secret(parent, {key, label, set = false, value = '', hint, onInput, width, grow, minWidth}) {
    const group = this.group(parent, {label, hint, width, grow, minWidth});
    const frame = this.box(group.slot, {border: true, borderStyle: 'rounded', borderColor: theme.border, height: 3, paddingX: 1, backgroundColor: theme.panel,
      focusable: true, flexDirection: 'row', overflow: 'hidden'});
    const shown = this.text(frame, '', {wrapMode: 'none'});
    const entry = this.register(frame, frame, null, key, group);
    entry.paint = on => {
      const caret = on ? '▏' : '', n = [...value].length;
      shown.content = n ? '•'.repeat(Math.min(n, DOTS)) + caret + (n > DOTS ? ` ${n} characters` : '') : caret + (set ? '•••••• set, type to replace' : 'Type or paste');
      shown.fg = n ? theme.text : theme.faint;
    };
    const change = v => { value = v; entry.paint(true); this.edit(key, () => onInput?.(value)); };
    frame.onKeyDown = e => {
      if (e.name === 'backspace') change([...value].slice(0, -1).join(''));
      else if (isCtrl(e, 'u')) change('');
      else if (e.ctrl || e.meta || e.super || e.hyper) return;
      else if (e.name === 'space') change(value + ' ');
      else if (e.sequence && !CONTROL.test(e.sequence)) change(value + e.sequence);
      else return;
      e.preventDefault();
    };
    frame.onPaste = e => { e.preventDefault(); const text = decodePasteBytes(e.bytes).replace(/\r\n?/g, '\n').trim(); if (text) change(value + text); };
    entry.paint(false);
    this.hoverable(entry);
    frame.onMouseDown = e => { e.preventDefault(); this.point(frame); };
    return {frame};
  }

  // A closed dropdown looks like an input with ▾; Enter, Space or a click opens a list over the page.
  dropdown(parent, {key, label, value, options, hint, onChange, width, grow, minWidth, placeholder = 'Choose…'}) {
    const group = this.group(parent, {label, hint, width, grow, minWidth});
    const frame = this.box(group.slot, {border: true, borderStyle: 'rounded', borderColor: theme.border, height: 3, paddingX: 1, backgroundColor: theme.panel,
      focusable: true, flexDirection: 'row'});
    const shown = this.text(frame, '', {flexGrow: 1, wrapMode: 'none'});
    this.text(frame, '▾', {fg: theme.dim});
    const paintValue = v => { const o = options.find(o => o.value === v); shown.content = o ? o.name : placeholder; shown.fg = o ? theme.text : theme.faint; };
    paintValue(value);
    const entry = this.register(frame, frame, () => this.openList(frame, options, value, v => { value = v; paintValue(v); this.edit(key, () => onChange?.(v)); }), key, group);
    this.hoverable(entry);
    frame.onMouseDown = e => { e.preventDefault(); e.stopPropagation(); this.point(frame); entry.activate(); };
    return {frame};
  }

  // The open list of a dropdown: hover highlights, a click or Enter picks, ↑ ↓ PgUp PgDn Home End move, Esc / Tab close.
  openList(anchor, options, value, pick) {
    this.closeOverlay();
    const r = this.r, w = Math.max(anchor.width, 24), per = options.some(o => o.description) ? 2 : 1, h = Math.min(options.length * per, 12) + 2;
    const below = anchor.y + anchor.height + h <= r.height;
    const top = below ? anchor.y + anchor.height - 1 : Math.max(0, anchor.y - h + 1);
    const els = this.modalLayer();
    const panel = this.box(r.root, {position: 'absolute', left: anchor.x, top, width: w, height: h, zIndex: 100, border: true, borderStyle: 'rounded',
      borderColor: theme.focus, backgroundColor: theme.panel2});
    els.push(panel);
    const sb = new ScrollBoxRenderable(r, {flexGrow: 1, focusable: false, contentOptions: {flexDirection: 'column'}});
    sb.focusable = false;
    panel.add(sb);
    let idx = Math.max(0, options.findIndex(o => o.value === value));
    const choose = i => { this.closeOverlay(anchor); pick(options[i].value); };
    const rows = options.map((o, i) => {
      const row = this.box(sb, {flexDirection: 'column', paddingX: 1, flexShrink: 0});
      const t1 = this.text(row, '', {wrapMode: 'none'});
      const t2 = o.description ? this.text(row, '  ' + o.description, {fg: theme.faint, wrapMode: 'none'}) : null;
      row.onMouseDown = e => { e.preventDefault(); e.stopPropagation(); choose(i); };
      row.onMouseOver = () => { idx = i; paint(false); };
      return {row, t1, t2, o};
    });
    const paint = (scroll = true) => {
      rows.forEach((x, i) => { const on = i === idx; x.row.backgroundColor = on ? theme.accentBg : 'transparent'; x.t1.content = (on ? '▶ ' : '  ') + x.o.name; if (x.t2) x.t2.fg = on ? theme.dim : theme.faint; });
      if (scroll && rows[idx]) sb.scrollChildIntoView(rows[idx].row);
    };
    paint();
    this.overlay = {els, anchor, onKey: key => {
      const n = options.length, step = {up: -1, down: 1, pageup: -5, pagedown: 5}[key.name];
      if (step) idx = key.name.startsWith('page') ? Math.min(n - 1, Math.max(0, idx + step)) : (idx + step + n) % n;
      else if (key.name === 'home') idx = 0;
      else if (key.name === 'end') idx = n - 1;
      else if (key.name === 'return' || key.name === 'space') { choose(idx); return true; }
      else if (key.name === 'escape' || key.name === 'tab') { this.closeOverlay(anchor); return true; }
      else return false;
      paint(); return true;
    }};
    this.r.currentFocusedRenderable?.blur();
  }

  /**
   * A tree over the page, with a search. Its nodes are {id, name, type?, note?, children?, lazy?}; `allow(node)` says which may be
   * chosen, the others are dim and only open. A lazy node asks `load(node)` for its children when it is opened; the search finds
   * only what has been loaded. `icons` are by type; `where(node)` is the line below the tree, by default the names on the way.
   */
  openTree({title, roots, allow = () => true, load, value, pick, anchor, icons = {}, where}) {
    this.closeOverlay();
    const r = this.r, w = Math.min(76, r.width - 4), h = Math.min(26, r.height - 2), els = this.modalLayer(true);
    const panel = this.box(r.root, {position: 'absolute', left: Math.floor((r.width - w) / 2), top: Math.floor((r.height - h) / 2), width: w, height: h, zIndex: 100,
      border: true, borderStyle: 'rounded', borderColor: theme.focus, backgroundColor: theme.panel2, title: ` ${title} `, titleColor: theme.text, flexDirection: 'column', paddingX: 1});
    els.push(panel);
    const searchFrame = this.box(panel, {border: true, borderStyle: 'rounded', borderColor: theme.border, height: 3, paddingX: 1, flexShrink: 0, flexDirection: 'row'});
    this.text(searchFrame, '⌕ ', {fg: theme.dim});
    const search = new InputRenderable(r, {placeholder: 'Type to filter', flexGrow: 1, backgroundColor: theme.panel2, focusedBackgroundColor: theme.panel2,
      textColor: theme.text, focusedTextColor: theme.text, placeholderColor: theme.faint, cursorColor: theme.accent});
    searchFrame.add(search);
    const list = this.scrollbox(panel, {contentOptions: {flexDirection: 'column'}});
    const foot = this.text(panel, '', {fg: theme.dim, wrapMode: 'none'});
    this.text(panel, '↑↓ move · → ← open/close · Enter choose · Esc cancel', {fg: theme.faint, wrapMode: 'none'});

    const parents = new Map(), loading = new Set(), failed = new Map(), expanded = new Set();
    const learn = (nodes, parent) => { for (const n of nodes) { parents.set(n, parent); if (n.children) learn(n.children, n); } };
    learn(roots, null);
    const opens = n => !!(n.children?.length || n.lazy && !n.children), byId = id => [...parents.keys()].find(n => n.id === id);
    for (const n of roots) if (n.children) expanded.add(n);
    for (let p = byId(value); p; p = parents.get(p)) if (p.children) expanded.add(p);
    let filter = '', shown = [], index = 0;
    const matches = n => `${n.name}\n${n.id}\n${n.note ?? ''}`.toLowerCase().includes(filter), keep = n => matches(n) || (n.children ?? []).some(keep);
    const pathOf = n => { const path = []; for (let c = n; c; c = parents.get(c)) path.unshift(oneLine(c.name)); return path.join(' / '); };

    const paint = (scroll = true) => {
      shown.forEach(({row}, i) => { row.backgroundColor = i === index ? theme.accentBg : 'transparent'; });
      const n = shown[index]?.node;
      foot.content = !n ? 'Nothing matches' : loading.has(n) ? 'Reading…' : failed.get(n) ?? (where ? oneLine(where(n)) : pathOf(n)) + (allow(n) ? '' : '  (cannot be chosen)');
      foot.fg = failed.has(n) ? theme.err : theme.dim;
      if (scroll && shown[index]) list.scrollChildIntoView(shown[index].row);
    };
    const build = node => {
      for (const c of [...list.getChildren()]) { list.remove(c); c.destroyRecursively(); }
      shown = [];
      const add = (nodes, depth) => { for (const n of nodes) {
        if (filter && !keep(n)) continue;
        const open = filter ? !!n.children?.length : expanded.has(n), at = shown.length, ok = allow(n);
        const row = this.box(list, {flexDirection: 'row', flexShrink: 0, paddingRight: 1});
        this.text(row, `${'  '.repeat(depth)}${opens(n) ? (open ? '▾' : '▸') : ' '} ${icons[n.type] ? icons[n.type] + ' ' : ''}`, {fg: theme.dim, wrapMode: 'none'});
        this.text(row, oneLine(n.name), {fg: ok ? theme.text : theme.dim, wrapMode: 'none'});
        if (n.note) this.text(row, '  ' + oneLine(n.note), {fg: theme.faint, wrapMode: 'none', flexShrink: 1});
        row.onMouseDown = e => { e.preventDefault(); e.stopPropagation(); index = at; if (opens(n) && (!ok || e.x - row.x <= depth * 2 + 1)) toggle(n); else choose(); };
        row.onMouseOver = () => { index = at; paint(false); };
        shown.push({node: n, row});
        if (open && n.children) add(n.children, depth + 1);
      } };
      add(roots, 0);
      index = Math.max(0, shown.findIndex(x => x.node === node));
      if (filter && shown[index] && !matches(shown[index].node)) index = Math.max(0, shown.findIndex(x => matches(x.node) && allow(x.node)));
      paint();
    };
    const toggle = async n => {
      if (loading.has(n)) return;
      if (expanded.delete(n)) { build(n); return; }
      failed.delete(n);
      if (n.lazy && !n.children) {
        loading.add(n);
        paint();
        try { n.children = await load(n); learn(n.children, n); } catch (e) { failed.set(n, oneLine(e.message)); }
        loading.delete(n);
        if (panel.isDestroyed) return;
      }
      if (!failed.has(n)) expanded.add(n);
      // The selection may have moved meanwhile.
      build(shown[index]?.node);
    };
    const choose = () => { const n = shown[index]?.node; if (!n) return; if (allow(n)) { this.closeOverlay(anchor); pick(n.id, n); } else if (opens(n)) void toggle(n); };
    search.on(InputRenderableEvents.INPUT, v => { filter = v.trim().toLowerCase(); build(shown[index]?.node); });
    build(byId(value));
    this.overlay = {els, anchor, onKey: key => {
      const n = shown.length, node = shown[index]?.node, step = {up: -1, down: 1}[key.name], page = {pageup: -10, pagedown: 10}[key.name];
      if (step) { if (n) index = (index + step + n) % n; paint(); }
      else if (page) { index = Math.max(0, Math.min(n - 1, index + page)); paint(); }
      // With a search the arrows move the text cursor in it.
      else if (key.name === 'right' && !filter) { if (node && opens(node) && !expanded.has(node)) void toggle(node); }
      else if (key.name === 'left' && !filter) {
        if (node && expanded.has(node)) void toggle(node); else { const at = shown.findIndex(x => x.node === parents.get(node)); if (at >= 0) { index = at; paint(); } }
      }
      else if (key.name === 'return') choose();
      else if (key.name === 'escape') this.closeOverlay(anchor);
      else if (key.name !== 'tab') return false;
      return true;
    }};
    search.focus();
  }

  // A full-screen layer under a popup: a click outside closes it.
  modalLayer(dim = false) {
    const backdrop = this.box(this.r.root, {position: 'absolute', left: 0, top: 0, width: '100%', height: '100%', zIndex: 90, shouldFill: dim,
      backgroundColor: dim ? '#00000099' : 'transparent'});
    backdrop.onMouseDown = e => { e.preventDefault(); if (this.overlay?.dismiss) this.overlay.dismiss(); else this.closeOverlay(this.overlay?.anchor); };
    return [backdrop];
  }

  closeOverlay(refocus) {
    if (!this.overlay) return false;
    const {els} = this.overlay;
    this.overlay = null;
    for (const el of els.reverse()) { this.r.root.remove(el); el.destroyRecursively(); }
    refocus?.focus();
    return true;
  }

  // `tag` ({text, fg}) stands beside the label. `detail` stands below it, at most DETAIL_LINES lines. A disabled one only shows its value.
  checkbox(parent, {key, label, tag, detail, value, onChange, hint, disabled = false}) {
    const row = this.box(parent, {flexDirection: 'column', flexShrink: 0, marginBottom: hint ? 1 : 0});
    const frame = this.box(row, {flexDirection: 'column', flexShrink: 0, focusable: !disabled, paddingX: 1});
    const line = this.box(frame, {flexDirection: 'row', height: 1, flexShrink: 0});
    const mark = this.text(line, '', {flexShrink: 0});
    const t = this.text(line, ' ' + label, {wrapMode: 'none', flexShrink: 0});
    if (tag) this.text(line, '  ' + tag.text, {fg: tag.fg ?? theme.dim, wrapMode: 'none', flexShrink: 0});
    if (detail) this.detail(frame, detail);
    const paint = on => {
      mark.content = value ? '[✓]' : '[ ]';
      mark.fg = disabled ? theme.faint : value ? theme.ok : theme.dim;
      t.fg = disabled ? theme.dim : theme.text;
      frame.backgroundColor = on ? theme.selected : 'transparent';
    };
    if (hint) this.text(row, '    ' + hint, {fg: theme.faint, wrapMode: 'word'});
    if (disabled) { paint(false); return {frame, set: v => { value = v; paint(false); }}; }
    const entry = this.register(frame, frame, () => { value = !value; paint(true); this.edit(key, () => onChange?.(value)); }, key);
    entry.paint = paint; paint(false);
    frame.onMouseDown = e => { e.preventDefault(); e.stopPropagation(); this.point(frame); entry.activate(); };
    return {frame, set: v => { value = v; paint(this.focused() === entry); }};
  }

  // The first lines of a text, with … at the end when there is more. The lines are known only when it is drawn, and a
  // text itself has no working renderAfter: its box draws the mark.
  detail(parent, content) {
    const box = this.box(parent, {marginLeft: 4, paddingRight: 1, flexShrink: 0,
      renderAfter: buffer => { if (text.virtualLineCount > text.height) buffer.drawText('…', text.x + text.width, text.y + text.height - 1, RGBA.fromHex(theme.dim)); }});
    const text = this.text(box, content, {fg: theme.dim, wrapMode: 'word', maxHeight: DETAIL_LINES});
    // A text that is higher than its place would take the wheel from the page.
    text.handleScroll = () => {};
  }

  button(parent, {key, label, kind = 'normal', onPress, width, marginBottom = 0}) {
    const colors = {primary: [theme.primary, theme.primaryFocus], danger: [theme.panel, theme.panel2], normal: [theme.panel, theme.panel2]}[kind];
    const frame = this.box(parent, {border: true, borderStyle: 'rounded', borderColor: theme.border, height: 3, paddingX: 1, focusable: true, flexShrink: 0,
      backgroundColor: colors[0], width, marginBottom, alignSelf: 'flex-start', alignItems: 'center', justifyContent: 'center'});
    this.text(frame, label, {fg: kind === 'danger' ? theme.err : theme.text, attributes: kind === 'primary' ? TextAttributes.BOLD : 0});
    const entry = this.register(frame, frame, onPress, key);
    entry.paint = on => { frame.backgroundColor = on ? colors[1] : colors[0]; };
    this.hoverable(entry);
    frame.onMouseDown = e => { e.preventDefault(); e.stopPropagation(); this.point(frame); onPress?.(); };
    return {frame};
  }

  // A list item: a framed card with a title and a summary; selected cards get the accent frame.
  card(parent, {key, title, lines, selected, onPress, badge}) {
    const frame = this.box(parent, {border: true, borderStyle: 'rounded', borderColor: selected ? theme.accent : theme.border, paddingX: 1,
      backgroundColor: selected ? theme.selected : theme.panel, focusable: true, flexDirection: 'column', marginBottom: 1, flexShrink: 0});
    const head = this.box(frame, {flexDirection: 'row'});
    this.text(head, title, {attributes: TextAttributes.BOLD, flexGrow: 1, wrapMode: 'none'});
    if (badge) this.text(head, badge.text, {fg: badge.color});
    for (const l of lines) this.text(frame, l, {fg: theme.dim, wrapMode: 'none'});
    const entry = this.register(frame, frame, onPress, key);
    entry.paint = on => { frame.borderColor = on ? theme.focus : selected ? theme.accent : entry.hover ? theme.borderHover : theme.border; };
    this.hoverable(entry);
    frame.onMouseDown = e => { e.preventDefault(); e.stopPropagation(); this.point(frame); onPress?.(); };
    return {frame};
  }

  // A titled section like a web fieldset.
  section(parent, title, subtitle) {
    const s = this.box(parent, {flexDirection: 'column', marginBottom: 1, flexShrink: 0});
    this.text(s, title, {attributes: TextAttributes.BOLD});
    if (subtitle) this.text(s, subtitle, {fg: theme.dim, wrapMode: 'word'});
    this.box(s, {height: 1});
    return s;
  }

  // A row that wraps its items to the next line when the terminal is narrow (flex-wrap).
  row(parent, opts = {}) { const el = this.box(parent, {flexDirection: 'row', flexWrap: 'wrap', columnGap: 2, flexShrink: 0, ...opts}); this.rows.add(el); return el; }

  callout(parent, kind, message) {
    const color = {warn: theme.warn, err: theme.err, ok: theme.ok, info: theme.accent}[kind];
    const b = this.box(parent, {border: ['left'], borderStyle: 'heavy', borderColor: color, paddingX: 1, marginBottom: 1, backgroundColor: theme.panel, flexShrink: 0});
    this.text(b, message, {fg: color, wrapMode: 'word'});
    return b;
  }

  scrollbox(parent, opts = {}) {
    const s = new ScrollBoxRenderable(this.r, {flexGrow: 1, focusable: false, scrollY: true, scrollX: false, contentOptions: {flexDirection: 'column', paddingX: 1}, ...opts});
    s.focusable = false;
    parent.add(s);
    return s;
  }
}

function isInside(el, ancestor) { for (let p = el; p; p = p.parent) if (p === ancestor) return true; return false; }
