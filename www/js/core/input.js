// One state object fed by touch, keyboard and mouse.
export class Input {
  constructor(surface, stick, knob) {
    this.move = { x: 0, y: 0 };
    this.look = { x: 0, y: 0 };
    this.held = new Set();
    this.presses = [];
    this.keys = new Set();
    this.lastLook = -10;
    this.stick = stick;
    this.knob = knob;
    this.enabled = false;

    const keyMap = {
      KeyJ: 'attack', KeyK: 'block', KeyC: 'roll', KeyE: 'mount', KeyQ: 'weapon',
      Digit1: 'follow', Digit2: 'charge', Digit3: 'hold', Digit4: 'wall', Digit5: 'volley', Digit6: 'flank',
      KeyM: 'map', Escape: 'pause', KeyR: 'recruit', Space: 'attack', KeyF: 'use', KeyT: 'court',
    };
    addEventListener('keydown', (e) => {
      this.keys.add(e.code);
      const a = keyMap[e.code];
      if (a) {
        e.preventDefault();
        if (!e.repeat) this.press(a);
        this.held.add(a);
      }
    });
    addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      const a = keyMap[e.code];
      if (a) this.held.delete(a);
    });
    addEventListener('blur', () => { this.keys.clear(); this.held.clear(); });

    let stickId = null, lookId = null, origin = null, last = null, moved = 0;
    let pinchId = null, pinchAt = null, pinchGap = 0;
    surface.addEventListener('pointerdown', (e) => {
      surface.setPointerCapture?.(e.pointerId);
      if (e.pointerType !== 'mouse' && e.clientX < innerWidth * 0.45 && stickId === null) {
        stickId = e.pointerId;
        origin = { x: e.clientX, y: e.clientY };
        stick.style.left = `${e.clientX}px`;
        stick.style.top = `${e.clientY}px`;
        stick.classList.add('on');
      } else if (e.pointerType === 'mouse' && e.button === 2) {
        this.held.add('block');
      } else if (lookId === null) {
        lookId = e.pointerId;
        last = { x: e.clientX, y: e.clientY };
        moved = 0;
      } else if (pinchId === null) {
        // a second finger on the view: pinch to zoom
        pinchId = e.pointerId;
        pinchAt = { x: e.clientX, y: e.clientY };
        pinchGap = Math.hypot(pinchAt.x - last.x, pinchAt.y - last.y);
      }
    });
    surface.addEventListener('pointermove', (e) => {
      if (e.pointerId === stickId) {
        let dx = e.clientX - origin.x, dy = e.clientY - origin.y;
        const d = Math.hypot(dx, dy), max = 56;
        if (d > max) { dx *= max / d; dy *= max / d; }
        knob.style.transform = `translate(${dx}px, ${dy}px)`;
        this.stickValue = { x: dx / max, y: -dy / max };
      } else if (e.pointerId === pinchId) {
        pinchAt = { x: e.clientX, y: e.clientY };
        const gap = Math.hypot(pinchAt.x - last.x, pinchAt.y - last.y);
        this.zoom = (this.zoom || 0) + (pinchGap - gap) / 45;
        pinchGap = gap;
      } else if (e.pointerId === lookId && pinchId !== null) {
        last = { x: e.clientX, y: e.clientY };
      } else if (e.pointerId === lookId) {
        const dx = e.clientX - last.x, dy = e.clientY - last.y;
        moved += Math.abs(dx) + Math.abs(dy);
        this.look.x += dx;
        this.look.y += dy;
        last = { x: e.clientX, y: e.clientY };
      }
    });
    const end = (e) => {
      if (e.pointerId === stickId) {
        stickId = null;
        this.stickValue = null;
        stick.classList.remove('on');
        knob.style.transform = '';
      }
      if (e.pointerId === pinchId) pinchId = null;
      if (e.pointerId === lookId) {
        pinchId = null;
        lookId = null;
        if (e.pointerType === 'mouse' && moved < 6 && e.type === 'pointerup') this.press('attack');
      }
      if (e.pointerType === 'mouse' && e.button === 2) this.held.delete('block');
    };
    surface.addEventListener('pointerup', end);
    surface.addEventListener('pointercancel', end);
    surface.addEventListener('contextmenu', (e) => e.preventDefault());
    surface.addEventListener('wheel', (e) => { this.zoom = (this.zoom || 0) + Math.sign(e.deltaY); }, { passive: true });
  }

  // on-screen buttons
  bind(el, action, hold = false) {
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.press(action);
      if (hold) {
        this.held.add(action);
        el.setPointerCapture?.(e.pointerId);
      }
    });
    const release = () => this.held.delete(action);
    el.addEventListener('pointerup', release);
    el.addEventListener('pointercancel', release);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  press(action) { this.presses.push(action); }

  read() {
    const k = this.keys;
    let x = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    let y = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    if (x || y) {
      const d = Math.hypot(x, y);
      const gait = k.has('ShiftLeft') || k.has('ShiftRight') ? 0.45 : 1;
      x = (x / d) * gait;
      y = (y / d) * gait;
    } else if (this.stickValue) ({ x, y } = this.stickValue);
    this.move.x = x;
    this.move.y = y;
    const out = { move: this.move, look: { x: this.look.x, y: this.look.y }, presses: this.presses, held: this.held, zoom: this.zoom || 0 };
    this.look.x = this.look.y = 0;
    this.zoom = 0;
    this.presses = [];
    return out;
  }
}
