// SPIDERMAN : curseur de visée central et sonde de visée exacte (ce que le curseur désigne, à portée ou non).
// Les toiles clic gauche / clic droit sont gérées par game/webs.js ; ici on ne fait que viser et afficher.
// S'appuie sur les points d'accroche exposés par le jeu dans window.__sv (voir tools/patch_game.py).
const sv = window.__sv || (window.__sv = {});

const BASE_REACH = 140;   // portée de base si le module des toiles n'est pas encore chargé (m)
const HAND = 1.28;        // hauteur de la main au-dessus des pieds (m)
const STREET = -19.2;     // hauteur de la rue : le sol n'est pas un objet de collision, on le calcule
const CHUNK = 40;         // le rayon est testé par tronçons (beaucoup plus rapide qu'une grande zone)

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

const along = (r, t) => ({ x: r.o.x + r.d.x * t, y: r.o.y + r.d.y * t, z: r.o.z + r.d.z * t });

/* Distance (depuis la caméra) à la rue, si le rayon descend vers elle. L'eau n'est pas une surface. */
function streetHit(ctl, r) {
  if (!(r.d.y < -1e-4)) return Infinity;
  const t = (STREET - r.o.y) / r.d.y;
  if (!(t > 0)) return Infinity;
  const p = along(r, t);
  return Number.isFinite(ctl.street(p.x, p.z)) ? t : Infinity;
}

/* Que vise le curseur ? Première surface rencontrée, quelle qu'elle soit (mur, toit, rue, sol, objet...).
   state = none (ciel, eau) | far (surface hors de portée) | ok (la toile s'accroche à ce point précis) */
export function probeRay(r, reach = sv.reach?.() ?? BASE_REACH) {
  const ctl = sv.ctl;
  if (!r || !ctl || !ctl.geo || !ctl.position) return { state: "none" };
  const geo = ctl.geo, pos = ctl.position;
  const hand = { x: pos.x, y: pos.y + HAND, z: pos.z };
  // on ignore ce qui se trouve entre la caméra et le personnage
  const t0 = Math.max(0, (hand.x - r.o.x) * r.d.x + (hand.y - r.o.y) * r.d.y + (hand.z - r.o.z) * r.d.z - 0.6);
  const ground = streetHit(ctl, r);
  const last = Math.min(t0 + reach + CHUNK, ground);
  let t = ground;
  for (let a = t0; a < last; a += CHUNK) {
    const b = Math.min(last, a + CHUNK);
    const c = geo.cast(along(r, a), along(r, b), 0.05, true);
    if (c < b - a - 0.01) { t = a + c; break; }
  }
  if (!Number.isFinite(t)) return { state: "none" };
  const P = along(r, t);
  const dist = Math.hypot(P.x - hand.x, P.y - hand.y, P.z - hand.z);
  return { state: dist <= reach ? "ok" : "far", point: P, dist, reach };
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
  <g class="arcs">
    <path class="arc" d="M-16 -7a17.5 17.5 0 0 1 9 -9"/>
    <path class="arc" d="M7 -16a17.5 17.5 0 0 1 9 9"/>
    <path class="arc" d="M16 7a17.5 17.5 0 0 1 -9 9"/>
    <path class="arc" d="M-7 16a17.5 17.5 0 0 1 -9 -9"/>
  </g>
  <circle class="dot" r="1.9"/>
  <circle class="pip pl" cx="-24.5" cy="0" r="2.1"/>
  <circle class="pip pr" cx="24.5" cy="0" r="2.1"/>
</svg>`;
document.body.append(cross);

/* Pulse de tir : relancé à CHAQUE toile tirée (appelé par game/webs.js press()),
   y compris la 2e toile pendant que la 1re est tenue. WAAPI plutôt qu'une classe CSS :
   .fire reste actif tant qu'une toile est tenue, donc une animation CSS sur .fire
   ne se relancerait pas au 2e tir. On annule le pulse précédent avant d'en lancer un nouveau. */
const arcs = cross.querySelector(".arcs");
let pulseAnim = null;
sv.crossPulse = () => {
  if (!arcs?.animate || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const base = cross.dataset.state === "ok" ? 0.88 : 1.15;
  pulseAnim?.cancel();
  pulseAnim = arcs.animate([
    { transform: `scale(${base})`, opacity: 1 },
    { transform: "scale(.72)", opacity: 1, offset: 0.35 },
    { transform: "scale(1.08)", opacity: 0.55, offset: 0.7 },
    { transform: `scale(${base})`, opacity: 1 },
  ], { duration: 320, easing: "ease-out" });
};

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
let lastState = "", lastOn = null, lastProbe = 0;
function frame(now = 0) {
  requestAnimationFrame(frame);
  if (document.hidden) return;
  const on = playing();
  if (on !== lastOn) { cross.classList.toggle("on", on); lastOn = on; }
  // La sonde raycast la ville par tronçons : à chaque image elle mangeait le
  // CPU des petits PC. 20 Hz suffit pour la couleur du viseur ; le tir, lui,
  // refait une sonde exacte au moment du clic (game/webs.js press()).
  if (on && now - lastProbe >= 50) {
    lastProbe = now;
    let state = "none";
    try { state = probe().state; } catch { state = "none"; }
    if (state !== lastState) { cross.dataset.state = state; lastState = state; }
  }
}
requestAnimationFrame(frame);
