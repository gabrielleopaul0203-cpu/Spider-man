// SPIDERMAN : visuels des toiles — filet trampoline tissé, voile de parachute
// cousue, pastilles d'impact, étincelles, tir de filet, repère lointain.
// AUCUNE physique ici : game/webs.js décide de tout, ce module ne fait que
// dessiner. Tout est procédural (petits shaders, géométries légères, aucune
// image) pour rester fluide sur téléphone.
import { sv, clamp, lerp, smooth, TAU } from './util.js';

const STREET = -19.2;   // hauteur de la rue (absente des volumes de collision, voir aim.js)

let T = null, scene = null;
/* Scène de la ville : le moteur rend aussi une petite scène annexe et
   window.__sv.scene passe de l'une à l'autre, on ne s'y fie donc pas. */
export function useScene(s) { scene = s; }
function ready() {
  T = sv().T;
  return !!(T?.Mesh && T.Shader && T.Geom && T.Attr && T.Plane && scene);
}
/* Taille de la zone de rendu, lue au moment du dessin (épaisseur des brins). */
const viewport = { x: 0, y: 0, z: 1, w: 1,
  copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; this.w = v.w; return this; } };
const dim = () => 1 - 0.42 * (sv().webU?.night?.value ?? 0);   // la nuit, la soie brille moins
const rgb = (hex, k = 1) => new T.Color(hex).multiplyScalar(k);
const easeOutBack = x => 1 + 2.7 * (x - 1) ** 3 + 1.7 * (x - 1) ** 2;

const add3 = (a, b, k = 1) => ({ x: a.x + b.x * k, y: a.y + b.y * k, z: a.z + b.z * k });
const sub3 = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const len3 = a => Math.hypot(a.x, a.y, a.z);
const norm3 = a => { const l = len3(a) || 1; return { x: a.x / l, y: a.y / l, z: a.z / l }; };
const cross3 = (a, b) => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });

function addMesh(geometry, material, order) {
  const m = new T.Mesh(geometry, material);
  m.frustumCulled = false;
  m.renderOrder = order;
  m.onBeforeRender = renderer => {
    renderer.getCurrentViewport(viewport);
    if (material.uniforms.uDim) material.uniforms.uDim.value = dim();
  };
  scene.add(m);
  return m;
}
function dispose(m) {
  if (!m) return;
  m.parent?.remove(m);
  m.geometry?.dispose?.();
  m.material?.dispose?.();
}

/* ====================== Brins face caméra ======================
   Même principe que le fil natif du jeu : une bande orientée vers la caméra,
   quelques pixels au minimum, avec un liseré sombre pour rester lisible sur
   le ciel comme sur le béton ensoleillé. Sert au filet, aux suspentes, aux
   étincelles et aux éclats. */
const NO_DEFORM = 'vec3 deform(vec3 p, float f, float k) { return p; }';
const ribbonVert = deform => `
uniform vec4 uViewport;
uniform float uMinPx;
uniform float uEdgePx;
uniform float uWidth;
attribute vec3 aPrev;
attribute vec3 aNext;
attribute vec4 aData;   // côté, demi-largeur (m), position le long du brin, type
attribute float aSeed;
varying float vOff;
varying float vRad;
varying float vEdge;
varying float vCov;
varying float vT;
varying float vKind;
varying float vSeed;
${deform}
void main() {
  vec3 P = deform(position, aData.z, aData.w);
  vec3 A = deform(aPrev, aData.z, aData.w);
  vec3 B = deform(aNext, aData.z, aData.w);
  vec3 p = (modelViewMatrix * vec4(P, 1.)).xyz;
  vec3 t = mat3(modelViewMatrix) * (B - A);
  vec2 delta = p.xy * t.z - t.xy * p.z;
  vec2 side = vec2(-delta.y, delta.x) * inversesqrt(max(dot(delta, delta), 1.e-12));
  float h = uViewport.w;
  float scale = clamp(h / 900., .8, 1.8);
  float px = aData.y * uWidth * projectionMatrix[1][1] * .5 * h / max(.1, -p.z);
  float minPx = uMinPx * scale;
  vRad = max(px, minPx);
  vCov = clamp(px / minPx, .5, 1.);
  vEdge = uEdgePx * scale;
  vOff = (vRad + vEdge + 1.) * aData.x;
  vT = aData.z; vKind = aData.w; vSeed = aSeed;
  gl_Position = projectionMatrix * vec4(p, 1.);
  gl_Position.xy += side * (2. * vOff * gl_Position.w) / uViewport.zw;
}`;
const RIBBON_FRAG = `
uniform vec3 uColor;
uniform vec3 uHot;
uniform vec3 uKey;
uniform float uAlpha;
uniform float uDissolve;
uniform float uTense;
uniform float uShoot;
uniform float uDim;
varying float vOff;
varying float vRad;
varying float vEdge;
varying float vCov;
varying float vT;
varying float vKind;
varying float vSeed;
void main() {
  float d = abs(vOff);
  float core = clamp(vRad + .5 - d, 0., 1.);
  float rim = max(0., clamp(vRad + vEdge + .5 - d, 0., 1.) - core);
  float a = core + .62 * rim;
  if (a <= .01) discard;
  float sheen = 1. - smoothstep(0., .75, d / vRad);
  vec3 col = mix(uColor, uHot, sheen * .6);
  if (vKind > .5 && vKind < 1.5) col = mix(col, uHot, uTense);       // cadre tendu
  col = mix(uKey, col * uDim, core / max(a, .001));
  float alpha = a * vCov * uAlpha;
  if (vKind > 2.5) alpha *= 1. - smoothstep(.35, 1., vT);             // amarre au loin
  if (vKind > 1.5) alpha *= step(vT, uShoot);                         // amarres qui partent
  alpha *= smoothstep(uDissolve - .12, uDissolve + .02, vSeed);       // fin : le fil se défait
  gl_FragColor = vec4(col, alpha);
}`;
function ribbonMaterial(color, hot, opts = {}) {
  return new T.Shader({
    vertexShader: ribbonVert(opts.deform || NO_DEFORM),
    fragmentShader: RIBBON_FRAG,
    uniforms: {
      uViewport: { value: viewport }, uMinPx: { value: opts.minPx ?? 0.9 }, uEdgePx: { value: opts.edgePx ?? 0.9 },
      uColor: { value: rgb(color) }, uHot: { value: rgb(hot, 1.15) }, uKey: { value: rgb(opts.key || '#1b1236') },
      uAlpha: { value: 1 }, uDissolve: { value: 0 }, uTense: { value: 0 }, uShoot: { value: 1 }, uDim: { value: 1 },
      uWidth: { value: 1 },
      ...(opts.uniforms || {}),
    },
    transparent: true, depthWrite: false, side: 2, ...(opts.additive ? { blending: 2 } : {}),
  });
}
/* strands : [{ n (points), w (demi-largeur, m ou fonction), kind }] */
function ribbons(strands, material, order) {
  let total = 0;
  for (const s of strands) { s.start = total; total += s.n; }
  const pos = new Float32Array(total * 6), prev = new Float32Array(total * 6), next = new Float32Array(total * 6);
  const data = new Float32Array(total * 8), seed = new Float32Array(total * 2), idx = [];
  for (const s of strands) {
    for (let i = 0; i < s.n; i++) {
      const rnd = 0.04 + Math.random() * 0.96;
      for (let k = 0; k < 2; k++) {
        const v = (s.start + i) * 2 + k;
        data[v * 4] = k ? 1 : -1;
        data[v * 4 + 1] = typeof s.w === 'function' ? s.w(i) : s.w;
        data[v * 4 + 2] = i / (s.n - 1);
        data[v * 4 + 3] = s.kind || 0;
        seed[v] = rnd;
      }
      if (i) {
        const a = (s.start + i - 1) * 2, b = (s.start + i) * 2;
        idx.push(a, a + 1, b, b, a + 1, b + 1);
      }
    }
  }
  const g = new T.Geom();
  g.setAttribute('position', new T.Attr(pos, 3));
  g.setAttribute('aPrev', new T.Attr(prev, 3));
  g.setAttribute('aNext', new T.Attr(next, 3));
  g.setAttribute('aData', new T.Attr(data, 4));
  g.setAttribute('aSeed', new T.Attr(seed, 1));
  g.setIndex(idx);
  // T.Attr COPIE les tableaux : on écrit ensuite dans ceux des attributs.
  const moving = ['position', 'aPrev', 'aNext'].map(n => g.attributes[n]);
  for (const a of moving) a.setUsage?.(35048);             // mis à jour souvent
  const [P, A, B] = moving.map(a => a.array);
  const mesh = addMesh(g, material, order);
  mesh.userData.strands = strands;
  mesh.userData.set = (si, pts) => {
    const s = strands[si];
    for (let i = 0; i < s.n; i++) {
      const p = pts[i], a = pts[i ? i - 1 : 0], b = pts[i < s.n - 1 ? i + 1 : i];
      for (let k = 0; k < 2; k++) {
        const o = ((s.start + i) * 2 + k) * 3;
        P[o] = p[0]; P[o + 1] = p[1]; P[o + 2] = p[2];
        A[o] = a[0]; A[o + 1] = a[1]; A[o + 2] = a[2];
        B[o] = b[0]; B[o + 1] = b[1]; B[o + 2] = b[2];
      }
    }
  };
  mesh.userData.commit = () => { for (const a of moving) a.needsUpdate = true; };
  return mesh;
}
const straight = (a, b, n, sag = 0) => Array.from({ length: n }, (_, i) => {
  const f = i / (n - 1);
  return [lerp(a.x, b.x, f), lerp(a.y, b.y, f) - Math.sin(Math.PI * f) * sag, lerp(a.z, b.z, f)];
});

/* ====================== Normale de la surface touchée ======================
   Le moteur ne donne que la distance : on sonde quatre rayons voisins pour
   retrouver l'orientation du mur / toit, et coller la pastille dessus. */
export function surfaceNormal(P, from) {
  const d = norm3(sub3(P, from));
  if (Math.abs(P.y - STREET) < 0.4) return { x: 0, y: 1, z: 0 };
  const back = { x: -d.x, y: -d.y, z: -d.z };
  const geo = sv().eng?.geo;
  if (!geo?.cast) return back;
  const u = norm3(cross3(d, Math.abs(d.y) > 0.9 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 }));
  const v = cross3(u, d);
  const hit = (off, k) => {
    const s = add3(add3(P, off, k), d, -1.2), e = add3(add3(P, off, k), d, 1.2);
    const c = geo.cast(s, e, 0.02, true);
    return c < 2.35 ? add3(s, d, c) : null;
  };
  const a = hit(u, 0.22), b = hit(u, -0.22), c = hit(v, 0.22), e = hit(v, -0.22);
  if (!a || !b || !c || !e) return back;
  const tu = sub3(a, b), tv = sub3(c, e);
  if (len3(tu) > 1.3 || len3(tv) > 1.3) return back;
  const n = norm3(cross3(tu, tv));
  return n.x * d.x + n.y * d.y + n.z * d.z > 0 ? { x: -n.x, y: -n.y, z: -n.z } : n;
}

/* ====================== Pastille de toile collée ====================== */
const SPLAT_VERT = `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`;
const SPLAT_FRAG = `
uniform vec3 uColor;
uniform float uAlpha;
uniform float uSeed;
uniform float uDim;
varying vec2 vUv;
float hash(float n) { return fract(sin(n) * 43758.5453); }
void main() {
  vec2 p = vUv * 2. - 1.;
  float r = length(p);
  if (r > 1.) discard;
  float a = atan(p.y, p.x);
  float N = 9.;
  float s = (a / 6.28318 + .5) * N;
  float k = mod(floor(s + .5), N);
  float jit = (hash(k + uSeed * 17.) - .5) * .42;
  float len = .62 + hash(k * 3.1 + uSeed * 9.) * .36;
  float ang = (s - floor(s + .5) - jit * .5) * 6.28318 / N;
  float dist = abs(sin(ang)) * r;
  float fw = fwidth(r) + .004;
  float width = mix(.055, .014, clamp(r / len, 0., 1.));
  float tail = 1. - smoothstep(len - .1, len, r);
  float spoke = (1. - smoothstep(width - fw, width + fw, dist)) * tail;
  float spokeEdge = (1. - smoothstep(width + .02, width + .02 + fw * 2., dist)) * tail;
  float f = fract(s - jit * .5 + .5);
  float scallop = sin(f * 3.14159);
  float d1 = abs(r - .36 * (1. - .2 * scallop));
  float d2 = abs(r - .62 * (1. - .17 * scallop));
  float ring = max(1. - smoothstep(.016 - fw, .016 + fw, d1), 1. - smoothstep(.012 - fw, .012 + fw, d2));
  float ringEdge = max(1. - smoothstep(.034, .034 + fw * 2., d1), 1. - smoothstep(.03, .03 + fw * 2., d2));
  float wob = .03 * sin(a * 7. + uSeed * 31.) + .022 * sin(a * 13. + uSeed * 5.);
  float blob = 1. - smoothstep(.17 - fw, .17 + fw, r - wob);
  float blobEdge = 1. - smoothstep(.2, .2 + fw * 2., r - wob);
  float body = max(max(spoke, ring * .9), blob);
  float edge = max(max(spokeEdge, ringEdge), blobEdge);
  float alpha = max(body, edge * .55) * uAlpha;
  if (alpha <= .01) discard;
  vec3 silk = mix(uColor, vec3(1.25), .35 + .4 * blob * (1. - smoothstep(0., .17, r)));
  vec3 col = mix(vec3(.02, .015, .06), silk * uDim, body / max(max(body, edge * .55), .001));
  gl_FragColor = vec4(col, alpha);
}`;
let planeGeo = null;
const splats = [];
export function splat(point, normal, color, now, { size = 1.5, life = 2.4, persist = false } = {}) {
  if (!ready()) return null;
  planeGeo ||= new T.Plane(1, 1);
  const mat = new T.Shader({
    vertexShader: SPLAT_VERT, fragmentShader: SPLAT_FRAG,
    uniforms: { uColor: { value: rgb(color) }, uAlpha: { value: 1 }, uSeed: { value: Math.random() }, uDim: { value: 1 } },
    transparent: true, depthWrite: false, side: 2,
  });
  const m = addMesh(planeGeo, mat, 10);
  const n = new T.V3(normal.x, normal.y, normal.z).normalize();
  m.position.set(point.x + n.x * 0.09, point.y + n.y * 0.09, point.z + n.z * 0.09);
  m.quaternion.setFromUnitVectors(new T.V3(0, 0, 1), n);
  m.rotateZ(Math.random() * TAU);
  m.scale.set(0.2, 0.2, 1);
  const o = { mesh: m, born: now, life, persist, size, level: 1,
    fade(a) { this.level = a; },
    remove() {
      const i = splats.indexOf(this); if (i >= 0) splats.splice(i, 1);
      m.parent?.remove(m); mat.dispose?.();
    } };
  splats.push(o);
  while (splats.filter(s => !s.persist).length > 10) splats.find(s => !s.persist).remove();
  return o;
}
function updateSplats(now) {
  for (const s of [...splats]) {
    const age = now - s.born;
    if (!s.persist && age > s.life) { s.remove(); continue; }
    const k = s.size * (age < 0.11 ? 0.2 + 0.8 * easeOutBack(clamp(age / 0.11, 0, 1)) : 1);
    s.mesh.scale.set(k, k, 1);
    s.mesh.material.uniforms.uAlpha.value = s.persist ? s.level : clamp((s.life - age) / 0.7, 0, 1);
  }
}

/* ====================== Éclats à l'impact ====================== */
const BURST_N = 10, BURST_LIFE = 0.34;
const bursts = [];   // réservoir de 3, réutilisés
export function burst(point, normal, color, now, power = 1) {
  if (!ready()) return;
  let b = bursts.find(x => now - x.born > BURST_LIFE);
  if (!b) {
    if (bursts.length < 3) {
      const mesh = ribbons(Array.from({ length: BURST_N }, () => ({ n: 2, w: i => (i ? 0.045 : 0.004) })),
        ribbonMaterial('#ffffff', '#ffffff', { minPx: 0.7, edgePx: 0.5 }), 13);
      b = { mesh, born: -9 };
      bursts.push(b);
    } else b = bursts[0];
  }
  b.born = now; b.p = { ...point }; b.power = power;
  b.mesh.material.uniforms.uColor.value.set(color);
  b.mesh.material.uniforms.uHot.value.set('#ffffff');
  const n = norm3(normal);
  b.vel = Array.from({ length: BURST_N }, (_, i) => {
    const a = i / BURST_N * TAU + Math.random() * 0.5;
    const u = norm3(cross3(n, Math.abs(n.y) > 0.9 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 }));
    const v = cross3(n, u);
    const sp = (6 + Math.random() * 7) * power;
    return { x: (u.x * Math.cos(a) + v.x * Math.sin(a) + n.x * 0.55) * sp,
             y: (u.y * Math.cos(a) + v.y * Math.sin(a) + n.y * 0.55) * sp,
             z: (u.z * Math.cos(a) + v.z * Math.sin(a) + n.z * 0.55) * sp };
  });
  updateBursts(now);
}
function updateBursts(now) {
  for (const b of bursts) {
    const age = now - b.born, on = age >= 0 && age <= BURST_LIFE;
    b.mesh.visible = on;
    if (!on) continue;
    b.vel.forEach((v, i) => {
      const head = age + 0.035, tail = Math.max(0, age - 0.05);
      const at = t => [b.p.x + v.x * t * (1 - t), b.p.y + v.y * t * (1 - t) - 4 * t * t, b.p.z + v.z * t * (1 - t)];
      b.mesh.userData.set(i, [at(tail), at(head)]);
    });
    b.mesh.userData.commit();
    b.mesh.material.uniforms.uAlpha.value = 1 - smooth(0.5, 1, age / BURST_LIFE);
  }
}

/* ====================== Étincelles de remontée ====================== */
const SPARKS = 30;
let sparkMesh = null;
const sparkSeed = Array.from({ length: SPARKS }, (_, i) =>
  ({ u: i / SPARKS + Math.random() * 0.03, a: Math.random() * TAU, r: 0.05 + Math.random() * 0.22, s: 0.8 + Math.random() * 0.5 }));
export function sparks(lines, now, color = '#ff9f43') {
  if (!lines.length) { if (sparkMesh) sparkMesh.visible = false; return; }
  if (!ready()) return;
  sparkMesh ||= ribbons(Array.from({ length: SPARKS }, () => ({ n: 2, w: i => (i ? 0.05 : 0.005) })),
    ribbonMaterial(color, '#fff1c4', { minPx: 0.8, edgePx: 0.3, additive: true }), 13);
  sparkMesh.visible = true;
  sparkSeed.forEach((s, i) => {
    const l = lines[i % lines.length];
    const d = sub3(l.to, l.from), L = len3(d) || 1, dir = norm3(d);
    const u = norm3(cross3(dir, Math.abs(dir.y) > 0.9 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 }));
    const v = cross3(dir, u);
    const span = Math.min(L, 34);                       // étincelles près du personnage
    const run = ((s.u + now * 34 * s.s / span) % 1) * span;
    const wob = s.a + now * 9;
    const at = m => {
      const q = add3(l.from, dir, clamp(m, 0, L));
      const rr = s.r * Math.sin(Math.PI * clamp(m / span, 0, 1));
      return [q.x + (u.x * Math.cos(wob) + v.x * Math.sin(wob)) * rr,
              q.y + (u.y * Math.cos(wob) + v.y * Math.sin(wob)) * rr,
              q.z + (u.z * Math.cos(wob) + v.z * Math.sin(wob)) * rr];
    };
    sparkMesh.userData.set(i, [at(run - 0.75), at(run)]);
  });
  sparkMesh.userData.commit();
}

/* ====================== Tir qui pose le filet ====================== */
let shotMesh = null, shotState = null;
export function shot(from, to, color, now) {
  if (!ready()) return;
  shotMesh ||= ribbons([{ n: 14, w: i => 0.018 + 0.03 * smooth(8, 13, i) }],
    ribbonMaterial(color, '#ffffff', { minPx: 1, edgePx: 0.9 }), 12);
  shotState = { from: { ...from }, to: { ...to }, born: now };
  updateShot(now);
}
function updateShot(now) {
  if (!shotMesh) return;
  const s = shotState, age = s ? now - s.born : 9;
  shotMesh.visible = age >= 0 && age < 0.55;
  if (!shotMesh.visible) return;
  const reachF = smooth(0, 0.14, age), tailF = smooth(0.12, 0.4, age);
  const at = f => [lerp(s.from.x, s.to.x, f), lerp(s.from.y, s.to.y, f) - Math.sin(Math.PI * f) * 0.6 * smooth(0.1, 0.5, age),
    lerp(s.from.z, s.to.z, f)];
  shotMesh.userData.set(0, Array.from({ length: 14 }, (_, i) => at(lerp(tailF * reachF, reachF, i / 13))));
  shotMesh.userData.commit();
  shotMesh.material.uniforms.uAlpha.value = 1 - smooth(0.3, 0.55, age);
}

/* ====================== Filet trampoline ======================
   Vraie toile tissée : 16 rayons, 9 spires festonnées avec un nœud à chaque
   croisement, un câble de bord tendu entre huit coins, des amarres jusqu'aux
   murs voisins et un voile fin au milieu. Le creux et les ondes du rebond
   sont calculés dans le shader. */
const NET_R = 6.2, SPOKES = 16, RINGS = 9, CORNERS = 8, LIFT = 0.75;
const NET_DEFORM = `
uniform vec4 uImp[3];    // x, z, instant, profondeur
uniform float uT;
uniform float uGrow;
uniform float uR;
uniform float uDepth;
vec3 deform(vec3 p, float f, float k) {
  if (k > 1.5) {
    float wob = 0.;
    for (int i = 0; i < 3; i++) {
      float tau = uT - uImp[i].z;
      if (uImp[i].w > 0. && tau >= 0. && tau < 2.) wob += uImp[i].w * exp(-3.2 * tau) * sin(tau * 36.);
    }
    p.y += wob * .09 * sin(3.14159 * f);
    return p;
  }
  float r = length(p.xz);
  float e = clamp(1. - r * r / (uR * uR * 1.2), 0., 1.);
  float pin = smoothstep(uR * 1.085, uR * .93, r);       // les coins amarrés ne bougent pas
  float y = -uDepth * e;
  float load = 0.;
  for (int i = 0; i < 3; i++) {
    vec4 m = uImp[i];
    float tau = uT - m.z;
    if (m.w <= 0. || tau < 0. || tau > 3.) continue;
    float d = length(p.xz - m.xy);
    float spring = tau < .12 ? sin(tau / .12 * 1.5708) : exp(-2.3 * (tau - .12)) * cos(10.5 * (tau - .12));
    y -= m.w * spring * exp(-d * d / 9.) * sqrt(e) * pin;
    float w = d - tau * 10.;
    y += m.w * .24 * sin(w * 2.5) * exp(-w * w / 2.4) * exp(-1.6 * tau) * sqrt(e) * pin;
    load += m.w * max(spring, 0.);
  }
  p.y += y + sin(uT * 2.2 + p.x * .8 + p.z * .6) * .035 * e;
  p.xz *= (1. - .028 * load * pin) * uGrow;                  // côtés tirés vers l'intérieur
  p.y *= uGrow;
  return p;
}`;
const SKIN_VERT = `
${NET_DEFORM}
varying vec2 vXZ;
varying float vR;
void main() {
  vXZ = position.xz;
  vR = length(position.xz) / uR;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(deform(position, 0., 0.), 1.);
}`;
const SKIN_FRAG = `
uniform vec3 uColor;
uniform float uAlpha;
uniform float uDim;
varying vec2 vXZ;
varying float vR;
void main() {
  vec2 g = vec2(vXZ.x + vXZ.y, vXZ.x - vXZ.y) * 2.6;
  vec2 fw = fwidth(g);
  vec2 q = min(fract(g), 1. - fract(g));
  float weave = max(1. - smoothstep(.035, .035 + fw.x, q.x), 1. - smoothstep(.035, .035 + fw.y, q.y));
  weave = mix(weave, .14, smoothstep(.2, .6, max(fw.x, fw.y)));
  float fade = 1. - smoothstep(.8, 1.02, vR);
  gl_FragColor = vec4(mix(uColor * .7, uColor * 1.25, weave) * uDim, (.09 + .34 * weave) * fade * uAlpha);
}`;
function frameAt(theta) {
  const step = TAU / CORNERS, i = Math.floor(theta / step + 1e-6), f = Math.max(0, theta / step - i);
  const sag = 1 - 0.075 * Math.sin(Math.PI * f);
  const x = lerp(Math.cos(i * step), Math.cos((i + 1) * step), f) * NET_R * 1.09 * sag;
  const z = lerp(Math.sin(i * step), Math.sin((i + 1) * step), f) * NET_R * 1.09 * sag;
  return [x, z];
}
const rFrame = theta => Math.hypot(...frameAt(theta % TAU));

export function createNet(c, now) {
  if (!ready()) return null;
  const geo = sv().eng?.geo;
  const cy = c.y + LIFT;
  const centre = { x: c.x, y: cy, z: c.z };
  let room = 6;
  try { if (geo?.cast) room = geo.cast(centre, { x: c.x, y: cy - 6, z: c.z }, 0.05, true); } catch {}
  room = Math.max(0.4, Math.min(room, cy - STREET));      // la rue n'est pas un volume de collision

  const strands = [], shapes = [];
  const add = (points, w, kind = 0) => { strands.push({ n: points.length, w, kind }); shapes.push(points); };
  const polar = (r, th) => [r * Math.cos(th), 0, r * Math.sin(th)];
  for (let j = 0; j < SPOKES; j++) {
    const th = j / SPOKES * TAU, R = rFrame(th);
    add(Array.from({ length: 14 }, (_, i) => polar(lerp(0.22, R, i / 13), th)), 0.03);
  }
  const F = [0, 0.08, 0.22, 0.4, 0.6, 0.78, 0.92];
  const jitter = Array.from({ length: RINGS + 1 }, () => Array.from({ length: SPOKES }, () => 1 + (Math.random() - 0.5) * 0.06));
  for (let k = 1; k <= RINGS; k++) {
    const points = [], widths = [];
    for (let j = 0; j < SPOKES; j++) {
      const r0 = rFrame(j / SPOKES * TAU) * k / (RINGS + 0.55) * jitter[k][j];
      const r1 = rFrame((j + 1) / SPOKES * TAU) * k / (RINGS + 0.55) * jitter[k][(j + 1) % SPOKES];
      for (const f of F) {
        points.push(polar(lerp(r0, r1, f) * (1 - 0.075 * Math.sin(Math.PI * f)), (j + f) / SPOKES * TAU));
        widths.push(f === 0 ? 0.062 : 0.019);
      }
    }
    points.push([...points[0]]); widths.push(widths[0]);
    add(points, i => widths[i]);
  }
  add(Array.from({ length: 17 }, (_, j) => polar(0.24, j / 16 * TAU)), 0.055);      // moyeu
  add(Array.from({ length: CORNERS * 10 + 1 }, (_, i) => {                          // câble de bord
    const [x, z] = frameAt((i % (CORNERS * 10)) / (CORNERS * 10) * TAU);
    return [x, 0, z];
  }), 0.085, 1);

  const pads = [];
  for (let i = 0; i < CORNERS; i++) {
    const th = i / CORNERS * TAU, [x, z] = frameAt(th);
    const from = { x: c.x + x, y: cy, z: c.z + z };
    let end = null, inWall = false;
    for (const rise of [0.3, -0.4]) {
      const d = norm3({ x: Math.cos(th), y: rise, z: Math.sin(th) });
      let hit = 18;
      try { if (geo?.cast) hit = geo.cast(from, add3(from, d, 18), 0.05, true); } catch {}
      if (hit < 0.5) { inWall = true; break; }               // le coin touche déjà un mur
      if (hit < 17.9) { end = add3(from, d, hit); pads.push(end); break; }
    }
    if (inWall) continue;
    const kind = end ? 2 : 3;
    end ||= add3(from, norm3({ x: Math.cos(th), y: 0.42, z: Math.sin(th) }), 7);
    add(straight({ x, y: 0, z }, { x: end.x - c.x, y: end.y - cy, z: end.z - c.z }, 10, 0.2), 0.042, kind);
  }

  const imp = new Float32Array(12);
  const shared = { uImp: { value: imp }, uT: { value: 0 }, uGrow: { value: 0 }, uR: { value: NET_R },
    uDepth: { value: clamp(room * 0.3, 0.15, 0.45) } };
  const mat = ribbonMaterial('#a9f7e4', '#f4fffc', { deform: NET_DEFORM, uniforms: shared, minPx: 0.85, edgePx: 1.05, key: '#06232e' });
  const threads = ribbons(strands, mat, 11);
  shapes.forEach((p, i) => threads.userData.set(i, p));
  threads.userData.commit();

  const RS = 12, TS = 48, pos = [], idx = [];
  for (let i = 0; i <= RS; i++) for (let j = 0; j <= TS; j++) {
    const th = (j % TS) / TS * TAU, R = rFrame(th) * 0.985 * i / RS;
    pos.push(R * Math.cos(th), 0, R * Math.sin(th));
  }
  for (let i = 0; i < RS; i++) for (let j = 0; j < TS; j++) {
    const a = i * (TS + 1) + j, b = a + TS + 1;
    idx.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const sg = new T.Geom();
  sg.setAttribute('position', new T.Attr(new Float32Array(pos), 3));
  sg.setIndex(idx);
  const skinMat = new T.Shader({ vertexShader: SKIN_VERT, fragmentShader: SKIN_FRAG,
    uniforms: { ...shared, uColor: { value: rgb('#7fe8d4') }, uAlpha: { value: 0 }, uDim: { value: 1 } },
    transparent: true, depthWrite: false, side: 2 });
  const skin = addMesh(sg, skinMat, 10);
  threads.position.set(c.x, cy, c.z);
  skin.position.set(c.x, cy, c.z);
  const padList = pads.map(p => splat(p, surfaceNormal(p, centre), '#9ff0e0', now, { size: 1.9, persist: true }));

  let hits = 0;
  return {
    group: threads,
    /* dx, dz : point d'impact par rapport au centre ; speed : vitesse de chute */
    impact(dx, dz, speed, age) {
      const i = (hits++ % 3) * 4;
      imp[i] = dx; imp[i + 1] = dz; imp[i + 2] = age;
      imp[i + 3] = clamp(speed * 0.06, 0.8, Math.max(0.35, Math.min(2.3, room - 0.15)));
    },
    update(age) {
      shared.uT.value = age;
      const g = clamp(age / 0.34, 0, 1);
      shared.uGrow.value = g >= 1 ? 1 : easeOutBack(g);
      const end = clamp((age - 8) / 2, 0, 1);                   // les deux dernières secondes
      mat.uniforms.uShoot.value = smooth(0.1, 0.45, age);
      mat.uniforms.uAlpha.value = 1 - end * end * end;
      mat.uniforms.uDissolve.value = end * 0.92;
      skinMat.uniforms.uAlpha.value = (1 - end) * smooth(0, 0.3, age);
      let tense = 0;
      for (let k = 0; k < 3; k++) {
        const tau = age - imp[k * 4 + 2];
        if (imp[k * 4 + 3] > 0 && tau >= 0) tense = Math.max(tense, Math.exp(-2.4 * tau));
      }
      mat.uniforms.uTense.value = tense;
      for (const p of padList) p?.fade(1 - end);
    },
    remove() { dispose(threads); dispose(skin); for (const p of padList) p?.remove(); },
    info: () => ({ strands: strands.length, anchors: pads.length, hits, depth: Math.max(imp[3], imp[7], imp[11]),
      alpha: mat.uniforms.uAlpha.value }),
  };
}

/* ====================== Parachute de toile ======================
   12 panneaux cousus qui gonflent entre leurs coutures, ourlet renforcé,
   évent au sommet, araignée et spires tissées, suspentes jusqu'aux mains. */
const GORES = 12, P_R = 2.75, P_CY = 2.07, P_TH0 = 0.1, P_TH1 = 1.76, P_SQ = 0.62;
const CANOPY_VERT = `
uniform float uT, uInflate, uFold, uFall, uGlide, uFlutter;
attribute vec2 aUv;
varying vec2 vUv;
varying vec3 vN;
varying vec3 vPos;
vec3 shape(vec2 w) {
  float ph = w.x * 6.2831853, v = w.y;
  float gore = abs(sin((ph - 3.14159265 / ${GORES}.) * ${GORES / 2}.));
  float th = mix(${P_TH0}, ${P_TH1}, v);
  float R = ${P_R} * (1. + .075 * gore * smoothstep(0., .6, v));
  float r = R * sin(th);
  float y = ${P_CY} + R * cos(th) * ${P_SQ} + .34 * gore * smoothstep(.76, 1., v);
  r *= 1. - .17 * uFall;
  y = ${P_CY} + (y - ${P_CY}) * (1. + .26 * uFall);
  float lip = uGlide * max(sin(ph), 0.) * smoothstep(.55, 1., v);
  r *= 1. - .15 * lip;
  y -= .32 * lip;
  y += sin(ph * 9. + uT * 15. + v * 4.) * .06 * uFlutter * smoothstep(.55, 1., v);
  r *= 1. + sin(uT * 2.6) * .02 * smoothstep(.3, 1., v);
  float k = clamp(uInflate, 0., 1.);
  r *= mix(.07 + .08 * v, max(uInflate, .07), k);
  y = mix(${P_CY} + 1.7 * (1. - v) - .5, y, k);
  r *= 1. - .84 * uFold;
  y = mix(y, ${P_CY} - .1 - v * 2.1, uFold);
  r += sin(ph * ${GORES}. + v * 14.) * .12 * uFold * v;
  return vec3(r * cos(ph), y, r * sin(ph));
}
void main() {
  vec3 p = shape(aUv);
  float back = aUv.y > .99 ? -1. : 1.;
  vec3 du = shape(aUv + vec2(.004, 0.)) - p;
  vec3 dv = (shape(aUv + vec2(0., .004 * back)) - p) * back;
  vN = normalize(normalMatrix * cross(du, dv));
  vec4 mv = modelViewMatrix * vec4(p, 1.);
  vPos = mv.xyz;
  vUv = aUv;
  gl_Position = projectionMatrix * mv;
}`;
const CANOPY_FRAG = `
uniform vec3 uA, uB, uSeam, uInk, uThread, uHem, uSun, uHero;
uniform float uAlpha, uDim, uAbove;
varying vec2 vUv;
varying vec3 vN;
varying vec3 vPos;
float seg(vec2 p, vec2 a, vec2 b, float ra, float rb) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0., 1.);
  return length(pa - ba * h) - mix(ra, rb, h);
}
float ell(vec2 p, vec2 c, vec2 r) { vec2 q = (p - c) / r; return (length(q) - 1.) * min(r.x, r.y); }
float spider(vec2 p) {
  p.x = abs(p.x);
  float d = ell(p, vec2(0., -.8), vec2(.54, .76));
  d = min(d, ell(p, vec2(0., .2), vec2(.34, .4)));
  d = min(d, ell(p, vec2(0., .66), vec2(.18, .18)));
  d = min(d, seg(p, vec2(.09, .76), vec2(.2, 1.02), .06, .02));
  d = min(d, seg(p, vec2(.2, .42), vec2(.86, 1.14), .12, .09));
  d = min(d, seg(p, vec2(.86, 1.14), vec2(.72, 2.28), .09, .02));
  d = min(d, seg(p, vec2(.28, .28), vec2(1.34, .72), .12, .09));
  d = min(d, seg(p, vec2(1.34, .72), vec2(2.18, 1.58), .09, .02));
  d = min(d, seg(p, vec2(.28, .06), vec2(1.44, -.2), .12, .09));
  d = min(d, seg(p, vec2(1.44, -.2), vec2(2.22, -1.14), .09, .02));
  d = min(d, seg(p, vec2(.2, -.1), vec2(1.02, -1.0), .12, .09));
  d = min(d, seg(p, vec2(1.02, -1.0), vec2(1.14, -2.34), .09, .02));
  return d;
}
float stripe(float x, float w, float aa) { return 1. - smoothstep(w, w + aa, abs(x)); }
void main() {
  float u = vUv.x, v = vUv.y;
  if (v < .045) discard;                                   // évent du sommet
  float ph = u * 6.2831853;
  float th = mix(${P_TH0}, ${P_TH1}, v);
  float arc = ${P_R} * th;                                  // distance au sommet (m)
  float ring = ${P_R} * sin(th) * 6.2831853;                // tour à cette hauteur (m)
  float gore = floor(u * ${GORES}. + .5);
  vec3 col = mod(gore, 2.) < .5 ? uA : uB;

  vec2 g = vec2(u * 96., arc / .24);                        // armature « ripstop »
  vec2 fg = vec2(96. * fwidth(u), fwidth(arc) / .24);
  vec2 q = min(fract(g), 1. - fract(g));
  float rip = max(stripe(q.x, .045, fg.x), stripe(q.y, .045, fg.y)) * (1. - smoothstep(.2, .55, max(fg.x, fg.y)));
  col *= 1. - .16 * rip;
  float lobe = abs(fract(u * ${GORES}.) - .5);              // 0 sur la couture
  col *= .88 + .2 * smoothstep(0., .5, lobe);              // le panneau bombe

  vec2 m = arc * vec2(cos(ph), sin(ph));
  float scallop = sin(3.14159265 * fract(u * ${GORES}. + .5));
  float aa = fwidth(arc) + .004;
  float web = max(stripe(arc - (2.95 - .2 * scallop), .022, aa), stripe(arc - (3.85 - .26 * scallop), .022, aa));
  web = max(web, stripe(arc - (4.66 - .3 * scallop), .022, aa));
  web = max(web, stripe((fract(u * ${GORES * 2}.) - .5) * ring / ${GORES * 2}., .014, aa) * step(.7, arc) * (1. - step(4.7, arc)));
  col = mix(col, uThread, web * .8);
  float ink = 0.;
  if (arc < 3.1) {
    float sd = spider(m / 1.14) * 1.14;
    ink = 1. - smoothstep(-aa, aa, sd);
    col = mix(col, uThread, (1. - smoothstep(.07, .07 + aa * 2., sd)) * (1. - ink));
    col = mix(col, uInk, ink);
  }

  float du = lobe * ring / ${GORES}.;                       // distance à la couture (m)
  float dax = fwidth(u) * ring + .004;
  float seam = stripe(du, .032, dax);
  col = mix(col, uSeam, seam);
  float stitch = stripe(du - .095, .012, dax) * step(.42, fract(arc / .15));
  col = mix(col, uThread, stitch);
  float hem = smoothstep(.905, .918, v);                    // ourlet renforcé
  col = mix(col, uHem, hem);
  float dash = step(.4, fract(u * 210.));
  float hemStitch = max(stripe(v - .935, .0035, .002), stripe(v - .982, .0035, .002)) * dash;
  col = mix(col, uThread, hemStitch * (1. - smoothstep(.3, .8, fwidth(u * 210.))));
  float vent = 1. - smoothstep(.075, .088, v);
  col = mix(col, uHem, vent);

  vec3 n = normalize(vN);
  if (!gl_FrontFacing) n = -n;
  vec3 view = normalize(-vPos);
  float diff = max(dot(n, uSun), 0.);
  float through = gl_FrontFacing ? 0. : max(dot(-n, uSun), 0.);
  col *= .66 + .42 * diff + .3 * through;                   // la soie laisse passer le jour
  col += uA * .16 * pow(1. - abs(dot(n, view)), 2.5);
  float solid = max(max(ink, seam), max(hem, vent));
  // fenêtre transparente : la voile ne doit cacher ni le héros ni la visée
  float hide = smoothstep(.93, .992, dot(view, normalize(-uHero))) * smoothstep(-.3, .8, vPos.z - uHero.z);
  hide = max(hide, smoothstep(.975, .998, view.z));
  float alpha = uAlpha * mix(.82, .97, solid) * (1. - .34 * uAbove) * (1. - .8 * hide);
  gl_FragColor = vec4(col * uDim, alpha);
}`;
const para = { t: 0, clock: 0, canopy: null, cords: null, sway: 0, swayV: 0, lastSide: 0,
  s: { inflate: 0, fold: 0, fall: 0, glide: 0, flutter: 0 }, opening: false };

/* Même forme que dans le shader, pour accrocher les suspentes au bord. */
function canopyPoint(u, v, k, time) {
  const ph = u * TAU;
  const gore = Math.abs(Math.sin((ph - Math.PI / GORES) * GORES / 2));
  const th = lerp(P_TH0, P_TH1, v);
  const R = P_R * (1 + 0.075 * gore * smooth(0, 0.6, v));
  let r = R * Math.sin(th);
  let y = P_CY + R * Math.cos(th) * P_SQ + 0.34 * gore * smooth(0.76, 1, v);
  r *= 1 - 0.17 * k.fall;
  y = P_CY + (y - P_CY) * (1 + 0.26 * k.fall);
  const lip = k.glide * Math.max(Math.sin(ph), 0) * smooth(0.55, 1, v);
  r *= 1 - 0.15 * lip;
  y -= 0.32 * lip;
  y += Math.sin(ph * 9 + time * 15 + v * 4) * 0.06 * k.flutter * smooth(0.55, 1, v);
  r *= 1 + Math.sin(time * 2.6) * 0.02 * smooth(0.3, 1, v);
  const inf = clamp(k.inflate, 0, 1);
  r *= lerp(0.07 + 0.08 * v, Math.max(k.inflate, 0.07), inf);
  y = lerp(P_CY + 1.7 * (1 - v) - 0.5, y, inf);
  r *= 1 - 0.84 * k.fold;
  y = lerp(y, P_CY - 0.1 - v * 2.1, k.fold);
  r += Math.sin(ph * GORES + v * 14) * 0.12 * k.fold * v;
  return [r * Math.cos(ph), y, r * Math.sin(ph)];
}
function buildPara() {
  const NA = 96, NV = 18, pos = [], uvs = [], idx = [];
  for (let j = 0; j <= NV; j++) for (let i = 0; i <= NA; i++) {
    pos.push(0, 0, 0);
    uvs.push(i / NA, j / NV);
  }
  for (let j = 0; j < NV; j++) for (let i = 0; i < NA; i++) {
    const a = j * (NA + 1) + i, b = a + NA + 1;
    idx.push(a, a + 1, b, a + 1, b + 1, b);
  }
  const g = new T.Geom();
  g.setAttribute('position', new T.Attr(new Float32Array(pos), 3));
  g.setAttribute('aUv', new T.Attr(new Float32Array(uvs), 2));
  g.setIndex(idx);
  const u = name => ({ value: rgb(name) });
  const mat = new T.Shader({ vertexShader: CANOPY_VERT, fragmentShader: CANOPY_FRAG,
    uniforms: { uT: { value: 0 }, uInflate: { value: 0 }, uFold: { value: 0 }, uFall: { value: 0 },
      uGlide: { value: 0 }, uFlutter: { value: 0 }, uAlpha: { value: 1 }, uDim: { value: 1 },
      uA: u('#ffe28a'), uB: u('#f7a93a'), uSeam: u('#9a5a14'), uInk: u('#24163f'), uThread: u('#fffaf0'),
      uHem: u('#c9641f'), uSun: { value: new T.V3(0, 1, 0) }, uHero: { value: new T.V3(0, -2, -6) },
      uAbove: { value: 0 } },
    transparent: true, depthWrite: true, side: 2 });
  para.canopy = addMesh(g, mat, 9);
  const cords = [];
  for (let i = 0; i < GORES; i++) cords.push({ n: 7, w: 0.013 });
  cords.push({ n: 4, w: 0.026 }, { n: 4, w: 0.026 });       // sangles jusqu'aux mains
  const cordMat = ribbonMaterial('#ffefcf', '#ffffff', { minPx: 0.75, edgePx: 0.85, key: '#2a1830' });
  cordMat.depthWrite = true;               // dessinées avant la voile : visibles à travers
  para.cords = ribbons(cords, cordMat, 8);
}
/* on : parachute tenu en l'air. info : { now, pos, vel, yaw, wrists, camera } */
export function parachute(on, info) {
  if (!para.canopy && (!on || !ready())) return;
  if (!para.canopy) { buildPara(); para.clock = info.now; }
  const dt = clamp(info.now - para.clock, 0, 0.05);
  para.clock = info.now;
  if (on && !para.opening) { para.opening = true; }
  if (!on) para.opening = false;
  para.t = clamp(para.t + (on ? dt / 0.5 : -dt / 0.34), 0, 1);
  const show = para.t > 0.001;
  para.canopy.visible = show;
  para.cords.visible = show;
  if (!show) return;
  const { pos, vel, yaw, wrists, camera } = info;
  const fwd = vel.x * Math.sin(yaw) + vel.z * Math.cos(yaw);
  const side = vel.x * Math.cos(yaw) - vel.z * Math.sin(yaw);
  const speed = Math.hypot(vel.x, vel.y, vel.z);
  const s = para.s, ease = Math.min(1, dt * 6);
  s.inflate = on ? easeOutBack(para.t) : 1;
  s.fold = on ? 0 : 1 - para.t;
  s.fall += (smooth(7, 30, -vel.y) - s.fall) * ease;
  s.glide += (smooth(6, 26, fwd) - s.glide) * ease;
  s.flutter += (0.3 + 0.7 * smooth(5, 34, speed) - s.flutter) * ease;
  // balancement : petit pendule amorti, secoué par les virages
  if (dt > 0) {
    const push = clamp((side - para.lastSide) / dt, -60, 60);
    para.swayV += (-para.sway * 10 - para.swayV * 1.7 + push * 0.012) * dt;
    para.sway = clamp(para.sway + para.swayV * dt, -0.22, 0.22);
  }
  para.lastSide = side;

  const u = para.canopy.material.uniforms;
  u.uT.value = info.now;
  u.uInflate.value = s.inflate; u.uFold.value = s.fold; u.uFall.value = s.fall;
  u.uGlide.value = s.glide; u.uFlutter.value = s.flutter;
  u.uAlpha.value = on ? smooth(0, 0.2, para.t) : smooth(0, 0.45, para.t);
  if (camera?.matrixWorldInverse) {
    camera.updateMatrixWorld();
    u.uSun.value.set(0.35, 0.85, -0.4).normalize().transformDirection(camera.matrixWorldInverse);
    u.uHero.value.set(pos.x, pos.y + 1.1, pos.z).applyMatrix4(camera.matrixWorldInverse);
    u.uAbove.value = clamp((camera.position.y - pos.y - 4.5) / 3, 0, 1);    // vue de dessus : plus transparente
  }

  // vue à la première personne : suspentes affinées, sinon énormes sous le nez
  const near = !!camera && Math.hypot(camera.position.x - pos.x,
    camera.position.y - pos.y - 1.4, camera.position.z - pos.z) < 1.6;
  para.cords.material.uniforms.uWidth.value = near ? 0.3 : 1;
  para.cords.material.uniforms.uMinPx.value = near ? 0.6 : 0.75;

  const pivot = { x: pos.x, y: pos.y + 1.28, z: pos.z };     // hauteur des mains
  const c = para.canopy;
  c.position.set(pivot.x, pivot.y, pivot.z);
  c.rotation.set(
    clamp(fwd * 0.008, -0.12, 0.24) + Math.sin(info.now * 1.45) * 0.035,
    yaw,
    para.sway + Math.sin(info.now * 1.9) * 0.05,
    'YXZ');
  c.updateMatrixWorld();

  const hands = [0, 1].map(d => wrists[d] || {
    x: pivot.x + Math.cos(yaw) * (d ? -0.38 : 0.38), y: pivot.y, z: pivot.z - Math.sin(yaw) * (d ? -0.38 : 0.38) });
  const world = p => new T.V3(p[0], p[1], p[2]).applyMatrix4(c.matrixWorld);
  const knot = d => {          // réunion des suspentes, au-dessus de chaque main
    const h = hands[d], top = world([d ? -0.7 : 0.7, 0.95, 0]);
    return { x: lerp(h.x, top.x, 0.75), y: lerp(h.y, top.y, 0.75), z: lerp(h.z, top.z, 0.75) };
  };
  const knots = [knot(0), knot(1)];
  for (let i = 0; i < GORES; i++) {
    const uSeam = (i + 0.5) / GORES;                          // suspentes sur les coutures
    const rim = canopyPoint(uSeam, 1, s, info.now);
    const d = Math.cos(uSeam * TAU) > 0 ? 0 : 1;              // +x local = côté main gauche
    para.cords.userData.set(i, straight(world(rim), knots[d], 7, 0.05 + s.fold * 0.5));
  }
  // près de la caméra, les sangles se réduisent au nœud (invisibles)
  para.cords.userData.set(GORES, straight(knots[0], near ? knots[0] : hands[0], 4));
  para.cords.userData.set(GORES + 1, straight(knots[1], near ? knots[1] : hands[1], 4));
  para.cords.userData.commit();
  para.cords.material.uniforms.uAlpha.value = u.uAlpha.value;
}
export const paraInfo = () => ({ open: para.t, visible: !!para.canopy?.visible,
  inflate: para.s.inflate, fold: para.s.fold, fall: para.s.fall, glide: para.s.glide,
  pos: para.canopy ? { x: para.canopy.position.x, y: para.canopy.position.y, z: para.canopy.position.z } : null });

/* ====================== Repère d'accroche lointaine ====================== */
let farEl = null;
export function farMarker(point, camera, meters) {
  if (!point || !camera || !ready()) { if (farEl) farEl.hidden = true; return; }
  if (!farEl) {
    const style = document.createElement('style');
    style.textContent = `#sv-far{position:fixed;left:0;top:0;z-index:5;pointer-events:none;will-change:transform}
#sv-far[hidden]{display:none}
#sv-far i{position:absolute;left:-13px;top:-13px;width:22px;height:22px;border:2px solid #7be495;border-radius:50%;
box-shadow:0 0 0 2px #10261a,inset 0 0 0 2px #10261a,0 0 12px #7be495;animation:sv-far 1.1s ease-in-out infinite}
#sv-far i::after{content:'';position:absolute;left:7px;top:7px;width:8px;height:8px;background:#eafff0;border:1px solid #10261a;transform:rotate(45deg)}
#sv-far b{position:absolute;left:0;top:14px;transform:translateX(-50%);font:700 13px/1.2 system-ui,sans-serif;color:#eafff0;
background:rgba(16,38,26,.82);border:1px solid #7be495;border-radius:999px;padding:1px 7px;white-space:nowrap}
@keyframes sv-far{50%{transform:scale(1.22)}}`;
    document.head.append(style);
    farEl = document.createElement('div');
    farEl.id = 'sv-far';
    farEl.setAttribute('aria-hidden', 'true');
    farEl.append(document.createElement('i'), document.createElement('b'));
    document.body.append(farEl);
  }
  camera.updateMatrixWorld();
  const v = new T.V3(point.x, point.y, point.z).applyMatrix4(camera.matrixWorldInverse);
  if (v.z > -1) { farEl.hidden = true; return; }              // derrière la caméra
  v.applyMatrix4(camera.projectionMatrix);
  const canvas = document.getElementById('scene');
  const r = canvas?.getBoundingClientRect?.() || { left: 0, top: 0, width: innerWidth, height: innerHeight };
  const x = r.left + (clamp(v.x, -0.94, 0.94) * 0.5 + 0.5) * r.width;
  const y = r.top + (-clamp(v.y, -0.88, 0.9) * 0.5 + 0.5) * r.height;
  farEl.hidden = false;
  farEl.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
  const text = Math.round(meters) + ' m';
  if (farEl.lastChild.textContent !== text) farEl.lastChild.textContent = text;
}

/* Une fois par image, avant le rendu : ce qui s'anime tout seul. */
export function frame(now) {
  updateSplats(now);
  updateBursts(now);
  updateShot(now);
}
