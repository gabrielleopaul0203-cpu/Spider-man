// SPIDERMAN : curseur de visée central, bouton de toile, visée exacte.
// S'appuie sur les points d'accroche exposés par le jeu dans window.__sv (voir tools/patch_game.py).
const sv = window.__sv || (window.__sv = {});

const RAY = 140;          // portée du rayon de visée depuis la caméra (m)
const REACH = 110;        // portée maximale de la toile depuis la main (m)
const MIN_REACH = 4;      // en dessous, le jeu refuse l'accroche
const MIN_RISE = 1.0;     // le point doit être au moins 1 m au-dessus de la main
const HAND = 1.28;        // hauteur de la main au-dessus des pieds (m)
const nearby = [];

/* ---------- Rayon passant par le centre de l'écran ---------- */
function ray() {
  const cam = sv.camera;
  if (!cam || !cam.matrixWorld || !cam.projectionMatrixInverse) return null;
  const m = cam.matrixWorld.elements, p = cam.projectionMatrixInverse.elements;
  const vw = p[11] * 0.5 + p[15];
  if (!vw) return null;
  const x = (p[8] * 0.5 + p[12]) / vw, y = (p[9] * 0.5 + p[13]) / vw, z = (p[10] * 0.5 + p[14]) / vw;
  const l = Math.hypot(x, y, z) || 1;
  const dx = x / l, dy = y / l, dz = z / l;
  return {
    o: { x: m[12], y: m[13], z: m[14] },
    d: { x: m[0] * dx + m[4] * dy + m[8] * dz, y: m[1] * dx + m[5] * dy + m[9] * dz, z: m[2] * dx + m[6] * dy + m[10] * dz },
  };
}

/* La toile ne s'accroche que sur les surfaces « grip » (immeubles, piliers, murs de pont). */
function gripAt(geo, P) {
  geo.query(P.x - 0.7, P.z - 0.7, P.x + 0.7, P.z + 0.7, nearby, P.y - 0.7, P.y + 0.7);
  for (const s of nearby) {
    if (!s.grip || s.dynamic || s.player === false) continue;
    if (P.y < s.minY - 0.7 || P.y > s.maxY + 0.7) continue;
    if (geo.overlap(s, P.x, P.z, 0.65)) return true;
  }
  return false;
}

/* Que vise le curseur ? state = none (rien) | solid (une surface sans prise) | ok (accrochable) */
export function probeRay(r) {
  const ctl = sv.ctl;
  if (!r || !ctl || !ctl.geo || !ctl.position) return { state: "none" };
  const geo = ctl.geo, pos = ctl.position;
  const end = { x: r.o.x + r.d.x * RAY, y: r.o.y + r.d.y * RAY, z: r.o.z + r.d.z * RAY };
  const t = geo.cast(r.o, end, 0.05, true);
  if (!(t < RAY - 0.01)) return { state: "none" };
  const P = { x: r.o.x + r.d.x * t, y: r.o.y + r.d.y * t, z: r.o.z + r.d.z * t };
  const hand = { x: pos.x, y: pos.y + HAND, z: pos.z };
  const dist = Math.hypot(P.x - hand.x, P.y - hand.y, P.z - hand.z);
  const ok = dist >= MIN_REACH && dist <= REACH && P.y - hand.y >= MIN_RISE
    && gripAt(geo, P) && !geo.occluded(hand, P);
  return { state: ok ? "ok" : "solid", point: P, dist };
}

export const probe = () => probeRay(ray());

sv.exact = true;
sv.ray = ray;
sv.probeRay = probeRay;
sv.probe = probe;
sv.target = () => {
  const r = probe();
  return r.state === "ok" ? r.point : null;
};

/* ---------- Interface : curseur et bouton ---------- */
const NS = "http://www.w3.org/2000/svg";
const cross = document.createElement("div");
cross.id = "sv-cross";
cross.setAttribute("aria-hidden", "true");
cross.innerHTML = `<svg viewBox="-28 -28 56 56">
  <circle class="ring" r="9"/>
  <g class="tick-set">
    <path class="tick" d="M-16 -16l-5 -5M16 -16l5 -5M-16 16l-5 5M16 16l5 5"/>
  </g>
  <circle class="dot" r="1.9"/>
</svg>`;

const btn = document.createElement("button");
btn.id = "sv-web";
btn.type = "button";
btn.setAttribute("aria-label", "Toile");
btn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d="M12 12L12 2M12 12l8.5-5M12 12l8.5 5M12 12L12 22M12 12l-8.5 5M12 12L3.5 7"/>
  <path d="M12 6.6l4.7 2.7v5.4L12 17.4l-4.7-2.7V9.3z"/>
</svg><span>Toile</span><kbd>E</kbd>`;
document.body.append(cross, btn);

/* ---------- Envoi de la toile : on réutilise l'entrée « grip » du jeu (touche E) ---------- */
let held = 0;   // nombre de sources qui tiennent la toile (bouton, clic)
function key(type) {
  window.dispatchEvent(new KeyboardEvent(type, { code: "KeyE", key: "e", bubbles: true, cancelable: true }));
}
function hold(on) {
  const before = held > 0;
  held = Math.max(0, held + (on ? 1 : -1));
  if (!before && held > 0) key("keydown");
  else if (before && held === 0) key("keyup");
  btn.classList.toggle("down", held > 0);
  cross.classList.toggle("fire", held > 0);
}

// Bouton à l'écran (souris libre ou tactile).
let btnDown = false;
btn.addEventListener("pointerdown", (e) => {
  if (e.button > 0) return;
  e.preventDefault();
  try { btn.setPointerCapture(e.pointerId); } catch {}
  if (!btnDown) { btnDown = true; hold(true); }
});
const btnUp = () => { if (btnDown) { btnDown = false; hold(false); } };
for (const t of ["pointerup", "pointercancel", "lostpointercapture"]) btn.addEventListener(t, btnUp);
btn.addEventListener("contextmenu", (e) => e.preventDefault());

// Clic gauche quand la souris est capturée par le jeu (le bouton n'est alors plus cliquable).
let mouseDown = false;
addEventListener("mousedown", (e) => {
  if (e.button !== 0 || !document.pointerLockElement || mouseDown) return;
  mouseDown = true; hold(true);
}, true);
const mouseUp = () => { if (mouseDown) { mouseDown = false; hold(false); } };
addEventListener("mouseup", mouseUp, true);
addEventListener("blur", () => { mouseUp(); btnUp(); });
document.addEventListener("pointerlockchange", mouseUp);

/* ---------- Boucle d'affichage ---------- */
const hubEl = () => document.getElementById("hub");
function playing() {
  const dawn = document.getElementById("dawn");
  if (dawn && !dawn.classList.contains("ready") && !dawn.hidden) return false;
  const hub = hubEl();
  if (hub && !hub.hidden) return false;
  if (!sv.ctl || !sv.input || sv.input.paused) return false;
  return true;
}
let lastState = "";
function frame() {
  const on = playing();
  cross.classList.toggle("on", on);
  btn.classList.toggle("on", on);
  if (on) {
    let state = "none";
    try { state = probe().state; } catch { state = "none"; }
    if (state !== lastState) { cross.dataset.state = state; lastState = state; }
    btn.classList.toggle("hooked", !!sv.ctl.action?.anchor);
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
