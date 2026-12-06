// An on-screen keyboard for playing with only a gamepad (a console): pressing (A) on a text box while
// using a pad (padnav.js) opens it under the box. D-pad/stick move, (A) types the key, (B) deletes,
// (X) space, (Y) shift, Start or Done finishes. A real keyboard keeps working alongside it.

const ROWS = [
  [...'1234567890'],
  [...'qwertyuiop'],
  [...'asdfghjkl\''],
  [...'zxcvbnm-.', '⌫'],
  ['⇧ Shift', 'Space', 'Done'],
];

let open = null; // { el, input, shift }

/** The keyboard's panel while it's up (padnav moves between its keys instead of the page's). */
export const oskRoot = () => (open?.el.isConnected ? open.el : null);

/** Does this element take typing (a text box, not a slider or a checkbox)? */
export function isTextBox(e) {
  return (e?.tagName === 'INPUT' && !['range', 'checkbox', 'radio', 'button', 'submit', 'file', 'color'].includes(e.type)) || e?.tagName === 'TEXTAREA';
}

export function openOsk(input) {
  closeOsk();
  const el = document.createElement('div');
  el.className = 'osk panel';
  open = { el, input, shift: !input.value };
  for (const row of ROWS) {
    const r = document.createElement('div');
    r.className = 'osk-row';
    for (const key of row) {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.key = key;
      b.className = key.length > 1 ? 'wide' : '';
      if (key === 'Done') b.classList.add('primary');
      b.addEventListener('mousedown', (e) => e.preventDefault()); // (clicking a key keeps the box's caret)
      b.addEventListener('click', () => press(key));
      r.append(b);
    }
    el.append(r);
  }
  document.body.append(el);
  place();
  label();
  el.querySelector('[data-key="q"]').focus({ preventScroll: true });
}

export function closeOsk() {
  if (!open) return;
  const { el, input } = open;
  open = null;
  el.remove();
  if (input.isConnected) input.focus({ preventScroll: true });
}

/** A pad button while the keyboard is up: (B) delete, (X) space, (Y) shift, Start done. */
export function oskButton(i) {
  if (!open) return false;
  const key = { 1: '⌫', 2: 'Space', 3: '⇧ Shift', 9: 'Done' }[i];
  if (!key) return false;
  press(key);
  return true;
}

function press(key) {
  const { input } = open;
  if (!input.isConnected) return closeOsk();
  if (key === 'Done') return closeOsk();
  if (key === '⇧ Shift') { open.shift = !open.shift; return label(); }
  let v = input.value;
  if (key === '⌫') v = v.slice(0, -1);
  else {
    const ch = key === 'Space' ? ' ' : open.shift ? key.toUpperCase() : key;
    if (input.maxLength > 0 && v.length >= input.maxLength) return;
    v += ch;
    if (open.shift && key !== 'Space') { open.shift = false; label(); } // (one capital, like a phone)
  }
  input.value = v;
  input.dispatchEvent(new Event('input', { bubbles: true })); // (the page reacts as if typed)
}

/** Keys show capitals while shift is on. */
function label() {
  for (const b of open.el.querySelectorAll('button')) {
    const k = b.dataset.key;
    b.textContent = k.length === 1 ? (open.shift ? k.toUpperCase() : k) : k;
    if (k === '⇧ Shift') b.classList.toggle('selected', open.shift);
  }
}

/** Just under the box (or above it, if the box is low on the screen). */
function place() {
  const r = open.input.getBoundingClientRect(), el = open.el;
  const w = el.offsetWidth, h = el.offsetHeight;
  el.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2))}px`;
  el.style.top = `${r.bottom + 8 + h < innerHeight ? r.bottom + 8 : Math.max(8, r.top - h - 8)}px`;
}
