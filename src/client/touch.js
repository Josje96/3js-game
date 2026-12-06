// Touch controls for tablets and phones. They appear the first time the screen is touched:
//   - a thumbstick wherever your left thumb lands (left side of the screen): walk
//   - buttons on the right: attack, roll, interact (E), jump, potion, area spell
//   - small buttons at the top right: menu, character, pets
//   - drag anywhere else on the right side: turn and tilt the camera (like right-dragging); a quick
//     tap on the world attacks (like a click)
// The game's windows are ordinary buttons, so tapping them just works; tapping a text box brings up
// the tablet's own keyboard.

const STICK_RADIUS = 60;  // px the thumb moves the stick to its edge
const TAP_TIME = 0.25, TAP_SLOP = 12; // a tap: this quick, and moving less than this
const ACTIONS = [ // [action, label, class]
  ['attack', '⚔', 'big'], ['roll', '💨', ''], ['interact', '✋', ''], ['jump', '⤒', ''], ['potion', '🧪', ''], ['spell', '✨', ''],
];
const CORNER = [['menu', '☰'], ['sheet', '👤'], ['pets', '🐾']];

export class TouchControls {
  constructor(input, canvas) {
    this.input = input;
    this.stick = null; // { id, x0, y0 }
    this.cam = null;   // { id, x, y, t0, moved }
    this.root = div('touch');
    this.base = div('touch-stick');
    this.knob = div('touch-knob');
    this.base.append(this.knob);
    this.pad = div('touch-pad');
    for (const [action, label, cls] of ACTIONS) this.pad.append(this.button(action, label, cls));
    this.corner = div('touch-corner');
    for (const [action, label] of CORNER) this.corner.append(this.button(action, label, 'small'));
    this.root.append(this.base, this.pad, this.corner);
    document.body.append(this.root);
    // first touch anywhere: show the controls (and keep them: tablets also send mouse moves)
    this.onAnyTouch = () => document.body.classList.add('touch-mode');
    addEventListener('touchstart', this.onAnyTouch, { passive: true, capture: true });
    if (matchMedia('(pointer: coarse)').matches) this.onAnyTouch(); // (a tablet or phone: from the start)
    const opts = { passive: false };
    canvas.addEventListener('touchstart', (e) => this.start(e), opts);
    canvas.addEventListener('touchmove', (e) => this.move(e), opts);
    canvas.addEventListener('touchend', (e) => this.end(e), opts);
    canvas.addEventListener('touchcancel', (e) => this.end(e), opts);
    this.canvas = canvas;
  }

  button(action, label, cls) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `touch-btn ${cls}`;
    b.textContent = label;
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); b.classList.add('down'); this.input.pressed.add(action); });
    for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(ev, () => b.classList.remove('down'));
    return b;
  }

  start(e) {
    e.preventDefault(); // (no pretend mouse clicks: those would attack)
    for (const t of e.changedTouches) {
      if (!this.stick && t.clientX < innerWidth * 0.45) {
        this.stick = { id: t.identifier, x0: t.clientX, y0: t.clientY };
        this.base.style.left = `${t.clientX}px`;
        this.base.style.top = `${t.clientY}px`;
        this.base.classList.add('on');
        this.knob.style.transform = 'translate(-50%, -50%)';
      } else if (!this.cam) {
        this.cam = { id: t.identifier, x: t.clientX, y: t.clientY, x0: t.clientX, y0: t.clientY, t0: performance.now() / 1000 };
      }
    }
  }

  move(e) {
    e.preventDefault();
    for (const t of e.changedTouches) {
      if (this.stick?.id === t.identifier) {
        let dx = t.clientX - this.stick.x0, dy = t.clientY - this.stick.y0;
        const len = Math.hypot(dx, dy);
        if (len > STICK_RADIUS) { dx *= STICK_RADIUS / len; dy *= STICK_RADIUS / len; }
        this.knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
        const k = Math.min(1, len / STICK_RADIUS) < 0.15 ? 0 : 1 / STICK_RADIUS;
        this.input.touchMove = { x: dx * k, z: dy * k };
      } else if (this.cam?.id === t.identifier) {
        this.input.turn += t.clientX - this.cam.x;
        this.input.tilt += t.clientY - this.cam.y;
        this.cam.x = t.clientX;
        this.cam.y = t.clientY;
      }
    }
  }

  end(e) {
    e.preventDefault();
    for (const t of e.changedTouches) {
      if (this.stick?.id === t.identifier) {
        this.stick = null;
        this.input.touchMove = null;
        this.base.classList.remove('on');
      } else if (this.cam?.id === t.identifier) {
        const quick = performance.now() / 1000 - this.cam.t0 < TAP_TIME && Math.hypot(t.clientX - this.cam.x0, t.clientY - this.cam.y0) < TAP_SLOP;
        if (quick) this.input.pressed.add(this.input.barMode ? 'bar' : 'attack'); // (a tap on the world: like a click)
        this.cam = null;
      }
    }
  }

  dispose() {
    removeEventListener('touchstart', this.onAnyTouch, { capture: true });
    this.root.remove();
  }
}

function div(cls) {
  const d = document.createElement('div');
  d.className = cls;
  return d;
}
