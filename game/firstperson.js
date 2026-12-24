// Swing City — vue première personne (toiles32, demande Léo-Paul 21:20).
// « Sans modifier le fonctionnement » : la vue troisième personne ne bouge
// PAS d'un poil (quand la vue 1re personne est éteinte, ce module ne touche
// ni à la caméra ni au corps). Touche B (clavier) = basculer, R3 manette,
// bouton VUE téléphone, interrupteur dans les paramètres pause. Défaut : OFF.
//
// Principe : le moteur calcule sa caméra habituelle (position, orientation,
// FOV) exactement comme avant ; juste avant le rendu (hook beforeRender du
// bundle patché), si la vue 1re personne est active, on déplace l'œil à la
// tête du personnage en gardant l'orientation du regard (même direction que
// la vue normale, roulis retiré pour le confort). La visée (aim.js) lit la
// matrice caméra : même direction de rayon, origine à la tête — le point
// visé/accroché ne change pas. Physique, modes, auto, salons, téléphone,
// manette : intacts. On voit les fils natifs bouger depuis les mains ;
// le corps local (un seul mesh skinné, impossible de cacher que la tête)
// est masqué, remplacé par deux petites mains suivies sur les vrais os
// handL/handR. Les autres joueurs gardent leur modèle complet.
export const FP_EYE_H = 1.62;      // hauteur d'œil au-dessus des pieds (repli)
export const FP_FOV_BONUS = 8;     // FOV un peu plus large en 1re personne
export const FP_NEAR = 0.05;       // near plane resserré (murs proches)
export const FP_BLEND_S = 0.2;     // transition douce 200 ms
export const FP_SMOOTH_TAU = 0.12; // lissage anti-vibration (toiles32)
export const FP_HEAD_KEEP = 0.3;   // part du mouvement de tête conservée

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smooth = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };

/* Position de l'œil : os de tête si dispo (suit les acrobaties), sinon
   pieds + 1,62 m. Garde-fou : jamais à plus de 2,2 m du personnage. */
export function fpEye(pos, head) {
  if (head && Number.isFinite(head.x) &&
      Math.hypot(head.x - pos.x, head.y - pos.y, head.z - pos.z) <= 2.2)
    return { x: head.x, y: head.y + 0.08, z: head.z };
  return { x: pos.x, y: pos.y + FP_EYE_H, z: pos.z };
}
/* FOV 1re personne : base moteur + bonus + petit effet vitesse. */
export const fpFov = (base, speed = 0) =>
  base + FP_FOV_BONUS + Math.min(3, Math.max(0, speed) * 0.04);
/* Amortissement exponentiel indépendant des fps (toiles32 anti-vibration). */
export const fpDamp = (cur, target, dt, tau = FP_SMOOTH_TAU) =>
  cur + (target - cur) * (1 - Math.exp(-Math.max(0, dt) / tau));
/* Cible d'œil adoucie : on ne garde que 30 % des écarts de l'os de tête
   par rapport au point stable pieds+1,62 m. L'animation (course,
   balancement, acrobaties) faisait vibrer la vue image par image. */
export function fpEyeTarget(pos, head) {
  const base = { x: pos.x, y: pos.y + FP_EYE_H, z: pos.z };
  const raw = fpEye(pos, head);
  return { x: base.x + (raw.x - base.x) * FP_HEAD_KEEP,
           y: base.y + (raw.y - base.y) * FP_HEAD_KEEP,
           z: base.z + (raw.z - base.z) * FP_HEAD_KEEP };
}
/* Avancement de la transition 0 (vue normale) -> 1 (1re personne). */
export const fpBlendStep = (blend, on, dt) =>
  clamp(blend + (on ? dt : -dt) / FP_BLEND_S, 0, 1);
/* Touche B du clavier uniquement (pas de répétition, pas de modificateur).
   V reste le reset natif du moteur : on n'y touche pas. */
export const isViewToggleKey = e =>
  !!e && e.code === 'KeyB' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey;

export function createFirstPerson(deps = {}) {
  const settings = deps.settings;
  let on = !!settings?.get?.('firstPerson');
  let blend = on ? 1 : 0;
  let lastT = 0;
  let local = null;        // { root, meshes[], head, hands[] }
  let proxies = null;      // [mesh main gauche, mesh main droite]
  let baseNear = null;
  let smoothOff = null;   // décalage œil-joueur lissé (anti-vibration)
  let smoothFov = null;

  const sv = () => (typeof window !== 'undefined' ? window.__sv : null);

  function findLocal(scene, pos) {
    // Le personnage local : groupe skinné dont la racine est près du joueur
    // (les clones des autres joueurs sont dans leurs propres groupes, loin
    // ou pas encore là ; en cas d'égalité on prend le plus proche).
    let best = null, bestD = 9;
    for (const child of scene?.children || []) {
      let skinned = null;
      child.traverse?.(o => { if (!skinned && o.isSkinnedMesh && o.skeleton?.bones?.length) skinned = o; });
      if (!skinned) continue;
      const d = Math.hypot((child.position?.x || 0) - pos.x,
        (child.position?.y || 0) - pos.y, (child.position?.z || 0) - pos.z);
      if (d < bestD) { bestD = d; best = { root: child, skinned }; }
    }
    if (!best) return null;
    const meshes = [];
    best.root.traverse(o => { if (o.isMesh) meshes.push(o); });
    const bones = best.skinned.skeleton.bones;
    const bone = re => bones.find(b => re.test(b.name || '')) || null;
    return {
      root: best.root, meshes,
      head: bone(/^head/i),
      hands: [bone(/hand.*l|hand_l|lefthand/i), bone(/hand.*r|hand_r|righthand/i)]
        .filter(Boolean),
    };
  }

  function ensureProxies(scene) {
    if (proxies || !scene) return proxies;
    const T = sv()?.T;
    if (!T?.Mesh || !T.Sphere || !T.Basic || !T.Color) return null;
    const mat = new T.Basic({ color: new T.Color('#d9a184') });
    proxies = [0, 1].map(() => {
      const m = new T.Mesh(new T.Sphere(0.075, 12, 10), mat);
      m.scale.set(0.85, 1.15, 0.85);
      m.visible = false;
      m.frustumCulled = false;
      scene.add(m);
      return m;
    });
    return proxies;
  }

  const boneWorld = bone => {
    if (!bone) return null;
    const e = bone.matrixWorld?.elements;
    return e ? { x: e[12], y: e[13], z: e[14] } : null;
  };

  function setBodyVisible(visible) {
    if (!local) return;
    for (const m of local.meshes) m.visible = visible;
  }

  /* Appelé juste avant chaque rendu de la scène principale (hook bundle).
     Vue normale (blend 0) : on ne touche à RIEN, caméra moteur intacte. */
  function beforeRender(scene, camera, nowMs) {
    const now = nowMs ?? (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const dt = lastT ? Math.min(0.05, Math.max(0, (now - lastT) / 1000)) : 0;
    lastT = now;
    blend = fpBlendStep(blend, on, dt);
    if (blend <= 0) {
      smoothOff = null; smoothFov = null;
      if (local) { setBodyVisible(true); }
      if (proxies) for (const p of proxies) p.visible = false;
      return false;                       // troisième personne strictement inchangée
    }
    const e = sv()?.eng;
    if (!e?.pos || !camera?.position) return false;
    if (!local || !local.root.parent) local = findLocal(scene, e.pos);
    const t = smooth(blend);
    const head = boneWorld(local?.head);
    let eye = fpEyeTarget(e.pos, head);
    // Direction du regard = orientation caméra moteur (même rayon de visée).
    const rot = camera.rotation || { x: 0, y: 0, z: 0 };
    const fx = -Math.sin(rot.y) * Math.cos(rot.x);
    const fy = Math.sin(rot.x);
    const fz = -Math.cos(rot.y) * Math.cos(rot.x);
    eye = { x: eye.x + fx * 0.12, y: eye.y + fy * 0.12, z: eye.z + fz * 0.12 };
    // Anti-clip mur : si un mur est juste devant la tête, on recule l'œil.
    try {
      const cast = e.geo?.cast;
      if (cast) {
        const from = { x: e.pos.x, y: e.pos.y + 1.4, z: e.pos.z };
        const to = { x: eye.x + fx * 0.3, y: eye.y + fy * 0.3, z: eye.z + fz * 0.3 };
        const len = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z) || 1;
        const hit = cast(from, to, 0.12, true);
        if (hit < len) {
          const k = Math.max(0, hit - 0.15) / len;
          eye = { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k,
                  z: from.z + (to.z - from.z) * k };
        }
      }
    } catch {}
    // Anti-vibration (toiles32) : lisser le DÉCALAGE œil-joueur, pas la
    // position absolue (sinon retard énorme en plein balancement). La
    // translation du joueur est suivie exactement, seuls les tremblements
    // de tête/anti-clip sont amortis.
    const off = { x: eye.x - e.pos.x, y: eye.y - e.pos.y, z: eye.z - e.pos.z };
    if (!smoothOff || Math.hypot(off.x - smoothOff.x, off.y - smoothOff.y, off.z - smoothOff.z) > 3)
      smoothOff = off;
    else {
      const d = dt || 1 / 60;
      smoothOff = { x: fpDamp(smoothOff.x, off.x, d), y: fpDamp(smoothOff.y, off.y, d),
                    z: fpDamp(smoothOff.z, off.z, d) };
    }
    eye = { x: e.pos.x + smoothOff.x, y: e.pos.y + smoothOff.y, z: e.pos.z + smoothOff.z };
    camera.position.set(
      camera.position.x + (eye.x - camera.position.x) * t,
      camera.position.y + (eye.y - camera.position.y) * t,
      camera.position.z + (eye.z - camera.position.z) * t);
    if (camera.rotation?.set) camera.rotation.set(rot.x, rot.y, 0, 'YXZ'); // pas de roulis forcé
    const speed = e.vel ? Math.hypot(e.vel.x, e.vel.y, e.vel.z) : 0;
    // FOV lissé lentement : plus de pulse quand la vitesse oscille.
    const fovTarget = fpFov(camera.fov, speed);
    smoothFov = smoothFov === null ? fovTarget : fpDamp(smoothFov, fovTarget, dt || 1 / 60, 0.35);
    const fov = camera.fov + (smoothFov - camera.fov) * t;
    if (Math.abs(fov - camera.fov) > 0.01) {
      camera.fov = fov;
      camera.updateProjectionMatrix?.();
    }
    if (baseNear === null) baseNear = camera.near;
    const near = baseNear + (FP_NEAR - baseNear) * t;
    if (Math.abs(near - camera.near) > 0.001) {
      camera.near = near;
      camera.updateProjectionMatrix?.();
    }
    camera.updateMatrixWorld?.();
    // Corps local masqué dès que l'œil approche de la tête ; mains suivies.
    setBodyVisible(blend < 0.35);
    const hands = ensureProxies(scene);
    if (hands) hands.forEach((p, i) => {
      const w = boneWorld(local?.hands?.[i]);
      p.visible = blend > 0.5 && !!w;
      if (w) p.position.set(w.x, w.y, w.z);
    });
    return true;
  }

  function setOn(next, { toast = true } = {}) {
    on = !!next;
    settings?.set?.('firstPerson', on);
    if (toast) deps.toast?.(on
      ? '👁 Vue première personne — B pour revenir'
      : 'Vue normale');
    return on;
  }
  const toggle = () => setOn(!on);

  return {
    beforeRender, setOn, toggle,
    isOn: () => on,
    state: () => ({ on, blend, bodyHidden: blend >= 0.35 && !!local,
      hands: local?.hands?.length || 0, head: !!local?.head }),
  };
}

export function initFirstPerson(deps = {}) {
  if (typeof document === 'undefined') return null;
  const fp = createFirstPerson(deps);
  const sv = (window.__sv ||= {});
  sv.firstPerson = fp;
  const prev = sv.beforeRender;
  sv.beforeRender = (scene, camera) => { prev?.(scene, camera); fp.beforeRender(scene, camera); };
  addEventListener('keydown', e => {
    if (!isViewToggleKey(e)) return;
    if (e.target?.isContentEditable || e.target?.matches?.('textarea, input, select')) return;
    if (!deps.inGame?.()) return;         // menu ouvert : B ne fait rien
    e.preventDefault();
    fp.toggle();
  }, true);
  // Réglage changé depuis le menu pause : appliquer tout de suite.
  deps.settings?.onChange?.((values, key) => {
    if (key === 'firstPerson' && !!values.firstPerson !== fp.isOn())
      fp.setOn(values.firstPerson, { toast: false });
  });
  return fp;
}
