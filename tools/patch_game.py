#!/usr/bin/env python3
"""Applique les modifications SPIDERMAN au bundle compile du jeu.

Usage : python3 tools/patch_game.py <bundle_original.js> <bundle_sortie.js> [<kai_original.js> <kai_sortie.js>]
Chaque remplacement doit trouver sa cible exactement une fois, sinon le script s'arrete.
"""
import sys

src, dst = sys.argv[1], sys.argv[2]
kai_src, kai_dst = (sys.argv[3], sys.argv[4]) if len(sys.argv) > 4 else (None, None)
s = open(src, encoding="utf-8").read()


def swap(label, old, new):
    global s
    n = s.count(old)
    if n != 1:
        sys.exit(f"[{label}] cible trouvee {n} fois (attendu : 1)")
    s = s.replace(old, new)


# 1. Expose la camera et le controleur du joueur (rayon de visee, position, monde de collision).
swap(
    "expose-camera",
    "function Iz(i,e,t={}){",
    "function Iz(i,e,t={}){Object.assign(window.__sv||(window.__sv={}),{camera:i,ctl:e});",
)

# 2. Le controleur de toile sait s'accrocher exactement a un point (lance par le curseur central).
swap(
    "web-exact-method",
    "return{reset:E,attach:S,swing:D,",
    "return{exact:function(H,j,F){a.copy(t).y+=1.28;if(!F&&!r(a,H))return!1;f.set(0,0,0);m=0;T();A=!1;h.copy(j);"
    "c.subVectors(H,a);g=c.length();s.hand=c.x*h.z-c.z*h.x>0?1:-1;s.anchor=H.clone();R();return!0},"
    "reset:E,attach:S,swing:D,",
)

# 3. Plus d'accroche automatique : les toiles gauche/droite sont envoyees par game/webs.js (clic gauche / clic droit).
swap(
    "web-aim-call",
    'Le&&!p.anchor&&(k.set(c.x,0,c.z).normalize(),be>.05||xi(c)<3?k.copy(S):k.lerp(S,.28).normalize(),'
    'b.attach(ge,k,Ke,Ee.run)&&(nt("swing"),A.restore()))',
    '0',
)

# 4. Texte d'aide : clic gauche / clic droit = toiles, E = coups (plus de RT).
swap(
    "help-text",
    '<span>${go("E")} Hold to swing</span>',
    '<span>${go("LMB")} Left web</span><span>${go("RMB")} Right web</span><span>${go("E")} Punch</span>',
)
swap("help-gamepad", '<span>${go("RT")} Hold to swing</span>', '')

# 5. Garde-robe accessible depuis le menu SPIDERMAN (choix du skin).
swap(
    "wardrobe-expose",
    "wardrobe:{get list(){return t.list}",
    "wardrobe:(window.__sv||(window.__sv={})).wardrobe={get list(){return t.list}",
)

# 6. Corps masculin : copie neuve du squelette du jeu (les modeles Renderpeople ne sont pas livres).
swap(
    "person-loader",
    'async function RA(i,e=()=>{}){const t=TA[i];if(!t)throw new Error("Unknown person");',
    'async function RA(i,e=()=>{}){const t=TA[i];if(!t){if(i==="kai"){const n=await j3(AA,e),'
    's=new DataView(n).getUint32(0,!0),{paintings:r,descriptor:o}=JSON.parse(new TextDecoder().decode('
    'new Uint8Array(n,4,s)));let c=4+s;for(const[,p]of r)c+=p;return X3(o,n.slice(c),!1)}'
    'throw new Error("Unknown person")}',
)
swap("person-available", "var vD={};", "var vD={kai:!0};")

# 7. Expose l'etat d'entree (pause) pour afficher le curseur seulement en jeu.
swap(
    "input-state",
    "const s={paused:!1,sound:!1,music:!1,night:!1,hide:!1,boundary:!1,summit:!1,board:!1,quality:\"auto\",assist:!1,haptics:!1};",
    "const s=(window.__sv||(window.__sv={})).input={paused:!1,sound:!1,music:!1,night:!1,hide:!1,boundary:!1,summit:!1,board:!1,quality:\"auto\",assist:!1,haptics:!1};",
)


# 8. Skin masculin : deformation de proportions (epaules/torse plus larges, cou plus epais),
#    appliquee a tous les sommets ET au squelette pour que les animations restent coherentes.
swap(
    "rig-warp-helpers",
    "function QE(i){",
    "const __ss=(a,b,x)=>(x=Math.min(1,Math.max(0,(x-a)/(b-a))),x*x*(3-2*x));"
    "function __maleWarp(v){const ax=Math.abs(v.x),s=v.x<0?-1:1,y=v.y,"
    "F=Math.max(__ss(840,1150,y),__ss(230,330,ax)),top=1-__ss(1430,1540,y);"
    "v.x+=s*21*__ss(0,190,ax)*F*top;"
    "const nk=__ss(1410,1470,y)*(1-__ss(1530,1585,y));v.x*=1+.085*nk;v.z=-35+(v.z+35)*(1+.085*nk);return v}"
    "(window.__sv||(window.__sv={})).maleWarp=__maleWarp;"
    "function __warpRig(W,root,bones,l,h,r){const n=bones.length,D=[];"
    "for(let k=0;k<n;k++){const p=Ze().setFromMatrixPosition(h[k]).multiplyScalar(1e3),q=p.clone();W(q);D.push(q.sub(p).multiplyScalar(.001))}"
    "for(let k=0;k<n;k++){h[k].premultiply(new Nt().makeTranslation(D[k].x,D[k].y,D[k].z));l[k].copy(h[k]).invert()}"
    "root.updateMatrixWorld(!0);const old=bones.map(b=>Ze().setFromMatrixPosition(b.matrixWorld)),"
    "depth=b=>{let d=0;for(let p=b.parent;p;p=p.parent)d++;return d},"
    "order=bones.map((b,k)=>k).sort((a,b)=>depth(bones[a])-depth(bones[b])),inv=new Nt();"
    "for(const k of order){const b=bones[k];b.parent.updateWorldMatrix(!0,!1);inv.copy(b.parent.matrixWorld).invert();"
    "b.position.copy(old[k].clone().addScaledVector(D[k],r).applyMatrix4(inv));b.updateMatrixWorld(!1)}}"
    "function QE(i){"
)

swap("warp-ck", "function ck(i,e,t){const n=QE(i);", "function ck(i,e,t){i.warp=t.warp;const n=QE(i);")
swap("warp-put", "N=Nh(N);const U=g.length/3;", "N=Nh(N);i.warp&&(N=N.clone(),i.warp(N));const U=g.length/3;")
swap("warp-finish", "function z(N){const D=new Xt,F=(U,V,P)=>D.setAttribute(U,new Pt(V,P));",
     "function z(N){i.warp&&__warpRig(i.warp,i.scene,t,l,h,r);const D=new Xt,F=(U,V,P)=>D.setAttribute(U,new Pt(V,P));")

# 10. Expose les classes three.js du bundle (ennemis, effets) et la scene principale rendue avec la camera du joueur.
swap(
    "expose-three",
    "function Iz(i,e,t={}){Object.assign(window.__sv||(window.__sv={}),{camera:i,ctl:e});",
    "function __svT(){return{V3:Q,Color:At,Quat:_i,Mat4:Nt,Obj:Cn,Group:Mo,Mesh:Rn,InstMesh:ac,Box:vc,Cyl:Lu,"
    "Capsule:Kp,Plane:Eo,Sphere:Mc,Circle:Zp,Basic:Ss,Std:Du,Line:ds,Geom:Xt,Shader:ii,Attr:Pt}}"
    "function Iz(i,e,t={}){Object.assign(window.__sv||(window.__sv={}),{camera:i,ctl:e,T:__svT()});",
)
swap(
    "expose-scene",
    "this.render=function(ae,Ie){if(Ie!==void 0&&Ie.isCamera!==!0){",
    "this.render=function(ae,Ie){ae.isScene&&Ie===window.__sv?.camera&&ae.matrixWorldAutoUpdate===!0&&(window.__sv.scene=ae,window.__sv.beforeRender&&window.__sv.beforeRender(ae,Ie));"
    "if(Ie!==void 0&&Ie.isCamera!==!0){",
)


# 11. Deux mains : E ne sert plus de toile, les entrees « grip » viennent de game/webs.js.
swap("no-key-e", 'ed={KeyE:"grip",', 'ed={')
swap(
    "input-override",
    'grip:L,gripDown:L&&!I,gripUp:!L&&I,dive:N&&!(L&&l),whip:f.whip,aim:f.aiming}',
    'grip:L,gripDown:L&&!I,gripUp:!L&&I,dive:N&&!(L&&l),whip:f.whip,aim:f.aiming,'
    '...(window.__sv?.webs?.input?.({jumpDown:r.value&&!k,dive:N&&!(L&&l)})||{})}',
)
# Plus d'elan de coin, de zip en double saut ni d'escalade de ferronnerie : tout passe par les deux toiles.
swap("no-corner-swing", "const oe=Re&&!ne&&", "const oe=!1&&Re&&!ne&&")
swap("no-air-zip", "A.ready()){se=0,M.clear()", "!1&&A.ready()){se=0,M.clear()")
swap(
    "no-ironwork",
    "M=_k(e,r,a,c,p,b),",
    "M=((__m)=>(__m.enter=()=>!1,__m.approach=()=>!1,__m.guide=()=>!1,__m))(_k(e,r,a,c,p,b)),",
)
# Expose le moteur de balancement (toile, action, position, vitesse) + crochets avant/apres chaque pas.
swap(
    "expose-engine",
    "}return pt(),m}",
    "}return(window.__sv||(window.__sv={})).eng={web:b,act:p,pos:a,vel:c,mode:nt,moves:A,wall:T,support:()=>C,geo:e,ctl:m},pt(),m}",
)
swap(
    "step-pre",
    "function wt(ge,Ee,Re={},Ke=0,et=0){if(Ee>0){",
    "function wt(ge,Ee,Re={},Ke=0,et=0){if(Ee>0){window.__sv?.webs?.pre?.(Ee,Re);",
)
swap(
    "step-post",
    "p.drop=B-a.y,w?.observe()}}function kt(",
    "p.drop=B-a.y,w?.observe(),window.__sv?.webs?.post?.(Ee,Re)}}function kt(",
)
# Les deux fils de toile (main gauche = 0, main droite = 1) partent de leur propre point d'accroche.
swap(
    "strand-render",
    "const g=f.hand===(d?-1:1)?f.anchor:null;s[d].step(a,c,h.wrists[d],g,f,l.yaw??0,i.u,h.pace?.peak??0)",
    "const W=window.__sv?.webs,g=W?.strand?W.strand(d,f):f.hand===(d?-1:1)?f.anchor:null;"
    "s[d].step(a,c,W?.wrist?W.wrist(d,h.wrists[d]):h.wrists[d],g,f,l.yaw??0,i.u,h.pace?.peak??0)",
)
# Minicarte du jeu : crochet pour dessiner les autres joueurs du salon.
swap(
    "minimap-hook",
    "const z=6*l;a.beginPath(),a.moveTo(x,x-z*1.3)",
    "window.__sv?.mapMarks?.(a,k,I,x,S,R,l);const z=6*l;a.beginPath(),a.moveTo(x,x-z*1.3)",
)

# La minicarte d'origine fait partie de l'interface de course : elle n'est affichee qu'en course (ready/run) ou en
# mode "roam". Dans un salon multijoueur on veut pouvoir retrouver ses amis a tout moment : crochet mapWanted().
# (Hors course l'etat est "idle" : la carte n'affiche alors que la ville, le joueur et les amis, aucun repere de course.)
swap(
    "minimap-show",
    'const V=z==="ready"||z==="run"||I.roaming;',
    'const V=z==="ready"||z==="run"||I.roaming||!!window.__sv?.mapWanted?.();',
)

# Une toile tenue ne se detache pas toute seule : le moteur demande a game/webs.js avant de lacher.
# (accroche trop basse, trop proche ou masquee par un coin : la corde du module prend le relais)
swap(
    "web-keep",
    "if(ie<4||c.y<.95||!r(a,W))return!1;",
    "if(ie<4||c.y<.95||!r(a,W))return!!window.__sv?.webs?.keep?.(H,W);",
)
swap(
    "web-visible-hold",
    'if(p.anchor&&!b.visible()&&(b.release(.13),nt("air")),',
    'if(p.anchor&&!b.visible()&&!window.__sv?.webs?.holding?.(p.anchor)&&(b.release(.13),nt("air")),',
)
swap(
    "web-headbump-hold",
    'Re&&Gt&&(P=!0,N.copy(a),D.copy(S),ne&&M.block(),Me=.48,b.release(),nt("air"))',
    'Re&&Gt&&!window.__sv?.webs?.holding?.(p.anchor)&&(P=!0,N.copy(a),D.copy(S),ne&&M.block(),Me=.48,b.release(),nt("air"))',
)

open(dst, "w", encoding="utf-8").write(s)
print("ok:", dst)

# 9. Look de Kai : proportions masculines (deformation ci-dessus) et un peu plus grand.
if kai_src:
    k = open(kai_src, encoding="utf-8").read()
    old = "height:1.025,accent:16747038}"
    if k.count(old) != 1:
        sys.exit("[kai-look] cible introuvable")
    k = k.replace(old, "height:1.04,accent:16747038,warp:window.__sv?.maleWarp}")
    open(kai_dst, "w", encoding="utf-8").write(k)
    print("ok:", kai_dst)
