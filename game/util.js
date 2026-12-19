// Utilitaires partages : maths, DOM, evenements, requetes sur le monde de collision.
export const sv = () => window.__sv;
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const TAU = Math.PI * 2;
export const rand = (a, b) => a + Math.random() * (b - a);
export const pick = a => a[Math.floor(Math.random() * a.length)];
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const angDiff = (a, b) => { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; };

export function el(tag, props, ...kids) {
  const e = document.createElement(tag);
  if (props) for (const k in props) {
    const v = props[k];
    if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v;
    else if (k === 'style') e.style.cssText = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c != null) e.append(c.nodeType ? c : document.createTextNode(c));
  return e;
}

export const bus = new EventTarget();
export const emit = (n, detail) => bus.dispatchEvent(new CustomEvent(n, { detail }));
export const on = (n, f) => { bus.addEventListener(n, f); return () => bus.removeEventListener(n, f); };

// --- monde ---
const _q = [];
export function groundAt(x, z) {
  const s = sv().ctl.street(x, z);
  return Number.isFinite(s) ? s : null;
}
/** Renvoie l'altitude du sol si l'emplacement est libre de tout batiment/obstacle fixe (rayon r), sinon null. */
export function spotFree(x, z, r = 4, h = 3.5) {
  const gy = groundAt(x, z);
  if (gy === null) return null;
  sv().ctl.geo.query(x - r, z - r, x + r, z + r, _q, gy - 2, gy + h);
  for (let i = 0; i < _q.length; i++) if (!_q[i].dynamic) return null;
  return gy;
}
/** Nombre d'objets fixes autour (pour rester dans la ville dense). */
export function density(x, z, r = 70) {
  const a = [];
  sv().ctl.geo.query(x - r, z - r, x + r, z + r, a, -30, 2000);
  return a.length;
}
/** Altitude du toit / de la surface la plus haute au point (x,z), ou le sol. */
export function topAt(x, z, fromY = 700) {
  const { ctl, T } = sv();
  const g = groundAt(x, z); if (g === null) return null;
  const a = new T.V3(x, fromY, z), b = new T.V3(x, g - 1, z);
  const d = ctl.geo.cast(a, b, 0.25, true);
  return d < fromY - g + 0.9 ? fromY - d : g;
}
export function los(a, b) { try { return !sv().ctl.geo.occluded(a, b); } catch { return true; } }

/** Trouve des emplacements de rue libres autour d'un centre. */
export function findSpots(cx, cz, minR, maxR, n, { r = 6, minDensity = 6, avoid = [], inset = 0 } = {}) {
  const out = [];
  for (let tries = 0; tries < 900 && out.length < n; tries++) {
    const a = Math.random() * TAU, d = rand(minR, maxR);
    const x = Math.round((cx + Math.cos(a) * d) / 2) * 2, z = Math.round((cz + Math.sin(a) * d) / 2) * 2;
    if (x < -830 + inset || x > 700 - inset || z < -830 + inset || z > 700 - inset) continue;
    const gy = spotFree(x, z, r);
    if (gy === null) continue;
    if (density(x, z, 90) < minDensity) continue;
    if (out.some(o => Math.hypot(o.x - x, o.z - z) < 90)) continue;
    if (avoid.some(o => Math.hypot(o.x - x, o.z - z) < 60)) continue;
    out.push({ x, z, y: gy });
  }
  return out;
}

/** Projette un point monde sur l'ecran : {x,y,front,ndcz}. */
export function toScreen(v, out = {}) {
  const { camera, T } = sv();
  const p = _pv || (_pv = new T.V3());
  p.copy(v).applyMatrix4(camera.matrixWorldInverse);
  out.front = p.z < -0.05;
  p.copy(v).project(camera);
  out.x = (p.x * 0.5 + 0.5) * innerWidth; out.y = (-p.y * 0.5 + 0.5) * innerHeight;
  return out;
}
let _pv;
