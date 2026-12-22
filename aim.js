// SPIDERMAN : curseur de visée central et sonde de visée exacte (ce que le curseur désigne, accrochable ou non).
// Les toiles clic gauche / clic droit sont gérées par game/webs.js ; ici on ne fait que viser et afficher.
// S'appuie sur les points d'accroche exposés par le jeu dans window.__sv (voir tools/patch_game.py).
const sv = window.__sv || (window.__sv = {});

const RAY = 140;          // portée du rayon de visée depuis la caméra (m)
const REACH = 110;        // portée maximale de la toile depuis la main (m)
const MIN_REACH = 4;      // en dessous, le jeu refuse l'accroche
const MIN_RISE = 1.0;     // le point doit être au moins 1 m au-dessus de la main (en l'air)
const MIN_RISE_GROUND = 6; // depuis le sol le départ est un saut : il faut une prise bien plus haute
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
  const mode = ctl.action?.mode, rise = mode === "ground" || mode === "land" ? MIN_RISE_GROUND : MIN_RISE;
  const ok = dist >= MIN_REACH && dist <= REACH && P.y - hand.y >= rise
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

/* ---------- Interface : curseur (deux pastilles = les deux mains) ---------- */
const cross = document.createElement("div");
cross.id = "sv-cross";
cross.setAttribute("aria-hidden", "true");
cross.innerHTML = `<svg viewBox="-28 -28 56 56">
  <circle class="ring" r="9"/>
  <g class="tick-set">
    <path class="tick" d="M-16 -16l-5 -5M16 -16l5 -5M-16 16l-5 5M16 16l5 5"/>
  </g>
  <circle class="dot" r="1.9"/>
  <circle class="pip pl" cx="-15" cy="0" r="2.1"/>
  <circle class="pip pr" cx="15" cy="0" r="2.1"/>
</svg>`;
document.body.append(cross);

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
  if (on) {
    let state = "none";
    try { state = probe().state; } catch { state = "none"; }
    if (state !== lastState) { cross.dataset.state = state; lastState = state; }
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
