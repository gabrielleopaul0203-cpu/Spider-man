// Missions rejouables : braquage, sauvetage, course en toile, objet vole, vehicule en fuite.
// Une mission est toujours proposee (marqueur dans la ville) ; elle demarre quand on arrive sur place.
import { sv, clamp, lerp, rand, pick, TAU, angDiff, emit, on, groundAt, spotFree, findSpots, density, los } from './util.js';
import * as fx from './fx.js';
import * as En from './enemies.js';
import * as Cb from './combat.js';
import { sfx } from './sfx.js';
import { state, commit, flags } from './save.js';

export const DEF = {
  heist:  { name: 'Braquage',          icon: '💰', css: '#ff5a5a', color: 0xff4a4a, brief: 'Des braqueurs attaquent un commerce. Mets-les tous K.O.' },
  rescue: { name: 'Sauvetage',         icon: '🆘', css: '#46d8ff', color: 0x46d8ff, brief: 'Un civil est retenu par des malfrats. Libère-le avant la fin du temps.' },
  race:   { name: 'Course en toile',   icon: '🏁', css: '#ffd34a', color: 0xffd34a, brief: 'Traverse les anneaux à toute vitesse à travers la ville.' },
  stolen: { name: 'Objet volé',        icon: '💼', css: '#c58bff', color: 0xc58bff, brief: 'Rattrape le voleur, récupère la mallette et ramène-la au poste.' },
  chase:  { name: 'Véhicule en fuite', icon: '🚗', css: '#ff9a3d', color: 0xff9a3d, brief: "Immobilise la voiture des fuyards avec tes toiles avant qu'elle ne s'échappe." },
};
const ORDER = ['heist', 'rescue', 'race', 'stolen', 'chase'];
export const M = { offer: null, active: null, result: null, seq: 0, last: null, cool: 0 };
let T, beams = [], props = [], civil = null, car = null, cpMeshes = [], entry = null, farT = 0;

export const tierNow = () => Math.min(8, 1 + Math.floor(state().total / 2));
const rewardBase = (tier, k = 1) => Math.round((90 + tier * 30) * k);
const hz = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const P3 = () => sv().ctl.position;

export function init() {
  T = sv().T;
  on('enemy-ko', ev => onKO(ev.detail.e));
  on('player-defeated', () => { if (M.active) M.active.failSoon = 2.2; });
}

// ---------- decors et marqueurs ----------
function mkMesh(parts) {
  const g = En.mergeParts(parts), mat = new T.Basic({ color: 0xffffff, vertexColors: true });
  const root = new T.Group(), m = new T.Mesh(g, mat), o = new T.Mesh(g, En.outline());
  o.scale.setScalar(1.035); m.frustumCulled = o.frustumCulled = false; root.add(o, m);
  sv().scene.add(root); return { root, mat, geo: g };
}
const B = En.B, S = En.S;
function addProp(kind, x, z, yaw = 0) {
  const gy = groundAt(x, z) ?? 0; let parts;
  if (kind === 'van') parts = [B(2.1, 1.7, 4.6, 0, 1.25, 0, 0xdadfe6), B(1.9, 0.7, 0.12, 0, 1.75, 2.28, 0x1b2330), B(2.14, 0.35, 4.62, 0, 0.95, 0, 0x2e6fd1), B(0.3, 0.55, 0.5, -1.1, 0.5, 1.4, 0x111111), B(0.3, 0.55, 0.5, 1.1, 0.5, 1.4, 0x111111), B(0.3, 0.55, 0.5, -1.1, 0.5, -1.4, 0x111111), B(0.3, 0.55, 0.5, 1.1, 0.5, -1.4, 0x111111)];
  else if (kind === 'sack') parts = [S(0.42, 0, 0.36, 0, 0x8a6a42, { sy: 0.85 }), B(0.18, 0.12, 0.18, 0, 0.78, 0, 0xc9a56a)];
  else if (kind === 'crate') parts = [B(0.9, 0.9, 0.9, 0, 0.45, 0, 0x8b6b3d), B(0.92, 0.1, 0.92, 0, 0.9, 0, 0xa27d49)];
  else if (kind === 'chair') parts = [B(0.55, 0.08, 0.55, 0, 0.5, 0, 0x6b4a2a), B(0.55, 0.6, 0.08, 0, 0.82, -0.25, 0x6b4a2a), B(0.08, 0.5, 0.08, -0.22, 0.25, 0.22, 0x4f3720), B(0.08, 0.5, 0.08, 0.22, 0.25, 0.22, 0x4f3720), B(0.08, 0.5, 0.08, -0.22, 0.25, -0.22, 0x4f3720), B(0.08, 0.5, 0.08, 0.22, 0.25, -0.22, 0x4f3720)];
  else if (kind === 'case') parts = [B(0.55, 0.38, 0.16, 0, 0.3, 0, 0x2b2a30), B(0.24, 0.06, 0.05, 0, 0.55, 0, 0xb0b0b8), B(0.56, 0.04, 0.17, 0, 0.3, 0, 0xffd34a)];
  const p = mkMesh(parts); p.root.position.set(x, gy, z); p.root.rotation.y = yaw; props.push(p); return p;
}
function clearProps() { for (const p of props) { p.root.parent?.remove(p.root); p.mat.dispose(); p.geo.dispose(); } props.length = 0; }

function makeBeam(color) {
  const mk = (r, op, h = 1) => { const m = new T.Mesh(new T.Cyl(r, r, h, 14, 1, true), new T.Basic({ color, transparent: true, opacity: op, depthWrite: false, blending: 2, side: 2 })); m.frustumCulled = false; m.renderOrder = 11; return m; };
  const root = new T.Group(), col = mk(1.5, 0.2, 260), core = mk(0.32, 0.55, 260), ring = mk(1, 0.7, 1), ring2 = mk(1, 0.35, 1);
  col.position.y = core.position.y = 130; ring.scale.set(6, 0.4, 6); ring2.scale.set(9, 0.25, 9); ring.position.y = 0.3; ring2.position.y = 0.3;
  root.add(col, core, ring, ring2); root.visible = false; sv().scene.add(root);
  return { root, col, core, ring, ring2, set(x, y, z) { root.position.set(x, y, z); root.visible = true; }, hide() { root.visible = false; }, color,
    tick(t, dist) {
      const f = clamp((dist - 20) / 80, 0.25, 1), p = 1 + Math.sin(t * 3) * 0.06;
      col.material.opacity = 0.2 * f; core.material.opacity = 0.55 * f; col.scale.x = col.scale.z = p; ring.scale.set(6 * p, 0.4, 6 * p); ring2.rotation.y = t;
    } };
}
const getBeam = (color, i = 0) => (beams[i] ||= makeBeam(color));
function hideBeams() { for (const b of beams) b.hide(); }
function setBeam(i, color, x, y, z) { const b = getBeam(color, i); b.col.material.color.setHex(color); b.core.material.color.setHex(color); b.ring.material.color.setHex(color); b.ring2.material.color.setHex(color); b.set(x, y, z); return b; }

// ---------- offres ----------
function chooseType() {
  let t = ORDER[M.seq % ORDER.length]; if (t === M.last) t = ORDER[(M.seq + 1) % ORDER.length];
  return t;
}
export function makeOffer(type) {
  const s = state(); if (!s.missionsOn || flags.story) { M.offer = null; hideBeams(); return null; }
  const p = P3(); type ||= chooseType();
  const inset = { chase: 170, stolen: 120, race: 100 }[type] || 50;
  let spots = findSpots(p.x, p.z, 170, 420, 1, { r: type === 'chase' ? 5 : 6, inset });
  if (!spots.length) spots = findSpots(p.x, p.z, 60, 700, 1, { r: 5, minDensity: 3, inset });
  if (!spots.length) { spots = [{ x: 0, z: 90, y: groundAt(0, 90) ?? -19.2 }]; }
  const sp = spots[0], tier = tierNow();
  const reward = type === 'race' ? rewardBase(tier, 1.1) : type === 'chase' ? rewardBase(tier, 1.25) : type === 'stolen' ? rewardBase(tier, 1.2) : rewardBase(tier);
  M.offer = { type, tier, x: sp.x, y: sp.y, z: sp.z, reward, def: DEF[type] };
  M.last = type;
  emit('offer', M.offer);
  return M.offer;
}
export function nextOffer() { if (M.active) return; M.seq++; makeOffer(); sfx('ui'); }

export function startMission(o = M.offer) {
  if (!o || M.active) return;
  hideBeams();
  const m = { type: o.type, tier: o.tier, x: o.x, y: o.y, z: o.z, reward: o.reward, t: 0, timeLeft: null, prog: 0, line: '', title: DEF[o.type].name, def: DEF[o.type], failSoon: 0, dmgTaken: 0, enemies: [], phase: 0, done: null, kos: 0, startHp: Cb.P.hp };
  M.active = m; M.offer = null; entry = null;
  const sp = findSpots(o.x, o.z, 28, 52, 1, { r: 2.5, minDensity: 2 });
  entry = sp.length ? { x: sp[0].x, y: sp[0].y + 0.3, z: sp[0].z } : { x: o.x, y: o.y + 0.3, z: o.z };
  SETUP[o.type](m);
  emit('mission-start', m); sfx('alert');
  emit('toast', { text: `${DEF[o.type].icon} ${DEF[o.type].name} — niveau ${o.tier}`, kind: 'start' });
}
function ringPts(cx, cz, n, r0, r1, rf = 1.1) {
  const out = [];
  for (let k = 0; k < 260 && out.length < n; k++) {
    const a = rand(0, TAU), r = rand(r0, r1), x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
    if (spotFree(x, z, rf, 2.5) === null) continue;
    if (out.some(q => Math.hypot(q.x - x, q.z - z) < 2.2)) continue;
    out.push({ x, z });
  }
  return out;
}
const mix = (tier, shooterBias = 0.25) => { const r = Math.random(); return tier >= 5 && r < 0.18 ? 'brute' : r < shooterBias + Math.min(0.3, tier * 0.04) ? 'shooter' : 'thug'; };

// ---------- mises en place ----------
const SETUP = {
  heist(m) {
    const n = clamp(2 + m.tier, 3, 8), pts = ringPts(m.x, m.z, n, 4, 13);
    const grp = 'm' + (++M.seq) + 'h';
    const kinds = []; for (let i = 0; i < pts.length; i++) kinds.push(i === 0 && m.tier >= 2 ? 'shooter' : mix(m.tier, 0.2));
    pts.forEach((q, i) => m.enemies.push(En.spawn(kinds[i], q.x, q.z, { tier: m.tier, group: grp, homeX: m.x, homeZ: m.z, leash: 12 })));
    addProp('van', m.x + 6, m.z - 5, rand(0, TAU));
    for (const q of ringPts(m.x, m.z, 3, 2, 6, 0.8)) addProp(pick(['sack', 'sack', 'crate']), q.x, q.z, rand(0, TAU));
    m.total = m.enemies.filter(Boolean).length; m.line = 'Arrête les braqueurs';
  },
  rescue(m) {
    const grp = 'm' + (++M.seq) + 'r', n = clamp(1 + Math.ceil(m.tier / 1.6), 2, 6), pts = ringPts(m.x, m.z, n, 4, 9);
    pts.forEach((q, i) => m.enemies.push(En.spawn(i === 0 && m.tier >= 2 ? 'shooter' : mix(m.tier, 0.15), q.x, q.z, { tier: m.tier, group: grp, homeX: m.x, homeZ: m.z, leash: 8 })));
    m.total = m.enemies.filter(Boolean).length;
    addProp('chair', m.x, m.z, 0);
    const mk = En.makeModel('civil'); sv().scene.add(mk.root);
    civil = { m: mk, x: m.x, z: m.z, y: groundAt(m.x, m.z) ?? m.y, state: 'tied', t: 0 };
    mk.root.position.set(civil.x, civil.y, civil.z); mk.hip.position.y = 0.92 - 0.38; mk.legL.rotation.x = mk.legR.rotation.x = -1.5;
    m.timeLeft = clamp(135 - m.tier * 4, 90, 140); m.timeMax = m.timeLeft; m.line = 'Neutralise les ravisseurs';
  },
  race(m) {
    const n = clamp(5 + Math.floor(m.tier / 2), 5, 9), cps = []; let prev = { x: m.x, z: m.z }, heading = rand(0, TAU), total = 0;
    for (let i = 0; i < n; i++) {
      let best = null;
      for (let k = 0; k < 120 && !best; k++) {
        const a = heading + rand(-1.5, 1.5), d = rand(150, 250), x = prev.x + Math.cos(a) * d, z = prev.z + Math.sin(a) * d;
        if (x < -780 || x > 650 || z < -780 || z > 650) continue;
        if (spotFree(x, z, k < 70 ? 7 : 3) === null || density(x, z, 90) < 6) continue;
        best = { x, z, y: (groundAt(x, z) ?? -19) + rand(30, 80 + m.tier * 4), a };
      }
      if (!best) { const a = heading + Math.PI; const x = clamp(prev.x + Math.cos(a) * 170, -780, 650), z = clamp(prev.z + Math.sin(a) * 170, -780, 650); best = { x, z, y: (groundAt(x, z) ?? -19) + 40, a }; }
      total += Math.hypot(best.x - prev.x, best.z - prev.z); heading = best.a; prev = best; cps.push(best);
    }
    m.cps = cps; m.cp = 0; m.total = n;
    m.timeLeft = Math.round(total / (19 + 1.1 * m.tier) + 14); m.timeMax = m.timeLeft; m.line = 'Passe les anneaux';
    makeRings(m);
  },
  stolen(m) {
    const grp = 'm' + (++M.seq) + 's';
    const th = En.spawn('thief', m.x, m.z, { tier: m.tier, group: grp, critical: true, leash: 4, homeX: m.x, homeZ: m.z });
    m.thief = th; m.enemies.push(th);
    if (m.tier >= 3) ringPts(m.x, m.z, Math.min(3, m.tier - 2), 3, 7).forEach(q => m.enemies.push(En.spawn(mix(m.tier, 0.3) === 'brute' ? 'thug' : 'thug', q.x, q.z, { tier: m.tier, group: grp, homeX: m.x, homeZ: m.z, leash: 6 })));
    const dest = findSpots(m.x, m.z, 150, 300, 1, { r: 5, minDensity: 4 })[0] || { x: m.x + 200, z: m.z, y: m.y };
    m.dest = dest; m.phase = 0; m.total = 3;
    m.timeLeft = clamp(115 - m.tier * 3, 75, 120); m.timeMax = m.timeLeft; m.line = 'Rattrape le voleur'; m.prog = 0;
  },
  chase(m) {
    car = makeCar(m); const cx = m.x, cz = m.z;
    m.timeLeft = clamp(110 - m.tier * 3, 75, 110); m.timeMax = m.timeLeft; m.line = 'Immobilise la voiture'; m.total = 1;
    if (m.tier >= 4) ringPts(cx, cz, 2, 5, 10).forEach(q => m.enemies.push(En.spawn('shooter', q.x, q.z, { tier: m.tier, group: 'm' + (++M.seq) + 'c', homeX: cx, homeZ: cz, leash: 6 })));
  },
};

function makeRings(m) {
  for (const r of cpMeshes) r.root.parent?.remove(r.root); cpMeshes = [];
  for (let i = 0; i < 2; i++) {
    const mk = (r, op) => new T.Mesh(new T.Cyl(r, r, 2.4, 28, 1, true), new T.Basic({ color: 0xffd34a, transparent: true, opacity: op, depthWrite: false, blending: 2, side: 2 }));
    const a = mk(9, 0.85), b = mk(9.6, 0.35), root = new T.Group(); root.add(a, b); a.rotation.x = b.rotation.x = Math.PI / 2; root.visible = false;
    a.frustumCulled = b.frustumCulled = false; a.renderOrder = b.renderOrder = 11; sv().scene.add(root); cpMeshes.push({ root, a, b });
  }
}
function placeRings(m) {
  const set = (r, c, k, faint) => {
    if (!c) { r.root.visible = false; return; }
    r.root.visible = true; r.root.position.set(c.x, c.y, c.z);
    const prev = k === 0 ? { x: m.x, z: m.z } : m.cps[k - 1], nx = m.cps[k + 1] || c;
    const dx = (nx === c ? c.x - prev.x : nx.x - c.x) + (c.x - prev.x), dz = (nx === c ? c.z - prev.z : nx.z - c.z) + (c.z - prev.z);
    r.root.rotation.y = Math.atan2(dx, dz); const sc = faint ? 0.8 : 1; r.root.scale.setScalar(sc);
    r.a.material.opacity = faint ? 0.3 : 0.85; r.b.material.opacity = faint ? 0.12 : 0.35;
  };
  set(cpMeshes[0], m.cps[m.cp], m.cp, false); set(cpMeshes[1], m.cps[m.cp + 1], m.cp + 1, true);
}

// ---------- vehicule en fuite ----------
function makeCar(m) {
  const col = pick([0xd8352a, 0x2a6bd8, 0xe0a420, 0x7a2fd0]);
  const parts = [B(1.95, 0.62, 4.5, 0, 0.7, 0, col), B(1.65, 0.6, 2.2, 0, 1.28, -0.25, col, { dark: 0.12 }), B(1.5, 0.45, 0.1, 0, 1.3, 0.85, 0x16202c), B(1.5, 0.45, 0.1, 0, 1.3, -1.35, 0x16202c),
    B(0.3, 0.6, 0.62, -1.0, 0.38, 1.4, 0x101010), B(0.3, 0.6, 0.62, 1.0, 0.38, 1.4, 0x101010), B(0.3, 0.6, 0.62, -1.0, 0.38, -1.4, 0x101010), B(0.3, 0.6, 0.62, 1.0, 0.38, -1.4, 0x101010),
    B(0.4, 0.14, 0.06, -0.6, 0.8, 2.26, 0xfff2b0), B(0.4, 0.14, 0.06, 0.6, 0.8, 2.26, 0xfff2b0), B(0.4, 0.14, 0.06, -0.6, 0.8, -2.26, 0xff2020), B(0.4, 0.14, 0.06, 0.6, 0.8, -2.26, 0xff2020)];
  const g = mkMesh(parts), c = { g, x: m.x, z: m.z, y: groundAt(m.x, m.z) ?? m.y, yaw: rand(0, TAU), head: 0, speed: 0, hp: Math.round(120 * (1 + 0.16 * (m.tier - 1))), hpMax: 0, stall: 0, slow: 0, go: false, turnT: 0, smoke: 0, stuck: 0 };
  c.hpMax = c.hp; c.head = c.yaw; g.root.position.set(c.x, c.y, c.z); g.root.rotation.y = c.yaw;
  c.target = { pos: () => new T.V3(c.x, c.y + 1.0, c.z), r: 2.6, hit: (kind, dmg, type) => carHit(c, kind, dmg, type) };
  Cb.extraTargets.push(c.target); return c;
}
function carHit(c, kind, dmg, type) {
  if (!c || c.hp <= 0) return;
  c.hp -= dmg; c.go = true; fx.text(new T.V3(c.x, c.y + 2.4, c.z), String(Math.round(dmg)), 'web-' + (type === 'melee' ? 'normal' : type));
  if (type === 'electric') { c.stall = 2.8; fx.spark(new T.V3(c.x, c.y + 1.2, c.z), 0x6fd6ff, 14, 8, 0.5, 0.14); }
  else if (type === 'normal') c.slow = 3; else if (type === 'impact') { c.stall = 1; c.slow = 2; } else if (type === 'fast') c.slow = Math.max(c.slow, 1) ; else if (type === 'melee') c.slow = Math.max(c.slow, 0.8);
  c.flash = 0.15;
  if (c.hp <= 0) { c.hp = 0; c.speed = 0; c.smoke = 99; fx.spark(new T.V3(c.x, c.y + 1.2, c.z), 0xffb060, 18, 9, 0.6, 0.16); sfx('boom'); }
}
function updateCar(m, dt, p) {
  const c = car; if (!c) return;
  if (c.hp > 0) {
    if (!c.go && hz(c, p) < 85) { c.go = true; emit('toast', { text: 'La voiture démarre !', kind: 'warn' }); }
    const top = 21 + m.tier * 1.4;
    let want = c.go ? top : 0; if (c.slow > 0) want *= 0.5; if (c.stall > 0) want = 0;
    c.slow -= dt; c.stall -= dt;
    c.speed = lerp(c.speed, want, 1 - Math.exp(-(want < c.speed ? 4 : 1.4) * dt));
    // direction : rester sur la rue, tourner au bout / parfois aux carrefours
    c.turnT -= dt;
    const dirV = a => new T.V3(Math.sin(a), 0, Math.cos(a)), from = new T.V3(c.x, c.y + 1, c.z);
    const free = a => { const d = dirV(a); if (groundAt(c.x + d.x * 22, c.z + d.z * 22) === null || groundAt(c.x + d.x * 40, c.z + d.z * 40) === null) return 0; return sv().ctl.geo.cast(from, from.clone().addScaledVector(d, 26), 1.5, true); };
    if (c.go && (free(c.head) < 14 || c.turnT <= 0 || c.stuck > 0.6)) {
      let best = c.head, bs = -1;
      for (const k of [0, 1, -1, 2, -2, 3, 4]) {
        const a = c.head + k * Math.PI / 4; let s = free(a); if (k === 4) s *= 0.55; if (Math.abs(k) >= 3 && k !== 4) s *= 0.6; if (k === 0) s *= 1.1;
        s += Math.random() * 3; if (s > bs) { bs = s; best = a; }
      }
      c.head = best; c.turnT = rand(5, 10); c.stuck = 0;
    }
    c.yaw += clamp(angDiff(c.yaw, c.head), -dt * 2.6, dt * 2.6);
    const step = c.speed * dt, nx = c.x + Math.sin(c.yaw) * step, nz = c.z + Math.cos(c.yaw) * step, ng = groundAt(nx, nz);
    const blocked = ng === null || sv().ctl.geo.cast(from, new T.V3(nx, c.y + 1, nz), 1.4, true) < step - 1e-3;
    if (blocked) { c.stuck += dt; c.speed *= 0.5; } else { c.x = nx; c.z = nz; c.y = ng; c.stuck = Math.max(0, c.stuck - dt); }
    m.prog = 1 - c.hp / c.hpMax;
  } else { c.speed = lerp(c.speed, 0, 1 - Math.exp(-4 * dt)); }
  c.g.root.position.set(c.x, c.y, c.z); c.g.root.rotation.y = c.yaw;
  c.flash = (c.flash || 0) - dt; const f = c.flash > 0 ? 2.2 : 1; c.g.mat.color.setRGB(f, f, f);
  if (c.stall > 0 || c.smoke > 0) { c.smoke = c.smoke > 50 ? 99 : c.smoke - dt; if (Math.random() < dt * 12) fx.spark(new T.V3(c.x + Math.sin(c.yaw) * 1.8, c.y + 1.2, c.z + Math.cos(c.yaw) * 1.8), c.hp <= 0 ? 0x666666 : 0x9fe6ff, 1, 2.5, 0.8, 0.22); }
}

// ---------- evenements ----------
function onKO(e) {
  const s = state(), m = M.active;
  const coin = e.t.reward + Math.round(e.tier * 1.5);
  if (!e.t.civil) { s.coins += coin; s.kos++; fx.text(new T.V3(e.x, e.y + 2.9, e.z), '+' + coin + ' ◎', 'coin'); sfx('coin'); commit(); }
  if (!m) return;
  m.kos++;
  if (m.type === 'stolen' && e === m.thief && m.phase === 0) {
    m.phase = 1; const it = addProp('case', e.x, e.z, 0); m.item = it; m.itemPos = { x: e.x, z: e.z };
    m.line = 'Récupère la mallette'; m.prog = 1 / 3; emit('toast', { text: 'Mallette lâchée !', kind: 'info' }); sfx('win');
  }
}

// ---------- boucle ----------
export function update(dt, p) {
  const s = state(), t = performance.now() / 1000, pos = P3();
  if (M.result) { M.result.t -= dt; if (M.result.t <= 0) M.result = null; }
  if (!s.missionsOn || flags.story) { if (M.active) finish('abandon'); M.offer = null; hideBeams(); return; }
  if (!M.active && !M.offer && Cb.isPlaying()) makeOffer();
  // offre : marqueur et declenchement
  if (M.offer && !M.active) {
    const o = M.offer, b = setBeam(0, o.def.color, o.x, o.y, o.z), d = hz(o, pos);
    b.tick(t, d);
    if (d < 30 && pos.y - o.y < 60 && !Cb.P.defeated) startMission(o);
  }
  const m = M.active; if (!m) return;
  m.t += dt;
  if (m.timeLeft !== null && m.done === null) { m.timeLeft -= dt; if (m.timeLeft <= 0) { m.timeLeft = 0; if (m.type === 'race' && m.cp < m.total) finishSoon(m, 'fail', 'Temps écoulé'); else if (m.type !== 'race') finishSoon(m, 'fail', 'Temps écoulé'); } }
  if (m.failSoon > 0) { m.failSoon -= dt; if (m.failSoon <= 0) { finish('fail', 'Défaite'); return; } }
  if (m.endSoon) { m.endSoon.t -= dt; if (m.endSoon.t <= 0) { finish(m.endSoon.kind, m.endSoon.why); return; } }
  if (hz(m, pos) > (m.type === 'race' ? 3000 : 520) && m.type !== 'stolen' && m.type !== 'chase') { farT += dt; if (farT > 8) { finish('abandon'); return; } } else farT = 0;
  UPDATE[m.type](m, dt, pos);
  // balises
  const pins = [];
  if (m.pins) for (const q of m.pins()) pins.push(q);
  m.pinList = pins;
  let bi = 0; for (const q of pins) { if (q.beam) { const b = setBeam(bi, q.color || m.def.color, q.x, q.y - (q.up || 0), q.z); b.tick(t, Math.hypot(q.x - pos.x, q.z - pos.z)); bi++; } }
  for (let i = bi; i < beams.length; i++) beams[i].hide();
}
function finishSoon(m, kind, why, delay = 0.9) { if (m.endSoon || m.done) return; m.endSoon = { kind, why, t: delay }; m.done = kind; }

const UPDATE = {
  heist(m, dt, pos) {
    const left = m.enemies.filter(e => e && e.state !== 'dead').length; m.prog = m.total ? 1 - left / m.total : 1;
    m.count = `${m.total - left}/${m.total}`;
    m.pins = () => m.enemies.filter(e => e && e.state !== 'dead').sort((a, b) => hz(a, pos) - hz(b, pos)).slice(0, 1).map(e => ({ x: e.x, y: e.y + 2.5, z: e.z, css: '#ff5a5a', icon: '☠', dist: true }));
    if (!left) finishSoon(m, 'win');
  },
  rescue(m, dt, pos) {
    const left = m.enemies.filter(e => e && e.state !== 'dead').length; m.prog = m.total ? 1 - left / m.total : 1; m.count = `${m.total - left}/${m.total}`;
    const c = civil; if (!c) return;
    if (c.state === 'tied') {
      const f = Math.sin(performance.now() / 300) * 0.04; c.m.armL.rotation.x = c.m.armR.rotation.x = -2.6 + f; c.m.root.rotation.y = 0;
      if (!left) { m.line = 'Rejoins le civil'; if (hz(c, pos) < 4.2 && Math.abs(pos.y - c.y) < 6) { c.state = 'freed'; c.t = 0; m.prog = 1; finishSoon(m, 'win', null, 1.6); emit('toast', { text: 'Civil sauvé !', kind: 'info' }); fx.spark(new T.V3(c.x, c.y + 1, c.z), 0x6fd6ff, 14, 7, 0.6, 0.14); } }
      m.pins = () => [{ x: c.x, y: c.y + 2.6, z: c.z, css: '#46d8ff', icon: '🆘', dist: true, beam: !left, color: 0x46d8ff, up: 0 }];
    } else if (c.state === 'freed') {
      c.t += dt; const a = Math.atan2(c.x - pos.x, c.z - pos.z); c.x += Math.sin(a) * 5 * dt; c.z += Math.cos(a) * 5 * dt;
      const g = groundAt(c.x, c.z); if (g !== null) c.y = g; c.m.root.rotation.y = a; c.m.root.position.set(c.x, c.y, c.z);
      c.m.hip.position.y = 0.92; c.m.legL.rotation.x = Math.sin(c.t * 14) * 0.8; c.m.legR.rotation.x = -Math.sin(c.t * 14) * 0.8; c.m.armL.rotation.x = -Math.sin(c.t * 14) * 0.6; c.m.armR.rotation.x = Math.sin(c.t * 14) * 0.6;
      m.pins = null;
    }
  },
  race(m, dt, pos) {
    const c = m.cps[m.cp]; if (!c) return;
    placeRings(m);
    const d = Math.hypot(c.x - pos.x, c.y - (pos.y + 1), c.z - pos.z);
    if (d < 13) {
      m.cp++; sfx('win'); fx.ring(new T.V3(c.x, c.y, c.z), 0xffd34a, 22, 0.5, 0.5); fx.spark(new T.V3(c.x, c.y, c.z), 0xffe08a, 16, 12, 0.6, 0.2);
      m.timeLeft += 2.5; m.prog = m.cp / m.total; m.count = `${m.cp}/${m.total}`;
      if (m.cp >= m.total) { for (const r of cpMeshes) r.root.visible = false; finishSoon(m, 'win', null, 0.5); return; }
      emit('toast', { text: `Anneau ${m.cp}/${m.total}`, kind: 'info' });
    }
    m.count = `${m.cp}/${m.total}`;
    const cc = m.cps[m.cp]; m.pins = () => cc ? [{ x: cc.x, y: cc.y, z: cc.z, css: '#ffd34a', icon: '◎', dist: true, beam: true, color: 0xffd34a, up: 0 }] : [];
  },
  stolen(m, dt, pos) {
    const th = m.thief;
    if (m.phase === 0) {
      m.prog = 0; if (th && th.state === 'patrol' && hz(th, pos) < 60) En.alertGroup(th);
      m.pins = () => th && th.state !== 'dead' ? [{ x: th.x, y: th.y + 2.6, z: th.z, css: '#c58bff', icon: '💼', dist: true }] : [];
    } else if (m.phase === 1) {
      const it = m.itemPos; const y = groundAt(it.x, it.z) ?? m.y; m.pins = () => [{ x: it.x, y: y + 1.2, z: it.z, css: '#ffd34a', icon: '💼', dist: true, beam: true, color: 0xffd34a }];
      if (m.item) m.item.root.rotation.y += dt * 2; if (m.item) m.item.root.position.y = y + 0.1 + Math.sin(performance.now() / 300) * 0.08;
      if (hz(it, pos) < 3.5 && Math.abs(pos.y - y) < 6) { m.phase = 2; m.prog = 2 / 3; m.line = 'Rapporte la mallette au poste'; m.timeLeft += 35; m.item.root.visible = false; sfx('win'); emit('toast', { text: 'Mallette récupérée !', kind: 'info' }); }
    } else if (m.phase === 2) {
      const d = m.dest; m.pins = () => [{ x: d.x, y: d.y + 1.5, z: d.z, css: '#46d8ff', icon: '🏛', dist: true, beam: true, color: 0x46d8ff }];
      if (hz(d, pos) < 9 && pos.y - d.y < 50) { m.prog = 1; finishSoon(m, 'win', null, 0.3); }
    }
    m.count = `${Math.min(3, m.phase + 1)}/3`;
    if (m.phase === 0 && th && th.state === 'dead') { /* handled via onKO */ }
  },
  chase(m, dt, pos) {
    if (!car) return;
    updateCar(m, dt, pos);
    m.count = Math.round(m.prog * 100) + '%';
    const c = car; m.pins = () => [{ x: c.x, y: c.y + 3, z: c.z, css: '#ff9a3d', icon: '🚗', dist: true }];
    if (c.hp <= 0 && !m.done) finishSoon(m, 'win', null, 1.2);
    if (hz(c, pos) > 650 && !m.done) finishSoon(m, 'fail', 'La voiture a disparu', 0.3);
  },
};

export function finish(kind, why) {
  const m = M.active; if (!m) return;
  const s = state(), win = kind === 'win';
  let coins = 0, bonus = 0, lines = [];
  if (win) {
    coins = m.reward;
    if (m.type === 'race') { const used = m.t; bonus += Math.round(Math.max(0, m.timeLeft) * 1.6); if (!s.best.race || used < s.best.race) { if (s.best.race) lines.push('Nouveau record !'); s.best.race = Math.round(used * 10) / 10; } lines.push('Temps : ' + used.toFixed(1) + ' s'); }
    else if (m.timeLeft !== null) bonus += Math.round(m.timeLeft * 0.8);
    if (Cb.P.hp >= m.startHp - 1 && m.type !== 'race') { bonus += Math.round(m.reward * 0.15); lines.push('Sans dégâts : bonus'); }
    s.coins += coins + bonus; s.done[m.type] = (s.done[m.type] || 0) + 1; s.total++; s.streak++;
    sfx('win'); emit('mission-win', m);
  } else { s.streak = 0; if (kind === 'fail') sfx('fail'); }
  commit(true);
  M.result = { ok: win, kind, title: win ? 'MISSION RÉUSSIE' : kind === 'abandon' ? 'MISSION ABANDONNÉE' : 'MISSION ÉCHOUÉE', sub: m.def.name, why: why || '', coins, bonus, lines, t: 6.5, tier: m.tier };
  cleanup(m); M.active = null; M.seq++; 
  if (win) { M.last = m.type; }
  makeOffer(win ? undefined : m.type === 'race' ? 'race' : m.type);
  M.result.next = M.offer;
  emit('mission-end', M.result);
}
function cleanup(m) {
  En.clearAll(); clearProps(); hideBeams();
  for (const r of cpMeshes) r.root.parent?.remove(r.root); cpMeshes = [];
  if (civil) { civil.m.root.parent?.remove(civil.m.root); civil = null; }
  if (car) { car.g.root.parent?.remove(car.g.root); const i = Cb.extraTargets.indexOf(car.target); if (i >= 0) Cb.extraTargets.splice(i, 1); car = null; }
  fx.clear();
}
export const abandon = () => M.active && finish('abandon');
export const respawnPoint = () => entry;
export function resetAll() { if (M.active) cleanup(M.active); M.active = null; M.offer = null; hideBeams(); }
export function hudInfo() {
  if (flags.story) return flags.storyInfo ? flags.storyInfo() : null;   // mode histoire : objectif du chapitre
  const m = M.active;
  if (m) return { kind: 'active', title: m.title, icon: m.def.icon, css: m.def.css, line: m.line, prog: m.prog, count: m.count, time: m.timeLeft, timeMax: m.timeMax, tier: m.tier, pins: m.pinList || [], reward: m.reward };
  if (M.offer) { const o = M.offer; return { kind: 'offer', title: o.def.name, icon: o.def.icon, css: o.def.css, tier: o.tier, reward: o.reward, brief: o.def.brief, pins: [{ x: o.x, y: o.y + 4, z: o.z, css: o.def.css, icon: o.def.icon, dist: true }], dist: hz(o, P3()) }; }
  return null;
}
