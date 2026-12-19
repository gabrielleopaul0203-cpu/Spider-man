// Costumes : recolore le personnage actuel (Rook ou Kai) en combinaison de heros, avec toile, emblème et lentilles.
// Les couleurs sont reecrites dans l'attribut "pigment" du maillage et le motif est dessine par le shader existant.
import { sv, clamp, on } from './util.js';
import * as Cb from './combat.js';
import { state } from './save.js';

const P = (o) => o;
export const SUITS = {
  none:    { name: "Tenue d'origine", price: 0, desc: 'Le personnage tel que dans le jeu.' },
  classic: { name: 'Classique', price: 400, desc: 'Rouge et bleu, toile noire. Le grand classique.',
    pal: { head: '#d4152e', torso: '#d4152e', arms: '#d4152e', hands: '#d4152e', legs: '#1f43a3', feet: '#d4152e', web: '#14141c', lens: '#ffffff', emblem: '#14141c', webAmt: 0.85, glow: 0 } },
  miles:   { name: 'Rouge & Noir', price: 600, desc: 'Combinaison noire, toile et emblème rouges.',
    pal: { head: '#15151c', torso: '#15151c', arms: '#15151c', hands: '#15151c', legs: '#15151c', feet: '#d4152e', web: '#e0182f', lens: '#ffffff', emblem: '#e0182f', webAmt: 0.9, glow: 0.4 } },
  noir:    { name: 'Noir', price: 650, desc: 'Toute noire, emblème blanc, toile grise.',
    pal: { head: '#0d0d12', torso: '#0d0d12', arms: '#0d0d12', hands: '#0d0d12', legs: '#0d0d12', feet: '#0d0d12', web: '#4b4b58', lens: '#f4f4ff', emblem: '#f2f2ff', webAmt: 0.7, glow: 0 } },
  crimson: { name: 'Écarlate', price: 700, desc: 'Tout en rouge profond, lentilles dorées.',
    pal: { head: '#a8101f', torso: '#a8101f', arms: '#a8101f', hands: '#7c0b17', legs: '#7c0b17', feet: '#5c0710', web: '#3a050c', lens: '#ffd34a', emblem: '#ffd34a', webAmt: 0.8, glow: 0.15 } },
  stealth: { name: 'Fantôme', price: 800, desc: 'Blanc givré avec des lignes bleu glacier.',
    pal: { head: '#e9eef8', torso: '#e9eef8', arms: '#e9eef8', hands: '#d4dcec', legs: '#d4dcec', feet: '#9fb0cc', web: '#3fb8ff', lens: '#3fe0ff', emblem: '#2aa8ff', webAmt: 0.85, glow: 0.8 } },
  sunset:  { name: 'Aube', price: 900, desc: 'Orange et violet, comme un coucher de soleil.',
    pal: { head: '#ff7a2a', torso: '#ff7a2a', arms: '#ff6a3a', hands: '#7a2ea8', legs: '#5a2a9a', feet: '#3a1a70', web: '#2a0f4a', lens: '#fff2c0', emblem: '#2a0f4a', webAmt: 0.85, glow: 0.2 } },
  neon:    { name: 'Néon', price: 1000, desc: 'Combinaison sombre traversée de lignes néon.',
    pal: { head: '#10122a', torso: '#10122a', arms: '#10122a', hands: '#10122a', legs: '#10122a', feet: '#10122a', web: '#ff3df0', lens: '#3dfcff', emblem: '#3dfcff', webAmt: 1, glow: 1.6 } },
  gold:    { name: 'Doré', price: 1400, desc: "L'armure du champion : or et noir.",
    pal: { head: '#e8b81c', torso: '#e8b81c', arms: '#e8b81c', hands: '#15151c', legs: '#15151c', feet: '#e8b81c', web: '#3d2a00', lens: '#ffffff', emblem: '#15151c', webAmt: 0.8, glow: 0.3 } },
};
export const SUIT_ORDER = ['none', 'classic', 'miles', 'noir', 'crimson', 'stealth', 'sunset', 'neon', 'gold'];

const FS_DECL = `
uniform vec3 svWeb, svLens, svEmblem, svEyeL, svEyeR; uniform float svWebAmt, svGlow, svChest;
float svLine(float v,float w){ float aa=max(fwidth(v)*1.2,1e-4); return 1.-smoothstep(w-aa,w+aa,abs(v)); }
float svEmb(vec3 p){
  if(p.z<20.) return 0.;
  vec2 q=vec2(p.x,p.y-svChest)/1.7;
  float body=1.-smoothstep(.85,1.,length(q/vec2(15.,31.)));
  float head=1.-smoothstep(.8,1.,length((q-vec2(0.,40.))/vec2(10.,10.)));
  vec2 u=vec2(abs(q.x),q.y); float legs=0.;
  for(int i=0;i<4;i++){
    float yi=mix(24.,-26.,float(i)/3.), sl=mix(.7,-.75,float(i)/3.);
    float d=abs(u.y-(yi+sl*(u.x-10.)))/sqrt(1.+sl*sl);
    legs=max(legs,(1.-smoothstep(1.3,2.9,d))*step(9.,u.x)*step(u.x,52.));
  }
  return clamp(body+head+legs,0.,1.);
}
vec3 svSuit(vec3 dye, vec3 p){
  float ang=atan(p.z,p.x);
  float spoke=fract(ang*2.228)-.5;
  float ring=fract(p.y/58.+.33*sin(ang*7.))-.5;
  float web=max(svLine(spoke,.045),svLine(ring,.05));
  vec3 outc=mix(dye,svWeb*(1.+svGlow*.6),web*svWebAmt);
  float c=cos(.45), s=sin(.45);
  vec2 a=p.xy-svEyeL.xy, b=p.xy-svEyeR.xy; b.x=-b.x;
  vec2 al=vec2(a.x*c+a.y*s,-a.x*s+a.y*c), br=vec2(b.x*c+b.y*s,-b.x*s+b.y*c);
  float front=step(svEyeL.z-16.,p.z)*step(1500.,p.y);
  float el=length(al/vec2(25.,12.)), er=length(br/vec2(25.,12.));
  float lens=front*max(1.-smoothstep(.88,1.,el),1.-smoothstep(.88,1.,er));
  float rim=front*max(smoothstep(.8,.95,el)*(1.-smoothstep(1.08,1.25,el)),smoothstep(.8,.95,er)*(1.-smoothstep(1.08,1.25,er)));
  outc=mix(outc,vec3(.015),rim*.95); outc=mix(outc,svLens*(1.+svGlow*.5),lens);
  float emb=svEmb(p)*step(1150.,p.y)*step(p.y,1500.);
  return mix(outc,svEmblem,emb);
}
`;

const cache = new WeakMap();
function regionOf(name) {
  if (/^(head|neck|jaw|eye|eyelid|eyebrow|mouth|head_end)/.test(name)) return 0;
  if (/^(hand|thumb|index|middle|ring|pinky)/.test(name)) return 3;
  if (/^(upperarm|lowerarm|shoulder)/.test(name)) return 2;
  if (/^(foot|ball)/.test(name)) return 5;
  if (/^(upperleg|lowerleg)/.test(name)) return 4;
  return 1;
}
function hexRGB(h) { const n = parseInt(h.slice(1), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; }

function prep(mesh) {
  let c = cache.get(mesh.geometry); if (c) return c;
  const { T } = sv(), g = mesh.geometry, A = g.attributes, sk = mesh.skeleton, names = sk.bones.map(b => b.name);
  const si = A.skinIndex, sw = A.skinWeight, n = A.position.count, reg = new Uint8Array(n), rb = names.map(regionOf);
  for (let i = 0; i < n; i++) {
    let best = 0, bw = -1;
    for (let k = 0; k < 4; k++) { const w = sw.getComponent(i, k); if (w > bw) { bw = w; best = si.getComponent(i, k); } }
    reg[i] = rb[best] ?? 1;
  }
  const bindPos = nm => { const i = names.indexOf(nm); if (i < 0) return new T.V3(); return new T.V3().setFromMatrixPosition(new T.Mat4().copy(sk.boneInverses[i]).invert()).multiplyScalar(1000); };
  c = { reg, pig: new Float32Array(A.pigment.array), pos: new Float32Array(A.position.array), head: bindPos('head'), eyeL: bindPos('eye_l'), eyeR: bindPos('eye_r'), chest: bindPos('spine_03'), current: 'none' };
  cache.set(g, c); return c;
}
function patchShader(mesh, c) {
  const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  if (mat.userData.svPatched) return true;
  if (!mat.fragmentShader) return false;
  let fs = mat.fragmentShader;
  const a1 = 'vec3 dye=swatch.rgb;', a2 = 'bool cloth=kind==PRINT||kind==JACKET||kind==DENIM;', a3 = 'void main(){';
  if (!fs.includes(a1) || !fs.includes(a2) || !fs.includes(a3)) return false;
  fs = fs.replace(a3, FS_DECL + a3);
  fs = fs.replace(a1, a1 + ' if(kind==13){ dye=svSuit(dye,rest); }');
  fs = fs.replace(a2, 'bool cloth=kind==PRINT||kind==JACKET||kind==DENIM||kind==13;');
  mat.fragmentShader = fs;
  const { T } = sv(), u = mat.uniforms;
  for (const k of ['svWeb', 'svLens', 'svEmblem']) u[k] = { value: new T.Color(0xffffff) };
  u.svEyeL = { value: new T.V3() }; u.svEyeR = { value: new T.V3() }; u.svWebAmt = { value: 1 }; u.svGlow = { value: 0 }; u.svChest = { value: 1250 };
  mat.needsUpdate = true; mat.userData.svPatched = true; return true;
}

/** Applique un costume (ou la tenue d'origine) au personnage visible. */
export function apply(id = state().suit) {
  const mesh = Cb.getAvatar(); if (!mesh) return false;
  const c = prep(mesh), A = mesh.geometry.attributes, S = SUITS[id] || SUITS.none;
  const pig = A.pigment.array, pos = A.position.array, n = c.reg.length;
  if (!S.pal) {
    pig.set(c.pig); pos.set(c.pos); A.pigment.needsUpdate = true; A.position.needsUpdate = true; c.current = 'none'; return true;
  }
  if (!patchShader(mesh, c)) return false;
  const pal = S.pal, col = [pal.head, pal.torso, pal.arms, pal.hands, pal.legs, pal.feet].map(hexRGB);
  const cmap = [col[0], col[1], col[2], col[3], col[4], col[5]];
  const H = { x: c.head.x, y: c.eyeL.y + 35, z: c.head.z + 5 };
  for (let i = 0; i < n; i++) {
    const r = c.reg[i], o = i * 4, kind = Math.round(c.pig[o + 3]), x = c.pos[i * 3] * 1000, y = c.pos[i * 3 + 1] * 1000, z = c.pos[i * 3 + 2] * 1000;
    const rgb = cmap[r] || cmap[1];
    pig[o] = rgb[0]; pig[o + 1] = rgb[1]; pig[o + 2] = rgb[2]; pig[o + 3] = 13;
    // le cote du torse/legs garde la teinte secondaire (classique : flancs bleus)
    if (id === 'classic' && r === 1 && y < 1050) { const b = hexRGB('#1f43a3'); pig[o] = b[0]; pig[o + 1] = b[1]; pig[o + 2] = b[2]; }
    if (id === 'sunset') { const f = clamp((y - 700) / 800, 0, 1), a = hexRGB('#5a2a9a'), b = hexRGB('#ff7a2a'); if (r === 1 || r === 2 || r === 4) { pig[o] = a[0] + (b[0] - a[0]) * f; pig[o + 1] = a[1] + (b[1] - a[1]) * f; pig[o + 2] = a[2] + (b[2] - a[2]) * f; } }
    // cheveux : on les fait rentrer dans le crane pour ne garder que la cagoule
    if (kind === 4) {
      const dx = x - H.x, dy = y - H.y, dz = z - H.z, d = Math.hypot(dx, dy, dz) || 1, k = Math.min(d, 62) / d;
      pos[i * 3] = (H.x + dx * k) / 1000; pos[i * 3 + 1] = (H.y + dy * k) / 1000; pos[i * 3 + 2] = (H.z + dz * k) / 1000;
    } else { pos[i * 3] = c.pos[i * 3]; pos[i * 3 + 1] = c.pos[i * 3 + 1]; pos[i * 3 + 2] = c.pos[i * 3 + 2]; }
  }
  A.pigment.needsUpdate = true; A.position.needsUpdate = true;
  const u = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material).uniforms;
  u.svWeb.value.set(pal.web); u.svLens.value.set(pal.lens); u.svEmblem.value.set(pal.emblem); u.svWebAmt.value = pal.webAmt; u.svGlow.value = pal.glow;
  u.svEyeL.value.copy(c.eyeL); u.svEyeR.value.copy(c.eyeR);
  u.svChest.value = c.chest.y - 25;
  c.current = id;
  return true;
}
export function current() { const m = Cb.getAvatar(); return (m && cache.get(m.geometry)?.current) || 'none'; }

let watch = 0, lastMesh = null;
export function watchAvatar(dt, wanted) {
  watch -= dt; if (watch > 0) return; watch = 0.6;
  const m = Cb.getAvatar();
  if (!m) return;
  lastMesh = m;
  const want = wanted ?? state().suit;
  if ((cache.get(m.geometry)?.current || 'none') !== want) apply(want);
}
export const resetCache = () => { lastMesh = null; };
