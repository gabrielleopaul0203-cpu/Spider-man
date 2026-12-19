// Ennemis : modeles legers (geometrie fusionnee, contour d'encre), IA (patrouille, detection, poursuite,
// attaque, perte du joueur), projectiles, barres de vie.
import { sv, clamp, lerp, rand, pick, TAU, angDiff, el, toScreen, groundAt, los, emit } from './util.js';
import * as fx from './fx.js';
import { sfx } from './sfx.js';

export const TYPES = {
  thug: { name: 'Voyou', hp: 55, speed: 5.4, patrol: 1.6, detect: 27, lose: 75, reward: 10, scale: 1,
    melee: { range: 2.1, dmg: 9, wind: 0.42, cd: 1.0, knock: 3.5 }, col: { top: 0xb4561f, legs: 0x2b3245, skin: 0xe0b48a, mask: 0x17171d, acc: 0xffc83a } },
  shooter: { name: 'Tireur', hp: 36, speed: 4.4, patrol: 1.4, detect: 44, lose: 95, reward: 14, scale: 1, ranged: true,
    shot: { min: 10, max: 30, dmg: 6, wind: 0.6, cd: 1.75, speed: 46 }, col: { top: 0x39415c, legs: 0x20232e, skin: 0xd9aa80, mask: 0x1a1c25, acc: 0xff3b50 } },
  brute: { name: 'Brute', hp: 150, speed: 4.1, patrol: 1.3, detect: 28, lose: 70, reward: 28, scale: 1.3,
    melee: { range: 2.7, dmg: 16, wind: 0.75, cd: 1.7, knock: 11, slam: true }, col: { top: 0x6e1f27, legs: 0x23242b, skin: 0xcf9a72, mask: 0x1b1316, acc: 0xff8a2a } },
  civil: { name: 'Civil', hp: 1, speed: 5, patrol: 1, detect: 0, lose: 0, reward: 0, scale: 0.97, civil: true,
    col: { top: 0x3f8fd9, legs: 0x6a5a4a, skin: 0xe6bd96, mask: 0x4a2f22, acc: 0xffffff } },
  thief: { name: 'Voleur', hp: 80, speed: 8.4, patrol: 1.6, detect: 45, lose: 400, reward: 20, scale: 1, flee: true,
    melee: { range: 2.0, dmg: 7, wind: 0.4, cd: 1.1, knock: 3 }, col: { top: 0xe5c21c, legs: 0x252a38, skin: 0xe0b48a, mask: 0x14151b, acc: 0x7cf0ff } },
};
export const enemies = [];
export const bullets = [];

let T, UP, geoCache = {}, outlineMat, nextId = 1, barLayer, playerAPI = null;
export const outline = () => outlineMat;
export const setPlayerAPI = a => { playerAPI = a; };

export function init() {
  T = sv().T; UP = new T.V3(0, 1, 0);
  outlineMat = new T.Basic({ color: 0x07070c, side: 1 });
  barLayer = el('div', { id: 'sv-bars' }); document.body.append(barLayer);
  geoCache = {};
}

// ---------- modeles ----------
export function mergeParts(parts) {
  const pos = [], nor = [], col = [], idx = [];
  for (const p of parts) {
    const g = p.k === 's' ? new T.Sphere(p.r, 9, 7) : new T.Box(p.w, p.h, p.d);
    const P = g.attributes.position, N = g.attributes.normal, I = g.index.array, base = pos.length / 3;
    const c = new T.Color(p.c);
    for (let i = 0; i < P.count; i++) {
      let x = P.getX(i), y = P.getY(i), z = P.getZ(i);
      if (p.sy) y *= p.sy; if (p.sx) x *= p.sx; if (p.sz) z *= p.sz;
      pos.push(x + (p.x || 0), y + (p.y || 0), z + (p.z || 0));
      const nx = N.getX(i), ny = N.getY(i), nz = N.getZ(i);
      nor.push(nx, ny, nz);
      const sh = 0.5 + 0.5 * clamp(0.5 + 0.5 * (ny * 0.75 + nx * 0.4 + nz * 0.5), 0, 1) - (p.dark || 0);
      col.push(c.r * sh, c.g * sh, c.b * sh);
    }
    for (let i = 0; i < I.length; i++) idx.push(I[i] + base);
    g.dispose();
  }
  const g = new T.Geom();
  g.setAttribute('position', new T.Attr(new Float32Array(pos), 3));
  g.setAttribute('normal', new T.Attr(new Float32Array(nor), 3));
  g.setAttribute('color', new T.Attr(new Float32Array(col), 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}
export const B = (w, h, d, x, y, z, c, o) => ({ k: 'b', w, h, d, x, y, z, c, ...o });
export const S = (r, x, y, z, c, o) => ({ k: 's', r, x, y, z, c, ...o });

function typeGeos(type) {
  if (geoCache[type]) return geoCache[type];
  const t = TYPES[type], c = t.col;
  const wide = type === 'brute' ? 1.22 : type === 'thief' ? 0.88 : 1;
  const body = [
    B(0.5 * wide, 0.6, 0.29, 0, 0.32, 0, c.top),
    B(0.52 * wide, 0.1, 0.3, 0, 0.02, 0, 0x1a1a1f),
    S(0.125, 0, 0.78, 0, c.mask, { sy: 1.12 }),
    B(0.17, 0.045, 0.03, 0, 0.8, 0.11, c.skin),
    B(0.1, 0.1, 0.1, 0, 0.64, 0, c.skin, { dark: 0.1 }),
  ];
  if (type === 'thug') body.push(B(0.29, 0.07, 0.27, 0, 0.9, 0, 0x8c1e1e), B(0.52, 0.1, 0.06, 0, 0.5, 0.15, c.acc, { dark: 0.15 }));
  if (type === 'shooter') body.push(B(0.46, 0.4, 0.1, 0, 0.36, 0.17, 0x16181f), B(0.23, 0.05, 0.04, 0, 0.8, 0.12, c.acc), B(0.3, 0.04, 0.3, 0, 0.9, 0, 0x181a22));
  if (type === 'brute') body.push(B(0.76, 0.14, 0.34, 0, 0.62, 0, 0x2b2528), B(0.5, 0.34, 0.12, 0, 0.36, 0.18, c.acc, { dark: 0.2 }), S(0.15, -0.42, 0.6, 0, 0x2b2528), S(0.15, 0.42, 0.6, 0, 0x2b2528));
  if (type === 'thief') body.push(B(0.3, 0.34, 0.2, 0, 0.35, -0.24, 0x6b3b1d), S(0.14, 0, 0.84, -0.02, c.top, { sy: 0.8 }), B(0.2, 0.06, 0.04, 0, 0.8, 0.12, c.acc));
  const leg = [B(0.18 * wide, 0.9, 0.21, 0, -0.45, 0, c.legs), B(0.2 * wide, 0.1, 0.3, 0, -0.9, 0.04, 0x15151a)];
  const arm = [B(0.13 * wide, 0.58, 0.14, 0, -0.29, 0, c.top, { dark: 0.05 }), S(0.075, 0, -0.62, 0, c.skin)];
  const gunArm = arm.concat([B(0.07, 0.11, 0.42, 0, -0.62, 0.22, 0x101216), B(0.03, 0.03, 0.06, 0, -0.62, 0.45, c.acc)]);
  return (geoCache[type] = {
    body: mergeParts(body), leg: mergeParts(leg), arm: mergeParts(arm), gunArm: mergeParts(gunArm),
  });
}

export function makeModel(type) {
  const t = TYPES[type], g = typeGeos(type), wide = type === 'brute' ? 1.22 : type === 'thief' ? 0.88 : 1;
  const mat = new T.Basic({ color: 0xffffff, vertexColors: true });
  const root = new T.Group(), hip = new T.Group(); hip.position.y = 0.92; root.add(hip);
  const mk = (geo, parent, x, y, z) => {
    const pivot = new T.Group(); pivot.position.set(x, y, z);
    const m = new T.Mesh(geo, mat), o = new T.Mesh(geo, outlineMat); o.scale.setScalar(1.07);
    m.frustumCulled = o.frustumCulled = false; pivot.add(o, m); parent.add(pivot); return pivot;
  };
  const body = mk(g.body, hip, 0, 0, 0);
  const legL = mk(g.leg, hip, -0.13 * wide, 0, 0), legR = mk(g.leg, hip, 0.13 * wide, 0, 0);
  const armL = mk(g.arm, hip, -0.34 * wide, 0.58, 0), armR = mk(t.ranged ? g.gunArm : g.arm, hip, 0.34 * wide, 0.58, 0);
  // filet blanc quand l'ennemi est englue
  const net = new T.Mesh(new T.Sphere(1, 9, 7), new T.Basic({ color: 0xe8f6ff, wireframe: true, transparent: true, opacity: 0.85, depthWrite: false }));
  net.scale.set(0.8, 1.05, 0.8); net.position.y = 0.95; net.visible = false; net.frustumCulled = false; root.add(net);
  const zap = new T.Mesh(new T.Sphere(1, 7, 5), new T.Basic({ color: 0x9fe6ff, wireframe: true, transparent: true, opacity: 0.9, depthWrite: false, blending: 2 }));
  zap.scale.set(0.75, 1.0, 0.75); zap.position.y = 0.95; zap.visible = false; zap.frustumCulled = false; root.add(zap);
  root.scale.setScalar(t.scale);
  return { root, hip, body, legL, legR, armL, armR, mat, net, zap };
}

// ---------- creation ----------
export function spawn(type, x, z, o = {}) {
  const t = TYPES[type], tier = o.tier || 1;
  const gy = groundAt(x, z); if (gy === null) return null;
  const m = makeModel(type);
  const e = {
    id: nextId++, type, t, tier, x, z, y: gy, home: { x: o.homeX ?? x, z: o.homeZ ?? z }, leash: o.leash ?? 9,
    yaw: rand(0, TAU), m, group: o.group || 'g' + nextId, state: 'patrol', st: 0, tag: o.tag || null, critical: !!o.critical,
    hpMax: Math.round(t.hp * (1 + 0.14 * (tier - 1))), dmgK: 1 + 0.09 * (tier - 1), spdK: 1 + 0.025 * (tier - 1),
    kv: { x: 0, z: 0 }, wp: null, wait: rand(0.3, 2), anim: rand(0, 10), cd: rand(0.4, 1.2), wind: 0, windMax: 0, hit: 0,
    web: 0, stun: 0, slow: 0, stag: 0, seen: 0, last: { x, z }, lastT: 0, strafe: Math.random() < 0.5 ? 1 : -1, strafeT: rand(1, 2.5),
    dead: 0, bar: null, hide: 0, tilt: 0, stuck: 0, los: false, losT: 0, fleeT: 0,
  };
  e.hp = e.hpMax;
  e.bar = el('div', { class: 'sv-eb' + (e.critical ? ' crit' : '') }, el('b', { text: t.name }), el('i', {}, el('u')));
  e.barFill = e.bar.querySelector('u'); barLayer.append(e.bar);
  sv().scene.add(m.root); m.root.position.set(x, gy, z);
  enemies.push(e);
  return e;
}
export const alive = () => enemies.filter(e => e.state !== 'dead');
export const aliveIn = g => enemies.filter(e => e.group === g && e.state !== 'dead').length;

function remove(e) {
  e.m.root.parent?.remove(e.m.root); e.m.mat.dispose(); e.bar.remove();
  const i = enemies.indexOf(e); if (i >= 0) enemies.splice(i, 1);
}
export function clearAll() { for (let i = enemies.length - 1; i >= 0; i--) remove(enemies[i]); for (const b of bullets) b.m.parent?.remove(b.m); bullets.length = 0; }

// ---------- mouvement ----------
function tryMove(e, dx, dz) {
  const { ctl } = sv();
  const len = Math.hypot(dx, dz); if (len < 1e-5) return true;
  const from = new T.V3(e.x, e.y + 0.9, e.z);
  const to = new T.V3(e.x + dx, e.y + 0.9, e.z + dz);
  const d = ctl.geo.cast(from, to, 0.38, true);
  if (d < len - 1e-3) return false;
  const nx = e.x + dx, nz = e.z + dz, g = groundAt(nx, nz);
  if (g === null || Math.abs(g - e.y) > 1.4) return false;
  e.x = nx; e.z = nz; e.y = g; return true;
}
function stepToward(e, tx, tz, speed, dt) {
  const dx = tx - e.x, dz = tz - e.z, d = Math.hypot(dx, dz); if (d < 0.05) return 0;
  const s = Math.min(speed * dt, d), ux = dx / d, uz = dz / d;
  for (const a of [0, 0.7, -0.7, 1.35, -1.35, 2.1, -2.1]) {
    const c = Math.cos(a), sn = Math.sin(a);
    const mx = (ux * c - uz * sn) * s, mz = (ux * sn + uz * c) * s;
    if (tryMove(e, mx, mz)) { e.yawGoal = Math.atan2(mx, mz); return s / dt; }
  }
  return 0;
}

// ---------- degats ----------
export function hurt(e, dmg, o = {}) {
  if (e.state === 'dead') return false;
  e.hp -= dmg; e.hit = 0.16; e.stag = Math.max(e.stag, o.stag ?? 0.18);
  if (o.knock && o.dir) { e.kv.x += o.dir.x * o.knock; e.kv.z += o.dir.z * o.knock; }
  if (o.web) { e.web = Math.max(e.web, o.web); }
  if (o.stun) { e.stun = Math.max(e.stun, o.stun); }
  if (o.slow) { e.slow = Math.max(e.slow, o.slow); }
  fx.text(new T.V3(e.x, e.y + 2.1 * e.t.scale, e.z), String(Math.round(dmg)), o.cls || '');
  if (e.state === 'patrol' || e.state === 'search') alertGroup(e, true);
  if (e.hp <= 0) { ko(e); return true; }
  return false;
}
function ko(e) {
  e.state = 'dead'; e.dead = 0; e.web = e.stun = 0; e.bar.style.display = 'none';
  e.m.net.visible = e.m.zap.visible = false;
  sfx('ko'); fx.spark(new T.V3(e.x, e.y + 1, e.z), 0xffffff, 10, 6, 0.5, 0.12);
  fx.text(new T.V3(e.x, e.y + 2.4 * e.t.scale, e.z), 'K.O.', 'ko');
  emit('enemy-ko', { e });
}
export function alertGroup(e, silent) {
  for (const o of enemies) if (o !== e && o.state !== 'dead' && (o.group === e.group || Math.hypot(o.x - e.x, o.z - e.z) < 18) && (o.state === 'patrol' || o.state === 'search')) startAlert(o, true);
  if (e.state === 'patrol' || e.state === 'search') startAlert(e, silent);
}
function startAlert(e, silent) {
  e.state = 'alert'; e.st = 0; if (!silent) { fx.text(new T.V3(e.x, e.y + 2.3 * e.t.scale, e.z), '!', 'alert'); sfx('alert'); }
}

// ---------- IA ----------
function think(e, dt, P) {
  const t = e.t, dx = P.x - e.x, dz = P.z - e.z, dh = Math.hypot(dx, dz), dy = P.y - e.y;
  e.dh = dh; e.dy = dy;
  e.losT -= dt;
  if (e.losT <= 0) {
    e.losT = 0.22 + Math.random() * 0.08;
    const eye = new T.V3(e.x, e.y + 1.55 * t.scale, e.z), tgt = new T.V3(P.x, P.y + 1.0, P.z);
    e.los = dh < 70 && los(eye, tgt);
  }
  const fovOK = e.state !== 'patrol' || Math.abs(angDiff(e.yaw, Math.atan2(dx, dz))) < 2.1 || dh < 10;
  const sees = P.ok && dh < t.detect && Math.abs(dy) < 48 && fovOK && (e.los || dh < 6);
  if (sees) { e.seen = 0; e.last.x = P.x; e.last.z = P.z; } else e.seen += dt;

  switch (e.state) {
    case 'patrol': {
      if (sees) { alertGroup(e); break; }
      e.wait -= dt;
      if (e.wp && Math.hypot(e.wp.x - e.x, e.wp.z - e.z) < 0.8) { e.wp = null; e.wait = rand(1, 3.2); }
      if (!e.wp && e.wait <= 0) { const a = rand(0, TAU), r = rand(2, e.leash); e.wp = { x: e.home.x + Math.cos(a) * r, z: e.home.z + Math.sin(a) * r }; }
      e.walk = e.wp ? stepToward(e, e.wp.x, e.wp.z, t.patrol, dt) : 0;
      break;
    }
    case 'alert': {
      e.st += dt; e.yawGoal = Math.atan2(dx, dz); e.walk = 0;
      if (e.st > 0.45) { e.state = t.ranged ? 'shoot' : t.flee ? 'flee' : 'chase'; e.st = 0; }
      break;
    }
    case 'chase': {
      const reach = dh < t.melee.range * 0.92 && Math.abs(dy) < 3.4;
      const unreachable = dy > 9 && dh < 9;                      // le joueur est trop haut : on ne peut que le regarder
      if (e.seen > 5 || dh > t.lose || (dy > 26 && dh > 16)) { e.state = 'search'; e.st = 0; break; }
      if (unreachable) { e.st += dt; e.walk = 0; e.yawGoal = Math.atan2(dx, dz); if (e.st > 3.5) { e.state = 'search'; e.st = 0; } break; }
      e.st = 0;
      if (reach && e.cd <= 0) { e.state = 'attack'; e.wind = e.windMax = t.melee.wind; e.walk = 0; break; }
      const tx = sees || e.seen < 1.2 ? P.x : e.last.x, tz = sees || e.seen < 1.2 ? P.z : e.last.z;
      e.walk = reach ? 0 : stepToward(e, tx, tz, t.speed * e.spdK * (e.slow > 0 ? 0.45 : 1), dt);
      if (reach) e.yawGoal = Math.atan2(dx, dz);
      break;
    }
    case 'attack': {
      e.walk = 0; e.yawGoal = Math.atan2(dx, dz); e.wind -= dt;
      if (e.wind <= 0) {
        const m = t.melee, reach = dh < m.range * 1.45 && Math.abs(dy) < 3.8;
        if (m.slam) { fx.ring(new T.V3(e.x, e.y + 0.15, e.z), 0xff8a2a, m.range * 1.8, 0.4); sfx('boom'); }
        else { fx.slash(new T.V3(e.x, e.y + 1.2, e.z).addScaledVector(new T.V3(Math.sin(e.yaw), 0, Math.cos(e.yaw)), 0.7), e.yaw, 0xffb070, 0, 1.4, 0.18); sfx('whoosh'); }
        if (reach) playerAPI?.hurt(m.dmg * e.dmgK, new T.V3(e.x, e.y, e.z), m.knock);
        e.cd = m.cd * (e.slow > 0 ? 1.4 : 1); e.state = t.flee ? 'flee' : 'chase';
      }
      break;
    }
    case 'shoot': {
      const s = t.shot;
      if (e.seen > 6 || dh > t.lose || !P.ok) { e.state = 'search'; e.st = 0; break; }
      e.yawGoal = Math.atan2(dx, dz);
      const canShoot = e.los && dh < s.max + 8 && Math.abs(dy) < 60;
      e.strafeT -= dt; if (e.strafeT <= 0) { e.strafe = -e.strafe; e.strafeT = rand(1.5, 3.2); }
      let mvx = 0, mvz = 0;
      if (e.wind > 0) { e.walk = 0; e.wind -= dt; if (e.wind <= 0) fire(e, P); break; }
      if (dh > s.max || !e.los) { mvx = dx / dh; mvz = dz / dh; }
      else if (dh < s.min) { mvx = -dx / dh; mvz = -dz / dh; }
      else { mvx = -dz / dh * e.strafe * 0.7; mvz = dx / dh * e.strafe * 0.7; }
      e.walk = (mvx || mvz) ? stepToward(e, e.x + mvx * 3, e.z + mvz * 3, t.speed * e.spdK * (e.slow > 0 ? 0.45 : 1), dt) : 0;
      e.yawGoal = Math.atan2(dx, dz);
      if (canShoot && e.cd <= 0 && dy < 55) { e.wind = e.windMax = s.wind; sfx('alert'); }
      break;
    }
    case 'flee': {   // le voleur s'enfuit, se retourne parfois pour frapper
      if (dh < t.melee.range * 0.9 && e.cd <= 0 && Math.abs(dy) < 3) { e.state = 'attack'; e.wind = e.windMax = t.melee.wind; break; }
      const ax = e.x - dx, az = e.z - dz;
      e.fleeT -= dt;
      if (e.fleeT <= 0 || !e.fleeGoal) {
        e.fleeT = 1.2; const base = Math.atan2(e.x - P.x, e.z - P.z); let best = null, bs = -1;
        for (const a of [0, 0.5, -0.5, 1.0, -1.0, 1.6, -1.6, 2.3, -2.3]) {
          const ang = base + a, gx = e.x + Math.sin(ang) * 16, gz = e.z + Math.cos(ang) * 16;
          const from = new T.V3(e.x, e.y + 0.9, e.z), to = new T.V3(gx, e.y + 0.9, gz);
          const free = sv().ctl.geo.cast(from, to, 0.4, true) / 16, sc = free * 2 - Math.abs(a) * 0.35 + Math.random() * 0.2;
          if (sc > bs && groundAt(gx, gz) !== null) { bs = sc; best = { x: gx, z: gz }; }
        }
        e.fleeGoal = best;
      }
      const sp = t.speed * e.spdK * (e.slow > 0 ? 0.45 : 1) * (dh > 55 ? 0.6 : 1);
      e.walk = e.fleeGoal ? stepToward(e, e.fleeGoal.x, e.fleeGoal.z, sp, dt) : 0;
      if (!e.walk) e.fleeT = 0;
      break;
    }
    case 'search': {
      e.st += dt; e.walk = 0;
      const lx = e.last.x - e.x, lz = e.last.z - e.z, ld = Math.hypot(lx, lz);
      if (sees) { alertGroup(e, true); break; }
      if (ld > 1.5 && e.st < 5) e.walk = stepToward(e, e.last.x, e.last.z, t.speed * 0.55, dt);
      else if (e.st > 7) { e.state = 'patrol'; e.wp = { x: e.home.x, z: e.home.z }; e.st = 0; }
      break;
    }
  }
}

// ---------- projectiles ----------
function fire(e, P) {
  const s = e.t.shot, sc = e.t.scale;
  const mz = new T.V3(e.x + Math.sin(e.yaw) * 0.45, e.y + 1.35 * sc, e.z + Math.cos(e.yaw) * 0.45);
  const tgt = new T.V3(P.x, P.y + 1.0, P.z);
  const dist = mz.distanceTo(tgt), tof = dist / s.speed;
  tgt.x += P.vx * tof * 0.55; tgt.y += P.vy * tof * 0.3; tgt.z += P.vz * tof * 0.55;
  const dir = tgt.sub(mz).normalize();
  const spread = clamp(0.06 - 0.004 * e.tier, 0.03, 0.06) * (1 + dist / 45);
  dir.x += rand(-spread, spread); dir.y += rand(-spread, spread) * 0.6; dir.z += rand(-spread, spread); dir.normalize();
  const m = new T.Mesh(new T.Cyl(0.07, 0.07, 1.4, 6, 1, true), new T.Basic({ color: 0xff6a3a, transparent: true, opacity: 0.95, depthWrite: false, blending: 2 }));
  m.frustumCulled = false; m.position.copy(mz); m.quaternion.setFromUnitVectors(UP, dir); sv().scene.add(m);
  bullets.push({ m, p: mz.clone(), v: dir.multiplyScalar(s.speed), life: 2.6, dmg: s.dmg * e.dmgK });
  fx.flash(mz, 0xffc080, 0.45, 0.1); sfx('shot'); e.cd = s.cd * (e.slow > 0 ? 1.4 : 1);
}
function updateBullets(dt, P) {
  const { ctl } = sv();
  for (let i = bullets.length - 1; i >= 0; i--) {
    const b = bullets[i]; b.life -= dt;
    const from = b.p.clone(); b.p.addScaledVector(b.v, dt);
    let hit = false;
    const seg = b.p.distanceTo(from);
    if (seg > 0 && ctl.geo.cast(from, b.p, 0.08, true) < seg - 1e-3) { fx.spark(b.p, 0xffc27a, 5, 5, 0.3, 0.09); hit = true; }
    else if (P.ok) {
      // distance segment -> poitrine du joueur
      const c = new T.V3(P.x, P.y + 1.0, P.z), ab = b.p.clone().sub(from), tt = clamp(c.clone().sub(from).dot(ab) / (ab.lengthSq() || 1), 0, 1);
      if (from.clone().addScaledVector(ab, tt).distanceTo(c) < 0.95) { playerAPI?.hurt(b.dmg, from, 2.5); fx.spark(c, 0xff7a4a, 6, 5, 0.3, 0.1); hit = true; }
    }
    if (hit || b.life <= 0) { b.m.parent?.remove(b.m); b.m.geometry.dispose(); b.m.material.dispose(); bullets.splice(i, 1); }
    else b.m.position.copy(b.p);
  }
}

// ---------- animation / mise a jour ----------
const TINT = { r: 1, g: 1, b: 1 };
function animate(e, dt) {
  const m = e.m, t = e.t;
  e.anim += dt * (e.walk > 0.1 ? 3 + e.walk * 1.35 : 0);
  const sw = e.walk > 0.1 ? Math.sin(e.anim) * clamp(e.walk / 5, 0.25, 1) : 0, k = 0.85;
  const frozen = e.web > 0 || e.stun > 0;
  m.legL.rotation.x = lerp(m.legL.rotation.x, frozen ? 0 : sw * k, 0.4);
  m.legR.rotation.x = lerp(m.legR.rotation.x, frozen ? 0 : -sw * k, 0.4);
  let al = -sw * 0.8, ar = sw * 0.8;
  if (t.ranged && e.state !== 'dead') { ar = -1.35 + (e.wind > 0 ? 0.08 : 0); al = -0.25; }
  if (e.state === 'attack') { const f = 1 - clamp(e.wind / e.windMax, 0, 1); ar = f < 0.8 ? -2.6 * f / 0.8 : lerp(-2.6, -0.6, (f - 0.8) / 0.2); al = -0.5; }
  if (frozen) { ar = -1.1 + Math.sin(e.t0 * 18) * 0.12; al = -1.1 - Math.sin(e.t0 * 18) * 0.12; }
  m.armL.rotation.x = lerp(m.armL.rotation.x, al, 0.4);
  m.armR.rotation.x = lerp(m.armR.rotation.x, ar, 0.4);
  const lean = (e.stag > 0 ? -0.35 : 0) + (e.state === 'attack' ? 0.2 : 0) + (e.walk > 0.1 ? 0.12 : 0);
  m.hip.rotation.x = lerp(m.hip.rotation.x, lean, 0.3);
  m.hip.position.y = 0.92 + (e.walk > 0.1 ? Math.abs(Math.sin(e.anim)) * 0.04 : 0);
  // teinte : flash de coup, attente d'attaque, etourdi
  let r = 1, g = 1, b = 1;
  if (e.hit > 0) { r = g = b = 2.6; }
  else if (e.state === 'attack' || (e.state === 'shoot' && e.wind > 0)) { const p = 0.5 + 0.5 * Math.sin(e.t0 * 30); r = 1.5 + p * 0.6; g = 0.75; b = 0.7; }
  else if (e.stun > 0) { const p = 0.5 + 0.5 * Math.sin(e.t0 * 26); r = 0.8; g = 1.2 + p * 0.6; b = 1.9 + p * 0.8; }
  if (sv().input?.night) { r *= 0.62; g *= 0.62; b *= 0.66; }
  m.mat.color.setRGB(r, g, b);
  m.net.visible = e.web > 0; m.zap.visible = e.stun > 0;
  if (e.stun > 0) { m.zap.rotation.y += dt * 9; m.zap.scale.set(0.72 + Math.random() * 0.1, 1 + Math.random() * 0.1, 0.72 + Math.random() * 0.1); }
  if (e.web > 0) m.net.rotation.y += dt * 0.5;
}

export function update(dt, P) {
  const { camera } = sv();
  for (let i = enemies.length - 1; i >= 0; i--) {
    const e = enemies[i], m = e.m;
    e.t0 = (e.t0 || 0) + dt;
    if (e.state === 'dead') {
      e.dead += dt;
      const f = clamp(e.dead / 0.35, 0, 1);
      m.root.rotation.x = -f * (Math.PI / 2) * 0.96; m.root.position.y = e.y + f * 0.18;
      m.mat.color.setRGB(1, 1, 1);
      if (e.dead > 2.2) { const s = clamp(1 - (e.dead - 2.2) / 0.35, 0, 1); m.root.scale.setScalar(e.t.scale * s); if (s <= 0) { fx.spark(new T.V3(e.x, e.y + 0.4, e.z), 0xffffff, 8, 4, 0.4, 0.1); remove(e); } }
      continue;
    }
    e.cd -= dt; e.hit -= dt; e.stag -= dt; e.slow -= dt;
    const frozen = e.web > 0 || e.stun > 0;
    if (e.web > 0) e.web -= dt; if (e.stun > 0) e.stun -= dt;
    // recul
    if (e.kv.x || e.kv.z) {
      tryMove(e, e.kv.x * dt, e.kv.z * dt) || (e.kv.x *= 0.3, e.kv.z *= 0.3);
      const dec = Math.exp(-6 * dt); e.kv.x *= dec; e.kv.z *= dec; if (Math.hypot(e.kv.x, e.kv.z) < 0.15) e.kv.x = e.kv.z = 0;
    }
    e.walk = 0;
    if (!frozen && e.stag <= 0) think(e, dt, P);
    else { if (e.state === 'chase' && frozen) e.cd = Math.max(e.cd, 0.3); if (e.state === 'attack' || (e.state === 'shoot' && e.wind > 0)) { e.wind = 0; e.state = e.t.ranged ? 'shoot' : 'chase'; e.cd = Math.max(e.cd, 0.8); } }
    // separation
    for (const o of enemies) if (o !== e && o.state !== 'dead') { const dx = e.x - o.x, dz = e.z - o.z, d = Math.hypot(dx, dz); if (d < 0.95 && d > 1e-3) tryMove(e, dx / d * (0.95 - d) * 0.5, dz / d * (0.95 - d) * 0.5); }
    // orientation
    if (e.yawGoal !== undefined) { e.yaw += clamp(angDiff(e.yaw, e.yawGoal), -dt * 9, dt * 9); }
    m.root.position.set(e.x, e.y, e.z); m.root.rotation.y = e.yaw;
    animate(e, dt);
    // laser de visee du tireur
    if (e.type === 'shooter' && e.state === 'shoot' && e.wind > 0 && P.ok) {
      const mz = new T.V3(e.x + Math.sin(e.yaw) * 0.45, e.y + 1.35, e.z + Math.cos(e.yaw) * 0.45);
      fx.beam(mz, new T.V3(P.x, P.y + 1.0, P.z), 0xff2a3a, 0.05, 0.025 + 0.02 * (1 - e.wind / e.windMax));
    }
  }
  updateBullets(dt, P);
  // barres de vie
  const s = {};
  for (const e of enemies) {
    const show = e.state !== 'dead' && P.ok && (e.dh ?? 99) < 55 && (e.state !== 'patrol' || e.dh < 30 || e.critical);
    if (!show) { e.bar.style.display = 'none'; continue; }
    toScreen(new T.V3(e.x, e.y + 2.15 * e.t.scale, e.z), s);
    if (!s.front || s.x < -40 || s.x > innerWidth + 40 || s.y < -20 || s.y > innerHeight + 20) { e.bar.style.display = 'none'; continue; }
    e.bar.style.display = 'block';
    e.bar.style.transform = `translate(${s.x}px,${s.y}px) translate(-50%,-100%)`;
    e.barFill.style.width = Math.max(0, e.hp / e.hpMax * 100) + '%';
    e.bar.classList.toggle('web', e.web > 0); e.bar.classList.toggle('stun', e.stun > 0);
    e.bar.classList.toggle('hunt', e.state === 'chase' || e.state === 'shoot' || e.state === 'attack' || e.state === 'flee');
  }
}

// ---------- requetes pour le combat ----------
export function nearestInCone(ox, oy, oz, dirX, dirZ, range, cosHalf, vert = 4.5) {
  let best = null, bd = 1e9;
  for (const e of enemies) {
    if (e.state === 'dead') continue;
    const dx = e.x - ox, dz = e.z - oz, d = Math.hypot(dx, dz) - 0.35 * e.t.scale;
    if (d > range || Math.abs(e.y + 0.9 - oy) > vert) continue;
    const c = d < 0.6 ? 1 : (dx * dirX + dz * dirZ) / (Math.hypot(dx, dz) || 1);
    if (c < cosHalf) continue;
    const score = d - c * 1.5; if (score < bd) { bd = score; best = e; }
  }
  return best;
}
/** Rayon de visee contre les ennemis (capsule approchee par une sphere elargie). */
export function rayEnemy(o, d, maxDist, assist = 0.05) {
  let best = null, bt = maxDist;
  for (const e of enemies) {
    if (e.state === 'dead') continue;
    const c = new T.V3(e.x, e.y + 1.0 * e.t.scale, e.z).sub(o), tc = c.dot(d);
    if (tc < 0.5 || tc > bt) continue;
    const dist2 = c.lengthSq() - tc * tc, r = 0.78 * e.t.scale + tc * assist;
    if (dist2 < r * r && tc < bt) { bt = tc; best = e; }
  }
  return best ? { e: best, t: bt } : null;
}
export function inRadius(x, y, z, r, fn) {
  for (const e of enemies) if (e.state !== 'dead' && Math.hypot(e.x - x, e.z - z) < r && Math.abs(e.y + 1 - y) < r + 1) fn(e);
}
