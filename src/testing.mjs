// Drives a screen in tests, without a terminal. The keys and the mouse go the same way as from a real one.
import { createTestRenderer } from '@opentui/core/testing';

/**
 * @param {{width?: number, height?: number}} [size]
 * `frame()` draws and returns the screen as text; `at(text)` finds a text on it; `click(text, dx, dy)` clicks there,
 * moved by dx and dy; `key(name, modifiers)` presses a key; `type` and `paste` enter text; `color(text)` is its color.
 */
export async function testScreen({width = 120, height = 36} = {}) {
  const t = await createTestRenderer({width, height, exitOnCtrlC: false});
  const frame = async () => {
    await t.renderOnce();
    await new Promise(r => setTimeout(r, 5));
    await t.renderOnce();
    return t.captureCharFrame();
  };
  const at = async (text, nth = 0) => {
    const shown = await frame(), found = [];
    shown.split('\n').forEach((line, y) => { for (let x = line.indexOf(text); x >= 0; x = line.indexOf(text, x + 1)) found.push({x, y}); });
    if (!found[nth]) throw new Error(`There is no "${text}" on the screen:\n${shown}`);
    return found[nth];
  };
  const names = {enter: 'RETURN', tab: 'TAB', escape: 'ESCAPE', backspace: 'BACKSPACE', up: 'ARROW_UP', down: 'ARROW_DOWN', left: 'ARROW_LEFT', right: 'ARROW_RIGHT', space: ' ', home: 'HOME', end: 'END', delete: 'DELETE', pageup: '\x1b[5~', pagedown: '\x1b[6~'};
  return {
    renderer: t.renderer, frame, at,
    click: async (text, dx = 0, dy = 0) => { const p = await at(text); await t.mockMouse.click(p.x + dx, p.y + dy); return frame(); },
    /** Turns the wheel over a text: 'up' or 'down'. */
    wheel: async (text, direction = 'down', times = 1) => { const p = await at(text); for (let i = 0; i < times; i++) await t.mockMouse.scroll(p.x, p.y, direction); return frame(); },
    // A lone Esc is told from the start of a sequence by a short silence.
    key: async (name, modifiers) => { t.mockInput.pressKey(names[name] ?? name, modifiers); if (name === 'escape') await new Promise(r => setTimeout(r, 60)); return frame(); },
    type: async text => { await t.mockInput.typeText(text); return frame(); },
    paste: async text => { await t.mockInput.pasteBracketedText(text); return frame(); },
    resize: async (w, h) => { t.resize(w, h); await new Promise(r => setTimeout(r, 150)); return frame(); },
    /** The colors [r, g, b, a] of the first span with this text. */
    color: async text => {
      await frame();
      for (const line of t.captureSpans().lines) for (const s of line.spans) if (s.text.includes(text)) return s.fg.toInts();
      throw new Error(`There is no "${text}" on the screen`);
    },
    close: () => t.dispose(),
  };
}
