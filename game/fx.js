// Effets visuels legers (particules, anneaux, rayons, arcs de coup) + nombres de degats en DOM.
import { sv, rand, TAU, el, toScreen } from './util.js';

let T, UP, geo = {}, pools = {}, live = [], texts = [], textLayer;
const ADD = 2, DOUBLE = 2;

export function init() {
  T = sv().T; UP = new T.V3(0, 1, 0);
  geo.sphere = new T.Sphere(1, 6, 4);
  geo.tube = new T.Cyl(1, 1, 1, 18, 1, true);
  geo.arc = new T.Cyl(1, 1, 0.5, 14, 1, true, 0, 2.1);
  geo.disc = new T.Circle(1, 20);
  textLayer = el('div', { id: 'sv-fxtext' });
  document.body.append(textLayer);
}

function grab(kind) {
  const p = pools[kind] || (pools[kind] = []);
  let m = p.pop();
  if (!m) {
    const mat = new T.Basic({ color: 0xffffff, transparent: true, opacity: 1, depthWrite: false, blending: ADD, side: DOUBLE });
    m = new T.Mesh(geo[kind], mat); m.frustumCulled = false; m.renderOrder = 12; m.userData.kind = kind;
  }
  m.visible = true; m.material.opacity = 1; m.scale.set(1, 1, 1); m.rotation.set(0, 0, 0); m.quaternion.set(0, 0, 0, 1);
  (sv().scene).add(m);
  return m;
}
function drop(m) { m.visible = false; m.parent?.remove(m); (pools[m.userData.kind] ||= []).push(m); }
function add(m, dur, update) { live.push({ m, t: 0, dur, update }); return m; }

export function spark(p, color = 0xffd070, n = 8, speed = 7, life = 0.45, size = 0.13) {
  for (let i = 0; i < n; i++) {
    const m = grab('sphere'); m.material.color.setHex(color); m.position.copy(p); m.scale.setScalar(size);
    const v = new T.V3(rand(-1, 1), rand(-0.2, 1.1), rand(-1, 1)).normalize().multiplyScalar(speed * rand(0.4, 1));
    add(m, life * rand(0.7, 1.2), (f, dt) => { v.y -= 14 * dt; m.position.addScaledVector(v, dt); m.material.opacity = 1 - f; m.scale.setScalar(size * (1 - f * 0.6)); });
  }
}
export function flash(p, color = 0xffffff, size = 1.2, dur = 0.18) {
  const m = grab('sphere'); m.material.color.setHex(color); m.position.copy(p);
  add(m, dur, f => { m.scale.setScalar(size * (0.4 + f)); m.material.opacity = (1 - f) * 0.9; });
}
export function ring(p, color = 0xffffff, r = 4, dur = 0.4, h = 0.35) {
  const m = grab('tube'); m.material.color.setHex(color); m.position.copy(p);
  add(m, dur, f => { const s = r * (0.15 + 0.85 * Math.sqrt(f)); m.scale.set(s, h, s); m.material.opacity = (1 - f) * 0.85; });
}
export function beam(a, b, color = 0xffffff, dur = 0.14, w = 0.05) {
  const m = grab('tube'); m.material.color.setHex(color);
  const d = b.clone().sub(a), len = d.length(); if (len < 0.01) { drop(m); return; }
  d.multiplyScalar(1 / len); m.position.copy(a).addScaledVector(d, len / 2); m.quaternion.setFromUnitVectors(UP, d);
  add(m, dur, f => { const k = w * (1 - f * 0.7); m.scale.set(k, len, k); m.material.opacity = 1 - f; });
}
export function slash(p, yaw, color = 0xcfe9ff, tilt = 0, r = 1.8, dur = 0.2) {
  const m = grab('arc'); m.material.color.setHex(color); m.position.copy(p); m.rotation.set(tilt, yaw - 1.05, 0);
  add(m, dur, f => { const s = r * (0.7 + 0.5 * f); m.scale.set(s, 0.6 + 0.6 * f, s); m.material.opacity = (1 - f) * 0.9; });
}
export function disc(p, color, r, dur) {
  const m = grab('disc'); m.material.color.setHex(color); m.position.copy(p); m.rotation.x = -Math.PI / 2;
  add(m, dur, f => { m.scale.setScalar(r * (0.5 + 0.5 * f)); m.material.opacity = (1 - f) * 0.5; });
}

/** Nombre/texte flottant ancre dans le monde. */
export function text(p, str, cls = '') {
  let t = texts.find(x => !x.on);
  if (!t) { if (texts.length >= 16) return; t = { n: el('div', { class: 'sv-ft' }), on: false, p: new T.V3(), t: 0 }; textLayer.append(t.n); texts.push(t); }
  t.on = true; t.t = 0; t.p.copy(p); t.n.className = 'sv-ft ' + cls; t.n.textContent = str; t.n.style.display = 'block';
}

export function update(dt) {
  for (let i = live.length - 1; i >= 0; i--) {
    const e = live[i]; e.t += dt; const f = Math.min(1, e.t / e.dur);
    e.update(f, dt);
    if (f >= 1) { drop(e.m); live.splice(i, 1); }
  }
  const s = {};
  for (const t of texts) if (t.on) {
    t.t += dt; if (t.t > 0.9) { t.on = false; t.n.style.display = 'none'; continue; }
    toScreen(t.p, s);
    if (!s.front) { t.n.style.display = 'none'; continue; }
    t.n.style.display = 'block';
    t.n.style.transform = `translate(${s.x}px,${s.y - 20 - t.t * 46}px) translate(-50%,-50%) scale(${1 + Math.max(0, 0.25 - t.t) * 2})`;
    t.n.style.opacity = String(Math.min(1, (0.9 - t.t) * 3));
  }
}
export function clear() {
  for (const e of live) drop(e.m); live.length = 0;
  for (const t of texts) { t.on = false; t.n.style.display = 'none'; }
}
export function dispose() { clear(); textLayer?.remove(); }
