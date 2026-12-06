// Menus with a gamepad: the d-pad or left stick moves a highlight between the buttons of whatever
// window is open (or the title screen), A presses it, B backs out (like Esc), LB/RB switch tabs.
// Movement picks the nearest button that way on screen, so every window works without being told
// its layout. While a pad is in use `body.pad-mode` shows the highlight (style.css); the mouse hides it.
//
// The game's windows redraw every second (live gold, the clock): `rememberFocus` / `restoreFocus`
// put the highlight back on the same button afterwards (Hud.refreshModal).

import { oskRoot, openOsk, oskButton, isTextBox } from './osk.js';

const FOCUSABLE = 'button:not([disabled]), input:not([type=hidden]):not([disabled]), select:not([disabled]), summary, [data-pad]';
const REPEAT_DELAY = 0.35, REPEAT_EVERY = 0.12; // holding a direction: first step, then steps this often
const DIRS = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
// standard gamepad layout: A, B, LB, RB, d-pad up/down/left/right
const A = 0, B = 1, LB = 4, RB = 5, UP = 12, DOWN = 13, LEFT = 14, RIGHT = 15;

/** Buttons (and boxes, sliders) in `root` that can be reached: shown, and not behind something closed. */
export function focusables(root) {
  return [...root.querySelectorAll(FOCUSABLE)].filter((e) => shown(e) && !e.closest('.hidden'));
}

/** Really on screen: not display:none, and not tucked inside a closed <details> (which still has a size). */
function shown(e) {
  if (e.offsetParent === null) return false;
  const fold = e.closest('details:not([open])');
  if (fold && !(e.tagName === 'SUMMARY' && e.parentElement === fold)) return false;
  return e.checkVisibility ? e.checkVisibility({ visibilityProperty: true }) : true;
}

/** Before a window redraws: which of its buttons had the highlight. */
export function rememberFocus(root) {
  const a = document.activeElement;
  if (!a || !root.contains(a)) return null;
  return { i: focusables(root).indexOf(a), text: a.textContent };
}

/** After it redraws: the same button again (by its words; else the one in the same place). */
export function restoreFocus(root, memo) {
  if (!memo) return;
  const list = focusables(root);
  const near = list[memo.i];
  const same = near?.textContent === memo.text ? near : list.find((e) => e.textContent === memo.text) ?? list[Math.min(memo.i, list.length - 1)];
  same?.focus({ preventScroll: true });
}

/** Highlight a window's main button (else its first). */
export function focusFirst(root) {
  const list = focusables(root);
  const first = list.find((e) => e.classList.contains('primary')) ?? list[0];
  first?.focus({ preventScroll: true });
  first?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

export const inPadMode = () => padMode;

let padMode = false;
function setPadMode(on) {
  if (padMode === on) return;
  padMode = on;
  document.body.classList.toggle('pad-mode', on);
}
addEventListener('mousemove', (e) => { if (e.movementX || e.movementY) setPadMode(false); });
addEventListener('mousedown', () => setPadMode(false));

export class PadNav {
  constructor() {
    this.prev = [];
    this.held = null; // { dir, next } while a direction is held
  }

  /**
   * One frame with the pad over `root` (an open window, the title screen): returns the set of
   * buttons it used, so the game doesn't also treat them as attack/roll/...
   */
  update(pad, root, now = performance.now() / 1000) {
    const used = new Set();
    const kb = oskRoot(); // the on-screen keyboard is up: the pad works its keys (osk.js)
    if (kb) root = kb;
    const down = (i) => !!pad.buttons[i]?.pressed;
    const pressed = (i) => down(i) && !this.prev[i];
    const ax = pad.axes[0] ?? 0, ay = pad.axes[1] ?? 0;
    const dir = down(UP) || ay < -0.5 ? 'up' : down(DOWN) || ay > 0.5 ? 'down' : down(LEFT) || ax < -0.5 ? 'left' : down(RIGHT) || ax > 0.5 ? 'right' : null;
    if (dir) {
      setPadMode(true);
      if (this.held?.dir !== dir) { this.held = { dir, next: now + REPEAT_DELAY }; this.step(root, dir); }
      else if (now >= this.held.next) { this.held.next = now + REPEAT_EVERY; this.step(root, dir); }
      for (const i of [UP, DOWN, LEFT, RIGHT]) used.add(i);
    } else this.held = null;

    if (kb) for (const i of [B, 2, 3, 9]) if (pressed(i) && oskButton(i)) used.add(i); // (B delete, X space, Y shift, Start done)
    if (pressed(A)) {
      setPadMode(true);
      const f = this.current(root);
      if (!f) this.focusFirst(root);
      else if (isTextBox(f)) openOsk(f); // (no keyboard needed: type on screen)
      else f.click();
      used.add(A);
    }
    if (pressed(B) && !kb) {
      setPadMode(true);
      dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape' })); // back out, like Esc
      dispatchEvent(new KeyboardEvent('keyup', { code: 'Escape', key: 'Escape' }));
      used.add(B);
    }
    if (!kb && (pressed(LB) || pressed(RB))) { this.switchTab(root, pressed(RB) ? 1 : -1); used.add(LB); used.add(RB); }
    pad.buttons.forEach((b, i) => { this.prev[i] = b.pressed; });
    return used;
  }

  current(root) {
    const a = document.activeElement;
    return a && root.contains(a) && a.matches(FOCUSABLE) && shown(a) ? a : null;
  }

  focusFirst(root) {
    focusFirst(root);
  }

  focus(e) {
    if (!e) return;
    e.focus({ preventScroll: true });
    e.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  step(root, dir) {
    const from = this.current(root);
    if (!from) return this.focusFirst(root);
    if (from.type === 'range' && (dir === 'left' || dir === 'right')) { // a slider: left/right slide it
      const step = Number(from.step) || 1;
      from.value = String(Number(from.value) + (dir === 'right' ? step : -step));
      from.dispatchEvent(new Event('input', { bubbles: true }));
      from.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }
    const [dx, dy] = DIRS[dir];
    const r = from.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    let best = null, bestScore = Infinity;
    for (const e of focusables(root)) {
      if (e === from) continue;
      const q = e.getBoundingClientRect();
      const ex = q.left + q.width / 2, ey = q.top + q.height / 2;
      // how far along the way we're going (edge to edge), and how far off to the side
      const along = dx ? (dx > 0 ? q.left - r.right : r.left - q.right) : (dy > 0 ? q.top - r.bottom : r.top - q.bottom);
      const centre = dx ? (ex - cx) * dx : (ey - cy) * dy;
      if (centre <= 4) continue; // not that way
      const overlap = dx ? Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top) : Math.min(r.right, q.right) - Math.max(r.left, q.left);
      const side = overlap > 0 ? 0 : Math.abs(dx ? ey - cy : ex - cx);
      const score = Math.max(0, along) + side * 2;
      if (score < bestScore) { bestScore = score; best = e; }
    }
    this.focus(best);
  }

  switchTab(root, by) {
    const tabs = root.querySelector('.tabs');
    if (!tabs) return;
    const list = [...tabs.querySelectorAll('button')];
    const at = list.findIndex((b) => b.classList.contains('selected'));
    const next = list[(Math.max(0, at) + by + list.length) % list.length];
    if (next && next !== list[at]) { next.click(); setTimeout(() => this.focus(root.querySelector('.tabs button.selected')), 0); } // (the window redrew)
  }
}
