import {THREE,GLTFLoader,EffectComposer,RenderPass,UnrealBloomPass,ShaderPass,SkeletonUtils} from './lib/vendor.js';
import {MeshoptDecoder} from './lib/meshopt_decoder.js';

const $=id=>document.getElementById(id);
const TOUCH=matchMedia('(pointer:coarse)').matches;
const cfg={sens:1,inv:false,q:'auto'};try{Object.assign(cfg,JSON.parse(localStorage.getItem('malagaz_cfg')||'{}'))}catch(e){}   // look speed, invert, picture quality: remembered between visits
const DEBUG=/[?&]debug\b/.test(location.search);
const rnd=(a=1,b)=>b===undefined?Math.random()*a:a+Math.random()*(b-a);
const clamp=(v,a,b)=>v<a?a:v>b?b:v;
const mix=(a,b,t)=>a+(b-a)*t;
const sstep=(a,b,x)=>{x=clamp((x-a)/(b-a),0,1);return x*x*(3-2*x)};
const hash=n=>{const s=Math.sin(n*127.1+311.7)*43758.5453;return s-Math.floor(s)};
// shared random table: the façade shader and the light placement read the same values
const RNDA=new Uint8Array(64*64);for(let i=0;i<RNDA.length;i++)RNDA[i]=Math.floor(hash(i*3.71+1.3)*256);
const RND=(a,b)=>RNDA[((b|0)&63)*64+((a|0)&63)]/255;

/* ================= world data & spatial indexes ================= */
let W,HX,HZ,TS,NTX,NTZ,TILESET;
const CS=8;let OX,OZ,GW,GH,wgrid,bgrid,pgrid;
let SEG=new Float32Array(70000*4),SEGR=new Uint8Array(70000),segN=0;const SR={},BP=[];   // SR: walls that only stand between two heights, [bottom, top] above the quays
const NX=[],NZ=[];let ADJ,ngrid,NG=20,NGW,NGH,dist,nxt,nodesByTile,nodeW,nodeName;
let roadSegs=[],roadByTile,tlByTile,LARIOS=-1;
const LOADR=TOUCH?220:310,ZMAX=TOUCH?460:1250,PMAX=TOUCH?460:2400,DENS=TOUCH?.17:.4,CROWD=TOUCH?.42:1;
const MAINW={'Calle Marqués de Larios':9,'Calle Granada':6.5,'Plaza de la Merced':2.4,'Calle Nueva':2.4,'Calle Compañía':1.8,'Calle Alcazabilla':3,'Calle Molina Lario':2.6,'Plaza Santa María':1.8,'Calle Santa María':2,
  'Calle Císter':1.2,'Calle Especería':2,'Calle Strachan':2,'Plaza del Siglo':2,'Calle Bolsa':1.5,'Calle Beatas':1.2,'Calle Álamos':1,'Calle Carretería':1,'Plaza de la Marina':1.5,'Alameda Principal':1.2,'Paseo del Parque':1,
  'Paseo de la Farola':1.6,'Paseo Marítimo Ciudad de Melilla':1,'Calle Duque de la Victoria':1.2,'Calle Tomás Heredia':1};

function addSeg(ax,az,bx,bz,rg){
  if(segN*4>=SEG.length){const n=new Float32Array(SEG.length*2);n.set(SEG);SEG=n;const q=new Uint8Array(SEG.length/4);q.set(SEGR);SEGR=q}
  if(rg){SEGR[segN]=1;SR[segN]=rg}
  SEG.set([ax,az,bx,bz],segN*4);
  const c0=Math.floor((Math.min(ax,bx)+OX-.6)/CS),c1=Math.floor((Math.max(ax,bx)+OX+.6)/CS),r0=Math.floor((Math.min(az,bz)+OZ-.6)/CS),r1=Math.floor((Math.max(az,bz)+OZ+.6)/CS);
  for(let r=r0;r<=r1;r++)for(let c=c0;c<=c1;c++){if(c<0||r<0||c>=GW||r>=GH)continue;(wgrid[r*GW+c]||(wgrid[r*GW+c]=[])).push(segN)}
  segN++;
}
const tkey=(x,z)=>Math.floor((x+HX)/TS)+'_'+Math.floor((z+HZ)/TS);
const TREES=new Map(),treeAt=(x,z,r,n)=>{const k=tkey(x,z),L=TREES.get(k);const t={x,z,r,n,h:2.3,busy:false};if(L)L.push(t);else TREES.set(k,[t])};   // the trunks you can climb, by tile; palms on the avenues come with their tile
const ll=(la,lo)=>[(lo-W.meta.origin[1])*W.meta.k[0],-(la-W.meta.origin[0])*W.meta.k[1]];
function initWorld(){
  HX=W.meta.half[0];HZ=W.meta.half[1];TS=W.meta.ts;NTX=Math.ceil(HX*2/TS);NTZ=Math.ceil(HZ*2/TS);TILESET=new Set(W.tiles);
  OX=HX+60;OZ=HZ+60;GW=Math.ceil(OX*2/CS);GH=Math.ceil(OZ*2/CS);wgrid=new Array(GW*GH);bgrid=new Array(GW*GH);pgrid=new Array(GW*GH);
  const g=W.g;for(let i=0;i<g.n.length;i+=2){NX.push(g.n[i]);NZ.push(g.n[i+1])}
  ADJ=g.a;riverNodes();castlePaths();dist=new Float32Array(NX.length);nxt=new Int32Array(NX.length);nodeW=new Float32Array(NX.length);nodeName=new Int16Array(NX.length).fill(-1);
  NGW=Math.ceil(OX*2/NG);NGH=Math.ceil(OZ*2/NG);ngrid=new Array(NGW*NGH);nodesByTile=new Map();
  for(let i=0;i<NX.length;i++){const k=Math.floor((NZ[i]+OZ)/NG)*NGW+Math.floor((NX[i]+OX)/NG);(ngrid[k]||(ngrid[k]=[])).push(i);
    const tk=tkey(NX[i],NZ[i]);let a=nodesByTile.get(tk);if(!a)nodesByTile.set(tk,a=[]);a.push(i)}
  roadByTile=new Map();LARIOS=W.names.indexOf('Calle Marqués de Larios');
  const ends=new Map();
  for(const r of W.r){const p=r.p,mw=MAINW[W.names[r.n]]||(r.w?.05:.3);
    for(let i=0;i+3<p.length;i+=2){const s=[p[i],p[i+1],p[i+2],p[i+3],r.n,r.w];roadSegs.push(s);
      const tk=tkey((s[0]+s[2])/2,(s[1]+s[3])/2);let a=roadByTile.get(tk);if(!a)roadByTile.set(tk,a=[]);a.push(s);
      // crowd weight of the graph nodes lying on this street
      const L=Math.hypot(s[2]-s[0],s[3]-s[1]),st=Math.max(1,Math.ceil(L/8));
      for(let q=0;q<=st;q++){const x=s[0]+(s[2]-s[0])*q/st,z=s[1]+(s[3]-s[1])*q/st,cell=ngrid[Math.floor((z+OZ)/NG)*NGW+Math.floor((x+OX)/NG)];
        if(cell)for(const n of cell)if((NX[n]-x)**2+(NZ[n]-z)**2<30){if(nodeW[n]<mw)nodeW[n]=mw;if(nodeName[n]<0&&W.names[r.n])nodeName[n]=r.n}}
      if(r.w>=5.5)for(const e of[[s[0],s[1],s[2]-s[0],s[3]-s[1]],[s[2],s[3],s[0]-s[2],s[1]-s[3]]]){const k=Math.round(e[0]/3)+'_'+Math.round(e[1]/3);let a2=ends.get(k);if(!a2)ends.set(k,a2=[]);const l=Math.hypot(e[2],e[3])||1;a2.push([e[0],e[1],e[2]/l,e[3]/l,r.w,r.n])}}}
  // named places that are not street names in the data
  const zone=(pts,R,w)=>{for(let i=0;i<NX.length;i++)for(let k=0;k+1<pts.length||k===0;k++){const a=pts[k],b=pts[k+1]||a,ex=b[0]-a[0],ez=b[1]-a[1],l2=ex*ex+ez*ez;let t=l2?((NX[i]-a[0])*ex+(NZ[i]-a[1])*ez)/l2:0;t=clamp(t,0,1);
    if((NX[i]-a[0]-ex*t)**2+(NZ[i]-a[1]-ez*t)**2<R*R&&nodeW[i]<w)nodeW[i]=w}};
  zone([ll(36.7213,-4.4216)],45,7);zone([ll(36.7183,-4.4153),ll(36.7160,-4.4150),ll(36.7137,-4.4150)],55,6.5);
  // signalised junctions: where three or more carriageway segments meet
  tlByTile=new Map();const used=[];
  for(const a of ends.values()){if(a.length<3)continue;const names=new Set(a.map(e=>e[5]));if(names.size<2&&a.length<4)continue;
    const cx=a.reduce((s,e)=>s+e[0],0)/a.length,cz=a.reduce((s,e)=>s+e[1],0)/a.length;if(used.some(u=>(u[0]-cx)**2+(u[1]-cz)**2<400))continue;used.push([cx,cz]);
    const mode=hash(cx+cz*3)<.55?0:1;
    a.forEach((e,ai)=>{const x=cx+e[2]*6-e[3]*(e[4]/2+.9),z=cz+e[3]*6+e[2]*(e[4]/2+.9);if(Math.abs(x)>HX-4||Math.abs(z)>HZ-4)return;
      const tk=tkey(x,z);let l=tlByTile.get(tk);if(!l)tlByTile.set(tk,l=[]);l.push({x,z,yaw:Math.atan2(e[2],e[3]),ph:hash(cx*1.7+cz)+(ai%2)*.5,mode})})}
  for(const c of W.coast)for(let i=0;i+3<c.length;i+=2)addSeg(c[i],c[i+1],c[i+2],c[i+3]);
}
function registerBuildings(list){
  for(const b of list){const bi=BP.length;BP.push(b);const k=(b.length-3)/2;let x0=1e9,x1=-1e9,z0=1e9,z1=-1e9;
    for(let i=0;i<k;i++){const ax=b[3+i*2],az=b[4+i*2],j=(i+1)%k;addSeg(ax,az,b[3+j*2],b[4+j*2]);x0=Math.min(x0,ax);x1=Math.max(x1,ax);z0=Math.min(z0,az);z1=Math.max(z1,az)}
    for(let r=Math.floor((z0+OZ)/CS);r<=Math.floor((z1+OZ)/CS);r++)for(let c=Math.floor((x0+OX)/CS);c<=Math.floor((x1+OX)/CS);c++){if(c<0||r<0||c>=GW||r>=GH)continue;(bgrid[r*GW+c]||(bgrid[r*GW+c]=[])).push(bi)}}
}
function buildingAt(x,z){const c=bgrid[Math.floor((z+OZ)/CS)*GW+Math.floor((x+OX)/CS)];if(c)for(const bi of c)if(inPoly(BP[bi].slice(3),x,z))return BP[bi];return null}
function inBuilding(x,z){
  const c=bgrid[Math.floor((z+OZ)/CS)*GW+Math.floor((x+OX)/CS)];if(!c)return false;
  for(const bi of c){const b=BP[bi],k=(b.length-3)/2;let ins=false;
    for(let i=0,j=k-1;i<k;j=i++){const xi=b[3+i*2],zi=b[4+i*2],xj=b[3+j*2],zj=b[4+j*2];if((zi>z)!==(zj>z)&&x<(xj-xi)*(z-zi)/(zj-zi)+xi)ins=!ins}
    if(ins)return true}
  return false;
}
// does a wall with a bottom and a top miss somebody at height g? Who does not say where they are is on top
const misses=(k,g)=>{const q=SR[k];return g===undefined?q[1]<1e8:g+1<q[0]||g+1>q[1]};
function rayWalls(ox,oz,dx,dz,maxd,g,sl){   // sl: how steeply it goes up, for shots
  let cx=Math.floor((ox+OX)/CS),cz=Math.floor((oz+OZ)/CS);
  const sx=dx>0?1:-1,sz=dz>0?1:-1,tdx=dx?Math.abs(CS/dx):1e9,tdz=dz?Math.abs(CS/dz):1e9;
  let tmx=dx?(((dx>0?cx+1:cx)*CS-OX)-ox)/dx:1e9,tmz=dz?(((dz>0?cz+1:cz)*CS-OZ)-oz)/dz:1e9,best=maxd,t=0;
  while(t<=best){
    if(cx<0||cz<0||cx>=GW||cz>=GH)break;
    const cell=wgrid[cz*GW+cx];
    if(cell)for(let k=0;k<cell.length;k++){const rg=SEGR[cell[k]];if(rg&&sl===undefined&&misses(cell[k],g))continue;const i=cell[k]*4,x1=SEG[i],z1=SEG[i+1],ex=SEG[i+2]-x1,ez=SEG[i+3]-z1;
      const den=dx*ez-dz*ex;if(Math.abs(den)<1e-9)continue;
      const ax=x1-ox,az=z1-oz,tt=(ax*ez-az*ex)/den,u=(ax*dz-az*dx)/den;
      if(tt>=0&&tt<best&&u>=0&&u<=1){if(rg&&sl!==undefined){const q=SR[cell[k]],y=g+1+sl*tt;if(y<q[0]||y>q[1])continue}best=tt}}
    if(tmx<tmz){t=tmx;tmx+=tdx;cx+=sx}else{t=tmz;tmz+=tdz;cz+=sz}
  }
  return best;
}
// can somebody at a see somebody at b? ga, gb: the heights they stand at; near a passage the earth between them counts too
function los(ax,az,bx,bz,ga,gb){const dx=bx-ax,dz=bz-az,d=Math.hypot(dx,dz);if(ga!==undefined&&gb!==undefined&&(lvNear(ax,az)||lvNear(bx,bz))){if(d<3&&Math.abs(ga-gb)>3)return false;for(let t=1;t<d;t+=1.2)if(solid(ax+dx*t/d,ga+1.5+(gb-ga)*t/d,az+dz*t/d))return false}
  if(d<.01)return true;return rayWalls(ax,az,dx/d,dz/d,d,ga)>=d-.01}
// y: how high the feet are. Street furniture lower than that is passed over, and in the air it is given less room; walls always stop you
function collide(e,r,y){const air=y>.05,g=e.gy;
  for(let pass=0;pass<2;pass++){
    const c0=Math.floor((e.x-r+OX)/CS),c1=Math.floor((e.x+r+OX)/CS),r0=Math.floor((e.z-r+OZ)/CS),r1=Math.floor((e.z+r+OZ)/CS);
    for(let rr=r0;rr<=r1;rr++)for(let c=c0;c<=c1;c++){
      if(c<0||rr<0||c>=GW||rr>=GH)continue;
      const cell=wgrid[rr*GW+c];
      if(cell)for(let k=0;k<cell.length;k++){if(SEGR[cell[k]]&&misses(cell[k],g))continue;const i=cell[k]*4,x1=SEG[i],z1=SEG[i+1],ex=SEG[i+2]-x1,ez=SEG[i+3]-z1;
        const l2=ex*ex+ez*ez;let t=l2?((e.x-x1)*ex+(e.z-z1)*ez)/l2:0;t=clamp(t,0,1);
        const dx=e.x-(x1+ex*t),dz=e.z-(z1+ez*t),d2=dx*dx+dz*dz;
        if(d2<r*r&&d2>1e-8){const d=Math.sqrt(d2);e.x+=dx/d*(r-d);e.z+=dz/d*(r-d)}}
      const pc=pgrid[rr*GW+c];
      if(pc)for(let k=0;k<pc.length;k++){const p=pc[k];if(p.gone||(air&&y>=p.top-.15)||p.gy!==undefined&&g!==undefined&&Math.abs(p.gy-g)>3)continue;
        const dx=e.x-p.x,dz=e.z-p.z,d2=dx*dx+dz*dz,R=(air&&p.top?.15:r)+p.r;
        if(d2<R*R&&d2>1e-8){const d=Math.sqrt(d2);e.x+=dx/d*(R-d);e.z+=dz/d*(R-d)}}
    }
  }
  if(BUSES.length)outOfBus(e,r)
}
// what is under the feet: the street, or the top of a bench, a table, a bin
function floorAt(x,z,y){if(y<.05)return 0;let f=0;const a=pgrid[Math.floor((z+OZ)/CS)*GW+Math.floor((x+OX)/CS)];if(a)for(const p of a)if(!p.gone&&p.top>f&&y>=p.top-.15&&(p.x-x)**2+(p.z-z)**2<(p.r+.05)**2)f=p.top;return f}
// somebody crouching at x,z is hidden from ox,oz by a car, a bench, a stall: anything wide enough, close to them, and in between
function lowCover(x,z,ox,oz){const dx=ox-x,dz=oz-z,l=Math.hypot(dx,dz);if(l<2.5)return false;const ux=dx/l,uz=dz/l,c0=Math.floor((x-2.6+OX)/CS),c1=Math.floor((x+2.6+OX)/CS),r0=Math.floor((z-2.6+OZ)/CS),r1=Math.floor((z+2.6+OZ)/CS);
  for(let r=r0;r<=r1;r++)for(let c=c0;c<=c1;c++){const a=pgrid[r*GW+c];if(a)for(const p of a){if(p.gone||p.r<.3||p.top<.45)continue;const ex=p.x-x,ez=p.z-z,m=ex*ux+ez*uz;if(m>.1&&m<2.6&&m<l-1&&Math.abs(ex*uz-ez*ux)<p.r)return true}}return false}
function nearestNode(x,z,needLos,g){const u=g!==undefined&&lvf(x,z)?(surf(x,z,g),SU):g===undefined?-1:0;
  const c=Math.floor((x+OX)/NG),r=Math.floor((z+OZ)/NG);let best=-1,bd=1e9,bestAny=-1,bdA=1e9;
  for(let rad=1;rad<=5&&bestAny<0;rad++)
    for(let rr=r-rad;rr<=r+rad;rr++)for(let cc=c-rad;cc<=c+rad;cc++){
      if(cc<0||rr<0||cc>=NGW||rr>=NGH)continue;const cell=ngrid[rr*NGW+cc];if(!cell)continue;
      for(const i of cell){let d=(NX[i]-x)**2+(NZ[i]-z)**2;if(u>=0&&NU[i]!==u)d+=500;if(d<bdA){bdA=d;bestAny=i}
        if(needLos&&d<bd&&d<900&&los(x,z,NX[i],NZ[i],g,NY[i])){bd=d;best=i}}
    }
  return best>=0?best:bestAny;
}
const fq=[];
function flow(sx,sz){
  const s=nearestNode(sx,sz,true,P.gy);dist.fill(1e9);if(s<0)return;dist[s]=0;nxt[s]=s;fq.length=0;fq.push(s);
  for(let qi=0;qi<fq.length;qi++){const u=fq[qi],a=ADJ[u],du=dist[u];if(du>520)continue;
    for(let k=0;k<a.length;k++){const v=a[k],nd=du+Math.hypot(NX[u]-NX[v],NZ[u]-NZ[v]);if(nd<dist[v]-.01){dist[v]=nd;nxt[v]=u;fq.push(v)}}}
}
// uniform grid over a moving window, for neighbour queries
class Grid{
  constructor(cell,n){this.c=cell;this.n=n;this.head=new Int32Array(n*n);this.next=new Int32Array(2048);this.ox=0;this.oz=0;this.list=null}
  build(list,cx,cz,ok){this.list=list;this.ox=cx-this.n*this.c/2;this.oz=cz-this.n*this.c/2;this.head.fill(-1);if(this.next.length<list.length)this.next=new Int32Array(list.length*2);
    for(let i=0;i<list.length;i++){const e=list[i];if(!ok(e))continue;const x=Math.floor((e.x-this.ox)/this.c),z=Math.floor((e.z-this.oz)/this.c);if(x<0||z<0||x>=this.n||z>=this.n)continue;const k=z*this.n+x;this.next[i]=this.head[k];this.head[k]=i}}
  near(x,z,rad,fn,g){const cx=Math.floor((x-this.ox)/this.c),cz=Math.floor((z-this.oz)/this.c),n=this.n;
    for(let b=cz-rad;b<=cz+rad;b++){if(b<0||b>=n)continue;for(let a=cx-rad;a<=cx+rad;a++){if(a<0||a>=n)continue;let j=this.head[b*n+a];while(j>=0){const e=this.list[j];if(e&&!(g!==undefined&&e.gy!==undefined&&Math.abs(e.gy-g)>3.5))fn(e,j);j=this.next[j]}}}}
}

/* ================= renderer, night sky, post-processing ================= */
// Air. three.js builds every lit shader from the same text blocks, so rewriting the fog blocks once, before anything compiles, gives every material
// the same treatment (after Volta's `distant` and `hazeAt`, MIT): with distance things lose colour and drift toward the blue of the air before the
// fog takes them, and the fog itself glows a little toward where the sun went down, so the far end of a street looking south-west is paler than one looking north.
{const C=THREE.ShaderChunk;
  C.fog_pars_vertex+='\n#ifdef USE_FOG\nvarying vec3 vFogPos;\n#endif';C.fog_vertex+='\n#ifdef USE_FOG\nvFogPos=mvPosition.xyz;\n#endif';C.fog_pars_fragment+='\n#ifdef USE_FOG\nvarying vec3 vFogPos;\n#endif';
  C.fog_fragment=`#ifdef USE_FOG
  #ifdef FOG_EXP2
    float fogFactor=1.-exp(-fogDensity*fogDensity*vFogDepth*vFogDepth);
  #else
    float fogFactor=smoothstep(fogNear,fogFar,vFogDepth);
  #endif
  {vec3 fd=normalize(vFogPos*mat3(viewMatrix));float fs=max(dot(normalize(vec3(fd.x,1e-4,fd.z)),vec3(-.821,0.,.571)),0.),away=1.-exp(-max(vFogDepth-35.,0.)/70.);
   vec3 fc=fogColor+vec3(1.,.42,.14)*(pow(fs,5.)*.05+pow(fs,40.)*.09)*smoothstep(-.35,.1,fd.y);
   gl_FragColor.rgb=mix(mix(gl_FragColor.rgb,vec3(dot(gl_FragColor.rgb,vec3(.3,.59,.11))),away*.65),vec3(.04,.062,.11),away*.42);
   gl_FragColor.rgb=mix(gl_FragColor.rgb,fc,fogFactor);}
#endif`}
/* ================= the height of the ground =================
   The game itself is played on a flat map: walking, collisions, routes and y = height above the street. The real ground is added when things are drawn:
   the blocks every shader is built from raise each vertex by the height of the ground below it, less the height where you stand. So whatever stands on
   the street follows the slope by itself. Wide things that must stay level (buildings) have the slope taken out of their vertices first: see level().
   height.bin comes from tools/world/height.py: a 6 m grid. Between grid points the ground is two flat triangles, the same ones here, in the shader and in the ground mesh. */
const HG={nx:0,nz:0,x0:-1206,z0:-720,s:6,d:null,hill:null},HK={x:0,y:1,z:0},heightTex=(d,w,h)=>{const t=new THREE.DataTexture(d,w,h,THREE.RGFormat,THREE.FloatType);t.needsUpdate=true;return Object.create(t,{isTexture:{value:false}})},HT=heightTex(new Float32Array(403*241*2),403,241);
function H(x,z,d=HG.d){if(!d)return 0;const fx=clamp((x-HG.x0)/HG.s,0,HG.nx-1.0001),fz=clamp((z-HG.z0)/HG.s,0,HG.nz-1.0001),i=Math.floor(fx),j=Math.floor(fz),u=fx-i,v=fz-j,k=j*HG.nx+i,a=d[k],b=d[k+1],c=d[k+HG.nx],e=d[k+HG.nx+1];return u>=v?a+(b-a)*u+(e-b)*v:a+(e-c)*u+(c-a)*v}
// Above a passage the grid falls steeply and would pull a body apart. What is drawn TOP too high is raised by the height of the hill instead of the grid's; what is drawn ABS too high has its real height already.
const TOP=1000,ABS=2000;
const up=(x,z)=>H(x,z)-HK.x;   // how much higher the ground is there than where you stand
function heightData(buf){const a=new Int16Array(buf);HG.nx=a[0];HG.nz=a[1];HG.hill=new Float32Array(a.length-2);for(let i=2;i<a.length;i++)HG.hill[i-2]=a[i]/100;
  {const h=H(-129,-245,HG.hill);for(let j=0;j<HG.nz;j++)for(let i=0;i<HG.nx;i++){const x=HG.x0+i*HG.s,z=HG.z0+j*HG.s;if(x>-140&&Math.hypot(x+126,z+245)<31)HG.hill[j*HG.nx+i]=h}}   // the Roman theatre has its own steps: the ground below them is level
  cutBores();
  const two=new Float32Array(HG.d.length*2);for(let i=0;i<HG.d.length;i++){two[i*2]=HG.d[i];two[i*2+1]=HG.hill[i]}const t=heightTex(two,HG.nx,HG.nz);for(const k in THREE.ShaderLib)THREE.ShaderLib[k].uniforms.uHt.value=t}   // a texture of its own (not marked as one, or every material would make a copy): the placeholder has been to the graphics card by now, and its size there cannot change
/* ---------- levels ----------
   The grid holds one height per spot, so below a passage it holds something at or under the passage's floor, and two things lie over it:
   the top (the real surface, where the street and the hill are) and the floors of the passages (BORES). Everybody remembers the height they stand
   at (gy) and stays on the surface closest to it: who walks in by the street stays on top, who walks in by the mouth stays below. relevel() does that.
   gy is a height above the quays, dy the same above the grid (what has to be added when drawing), un the passage somebody is in, counted from 1,
   yo what to add when drawing: dy, or TOP or ABS where the grid belongs to another level. */
const BORES=[
  {name:'Alcazaba',re:/Túnel de la Alcazaba/,p:[[-46,-353],[-12,-338],[183,-257],[190,-254]],w:5.4,ceil:5.6,prof:[[0,11.9],[256,5.9]],open:true},   // open: in front of its mouths the ground itself is cut away
  {name:'Mundo Nuevo',re:/^Calle Mundo Nuevo$/,p:[[32.9,-319.7],[34.5,-318.2],[69.5,-280.2],[74.1,-272.2]],w:2.3,ceil:3.2,tie:[1,1],prof:[[0,35.7],[54,33.6],[62.7,31.6]]},
  {name:'Guimbarda',re:/^(Pasillo Guimbarda|Pasillo de Santo Domingo|)$/,road:true,p:[[-924.5,-336],[-922.4,-312.6],[-922,-307],[-909.8,-232.5],[-905.4,-163],[-905.9,-134.6]],w:3.9,ceil:4.2,tie:[1,1],prof:[[0,7],[27,3.6],[33,3.4],[42,3.1],[68,.1],[170,0],[202.8,3.7]]},
  {name:'Cañaveral',re:/Cañaveral|Plazuela Virgen/,road:true,p:[[-922.2,-311],[-924.5,-291.1],[-926.3,-272.5]],w:2.9,ceil:4.2,tie:[0,1],prof:[[0,3.7],[8,3.5],[20,3.5],[38.7,5]]}];
function measure(B){B.s=[0];B.len=0;for(let i=1;i<B.p.length;i++)B.s.push(B.len+=Math.hypot(B.p[i][0]-B.p[i-1][0],B.p[i][1]-B.p[i-1][1]));B.R=B.w+8.6}
for(const B of BORES)measure(B);
const TUN=BORES[0];TUN.R=14;
/* ---------- the Guadalmedina ----------
   river.json gives the banks and the bed every 6 m from north to south (tools/world/river.py). The river is one more passage, as wide as the bed: the grid is
   lowered to the bed, and the surface of height.bin, where it is filled in up to its banks, is the level of the streets and of the bridges (DK).
   The ramps down (RAMPS) are passages of their own inside it: solid earth below, open above. */
let RIVER=null,RIV=null;const RAMPS=[],DK=[],CROWN=1;   // CROWN: how thick a bridge is
const RWEIR=526,RLOW=-1.15;   // south of the weir the bed is under water; how high that stands
const rAt=(a,z)=>{const t=clamp((z-RIVER.z0)/RIVER.step,0,a.length-1.001),i=t|0;return a[i]+(a[i+1]-a[i])*(t-i)},rW=z=>rAt(RIVER.w,z),rE=z=>rAt(RIVER.e,z),rF=z=>rAt(RIVER.f,z);
const inRiver=(x,z,m=0)=>!!RIVER&&x>-1020&&x<-850&&x>rW(z)-m&&x<rE(z)+m;
function riverData(r){RIVER=r;RIV={name:'Guadalmedina',river:true,re:/(?!)/,w:18,len:(r.w.length-1)*r.step,ceil:0,R:0,prof:[[0,0]],p:[],a:1e9,b:-1e9};for(let i=0;i<r.w.length;i+=8){const z=r.z0+i*r.step;RIV.p.push([(r.w[i]+r.e[i])/2,z])}BORES.push(RIV);
  for(const [name,ax,az,bx,bz,hw] of r.decks){const L=Math.hypot(bx-ax,bz-az),ux=(bx-ax)/L,uz=(bz-az)/L;DK.push({name,ax,az,ux,uz,L,hw,z0:Math.min(az,bz)-hw-5,z1:Math.max(az,bz)+hw+5})}}
// the bridge over (or under) a place, and how far along it and to the side
function deckAt(x,z,m=0){if(x<-1020||x>-850)return null;for(const D of DK){if(z<D.z0||z>D.z1)continue;const t=(x-D.ax)*D.ux+(z-D.az)*D.uz;if(t<-5||t>D.L+5)continue;if(Math.abs((x-D.ax)*-D.uz+(z-D.az)*D.ux)<D.hw+m)return D}return null}
// a ramp: side of the river, middle of its landing, which way it goes down (1 south). 7 m level beside the street, then 13%
function makeRamps(){if(!RIVER)return;for(const [side,zc,dir] of RIVER.ramps){const k=side==='w'?1:-1,b=side==='w'?rW:rE,w=2.1,at=s=>{const z=zc+dir*(s-3.5);return[b(z)+k*(w+.15),z]},top=(()=>{const q=at(3.5);return H(q[0]-k*(w+.6),q[1],HG.hill)})();let L=10;while(top-L*.13>rF(zc+dir*(3.5+L)))L+=.5;
    const B={name:'ramp '+side+zc,ramp:true,side:k,dir,zc,re:/(?!)/,w,ceil:0,R:0,a:1e9,b:-1e9,p:[],prof:[[0,top],[7,top],[7+L,rF(zc+dir*(3.5+L))+.02]]};for(let s=0;s<7+L;s+=6)B.p.push(at(s));B.p.push(at(7+L));measure(B);BORES.push(B);RAMPS.push(B)}}
const onRamp=(x,z)=>{for(const B of RAMPS){const q=inBore(B,x,z);if(q&&q[0]>=0&&q[0]<=B.len&&Math.abs(q[1])<=B.w+.05)return true}return false};   // below a ramp there is earth, not bed
/* ---------- the Castillo de Gibralfaro ----------
   castles.json comes from tools/world/castles.py. What you can walk on top of (WALK: the wall walk, stairs, towers) are levels like the passages, but above the ground:
   there is earth and stone below them and nothing else, except in the ways through (GATE). */
let CAS=null;const WALK=[],GATE=[],CASB=[226,472,-556,-406];   // CASB: where to look for it at all
function castleData(c){CAS=c;for(const w of c.walks){const B={name:w.n,ramp:true,wall:true,stair:!!w.stair,re:/(?!)/,w:w.w,ceil:0,a:1e9,b:-1e9,p:w.p.map(q=>[q[0],q[1]]),prof:[]};measure(B);B.prof=w.p.map((q,i)=>[B.s[i],q[2]]);WALK.push(B);BORES.push(B)}
  for(const d of c.decks){const B={name:d.n,ramp:true,wall:true,re:/(?!)/,poly:d.p.flat(),w:1,ceil:0,a:1e9,b:-1e9,p:d.p,len:2,s:[0,2],R:0,prof:[[0,d.y]]};WALK.push(B);BORES.push(B)}
  for(const [x,z,ux,uz,hw,h] of c.gates)GATE.push({x,z,ux,uz,hw,h})}
const inCas=(x,z)=>!!CAS&&x>CASB[0]&&x<CASB[1]&&z>CASB[2]&&z<CASB[3];
function gateAt(x,z){for(const g of GATE){const a=(x-g.x)*g.ux+(z-g.z)*g.uz;if(a>-3&&a<3&&Math.abs((x-g.x)*-g.uz+(z-g.z)*g.ux)<g.hw)return g}return null}
// is there wall here (m: and so much around it)? Then the ground is not a level to stand on
function onWall(x,z,m=0){if(!inCas(x,z)||!m&&!lvf(x,z))return null;for(const B of WALK){if(B.poly){if(inPoly(B.poly,x,z))return B;if(m)for(let i=0;i<4;i++)if(inPoly(B.poly,x+(i-1)%2*m,z+(i-2)%2*m))return B;continue}const q=inBore(B,x,z);if(q&&Math.abs(q[1])<=B.w+m)return B}return null}
// streets without cars for its paths, and points to walk by
function castlePaths(){if(!CAS)return;const nm=W.names.push('Castillo de Gibralfaro')-1;for(const p of CAS.paths)W.r.push({n:nm,w:0,p:p.flat()});
  const n0=W.g.n.length/2,o=NX.length,ln=(a,b)=>{ADJ[a]=[...ADJ[a],b];ADJ[b]=[...ADJ[b],a]};for(const [x,z,k] of CAS.nodes){RN.set(NX.length,k?BORES.indexOf(WALK[k-1])+1:0);NX.push(x);NZ.push(z);ADJ.push([])}for(const [a,b] of CAS.links)ln(o+a,o+b);
  for(const j of CAS.join){let b=-1,bd=400;for(let i=0;i<n0;i++){const d=(NX[i]-NX[o+j])**2+(NZ[i]-NZ[o+j])**2;if(d<bd){bd=d;b=i}}if(b>=0)ln(o+j,b)}}
// points to walk by: down the bed, down the ramps, and over the footbridges that the street map leaves out
const RN=new Map();
function riverNodes(){if(!RIV)return;const n0=NX.length,add=(x,z,k)=>{const i=NX.length;NX.push(x);NZ.push(z);ADJ.push([]);RN.set(i,k);return i},link=(a,b)=>{if(!ADJ[a].includes(b)){ADJ[a]=[...ADJ[a],b];ADJ[b]=[...ADJ[b],a]}},near=(x,z,m,n,f)=>{const o=[];for(let i=0;i<n0;i++){const d=Math.hypot(NX[i]-x,NZ[i]-z);if(d<m&&f(i))o.push([d,i])}return o.sort((a,b)=>a[0]-b[0]).slice(0,n).map(q=>q[1])},kr=BORES.indexOf(RIV)+1;
  const bed=[];for(let z=-704;z<RWEIR-4;z+=12){const i=add((rW(z)+rE(z))/2+Math.sin(z*.03)*3,z,kr);if(bed.length)link(bed[bed.length-1],i);bed.push(i)}
  for(const B of RAMPS){const k=BORES.indexOf(B)+1;let l=-1;for(let s=3.5;s<B.len-1;s+=8){const q=boreAt(B,s,0),i=add(q[0],q[1],k);if(l>=0)link(l,i);else for(const n of near(q[0],q[1],20,2,n=>(NX[n]-q[0])*B.side<0&&!inRiver(NX[n],NZ[n],.5)))link(i,n);l=i}
    const e=boreAt(B,B.len,0),z=e[1]+B.dir*3,i=add(e[0]+B.side,z,kr);link(l,i);for(const n of bed.slice().sort((a,b)=>Math.abs(NZ[a]-z-B.dir*6)-Math.abs(NZ[b]-z-B.dir*6)).slice(0,2))link(i,n)}
  for(const D of DK){let has=false;for(let i=0;i<n0;i++)if(inRiver(NX[i],NZ[i])&&deckAt(NX[i],NZ[i])===D)has=true;if(has)continue;let l=-1;const n=Math.ceil((D.L+3)/10);for(let j=0;j<=n;j++){const t=-1.5+(D.L+3)*j/n,i=add(D.ax+D.ux*t,D.az+D.uz*t,0);if(l>=0)link(l,i);if(!j||j===n)for(const q of near(NX[i],NZ[i],26,2,q=>!inRiver(NX[q],NZ[q],.5)&&(NX[q]-NX[i])*(j?1:-1)>-4))link(i,q);l=i}}}
// where x,z is along a passage (metres) and how far to the side (to the right is positive)
function inBore(B,x,z){if(B.river){if(x<-1020||x>-850)return null;const a=rW(z),e=rE(z);return[z-RIVER.z0,((a+e)/2-x)/(e-a)*2*B.w]}const k=B.near;if(k&&(x<k[0]||x>k[1]||z<k[2]||z>k[3]))return null;if(B.poly)return inPoly(B.poly,x,z)?[1,0]:null;if(B.wall){let b=null,bd=1e9;const P=B.p,S=B.s;for(let i=0;i+1<P.length;i++){const [ax,az]=P[i],[bx,bz]=P[i+1],L=S[i+1]-S[i],ux=(bx-ax)/L,uz=(bz-az)/L,t=(x-ax)*ux+(z-az)*uz,q=clamp(t,0,L),d=(x-ax-ux*q)**2+(z-az-uz*q)**2;if(d<bd){bd=d;b=[S[i]+q,(x-ax)*-uz+(z-az)*ux<0?-1:1]}}b[1]*=Math.sqrt(bd);return b}let b=null,bd=900;const P=B.p,S=B.s,n=P.length;for(let i=0;i+1<n;i++){const [ax,az]=P[i],[bx,bz]=P[i+1],L=S[i+1]-S[i],ux=(bx-ax)/L,uz=(bz-az)/L,t=(x-ax)*ux+(z-az)*uz,q=clamp(t,i?0:-20,i+2<n?L:L+20),d=(x-ax-ux*q)**2+(z-az-uz*q)**2;if(d<bd){bd=d;b=[S[i]+q,(x-ax)*-uz+(z-az)*ux]}}return b}
function boreAt(B,s,d){if(B.river){const z=RIVER.z0+s,a=rW(z),e=rE(z);return[(a+e)/2-d*(e-a)/2/B.w,z]}let i=0;while(i+2<B.p.length&&s>B.s[i+1])i++;const [ax,az]=B.p[i],[bx,bz]=B.p[i+1],L=B.s[i+1]-B.s[i],ux=(bx-ax)/L,uz=(bz-az)/L,t=s-B.s[i];return[ax+ux*t-uz*d,az+uz*t+ux*d]}
const tunnelAt=(s,d)=>boreAt(TUN,s,d);
function floorOf(B,s){if(B.river)return rF(RIVER.z0+s);const P=B.prof;if(s<=P[0][0])return P[0][1];for(let i=1;i<P.length;i++)if(s<=P[i][0])return mix(P[i-1][1],P[i][1],(s-P[i-1][0])/(P[i][0]-P[i-1][0]));return P[P.length-1][1]}
let LVF=null;   // cells of the grid where there is more than one surface
const lvf=(x,z)=>{if(!LVF)return 0;const i=Math.floor((x-HG.x0)/HG.s),j=Math.floor((z-HG.z0)/HG.s);return i<0||j<0||i>=HG.nx||j>=HG.nz?0:LVF[j*HG.nx+i]};
function cutBores(){HG.d=HG.hill.slice();makeRamps();for(const B of BORES)if(!B.river){const X=B.p.map(q=>q[0]),Z=B.p.map(q=>q[1]);const m=B.wall?3:31;B.near=[Math.min(...X)-m,Math.max(...X)+m,Math.min(...Z)-m,Math.max(...Z)+m]}   // nothing further away than this is beside it
  for(const B of BORES)if(B.tie)for(const e of[0,1])if(B.tie[e]){const k=e?B.prof.length-1:0,q=boreAt(B,e?B.len:0,0);B.prof[k]=[e?B.len:0,H(q[0],q[1],HG.hill)]}   // it comes out level with the street
  if(RIV)for(let j=0;j<HG.nz;j++)for(let i=0;i<HG.nx;i++){const x=HG.x0+i*HG.s,z=HG.z0+j*HG.s;if(inRiver(x,z,6.2))HG.d[j*HG.nx+i]=rF(z)-.25}
  for(const B of BORES)if(!B.river&&!B.ramp)for(let j=0;j<HG.nz;j++)for(let i=0;i<HG.nx;i++){const q=inBore(B,HG.x0+i*HG.s,HG.z0+j*HG.s);if(!q||q[0]<-3||q[0]>B.len+3||Math.abs(q[1])>=B.R)continue;const k=j*HG.nx+i,f=floorOf(B,q[0]);HG.d[k]=B===TUN?f:Math.min(HG.d[k],f-.4)}
  for(const B of BORES)if(!B.river&&!B.ramp){const over=s=>{const q=boreAt(B,s,0);return H(q[0],q[1],HG.hill)-floorOf(B,s)},h=B.open?7.5:B.ceil+.3;let a=0,b=B.len;while(a<b&&over(a)<h)a+=.5;while(b>a&&over(b)<h)b-=.5;B.a=a;B.b=b}
  LVF=new Uint8Array(HG.nx*HG.nz);for(let j=0;j+1<HG.nz;j++)for(let i=0;i+1<HG.nx;i++){const k=j*HG.nx+i;let f=0;for(const c of[k,k+1,k+HG.nx,k+HG.nx+1])if(HG.hill[c]-HG.d[c]>.01)f=1;
      const x=HG.x0+(i+.5)*HG.s,z=HG.z0+(j+.5)*HG.s;if(inRiver(x,z,4))f=1;else if(inCas(x,z)){for(let a=0;a<25&&!f;a++)if(onWall(x-3+a%5*1.5,z-3+Math.floor(a/5)*1.5,.6))f=1}else for(const B of BORES){const q=B.river||B.wall?null:inBore(B,x,z);if(q&&q[0]>-6&&q[0]<B.len+6&&Math.abs(q[1])<B.w+5)f=1}LVF[k]=f}}
// the passage whose open cutting x,z is in
function trench(x,z,m=0){if(!lvf(x,z))return null;for(const B of BORES){if(B.open||B.ramp)continue;if(B.river){if(inRiver(x,z,m)&&!deckAt(x,z))return B;continue}const q=inBore(B,x,z);if(q&&Math.abs(q[1])<B.w+m&&(q[0]>0&&q[0]<B.a||q[0]>B.b&&q[0]<B.len))return B}return null}
const mouth=(x,z)=>{const q=inBore(TUN,x,z);return!!q&&Math.abs(q[1])<24&&(q[0]<TUN.a-.6||q[0]>TUN.b+.6)};
// the top, and how far it is above the grid
function topAt(x,z){const h=H(x,z);if(!lvf(x,z))return h;const t=H(x,z,HG.hill);return t-h<.01||mouth(x,z)?h:t}
const onHill=(x,z)=>lvf(x,z)?topAt(x,z)-H(x,z):0;
let SU=0;   // after surf(): the passage that surface belongs to
function surf(x,z,g){SU=0;if(!lvf(x,z))return H(x,z);let b=NaN,bd=1e9;if(!trench(x,z)&&(!onWall(x,z)||gateAt(x,z))){b=topAt(x,z);bd=g===undefined?1e8:Math.abs(b-g)}
  for(let i=0;i<BORES.length;i++){const B=BORES[i],q=inBore(B,x,z);if(!q||q[0]<0||q[0]>B.len||Math.abs(q[1])>B.w+.3||B.river&&onRamp(x,z))continue;const f=floorOf(B,q[0]),d=g===undefined?B.river||B.ramp?2e8:i:Math.abs(f-g);if(d<bd){bd=d;b=f;SU=i+1}}
  return b===b?b:topAt(x,z)}
const yoOf=(g,d)=>SU?d>1?ABS+g:d:d>.01?TOP:d;
function relevel(e){const x=e.x,z=e.z;if(!lvf(x,z)){e.gy=H(x,z);e.dy=e.yo=0;e.un=0}else{const far=e._x===undefined||(x-e._x)**2+(z-e._z)**2>64;e.gy=surf(x,z,far&&!e._h?undefined:e.gy);e.un=SU;e.dy=e.gy-H(x,z);e.yo=yoOf(e.gy,e.dy)}e._h=false;e._x=x;e._z=z;return e}
const yoAt=(x,z)=>{if(!lvf(x,z))return 0;const g=surf(x,z,P.gy);return yoOf(g,g-H(x,z))},sameLv=(a,b)=>a.gy===undefined||b.gy===undefined||Math.abs(a.gy-b.gy)<3.5;
// is a point inside the earth? y is a height above the quays
function solid(x,y,z){if(!lvf(x,z))return y<H(x,z);if(inCas(x,z))for(const B of WALK){const q=inBore(B,x,z);if(q&&Math.abs(q[1])<B.w&&y<floorOf(B,q[0])-.05){const g=gateAt(x,z);if(!g||y>H(x,z)+g.h)return true}}for(const B of RAMPS){const q=inBore(B,x,z);if(q&&q[0]>0&&q[0]<B.len&&Math.abs(q[1])<B.w&&y<floorOf(B,q[0])-.05)return true}for(const B of BORES){if(B.ramp)continue;if(B.river){if(inRiver(x,z)&&y>=rF(z)-.05&&(!deckAt(x,z)||y<topAt(x,z)-CROWN))return false;continue}const q=inBore(B,x,z);if(!q||q[0]<0||q[0]>B.len||Math.abs(q[1])>B.w)continue;const f=floorOf(B,q[0]),cov=q[0]>=B.a&&q[0]<=B.b;if(y>=f-.05&&(!cov||y<f+B.ceil+.1))return false}return y<topAt(x,z)-.05}
const lvNear=(x,z)=>{if(LVF)for(const B of BORES){const m=B.wall?4:45;B.box=B.box||[Math.min(...B.p.map(q=>q[0]))-m,Math.max(...B.p.map(q=>q[0]))+m,Math.min(...B.p.map(q=>q[1]))-m,Math.max(...B.p.map(q=>q[1]))+m];const b=B.box;if(x>b[0]&&x<b[1]&&z>b[2]&&z<b[3])return true}return false};
const NY=[],NU=[],CUTS=[];   // the height and the passage of every point people walk by
function levelNodes(){for(let i=0;i<NX.length;i++){NY.push(topAt(NX[i],NZ[i]));NU.push(0)}
  const near=[];for(let i=0;i<NX.length;i++)if(lvf(NX[i],NZ[i]))near.push(i);
  const join=(i,k)=>{if(i!==k&&!ADJ[i].includes(k)){ADJ[i]=[...ADJ[i],k];ADJ[k]=[...ADJ[k],i]}},close=(i,m,f)=>{let b=-1,bd=m*m;for(const k of near){if(k===i||!f(k))continue;const d=(NX[k]-NX[i])**2+(NZ[k]-NZ[i])**2;if(d<bd){bd=d;b=k}}if(b>=0)join(i,b)},far=(i,k)=>NU[k]!==NU[i]&&Math.abs(NY[k]-NY[i])>1+.45*Math.hypot(NX[k]-NX[i],NZ[k]-NZ[i]);
  for(const s of roadSegs){const B=boreOf(s);if(!B)continue;const k=BORES.indexOf(B)+1,ex=s[2]-s[0],ez=s[3]-s[1],l2=ex*ex+ez*ez;for(const i of near){const t=clamp(((NX[i]-s[0])*ex+(NZ[i]-s[1])*ez)/l2,0,1);if((NX[i]-s[0]-ex*t)**2+(NZ[i]-s[1]-ez*t)**2>.6)continue;const q=inBore(B,NX[i],NZ[i]);if(q&&q[0]>=0&&q[0]<=B.len&&Math.abs(q[1])<B.w&&!NU[i]){NU[i]=k;NY[i]=floorOf(B,q[0])}}}
  for(const [i,k] of RN)if(k){const q=inBore(BORES[k-1],NX[i],NZ[i]);if(q){NU[i]=k;NY[i]=floorOf(BORES[k-1],q[0])}}
  // the corner of a street above that happens to lie on the line of the passage
  for(const i of near.filter(i=>NU[i]&&!RN.has(i)&&ADJ[i].length&&ADJ[i].every(k=>far(i,k)))){NU[i]=0;NY[i]=topAt(NX[i],NZ[i]);close(i,5,k=>NU[k]!==1&&Math.abs(NY[k]-NY[i])<2)}
  // a pavement that runs down into the open cutting
  for(const i of near){const B=NU[i]?null:trench(NX[i],NZ[i]);if(!B)continue;const k=BORES.indexOf(B)+1;NU[i]=k;NY[i]=floorOf(B,inBore(B,NX[i],NZ[i])[0]);close(i,14,j=>NU[j]===k)}
  // a street that crosses over a passage shared a point with it: now it goes straight across
  const cut=(i,k)=>{ADJ[i]=ADJ[i].filter(v=>v!==k);ADJ[k]=ADJ[k].filter(v=>v!==i)};
  for(const i of near){if(!NU[i])continue;const off=ADJ[i].filter(k=>far(i,k));for(const k of off)cut(i,k);for(const a of off)for(const b of off)if(a<b&&Math.abs(NY[a]-NY[b])<6)join(a,b)}
  // and whoever follows a link must really arrive: walk each one, with the walls and heights that are there
  const arrives=(i,k)=>{const L=Math.hypot(NX[k]-NX[i],NZ[k]-NZ[i]),n=Math.ceil(L/.5),ux=(NX[k]-NX[i])/L,uz=(NZ[k]-NZ[i])/L,q=L/n,e={x:NX[i],z:NZ[i],gy:NY[i],_h:true};relevel(e);if(Math.abs(e.gy-NY[i])>.7)return false;
    for(let j=0;j<n;j++){if(rayWalls(e.x,e.z,ux,uz,q,e.gy)<q-.001)return false;const g=e.gy;e.x+=ux*q;e.z+=uz*q;relevel(e);if(Math.abs(e.gy-g)>1.2)return false}return Math.abs(e.gy-NY[k])<.7};
  for(const i of near)for(const k of ADJ[i].slice())if(!arrives(i,k)||!arrives(k,i)){cut(i,k);CUTS.push([i,k])}}
// the passage a piece of street runs through
function boreOf(s){if(s.bore!==undefined)return s.bore;s.bore=null;if(LVF)for(const B of BORES){if(!B.re.test(W.names[s[4]]||'')||B.road&&!(s[5]>0))continue;const a=inBore(B,s[0],s[1]),b=inBore(B,s[2],s[3]),m=inBore(B,(s[0]+s[2])/2,(s[1]+s[3])/2);if(a&&b&&m&&Math.max(Math.abs(m[1]),Math.min(Math.abs(a[1]),Math.abs(b[1])))<1.6&&m[0]>0&&m[0]<B.len){s.bore=B;break}}return s.bore}
const inBoreY=(B,x,z)=>{const q=inBore(B,x,z);return floorOf(B,q?q[0]:0)-H(x,z)};
// does a piece of lawn or street hang over a cutting or down in front of a tunnel mouth?
const hangs=vs=>{if(!LVF||!vs.some(v=>lvf(v[0],v[1])))return false;const c=[vs.reduce((a,v)=>a+v[0],0)/vs.length,vs.reduce((a,v)=>a+v[1],0)/vs.length];if([...vs,c].some(v=>trench(v[0],v[1],.1)))return true;if(RIVER&&vs.some((v,i)=>{const q=vs[(i+1)%vs.length];return Math.abs(v[0]-q[0])>6&&[.25,.5,.75].some(t=>trench(mix(v[0],q[0],t),mix(v[1],q[1],t)))}))return true;return vs.some(v=>onHill(v[0],v[1])>1)&&vs.some(v=>onHill(v[0],v[1])===0&&H(v[0],v[1],HG.hill)-H(v[0],v[1])>1)};
// Trees, palms and lamp posts are a fifth of all there is to draw and never move: their height goes into the matrix when they are placed (ground), and their material says so (fixed)
const fixed=m=>{m.defines={...m.defines,HBAKED:''};return m},ground=(x,z)=>HG.d?topAt(x,z):0;
// takes the slope out of the vertices i0..i1 of a list x,y,z: after the lift they stand as on flat ground of height h
function level(p,i0,i1,h){for(let i=i0;i<i1;i+=3)p[i+1]+=h-H(p[i],p[i+2])}
{const C=THREE.ShaderChunk,L=THREE.ShaderLib,chg=(k,a,b)=>{if(!C[k].includes(a))console.error('shader block',k,'has changed');C[k]=C[k].replace(a,b)};
  C.clipping_planes_pars_vertex+=`
uniform highp sampler2D uHt;uniform vec3 uHk;
#ifdef HBAKED
float lift(vec3 w){return-uHk.x*uHk.y;}float lift(vec2 p){return-uHk.x*uHk.y;}   // the height is already in the instance matrix
#else
float lift(vec3 w){if(w.y*uHk.y>1500.)return(-uHk.x-${ABS}.)*uHk.y;vec2 f=clamp((w.xz-vec2(${HG.x0}.,${HG.z0}.))/${HG.s}.,vec2(0.),vec2(401.999,239.999)),c=floor(f);f-=c;ivec2 q=ivec2(c);bool k=f.x>=f.y,t=w.y*uHk.y>500.;
 vec2 A=texelFetch(uHt,q,0).rg,E=texelFetch(uHt,q+ivec2(1,1),0).rg,B=texelFetch(uHt,q+(k?ivec2(1,0):ivec2(0,1)),0).rg;float a=t?A.g:A.r,e=t?E.g:E.r,b=t?B.g:B.r;
 return(a+(b-a)*(k?f.x:f.y)+(e-b)*(k?f.y:f.x)-uHk.x-(t?${TOP}.:0.))*uHk.y;}
float lift(vec2 p){return lift(vec3(p.x,0.,p.y));}
#endif`;
  chg('project_vertex','mvPosition = modelViewMatrix * mvPosition;','mvPosition = modelMatrix * mvPosition;mvPosition.y += lift(mvPosition.xyz);mvPosition = viewMatrix * mvPosition;');
  chg('worldpos_vertex','worldPosition = modelMatrix * worldPosition;','worldPosition = modelMatrix * worldPosition;worldPosition.y += lift(worldPosition.xyz);');
  L.sprite.vertexShader=L.sprite.vertexShader.replace(/vec4 mvPosition = [^;]*;/,'vec4 mvPosition = modelMatrix[3];mvPosition.y += lift(mvPosition.xyz);mvPosition = viewMatrix * mvPosition;');
  for(const k in L){L[k].uniforms.uHt={value:HT};L[k].uniforms.uHk={value:HK}}
  // what the camera can see is decided from bounding spheres on the flat map: raise them too, and widen them by what the ground does below them
  const F=THREE.Frustum.prototype,is=F.intersectsSphere,S=new THREE.Sphere();F.intersectsObject=function(o){let m=o.userData.hl;const still=!o.matrixAutoUpdate;   // things that never move keep their sphere and what the ground does below it
    if(!m||!still){const b=o.boundingSphere!==undefined?(o.boundingSphere===null&&o.computeBoundingSphere(),o.boundingSphere):(o.geometry.boundingSphere===null&&o.geometry.computeBoundingSphere(),o.geometry.boundingSphere);S.copy(b).applyMatrix4(o.matrixWorld);
      if(!HG.d||!o.parent)return is.call(this,S);const c=S.center,Y=c.y*HK.y,hi=Y>1500?2:Y>500?1:0,y=Y-(hi===2?ABS:hi?TOP:0);if(!m)m=o.userData.hl={x:NaN,z:0,y:0,r:0,lo:0,hi:0};
      if(o.material&&o.material.defines&&o.material.defines.HBAKED!==undefined||hi===2)m.lo=m.hi=0,m.x=NaN;
      else if(m.x!==c.x||m.z!==c.z||m.t!==hi){m.t=hi;const r=Math.min(S.radius,260),n=r<9?[0]:[-1,-.5,0,.5,1];m.lo=1e9;m.hi=-1e9;for(const a of n)for(const b of n){const h=H(c.x+a*r,c.z+b*r,hi?HG.hill:HG.d);if(h<m.lo)m.lo=h;if(h>m.hi)m.hi=h}if(r<9)m.hi+=1}
      m.x=c.x;m.z=c.z;m.y=y+(m.lo+m.hi)/2;m.r=S.radius+(m.hi-m.lo)/2+1}
    const y=(m.y-HK.x)*HK.y,P=this.planes;for(let i=0;i<6;i++){const n=P[i].normal;if(n.x*m.x+n.y*y+n.z*m.z+P[i].constant<-m.r)return false}return true}}
const canvas=$('c');
const renderer=new THREE.WebGLRenderer({canvas,antialias:TOUCH,powerPreference:'high-performance'});renderer.debug.checkShaderErrors=DEBUG;
renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=.98;
renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;
const scene=new THREE.Scene();const FOGC=new THREE.Color().setRGB(.02,.029,.05);scene.fog=new THREE.Fog(FOGC,22,TOUCH?150:200);scene.background=FOGC;
const cam=new THREE.PerspectiveCamera(58,1,.2,900);
const hemi=new THREE.HemisphereLight(0x4a5a84,0x1c1612,.7);scene.add(hemi);
const MOON=new THREE.Vector3(.42,.78,.3).normalize();
// the last of the sunset comes in low from the south-west and throws long shadows; a faint cool fill comes from the moon
const SUNV=new THREE.Vector3(-.821*Math.cos(.3),Math.sin(.3),.571*Math.cos(.3)).normalize(),sun=new THREE.DirectionalLight(0xffa466,1.25);sun.castShadow=true;{const fill=new THREE.DirectionalLight(0x8fa8ff,.28);fill.position.copy(MOON);scene.add(fill)}
sun.shadow.mapSize.set(TOUCH?1024:2048,TOUCH?1024:2048);
Object.assign(sun.shadow.camera,{left:-46,right:46,top:46,bottom:-46,near:10,far:330});sun.shadow.bias=-.0005;sun.shadow.normalBias=.05;sun.shadow.camera.updateProjectionMatrix();
scene.add(sun,sun.target);
const torch=new THREE.SpotLight(0xfff2d6,95,55,.5,.6,1.5);scene.add(torch,torch.target);torch.visible=false;
if(!TOUCH){torch.castShadow=true;torch.shadow.mapSize.set(1024,1024);torch.shadow.camera.near=.5;torch.shadow.camera.far=45;torch.shadow.bias=-.004;torch.shadow.normalBias=.05}
const flashL=new THREE.PointLight(0xffb060,0,30,1.6);scene.add(flashL);
const U={uNoise:{value:null},uWet:{value:1},uRnd:{value:null},uLM:{value:null},uLMr:{value:new THREE.Vector4(0,0,1,.62)},uTime:{value:0}};
{const t=new THREE.DataTexture(RNDA,64,64,THREE.RedFormat,THREE.UnsignedByteType);t.minFilter=t.magFilter=THREE.NearestFilter;t.needsUpdate=true;U.uRnd.value=t}

const skyMat=new THREE.ShaderMaterial({side:THREE.BackSide,depthWrite:false,fog:false,uniforms:{md:{value:MOON},uEnv:{value:0},uHill:{value:1},tP:{value:null},tH:{value:null},uPh:{value:0},uSky:{value:new THREE.Vector3(.16,1.35,2.)}},
  vertexShader:'varying vec3 d;void main(){d=normalize(position);vec4 p=projectionMatrix*modelViewMatrix*vec4(position,1.);gl_Position=p.xyww;}',
  fragmentShader:`uniform vec3 md,uSky;uniform float uEnv,uPh,uHill;uniform sampler2D tP,tH;varying vec3 d;float h3(vec3 p){return fract(sin(dot(p,vec3(12.98,78.23,37.72)))*43758.5);}float h1(float p){return fract(sin(p*127.1)*43758.5453);}
    void main(){vec3 n=normalize(d);float h=n.y,hh=clamp(h,0.,1.);
      vec3 sd=vec3(-.821,0.,.571);float az=clamp(dot(normalize(vec3(n.x,1e-4,n.z)),sd)*.5+.5,0.001,1.),g=pow(az,2.6);          // 1 looking to where the sun went down
      vec3 c=mix(vec3(.085,.125,.2),vec3(.04,.075,.17),smoothstep(0.,.3,hh));c=mix(c,vec3(.016,.034,.1),smoothstep(.2,.9,hh));
      c+=vec3(1.,.4,.1)*pow(az,1.7)*exp(-hh*10.)*.75+vec3(.6,.22,.2)*g*exp(-hh*4.)*.16+vec3(.05,.12,.17)*pow(az,1.3)*exp(-hh*2.2)*.6;
      if(uPh>0.){   // a photograph of a real sunset sky (Poly Haven, CC0), turned so that its sun is where ours went down; tH says how many stops brighter than the picture the sky was
        vec2 q=vec2(fract((atan(n.x,n.z)-atan(sd.x,sd.z))/6.2832+.5),clamp(asin(hh)/1.5708,.004,.996));vec3 ph=texture2D(tP,q).rgb;ph=ph*ph*1.8*exp2(texture2D(tH,q).r*8.);
        ph=min(ph*uSky.x,vec3(uSky.z+uEnv*9.));float pl=dot(ph,vec3(.2126,.7152,.0722));ph=mix(vec3(pl),ph,uSky.y)*mix(1.,.5,smoothstep(.15,.9,hh));   // later in the evening than the photograph: dimmer, deeper overhead
        c=mix(c,ph,uPh);}
      float m=max(dot(n,md),0.);c+=vec3(1.,.97,.9)*smoothstep(.99955,.9998,m)*5.+vec3(.25,.33,.5)*pow(m,90.)*.2+vec3(.1,.13,.2)*pow(m,8.)*.12;
      vec3 sg=floor(n*260.);float s=h3(sg);c+=vec3(.9,.95,1.)*step(.9982,s)*hh*(.4+.6*h3(sg+7.))*(1.-g*.7)*(1.-uEnv);
      float a=atan(n.x,-n.z+1e-5),el=h/max(length(n.xz),1e-3),bx=a*38.,id=floor(bx),fx=fract(bx);                    // bearing (0 north, east positive) and height above the horizon
      float ht=(.016+.05*h1(id)*h1(id*.37+2.)+.012*h1(floor(bx*.25)))*mix(.3,1.,smoothstep(-1.,-.45,cos(a)));    // low over the port and the sea to the south
      float q1=(a-1.15)/.33,q2=(a-.55)/.5,hill=(.17*exp(-q1*q1)+.05*exp(-q2*q2))*uHill;                                     // the castle hill to the east-north-east
      if(el<max(ht,hill)){vec3 sil=vec3(.017,.025,.044);
        if(el>ht){float wl=smoothstep(.011,0.,abs(el-hill*.86))*step(.1,hill);sil+=vec3(.55,.33,.13)*wl*(.55+.45*h1(floor(a*170.)));
          sil+=vec3(.9,.6,.3)*step(.993,h1(floor(a*300.)+floor(el*400.)*7.))*.25*step(el,hill*.7);}
        else{vec2 w=vec2(fract(fx*6.),fract(el*330.));float lw=step(.84,h1(id*13.+floor(fx*6.)*3.1+floor(el*330.)*7.7));
          sil+=(1.-uEnv)*mix(vec3(1.,.7,.36),vec3(.7,.85,1.),step(.8,h1(id*5.3)))*lw*step(.2,w.x)*step(w.x,.8)*step(.25,w.y)*step(w.y,.85)*.6;}
        c=sil;}
      gl_FragColor=vec4(c,1.);}`});
const sky=new THREE.Mesh(new THREE.SphereGeometry(500,32,16),skyMat);sky.frustumCulled=false;sky.renderOrder=-1;scene.add(sky);
// what the sky lends to every surface: baked once from the same sky, and again when its photograph has arrived
const pmrem=new THREE.PMREMGenerator(renderer),envScene=new THREE.Scene();envScene.add(new THREE.Mesh(new THREE.SphereGeometry(50,24,12),skyMat));
function bakeEnv(){const old=scene.environment;skyMat.uniforms.uEnv.value=1;scene.environment=pmrem.fromScene(envScene,0,.1,100).texture;skyMat.uniforms.uEnv.value=0;scene.environmentIntensity=1;if(old)old.dispose()}
bakeEnv();
const SKYP=new Promise(res=>{const L=new THREE.TextureLoader(),set=t=>{t.wrapS=THREE.RepeatWrapping;t.minFilter=t.magFilter=THREE.LinearFilter;t.generateMipmaps=false;return t};let n=0;const ok=()=>{if(++n===2){skyMat.uniforms.uPh.value=1;bakeEnv();res()}};
  skyMat.uniforms.tP.value=set(L.load('models/sky-dusk.jpg',ok,undefined,res));skyMat.uniforms.tH.value=set(L.load('models/sky-dusk-hdr.png',ok,undefined,res))});   // if either is missing the painted sky stays

const canHDR=renderer.extensions.has('EXT_color_buffer_float')||renderer.extensions.has('EXT_color_buffer_half_float');
// Picture quality is a ladder of levels. A step changes only render-target sizes, which passes run and how much is drawn; nothing that
// would make a shader rebuild. That lets the game move along the ladder while you play without stalling.
const POST=canHDR,DPR=devicePixelRatio||1;
const QL=[   // pr pixel ratio · aa MSAA · refl wet-ground reflections · ao contact shadows · bloom · sh sun shadow map, redrawn every se frames · det small things cast shadows · close-up people: hiSh shadows, hiR radius, hiN how many · far crowd distance · sf everybody inside this radius is simulated every frame, the rest every other frame · bl bloom buffer scale · fin how much of the finish runs (see the finish pass)
  {pr:.7,  aa:0,refl:0,ao:0,bloom:0,bl:.5,sh:1024,se:3,det:0,hiSh:0,hiR:7, hiN:6,  far:110,fin:0,sf:30},
  {pr:.85, aa:0,refl:0,ao:0,bloom:0,bl:.5,sh:1024,se:2,det:0,hiSh:0,hiR:9, hiN:10, far:150,fin:0,sf:40},
  {pr:1,   aa:0,refl:0,ao:0,bloom:1,bl:.5,sh:2048,se:1,det:0,hiSh:1,hiR:11,hiN:14, far:1e3,fin:1,sf:60},
  {pr:1.25,aa:0,refl:0,ao:0,bloom:1,bl:.5,sh:2048,se:1,det:1,hiSh:1,hiR:13,hiN:22, far:1e3,fin:2,sf:60},
  {pr:1.5, aa:0,refl:0,ao:1,bloom:1,bl:1, sh:2048,se:1,det:1,hiSh:1,hiR:20,hiN:60, far:1e3,fin:2,sf:90},
  {pr:1.5, aa:4,refl:1,ao:1,bloom:1,bl:1, sh:2048,se:1,det:1,hiSh:1,hiR:20,hiN:1e3,far:1e3,fin:2,sf:1e4}];
const QMAX=TOUCH?3:QL.length-1,QMAN={low:1,med:TOUCH?2:3,high:QMAX};
if(TOUCH)for(const q of QL){q.pr=Math.min(q.pr,1.25);q.aa=q.refl=q.ao=0;q.sh=1024;q.det=1;q.hiSh=1;q.hiR=Math.min(q.hiR,11);q.hiN=1e3;q.far=Math.min(q.far,130);q.sf=1e4;q.bl=1;q.fin=0}   // phones keep the settings they were tuned with
const GPU=(()=>{try{const g=renderer.getContext(),e=g.getExtension('WEBGL_debug_renderer_info');return e?String(g.getParameter(e.UNMASKED_RENDERER_WEBGL)):''}catch(e){return''}})();
// where to start: a fixed choice from the menu, else the level the last visit settled on, else a guess from the graphics card (the governor corrects it within seconds)
const qStart=()=>QMAN[cfg.q]!==undefined?QMAN[cfg.q]:clamp(cfg.ql>=0?cfg.ql|0:TOUCH||/NVIDIA|GeForce|RTX|Quadro|Radeon (RX|Pro)|Arc\(TM\)|Apple M\d+ (Pro|Max|Ultra)/i.test(GPU)?QMAX:3,0,QMAX);
let QN=QMAX,Q=QL[QN],PR=Math.min(DPR,Q.pr),shTick=0,hrK=1;
const RHIDE=[],RU={tex:{value:new THREE.DataTexture(new Uint8Array([0,0,0,255]),1,1)},res:{value:new THREE.Vector2(1,1)},k:{value:0}};RU.tex.value.needsUpdate=true;
const reflRT=TOUCH?null:new THREE.WebGLRenderTarget(4,4,{type:THREE.HalfFloatType});
function renderRefl(){if(!reflRT)return;const hid=[];for(const m of RHIDE)if(m.visible){m.visible=false;hid.push(m)}for(const r of rigs)if(r.lo.m.visible){r.lo.m.visible=false;hid.push(r.lo.m)}if(shadowM&&shadowM.visible){shadowM.visible=false;hid.push(shadowM)}
  const au=renderer.shadowMap.autoUpdate;renderer.shadowMap.autoUpdate=false;RU.k.value=0;scene.scale.y=-1;HK.y=-1;renderer.setRenderTarget(reflRT);renderer.clear();renderer.render(scene,cam);renderer.setRenderTarget(null);scene.scale.y=1;HK.y=1;scene.updateMatrixWorld(true);
  renderer.shadowMap.autoUpdate=au;for(const m of hid)m.visible=true;RU.tex.value=reflRT.texture;RU.k.value=1}
const composer=new EffectComposer(renderer,new THREE.WebGLRenderTarget(4,4,{type:THREE.HalfFloatType,samples:TOUCH?0:4,depthTexture:TOUCH?null:new THREE.DepthTexture(4,4)}));
if(composer.renderTarget2.depthTexture)composer.renderTarget2.depthTexture=new THREE.DepthTexture(4,4);   // three.js 0.170 clones a depth texture onto the same GPU texture: contact shadows would then read the depth they are drawing over, which draws nothing at all
composer.addPass(new RenderPass(scene,cam));
// contact shadows: where surfaces meet (feet on paving, the foot of a wall, under a table) the picture darkens a little, read from the depth of the frame
const ao=new ShaderPass({uniforms:{tDiffuse:{value:null},tDepth:{value:null},uPI:{value:cam.projectionMatrixInverse},uP:{value:new THREE.Vector3(1,1,1)}},
  vertexShader:'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader:`uniform sampler2D tDiffuse;uniform sampler2D tDepth;uniform mat4 uPI;uniform vec3 uP;varying vec2 vUv;
    vec3 vp(vec2 uv){float d=texture2D(tDepth,uv).x;vec4 c=uPI*vec4(uv*2.-1.,d*2.-1.,1.);return c.xyz/c.w;}
    void main(){vec4 col=texture2D(tDiffuse,vUv);float d=texture2D(tDepth,vUv).x;if(d>=.99995){gl_FragColor=col;return;}
      vec3 p=vp(vUv),n=normalize(cross(dFdx(p),dFdy(p)));if(n.z<0.)n=-n;float dist=-p.z,r=.6,pr=r*uP.z*.5/dist,s=0.;
      float ang=fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453)*6.2832;
      for(int i=0;i<9;i++){float a=ang+float(i)*2.4,rr=(float(i)+.6)/9.;vec3 v=vp(vUv+vec2(cos(a)*uP.x,sin(a))*rr*pr)-p;float dd=dot(v,v);s+=max(dot(v,n)-.02-.004*dist,0.)/(dd+.02)*smoothstep(r*r*1.6,r*r*.5,dd);}
      float occ=clamp(s*.15,0.,.72)*smoothstep(70.,30.,dist),l=dot(col.rgb,vec3(.3,.5,.2));
      gl_FragColor=vec4(col.rgb*(1.-occ*(1.-smoothstep(1.2,3.,l))),col.a);}`});
ao.render=function(r,w,rd,dt,m){this.uniforms.tDepth.value=rd.depthTexture;this.uniforms.uP.value.z=cam.projectionMatrix.elements[5];ShaderPass.prototype.render.call(this,r,w,rd,dt,m)};ao.enabled=!TOUCH;composer.addPass(ao);
const san=new ShaderPass({uniforms:{tDiffuse:{value:null}},vertexShader:'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',fragmentShader:'uniform sampler2D tDiffuse;varying vec2 vUv;void main(){vec4 c=texture2D(tDiffuse,vUv);if(any(isnan(c.rgb))||any(isinf(c.rgb)))c.rgb=vec3(0.);gl_FragColor=vec4(clamp(c.rgb,0.,40.),1.);}'});composer.addPass(san);
const bloom=new UnrealBloomPass(new THREE.Vector2(256,256),.7,.7,.82);composer.addPass(bloom);
// The finish: everything between the lit scene and the screen, in one pass (it replaces three.js's tone mapping). The method follows Volta
// (github.com/jcllobet/volta, MIT): the eye adapts to how bright the street is, deep shade is opened and bright areas held back the way a phone
// joins two exposures, then a film curve (AgX colours with an S-curve in place of its flat one), split toning, and grain in the dark only.
// What a level can afford is chosen by the uniform uFin, never by a different shader: 0 curve only, 1 adds the eye and sharpening, 2 adds the local exposure.
const VQ='varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}';
const aroundRT=new THREE.WebGLRenderTarget(48,27,{type:THREE.HalfFloatType,depthBuffer:false}),eyeRT=new THREE.WebGLRenderTarget(1,1,{type:THREE.HalfFloatType,depthBuffer:false});
// a very small, very blurred copy of the picture: how bright it is around each place
const aroundP=new ShaderPass({uniforms:{tDiffuse:{value:null}},vertexShader:VQ,fragmentShader:`uniform sampler2D tDiffuse;varying vec2 vUv;
  void main(){vec3 s=vec3(0.);for(int j=0;j<4;j++)for(int i=0;i<4;i++)s+=min(texture2D(tDiffuse,vUv+(vec2(float(i),float(j))-1.5)*vec2(.0052,.0093)).rgb,vec3(8.));gl_FragColor=vec4(s/16.,1.);}`});
// the eye: one pixel holding the exposure. It measures the middle of the picture more than its edges and moves toward what it wants a little each frame (alpha is how far)
const eyeP=new ShaderPass({uniforms:{tA:{value:null},uKey:{value:.2},uK:{value:1}},vertexShader:VQ,fragmentShader:`uniform sampler2D tA;uniform float uKey,uK;
  void main(){float s=0.,n=0.;for(int j=0;j<7;j++)for(int i=0;i<9;i++){vec2 q=(vec2(float(i),float(j))+.5)/vec2(9.,7.);float g=1.3-length(q-vec2(.5,.48));s+=log(clamp(dot(texture2D(tA,q).rgb,vec3(.2126,.7152,.0722)),.01,6.))*g;n+=g;}
    gl_FragColor=vec4(clamp(pow(uKey/exp(s/n),.56),.6,2.3),0.,0.,uK);}`});
eyeP.material.transparent=true;eyeP.material.blending=THREE.NormalBlending;eyeP.material.depthTest=eyeP.material.depthWrite=false;
const fin=new ShaderPass({uniforms:{tDiffuse:{value:null},tA:{value:null},tE:{value:null},uT:{value:0},uFin:{value:0},uEx:{value:1},uOpen:{value:.2},uFlat:{value:1},uPx:{value:new THREE.Vector2(.001,.001)},uLook:{value:new THREE.Vector4(2.05,1.2,1.4,1.3)}},
  vertexShader:VQ,
  fragmentShader:`uniform sampler2D tDiffuse,tA,tE;uniform float uT,uFin,uEx,uOpen,uFlat;uniform vec2 uPx;uniform vec4 uLook;varying vec2 vUv;
    vec3 film(vec3 c){c=mat3(.842479062253094,.0423282422610123,.0423756549057051,.0784335999999992,.878468636469772,.0784336,.0792237451477643,.0791661274605434,.879142973793104)*c;float p=uLook.x*.84;
      c=pow(max(c,1e-7),vec3(p));c=pow(min(1.05*c/(c+pow(.25,p)*5.774),1.),vec3(1./2.2));c=mix(vec3(dot(c,vec3(.2126,.7152,.0722))),c,uLook.y);
      return clamp(mat3(1.19687900512017,-.0528968517574562,-.0529716355144438,-.0980208811401368,1.15190312990417,-.0980434501171241,-.0990297440797205,-.0989611768448433,1.15107367264116)*c,0.,1.);}
    void main(){vec2 at=vUv-.5;vec3 m=texture2D(tDiffuse,vUv).rgb,c=m;float opened=uFlat;   // uFlat: the exposure used where the eye does not run
      if(uFin>.5){float edge=smoothstep(.16,.52,dot(at,at));   // sharp in the middle, a little soft and fringed toward the corners, as through a lens
        vec3 n=texture2D(tDiffuse,vUv+vec2(0.,uPx.y)).rgb,s=texture2D(tDiffuse,vUv-vec2(0.,uPx.y)).rgb,w=texture2D(tDiffuse,vUv-vec2(uPx.x,0.)).rgb,e=texture2D(tDiffuse,vUv+vec2(uPx.x,0.)).rgb;
        c=clamp(m+(4.*m-n-s-w-e)*mix(.2,-.17,edge),min(m,min(min(n,s),min(w,e)))*.97,max(m,max(max(n,s),max(w,e)))*1.03);
        if(edge>.02){vec2 o=at*edge*2.6*uPx;c.r+=(texture2D(tDiffuse,vUv-o).r-m.r)*.8;c.b+=(texture2D(tDiffuse,vUv+o).b-m.b)*.8;}
        opened=texture2D(tE,vec2(.5)).r;}
      c*=uEx*opened;{vec2 q=at*vec2(1.,.8);c*=1.-dot(q,q)*.6;}
      if(uFin>1.5){float ar=dot(texture2D(tA,vUv).rgb,vec3(.3,.59,.11))*uEx*opened;   // dark surroundings are opened, bright ones held back
        c*=mix(mix(1.,clamp(pow(.22/max(ar,.01),.62),1.,3.2),uOpen),pow(clamp(ar,.5,1.7)*2.,-.4),smoothstep(.3,.6,ar));}
      c=film(max(c,0.));float l=dot(c,vec3(.2126,.7152,.0722));
      c+=uLook.z*vec3(-.012,.003,.015)*(1.-l)*smoothstep(0.,.25,l)+uLook.w*vec3(.018,.005,-.02)*l*(1.-l*l*l*.9);   // cool shadows, warm highlights
      vec2 g=gl_FragCoord.xy+fract(uT)*vec2(61.,37.);float gr=fract(sin(dot(g,vec2(12.9898,78.233)))*43758.5453)+fract(sin(dot(g,vec2(39.346,11.135)))*24634.6345)-1.;
      c+=gr*(.0035+.019*pow(1.-l,3.)*smoothstep(-.02,.06,l));
      gl_FragColor=vec4(c,1.);}`});
let eyeT=0,eyeSet=false;
fin.render=function(r,w,rd,dt,m){const u=this.uniforms;u.uFin.value=Q.fin;
  if(Q.fin>0){const now=performance.now(),k=eyeSet?1-Math.exp(-Math.min(.1,(now-eyeT)/1000)*1.6):1,ac=r.autoClear;eyeT=now;eyeSet=true;
    aroundP.uniforms.tDiffuse.value=rd.texture;r.setRenderTarget(aroundRT);aroundP.fsQuad.render(r);
    eyeP.uniforms.uK.value=k;eyeP.uniforms.uKey.value=FIN.key/u.uEx.value;r.autoClear=false;r.setRenderTarget(eyeRT);eyeP.fsQuad.render(r);r.autoClear=ac}else eyeSet=false;
  ShaderPass.prototype.render.call(this,r,w,rd,dt,m)};
const FIN={key:.1,eyeRT};composer.addPass(fin);eyeP.uniforms.tA.value=fin.uniforms.tA.value=aroundRT.texture;fin.uniforms.tE.value=eyeRT.texture;   // set here: a pass copies its uniforms, and a render target's texture cannot be copied
let baseFov=58;
function resize(){const w=innerWidth,h=innerHeight;renderer.setPixelRatio(PR);renderer.setSize(w,h,false);composer.setPixelRatio(PR);composer.setSize(w,h);if(Q.bl<1)bloom.setSize(Math.floor(w*PR*Q.bl),Math.floor(h*PR*Q.bl));RU.res.value.set(1/Math.floor(w*PR),1/Math.floor(h*PR));if(reflRT)reflRT.setSize(Math.floor(w*PR/2),Math.floor(h*PR/2));fin.uniforms.uPx.value.set(1/Math.floor(w*PR),1/Math.floor(h*PR));ao.uniforms.uP.value.set(h/w,1,cam.projectionMatrix.elements[5]*1);cam.aspect=w/h;baseFov=w<h?72:58;cam.fov=baseFov;cam.updateProjectionMatrix()}
addEventListener('resize',resize);resize();
function applyLevel(n){
  QN=clamp(n|0,0,QMAX);Q=QL[QN];PR=Math.min(DPR,Q.pr);
  if(POST){for(const rt of[composer.renderTarget1,composer.renderTarget2])if(rt.samples!==Q.aa){rt.samples=Q.aa;rt.dispose()}ao.enabled=!!Q.ao;bloom.enabled=!!Q.bloom}
  if(sun.shadow.mapSize.x!==Q.sh){sun.shadow.mapSize.set(Q.sh,Q.sh);if(sun.shadow.map){sun.shadow.map.dispose();sun.shadow.map=null}}
  renderer.shadowMap.autoUpdate=false;shTick=0;   // the shadow map is redrawn on our own schedule (see render)
  for(const r of rigs)r.hi.m.castShadow=!!Q.hiSh;
  tune(scene);resize();
}
// three.js keeps one depth material for every shadow caster and re-derives its program whenever an instanced caster follows a plain one, so instanced casters get their own.
// Small things (lamp posts, gas bottles, shopping) only cast shadows on the levels that can afford them.
const INSTD=new THREE.MeshDepthMaterial({depthPacking:THREE.RGBADepthPacking}),fixedDepth=m=>m.userData.dm||(m.userData.dm=fixed(new THREE.MeshDepthMaterial({depthPacking:THREE.RGBADepthPacking,map:m.alphaTest>0?m.map:null,alphaTest:m.alphaTest,side:m.side})));
// Instanced meshes that share one geometry also share its vertex-array object, which three.js then sets up again every time it moves from one of them to the next;
// each gets a geometry of its own that points at the same buffers. Tile contents never move, so their matrices are worked out once (still).
const shareGeo=g=>{const c=new THREE.BufferGeometry();c.index=g.index;c.attributes=g.attributes;c.groups=g.groups;c.drawRange=g.drawRange;c.boundingSphere=g.boundingSphere;c.boundingBox=g.boundingBox;return c};
function tune(root,still){root.traverse(o=>{if(o.userData.sd)o.castShadow=!!Q.det;
  if(o.isInstancedMesh){if(o.castShadow&&!o.customDepthMaterial){if(o.material.defines&&o.material.defines.HBAKED!==undefined)o.customDepthMaterial=fixedDepth(o.material);else if(!(o.material.alphaTest>0))o.customDepthMaterial=INSTD}if(!o.userData.own&&!o.userData.sg){o.geometry=shareGeo(o.geometry);o.userData.sg=1}}
  if(still){o.updateMatrix();o.matrixAutoUpdate=false}})}

/* ================= lights: a top-down light map carries hundreds of street lights at no per-light cost ================= */
const LM={S:TOUCH?320:448,N:TOUCH?448:704,x0:0,z0:0,cx:1e9,cz:1e9,dirty:true,job:null,dynT:0,cur:null,back:null,out:null,tex:null};
function buildLM(){
  const mk=()=>{const c=document.createElement('canvas');c.width=c.height=LM.N;const x=c.getContext('2d');x.fillStyle='#000';x.fillRect(0,0,LM.N,LM.N);return c};
  LM.cur=mk();LM.back=mk();LM.out=mk();const t=new THREE.CanvasTexture(LM.out);t.flipY=false;t.colorSpace=THREE.SRGBColorSpace;t.generateMipmaps=false;t.minFilter=t.magFilter=THREE.LinearFilter;LM.tex=t;U.uLM.value=t;
}
function fanOf(L){ // visibility polygon, so light stops at walls instead of leaking through buildings
  const cone=L.dir!==undefined,n=cone?12:(TOUCH?24:36),f=new Float32Array((n+(cone?2:0))*2);let k=0;
  if(cone){f[k++]=L.x;f[k++]=L.z}
  for(let i=0;i<(cone?n+1:n);i++){const a=cone?L.dir-L.half+2*L.half*i/n:i/n*6.2832,dx=Math.sin(a),dz=Math.cos(a),d=Math.min(L.r,rayWalls(L.x,L.z,dx,dz,L.r,L.gy)+.9);f[k++]=L.x+dx*d;f[k++]=L.z+dz*d}
  L.fan=f;L.stamp=segN;
}
function drawLight(ctx,L,x0,z0,mul){
  const k=LM.N/LM.S,px=(L.x-x0)*k,pz=(L.z-z0)*k,pr=L.r*k;if(px<-pr||pz<-pr||px>LM.N+pr||pz>LM.N+pr)return;
  if(L.off||(L.car&&L.car.off))return;if(L.stamp!==segN)fanOf(L);
  const c=L.c,a=Math.min(1,mul*(L.a||1)),g=ctx.createRadialGradient(px,pz,0,px,pz,pr);
  g.addColorStop(0,`rgba(${c[0]},${c[1]},${c[2]},${a})`);g.addColorStop(.28,`rgba(${c[0]},${c[1]},${c[2]},${a*.5})`);g.addColorStop(.6,`rgba(${c[0]},${c[1]},${c[2]},${a*.16})`);g.addColorStop(1,`rgba(${c[0]},${c[1]},${c[2]},0)`);
  ctx.fillStyle=g;ctx.beginPath();const f=L.fan;ctx.moveTo((f[0]-x0)*k,(f[1]-z0)*k);for(let i=2;i<f.length;i+=2)ctx.lineTo((f[i]-x0)*k,(f[i+1]-z0)*k);ctx.closePath();ctx.fill();
}
const TLC=[[255,40,30],[255,170,30],[40,255,110]];
function tlState(l,time){if(l.mode===0)return (time+l.ph)%1.2<.6?1:-1;const tt=(time+l.ph*20)%20;return tt<8?2:tt<10?1:0}
function dynMul(L,time){
  switch(L.dyn){case'haz':return (time*1.4+L.ph)%1<.5?1:0;case'beacon':return .5+.5*Math.sin(time*13+L.ph*6);
    case'fire':return .72+.28*Math.sin(time*9+L.ph*9)*Math.sin(time*5.3+L.ph);case'neon':return (Math.sin(time*.7+L.ph*40)>.96&&Math.sin(time*31)>0)?.25:1;
    case'flick':return flick(time,L.ph);
    case'tl':{const s=tlState(L.tl,time);if(s<0)return 0;L.c=TLC[s];return 1}}return 1}
function updateLM(time){
  // rebuild the static layer a few lights per frame when the player has moved or tiles changed
  if(!LM.job&&(LM.dirty||Math.hypot(P.x-LM.cx,P.z-LM.cz)>(TOUCH?38:52))){LM.dirty=false;const list=[];
    for(const t of tiles.values())if(t.state==='ready'&&t.lights)for(const L of t.lights)if(!L.dyn&&Math.abs(L.x-P.x)<LM.S/2+25&&Math.abs(L.z-P.z)<LM.S/2+25)list.push(L);
    const ctx=LM.back.getContext('2d');ctx.globalCompositeOperation='source-over';ctx.fillStyle='#000';ctx.fillRect(0,0,LM.N,LM.N);ctx.globalCompositeOperation='lighter';
    LM.job={list,i:0,cx:P.x,cz:P.z,x0:P.x-LM.S/2,z0:P.z-LM.S/2,ctx}}
  if(LM.job){const j=LM.job,end=Math.min(j.list.length,j.i+(TOUCH?90:200));for(;j.i<end;j.i++)drawLight(j.ctx,j.list[j.i],j.x0,j.z0,1);
    if(j.i>=j.list.length){const bc=LM.cur.getContext('2d');bc.globalCompositeOperation='copy';bc.filter='blur(1.6px)';bc.drawImage(LM.back,0,0);bc.filter='none';LM.x0=j.x0;LM.z0=j.z0;LM.cx=j.cx;LM.cz=j.cz;U.uLMr.value.set(LM.x0,LM.z0,1/LM.S,U.uLMr.value.w);LM.job=null;LM.dynT=0}}
  LM.dynT-=1;if(LM.dynT>0)return;LM.dynT=TOUCH?18:8;
  const o=LM.out.getContext('2d');o.globalCompositeOperation='copy';o.drawImage(LM.cur,0,0);o.globalCompositeOperation='lighter';
  for(const t of tiles.values())if(t.state==='ready'&&t.dyn)for(const L of t.dyn){if(Math.abs(L.x-P.x)>170||Math.abs(L.z-P.z)>170)continue;const m=dynMul(L,time);if(m>.02)drawLight(o,L,LM.x0,LM.z0,m)}
  for(const B of BUSES)if(B.c.mesh.visible)for(const L of B.c.L){const c=B.c,f=L.dir===undefined?0:B_L/2+.1;L.x=c.x+Math.sin(c.a)*f;L.z=c.z+Math.cos(c.a)*f;if(f)L.dir=c.a;L.stamp=-1;drawLight(o,L,LM.x0,LM.z0,1)}
  for(const L of tempLights){const m=L.life/L.life0;if(m>0)drawLight(o,L,LM.x0,LM.z0,m)}
  LM.tex.needsUpdate=true;
}
const tempLights=[]; // explosions, burning wrecks
let matId=0;
function lit(mat,key){ // make a material receive the light map (and reflect it where the surface is smooth)
  // key names the shader variant. Materials with no hook of their own all share one; a material that already has a hook must be given a name
  // (the same name only where the hook writes the same GLSL), otherwise it gets a program to itself
  const prev=Object.prototype.hasOwnProperty.call(mat,'onBeforeCompile')?mat.onBeforeCompile:null,id=key?'lm:'+key:prev?'lm'+(matId++):'lm';
  mat.onBeforeCompile=(sh,r)=>{if(prev)prev(sh,r);sh.uniforms.uLM=U.uLM;sh.uniforms.uLMr=U.uLMr;
    sh.vertexShader=sh.vertexShader.replace('#include <common>','#include <common>\nvarying vec3 vLMp;').replace('#include <project_vertex>','{vec4 lw=vec4(transformed,1.);\n#ifdef USE_INSTANCING\nlw=instanceMatrix*lw;\n#endif\nvLMp=(modelMatrix*lw).xyz;\n#ifdef HBAKED\nvLMp.y-=instanceMatrix[3].y;\n#endif\n}\n#include <project_vertex>');
    sh.fragmentShader=sh.fragmentShader.replace('#include <common>','#include <common>\nuniform sampler2D uLM;uniform vec4 uLMr;varying vec3 vLMp;')
      .replace('#include <emissivemap_fragment>',`#include <emissivemap_fragment>
        {vec3 wn=inverseTransformDirection(normal,viewMatrix),wg=inverseTransformDirection(nonPerturbedNormal,viewMatrix);vec2 lu=(vLMp.xz+wg.xz*1.3-uLMr.xy)*uLMr.z;
         float inb=step(0.,lu.x)*step(lu.x,1.)*step(0.,lu.y)*step(lu.y,1.);
         vec3 lmc=texture2D(uLM,lu).rgb*inb*uLMr.w;float hf=1./(1.+pow(max(vLMp.y-2.6,0.)*.3,2.));
         float e=uLMr.z*2.5,l0=dot(lmc,vec3(.333))+.004;
         float gx=dot(texture2D(uLM,lu+vec2(e,0.)).rgb-texture2D(uLM,lu-vec2(e,0.)).rgb,vec3(.333))*uLMr.w,gz=dot(texture2D(uLM,lu+vec2(0.,e)).rgb-texture2D(uLM,lu-vec2(0.,e)).rgb,vec3(.333))*uLMr.w;
         vec3 Ld=normalize(vec3(gx,l0*1.5,gz)),Lw=normalize(vec3(Ld.x,.3,Ld.z));float fl=abs(wg.y);
         float dif=mix(.55+.65*max(dot(wn,Lw),0.),clamp(dot(wn,Ld)/max(Ld.y,.5),0.,1.5),fl);
         vec3 Vw=normalize(cameraPosition-vLMp),Hh=normalize(mix(Lw,Ld,fl)+Vw);float sm=1.-roughnessFactor,s2=sm*sm;
         float sp=pow(max(dot(wn,Hh),0.),mix(10.,260.,s2))*(.05+s2*2.2);
         {vec3 la=lmc*hf*(diffuseColor.rgb*dif+sp);if(any(isnan(la))||any(isinf(la)))la=vec3(0.);totalEmissiveRadiance+=la;}}`)};
  mat.customProgramCacheKey=()=>id;return mat;
}

/* ================= photographed surfaces =================
   Scans from Poly Haven and ambientCG (CC0), prepared by tools/textures/build.sh: models/tx_NAME.jpg is the colour (tx_NAME_m.jpg on phones), tx_NAMEn.jpg the relief.
   PHM: the average colour of each. Dividing by it leaves only the pattern, so a photo can be laid over something painted without changing its colour. */
const PHM={conc:[140,129,110],plaster:[171,162,161],wood:[96,74,58],metal:[63,76,53],sand:[176,155,133],bark:[164,135,112],palm:[157,143,129],roof:[145,79,44],shut:[129,130,134],block:[162,131,99]},PHW=[],PHO={};
const mean=n=>new THREE.Vector3(...PHM[n].map(v=>(v/255)**2.2));
function photo(n,c,an=4){if(PHO[n])return PHO[n];const t=PHO[n]=new THREE.Texture(),i=new Image();t.wrapS=t.wrapT=THREE.RepeatWrapping;t.anisotropy=TOUCH?Math.min(an,4):an;if(c)t.colorSpace=THREE.SRGBColorSpace;
  PHW.push(new Promise(r=>{i.onload=()=>{t.image=i;t.needsUpdate=true;r()};i.onerror=()=>{console.error('no picture',n);r()};i.src='models/tx_'+n+(c&&TOUCH?'_m':'')+'.jpg'}));return t}
// Lays a photo over a material that has no texture coordinates: seen from above, from the side or from the front, whichever the surface faces. s: metres per
// picture, k: how strongly, b: relief. Things that are placed many times or move carry it along; everything else is fixed in the world. With wood, brown things
// become wood; own: it sticks to a thing that moves by itself; far: a second look for big walls.
function boxed(m,n,{s=2,k=1,b=.6,wood=false,far=false,own=false}={}){const u={uPh:{value:photo(n,true)},uPm:{value:mean(n)},uPs:{value:new THREE.Vector3(1/s,k,b)}};if(b)u.uPn={value:photo(n+'n')};if(wood){u.uPw={value:photo('wood',true)};u.uPv={value:mean('wood')}}
  m.defines={...m.defines,BOXP:'',...(b?{BOXN:''}:{}),...(wood?{BOXW:''}:{}),...(far?{BOXF:''}:{}),...(own?{BOXO:''}:{})};
  m.onBeforeCompile=sh=>{Object.assign(sh.uniforms,u);
    sh.vertexShader=sh.vertexShader.replace('#include <common>','#include <common>\nvarying vec3 vBp;varying vec3 vBn;').replace('#include <begin_vertex>',`#include <begin_vertex>
      #ifdef USE_INSTANCING
      vBp=transformed*vec3(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz),length(instanceMatrix[2].xyz));vBn=normal;
      #elif defined(BOXO)
      vBp=transformed;vBn=normal;
      #else
      {vec3 w=(modelMatrix*vec4(transformed,1.)).xyz;vBp=vec3(w.x,(w.y+lift(w))*uHk.y+uHk.x,w.z);vBn=mat3(modelMatrix)*normal;}
      #endif`);
    sh.fragmentShader=sh.fragmentShader.replace('#include <common>',`#include <common>
      varying vec3 vBp;varying vec3 vBn;uniform sampler2D uPh;uniform vec3 uPm,uPs;
      #ifdef BOXN
      uniform sampler2D uPn;
      #endif
      #ifdef BOXW
      uniform sampler2D uPw;uniform vec3 uPv;
      #endif
      vec2 bU,bX,bY;vec3 bT,bB;
      #ifdef USE_INSTANCING   // round things: the side it is seen from changes within a triangle, so the size has to be worked out by hand
      #define BOXT(t,f) textureGrad(t,bU f,bX f,bY f)
      #else
      #define BOXT(t,f) texture2D(t,bU f)
      #endif`).replace('#include <color_fragment>',`#include <color_fragment>
      {vec3 a=abs(vBn),p=vBp*uPs.x,dx=vec3(0.),dy=vec3(0.);
       #ifdef USE_INSTANCING
       dx=dFdx(p);dy=dFdy(p);
       #endif
       if(a.y>=max(a.x,a.z)){bU=p.xz;bX=dx.xz;bY=dy.xz;bT=vec3(1.,0.,0.);bB=vec3(0.,0.,1.);}
       else if(a.x>a.z){bU=p.zy;bX=dx.zy;bY=dy.zy;bT=vec3(0.,0.,1.);bB=vec3(0.,1.,0.);}
       else{bU=p.xy;bX=dx.xy;bY=dy.xy;bT=vec3(1.,0.,0.);bB=vec3(0.,1.,0.);}
       vec3 q=BOXT(uPh,.xy).rgb/uPm;
       #ifdef BOXF
       q*=mix(vec3(1.),texture2D(uPh,bU.yx*.23+.37).rgb/uPm,.55);   // a second look at another size hides that it repeats
       #endif
       #ifdef BOXW
       {vec3 c=diffuseColor.rgb;float w=smoothstep(.02,.07,c.r-c.b)*step(c.r*.42,c.g)*step(c.g,c.r*.9);q=mix(mix(vec3(1.),q,.55),BOXT(uPw,.yx*1.3).rgb/uPv,w);}
       #endif
       q=mix(vec3(1.),q,uPs.y);diffuseColor.rgb*=q;totalEmissiveRadiance*=q;}`)
      .replace('#include <normal_fragment_maps>',`#include <normal_fragment_maps>
      #ifdef BOXN
      {vec2 q=BOXT(uPn,.xy).xy*2.-1.;normal=normalize(normal+(viewMatrix*vec4(bT*q.x+bB*q.y,0.)).xyz*uPs.z);}
      #endif`)};return m}
// A cluster of leaves and a palm leaf, put together from photos of single leaves
function leafPictures(){const load=u=>new Promise(r=>{const i=new Image();i.onload=()=>r(i);i.onerror=()=>r(null);i.src=u}),pic=(w,h)=>{const c=document.createElement('canvas');c.width=w;c.height=h;const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=4;return[c.getContext('2d'),t]},
    shade=(x,a,c='0,8,0')=>{x.globalCompositeOperation='source-atop';x.fillStyle=`rgba(${c},${a})`;x.fillRect(0,0,x.canvas.width,x.canvas.height);x.globalCompositeOperation='source-over'};
  let x,y;const Z=TOUCH?256:512;[x,TX.leaf]=pic(Z,Z);[y,TX.frond]=pic(Z/2,Z*2);
  PHW.push(load('models/leaves.png').then(i=>{if(!i)return;const w=i.width/3,h=i.height/2;let s=7;const R=()=>(s=(s*16807)%2147483647)/2147483647;
    for(let l=0;l<6;l++){for(let k=0;k<170;k++){const a=R()*6.283,r=Math.sqrt(R())*Z*.445,q=Z*(.105+R()*.055),c=[1,2,4,5,1,2,5,4,0,3][Math.floor(R()*10)];x.save();x.translate(Z/2+Math.cos(a)*r,Z/2+Math.sin(a)*r);x.rotate(R()*6.283);x.drawImage(i,(c%3)*w,Math.floor(c/3)*h,w,h,-q*w/h/2,-q/2,q*w/h,q);x.restore()}if(l<5)shade(x,.26)}shade(x,.16,'20,50,10');TX.leaf.needsUpdate=true}),
  load('models/blades.png').then(i=>{if(!i)return;const H=Z*2,W=Z/2,N=TOUCH?40:66,rows=[[.02,.15],[.15,.3],[.34,.47],[.48,.58],[.61,.71],[.73,.81],[.89,.96]];   // where the seven blades lie in the picture
    for(let k=0;k<N;k++){const f=k/N,py=H*(.97-f*.93),len=W*(.62*Math.sin((.14+f*.8)*3.1416)**.6+.04);for(const g of[-1,1]){const [a,b]=rows[(k*3+(g>0?2:0))%7];y.save();y.translate(W/2,py);y.scale(g,1);y.rotate(-.5-f*.45+((k*7)%5-2)*.03);y.drawImage(i,i.width*.04,a*i.height,i.width*.94,(b-a)*i.height,0,-H*.0125,len,H*.025);y.restore()}if(k%13===12)shade(y,.1)}
    y.strokeStyle='#8a8446';y.lineWidth=Z/90;y.beginPath();y.moveTo(W/2,H);y.lineTo(W/2,H*.05);y.stroke();shade(y,.12,'40,40,0');TX.frond.needsUpdate=true}))}
/* ================= procedural PBR textures ================= */
function tileNoise(size,cells,seed){
  const lat=new Float32Array(cells*cells);for(let i=0;i<lat.length;i++)lat[i]=hash(i*1.37+seed*17.3);
  const out=new Float32Array(size*size),s=cells/size;
  for(let y=0;y<size;y++){const fy=y*s,y0=Math.floor(fy),ty=fy-y0,wy=ty*ty*(3-2*ty),ya=(y0%cells)*cells,yb=((y0+1)%cells)*cells;
    for(let x=0;x<size;x++){const fx=x*s,x0=Math.floor(fx),tx=fx-x0,wx=tx*tx*(3-2*tx),xa=x0%cells,xb=(x0+1)%cells;
      out[y*size+x]=(lat[ya+xa]*(1-wx)+lat[ya+xb]*wx)*(1-wy)+(lat[yb+xa]*(1-wx)+lat[yb+xb]*wx)*wy}}
  return out;
}
function fbm(size,base,oct,seed){const out=new Float32Array(size*size);let amp=.5,tot=0;for(let o=0;o<oct;o++){const n=tileNoise(size,base<<o,seed+o);for(let i=0;i<out.length;i++)out[i]+=n[i]*amp;tot+=amp;amp*=.5}for(let i=0;i<out.length;i++)out[i]/=tot;return out}
function texFrom(size,fn,srgb){const c=document.createElement('canvas');c.width=c.height=size;const x=c.getContext('2d'),im=x.createImageData(size,size),d=im.data;
  for(let i=0;i<size*size;i++){const v=fn(i%size,(i/size)|0,i);d[i*4]=v[0];d[i*4+1]=v[1];d[i*4+2]=v[2];d[i*4+3]=v[3]===undefined?255:v[3]}
  x.putImageData(im,0,0);const t=new THREE.CanvasTexture(c);t.wrapS=t.wrapT=THREE.RepeatWrapping;if(srgb)t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=TOUCH?4:12;return t}
function normalFrom(size,H,str){return texFrom(size,(x,y)=>{const l=H[y*size+(x+size-1)%size],r=H[y*size+(x+1)%size],u=H[((y+size-1)%size)*size+x],dn=H[((y+1)%size)*size+x];
  let nx=(l-r)*str,ny=(u-dn)*str,nz=1;const il=1/Math.hypot(nx,ny,nz);return[(nx*il*.5+.5)*255,(-ny*il*.5+.5)*255,(nz*il*.5+.5)*255]},false)}
const TX={},NEON=['FARMACIA','BAR','ESTANCO','PANADERÍA','SUPERMERCADO','MODA','ÓPTICA','24H','CAFÉ','HELADERÍA','TAPAS','HOTEL','LOTERÍA','CERVECERÍA','KEBAB','JOYERÍA'];
const NEONC=[[60,255,120],[255,60,90],[255,190,60],[255,170,90],[90,170,255],[255,90,220],[120,220,255],[255,60,60],[255,200,120],[120,255,230],[255,120,50],[120,150,255],[255,220,60],[255,180,40],[255,80,40],[255,220,180]];
function buildTextures(){
  const S=512,n2=fbm(S,8,4,7),n3=fbm(S,32,3,13),a=fbm(256,3,5,21),b=fbm(256,6,4,33),c2=fbm(256,4,4,45);
  U.uNoise.value=texFrom(256,(x,y,i)=>[a[i]*255,b[i]*255,c2[i]*255],false);
  for(const [n,k] of[['pav','pav'],['ped','ped'],['asph','asph'],['grass','grass'],['earth','earth'],['plaza','plaza']]){TX[k]=photo(n,true,10);TX[k+'N']=photo(n+'n',false,6)}TX.plasterN=photo('plastern');TX.stone=photo('block',true);TX.stoneN=photo('blockn');leafPictures();
  const wH=new Float32Array(S*S);for(let i=0;i<wH.length;i++)wH[i]=n2[i]+n3[i]*.4;TX.waterN=normalFrom(S,wH,2.6);
  {const c=document.createElement('canvas');c.width=128;c.height=128;const x=c.getContext('2d');x.clearRect(0,0,128,128);x.fillStyle='#17181a';
   x.fillRect(0,0,128,7);x.fillRect(0,112,128,5);x.fillRect(0,14,128,3);for(let i=0;i<8;i++)x.fillRect(i*16+6,0,3,128);
   x.strokeStyle='#17181a';x.lineWidth=2;for(let i=0;i<8;i++){x.beginPath();x.arc(i*16+7.5,64,5,0,7);x.stroke()}
   const t=new THREE.CanvasTexture(c);t.wrapS=THREE.RepeatWrapping;t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=4;TX.rail=t}
  // neon shop signs: generic trade words, one atlas
  {const c=document.createElement('canvas');c.width=512;c.height=512;const x=c.getContext('2d');x.fillStyle='#050506';x.fillRect(0,0,512,512);x.textAlign='center';x.textBaseline='middle';x.font='bold 40px Arial,Helvetica,sans-serif';
   NEON.forEach((w,i)=>{const cx=(i%2)*256+128,cy=(i>>1)*64+33,cl=NEONC[i];x.shadowColor=`rgb(${cl})`;x.shadowBlur=14;x.fillStyle=`rgb(${cl})`;x.fillText(w,cx,cy,236);x.shadowBlur=0;x.fillStyle='rgba(255,255,255,.75)';x.fillText(w,cx,cy,236)});
   const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=8;TX.neon=t}
}
function applyWet(mat){
  mat.onBeforeCompile=sh=>{sh.uniforms.uNoise=U.uNoise;sh.uniforms.uWet=U.uWet;sh.uniforms.uRefl=RU.tex;sh.uniforms.uRRes=RU.res;sh.uniforms.uRK=RU.k;sh.uniforms.uEa={value:TX.earth};sh.uniforms.uTint={value:mat.userData.tint||new THREE.Vector3(1,1,1)};
    sh.vertexShader=sh.vertexShader.replace('#include <common>','#include <common>\nvarying vec3 vWp;varying float vHi;').replace('#include <begin_vertex>','#include <begin_vertex>\nvWp=(modelMatrix*vec4(transformed,1.)).xyz;vWp.y=lift(vWp.xz);vHi=vWp.y*uHk.y+uHk.x;').replace('#include <beginnormal_vertex>','#include <beginnormal_vertex>\n{vec2 g=(modelMatrix*vec4(position,1.)).xz;objectNormal=normalize(vec3((lift(g-vec2(4.,0.))-lift(g+vec2(4.,0.)))*.125*uHk.y,1.,(lift(g-vec2(0.,4.))-lift(g+vec2(0.,4.)))*.125*uHk.y));}');
    sh.fragmentShader=sh.fragmentShader.replace('#include <common>','#include <common>\nuniform sampler2D uNoise;uniform float uWet;uniform sampler2D uRefl;uniform vec2 uRRes;uniform float uRK;uniform sampler2D uEa;uniform vec3 uTint;varying vec3 vWp;varying float vHi;float zWet;')
      .replace('#include <map_fragment>','zWet=uWet*smoothstep(.5,.6,texture2D(uNoise,vWp.xz*.011).r*.7+texture2D(uNoise,vWp.xz*.07).g*.3);\n#include <map_fragment>\ndiffuseColor.rgb*=uTint;\n#ifdef HILL\n{vec2 dx=dFdx(vWp.xz)*.25,dy=dFdy(vWp.xz)*.25;if(vHi>18.&&vWp.x>45.&&vWp.x<560.){float e=smoothstep(24.,30.,vHi+textureLod(uNoise,vWp.xz*.013,0.).g*6.);diffuseColor.rgb=mix(diffuseColor.rgb,textureGrad(uEa,vWp.xz*.25,dx,dy).rgb*(.8+.45*textureLod(uNoise,vWp.xz*.06,0.).r),e);zWet*=1.-e;}}\n#endif\ndiffuseColor.rgb*=mix(1.,.45,zWet)*(.86+.28*texture2D(uNoise,vWp.xz*.023).b);')
      .replace('#include <roughnessmap_fragment>','#include <roughnessmap_fragment>\nroughnessFactor=mix(roughnessFactor,.03,zWet);')
      .replace('#include <normal_fragment_maps>','#include <normal_fragment_maps>\nnormal=normalize(mix(normal,nonPerturbedNormal,zWet*.94));{float fr=.1+.9*pow(1.-clamp(dot(normalize(vViewPosition),normal),0.,1.),3.);totalEmissiveRadiance+=texture2D(uRefl,gl_FragCoord.xy*uRRes+normal.xy*.012).rgb*zWet*fr*uRK*.9*smoothstep(1.6,.25,abs(vWp.y));}')};
  return mat;
}

/* ================= geometry helpers ================= */
// Merges many placed parts into one set of vertex arrays. A tile's street furniture is tens of thousands of parts made from a few dozen shapes, so the
// un-indexed copy of each shape is kept, the size is counted first and the vertices are written straight into typed arrays.
const NIX=new WeakMap();
function mergeGeo(parts){
  const gs=new Array(parts.length),nm=new THREE.Matrix3();let n=0;
  for(let k=0;k<parts.length;k++){const g0=parts[k][0];let g=g0;if(g0.index){g=NIX.get(g0);if(!g){g=g0.toNonIndexed();NIX.set(g0,g)}}gs[k]=g;n+=g.attributes.position.count}
  const pos=new Float32Array(n*3),nor=new Float32Array(n*3),col=new Float32Array(n*3);let o=0;
  for(let k=0;k<parts.length;k++){const m=parts[k][1],c=parts[k][2],P=gs[k].attributes.position.array,N=gs[k].attributes.normal.array,e=m.elements,q=nm.getNormalMatrix(m).elements,c0=c[0],c1=c[1],c2=c[2];
    for(let j=0,J=gs[k].attributes.position.count*3;j<J;j+=3,o+=3){const x=P[j],y=P[j+1],z=P[j+2],a=N[j],b=N[j+1],d=N[j+2],w=1/(e[3]*x+e[7]*y+e[11]*z+e[15]);
      pos[o]=(e[0]*x+e[4]*y+e[8]*z+e[12])*w;pos[o+1]=(e[1]*x+e[5]*y+e[9]*z+e[13])*w;pos[o+2]=(e[2]*x+e[6]*y+e[10]*z+e[14])*w;
      const nx=q[0]*a+q[3]*b+q[6]*d,ny=q[1]*a+q[4]*b+q[7]*d,nz=q[2]*a+q[5]*b+q[8]*d,l=1/(Math.sqrt(nx*nx+ny*ny+nz*nz)||1);nor[o]=nx*l;nor[o+1]=ny*l;nor[o+2]=nz*l;col[o]=c0;col[o+1]=c1;col[o+2]=c2}}
  return{pos,nor,col};
}
const toGeo=o=>{for(let i=0;i<o.pos.length;i++)if(o.pos[i]!==o.pos[i])o.pos[i]=0;const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(o.pos,3));g.setAttribute('normal',new THREE.Float32BufferAttribute(o.nor,3));g.setAttribute('color',new THREE.Float32BufferAttribute(o.col,3));return g};
const TM=(x,y,z,ry=0,sx=1,sy=1,sz=1,rx=0)=>new THREE.Matrix4().compose(new THREE.Vector3(x,y,z),new THREE.Quaternion().setFromEuler(new THREE.Euler(rx,ry,0,'YXZ')),new THREE.Vector3(sx,sy,sz));
const hex=h=>{const c=new THREE.Color(h);return[c.r,c.g,c.b]};
const UBOX=new THREE.BoxGeometry(1,1,1);
function obox(o,cx,cy,cz,tx,tz,nx,nz,ht,hn,hy,c){
  const P=(a,b,e)=>[cx+tx*a*ht+nx*e*hn,cy+b*hy,cz+tz*a*ht+nz*e*hn];
  const F=(A,B,C,D,n)=>{for(const q of[A,B,C,A,C,D]){o.pos.push(q[0],q[1],q[2]);o.nor.push(n[0],n[1],n[2]);o.col.push(c[0],c[1],c[2])}};
  F(P(-1,-1,1),P(1,-1,1),P(1,1,1),P(-1,1,1),[nx,0,nz]);F(P(1,-1,-1),P(-1,-1,-1),P(-1,1,-1),P(1,1,-1),[-nx,0,-nz]);
  F(P(1,-1,1),P(1,-1,-1),P(1,1,-1),P(1,1,1),[tx,0,tz]);F(P(-1,-1,-1),P(-1,-1,1),P(-1,1,1),P(-1,1,-1),[-tx,0,-tz]);
  F(P(-1,1,1),P(1,1,1),P(1,1,-1),P(-1,1,-1),[0,1,0]);F(P(-1,-1,-1),P(1,-1,-1),P(1,-1,1),P(-1,-1,1),[0,-1,0]);
}
// thin emissive bar between two points
function gbar(o,a,b,w,c){const dx=b[0]-a[0],dy=b[1]-a[1],dz=b[2]-a[2],L=Math.hypot(dx,dy,dz)||1,ux=dx/L,uy=dy/L,uz=dz/L;let px=-uz,pz=ux;if(Math.abs(uy)>.999){px=1;pz=0}const pl=Math.hypot(px,pz)||1;px/=pl;pz/=pl;
  const q=(e,s,u)=>[e[0]+px*s*w,e[1]+u*w,e[2]+pz*s*w],F=(A,B,C,D)=>{for(const v of[A,B,C,A,C,D]){o.pos.push(v[0],v[1],v[2]);o.nor.push(0,1,0);o.col.push(c[0],c[1],c[2])}};
  F(q(a,-1,0),q(b,-1,0),q(b,1,0),q(a,1,0));F(q(a,0,-1),q(b,0,-1),q(b,0,1),q(a,0,1))}

/* ---------- materials ---------- */
const wallPal=['#e9dfc8','#dfcfa9','#eee9dd','#dcbb80','#cf9f74','#e6d1b1','#cfd3cc','#dfb690','#d9c57c','#c9958e','#e8dfcc','#bba888'].map(hex);
const roofT=hex('#9a4e35'),roofF=hex('#8f897e');
let bMat,plazaMat,palmMat,detailMat,railMat,carMat,furnMat,groundMat,asphMat,pedMat,flatMat,waterMat,lampPostMat,lampBulbMat,coneMat,frondMat,trunkMat,furnMatI,furnMatG,flatMatI,glowMat,neonMat,emMat;
function buildMaterials(){
  bMat=new THREE.MeshStandardMaterial({vertexColors:true,roughness:.92,metalness:0,normalMap:TX.plasterN,normalScale:new THREE.Vector2(.9,.9)});
  bMat.onBeforeCompile=sh=>{
    sh.uniforms.uNoise=U.uNoise;sh.uniforms.uRnd=U.uRnd;sh.uniforms.uTime=U.uTime;Object.assign(sh.uniforms,{uPl:{value:photo('plaster',true)},uPlm:{value:mean('plaster')},uRo:{value:photo('roof',true)},uRom:{value:mean('roof')},uSh:{value:photo('shut',true)},uShm:{value:mean('shut')}});
    sh.vertexShader=sh.vertexShader.replace('#include <common>','#include <common>\nattribute vec4 wuv;varying vec4 vWuv;varying vec3 vWp;varying vec3 vWn;')
      .replace('#include <begin_vertex>','#include <begin_vertex>\nvWuv=wuv;vWp=(modelMatrix*vec4(transformed,1.)).xyz;vWp.y+=lift(vWp.xz);vWn=normal;');
    sh.fragmentShader=sh.fragmentShader.replace('#include <common>',`#include <common>
      uniform sampler2D uNoise;uniform sampler2D uRnd;uniform sampler2D uPl;uniform sampler2D uRo;uniform sampler2D uSh;uniform vec3 uPlm,uRom,uShm,uHk;uniform float uTime;varying vec4 vWuv;varying vec3 vWp;varying vec3 vWn;float zGlass;vec3 zLit;
      float rnd2(float a,float b){return texelFetch(uRnd,ivec2(int(mod(a,64.)),int(mod(b,64.))),0).r;}
      // a lit room behind the glass: intersect the view ray with a box (interior mapping)
      vec3 room(vec2 uv,vec3 rd,float depth,vec3 tint,float shop,float seed){
        rd.z=max(rd.z,.06);vec3 ro=vec3(uv,0.);
        vec3 tm=vec3(abs(rd.x)<1e-4?1e4:((rd.x>0.?1.:0.)-ro.x)/rd.x,abs(rd.y)<1e-4?1e4:((rd.y>0.?1.:0.)-ro.y)/rd.y,depth/rd.z);
        float t=min(tm.x,min(tm.y,tm.z));vec3 p=ro+rd*t;vec3 c;
        if(t==tm.z){c=tint*.9;                                   // back wall
          if(shop>.5){float sh=step(.12,fract(p.y*4.))*step(.08,fract(p.x*3.+seed));c*=mix(.45,1.,sh);c=mix(c,vec3(fract(seed*7.),fract(seed*13.),fract(seed*3.))*.8+.15,step(.75,fract(p.y*4.))*step(.3,fract(p.x*9.+seed*5.))*.6);}
          else{float pic=step(.3,p.x)*step(p.x,.62)*step(.45,p.y)*step(p.y,.75);c=mix(c,vec3(.25,.18,.12),pic*.8);c*=.75+.25*step(.12,p.y);}}
        else if(t==tm.y)c=rd.y>0.?tint*1.25*(1.-.5*abs(p.x-.5)):tint*vec3(.5,.42,.36);   // ceiling with a lamp, or floor
        else c=tint*.62;
        return c/(1.+p.z*p.z*(shop>.5?.05:.22));}`)
      .replace('#include <color_fragment>',`#include <color_fragment>
        zGlass=0.;zLit=vec3(0.);
        {bool pr=vWuv.x<=-500.&&abs(vWn.y)>.5;vec2 pu=vWuv.x>-500.?vWuv.xy*.5:pr?vWp.xz*.5:vec2(abs(vWn.x)>abs(vWn.z)?vWp.z:vWp.x,vWp.y+uHk.x)*.5;vec3 pq=texture2D(uPl,pu).rgb/uPlm;if(pr){vec3 rq=texture2D(uRo,vWp.xz*.4).rgb/uRom;pq=mix(pq,rq,smoothstep(.03,.1,diffuseColor.r-diffuseColor.b));}diffuseColor.rgb*=mix(vec3(1.),pq,.9);}
        if(vWuv.x>-500.){
          float bh=vWuv.z,sg=vWuv.w>=100.?-1.:1.,bs=mod(vWuv.w,100.);vec2 g=vec2(vWuv.x/2.6,vWuv.y/3.);vec2 f=fract(g);vec2 id=floor(g);
          float r1=rnd2(id.x+bs*5.,id.y*7.+bs),r2=rnd2(id.x*3.+bs,id.y+11.+bs*3.);
          vec3 base=diffuseColor.rgb;
          float drip=texture2D(uNoise,vec2(vWuv.x*.19,vWuv.y*.021)).b,blot=texture2D(uNoise,vWuv.xy*.045).r;
          base*=.78+.3*drip;base*=.9+.2*blot;base*=mix(.7,1.,smoothstep(0.,2.2,vWuv.y));base*=mix(1.,.86,smoothstep(bh-2.5,bh,vWuv.y)*drip);
          vec3 V=normalize(vWp-cameraPosition),T=vec3(-vWn.z,0.,vWn.x)*sg;vec3 vd=vec3(dot(V,T),V.y,dot(V,-vWn));
          if(vWuv.y<3.){                                                        // ground floor: shopfronts
            float open=step(.1,f.x)*step(f.x,.9)*step(vWuv.y,2.45)*step(.14,vWuv.y);
            vec2 q=vec2(f.x,vWuv.y)+vec2(vd.x/2.6,vd.y)*(.3/max(vd.z,.1));                 // the same ray 30 cm further in, where shutter and glass sit
            float inner=open*step(.1,q.x)*step(q.x,.9)*step(q.y,2.45)*step(.14,q.y),rev=open-inner;
            float shut=step(r1,.45),lit=(1.-shut)*step(r2,.34);
            vec3 shutter=vec3(.3,.31,.3)*textureGrad(uSh,vec2(vWuv.x,q.y)*.5,dFdx(vWuv.xy)*.5,dFdy(vWuv.xy)*.5).rgb/uShm*(.8+.3*drip)*mix(.55,1.,smoothstep(2.45,2.1,q.y));
            float jamb=inner*(1.-step(.13,q.x)*step(q.x,.87)*step(q.y,2.38));
            vec3 wallc=base*.72;
            base=mix(wallc,mix(vec3(.03,.04,.05),shutter,shut),inner);base=mix(base,vec3(.07,.07,.08),jamb);
            base=mix(base,wallc*(q.y>2.45?.4:q.y<.14?1.05:.62),rev);
            zGlass=inner*(1.-shut)*(1.-jamb);
            if(lit*zGlass>.5){vec2 uv=vec2((q.x-.13)/.74,(q.y-.14)/2.24);vec3 tint=mix(vec3(1.,.82,.58),vec3(.75,.88,1.),step(.72,r1));
              zLit=room(uv,vec3(vd.x/1.92,vd.y/2.24,vd.z),5.,tint,1.,r1+r2)*1.25;}
            base*=mix(.62,1.,step(.14,vWuv.y));
          }else if(vWuv.y<bh-.4){
            float open=step(.3,f.x)*step(f.x,.7)*step(.07,f.y)*step(f.y,.8);
            vec2 fr=f+vec2(vd.x/2.6,vd.y/3.)*(.2/max(vd.z,.1));                             // 20 cm deeper: the window itself
            float win=open*step(.3,fr.x)*step(fr.x,.7)*step(.07,fr.y)*step(fr.y,.8),rev=open-win;
            float frame=step(.265,f.x)*step(f.x,.735)*step(.07,f.y)*step(f.y,.84)-open;
            float sill=step(.27,f.x)*step(f.x,.73)*step(.04,f.y)*step(f.y,.07);vec3 wallc=base;
            float per=step(.6,r1),lit=(1.-per)*step(r2,.3);
            vec3 pc=mix(vec3(.11,.2,.15),vec3(.3,.2,.12),step(.5,rnd2(bs,3.)))*mix(.88,.7+.3*step(.4,fract(vWuv.y*9.)),clamp(1.6-fwidth(vWuv.y)*20.,0.,1.));
            float mull=1.-step(.49,fr.x)*step(fr.x,.51)-step(.5,fr.y)*step(fr.y,.518);
            float reveal=mix(.5,1.,smoothstep(.8,.7,fr.y))*mix(.7,1.,smoothstep(.3,.36,fr.x));
            base=mix(base,vec3(.86,.84,.8)*(.85+.2*drip),frame);
            base=mix(base,mix(vec3(.03,.04,.05),pc,per)*reveal,win);
            base=mix(base,vec3(.8,.78,.74),win*(1.-per)*(1.-mull)*.9);
            base=mix(base,wallc*(fr.y>.8?.4:fr.y<.07?1.15:.64),rev);
            base=mix(base,wallc*1.22,sill);base*=1.-.3*step(.27,f.x)*step(f.x,.73)*step(.015,f.y)*step(f.y,.04);
            zGlass=win*(1.-per)*mull;
            if(lit*zGlass>.5){vec2 uv=vec2((fr.x-.3)/.4,(fr.y-.07)/.73);float tv=step(r2,.035);
              vec3 tint=tv>.5?vec3(.35,.55,1.)*(.6+.4*sin(uTime*7.+r1*40.)*sin(uTime*2.3+r1*9.)):mix(vec3(1.,.72,.4),vec3(1.,.9,.72),r1*1.6);
              zLit=room(uv,vec3(vd.x/1.04,vd.y/2.19,vd.z),3.4,tint,0.,r1)*.85;}
            base=mix(base,wallc*1.16,step(.945,f.y));base*=1.-.28*step(.918,f.y)*step(f.y,.945);
          }else base*=1.1;
          diffuseColor.rgb=base;
        }`)
      .replace('#include <roughnessmap_fragment>','#include <roughnessmap_fragment>\nroughnessFactor=mix(roughnessFactor,.05,zGlass);')
      .replace('#include <metalnessmap_fragment>','#include <metalnessmap_fragment>\ndiffuseColor.rgb=mix(diffuseColor.rgb,vec3(.02,.025,.03),zGlass*.5);')
      .replace('#include <normal_fragment_maps>','#include <normal_fragment_maps>\nnormal=normalize(mix(normal,nonPerturbedNormal,zGlass));')
      .replace('#include <emissivemap_fragment>','#include <emissivemap_fragment>\ntotalEmissiveRadiance+=zLit;');
  };lit(bMat,'bld');
  detailMat=lit(boxed(new THREE.MeshStandardMaterial({vertexColors:true,roughness:.85,side:THREE.DoubleSide}),'conc',{s:2.2,b:.9,far:true}),'box');
  railMat=lit(new THREE.MeshStandardMaterial({map:TX.rail,alphaTest:.45,side:THREE.DoubleSide,roughness:.6,metalness:.5}));
  furnMat=lit(boxed(new THREE.MeshStandardMaterial({vertexColors:true,roughness:.6,metalness:.1}),'metal',{s:1,k:.8,b:0,wood:true}),'box');
  carMat=lit(boxed(new THREE.MeshStandardMaterial({side:THREE.DoubleSide,vertexColors:true,roughness:.28,metalness:.55,envMapIntensity:1.3}),'metal',{s:1.6,k:.4,b:0,own:true}),'box');
  {const wet=(o,u)=>{const m=new THREE.MeshStandardMaterial(o);Object.assign(m.userData,u);if(u.hill)m.defines={...m.defines,HILL:''};return lit(applyWet(m),'wet')},V=(...a)=>new THREE.Vector3(...a),over={polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-2};
  groundMat=wet({map:TX.pav,normalMap:TX.pavN,normalScale:new THREE.Vector2(1.6,1.6),roughness:.86},{hill:true,tint:V(1.2,1.27,1.38)});
  asphMat=wet({map:TX.asph,normalMap:TX.asphN,roughness:.9,...over},{});
  pedMat=wet({map:TX.ped,normalMap:TX.pedN,roughness:.36,...over},{tint:V(1,1.12,1.45)});plazaMat=wet({map:TX.plaza,normalMap:TX.plazaN,normalScale:new THREE.Vector2(1.3,1.3),roughness:.7,...over},{tint:V(3,3.05,3.1)})}
  flatMat=lit(boxed(new THREE.MeshStandardMaterial({vertexColors:true,roughness:.95,polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-2,side:THREE.DoubleSide}),'conc',{s:2.2,k:.8,b:.4}),'box');
  waterMat=lit(new THREE.MeshStandardMaterial({color:0x0d3a4d,roughness:.08,metalness:.0,normalMap:TX.waterN,normalScale:new THREE.Vector2(.7,.7),envMapIntensity:1.6,polygonOffset:true,polygonOffsetFactor:-3,polygonOffsetUnits:-3,side:THREE.DoubleSide}));
  // three.js re-derives a material's program every time it goes from an instanced mesh to a plain one (or to one with per-instance colours), so each kind of use has its own copy: same shader, same program
  const twin=m=>{const c=m.clone();c.onBeforeCompile=m.onBeforeCompile;c.customProgramCacheKey=m.customProgramCacheKey;return c};furnMatI=twin(furnMat);furnMatG=twin(furnMat);flatMatI=twin(flatMat);
  lampPostMat=fixed(lit(new THREE.MeshStandardMaterial({color:0x15181b,roughness:.5,metalness:.7})));lampBulbMat=fixed(new THREE.MeshBasicMaterial({color:new THREE.Color(2.6,1.6,.65)}));
  coneMat=fixed(new THREE.MeshBasicMaterial({color:new THREE.Color(1,.62,.28),transparent:true,opacity:.014,blending:THREE.AdditiveBlending,depthWrite:false,side:THREE.DoubleSide,forceSinglePass:true}));
  frondMat=fixed(lit(new THREE.MeshStandardMaterial({map:TX.frond,alphaTest:.3,side:THREE.DoubleSide,roughness:.9})));trunkMat=fixed(lit(boxed(new THREE.MeshStandardMaterial({color:0x5b4a3a,roughness:1}),'bark',{s:1.3,b:.9}),'box'));palmMat=fixed(lit(boxed(new THREE.MeshStandardMaterial({color:0x6e5c48,roughness:1}),'palm',{s:1.1,b:.9}),'box'));
  glowMat=new THREE.MeshBasicMaterial({vertexColors:true,side:THREE.DoubleSide});
  // the Christmas lights and bulb strings shimmer, each stretch on its own rhythm, with the odd bright sparkle
  glowMat.onBeforeCompile=sh=>{sh.uniforms.uTime=U.uTime;sh.vertexShader=sh.vertexShader.replace('#include <common>','#include <common>\nuniform float uTime;').replace('#include <color_vertex>','#include <color_vertex>\n{vec2 gc=floor(position.xz*1.6);float ph=fract(sin(dot(gc,vec2(12.9898,78.233)))*43758.5453);vColor*=.66+.34*sin(uTime*(1.4+ph*2.6)+ph*40.)+step(.985,sin(uTime*3.1+ph*90.))*.9;}')};
  neonMat=new THREE.MeshBasicMaterial({map:TX.neon,color:new THREE.Color(1.9,1.9,1.9),side:THREE.DoubleSide});
  emMat=new THREE.MeshBasicMaterial({color:0xffffff});
}
const GEO={};
const PAINT=[['#f2f2ee',.26],['#b9bcc0',.14],['#6e7276',.14],['#141518',.12],['#1b2f52',.08],['#8c1a1a',.07],['#2f5f9a',.05],['#c9bfa5',.03],['#2f4a38',.03],['#c2611a',.02],['#d1b21f',.02],['#4a3526',.02],['#8fb3d1',.02]].map(([h,w])=>{const c=new THREE.Color(h);return{c:[c.r,c.g,c.b],w}});
function pickCar(h,h2){if(h2>.955)return{t:15,c:[.9,.9,.87]};let r=(h*7919)%1,t=0,s=0;for(const c of CARS)s+=c.share;r*=s;for(const n=(BUST<0?CARS.length:BUST)-1;t<n;t++){r-=CARS[t].share;if(r<0)break}
  if(CARS[t].fixed)return{t,c:CARS[t].fixed};let q=(h2*104729)%1,p=0;for(;p<PAINT.length-1;p++){q-=PAINT[p].w;if(q<0)break}return{t,c:t===17?(q<.5?[.9,.9,.87]:PAINT[p].c):PAINT[p].c}}
function carProps(c,t){for(const p of c.parts)p.gone=true;c.parts=[];const T=CARS[c.type],sa=Math.sin(c.a),ca=Math.cos(c.a),o=T.L/2-T.W/2*.9;for(const k of T.bus?[-4.7,-3.1,-1.55,0,1.55,3.1,4.7]:[-o,o]){const p={x:c.x+sa*k,z:c.z+ca*k,r:T.W/2+(T.bus?.05:.15),own:c,gone:false,hit:1.2,tile:t,hh:T.bus?2.9:undefined,gy:lvf(c.x,c.z)?c.gy:undefined};c.parts.push(p);addProp(p);if(t.props)t.props.push(p)}}
function carBurn(c){const m=c.mesh||c.tile&&c.tile.carMesh;if(!m)return;const at=m.geometry.attributes.color,v0=c.mesh?0:c.v0;for(let i=v0*3;i<(v0+c.vn)*3;i++)at.array[i]*=.05;at.needsUpdate=true}
const CCOL=[[1,1,1],[.012,.016,.02],[.02,.02,.022],[.75,.74,.68],[.32,.02,.02],[.3,.31,.33],null,[.9,.9,.87]],LIVC={taxi:[.05,.2,.6],pol:[.03,.12,.42],amb:[.85,.32,.03],del:[1,1,1]};let WHG=null;
function loadCars(cj){ // bodies arrive from the Blender step as packed vertices: position, normal, paint region, and how far each point moves in a front and a rear crash
  CARS=[];const tyre=new THREE.CylinderGeometry(1,1,.62,14),rim=new THREE.CylinderGeometry(.6,.6,.66,10),hub=new THREE.CylinderGeometry(.2,.2,.7,8),RZ=new THREE.Matrix4().makeRotationZ(Math.PI/2),WH=mergeGeo([[tyre,RZ,[.012,.012,.012]],[rim,RZ,[.33,.34,.36]],[hub,RZ,[.12,.12,.13]]]);WHG=toGeo(WH);
  for(const t of cj.types){const bin=atob(t.b),u=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)u[i]=bin.charCodeAt(i);const dv=new DataView(u.buffer),pos=[],nor=[],col=[],tint=[],dF=[],dR=[];
    for(let i=0;i<t.n;i++){const o=i*16,k=u[o+9],c=k===6?LIVC[t.liv]||[1,1,1]:CCOL[k];pos.push(dv.getInt16(o,true)/1000,dv.getInt16(o+2,true)/1000,dv.getInt16(o+4,true)/1000);nor.push(dv.getInt8(o+6)/127,dv.getInt8(o+7)/127,dv.getInt8(o+8)/127);col.push(c[0],c[1],c[2]);tint.push(k===0?1:0);
      dF.push(dv.getInt8(o+10)/100,dv.getInt8(o+11)/100,dv.getInt8(o+12)/100);dR.push(dv.getInt8(o+13)/100,dv.getInt8(o+14)/100,dv.getInt8(o+15)/100)}
    const bn=t.n,wx=t.W/2-.1,wp=[[wx,t.xa[1]],[-wx,t.xa[1]],[wx,t.xa[0]],[-wx,t.xa[0]]],ex=[];
    if(t.liv==='taxi')ex.push([UBOX,TM(0,t.roof+.07,t.mid,0,.34,.12,.16),[.85,.85,.8]]);if(t.liv==='pol')ex.push([UBOX,TM(0,t.roof+.05,t.mid,0,1.0,.07,.26),[.06,.06,.07]]);if(t.liv==='amb')ex.push([UBOX,TM(0,t.roof+.05,t.x4-.5,0,1.3,.08,.3),[.06,.06,.07]]);
    for(const sx of[-1,1])ex.push([UBOX,TM(sx*(t.W/2+.04),t.belt+.06,t.x4-.12,0,.16,.1,.07),[.02,.02,.022]]);   // door mirrors
    const X=mergeGeo(ex),add=(P,N,C)=>{for(let i=0;i<P.length;i++){pos.push(P[i]);nor.push(N[i]);col.push(C[i]);dF.push(0);dR.push(0);if(i%3===0)tint.push(0)}};add(X.pos,X.nor,X.col);
    for(const [x,z] of wp){const P=[];for(let i=0;i<WH.pos.length;i+=3)P.push(x+WH.pos[i]*t.r*.36,t.r+WH.pos[i+1]*t.r,z+WH.pos[i+2]*t.r);add(P,WH.nor,WH.col)}
    CARS.push({name:t.name,L:t.L,W:t.W,belt:t.belt,roof:t.roof,r:t.r,share:t.share,liv:t.liv,pos,nor,col,tint:Uint8Array.from(tint),dF,dR,bn:bn+X.pos.length/3,wp,fixed:t.liv&&t.liv!=='del'?[.9,.9,.87]:null})}}
function carDeform(c){const T=CARS[c.type],a=c.mesh.geometry.attributes.position,A=a.array;for(let i=0;i<T.bn*3;i++)A[i]=T.pos[i]+T.dF[i]*c.df+T.dR[i]*c.dr;a.needsUpdate=true}   // the body folds where it was hit
function carDetach(c){ // lift one car out of the street's shared mesh so that it can move: its own body, and four wheels that turn
  if(c.mesh)return;const T=CARS[c.type],g=new THREE.BufferGeometry(),col=new Float32Array(T.bn*3),src=c.tile.carMesh.geometry,pa=src.attributes.position,ca=src.attributes.color;
  for(let i=0;i<c.vn;i++){if(i<T.bn){col[i*3]=ca.array[(c.v0+i)*3];col[i*3+1]=ca.array[(c.v0+i)*3+1];col[i*3+2]=ca.array[(c.v0+i)*3+2]}pa.array[(c.v0+i)*3+1]=-90}pa.needsUpdate=true;
  g.setAttribute('position',new THREE.Float32BufferAttribute(T.pos.slice(0,T.bn*3),3));g.setAttribute('normal',new THREE.Float32BufferAttribute(T.nor.slice(0,T.bn*3),3));g.setAttribute('color',new THREE.BufferAttribute(col,3));
  const m=new THREE.Mesh(g,carMat);m.rotation.order='YXZ';m.castShadow=m.receiveShadow=true;m.userData.own=true;m.position.set(c.x,c.yo===undefined?(c.top?TOP:c.dy||0):c.yo,c.z);m.rotation.y=c.a;c.mesh=m;
  c.wh=T.wp.map(([x,z])=>{const w=new THREE.Mesh(WHG,carMat);w.rotation.order='YXZ';w.scale.set(T.r*.36,T.r,T.r);w.position.set(x,T.r,z);w.castShadow=true;m.add(w);return w});
  if(c.df||c.dr)carDeform(c);for(const p of c.parts)p.gone=true;c.parts=[];c.off=true;c.v=0;c.st=0;LM.dirty=true}
let CARS=[],carGeo,gasGeo,tableParts,chairParts,parasolParts,benchParts,binParts,tlParts,drumParts,scooterParts;
function buildProtos(){
  const prof=[[-2.1,.3],[-2.16,.72],[-1.78,.94],[-1.12,.99],[-.74,1.4],[.34,1.43],[.96,1.0],[1.92,.88],[2.16,.6],[2.1,.3]];
  const sh=new THREE.Shape(prof.map(p=>new THREE.Vector2(p[0],p[1])));
  const body=new THREE.ExtrudeGeometry(sh,{depth:1.62,bevelEnabled:true,bevelThickness:.06,bevelSize:.06,bevelSegments:2,curveSegments:1});body.translate(0,0,-.81);
  const sideG=new THREE.ExtrudeGeometry(new THREE.Shape([[-1.0,1.0],[-.7,1.33],[.3,1.36],[.82,1.0]].map(p=>new THREE.Vector2(p[0],p[1]))),{depth:1.76,bevelEnabled:false});sideG.translate(0,0,-.88);
  const windG=new THREE.ExtrudeGeometry(new THREE.Shape([[-1.17,.99],[-.77,1.415],[.37,1.445],[1.02,1.0]].map(p=>new THREE.Vector2(p[0],p[1]))),{depth:1.42,bevelEnabled:false});windG.translate(0,0,-.71);
  const R=new THREE.Matrix4().makeRotationY(-Math.PI/2),wh=new THREE.CylinderGeometry(.33,.33,.24,14);wh.rotateZ(Math.PI/2);
  const glass=[.012,.016,.02],tyre=[.012,.012,.012];
  if(!CARS.length){// name, length, width, waistline, roof, boot deck, rear screen run, roof run, windscreen run, wheel radius, share of the street
   const SPEC=[['microcar',2.7,1.5,.98,1.52,0,.2,1.25,.5,.28,.03],['city car',3.6,1.62,.95,1.47,.05,.4,1.5,.65,.3,.16],['hatchback',4.15,1.74,.95,1.45,.08,.55,1.55,.72,.32,.2],['saloon',4.55,1.78,.94,1.42,.78,.6,1.15,.72,.33,.12],
     ['estate',4.65,1.78,.94,1.46,.05,.5,2.15,.72,.33,.05],['coupé',4.3,1.78,.9,1.3,.72,.85,.75,.85,.33,.03],['crossover',4.45,1.84,1.08,1.67,.06,.45,1.9,.68,.37,.14],['big 4x4',4.95,1.95,1.16,1.8,.06,.5,2.2,.72,.4,.05],
     ['people carrier',4.5,1.8,1.04,1.68,.04,.35,2.3,.95,.33,.05],['small van',4.45,1.8,1.12,1.86,0,.1,2.75,.6,.34,.05],['big van',5.7,2.02,1.22,2.4,0,.08,3.9,.55,.36,.02],['pick-up',5.25,1.86,1.1,1.74,1.65,.12,1.35,.62,.38,.01],
     ['roadster',4.0,1.72,.88,1.22,.8,.5,.7,.8,.32,.01],['old saloon',4.2,1.66,.92,1.4,.7,.3,1.3,.45,.31,.02],['taxi',4.55,1.78,.94,1.42,.78,.6,1.15,.72,.33,.035],['police car',4.15,1.74,.95,1.45,.08,.55,1.55,.72,.32,0],['ambulance',5.7,2.02,1.22,2.4,0,.08,3.9,.55,.36,.006],['delivery van',4.45,1.8,1.12,1.86,0,.1,2.75,.6,.34,.03]];
   const R=new THREE.Matrix4().makeRotationY(-Math.PI/2),glass=[.012,.016,.02],tyre=[.012,.012,.012],V2=p=>new THREE.Vector2(p[0],p[1]);
   SPEC.forEach(([name,L,Wd,belt,roof,a,b,c,dd,r,share],ti)=>{const xr=-L/2,xf=L/2,x1=xr+a,x2=x1+b,x3=x2+c,x4=x3+dd,P=[[xr+.06,.3],[xr,belt*.73]];
     if(a>.2)P.push([xr+.32,belt*.95],[x1,belt]);else P.push([xr+.03,belt]);P.push([x2,roof-.03],[x3,roof],[x4,belt+.01],[xf-.24,belt-.11],[xf,belt*.62],[xf-.06,.3]);
     const body=new THREE.ExtrudeGeometry(new THREE.Shape(P.map(V2)),{depth:Wd-.14,bevelEnabled:true,bevelThickness:.06,bevelSize:.06,bevelSegments:2,curveSegments:1});body.translate(0,0,-(Wd-.14)/2);
     const van=ti===9||ti===10||ti===16||ti===17,gs=van?x3-.95:x1+.14,sideG=new THREE.ExtrudeGeometry(new THREE.Shape([[gs,belt+.02],[Math.max(gs+.05,x2+.05),roof-.08],[x3-.05,roof-.05],[x4-.16,belt+.02]].map(V2)),{depth:Wd,bevelEnabled:false});sideG.translate(0,0,-Wd/2);
     const windG=new THREE.ExtrudeGeometry(new THREE.Shape([[x1-.03,belt],[x2-.02,roof-.01],[x3+.03,roof+.015],[x4+.05,belt+.01]].map(V2)),{depth:Wd-.34,bevelEnabled:false});windG.translate(0,0,-(Wd-.34)/2);
     const wh=new THREE.CylinderGeometry(r,r,.24,12);wh.rotateZ(Math.PI/2);const wx=Wd/2-.1,zr=xr+Math.max(.62,L*.17),zf=xf-Math.max(.66,L*.18),parts=[[body,R,[1,1,1]],[windG,R,glass],[wh,TM(wx,r,zf),tyre],[wh,TM(-wx,r,zf),tyre],[wh,TM(wx,r,zr),tyre],[wh,TM(-wx,r,zr),tyre]];
     if(ti!==12)parts.push([sideG,R,glass]);const mid=(x2+x3)/2;
     if(ti===14){parts.push([UBOX,TM(0,roof+.07,mid,0,.34,.12,.16),[.9,.9,.85]]);for(const sx of[-1,1])parts.push([UBOX,TM(sx*(Wd/2-.005),belt*.72,mid+.25,0,.02,.16,1.0,0,1,1,1),[.05,.2,.6]])}                       // white, blue stripe on the doors, roof sign
     if(ti===15){for(const sx of[-1,1])parts.push([UBOX,TM(sx*(Wd/2-.005),belt*.7,0,0,.02,.24,L*.72),[.03,.12,.42]]);parts.push([UBOX,TM(0,roof+.05,mid,0,1.0,.07,.26),[.06,.06,.07]])}
     if(ti===16){for(const sx of[-1,1])parts.push([UBOX,TM(sx*(Wd/2-.005),belt*.86,-.2,0,.02,.3,L*.8),[.85,.32,.03]]);parts.push([UBOX,TM(0,roof+.05,x4-.5,0,1.3,.08,.3),[.06,.06,.07]])}
     if(ti===17)for(const sx of[-1,1])parts.push([UBOX,TM(sx*(Wd/2-.005),belt+.3,(xr+x3)/2,0,.02,.62,(x3-xr)*.8),[1,1,1]]);
     const m=mergeGeo(parts),tint=new Uint8Array(m.pos.length/3);for(let i=0;i<tint.length;i++)tint[i]=m.col[i*3]===1&&m.col[i*3+1]===1&&m.col[i*3+2]===1?1:0;
     CARS.push({name,L,W:Wd,belt,roof,share,pos:m.pos,nor:m.nor,col:m.col,tint,fixed:ti===14||ti===15||ti===16?[.9,.9,.87]:ti===17?null:null,liv:ti===14?'taxi':ti===15?'pol':ti===16?'amb':ti===17?'del':''})})}
  carGeo=toGeo(mergeGeo([[body,R,[1,1,1]],[sideG,R,glass],[windG,R,glass],[wh,TM(.8,.33,1.32),tyre],[wh,TM(-.8,.33,1.32),tyre],[wh,TM(.8,.33,-1.32),tyre],[wh,TM(-.8,.33,-1.32),tyre]]));
  const og=hex('#d9601a');
  gasGeo=toGeo(mergeGeo([[new THREE.CylinderGeometry(.155,.155,.42,14),TM(0,.27,0),og],[new THREE.SphereGeometry(.155,14,8),TM(0,.48,0,0,1,.7,1),og],[new THREE.CylinderGeometry(.16,.16,.06,14),TM(0,.03,0),og],[new THREE.TorusGeometry(.085,.014,6,14),TM(0,.62,0,0,1,1,1,Math.PI/2),[.1,.1,.1]],[new THREE.CylinderGeometry(.03,.03,.08,6),TM(0,.6,0),[.5,.45,.2]]]));
  const alu=[.55,.56,.58],wk=hex('#5b4a36'),iron=[.05,.055,.06];
  tableParts=[[new THREE.CylinderGeometry(.36,.36,.03,18),TM(0,.74,0),hex('#cfcac0')],[new THREE.CylinderGeometry(.03,.03,.72,8),TM(0,.37,0),alu],[new THREE.CylinderGeometry(.22,.24,.025,14),TM(0,.013,0),alu]];
  chairParts=[[UBOX,TM(0,.45,0,0,.42,.03,.42),wk],[UBOX,TM(0,.7,-.2,0,.42,.34,.03,-.12),wk],[UBOX,TM(.19,.225,.19,0,.03,.45,.03),alu],[UBOX,TM(-.19,.225,.19,0,.03,.45,.03),alu],[UBOX,TM(.19,.44,-.19,0,.03,.88,.03),alu],[UBOX,TM(-.19,.44,-.19,0,.03,.88,.03),alu]];
  parasolParts=[[new THREE.CylinderGeometry(.025,.025,2.5,6),TM(0,1.25,0),alu],[new THREE.ConeGeometry(1.5,.55,8,1,true),TM(0,2.5,0),[1,1,1]],[new THREE.CylinderGeometry(.28,.3,.1,10),TM(0,.05,0),[.2,.2,.2]]];
  benchParts=[[UBOX,TM(0,.45,0,0,1.7,.06,.5),wk],[UBOX,TM(0,.78,-.24,0,1.7,.42,.05,-.2),wk],[UBOX,TM(.75,.22,0,0,.07,.44,.46),iron],[UBOX,TM(-.75,.22,0,0,.07,.44,.46),iron]];
  {const whl=new THREE.CylinderGeometry(.21,.21,.1,10);whl.rotateZ(Math.PI/2);const tyre=[.012,.012,.012];   // a parked scooter
   scooterParts=[[UBOX,TM(0,.36,-.12,0,.3,.14,.95),[1,1,1]],[UBOX,TM(0,.62,-.38,0,.28,.2,.6),[.03,.03,.03]],[UBOX,TM(0,.62,.5,0,.3,.56,.1,-.25),[1,1,1]],[UBOX,TM(0,.98,.56,0,.56,.04,.05),[.05,.05,.05]],[UBOX,TM(0,1.06,.6,0,.2,.14,.03,-.3),[.3,.35,.4]],[whl,TM(0,.21,.62),tyre],[whl,TM(0,.21,-.62),tyre]]}
  binParts=[[new THREE.CylinderGeometry(.24,.2,.75,12),TM(0,.48,0),[.1,.16,.12]],[new THREE.CylinderGeometry(.26,.26,.05,12),TM(0,.88,0),[.06,.06,.06]],[new THREE.CylinderGeometry(.04,.04,.12,6),TM(0,.06,0),iron]];
  tlParts=[[new THREE.CylinderGeometry(.06,.08,3.3,8),TM(0,1.65,0),iron],[UBOX,TM(0,2.9,.14,0,.3,.9,.24),[.03,.03,.03]],[UBOX,TM(0,3.38,.14,0,.36,.05,.34),[.03,.03,.03]]];
  drumParts=[[new THREE.CylinderGeometry(.3,.3,.9,14,1,true),TM(0,.45,0),[.045,.028,.02]],[new THREE.CylinderGeometry(.3,.3,.03,14),TM(0,.02,0),[.03,.03,.03]],[new THREE.TorusGeometry(.305,.018,5,14),TM(0,.3,0,0,1,1,1,Math.PI/2),[.03,.02,.016]],[new THREE.TorusGeometry(.305,.018,5,14),TM(0,.6,0,0,1,1,1,Math.PI/2),[.03,.02,.016]],[new THREE.TorusGeometry(.3,.022,5,14),TM(0,.9,0,0,1,1,1,Math.PI/2),[.02,.015,.012]]];
  GEO.post=toGeo(mergeGeo([[new THREE.CylinderGeometry(.045,.07,3.9,8),TM(0,1.95,0),[1,1,1]],[new THREE.CylinderGeometry(.09,.11,.5,8),TM(0,.25,0),[1,1,1]],[UBOX,TM(0,4.02,0,0,.34,.05,.34),[1,1,1]],[UBOX,TM(0,4.5,0,0,.4,.06,.4),[1,1,1]],[new THREE.ConeGeometry(.2,.18,4),TM(0,4.62,0,Math.PI/4),[1,1,1]]]));
  GEO.postLo=GEO.post;
  if(PROPS){// street furniture modelled in Blender replaces the box-and-cylinder stand-ins
    const mk=a=>a.map(p=>{const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(p.p,3));g.setAttribute('normal',new THREE.Float32BufferAttribute(p.n,3));return[g,new THREE.Matrix4(),p.c]});
    benchParts=mk(PROPS.bench);chairParts=mk(PROPS.chair);tableParts=mk(PROPS.table);parasolParts=mk(PROPS.parasol);binParts=mk(PROPS.bin);GEO.post=toGeo(mergeGeo(mk(PROPS.post)))}
  GEO.heater=[[new THREE.CylinderGeometry(.2,.24,.75,10),TM(0,.375,0),[.5,.5,.52]],[new THREE.CylinderGeometry(.028,.028,1.3,6),TM(0,1.4,0),[.42,.42,.44]],[new THREE.ConeGeometry(.44,.16,12,1,true),TM(0,2.22,0),[.58,.58,.6]],[new THREE.CylinderGeometry(.09,.09,.24,8),TM(0,1.98,0),[.16,.16,.16]]];
  GEO.bulb=new THREE.BoxGeometry(.2,.3,.2);GEO.cone=new THREE.ConeGeometry(2.6,4.2,14,1,true);GEO.cone.translate(0,-2.1,0);
  GEO.em=new THREE.BoxGeometry(1,1,1);GEO.sph=new THREE.SphereGeometry(.085,8,6);
  GEO.palmT=new THREE.CylinderGeometry(.14,.24,1,7);
  const fr={pos:[],nor:[],uv:[]};for(let i=0;i<20;i++){const a=i/20*6.283+hash(i)*.4,ca=Math.cos(a),sa=Math.sin(a),droop=.5+hash(i*3)*.5;
    const up=i%2?.5:1,P0=[0,0,0],P1=[ca*1.3,.85*up,sa*1.3],P2=[ca*2.6,.75*up-droop*.5,sa*2.6],P3=[ca*3.6,-.3-droop*1.5,sa*3.6],w=.5,sx=-sa*w,sz=ca*w,strip=[[P0,0],[P1,.33],[P2,.66],[P3,1]];
    for(let k=0;k<3;k++){const [a0,v0]=strip[k],[a1,v1]=strip[k+1];
      const q=[[a0[0]-sx,a0[1],a0[2]-sz,0,v0],[a0[0]+sx,a0[1],a0[2]+sz,1,v0],[a1[0]+sx,a1[1],a1[2]+sz,1,v1],[a0[0]-sx,a0[1],a0[2]-sz,0,v0],[a1[0]+sx,a1[1],a1[2]+sz,1,v1],[a1[0]-sx,a1[1],a1[2]-sz,0,v1]];
      for(const e of q){fr.pos.push(e[0],e[1],e[2]);fr.nor.push(0,1,0);fr.uv.push(e[3],e[4])}}}
  const fg=new THREE.BufferGeometry();fg.setAttribute('position',new THREE.Float32BufferAttribute(fr.pos,3));fg.setAttribute('normal',new THREE.Float32BufferAttribute(fr.nor,3));fg.setAttribute('uv',new THREE.Float32BufferAttribute(fr.uv,2));GEO.frond=fg;
  const pg=new THREE.PlaneGeometry(1,1);pg.rotateX(-Math.PI/2);pg.setAttribute('color',new THREE.Float32BufferAttribute(new Float32Array(12).fill(1),3));GEO.paper=pg;GEO.sack=new THREE.SphereGeometry(.27,8,6);GEO.plate=new THREE.CylinderGeometry(.11,.1,.014,8);GEO.glass=new THREE.CylinderGeometry(.03,.024,.1,6);GEO.bottle=new THREE.CylinderGeometry(.028,.034,.22,6);
}

/* ---------- static world ---------- */
let TREE=null,PROPS=null;
let farolaG=null;
function buildStatic(){
  TX.pav.repeat.set(4600/2,3600/2);TX.pavN.repeat.copy(TX.pav.repeat);
  {const S=HG.s,nx=HG.nx||2,nz=HG.nz||2,X=i=>i<0?-2300:i>=nx?2300:HG.x0+i*S,Zz=j=>j<0?-1800:j>=nz?1800:HG.z0+j*S,chunk=(i0,i1,j0,j1)=>{const w=i1-i0+1,p=[],n=[],u=[],ix=[];
      for(let j=j0;j<=j1;j++)for(let i=i0;i<=i1;i++){const x=X(i),z=Zz(j);p.push(x,0,z);n.push(0,1,0);u.push((x+2300)/4600,(1800-z)/3600)}
      for(let j=0;j<j1-j0;j++)for(let i=0;i<w-1;i++){const a=j*w+i;ix.push(a,a+w+1,a+1,a,a+w,a+w+1)}   // both triangles share the corner nearest the north-west and the one opposite
      const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(p,3));g.setAttribute('normal',new THREE.Float32BufferAttribute(n,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(u,2));g.setIndex(ix);
      const m=new THREE.Mesh(g,groundMat);m.receiveShadow=true;m.matrixAutoUpdate=false;scene.add(m);RHIDE.push(m)};
    for(let j=-1;j<nz;j+=61)for(let i=-1;i<nx;i+=68)chunk(i,Math.min(nx,i+68),j,Math.min(nz,j+61))}
  const A={p:[],u:[]},Pd={p:[],u:[]},Pz={p:[],u:[]},F={p:[],c:[]};const line=hex('#b9b5a8'),kerb=hex('#77746e');
  let bore=null;const gf=(x,z)=>bore?inBoreY(bore,x,z)+H(x,z):ground(x,z);const quad=(o,ax,az,bx,bz,w,y,c,sc)=>{const ex=bx-ax,ez=bz-az,L=Math.hypot(ex,ez);if(L<.01)return;const ux=ex/L,uz=ez/L,px=-uz*w/2,pz=ux*w/2;
    ax-=ux*w*.3;az-=uz*w*.3;bx+=ux*w*.3;bz+=uz*w*.3;const fine=lvf(ax,az)||lvf(bx,bz)?1.2:3,n=Math.ceil((L+w*.6)/fine),m0=w>2?Math.ceil(w/fine):1,v=[],pt=(t,k)=>[ax+(bx-ax)*t+px*k,az+(bz-az)*t+pz*k];   // cut into pieces, 3 m at the smallest, but only where the ground bends (finer beside a passage)
    let m=1;for(let i=0;i<=n&&m<m0;i++){const A=pt(i/n,-1),B=pt(i/n,1),h0=gf(...A),h1=gf(...B);for(const k of[-.5,0,.5])if(Math.abs(gf(...pt(i/n,k))-h0-(h1-h0)*(k+1)/2)>.012){m=m0;break}}
    const cuts=[0];for(let i=0;i<n;){let e=i+1;grow:while(e<n){for(const k of[-1,0,1]){const h0=gf(...pt(i/n,k)),h1=gf(...pt((e+1)/n,k));for(let q=i+.5;q<e+1;q+=.5)if(Math.abs(gf(...pt(q/n,k))-h0-(h1-h0)*(q-i)/(e+1-i))>.012)break grow}e++}cuts.push(i=e)}
    const at=(i,j)=>pt(cuts[i]/n,1-2*j/m);
    for(let i=0;i+1<cuts.length;i++)for(let j=0;j<m;j++)if(!(!bore&&hangs([at(i,j),at(i+1,j),at(i+1,j+1),at(i,j+1)])))v.push(at(i,j),at(i+1,j),at(i+1,j+1),at(i,j),at(i+1,j+1),at(i,j+1));
    for(const q of v){o.p.push(q[0],bore?y+inBoreY(bore,q[0],q[1]):y+onHill(q[0],q[1]),q[1]);if(c)o.c.push(c[0],c[1],c[2]);else o.u.push(q[0]/sc,q[1]/sc)}};
  for(const s of roadSegs){bore=boreOf(s);if(s[5]>0){quad(F,s[0],s[1],s[2],s[3],s[5]+.5,.045,kerb);quad(A,s[0],s[1],s[2],s[3],s[5],.07,null,3);
      const L=Math.hypot(s[2]-s[0],s[3]-s[1]);if(s[5]>=7&&L>6){const ux=(s[2]-s[0])/L,uz=(s[3]-s[1])/L;for(let d=1;d+2<L;d+=6)quad(F,s[0]+ux*d,s[1]+uz*d,s[0]+ux*(d+2),s[1]+uz*(d+2),.13,.09,line)}}
    else{const sq=/^(Plaza|Plazuela|Castillo)/.test(W.names[s[4]]||'');quad(sq?Pz:Pd,s[0],s[1],s[2],s[3],s[4]===LARIOS?9:3.4,.03,null,sq?2:3)}}
  const poly=(arr,y,c,o,fl)=>{const con=[];for(let i=0;i<arr.length;i+=2)con.push(new THREE.Vector2(arr[i],arr[i+1]));
    for(const f0 of THREE.ShapeUtils.triangulateShape(con,[])){const A=con[f0[0]],B=con[f0[1]],C=con[f0[2]],f=((B.y-A.y)*(C.x-A.x)-(B.x-A.x)*(C.y-A.y))<0?[f0[0],f0[2],f0[1]]:f0;   // every triangle faces up
      const put=(a,b,d,k)=>{const l=[Math.hypot(a[0]-b[0],a[1]-b[1]),Math.hypot(b[0]-d[0],b[1]-d[1]),Math.hypot(d[0]-a[0],d[1]-a[1])],i=l.indexOf(Math.max(...l));
        const bend=()=>{for(const [p,q] of[[a,b],[b,d],[d,a],[a,[(b[0]+d[0])/2,(b[1]+d[1])/2]]]){const h0=ground(...p),h1=ground(...q),n=Math.ceil(Math.hypot(q[0]-p[0],q[1]-p[1])/3);for(let e=1;e<n;e++)if(Math.abs(ground(p[0]+(q[0]-p[0])*e/n,p[1]+(q[1]-p[1])*e/n)-h0-(h1-h0)*e/n)>.015)return true}return false};
        if(l[i]>5&&k<16&&fl===undefined&&(l[i]>30||bend())){const [p,q,r]=i===0?[a,b,d]:i===1?[b,d,a]:[d,a,b],m=[(p[0]+q[0])/2,(p[1]+q[1])/2];put(p,m,r,k+1);put(m,q,r,k+1);return}
        if(hangs([a,b,d]))return;for(const v of[a,b,d]){o.p.push(v[0],fl===undefined?y+onHill(v[0],v[1]):y+fl-H(v[0],v[1]),v[1]);if(c)o.c.push(c[0],c[1],c[2]);else o.u.push(v[0]/18,v[1]/18)}};put(...f.map(vi=>[con[vi].x,con[vi].y]),0)}};
  const Gr={p:[],u:[]};for(const p of W.p)poly(p,.05,null,Gr);TX.grass.repeat.set(8,8);TX.grassN.repeat.set(8,8);
  const mk=(o,mat)=>{const S=new Map();for(let i=0;i<o.p.length;i+=9){const k=Math.floor((o.p[i]+o.p[i+3]+o.p[i+6])/1500)+'_'+Math.floor((o.p[i+2]+o.p[i+5]+o.p[i+8])/1500);let q=S.get(k);if(!q)S.set(k,q={p:[],c:o.c&&[],u:o.u&&[]});for(let j=0;j<9;j++){q.p.push(o.p[i+j]);if(o.c)q.c.push(o.c[i+j])}if(o.u)for(let j=i/3*2;j<i/3*2+6;j++)q.u.push(o.u[j])}for(const q of S.values())mk1(q,mat)};   // in 500 m squares: only what is near gets drawn
  const mk1=(o,mat)=>{const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(o.p,3));if(o.c)g.setAttribute('color',new THREE.Float32BufferAttribute(o.c,3));if(o.u)g.setAttribute('uv',new THREE.Float32BufferAttribute(o.u,2));
    const N=new Float32Array(o.p.length);for(let i=1;i<N.length;i+=3)N[i]=1;g.setAttribute('normal',new THREE.BufferAttribute(N,3));const m=new THREE.Mesh(g,mat);m.receiveShadow=true;m.matrixAutoUpdate=false;scene.add(m);RHIDE.push(m);return m};
  mk(A,asphMat);mk(Pd,pedMat);mk(Pz,plazaMat);mk(F,flatMat);const grassM=lit(new THREE.MeshStandardMaterial({map:TX.grass,normalMap:TX.grassN,color:new THREE.Color(.62,1.02,.34),normalScale:new THREE.Vector2(1.3,1.3),roughness:1,polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-2,side:THREE.DoubleSide}));mk(Gr,grassM);
  const Wt={p:[],u:[]};for(const w of W.w){if(inRiver(w[0],w[1],12))continue;let h=0;for(let i=0;i<w.length;i+=2)h+=H(w[i],w[i+1])*2/w.length;poly(w,.08,null,Wt,h)}for(const w of W.sea)poly(w,.08,null,Wt,0);mk(Wt,waterMat);
  {// the cathedral's west front on Plaza del Obispo, from written descriptions: two storeys and three bays between paired columns, deep round arches, the finished north tower (84 m) and the stump of the south one
    const C={pos:[],nor:[],col:[]},PT=[],st=[.8,.73,.6],st2=[.7,.63,.5],dk=[.045,.04,.035],wd=[.2,.12,.07],pk=[.56,.36,.33],ir=[.05,.05,.055];
    const bx=(cx,cy,cz,hx,hy,hz,c)=>obox(C,cx,cy,cz,0,1,-1,0,hz,hx,hy,c||st),cyl=(x,y,z,r,h,c,n=10,r2)=>PT.push([new THREE.CylinderGeometry(r2===undefined?r:r2,r,h,n),TM(x,y,z),c||st]);
    const arch=(x,y,z,r,c)=>PT.push([new THREE.CircleGeometry(r,14,0,Math.PI),TM(x,y,z,-Math.PI/2),c]),FX=-409;
    bx(FX-4.5,.25,-120,4.5,.25,15);bx(FX-4,.6,-120,4,.12,14.4);bx(FX-3.6,.85,-120,3.6,.12,13.9);
    for(let z=-133.5;z<=-106.4;z+=3)bx(FX-8.6,1.3,z,.22,.8,.22,st2);for(let z=-133.5;z<-106.6;z+=.5)bx(FX-8.6,1.25,z+.25,.03,.7,.03,ir);bx(FX-8.6,1.95,-120,.04,.04,13.6,ir);
    for(const [lv,y0,H] of[[0,1,16],[1,18.6,13]]){
      for(const z of[-126.6,-120,-113.4]){const r=lv?1.7:2.2,hh=lv?7.2:9.5;bx(FX-.05,y0+hh/2,z,.3,hh/2,r,dk);arch(FX-.36,y0+hh,z,r,dk);
        PT.push([new THREE.TorusGeometry(r+.25,.28,6,14,Math.PI),TM(FX-.3,y0+hh,z,-Math.PI/2),st]);bx(FX-.5,y0+hh/2,z-r-.25,.3,hh/2,.28);bx(FX-.5,y0+hh/2,z+r+.25,.3,hh/2,.28);
        if(!lv){bx(FX-.4,y0+3,z,.12,3,1.5,wd);bx(FX-.5,y0+6.3,z,.1,.25,1.7,st2);PT.push([new THREE.CircleGeometry(.9,16),TM(FX-.5,y0+7.9,z,-Math.PI/2),st2])}
        else{for(let k=-3;k<=3;k++)bx(FX-.5,y0+.6,z+k*.5,.07,.6,.07,st2);bx(FX-.5,y0+1.25,z,.1,.08,1.8,st2)}}
      for(const z of[-130.2,-123.3,-116.7,-109.8])for(const o of[-.62,.62]){bx(FX-1.1,y0+1.1,z+o,.55,1.1,.5,st2);cyl(FX-1.1,y0+2.2+(H-4.2)/2,z+o,.42,H-4.2,lv?st:pk,10,.36);bx(FX-1.1,y0+H-1.7,z+o,.5,.3,.5,st2)}
      bx(FX-.9,y0+H-.9,-120,1.2,.5,11.6);bx(FX-1.2,y0+H-.25,-120,1.5,.2,11.9,st2)}
    for(let z=-131;z<=-109;z+=.6)bx(FX-1.6,32.5,z,.07,.55,.07,st2);bx(FX-1.6,33.1,-120,.12,.08,11.2,st2);bx(FX-.6,34.6,-120,.5,2.4,2.6);PT.push([new THREE.CylinderGeometry(0,3.4,2,3),TM(FX-.6,38,-120,0,.3,1,1),st2]);
    for(const z of[-130.2,-123.3,-116.7,-109.8])PT.push([new THREE.ConeGeometry(.38,1.8,6),TM(FX-1.4,33.9,z),st2]);
    const nx0=-398,nz0=-147.5,sx0=-394.5,sz0=-93,stage=(y0,y1,h)=>{bx(nx0,(y0+y1)/2,nz0,h,(y1-y0)/2,h);for(const a of[-1,1])for(const b of[-1,1])bx(nx0+a*h,(y0+y1)/2,nz0+b*h,.55,(y1-y0)/2,.55,st2);bx(nx0,y1+.3,nz0,h+.7,.3,h+.7,st2);
      for(const a of[-1,1])for(const b of[-1,1])PT.push([new THREE.ConeGeometry(.4,1.9,6),TM(nx0+a*(h+.3),y1+1.5,nz0+b*(h+.3)),st2])};
    stage(0,40,6.6);stage(40.6,52,6.3);stage(52.6,64.5,5.6);
    for(const [ax,az] of[[1,0],[-1,0],[0,1],[0,-1]]){const fx=nx0+ax*5.65,fz=nz0+az*5.65,ry=ax?(ax>0?Math.PI/2:-Math.PI/2):(az>0?0:Math.PI);
      for(const o of[-2.1,2.1]){const px=fx+az*o,pz=fz+ax*o;obox(C,px,57.6,pz,az,ax,ax,az,1.05,.06,3.4,dk);PT.push([new THREE.CircleGeometry(1.05,12,0,Math.PI),TM(px+ax*.07,61,pz+az*.07,ry),dk])}
      PT.push([new THREE.CircleGeometry(1.5,20),TM(nx0+ax*6.36,46.5,nz0+az*6.36,ry),[.85,.84,.8]]);PT.push([new THREE.RingGeometry(1.5,1.75,20),TM(nx0+ax*6.38,46.5,nz0+az*6.38,ry),dk])}
    cyl(nx0,69.4,nz0,4.5,8.6,st,8);for(let k=0;k<8;k++){const a=k*.7854+.3927;PT.push([new THREE.PlaneGeometry(1.3,4.6),TM(nx0+Math.sin(a)*4.2,69.4,nz0+Math.cos(a)*4.2,a),dk])}
    cyl(nx0,74,nz0,4.9,.5,st2,8);PT.push([new THREE.SphereGeometry(4.3,14,8,0,6.2832,0,1.5708),TM(nx0,74.2,nz0),[.42,.38,.33]]);cyl(nx0,79.6,nz0,1.1,3,st,8);PT.push([new THREE.SphereGeometry(1.2,10,6,0,6.2832,0,1.5708),TM(nx0,81.1,nz0),[.42,.38,.33]]);bx(nx0,83.2,nz0,.07,1,.07,ir);bx(nx0,83.5,nz0,.07,.07,.4,ir);
    bx(sx0,20,sz0,6.6,20,6.6);for(const a of[-1,1])for(const b of[-1,1])bx(sx0+a*6.6,20,sz0+b*6.6,.55,20,.55,st2);bx(sx0,40.3,sz0,7.3,.3,7.3,st2);bx(sx0,43,sz0,5.6,2.4,5.6);
    for(const a of[-1,1])for(const b of[-1,1])for(const o of[-.6,.6])cyl(sx0+a*5.9+(a*b>0?o:0),47.4,sz0+b*5.9+(a*b>0?0:o),.4,4.2+(a+b)*.5,st2,8);
    const mg=mergeGeo(PT);for(const k of['pos','nor','col'])for(const v of mg[k])C[k].push(v);
    const cm=new THREE.Mesh(toGeo(C),lit(boxed(new THREE.MeshStandardMaterial({vertexColors:true,roughness:.92,emissive:0x6a4c26,emissiveIntensity:.5,fog:false,side:THREE.DoubleSide}),'sand',{s:3,k:.6,b:.9}),'box'));cm.castShadow=true;scene.add(cm);levelMesh(cm,H(-416,-120))}
  {const n0=scene.children.length;// Roman theatre (1st century BC) at the foot of the Alcazaba: the half-circle of stepped seating cut into the hill, the marble orchestra, the stage in front
    const sm=TX.stone;
    const stM=lit(new THREE.MeshStandardMaterial({map:sm,normalMap:TX.stoneN,normalScale:new THREE.Vector2(1.4,1.4),roughness:.95,emissive:0xa87c50,emissiveMap:sm,emissiveIntensity:1,side:THREE.DoubleSide}));
    const uvs=(ge,su,sv)=>{const u=ge.attributes.uv;for(let i=0;i<u.count;i++)u.setXY(i,u.getX(i)*su,u.getY(i)*sv);return ge},add=(ge,mat,x,y,z,ry)=>{const m=new THREE.Mesh(ge,mat);m.position.set(x,y,z);if(ry)m.rotation.y=ry;m.castShadow=m.receiveShadow=true;scene.add(m);return m};
    const cx=-126,cz=-245;
    for(let i=12;i>=0;i--){const r=9+i*1.5,hh=.5+i*.46;add(uvs(new THREE.CylinderGeometry(r,r,hh,36,1,false,0,Math.PI),r*1.05,Math.max(1,hh/1.5)),stM,cx,hh/2,cz)}
    add(uvs(new THREE.CylinderGeometry(28.6,28.6,7.6,36,1,true,0,Math.PI),30,2.5),stM,cx,3.8,cz);
    add(new THREE.CylinderGeometry(9,9,.12,28,1,false,0,Math.PI),lit(new THREE.MeshStandardMaterial({map:TX.ped,color:0xd9d2c4,roughness:.4})),cx,.07,cz);
    for(const a of[.52,1.05,1.57,2.09,2.62]){const g2=uvs(new THREE.BoxGeometry(1.1,.5,19.5),.4,6);const m=add(g2,stM,cx+Math.sin(a)*18.6,3.3,cz+Math.cos(a)*18.6,a);m.rotation.x=-.297}                     // the stairways that divide the seating into wedges
    add(uvs(new THREE.BoxGeometry(8,1.1,44),3,.5),stM,cx-5.2,.55,cz);add(new THREE.BoxGeometry(7.4,.08,43),lit(new THREE.MeshStandardMaterial({color:0x6b4a2c,roughness:.8})),cx-5.2,1.14,cz);
    for(let k=-5;k<=5;k++)add(uvs(new THREE.BoxGeometry(.5,1.3,1.6),.3,.5),stM,cx-1.05,.65,cz+k*3.9);
    for(const sz of[-1,1]){add(uvs(new THREE.BoxGeometry(11,4.6,1.2),4,1.5),stM,cx+3.5,2.3,cz+sz*22.6);add(uvs(new THREE.BoxGeometry(1.3,6.5,1.3),.5,2),stM,cx-9.6,3.25,cz+sz*22.6)}
    for(const m of scene.children.slice(n0))levelMesh(m,H(cx-3,cz))}
  let fountain=null;
  {// Plaza de la Constitución: the Renaissance marble fountain, and December's tree of lights
    const mb=lit(new THREE.MeshStandardMaterial({map:TX.ped,color:0x8f8a80,roughness:.62})),fw=new THREE.MeshStandardMaterial({color:0x0a222b,roughness:.3,normalMap:TX.waterN,normalScale:new THREE.Vector2(.5,.5),envMapIntensity:.6}),P2=a=>a.map(([r,y])=>new THREE.Vector2(r,y));fountain=(fx,fz)=>{const put2=(ge,mat,y)=>{const m=new THREE.Mesh(ge,mat);m.position.set(fx,y||0,fz);m.castShadow=m.receiveShadow=true;scene.add(m);return m};
    put2(new THREE.LatheGeometry(P2([[0,0],[3.9,0],[3.9,.18],[3.6,.2],[3.65,.7],[3.75,.78],[3.35,.8],[3.3,.3],[0,.3]]),8),mb);put2(new THREE.CircleGeometry(3.3,8).rotateX(-Math.PI/2),fw,.66);
    put2(new THREE.LatheGeometry(P2([[.95,.3],[1,.9],[.6,1.15],[.42,1.9],[.62,2.1],[1.75,2.3],[1.85,2.48],[1.7,2.5],[.55,2.42],[.36,3.2],[.5,3.38],[1.08,3.5],[1.16,3.64],[1.02,3.66],[.32,3.6],[.22,4.3],[.36,4.42],[.2,4.6],[.26,4.95],[0,5.15]]),18),mb);
    put2(new THREE.CircleGeometry(1.68,18).rotateX(-Math.PI/2),fw,2.46);put2(new THREE.CircleGeometry(1,18).rotateX(-Math.PI/2),fw,3.63);
    for(let k=0;k<8;k++){const a=(k+.5)*.7854,b=(k+1.5)*.7854;addSeg(fx+Math.cos(a)*4.05,fz+Math.sin(a)*4.05,fx+Math.cos(b)*4.05,fz+Math.sin(b)*4.05)}
    };fountain(-550,-260);const fx=-550,fz=-260;
    const G2={pos:[],nor:[],col:[]},tx=fx+6,tz=fz+3,H=17;for(let k=0;k<18;k++){const a=k/18*6.2832,c=k%3?[1.3,1.05,.6]:[1.4,.75,.25];gbar(G2,[tx+Math.cos(a)*3.8,.4,tz+Math.sin(a)*3.8],[tx,H,tz],.035,c)}
    for(const [y,r] of[[.4,3.8],[5,2.7],[9.5,1.7],[13.5,.8]])for(let k=0;k<16;k++){const a=k/16*6.2832,b=(k+1)/16*6.2832;gbar(G2,[tx+Math.cos(a)*r,y,tz+Math.sin(a)*r],[tx+Math.cos(b)*r,y,tz+Math.sin(b)*r],.04,[1.3,1.1,.7])}
    for(let k=0;k<5;k++){const a=k*1.2566;gbar(G2,[tx+Math.cos(a)*.9,H+.9,tz],[tx-Math.cos(a)*.9,H+.9,tz],.06,[2,1.6,.6]);gbar(G2,[tx,H+.9+Math.sin(a)*.9,tz],[tx,H+.9-Math.sin(a)*.9,tz],.06,[2,1.6,.6])}
    scene.add(new THREE.Mesh(toGeo(G2),glowMat))}
  {// La Farola (1817, Joaquín María Pery): the white tapering tower, 21.6 m and 9.8 m across at the foot, rising out of the square keepers' house (15 m a side, 1853, second storey 1909–13), two set-back drums with iron-railed galleries, the iron-and-glass lantern
    const G=new THREE.Group();G.position.set(85.52,0,534.18);G.rotation.y=-.29;scene.add(G);
    const uvs=(ge,su,sv)=>{const u=ge.attributes.uv;for(let i=0;i<u.count;i++)u.setXY(i,u.getX(i)*su,u.getY(i)*sv);return ge};
    const wh=lit(new THREE.MeshStandardMaterial({color:0xd4d0c6,normalMap:TX.stoneN,normalScale:new THREE.Vector2(.5,.5),roughness:.86,emissive:0x5c584e,emissiveIntensity:.42})),
      st=lit(new THREE.MeshStandardMaterial({map:TX.stone,color:0xcfc8ba,normalMap:TX.stoneN,roughness:.9,emissive:0x3a3428,emissiveIntensity:.32})),
      zinc=lit(new THREE.MeshStandardMaterial({color:0x2c3638,roughness:.45,metalness:.65})),
      glassM=new THREE.MeshStandardMaterial({color:0x0b1116,roughness:.12,metalness:.35,envMapIntensity:1.1});
    const add=(ge,mat,x,y,z)=>{const m=new THREE.Mesh(ge,mat);m.position.set(x||0,y||0,z||0);m.castShadow=m.receiveShadow=true;G.add(m);return m};
    const lathe=(pts,mat,seg)=>{const ys=pts.map(p=>p[1]),h=Math.max(...ys)-Math.min(...ys),r=Math.max(...pts.map(p=>p[0]));return add(uvs(new THREE.LatheGeometry(pts.map(p=>new THREE.Vector2(p[0],p[1])),seg||44),Math.max(1,Math.round(r*6.28/3)),Math.max(.25,h/3)),mat)};
    const S=7,H1=4.25,H2=8,D=[],GL=[],stc=[.6,.56,.48],irn=[.05,.055,.06],wood=[.1,.2,.17];
    add(uvs(new THREE.BoxGeometry(14,H2,14),4.7,2.7),wh,0,H2/2,0);add(uvs(new THREE.BoxGeometry(15.4,.16,15.4),5,.06),st,0,.08,0);
    add(uvs(new THREE.BoxGeometry(14.18,.95,14.18),4.7,.32),st,0,.47,0);add(uvs(new THREE.BoxGeometry(14.22,.24,14.22),4.7,.1),st,0,H1,0);
    add(uvs(new THREE.BoxGeometry(14.3,.14,14.3),4.7,.06),st,0,H2-.24,0);add(uvs(new THREE.BoxGeometry(14.56,.2,14.56),4.7,.08),st,0,H2-.07,0);
    for(const [x,z,w,d2] of[[0,S-.15,14,.3],[0,-S+.15,14,.3],[S-.15,0,.3,13.4],[-S+.15,0,.3,13.4]]){add(uvs(new THREE.BoxGeometry(w,.85,d2),Math.max(w,d2)/3,.3),wh,x,H2+.45,z);add(new THREE.BoxGeometry(w+.12,.1,d2+.12),st,x,H2+.92,z)}
    for(const sx of[-1,1])for(const sz of[-1,1]){const cx=sx*(S-.2),cz=sz*(S-.2);add(new THREE.BoxGeometry(.6,1.25,.6),st,cx,H2+.62,cz);add(new THREE.BoxGeometry(.74,.1,.74),st,cx,H2+1.3,cz);add(new THREE.SphereGeometry(.27,12,8),st,cx,H2+1.6,cz);
      for(let k=0;k<16;k++){const y=1.2+k*.43;if(Math.abs(y-H1)<.3||y>H2-.5)continue;const a=k%2?.78:.5,b=k%2?.5:.78;D.push([UBOX,TM(sx*(S-a/2),y,sz*(S+.02),0,a,.36,.07),stc],[UBOX,TM(sx*(S+.02),y,sz*(S-b/2),0,.07,.36,b),stc])}}   // corner quoins
    const arch=(w,h)=>{const s=new THREE.Shape(),r=w/2;s.moveTo(-r,0);s.lineTo(r,0);s.lineTo(r,h-r);s.absarc(0,h-r,r,0,Math.PI,false);s.lineTo(-r,0);return new THREE.ShapeGeometry(s,10)};
    const win=(f,p,y0,w,h,door)=>{const ry=f*1.5708,nx=Math.sin(ry),nz=Math.cos(ry),tx=Math.cos(ry),tz=-Math.sin(ry),at=(o,y)=>TM(tx*p+nx*(S+o),y,tz*p+nz*(S+o),ry);
      D.push([arch(w+.36,h+.2),at(.025,y0-.02),stc],[UBOX,TM(tx*p+nx*(S+.06),y0-.06,tz*p+nz*(S+.06),ry,w+.5,.1,.16),stc]);GL.push([arch(w,h),at(.04,y0),[1,1,1]]);
      if(door)D.push([UBOX,TM(tx*p+nx*(S+.05),y0+(h-w/2)/2,tz*p+nz*(S+.05),ry,w-.06,h-w/2,.03),wood],[UBOX,TM(tx*p+nx*(S+.07),y0+(h-w/2)/2,tz*p+nz*(S+.07),ry,.05,h-w/2,.03),[.04,.09,.08]]);
      else D.push([UBOX,TM(tx*p+nx*(S+.055),y0+h/2,tz*p+nz*(S+.055),ry,.06,h-.05,.03),wood],[UBOX,TM(tx*p+nx*(S+.055),y0+h-w/2,tz*p+nz*(S+.055),ry,w,.06,.03),wood],[UBOX,TM(tx*p+nx*(S+.055),y0+(h-w/2)*.5,tz*p+nz*(S+.055),ry,w,.05,.03),wood])};
    for(let f=0;f<4;f++){for(const p of[-5,-2.5,0,2.5,5]){if(p===0&&f%2===0)win(f,p,.16,1.55,3.5,true);else win(f,p,1.2,1.15,2.5);win(f,p,5.05,1.1,2.25)}
      for(const p of[-3.75,3.75]){const ry=f*1.5708;D.push([UBOX,TM(Math.cos(ry)*p+Math.sin(ry)*(S+.3),H2-.42,-Math.sin(ry)*p+Math.cos(ry)*(S+.3),ry,.13,.13,.6),irn])}}   // iron gargoyles under the cornice
    // tower
    const tr=y=>4.9-1.55*y/21.2;lathe([[4.9,0],[3.35,21.2]],wh,48);
    for(const a of[.6,3.74])for(const y of[11.2,14.6,18])D.push([UBOX,TM(Math.sin(a)*(tr(y)-.03),y,Math.cos(a)*(tr(y)-.03),a,.9,1.5,.1),stc],[UBOX,TM(Math.sin(a)*tr(y),y,Math.cos(a)*tr(y),a,.55,1.15,.1),[.02,.025,.03]]);
    lathe([[3.35,21.2],[3.5,21.28],[3.55,21.42],[3.9,21.52],[3.98,21.68],[3.95,21.76],[2.5,21.76]],st);lathe([[2.5,21.76],[2.5,24]],wh);
    lathe([[2.5,24],[2.62,24.06],[2.66,24.16],[2.95,24.24],[3,24.36],[1.95,24.36]],st);lathe([[1.95,24.36],[1.9,28.2]],wh);
    lathe([[1.9,28.2],[2.02,28.26],[2.06,28.36],[2.28,28.44],[2.32,28.56],[1.5,28.56]],st);lathe([[1.55,28.56],[1.55,28.95]],zinc,24);
    for(const a of[.6,3.74])D.push([UBOX,TM(Math.sin(a)*1.9,26.4,Math.cos(a)*1.9,a,.5,1,.1),[.02,.025,.03]],[UBOX,TM(Math.sin(a+1.57)*2.48,22.8,Math.cos(a+1.57)*2.48,a+1.57,.7,1.7,.08),wood]);
    const rail=(r,y,n)=>{for(let k=0;k<n;k++){const a=k/n*6.2832,am=(k+.5)/n*6.2832,L=2*r*Math.sin(3.1416/n)+.03;D.push([UBOX,TM(Math.cos(a)*r,y+.5,Math.sin(a)*r,0,.045,1,.045),irn]);for(const h of[.3,.62,1])D.push([UBOX,TM(Math.cos(am)*r*Math.cos(3.1416/n),y+h,Math.sin(am)*r*Math.cos(3.1416/n),-(am+1.5708),L,.035,.035),irn])}};
    rail(3.86,21.76,28);rail(2.9,24.36,22);rail(2.22,28.56,18);
    // lantern: lit glass, glazing bars, zinc dome, ball and vane
    add(new THREE.CylinderGeometry(1.5,1.5,1.95,24,1,true),new THREE.MeshStandardMaterial({color:0xfff0c4,emissive:0xffd68a,emissiveIntensity:.55,transparent:true,opacity:.3,roughness:.1,side:THREE.DoubleSide,depthWrite:false,forceSinglePass:true}),0,29.93,0);
    for(let k=0;k<12;k++){const a=k/12*6.2832;D.push([UBOX,TM(Math.cos(a)*1.51,29.93,Math.sin(a)*1.51,-a,.05,1.95,.05),irn])}
    add(new THREE.CylinderGeometry(.5,.5,1.25,14),new THREE.MeshBasicMaterial({color:new THREE.Color(2.6,2.3,1.6),fog:false}),0,29.9,0);
    lathe([[1.5,30.88],[1.74,30.92],[1.66,31.02],[1.5,31.02]],zinc,24);const dome=add(new THREE.SphereGeometry(1.6,24,10,0,6.2832,0,1.5708),zinc,0,31,0);dome.scale.y=.78;
    add(new THREE.SphereGeometry(.27,12,8),zinc,0,32.42,0);add(new THREE.CylinderGeometry(.03,.03,1.3,6),zinc,0,33.2,0);D.push([UBOX,TM(.2,33.35,0,0,.8,.14,.02),irn]);
    const dm=new THREE.Mesh(toGeo(mergeGeo(D)),lit(boxed(new THREE.MeshStandardMaterial({vertexColors:true,roughness:.7,metalness:.1}),'conc',{s:2.2,k:.7,b:.5}),'box'));dm.castShadow=true;G.add(dm);G.add(new THREE.Mesh(toGeo(mergeGeo(GL)),glassM));
    // the turning light: three flashes and one, as the real group goes
    farolaG=new THREE.Group();farolaG.position.set(0,29.9,0);G.add(farolaG);const bg=new THREE.ConeGeometry(7,260,14,1,true);bg.rotateX(1.5708);bg.translate(0,0,-130);
    const bm=new THREE.MeshBasicMaterial({color:0xfff0c8,transparent:true,opacity:.035,blending:THREE.AdditiveBlending,depthWrite:false,side:THREE.DoubleSide,forceSinglePass:true,fog:false});
    for(const a of[0,.6,1.2,3.6]){const m=new THREE.Mesh(bg,bm);m.rotation.y=a;m.renderOrder=4;farolaG.add(m)}}
  {// The harbour: big motor yachts moored stern-to along Muelle Uno and alongside Muelle Dos, and a cruise ship on the Levante breakwater past the lighthouse
    const G={pos:[],nor:[],col:[]},GW={pos:[],nor:[],col:[]};
    const Q=(o,a,b,c,d,col)=>{const ux=b[0]-a[0],uy=b[1]-a[1],uz=b[2]-a[2],vx=d[0]-a[0],vy=d[1]-a[1],vz=d[2]-a[2];let nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx;const l=Math.hypot(nx,ny,nz)||1;nx/=l;ny/=l;nz/=l;for(const p of[a,b,c,a,c,d]){o.pos.push(p[0],p[1],p[2]);o.nor.push(nx,ny,nz);o.col.push(col[0],col[1],col[2])}};
    const box=(o,T,cx,cy,cz,sx,sy,sz,c)=>{const x0=cx-sx/2,x1=cx+sx/2,y0=cy-sy/2,y1=cy+sy/2,z0=cz-sz/2,z1=cz+sz/2;Q(o,T(x0,y0,z0),T(x1,y0,z0),T(x1,y1,z0),T(x0,y1,z0),c);Q(o,T(x0,y0,z1),T(x1,y0,z1),T(x1,y1,z1),T(x0,y1,z1),c);Q(o,T(x0,y0,z0),T(x0,y0,z1),T(x0,y1,z1),T(x0,y1,z0),c);Q(o,T(x1,y0,z0),T(x1,y0,z1),T(x1,y1,z1),T(x1,y1,z0),c);Q(o,T(x0,y1,z0),T(x1,y1,z0),T(x1,y1,z1),T(x0,y1,z1),c)};
    const yacht=(ox,oz,yaw,L,B,decks,hc,lit2,id)=>{const sn=Math.sin(yaw),cs=Math.cos(yaw),T=(x,y,z)=>[ox+x*cs+z*sn,y,oz-x*sn+z*cs],N=12,wh=[.8,.8,.78],teak=[.4,.28,.17];
      const hw=t=>B/2*(t<.3?.8+.2*Math.sin(t/.3*1.5708):Math.pow(Math.max(0,Math.cos((t-.3)/.7*1.5708)),.65)),F=t=>L*.062*(1+.5*t*t),w0=hw(0);
      for(let i=0;i<N;i++){const t0=i/N,t1=(i+1)/N,a=hw(t0),b=hw(t1);for(const s of[-1,1]){Q(G,T(s*a*.86,-.3,t0*L),T(s*b*.86,-.3,t1*L),T(s*b,F(t1),t1*L),T(s*a,F(t0),t0*L),hc);Q(G,T(s*a,F(t0),t0*L),T(s*b,F(t1),t1*L),T(s*b,F(t1)+.55,t1*L),T(s*a,F(t0)+.55,t0*L),wh)}
        Q(G,T(-a,F(t0),t0*L),T(a,F(t0),t0*L),T(b,F(t1),t1*L),T(-b,F(t1),t1*L),t0<.2?teak:wh)}
      Q(G,T(-w0*.86,-.3,0),T(w0*.86,-.3,0),T(w0,F(0)+.55,0),T(-w0,F(0)+.55,0),hc);box(G,T,0,.4,-L*.025,w0*1.6,.14,L*.05,teak);box(G,T,w0*.4,.6,-L*.05-1.9,.7,.08,3.8,teak);
      let y=F(.3),z0=L*.2,z1=L*.72,w=B/2*.78;const dh=Math.max(2.1,L*.046);
      for(let k=0;k<decks;k++){const zm=z1-(z1-z0)*.22,wf=w*.5,on=lit2&&(k+id)%2===0,gc=on?[.74,.52,.25]:[.02,.026,.034],o=[[-w,z0],[w,z0],[w,zm],[wf,z1],[-wf,z1],[-w,zm]],e=1.07,ov=dh*.55,r=[[-w*e,z0-ov],[w*e,z0-ov],[w*e,zm],[wf*e,z1+dh*.3],[-wf*e,z1+dh*.3],[-w*e,zm]];
        for(let i=0;i<6;i++){const a=o[i],b=o[(i+1)%6];Q(G,T(a[0],y,a[1]),T(b[0],y,b[1]),T(b[0],y+dh*.3,b[1]),T(a[0],y+dh*.3,a[1]),wh);Q(G,T(a[0],y+dh*.3,a[1]),T(b[0],y+dh*.3,b[1]),T(b[0],y+dh*.86,b[1]),T(a[0],y+dh*.86,a[1]),wh);{const sl=Math.hypot(b[0]-a[0],b[1]-a[1])||1,np=Math.max(1,Math.round(sl/2.3));for(const e of[-.05,.05]){const ex=(b[1]-a[1])/sl*e,ez=-(b[0]-a[0])/sl*e;for(let j=0;j<np;j++){const f0=(j+.08)/np,f1=(j+.92)/np,x0=a[0]+(b[0]-a[0])*f0+ex,z0q=a[1]+(b[1]-a[1])*f0+ez,x1=a[0]+(b[0]-a[0])*f1+ex,z1q=a[1]+(b[1]-a[1])*f1+ez;Q(GW,T(x0,y+dh*.36,z0q),T(x1,y+dh*.36,z1q),T(x1,y+dh*.82,z1q),T(x0,y+dh*.82,z0q),gc)}}}Q(G,T(a[0],y+dh*.86,a[1]),T(b[0],y+dh*.86,b[1]),T(b[0],y+dh,b[1]),T(a[0],y+dh,a[1]),wh)}
        for(const yy of[y+dh,y+dh+.25]){Q(G,T(r[0][0],yy,r[0][1]),T(r[1][0],yy,r[1][1]),T(r[2][0],yy,r[2][1]),T(r[5][0],yy,r[5][1]),wh);Q(G,T(r[5][0],yy,r[5][1]),T(r[2][0],yy,r[2][1]),T(r[3][0],yy,r[3][1]),T(r[4][0],yy,r[4][1]),wh)}
        for(let i=0;i<6;i++){const a=r[i],b=r[(i+1)%6];Q(G,T(a[0],y+dh,a[1]),T(b[0],y+dh,b[1]),T(b[0],y+dh+.25,b[1]),T(a[0],y+dh+.25,a[1]),wh)}
        y+=dh+.25;const ln=z1-z0;z0+=ln*.16;z1-=ln*.2;w*=.84}
      const zc=(z0+z1)/2;box(G,T,0,y+dh*.3,zc,w*2.1,dh*.16,L*.03,wh);for(const s of[-1,1])box(G,T,s*w*.95,y+dh*.15,zc,.25,dh*.3,L*.03,wh);box(G,T,0,y+dh*.3+L*.04,zc,.14,L*.08,.14,wh);
      for(const s of[-1,1])box(G,T,s*w*.5,y+dh*.3+.5,zc,.9,.8,.9,wh);box(GW,T,0,y+dh*.3+L*.08+.1,zc,.2,.2,.2,[2,2,1.8]);
      if(lit2&&id%2===0)Q(GW,T(-w0*1.5,.12,-L*.05-5),T(w0*1.5,.12,-L*.05-5),T(w0*1.1,.12,-L*.05),T(-w0*1.1,.12,-L*.05),[.012,.05,.17])};   // underwater lights at the stern
    const hull=h=>h<.58?[.8,.8,.78]:h<.84?[.035,.06,.12]:[.3,.32,.34];let id=0;
    {const E0=[202,149],E1=[-11,572],len=Math.hypot(E1[0]-E0[0],E1[1]-E0[1]),ux=(E1[0]-E0[0])/len,uz=(E1[1]-E0[1])/len,nx=uz*-1,nz=ux,yaw=Math.atan2(-uz,ux);   // water lies to the west of the quay
      const wx=-uz<0?-uz:uz,wz=-uz<0?ux:-ux;let s=12;while(s<len-22){const h=hash(id*7.31+1.7),L=h>.9?rnd(66,84):rnd(27,58),B=clamp(L*.2,6.2,13),slot=B+3.4;if(hash(id*3.3)<.1){s+=9}
        yacht(E0[0]+ux*(s+slot/2)+wx*(3.6+L*.07),E0[1]+uz*(s+slot/2)+wz*(3.6+L*.07),Math.atan2(wx,wz),L,B,L>60?4:L>40?3:2,hull(hash(id*5.1+.3)),hash(id*2.9)<.65,id);s+=slot;id++}}
    {const E0=[-250,198],E1=[140,66],len=Math.hypot(E1[0]-E0[0],E1[1]-E0[1]),ux=(E1[0]-E0[0])/len,uz=(E1[1]-E0[1])/len,wx=-uz,wz=ux;let s=20;   // Muelle Dos: alongside
      while(s<len-70){const L=rnd(34,60),B=clamp(L*.2,7,12);yacht(E0[0]+ux*s+wx*(B/2+3),E0[1]+uz*s+wz*(B/2+3),Math.atan2(ux,uz),L,B,L>46?3:2,hull(hash(id*5.1+.3)),hash(id*2.9)<.6,id);s+=L+rnd(10,26);id++}}
    const ym=new THREE.Mesh(toGeo(G),lit(new THREE.MeshStandardMaterial({vertexColors:true,roughness:.32,metalness:.1,side:THREE.DoubleSide,emissive:0x22252a})));ym.castShadow=true;scene.add(ym);
    scene.add(new THREE.Mesh(toGeo(GW),new THREE.MeshBasicMaterial({vertexColors:true,side:THREE.DoubleSide})));
    // the cruise ship
    const C=new THREE.Group();C.position.set(8,0,628);C.rotation.y=.2;scene.add(C);const L=285,B=37,N=26,hw=t=>B/2*(t<.06?.86+.14*t/.06:t<.74?1:Math.pow(Math.max(0,Math.cos((t-.74)/.26*1.5708)),.7));
    const mkc=(lit3)=>{const c=document.createElement('canvas');c.width=256;c.height=144;const x=c.getContext('2d');x.fillStyle=lit3?'#000':'#d9dadb';x.fillRect(0,0,256,144);for(let r=0;r<9;r++)for(let k=0;k<32;k++){const on=hash(r*17.3+k*3.71)<.62;if(lit3){if(on){x.fillStyle=hash(r+k*9.1)<.8?'#ffd9a0':'#cfe6ff';x.fillRect(k*8+1.5,r*16+4,5,7)}}else{x.fillStyle='#b9bcc0';x.fillRect(k*8,r*16+12,8,4);x.fillStyle=on?'#6b5a40':'#10161d';x.fillRect(k*8+1.5,r*16+4,5,7)}}
      const t=new THREE.CanvasTexture(c);t.wrapS=t.wrapT=THREE.RepeatWrapping;t.anisotropy=8;if(!lit3)t.colorSpace=THREE.SRGBColorSpace;return t};
    const cab=lit(new THREE.MeshStandardMaterial({map:mkc(false),emissiveMap:mkc(true),emissive:0xffffff,emissiveIntensity:.7,roughness:.6,side:THREE.DoubleSide})),whM=lit(new THREE.MeshStandardMaterial({color:0xd4d6d8,roughness:.5,side:THREE.DoubleSide,emissive:0x30343a,emissiveIntensity:.5})),navy=lit(new THREE.MeshStandardMaterial({color:0x0c1c3a,roughness:.5,side:THREE.DoubleSide}));
    const strip=(k0,k1,t0,t1,y0,y1,v0,v1,mat,rep)=>{const p=[],u=[],n=[];const out=[];for(let i=0;i<=N;i++){const t=t0+(t1-t0)*i/N;out.push([hw(t)*k0(t),t*L,hw(t)*k1(t)])}const ring=[];for(const o of out)ring.push([o[0],o[1],o[2]]);for(let i=N;i>=0;i--)ring.push([-out[i][0],out[i][1],-out[i][2]]);ring.push(ring[0]);let acc=0;
      for(let i=0;i<ring.length-1;i++){const a=ring[i],b=ring[i+1],dl=Math.hypot(b[0]-a[0],b[1]-a[1]),ua=acc/rep,ub=(acc+dl)/rep;acc+=dl;p.push(a[0],y0,a[1],b[0],y0,b[1],b[2],y1,b[1],a[0],y0,a[1],b[2],y1,b[1],a[2],y1,a[1]);u.push(ua,v0,ub,v0,ub,v1,ua,v0,ub,v1,ua,v1)}
      const ge=new THREE.BufferGeometry();ge.setAttribute('position',new THREE.Float32BufferAttribute(p,3));ge.setAttribute('uv',new THREE.Float32BufferAttribute(u,2));ge.computeVertexNormals();const m=new THREE.Mesh(ge,mat);C.add(m);return m};
    const deck=(t0,t1,k,y,mat)=>{const s=new THREE.Shape();for(let i=0;i<=N;i++){const t=t0+(t1-t0)*i/N;s[i?'lineTo':'moveTo'](hw(t)*k,t*L)}for(let i=N;i>=0;i--){const t=t0+(t1-t0)*i/N;s.lineTo(-hw(t)*k,t*L)}const ge=new THREE.ShapeGeometry(s);ge.rotateX(1.5708);const m=new THREE.Mesh(ge,mat);m.position.y=y;C.add(m)};
    const one=()=>1;strip(()=>.9,one,0,1,-.5,7,0,0,navy,96);strip(one,one,0,1,7,10.5,0,0,whM,96);strip(one,one,0,1,10.5,17,0,2/9,cab,96);deck(0,1,1,17,whM);
    strip(()=>.97,()=>.97,.05,.86,17,43,0,1,cab,96);deck(.05,.86,.97,43,whM);strip(()=>.8,()=>.8,.72,.84,43,46.5,0,0,navy,96);deck(.72,.84,.8,46.5,whM);
    const cb=(x,y,z,sx,sy,sz,mat,rx)=>{const m=new THREE.Mesh(new THREE.BoxGeometry(sx,sy,sz),mat);m.position.set(x,y,z);if(rx)m.rotation.x=rx;C.add(m);return m};
    cb(0,49.5,L*.3,11,11,16,navy,.22);cb(0,55.2,L*.3-1.2,9,1,13,whM,.22);cb(0,46,L*.6,3,6,3,whM);cb(0,50,L*.6,.4,8,.4,whM);cb(0,44.5,L*.45,B*.5,3,40,whM);
    const orange=new THREE.MeshStandardMaterial({color:0xd9661c,roughness:.6,emissive:0x331400});for(let k=0;k<11;k++)for(const s of[-1,1])cb(s*(B/2+.6),19.2,L*(.2+k*.05),2.6,2.8,9.5,orange);
    cb(B/2+13,8.5,L*.2,26,2.6,3,whM);cb(B/2+13,6.4,L*.2,1,12,1,navy)}   // the gangway to the terminal
  const spots=[];
  for(const p of W.p){let x0=1e9,x1=-1e9,z0=1e9,z1=-1e9,a=0;const k=p.length/2;
    for(let i=0;i<k;i++){const X=p[i*2],Z=p[i*2+1],j=(i+1)%k;a+=X*p[j*2+1]-p[j*2]*Z;x0=Math.min(x0,X);x1=Math.max(x1,X);z0=Math.min(z0,Z);z1=Math.max(z1,Z)}
    if(p.real)continue;const want=Math.min(TOUCH?34:110,Math.ceil(Math.abs(a)/2/(TOUCH?120:55)));let got=0;
    for(let t=0;t<want*6&&got<want;t++){const X=rnd(x0,x1),Z=rnd(z0,z1);let ins=false;
      for(let i=0,j=k-1;i<k;j=i++){const xi=p[i*2],zi=p[i*2+1],xj=p[j*2],zj=p[j*2+1];if((zi>Z)!==(zj>Z)&&X<(xj-xi)*(Z-zi)/(zj-zi)+xi)ins=!ins}
      if(ins&&spots.length<(TOUCH?700:2400)){spots.push([X,Z]);got++}}}
  const palms=spots.filter((s,i)=>i%3===0),leafy=spots.filter((s,i)=>i%3!==0),d=new THREE.Object3D(),col=new THREE.Color();
  {const AL=W.names.indexOf('Alameda Principal');for(const s of roadSegs){if(s[4]!==AL)continue;const L=Math.hypot(s[2]-s[0],s[3]-s[1]),ux=(s[2]-s[0])/L,uz=(s[3]-s[1])/L,w=Math.max(s[5],6);for(let dd=6;dd<L;dd+=15)for(const sd of[-1,1]){const x=s[0]+ux*dd-uz*sd*(w/2+1.6),z=s[1]+uz*dd+ux*sd*(w/2+1.6);if(!inBuilding(x,z)&&!nearStop(x,z,1.5)&&!nearRack(x,z,.6))leafy.push([x,z,2.1])}}}
  {// Parque de Málaga: laid out on land won from the sea, a strip of dense subtropical planting between the Paseo del Parque carriageway and Paseo de los Curas — planes lining the road, tall fan palms, ficus, shrubs, lawns between the walks, fountains
    const PK=W.names.indexOf('Paseo del Parque'),PG={p:[],u:[]},near=[],step=TOUCH?9:6;
    for(const s of roadSegs)if(Math.min(s[0],s[2])<340&&Math.max(s[0],s[2])>-430&&Math.min(s[1],s[3])<210&&Math.max(s[1],s[3])>-160)near.push(s);
    const clear=(x,z,own)=>{let r=0;for(const s of near){const ex=s[2]-s[0],ez=s[3]-s[1],l2=ex*ex+ez*ez||1,t=clamp(((x-s[0])*ex+(z-s[1])*ez)/l2,0,1),dx=x-s[0]-ex*t,dz=z-s[1]-ez*t,m=s[5]>0?s[5]/2+1.4:1.8;if(dx*dx+dz*dz<m*m){if(s[5]>0&&s!==own)return 2;r=1}}return r||(inBuilding(x,z)?1:0)};
    const up=(a,b,c)=>{const f=((b[1]-a[1])*(c[0]-a[0])-(b[0]-a[0])*(c[1]-a[1]))<0?[a,c,b]:[a,b,c];for(const q of f){PG.p.push(q[0],.07,q[1]);PG.u.push(q[0]/18,q[1]/18)}};
    let cells=0,fn=0;
    for(const s of roadSegs){if(s[4]!==PK||!(s[5]>0))continue;const L=Math.hypot(s[2]-s[0],s[3]-s[1]),ux=(s[2]-s[0])/L,uz=(s[3]-s[1])/L;
      for(let dd=step/2,k=0;dd<L;dd+=step,k++)for(const sd of[-1,1]){const px=-uz*sd,pz=ux*sd,maxO=pz>0?76:17;let row=0;
        for(let o=s[5]/2+2.4;o<maxO;o+=step,row++){const cx=s[0]+ux*dd+px*o,cz=s[1]+uz*dd+pz*o,c=clear(cx,cz,s);if(c===2){if(row>0)break;continue}if(c||cz>150)continue;
          const h=hash(cx*.71+cz*1.37),h2=hash(cx*2.3-cz*.9),jx=(h2-.5)*step*.5,jz=(h-.5)*step*.5;
          if(row===0){if(k%2===0)leafy.push([cx,cz,1.05+h*.25]);else palms.push([cx,cz,14+h*5]);continue}
          const hs=step/2,A=[cx-ux*hs-px*hs,cz-uz*hs-pz*hs],B=[cx+ux*hs-px*hs,cz+uz*hs-pz*hs],C=[cx+ux*hs+px*hs,cz+uz*hs+pz*hs],Dd=[cx-ux*hs+px*hs,cz-uz*hs+pz*hs];up(A,B,C);up(A,C,Dd);cells++;
          if(row===3&&pz>0&&fountain&&fn<3&&cells%41===20&&!clear(cx+3.5,cz)&&!clear(cx-3.5,cz)&&!clear(cx,cz+3.5)&&!clear(cx,cz-3.5)){fountain(cx,cz);fn++;continue}
          if(h<.36)palms.push([cx+jx,cz+jz,h2<.4?15+h2*10:0]);else if(h<.8)leafy.push([cx+jx,cz+jz,.8+h2*.6]);else leafy.push([cx+jx,cz+jz,.36+h2*.16]);
          if(!TOUCH&&h2<.45)leafy.push([cx-jx*1.6,cz-jz*1.6,.3+h*.18])}}}
    if(PG.p.length)mk(PG,grassM);
    if(PORT){for(const a of[palms,leafy])for(let i=a.length-1;i>=0;i--)if(inPort(a[i][0],a[i][1])||PORT.trees.some(t=>(t[0]-a[i][0])**2+(t[1]-a[i][1])**2<9))a.splice(i,1);   // where the real trees are known, no others
      for(const [x,z,k] of PORT.trees){const h=hash(x*1.3+z*2.9);if(k===1)palms.push([x,z,6.5+h*7]);else leafy.push([x,z,k===2?1.7+h*.5:.75+h*.5])}}}
  if(CAS)for(const a of[palms,leafy])for(let i=a.length-1;i>=0;i--){const [x,z]=a[i];if(inCas(x,z)&&(onWall(x,z,1.6)||CAS.paths.some(p=>p.some((q,k)=>k&&pd(x,z,p[k-1],q)<2.2))||CAS.outer.some(w=>w.p.some((q,k)=>k&&pd(x,z,w.p[k-1],q)<1.4))))a.splice(i,1)}
  const cg=new THREE.IcosahedronGeometry(1,2),cp=cg.attributes.position,cc=new Float32Array(cp.count*3);
  for(let i=0;i<cp.count;i++){const x=cp.getX(i),y=cp.getY(i),z=cp.getZ(i),n=.72+.5*hash(Math.round(x*5)*3.1+Math.round(y*5)*7.3+Math.round(z*5)*11.7);cp.setXYZ(i,x*n,y*n*.85,z*n);const sh=.35+.65*clamp(y*.5+.6,0,1)*n;cc[i*3]=.16*sh;cc[i*3+1]=.3*sh;cc[i*3+2]=.1*sh}
  cg.setAttribute('color',new THREE.BufferAttribute(cc,3));cg.computeVertexNormals();
  let tg=null,lg=null,lmat=null;
  if(TREE){const F3=(a,n)=>new THREE.Float32BufferAttribute(a,n);tg=new THREE.BufferGeometry();lg=new THREE.BufferGeometry();tg.setAttribute('position',F3(TREE.t.p,3));tg.setAttribute('normal',F3(TREE.t.n,3));tg.setIndex(TREE.t.i);
    lg.setAttribute('position',F3(TREE.l.p,3));lg.setAttribute('normal',F3(TREE.l.n,3));lg.setAttribute('uv',F3(TREE.l.u,2));lg.setIndex(TREE.l.i);
    lmat=fixed(lit(new THREE.MeshStandardMaterial({map:TX.leaf,alphaTest:.45,side:THREE.DoubleSide,roughness:.9})))}
  const fbM=fixed(lit(new THREE.MeshStandardMaterial({vertexColors:true,roughness:1}))),fbT=new THREE.CylinderGeometry(.16,.26,1,7),buckets=new Map(),bk=(x,z)=>{const k=Math.floor(x/150)+'_'+Math.floor(z/150);let b=buckets.get(k);if(!b)buckets.set(k,b={p:[],l:[]});return b};
  const clearOf=s=>{if(!lvf(s[0],s[1]))return true;const q=inBore(TUN,s[0],s[1]);return!trench(s[0],s[1],1.5)&&!(q&&Math.abs(q[1])<8&&onHill(s[0],s[1])===0)};   // none in the road at the mouths of the tunnel
  for(const s of palms)if(clearOf(s))bk(s[0],s[1]).p.push(s);for(const s of leafy)if(clearOf(s))bk(s[0],s[1]).l.push(s);
  for(const b of buckets.values()){   // one batch per 150 m square, so whole groves drop out of view at once
    if(b.p.length){const pt=new THREE.InstancedMesh(GEO.palmT,palmMat,b.p.length),pf=new THREE.InstancedMesh(GEO.frond,frondMat,b.p.length);
      b.p.forEach(([X,Z,B],i)=>{treeAt(X,Z,.22,'Palm tree');const h=B||rnd(8,13),y=ground(X,Z);d.position.set(X,y+h/2,Z);d.scale.set(1,h,1);d.rotation.set(0,0,0);d.updateMatrix();pt.setMatrixAt(i,d.matrix);d.position.y=y+h;const s=rnd(.9,1.25);d.scale.set(s,s,s);d.rotation.y=rnd(6);d.updateMatrix();pf.setMatrixAt(i,d.matrix)});
      for(const m of[pt,pf]){m.castShadow=true;m.receiveShadow=true;m.matrixAutoUpdate=false;scene.add(m)}}
    if(b.l.length){const n=b.l.length,lt=new THREE.InstancedMesh(tg||fbT,trunkMat,n),lc=new THREE.InstancedMesh(lg||cg,lmat||fbM,n);
      b.l.forEach(([X,Z,B],i)=>{if(tg){const s=(B||1)*rnd(.8,1.15);if(s>.6)treeAt(X,Z,.38*s,'Tree');d.position.set(X,ground(X,Z),Z);d.rotation.set(0,rnd(6.28),0);d.scale.set(s,s*rnd(.9,1.15),s);d.updateMatrix();lt.setMatrixAt(i,d.matrix);lc.setMatrixAt(i,d.matrix);lc.setColorAt(i,col.setHSL(.24+rnd(.06),.4,.55+rnd(.25)))}
        else{treeAt(X,Z,.28,'Tree');const h=rnd(3,4.8),r=rnd(2.3,3.6);d.rotation.set(0,0,0);d.position.set(X,ground(X,Z)+h/2,Z);d.scale.set(1.2,h,1.2);d.updateMatrix();lt.setMatrixAt(i,d.matrix);d.position.set(X,ground(X,Z)+h+r*.55,Z);d.scale.set(r,r,r);d.rotation.y=rnd(6);d.updateMatrix();lc.setMatrixAt(i,d.matrix);lc.setColorAt(i,col.setHSL(.26+rnd(.05),.5,.42+rnd(.16)))}});
      for(const m of[lt,lc]){m.castShadow=true;m.receiveShadow=true;m.matrixAutoUpdate=false;scene.add(m)}}}
  const fc=document.createElement('canvas');fc.width=64;fc.height=64;const fx=fc.getContext('2d');fx.fillStyle='#c79a16';fx.fillRect(0,0,64,64);fx.fillStyle='#141414';
  for(let i=-64;i<128;i+=32){fx.beginPath();fx.moveTo(i,64);fx.lineTo(i+16,64);fx.lineTo(i+80,0);fx.lineTo(i+64,0);fx.fill()}
  for(const [x0,z0,w,dp] of [[0,-HZ,HX*2,1],[0,HZ,HX*2,1],[-HX,0,1,HZ*2],[HX,0,1,HZ*2]]){
    const t=new THREE.CanvasTexture(fc);t.wrapS=THREE.RepeatWrapping;t.repeat.set(Math.max(w,dp)/3,1);t.colorSpace=THREE.SRGBColorSpace;
    const m=new THREE.Mesh(new THREE.BoxGeometry(w,2.4,dp),new THREE.MeshStandardMaterial({map:t,roughness:.8}));m.position.set(x0,1.2,z0);scene.add(m)}
}

/* ================= the port, Plaza de la Marina and the Parque, from real positions =================
   port.json (made by tools/world/port.py from OpenStreetMap) says where every tree, bench, statue, planted bed, kiosk and shop stands. How things look comes
   from photographs listed in docs/reference/port.md. Scenery is built once; what you can bump into, sit on or search is handed to the tiles as they load. */
let PORT=null;
const QA=[-265,204],QU=[.9463,-.3232],QN2=[-.3232,-.9463];   // Muelle Dos: a corner of the quay, the way along it, and the way inland
const qd=(s,d)=>[QA[0]+QU[0]*s+QN2[0]*d,QA[1]+QU[1]*s+QN2[1]*d],qs=(x,z)=>[(x-QA[0])*QU[0]+(z-QA[1])*QU[1],(x-QA[0])*QN2[0]+(z-QA[1])*QN2[1]];
const PERG={d:22,s0:8,s1:430,w:7};   // the pergola of the Palmeral de las Sorpresas
const inPort=(x,z)=>(x>-480&&x<-290&&z>70&&z<300)||inPoly(PORT.palmeral,x,z)||(x>-20&&x<290&&z>120&&z<560);   // here only real trees grow
const onWalk=(x,z)=>{const q=qs(x,z);return q[0]>-6&&q[0]<440&&q[1]>9&&q[1]<30};
function portData(p){PORT=p;p.by=new Map();const put=(k,x,z,o)=>{const t=tkey(x,z);let b=p.by.get(t);if(!b)p.by.set(t,b=[]);b.push({k,x,z,...o})};
  for(const [x,z,k] of p.trees)put('tree',x,z,{r:k===1?.28:k===2?.6:.35});
  for(const [x,z,yaw,back,stone] of p.benches){const walk=onWalk(x,z)&&Math.abs(qs(x,z)[1]-17)<1.2;put('bench',x,z,{yaw:walk?Math.atan2(QN2[0],QN2[1]):yaw,back:back&&!walk,stone:stone||walk,walk})}
  for(const s of p.statues)put('statue',s[0],s[1],{r:s[2]==='column'?1.6:s[2]==='manta'?1.1:s[2]==='abstract'?.7:.75,low:s[2]==='manta'?.55:0});
  for(const [x,z] of p.kiosks)put('solid',x,z,{r:1.5});for(const [x,z] of p.taps)put('solid',x,z,{r:.25,top:1});for(const [x,z] of p.bins)put('bin',x,z,{});
  for(const f of p.fountains)put('solid',f[0],f[1],{r:f[2]>6&&f[2]<10&&!(f[0]>200&&f[1]>200)?f[2]+.3:f[2]>10?.1:f[2]+.2,top:f[2]<1.6?.9:undefined});
  for(const [n,x,z,food] of p.shops)put('shop',x,z,{n,food});
  p.cols=[];for(let s=PERG.s0+12;s<PERG.s1-6;s+=27)for(const o of[-.75,.75]){const q=qd(s+o,PERG.d);p.cols.push(s+o);put('solid',q[0],q[1],{r:.32})}
  // beds become lawn, in place of the single field the map had here
  const cen=a=>{let x=0,z=0;for(let i=0;i<a.length;i+=2){x+=a[i];z+=a[i+1]}return[x*2/a.length,z*2/a.length]};
  W.p=W.p.filter(a=>{const c=cen(a);return!(inPoly(p.palmeral,c[0],c[1])||(c[0]>-480&&c[0]<-290&&c[1]>70&&c[1]<300))});const was=W.p.slice();
  for(const [,a] of p.gardens){const c=cen(a);if(was.some(w=>inPoly(w,c[0],c[1])))continue;a.real=true;W.p.push(a)}}
// lettering: every sign in one picture
function signs(){const N=64,c=document.createElement('canvas');c.width=1024;c.height=N*48;const x=c.getContext('2d'),P={p:[],u:[]},M=new THREE.MeshBasicMaterial({transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2,side:THREE.DoubleSide});let n=0;
  return{add(t,px,py,pz,nx,nz,h,o={}){if(n>=N)return;const y=n++*48;x.font=(o.w||600)+' 34px "Helvetica Neue",Helvetica,Arial,sans-serif';x.textBaseline='middle';const w=Math.min(1000,Math.ceil(x.measureText(t).width)+12);if(o.bg){x.fillStyle=o.bg;x.fillRect(0,y,w,48)}x.fillStyle=o.c||'#fff';x.fillText(t,6,y+25,w-10);
      const W2=w/48*h/2,tx=nz,tz=-nx,u1=w/1024,v1=1-y/c.height,v0=1-(y+48)/c.height,q=[[-1,-1],[1,-1],[1,1],[-1,-1],[1,1],[-1,1]];for(const [a,b] of q){P.p.push(px+tx*W2*a,py+h/2*b,pz+tz*W2*a);P.u.push(a<0?0:u1,b<0?v0:v1)}},
    done(){const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;t.anisotropy=8;M.map=t;const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(P.p,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(P.u,2));scene.add(new THREE.Mesh(g,M))}}}
// a bronze figure out of rounded limbs. pose: how the arms and legs go
function figure(o,x,z,yaw,y,c,pose,s=1.25){const M=TM(x,y,z,yaw,s,s,s),add=(g,m,k=c)=>o.push([g,M.clone().multiply(m),k]),up=new THREE.Vector3(0,1,0),A=new THREE.Vector3(),B=new THREE.Vector3(),Q=new THREE.Quaternion(),S=new THREE.Vector3(),
    limb=(a,b,r0,r1)=>{A.set(...a);B.set(...b).sub(A);const l=B.length();Q.setFromUnitVectors(up,B.normalize());A.addScaledVector(B,l/2);add(new THREE.CylinderGeometry(r1,r0,l,7),new THREE.Matrix4().compose(A,Q,S.set(1,1,1)));add(GEO.sph,TM(b[0],b[1],b[2],0,r1/.085,r1/.085,r1/.085))},sit=pose==='andersen';
  const h=sit?.5:.92,f=sit?.42:0;limb([-.1,h,0],sit?[-.11,.47,.42]:[-.13,.48,.05],.085,.07);limb([.1,h,0],sit?[.11,.47,.42]:[.12,.48,-.02],.085,.07);limb(sit?[-.11,.47,.42]:[-.13,.48,.05],[-.14,.04,f+.02],.065,.05);limb(sit?[.11,.47,.42]:[.12,.48,-.02],[.14,.04,f-.04],.065,.05);
  for(const k of[-1,1])add(UBOX,TM(k*.14,.03,f+.06,0,.1,.06,.26));limb([0,h-.04,0],[0,h+.3,.01],.15,.15);limb([0,h+.28,0],[0,h+.52,0],.16,.19);limb([0,h+.52,0],[0,h+.66,.01],.06,.06);add(GEO.sph,TM(0,h+.76,.02,0,1.25,1.5,1.35));
  const sh=h+.5;if(pose==='cenachero'){for(const k of[-1,1]){limb([k*.2,sh,0],[k*.38,sh-.26,-.04],.055,.05);limb([k*.38,sh-.26,-.04],[k*.17,sh-.42,.08],.05,.04)}add(new THREE.CylinderGeometry(.24,.25,.03,12),TM(0,h+.84,.02));add(new THREE.CylinderGeometry(.1,.13,.12,10),TM(0,h+.9,.02));limb([-.75,.3,-.14],[.75,.38,-.14],.07,.06)}   // hat, hands on hips, and the trunk behind his legs
  else if(sit){for(const k of[-1,1]){limb([k*.2,sh,0],[k*.27,sh-.27,.06],.055,.05);limb([k*.27,sh-.27,.06],[k*.13,.56,.34],.05,.04)}add(new THREE.CylinderGeometry(.1,.1,.24,12),TM(0,h+.98,.02));add(new THREE.CylinderGeometry(.16,.16,.02,12),TM(0,h+.87,.02))}
  else{const r=hash(x*3.1+z);limb([-.2,sh,0],[-.27,sh-.3,.02],.055,.05);limb([-.27,sh-.3,.02],r<.5?[-.18,sh-.5,.2]:[-.25,sh-.58,.06],.05,.04);limb([.2,sh,0],r<.4?[.38,sh+.1,.1]:[.27,sh-.28,.06],.055,.05);limb(r<.4?[.38,sh+.1,.1]:[.27,sh-.28,.06],r<.4?[.42,sh+.38,.16]:[.12,sh-.3,.26],.05,.04)}}
function buildPort(){if(!PORT)return;const G={pos:[],nor:[],col:[]},L={pos:[],nor:[],col:[]},T=[],wh=[.82,.81,.77],cr=[.66,.63,.56],stn=[.5,.47,.41],brz=[.2,.15,.09],stl=[.2,.21,.22],dk=[.03,.03,.035],gl=[.03,.045,.055],SG=signs(),K=TOUCH?.5:1;
  const tri=(o,a,b,c,k)=>{const ux=b[0]-a[0],uy=b[1]-a[1],uz=b[2]-a[2],vx=c[0]-a[0],vy=c[1]-a[1],vz=c[2]-a[2];let nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx;const l=Math.hypot(nx,ny,nz)||1;for(const p of[a,b,c]){o.pos.push(p[0],p[1],p[2]);o.nor.push(nx/l,ny/l,nz/l);o.col.push(k[0],k[1],k[2])}},quad=(o,a,b,c,d,k)=>{tri(o,a,b,c,k);tri(o,a,c,d,k)},
    bx=(o,x,y,z,yaw,w,h,d,c)=>obox(o,x,y,z,Math.cos(yaw),-Math.sin(yaw),Math.sin(yaw),Math.cos(yaw),w/2,d/2,h/2,c),
    cw=a=>{let s=0;for(let i=0,n=a.length;i<n;i+=2)s+=a[i]*a[(i+3)%n]-a[(i+2)%n]*a[i+1];return s>0},   // which side of an outline is outside
    edges=(a,f)=>{const k=cw(a)?1:-1;for(let i=0,n=a.length;i<n;i+=2){const ax=a[i],az=a[i+1],b=a[(i+2)%n],e=a[(i+3)%n],l=Math.hypot(b-ax,e-az);if(l>.05)f(ax,az,b,e,l,(e-az)/l*k,-(b-ax)/l*k)}},
    roof=(o,a,y,c)=>{const q=[];for(let i=0;i<a.length;i+=2)q.push(new THREE.Vector2(a[i],a[i+1]));for(const f of THREE.ShapeUtils.triangulateShape(q,[])){const [A,B,C]=f.map(i=>[q[i].x,y,q[i].y]);if((B[2]-A[2])*(C[0]-A[0])-(B[0]-A[0])*(C[2]-A[2])>0)tri(o,A,B,C,c);else tri(o,A,C,B,c)}};
  const smooth=[[],[]];
  // ---- paving: pale stone with darker bands on the walk, red with pale lines in the plaza
  {const Pv={p:[],u:[],c:[]},fl=(a,y,c,s=3.2)=>{const q=[];for(let i=0;i<a.length;i+=2)q.push(new THREE.Vector2(a[i],a[i+1]));for(const f of THREE.ShapeUtils.triangulateShape(q,[])){const [A,B,C]=f.map(i=>q[i]),g=((B.y-A.y)*(C.x-A.x)-(B.x-A.x)*(C.y-A.y))<0?[A,C,B]:[A,B,C];for(const v of g){Pv.p.push(v.x,y,v.y);Pv.u.push(v.x/s,v.y/s);Pv.c.push(c[0],c[1],c[2])}}};
    fl(PORT.palmeral,.034,[.78,.77,.74]);const strip=(s0,s1,d0,d1,y,c)=>fl([...qd(s0,d0),...qd(s1,d0),...qd(s1,d1),...qd(s0,d1)],y,c);strip(-4,436,11,29.5,.038,[1,.98,.92]);for(let s=0;s<430;s+=13.1)strip(s,s+2.2,11,29.5,.042,[.72,.66,.56]);strip(-4,436,20.6,21.4,.043,[.8,.74,.64]);
    const pl=[-455,92,-395,84,-383,118,-378,160,-395,176,-440,186,-462,150];fl(pl,.036,[.86,.5,.4]);const [fx,fz]=PORT.fountains.find(f=>Math.hypot(f[0]+429,f[1]-122)<9)||[-429,122.6];for(let k=0;k<10;k++){const a=k/10*6.283,ca=Math.cos(a),sa=Math.sin(a),e=(r,w)=>[fx+ca*r-sa*w,fz+sa*r+ca*w],o=[...e(10,-.3),...e(24,-.3),...e(24,.3),...e(10,.3)];if(inPoly(pl,o[2],o[3]))fl(o,.041,[.9,.84,.74])}
    fl(PORT.retail,5.02,[.7,.68,.64]);const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(Pv.p,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(Pv.u,2));g.setAttribute('color',new THREE.Float32BufferAttribute(Pv.c,3));g.computeVertexNormals();
    const m=pedMat.clone();m.onBeforeCompile=pedMat.onBeforeCompile;m.customProgramCacheKey=pedMat.customProgramCacheKey;m.vertexColors=true;const me=new THREE.Mesh(g,m);me.receiveShadow=true;scene.add(me);RHIDE.push(me)}
  // ---- the pergola: 265 white slats across a walk 420 m long, drooping to paired columns and lifting at the tips
  {const n=TOUCH?150:265,N=TOUCH?6:10,prof=(s,t)=>{const c=Math.cos((s-PERG.s0-12)/27*6.283)*.5+.5,a=Math.abs(t),tip=10.3+.95*Math.sin(s/29+(t<0?0:1.9)),low=8.3-1.5*c*c;return[low+(tip-low)*Math.pow(a,1.25),tip-.25+(1-a)*(.5+.2*c)]};
    for(let i=0;i<n;i++){const s=PERG.s0+(PERG.s1-PERG.s0)*i/(n-1),w=PERG.w*(1+.07*Math.sin(s/41)),P=(t,y,o)=>{const q=qd(s+o,PERG.d+t*w);return[q[0],y,q[1]]};
      for(let j=0;j<N;j++){const t0=-1+2*j/N,t1=-1+2*(j+1)/N,[b0,u0]=prof(s,t0),[b1,u1]=prof(s,t1),h=.1;quad(G,P(t0,b0,h),P(t1,b1,h),P(t1,Math.max(u1,b1+.12),h),P(t0,Math.max(u0,b0+.12),h),wh);quad(G,P(t1,b1,-h),P(t0,b0,-h),P(t0,Math.max(u0,b0+.12),-h),P(t1,Math.max(u1,b1+.12),-h),wh);
        quad(G,P(t0,b0,-h),P(t1,b1,-h),P(t1,b1,h),P(t0,b0,h),[.7,.66,.58]);quad(G,P(t0,Math.max(u0,b0+.12),h),P(t1,Math.max(u1,b1+.12),h),P(t1,Math.max(u1,b1+.12),-h),P(t0,Math.max(u0,b0+.12),-h),wh)}}
    const yw=Math.atan2(-QU[1],QU[0]);for(let s=PERG.s0;s<PERG.s1;s+=30){const e=Math.min(30,PERG.s1-s),q=qd(s+e/2,PERG.d);bx(G,q[0],10.95,q[1],yw,e,1.3,.55,wh)}   // the beam along the top
    for(const s of PORT.cols){const q=qd(s,PERG.d);T.push([new THREE.CylinderGeometry(.2,.26,8.4,10),TM(q[0],4.2,q[1]),wh])}}
  // ---- along the railing: a stone bench and a tapered pillar with its lamp, every 6.5 m; railings in between
  const pil=new THREE.CylinderGeometry(.3,.62,5.6,4);pil.rotateY(Math.PI/4);const wy=Math.atan2(-QU[1],QU[0]);
  for(const [x,z] of PORT.benches){const [s,d]=qs(x,z);if(!(onWalk(x,z)&&Math.abs(d-17)<1.2))continue;bx(G,x,.24,z,wy,2.5,.48,.62,cr);const q=qd(s+2.1,d-1.1);T.push([pil,TM(q[0],2.8,q[1],wy,.62,1,1.25),wh]);const e=qd(s+2.1,d-.2);bx(G,e[0],5.3,e[1],wy,.5,.1,1.1,dk);bx(L,e[0],5.22,e[1],wy,.4,.05,.6,[7,5.6,3.6]);
    for(const o of[.4,1.1]){const a=qd(s+3.1,d-1.3),b=qd(s+5.6,d-1.3);gbar(G,[a[0],o,a[1]],[b[0],o,b[1]],.05,wh)}for(let k=0;k<(TOUCH?3:9);k++){const a=qd(s+3.1+2.5*k/(TOUCH?2:8),d-1.3);bx(G,a[0],0.575,a[1],0,.025,1.05,.025,wh)}}
  // ---- glass pavilions: white floors, glass between them, the upper ones standing over an open ground floor
  for(const [name,lv,a] of PORT.pavilions){const H=lv>1?9.6:4.2,fl=lv>1?[3.3,6.4]:[];edges(a,(x0,z0,x1,z1,l,nx,nz)=>{const n=Math.max(1,Math.round(l/1.6)),ux=(x1-x0)/l,uz=(z1-z0)/l;for(let f=0;f<(lv>1?3:1);f++){const y0=f*3.2+.1,y1=lv>1?(f+1)*3.2:H-.3,ins=f?0:.35;for(let i=0;i<n;i++){const u=i/n,v=(i+1)/n,A=[x0+(x1-x0)*u-nx*ins,z0+(z1-z0)*u-nz*ins],B=[x0+(x1-x0)*v-nx*ins,z0+(z1-z0)*v-nz*ins],on=hash(A[0]*1.7+f*9.1+A[1])<(f?.34:.5),o=on?L:G;quad(o,[A[0],y0,A[1]],[B[0],y0,B[1]],[B[0],y1,B[1]],[A[0],y1,A[1]],on?[.6,.45,.27]:gl)}
          for(let i=0;i<=n;i++){const u=i/n;bx(G,x0+(x1-x0)*u-nx*(ins-.05),(y0+y1)/2,z0+(z1-z0)*u-nz*(ins-.05),Math.atan2(-uz,ux),.07,y1-y0,.1,wh)}}
      for(const y of[...fl,H])bx(G,(x0+x1)/2+nx*.25,y,(z0+z1)/2+nz*.25,Math.atan2(-uz,ux),l+.5,y===H?.45:.28,.9,wh)});roof(G,a,H+.2,[.55,.54,.52]);
    let b=0,be=null;edges(a,(x0,z0,x1,z1,l,nx,nz)=>{const v=-nx*QN2[0]-nz*QN2[1]+(l>8?.3:0);if(v>b){b=v;be=[(x0+x1)/2+nx*.78,(z0+z1)/2+nz*.78,nx,nz]}});if(be)SG.add(name,be[0],H-.75,be[1],be[2],be[3],.62,{c:'#f6f3ea',bg:'#1a2228'})}
  for(const a of PORT.decks){roof(G,a,4.3,[.42,.3,.2]);roof(G,a,4.02,[.3,.17,.09]);edges(a,(x0,z0,x1,z1,l,nx,nz)=>{const yw=Math.atan2(-(z1-z0),x1-x0);bx(G,(x0+x1)/2,4.16,(z0+z1)/2,yw,l,.34,.2,wh);gbar(G,[x0,5.3,z0],[x1,5.3,z1],.05,wh);if(!TOUCH)for(let i=0;i<l;i+=.35)bx(G,x0+(x1-x0)*i/l,4.8,z0+(z1-z0)*i/l,0,.016,1,.016,wh);for(let i=4;i<l-2;i+=12)bx(G,x0+(x1-x0)*i/l-nx*.4,2,z0+(z1-z0)*i/l-nz*.4,yw,.3,4,.3,wh)})}
  // ---- Muelle Uno: one long white building, shop windows to the water, a walk on its roof
  const sea=(x,z)=>W.sea.some(a=>inPoly(a,x,z));
  edges(PORT.retail,(x0,z0,x1,z1,l,nx,nz)=>{const mx=(x0+x1)/2,mz=(z0+z1)/2,front=l>5&&mz>120&&[20,28,34,40,46].some(d=>sea(mx+nx*d,mz+nz*d)),yw=Math.atan2(-(z1-z0),x1-x0);if(!front)quad(G,[x0,0,z0],[x1,0,z1],[x1,5,z1],[x0,5,z0],wh);
    else{const n=Math.max(1,Math.round(l/2.4));quad(G,[x0,3.6,z0],[x1,3.6,z1],[x1,5,z1],[x0,5,z0],wh);for(let i=0;i<n;i++){const A=[x0+(x1-x0)*i/n,z0+(z1-z0)*i/n],B=[x0+(x1-x0)*(i+1)/n,z0+(z1-z0)*(i+1)/n],on=hash(A[0]+A[1]*2.3)<.7;quad(on?L:G,[A[0],.1,A[1]],[B[0],.1,B[1]],[B[0],3.6,B[1]],[A[0],3.6,A[1]],on?[.62,.47,.29]:gl);bx(G,A[0]+nx*.06,1.85,A[1]+nz*.06,yw,.12,3.6,.14,stl)}bx(G,mx+nx*.9,3.72,mz+nz*.9,yw,l,.14,1.7,wh)}
    gbar(G,[x0,6.05,z0],[x1,6.05,z1],.05,wh);bx(G,mx,5.1,mz,yw,l,.3,.3,wh);if(!TOUCH)for(let i=0;i<l;i+=1.6)bx(G,x0+(x1-x0)*i/l,5.575,z0+(z1-z0)*i/l,0,.03,0.95,.03,wh)});
  for(const [name,x,z,food] of PORT.shops){let b=1e9,be=null;edges(PORT.retail,(x0,z0,x1,z1,l,nx,nz)=>{const t=clamp(((x-x0)*(x1-x0)+(z-z0)*(z1-z0))/(l*l),.1,.9),px=x0+(x1-x0)*t,pz=z0+(z1-z0)*t,d=Math.hypot(px-x,pz-z);if(l>3&&d<b&&[20,28,34,40,46].some(d=>sea(px+nx*d,pz+nz*d))){b=d;be=[px,pz,nx,nz]}});if(be&&b<16)SG.add(name,be[0]+be[2]*.1,4.3,be[1]+be[3]*.1,be[2],be[3],.72,{c:food?'#ffd9a0':'#f4f4f0',bg:'#14181c',w:700})}
  // the museum's wall toward the port carries its name
  SG.add('Centre',228.35,3.9,82.5,-.97,-.1,.9,{c:'#22262a',w:700});SG.add('Pompidou',228.35,2.95,82.5,-.97,-.1,.9,{c:'#22262a',w:700});SG.add('Málaga',228.35,2.0,82.5,-.97,-.1,.9,{c:'#22262a',w:700});
  // ---- El Cubo: five panels by six on each face, clear, coloured and striped
  {const a=PORT.cube,C={pos:[],nor:[],col:[]},col=[[.9,.62,.02],[.03,.24,.85],[.75,.03,.07],[.02,.5,.26],[.05,.55,.6]],H=12.2,R=6,Cn=5;edges(a,(x0,z0,x1,z1,l,nx,nz)=>{for(let r=0;r<R;r++)for(let c=0;c<Cn;c++){const A=i=>[x0+(x1-x0)*i,z0+(z1-z0)*i],p=A(c/Cn+.006),q=A((c+1)/Cn-.006),y0=.35+r*(H/R),y1=y0+H/R-.05,h=hash(x0*1.3+r*7.7+c*3.1+z1),o=.05+.16*((r+c)%2);if(h<.52){const k=col[Math.floor(h*9.6*7)%5];quad(C,[p[0]+nx*o,y0,p[1]+nz*o],[q[0]+nx*o,y0,q[1]+nz*o],[q[0]+nx*(o+.14),y1,q[1]+nz*(o+.14)],[p[0]+nx*(o+.14),y1,p[1]+nz*(o+.14)],k)}
        else if(h<.66)for(let i=0;i<7;i++){const s=A((c+.07+i*.13)/Cn),e=A((c+.13+i*.13)/Cn);quad(C,[s[0]+nx*o,y0,s[1]+nz*o],[e[0]+nx*o,y0,e[1]+nz*o],[e[0]+nx*o,y1,e[1]+nz*o],[s[0]+nx*o,y1,s[1]+nz*o],[.85,.85,.82])}
        else quad(C,[p[0],y0,p[1]],[q[0],y0,q[1]],[q[0],y1,q[1]],[p[0],y1,p[1]],[.1,.13,.14])}
      const yw=Math.atan2(-(z1-z0),x1-x0);for(let r=0;r<=R;r++)bx(G,(x0+x1)/2-nx*.25,.35+r*H/R,(z0+z1)/2-nz*.25,yw,l,.1,.12,wh);for(let c=0;c<=3;c++)bx(G,x0+(x1-x0)*c/3-nx*.5,H/2+.3,z0+(z1-z0)*c/3-nz*.5,yw,.28,H,.28,wh);bx(G,(x0+x1)/2,.16,(z0+z1)/2,yw,l+.6,.32,1,stn)});
    const m=new THREE.Mesh(toGeo(C),new THREE.MeshBasicMaterial({vertexColors:true,transparent:true,opacity:.62,side:THREE.DoubleSide,depthWrite:false}));m.renderOrder=2;scene.add(m);let cx=0,cz=0;for(let i=0;i<8;i+=2){cx+=a[i]/4;cz+=a[i+1]/4}for(let i=0;i<4;i++)bx(L,cx+(i%2?2:-2),12,cz+(i<2?2:-2),0,1.6,.06,1.6,[3.2,3,2.6])}
  // ---- fountains
  const wat=new THREE.MeshStandardMaterial({color:0x1c4a52,roughness:.16,normalMap:TX.waterN,normalScale:new THREE.Vector2(.5,.5),envMapIntensity:1.3}),W3={p:[],u:[]},disc=(x,y,z,r)=>{for(let k=0;k<20;k++){const a=k/20*6.2832,b=(k+1)/20*6.2832;for(const q of[[0,0],[Math.cos(b)*r,Math.sin(b)*r],[Math.cos(a)*r,Math.sin(a)*r]]){W3.p.push(x+q[0],y,z+q[1]);W3.u.push((x+q[0])/6,(z+q[1])/6)}}},lathe=(x,z,pts,c,n=28)=>T.push([new THREE.LatheGeometry(pts.map(q=>new THREE.Vector2(q[0],q[1])),n),TM(x,0,z),c]),
    jet=(x,y,z,h,r=.16)=>T.push([new THREE.ConeGeometry(r,h,7),TM(x,y+h/2,z),[1.1,1.15,1.2]]),mar=[.86,.7,.58];
  for(const [x,z,r] of PORT.fountains){if(Math.hypot(x+429,z-122)<9){   // the great bowl of the plaza, behind its railing
      lathe(x,z,[[r-.2,0],[r-.2,.5],[r-.7,.52],[r-.7,.2],[0,.2]],stn,40);disc(x,.38,z,r-.7);for(let k=0;k<14;k++){const a=k/14*6.283;bx(L,x+Math.cos(a)*5.2,.41,z+Math.sin(a)*5.2,a,.35,.03,.35,[2.6,3.4,3.2])}lathe(x,z,[[2.1,.2],[2.5,.35],[3.9,1.25],[4.25,1.75],[4.3,2.05],[3.95,2.08],[3.8,1.8],[0,1.75]],mar,36);disc(x,1.96,z,3.85);lathe(x,z,[[2.9,1.8],[3.05,2.35],[2.95,2.5],[2.7,2.45],[2.65,2.25],[0,2.2]],[.7,.6,.4],30);disc(x,2.38,z,2.68);jet(x,2.3,z,2.1,.42);for(let k=0;k<12;k++){const a=k/12*6.283;jet(x+Math.cos(a)*(r-1.6),.36,z+Math.sin(a)*(r-1.6),.9,.07)}
      for(let k=0;k<40;k++){const a=k/40*6.2832,b=(k+1)/40*6.2832,A=[x+Math.cos(a)*(r+.2),z+Math.sin(a)*(r+.2)],B=[x+Math.cos(b)*(r+.2),z+Math.sin(b)*(r+.2)];for(const y of[.55,1.05])gbar(G,[A[0],y,A[1]],[B[0],y,B[1]],.06,stl);bx(G,A[0],0.55,A[1],0,.06,1.1,.06,stl)}}
    else if(r<3){lathe(x,z,[[r*.8,0],[r*.8,.1],[r*.72,.5],[r*.8,.58],[r*.66,.6],[r*.6,.35],[0,.35]],stn,8);disc(x,.48,z,r*.62);lathe(x,z,[[.16,.3],[.12,1],[.4,1.2],[.42,1.28],[0,1.22]],stn,12);jet(x,1.2,z,.6,.06)}
    else if(r<10){lathe(x,z,[[r*.9,0],[r*.9,.55],[r*.82,.57],[r*.82,.2],[0,.2]],stn,30);disc(x,.42,z,r*.82);lathe(x,z,[[.5,.2],[.35,1.6],[1.5,2],[1.6,2.15],[.3,2.05],[.22,3],[.75,3.2],[.8,3.3],[0,3.2]],stn,18);jet(x,3.2,z,1,.12);for(let k=0;k<8;k++){const a=k/8*6.283;jet(x+Math.cos(a)*r*.6,.4,z+Math.sin(a)*r*.6,1.1,.08)}}
    else for(let k=0;k<7;k++){const a=k/7*6.283;jet(x+Math.cos(a)*3,.1,z+Math.sin(a)*3,1.4,.1)}}
  {const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(W3.p,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(W3.u,2));g.computeVertexNormals();scene.add(new THREE.Mesh(g,wat))}
  // ---- statues and monuments
  for(const [x,z,pose,name,met] of PORT.statues){const h=hash(x*1.9+z*.7),yaw=(()=>{let b=1e9,a=0;for(const s of roadSegs){const ex=s[2]-s[0],ez=s[3]-s[1],l=ex*ex+ez*ez||1,t=clamp(((x-s[0])*ex+(z-s[1])*ez)/l,0,1),dx=s[0]+ex*t-x,dz=s[1]+ez*t-z,d=dx*dx+dz*dz;if(d<b){b=d;a=Math.atan2(dx,dz)}}return a})(),c=met===1?brz:met===2?stl:[.56,.53,.47];let sy=1;
    if(pose==='cenachero'){{const r=new THREE.IcosahedronGeometry(.95,2),p=r.attributes.position;for(let i=0;i<p.count;i++){const a=p.getX(i),b=p.getY(i),c2=p.getZ(i),n=.86+.3*hash(Math.round(a*4)*3.1+Math.round(b*4)*7.3+Math.round(c2*4)*11.7);p.setXYZ(i,a*n,Math.max(-.72,Math.min(.84,b*n*1.05)),c2*n)}r.computeVertexNormals();T.push([r,TM(x,.72,z,h*6,1.05,1,.9),[.66,.63,.57]])}figure(T,x,z,yaw,1.55,brz,'cenachero',1.35);sy=.7}
    else if(pose==='andersen'){const fx=Math.sin(yaw),fz=Math.cos(yaw);bx(G,x,.24,z,yaw,1.9,.46,.55,stn);figure(T,x-fz*.3,z+fx*.3,yaw,.02,brz,'andersen',1.05);T.push([UBOX,TM(x+fz*.45,.62,z-fx*.45,yaw,.34,.3,.24),brz]);T.push([new THREE.TorusGeometry(.1,.03,6,10,4),TM(x+fz*.45,.88,z-fx*.45,yaw),brz]);continue}   // on his bench, the duckling looking out of his bag
    else if(pose==='column'){lathe(x,z,[[1.7,0],[1.7,.3],[1.4,.3],[1.4,.6],[.95,.7],[.95,2.6],[1.1,2.75],[0,2.8]],[.6,.57,.5],8);figure(T,x,z,yaw,2.8,brz,'figure',1.5);sy=1.6}
    else if(pose==='figure'){bx(G,x,.55,z,yaw,1.05,1.1,1.05,[.55,.52,.46]);bx(G,x,.08,z,yaw,1.5,.16,1.5,stn);figure(T,x,z,yaw,1.1,c,'figure')}
    else if(pose==='bust'){bx(G,x,.75,z,yaw,.6,1.5,.55,[.55,.52,.46]);bx(G,x,.08,z,yaw,.95,.16,.9,stn);T.push([GEO.sph,TM(x,2.02,z,yaw,1.7,2.1,1.9),c],[GEO.sph,TM(x,1.66,z,yaw,3.2,1.7,1.9),c],[new THREE.CylinderGeometry(.07,.09,.2,8),TM(x,1.82,z),c]);sy=1}
    else if(pose==='bell'){const q=[];for(let i=0;i<9;i++){const a=i/8*2.9;q.push([Math.sin(a)*.55-.55*(a>1.57?0:0),3+.5*Math.sin(a*.9)])}T.push([new THREE.CylinderGeometry(.07,.09,3.3,8),TM(x,1.65,z),[.12,.07,.05]],[new THREE.TorusGeometry(.5,.06,8,14,Math.PI),TM(x+.5,3.3,z),[.12,.07,.05]],[new THREE.LatheGeometry([[0,.62],[.16,.6],[.2,.4],[.26,.12],[.38,0],[.35,0]].map(v=>new THREE.Vector2(v[0],v[1])),14),TM(x+1,2.45,z),brz],[new THREE.CylinderGeometry(.02,.02,.3,5),TM(x+1,3.2,z),dk]);bx(G,x,.12,z,0,1.6,.24,1.6,stn);sy=.3}
    else if(pose==='manta'){const g=new THREE.PlaneGeometry(3.4,2.2,12,8);g.rotateX(-Math.PI/2);const p=g.attributes.position;for(let i=0;i<p.count;i++){const u=p.getX(i)/1.7,v=p.getZ(i)/1.1;p.setXYZ(i,p.getX(i)*(1-.22*v*v),.18+.34*Math.exp(-3*(u*u+v*v))+.3*Math.pow(Math.abs(u*v),1.3),p.getZ(i)*(1-.3*u*u))}g.computeVertexNormals();T.push([g,TM(x,.04,z,h*6),wh]);continue}
    else if(pose==='cube'){for(const m of[TM(x,1.2,z,.4,1.5,1.5,1.5),TM(x,1.2,z,.4,2.5,.7,.7),TM(x,1.2,z,.4,.7,2.5,.7),TM(x,1.2,z,.4,.7,.7,2.5)])T.push([UBOX,m,[.5,.49,.46]])}
    else if(pose==='donkey'){const D=(a,b,c2,sx,s2,sz)=>T.push([GEO.sph,TM(x,0,z,yaw).multiply(TM(a,b,c2,0,sx,s2,sz)),brz]);D(0,.85,0,2.8,2.8,6);D(0,1.25,.62,1.5,2.2,1.9);D(0,1.38,.86,1.2,1.2,2.4);for(const a of[-.14,.14]){D(a*.6,1.66,.66,.5,2,.5);for(const b of[-.34,.36])T.push([new THREE.CylinderGeometry(.05,.05,.75,6),TM(x,0,z,yaw).multiply(TM(a,.38,b)),brz])}}
    else if(pose==='stele'||pose==='obelisk'){T.push([new THREE.CylinderGeometry(pose==='stele'?.42:.22,.5,pose==='stele'?2:5,4),TM(x,pose==='stele'?1:2.5,z,yaw+.785,1,1,.5),c]);sy=.5}
    else if(pose==='basin')lathe(x,z,[[.7,0],[.5,.7],[.8,.9],[.7,.92],[0,.8]],[.35,.34,.34],12);
    else if(pose==='loop')T.push([new THREE.TorusGeometry(.9,.16,8,24),TM(x,1.1,z,yaw),[.22,.09,.04]]);
    else{const k=Math.floor(h*4);if(k===0)T.push([new THREE.TorusKnotGeometry(.55,.14,50,7),TM(x,1.35,z,yaw),c]);else if(k===1)for(let i=0;i<3;i++)T.push([UBOX,TM(x+(i-1)*.3,.9+i*.28,z,yaw+i*.5,.22,1.6+i*.5,.5),c]);else if(k===2)T.push([new THREE.SphereGeometry(.6,14,9),TM(x,1.25,z,0,1,1.3,.7),c]);else T.push([new THREE.ConeGeometry(.5,2.2,5),TM(x,1.5,z,h*9),c]);bx(G,x,.2,z,yaw,1.2,.4,1.2,stn);continue}
    if(name&&(pose==='figure'||pose==='column'||pose==='bust'))SG.add(name.replace(/^Monumento (al?|a la) /,''),x+Math.sin(yaw)*(pose==='column'?1.42:pose==='bust'?.3:.54),pose==='column'?1.6:sy*.95,z+Math.cos(yaw)*(pose==='column'?1.42:pose==='bust'?.3:.54),Math.sin(yaw),Math.cos(yaw),.13,{c:'#e6dcc0'})}
  // ---- kiosks, taps, playgrounds, planted edges
  for(const [x,z,name] of PORT.kiosks){const h=hash(x+z*3),yw=h*6.3,c=h<.5?[.05,.13,.09]:[.3,.3,.3];bx(G,x,1.25,z,yw,2.3,2.5,2.1,c);bx(G,x,2.62,z,yw,3,.2,2.8,[.1,.1,.1]);const s=Math.sin(yw),k=Math.cos(yw);bx(L,x+s*1.07,1.55,z+k*1.07,yw,1.7,.9,.04,[1.5,1.15,.7]);bx(G,x+s*1.25,1.05,z+k*1.25,yw,2,.07,.45,stl);if(name)SG.add(name,x+s*1.43,2.62,z+k*1.43,s,k,.22)}
  for(const [x,z] of PORT.taps){T.push([new THREE.CylinderGeometry(.12,.16,.95,10),TM(x,.48,z),[.06,.1,.09]],[new THREE.CylinderGeometry(.2,.16,.1,10),TM(x,.98,z),stl])}
  for(const [x,z] of PORT.play){const h=hash(x-z),yw=h*6,M=TM(x,0,z,yw),B=(a,b,c2,sx,s2,sz,k,rx=0)=>T.push([UBOX,M.clone().multiply(TM(a,b,c2,0,sx,s2,sz,rx)),k]),red=[.6,.05,.04],blu=[.03,.16,.5],yel=[.75,.5,.03];for(const a of[-.7,.7])for(const b of[-.7,.7])B(a,1.3,b,.1,2.6,.1,blu);B(0,1.35,0,1.5,.1,1.5,yel);B(0,2.7,0,1.8,.1,1.8,red);B(0,.75,1.75,.7,.06,2.5,yel,.52);for(let i=0;i<4;i++)B(-1.1+i*.0,.3+i*.3,-.95,1,.05,.1,stl);
    for(const a of[3,5.6]){B(a,1.15,-.5,.08,2.4,.08,red,.35);B(a,1.15,.5,.08,2.4,.08,red,-.35)}B(4.3,2.25,0,2.7,.08,.08,red);for(const a of[3.8,4.8]){B(a,.5,0,.45,.05,.22,dk);B(a-.2,1.38,0,.02,1.75,.02,stl);B(a+.2,1.38,0,.02,1.75,.02,stl)}}
  for(const [k,a] of PORT.lines)if(k==='hedge')for(let i=0;i+3<a.length;i+=2){const l=Math.hypot(a[i+2]-a[i],a[i+3]-a[i+1]);if(l>.3)bx(G,(a[i]+a[i+2])/2,.42,(a[i+1]+a[i+3])/2,Math.atan2(-(a[i+3]-a[i+1]),a[i+2]-a[i]),l+.3,.84,.7,[.035,.07,.022])}
  // bollards and a stone edge along the quays
  const edge=(ax,az,bx2,bz)=>{const l=Math.hypot(bx2-ax,bz-az),yw=Math.atan2(-(bz-az),bx2-ax);bx(G,(ax+bx2)/2,.1,(az+bz)/2,yw,l,.22,.55,stn);for(let i=7;i<l-3;i+=15){const x=ax+(bx2-ax)*i/l,z=az+(bz-az)*i/l;T.push([new THREE.CylinderGeometry(.16,.22,.55,10),TM(x,.4,z),[.03,.03,.032]],[GEO.sph,TM(x,.7,z,0,2.9,1.3,2.9),[.03,.03,.032]])}};
  {const a=qd(0,.8),b=qd(434,.8);edge(a[0],a[1],b[0],b[1]);edge(202.8,149.5,-9,571)}
  // benches away from the walk: slatted with a back, or plain stone
  for(const [x,z,yaw,back,stone] of PORT.benches){if(onWalk(x,z)&&Math.abs(qs(x,z)[1]-17)<1.2)continue;if(stone&&!back){bx(G,x,.23,z,yaw,1.9,.46,.5,cr);continue}for(const [gq,mm,c] of benchParts)T.push([gq,TM(x,0,z,yaw).multiply(mm),c])}
  for(const [x,z] of PORT.bins)for(const [gq,mm,c] of binParts)T.push([gq,TM(x,0,z).multiply(mm),c]);
  // everything in pieces of 160 m, so that what is behind you is not drawn
  const M=lit(boxed(new THREE.MeshStandardMaterial({vertexColors:true,roughness:.62,side:THREE.DoubleSide,emissive:0x0c0b09}),'conc',{s:2.2,k:.7,b:.5}),'box'),ML=new THREE.MeshBasicMaterial({vertexColors:true,side:THREE.DoubleSide}),cut=(o,mat,sh)=>{const b=new Map();for(let i=0;i<o.pos.length;i+=9){const k=Math.floor((o.pos[i]+o.pos[i+3]+o.pos[i+6])/480)+'_'+Math.floor((o.pos[i+2]+o.pos[i+5]+o.pos[i+8])/480);let q=b.get(k);if(!q)b.set(k,q=[]);q.push(i)}
    for(const q of b.values()){const r={pos:new Float32Array(q.length*9),nor:new Float32Array(q.length*9),col:new Float32Array(q.length*9)};q.forEach((i,j)=>{for(let k=0;k<9;k++){r.pos[j*9+k]=o.pos[i+k];r.nor[j*9+k]=o.nor[i+k];r.col[j*9+k]=o.col[i+k]}});const m=new THREE.Mesh(toGeo(r),mat);m.castShadow=m.receiveShadow=!!sh;scene.add(m)}};
  const t=mergeGeo(T);cut(G,M,1);cut(t,M,1);cut(L,ML,0);SG.done()}
// what a tile gets from the list: things to bump into, sit on and search
function portTile(t,statics,LT,freeAt){const L=PORT&&PORT.by.get(t.k);if(!L)return;let n=0;
  for(const f of PORT.fountains)if(f[2]>2&&tkey(f[0],f[1])===t.k)LT(f[0],f[1],f[2]>6?17:9,[190,225,255],{a:.85});
  for(const o of L){if(o.k==='bench'){const dx=Math.cos(o.yaw),dz=-Math.sin(o.yaw);statics(o.x,o.z,.6,.48);for(const s of[-.45,.45])t.seats.push({x:o.x+dx*s,z:o.z+dz*s,yaw:o.yaw,by:null});if(o.walk){const q=qs(o.x,o.z),p=qd(q[0]+2.1,q[1]-1.1);statics(p[0],p[1],.4);if(n++%2===0){const l=qd(q[0]+2.1,q[1]+1.5);LT(l[0],l[1],11,[255,214,160],{a:.8})}}}
    else if(o.k==='bin'){statics(o.x,o.z,.3,.9);t.ix.push({k:'bin',x:o.x,z:o.z,done:false})}
    else if(o.k==='shop'){t.ix.push({k:'shop',x:o.x,z:o.z,nx:0,nz:0,shut:false,done:false,h:hash(o.x*3.3+o.z),word:o.food?'BAR':null,big:true});LT(o.x,o.z,9,[255,215,160],{a:.6})}
    else{statics(o.x,o.z,o.r,o.top||o.low||undefined);if(o.k==='statue')LT(o.x+1,o.z+1,6,[255,225,185],{a:.55})}}}
/* ================= city buses: real stops, and a few buses driving the real lines =================
   transport.json has every EMT stop inside the map and the paths of lines 11, 14 and 34. A bus on its own follows its path and nothing else: it slows for
   bends, stops at its stops and waits for whatever is in the way. When the infected come close it stops for good, everybody runs, and it is a car like any other. */
let TR=null,BUST=-1,BUSG=null,STOPG=null;const BUSES=[],FLEE=[],BUSN=TOUCH?1:3,B_L=12,B_W=2.5,B_H=3,AX_F=3.3,AX_R=2.7,DOORS=[4.6,.5],RC=8;
function transportData(d){TR=d;d.rby=new Map();for(const r of d.racks||[]){const k=tkey(r[0],r[1]);let a=d.rby.get(k);if(!a)d.rby.set(k,a=[]);a.push(r.slice())}d.by=new Map();d.cell=new Map();
  d.stops=d.stops.map(([n,code,x,z,yaw,sh,l],i)=>({i,n,code,x,z,yaw,sh,l,panes:null}));for(const s of d.stops){const k=tkey(s.x,s.z);let a=d.by.get(k);if(!a)d.by.set(k,a=[]);a.push(s)}
  for(const r of d.runs){const p=r.p,S=r.S=[0];for(let i=2;i<p.length;i+=2)S.push(S[S.length-1]+Math.hypot(p[i]-p[i-2],p[i+1]-p[i-1]));r.len=S[S.length-1];
    for(let i=0;i+3<p.length;i+=2){const L=Math.hypot(p[i+2]-p[i],p[i+3]-p[i+1]),n=Math.ceil(L/RC)||1,e=[p[i],p[i+1],p[i+2],p[i+3]],done=new Set();for(let j=0;j<=n;j++){const cx=Math.floor((e[0]+(e[2]-e[0])*j/n)/RC),cz=Math.floor((e[1]+(e[3]-e[1])*j/n)/RC);
        for(let a=-1;a<=1;a++)for(let b=-1;b<=1;b++){const k=(cx+a+999)*4096+cz+b+999;if(done.has(k))continue;done.add(k);let c=d.cell.get(k);if(!c)d.cell.set(k,c=[]);c.push(e)}}}
    // how fast each metre of the path may be taken: 1.5 m/s2 sideways in bends, and braking for them in time
    const m=Math.ceil(r.len)+1,V=r.V=new Float32Array(m),A=[0,0],B=[0,0],C=[0,0];for(let s=0;s<m;s++){pathAt(r,s-5,A);pathAt(r,s,B);pathAt(r,s+5,C);const a=Math.atan2(B[0]-A[0],B[1]-A[1]),b=Math.atan2(C[0]-B[0],C[1]-B[1]),k=Math.abs(Math.atan2(Math.sin(b-a),Math.cos(b-a)))/5;V[s]=clamp(Math.sqrt(1.5/Math.max(k,1e-4)),2,9.5)}
    for(let s=m-2;s>=0;s--)V[s]=Math.min(V[s],Math.sqrt(V[s+1]**2+2*1.1))}}
function pathAt(r,s,o){s=clamp(s,0,r.len-.01);const S=r.S;let a=0,b=S.length-1;while(b-a>1){const m=(a+b)>>1;if(S[m]<=s)a=m;else b=m}const t=(s-S[a])/(S[b]-S[a]||1),p=r.p;o[0]=p[a*2]+(p[b*2]-p[a*2])*t;o[1]=p[a*2+1]+(p[b*2+1]-p[a*2+1])*t;return o}
// is x,z within R of where a bus drives (R up to 8 m)
function onRoute(x,z,R){const L=TR&&TR.cell.get((Math.floor(x/RC)+999)*4096+Math.floor(z/RC)+999);if(L)for(const e of L){const ex=e[2]-e[0],ez=e[3]-e[1],t=clamp(((x-e[0])*ex+(z-e[1])*ez)/(ex*ex+ez*ez||1),0,1),dx=x-e[0]-ex*t,dz=z-e[1]-ez*t;if(dx*dx+dz*dz<R*R)return true}return false}
// where buses drive, people walk on the pavement: moves the point e out of the bus lanes, to the side that x,z is on
function offRoad(e,x,z){if(!onRoute(e.x,e.z,2.6))return e;let b=null,bd=1e9;for(const s of TR.cell.get((Math.floor(e.x/RC)+999)*4096+Math.floor(e.z/RC)+999)){const ex=s[2]-s[0],ez=s[3]-s[1],l=ex*ex+ez*ez||1,t=clamp(((e.x-s[0])*ex+(e.z-s[1])*ez)/l,0,1),d=(e.x-s[0]-ex*t)**2+(e.z-s[1]-ez*t)**2;if(d<bd){bd=d;b=s}}
  let nx=-(b[3]-b[1]),nz=b[2]-b[0];const l=Math.hypot(nx,nz)||1;nx/=l;nz/=l;if((x-b[0])*nx+(z-b[1])*nz<0){nx=-nx;nz=-nz}for(const k of[1,-1])for(let d=.6;d<13;d+=.6){const X=e.x+nx*d*k,Z=e.z+nz*d*k;if(onRoute(X,Z,2.8))continue;if(inBuilding(X,Z))break;e.x=X;e.z=Z;return e}return e}
function nearStop(x,z,R){if(!TR)return false;const s0=TR.by;for(const k of new Set([tkey(x-R,z-R),tkey(x+R,z-R),tkey(x-R,z+R),tkey(x+R,z+R)]))for(const s of s0.get(k)||[])if((s.x-x)**2+(s.z-z)**2<(R+(s.sh?1.6:0))**2)return true;return false}
function nearRack(x,z,R){const L=TR&&TR.rby&&TR.rby.get(tkey(x,z));if(L)for(const r of L){const dx=x-r[0],dz=z-r[1],c=Math.cos(r[2]),s=Math.sin(r[2]);if(Math.abs(dx*c-dz*s)<r[3]*.31+.3+R&&Math.abs(dx*s+dz*c)<1+R)return true}return false}
const emtLogo=new Image();emtLogo.src='logos/emt.svg';
function drawLogo(x,X,Y,w,white){const go=()=>{const h=w*411/629;if(!white){x.drawImage(emtLogo,X,Y,w,h);return}const c=document.createElement('canvas');c.width=Math.ceil(w);c.height=Math.ceil(h);const q=c.getContext('2d');q.drawImage(emtLogo,0,0,w,h);q.globalCompositeOperation='source-in';q.fillStyle='#fff';q.fillRect(0,0,w,h);x.drawImage(c,X,Y)};if(emtLogo.complete&&emtLogo.naturalWidth)go()}
function quadUV(o,c,tx,ty,tz,ux,uy,uz,w,h,r,W,H,l){const u0=r[0]/W,u1=(r[0]+r[2])/W,v1=1-r[1]/H,v0=1-(r[1]+r[3])/H;for(const [a,b] of[[-1,-1],[1,-1],[1,1],[-1,-1],[1,1],[-1,1]]){o.p.push(c[0]+tx*a*w/2+ux*b*h/2,c[1]+ty*a*w/2+uy*b*h/2,c[2]+tz*a*w/2+uz*b*h/2);o.u.push(a<0?u0:u1,b<0?v0:v1);o.c.push(l,l,l)}}
const uvGeo=o=>{const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(o.p,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(o.u,2));g.setAttribute('color',new THREE.Float32BufferAttribute(o.c,3));return g};
function buildBus(){if(!TR)return;
  const F=[],wh=[.8,.81,.79],bl=[.05,.33,.68],dk=[.012,.014,.016],gr=[.13,.135,.14],seat=[.03,.09,.28],yl=[.75,.55,.04],W=B_W/2,box=(x,y,z,sx,sy,sz,c,rx=0)=>F.push([UBOX,TM(x,y,z,0,sx,sy,sz,rx),c]),cyl=(x,y,z,r,h,c)=>F.push([new THREE.CylinderGeometry(r,r,h,8),TM(x,y,z),c]);
  const side=(sx,z0,z1,c)=>box(sx*(W-.03),.68,(z0+z1)/2,.06,.74,z1-z0,c),arch=[[AX_F-.62,AX_F+.62],[-AX_R-.62,-AX_R+.62]];
  // flanks: white with blue panels; the doors are on the right, which is -x
  for(const s of[-1,1]){const R=s<0;side(s,-5.8,arch[1][0],wh);if(R){side(s,arch[1][1],-.25,bl);side(s,1.25,arch[0][0],bl);side(s,arch[0][1],3.94,wh);side(s,5.26,5.8,wh)}else{side(s,arch[1][1],arch[0][0],bl);side(s,arch[0][1],5.8,wh)}
    for(const a of arch){box(s*(W-.03),1.02,(a[0]+a[1])/2,.06,.06,1.24,wh);box(s*(W-.35),.66,(a[0]+a[1])/2,.5,.7,1.24,dk)}
    for(const z of R?[-5.75,-4.2,-2.7,-1.3,-.3,1.3,2.6,3.9,5.3,5.72]:[-5.75,-4.2,-2.7,-1.2,.3,1.8,3.3,4.6,5.72])box(s*(W-.03),1.75,z,.06,1.42,.09,dk);
    box(s*(W-.03),2.6,0,.06,.34,11.6,dk);box(s*(W-.03),2.84,0,.06,.16,11.6,wh);box(s*(W-.02),2.84,.3,.07,.17,5,bl);
    for(const z of[-5.82,5.82])cyl(s*(W-.16),z<0?1.6:.68,z,.16,z<0?2.5:.74,wh);cyl(s*(W-.13),1.95,5.84,.1,1.9,dk);
    box(s*(W+.16),2.2,6.02,.1,.42,.2,dk);box(s*(W+.02),2.52,6,.3,.05,.06,dk);   // mirrors
    for(let z=-4.9;z<2.6;z+=.85){if(R&&z>-.6&&z<1.5)continue;if(Math.abs(z+AX_R)<.5)continue;for(const x of[.5,.95]){box(s*x,.78,z,.42,.08,.42,seat);box(s*x,1.12,z-.2,.42,.62,.06,seat)}box(s*.72,.55,z,.08,.4,.08,gr)}
    for(const z of[-3.6,-.5,1.5,3.2])cyl(s*.3,1.5,z,.018,2.3,yl)}
  box(0,.33,0,B_W-.14,.06,11.6,gr);box(0,2.9,0,B_W-.06,.08,11.7,wh);box(0,2.95,.3,B_W-.5,.06,11,wh);box(0,3.08,.9,1.9,.24,4.2,wh);box(0,3.02,-3.6,1.6,.14,1.6,[.5,.51,.5]);
  box(0,.68,5.93,B_W-.34,.74,.1,wh);box(0,.38,5.97,B_W-.4,.16,.08,gr);box(0,1.08,5.94,B_W-.24,.08,.1,dk);box(0,2.62,5.92,B_W-.2,.42,.08,dk);box(0,2.86,5.9,B_W-.3,.1,.14,wh);   // front
  box(0,.9,-5.95,B_W-.3,1.2,.08,wh);box(0,1.05,-5.99,1.5,.55,.04,gr);box(0,2.66,-5.95,B_W-.3,.5,.08,wh);for(const s of[-1,1])box(s*.95,2,-5.95,.4,1,.08,wh);   // back
  box(.72,.85,4.9,.5,.1,.5,seat);box(.72,1.3,4.66,.5,.85,.08,seat);box(.3,1,5.45,1.7,.34,.5,dk);F.push([new THREE.TorusGeometry(.23,.02,6,16),TM(.72,1.3,5.25,0,1,1,1,-1),dk]);box(0,1.1,4.15,.04,1.1,.9,gr);
  const M=mergeGeo(F),n=M.pos.length/3,dF=new Float32Array(n*3),dR=new Float32Array(n*3);for(let i=0;i<n;i++){const x=M.pos[i*3],y=M.pos[i*3+1],z=M.pos[i*3+2],j=(hash(Math.round(x*9)+Math.round(y*7)*3.1)-.5);if(z>4.9){const k=(z-4.9)/1.1;dF[i*3+2]=-k*(.4+.25*j)*(y<1.6?1:.45);dF[i*3+1]=k*j*.1}if(z<-5){const k=(-5-z)/1;dR[i*3+2]=k*(.4+.25*j)}}
  const wx=W-.16;BUST=CARS.length;CARS.push({name:'bus',bus:true,L:B_L,W:B_W,belt:1.05,roof:B_H,r:.48,share:0,liv:'bus',pos:Array.from(M.pos),nor:Array.from(M.nor),col:Array.from(M.col),tint:new Uint8Array(n),dF,dR,bn:n,wp:[[wx,AX_F],[-wx,AX_F],[wx,-AX_R],[-wx,-AX_R]],fixed:[.8,.8,.8]});
  // glass, lights, the people inside and the doors are meshes of their own, shared by every bus
  const G=[],gl=[.02,.035,.04],g=(x,y,z,sx,sy,sz,rx=0)=>G.push([UBOX,TM(x,y,z,0,sx,sy,sz,rx),gl]);for(const s of[-1,1])if(s>0)g(s*(W-.02),1.75,0,.02,1.38,11.5);else{g(s*(W-.02),1.75,-3,.02,1.38,5.5);g(s*(W-.02),1.75,2.6,.02,1.38,2.7);g(s*(W-.02),1.75,5.5,.02,1.38,.5)}
  g(0,1.77,5.95,B_W-.3,1.34,.02,-.03);g(0,2,-5.95,1.5,.9,.02);
  const E={pos:[],nor:[],col:[]},e=(x,y,z,a,b,c,k)=>obox(E,x,y,z,1,0,0,1,a,c,b,k);for(const s of[-1,1]){e(s*.5,2.84,-.2,.07,.015,5.2,[2.2,2.3,2.2]);e(s*.95,.72,5.99,.15,.1,.02,[7,6.6,5.6]);e(s*1.08,.95,-5.99,.07,.16,.02,[2.2,.06,.04]);e(s*.7,2.9,5.98,.05,.02,.02,[1.1,.5,.06])}
  const Rd=[],rc=[[.5,.1,.08],[.1,.2,.35],[.6,.55,.45],[.05,.05,.06],[.2,.35,.2],[.45,.3,.12]],who=(x,z,c,y=0)=>{Rd.push([UBOX,TM(x,1.12+y,z-.02,0,.4,.56,.24),c],[GEO.sph,TM(x,1.55+y,z,0,1.25,1.5,1.35),[.42,.27,.19]],[GEO.sph,TM(x,1.6+y,z-.03,0,1.3,1.35,1.3),[.04,.03,.02]],[UBOX,TM(x,.86+y,z+.2,0,.34,.14,.44),[.05,.06,.1]])};
  who(.72,4.9,[.08,.12,.3],.08);[[.5,-4.05],[-.95,-4.9],[.95,-1.5],[-.5,-1.5],[.5,.2],[-.95,1.95],[.95,1.9],[.5,1.05],[-.5,-4.05]].forEach(([x,z],i)=>who(x,z,rc[i%6]));
  const door=(open)=>{const P=[],D=(z,sx,a)=>{for(const k of[-1,1]){const M0=open?TM(-W-.18,1.5,z+k*.62,Math.PI/2*k*.9,.05,2.3,.62):TM(-W+.03,1.5,z+k*.33,0,.05,2.3,.62);P.push([UBOX,M0,dk]);const q=M0.clone().multiply(TM(0,.02,0,0,1.3,.8,.74));P.push([UBOX,q,[.05,.075,.085]])}};for(const z of DOORS)D(z);return toGeo(mergeGeo(P))};
  // what is written on it: the destinations in amber dots, the logo, the number on the back
  const c=document.createElement('canvas'),CW=c.width=1024,CH=c.height=384,x=c.getContext('2d'),T={};let k=0;
  const write=()=>{x.clearRect(0,0,CW,CH);k=0;for(const r of TR.runs)for(const [,to] of r.to){const id=r.n+'|'+to,X=(k%3)*336,Y=Math.floor(k/3)*72;k++;T[id]=[X,Y,328,64];x.fillStyle='#050505';x.fillRect(X,Y,328,64);x.fillStyle='#ffa52a';x.textBaseline='middle';x.textAlign='left';x.font='bold 54px Arial,sans-serif';x.fillText(r.n,X+6,Y+35);
        const t=to.toUpperCase().replace(/\s+/g,' ').replace(/ \(.*/,'');x.font='bold 34px Arial,sans-serif';x.fillText(t,X+78,Y+35,244);x.fillStyle='#050505';for(let i=0;i<328;i+=4)x.fillRect(X+i,Y,1,64);for(let j=0;j<64;j+=4)x.fillRect(X,Y+j,328,1)}
    drawLogo(x,4,224,220);x.fillStyle='#b3241c';x.font='bold 60px Arial,sans-serif';x.fillText('573',240,262);x.fillStyle='#22306f';x.font='bold 46px Arial,sans-serif';x.fillText('EMT Málaga',400,262)};write();
  const tx=new THREE.CanvasTexture(c);tx.colorSpace=THREE.SRGBColorSpace;tx.anisotropy=8;emtLogo.addEventListener('load',()=>{write();tx.needsUpdate=true});
  const sg={};for(const id in T){const o={p:[],u:[],c:[]},r=T[id],LG=[4,224,220,144],q=(c0,t,w,h,R,l)=>quadUV(o,c0,t[0],0,t[1],0,1,0,w,h,R,CW,CH,l);
    q([0,2.62,5.97],[1,0],1.95,.38,r,2.4);q([-W-.005,2.6,2.9],[0,1],1.2,.24,r,2.2);q([0,2.66,-6],[-1,0],.5,.36,[r[0],r[1],76,64],2.2);
    q([-.05,.76,5.99],[1,0],.42,.28,LG,.5);q([-.62,.56,5.99],[1,0],.26,.13,[236,232,116,60],.5);q([-W-.006,.7,-4.6],[0,1],.72,.48,LG,.5);q([W+.006,.7,-4.6],[0,-1],.72,.48,LG,.5);q([W+.006,.7,4.9],[0,-1],1.2,.28,[396,232,290,60],.5);q([.9,1.45,-6],[-1,0],.3,.15,[236,232,116,60],.5);sg[id]=uvGeo(o)}
  BUSG={glass:toGeo(mergeGeo(G)),glow:toGeo(E),riders:toGeo(mergeGeo(Rd)),shut:door(false),open:door(true),sg,
    gm:new THREE.MeshStandardMaterial({vertexColors:true,roughness:.05,metalness:.35,transparent:true,opacity:.62,depthWrite:false}),sgm:new THREE.MeshStandardMaterial({vertexColors:true,roughness:.06,metalness:.1,transparent:true,opacity:.34,depthWrite:false}),lm:new THREE.MeshBasicMaterial({vertexColors:true}),sm:new THREE.MeshBasicMaterial({map:tx,vertexColors:true,transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2,side:THREE.DoubleSide})};
  const warm=mkBus(TR.runs[0],0).c.mesh;warm.position.set(P.x,-60,P.z);warm.visible=false;scene.add(warm);BUSG.warm=warm;buildStops()}
function mkBus(r,s){const T=CARS[BUST],g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(T.pos,3));g.setAttribute('normal',new THREE.Float32BufferAttribute(T.nor,3));g.setAttribute('color',new THREE.Float32BufferAttribute(T.col,3));
  const m=new THREE.Mesh(g,carMat);m.rotation.order='YXZ';m.castShadow=m.receiveShadow=true;m.userData.own=true;const add=(G,M)=>{const q=new THREE.Mesh(G,M);m.add(q);return q},c={kind:'car',bus:true,x:0,z:0,a:0,hp:500,type:BUST,v0:0,vn:T.bn,dead:false,off:false,burn:0,parts:[],tile:null,v:0,st:0,df:0,dr:0,mesh:m,glass:30,pax:[]};
  c.wh=T.wp.map(([x,z])=>{const w=add(WHG,carMat);w.rotation.order='YXZ';w.scale.set(.45,T.r,T.r);w.position.set(x,T.r,z);return w});
  c.shut=add(BUSG.shut,carMat);c.open=add(BUSG.open,carMat);c.open.visible=false;c.riders=add(BUSG.riders,carMat);c.sign=add(BUSG.sg[r.n+'|'+r.to[0][1]],BUSG.sm);c.lit=add(BUSG.glow,BUSG.lm);c.win=add(BUSG.glass,BUSG.gm);c.win.renderOrder=2;
  c.L=[{x:0,z:0,r:26,c:[255,244,215],dir:0,half:.42,a:.95,stamp:-1},{x:0,z:0,r:9,c:[225,235,225],a:.4,stamp:-1}];
  const B={r,s,c,v:0,next:0,wait:0,n:3+rnd(9)|0,door:0,ob:99,blk:0,ot:rnd(5)|0,hk:0,quit:0,to:0};c.run=B;while(B.next<r.s.length&&r.s[B.next][0]-1.3<s)B.next++;
  for(let i=0;i<7;i++){const p={x:0,z:0,r:1.28,own:c,gone:false,hit:1.2,hh:2.9,tile:null};c.parts.push(p)}return B}
const _pf=[0,0],_pr=[0,0],_pn=[0,0];
// Going round something that will not move: between a and b metres the bus keeps 3.1 m further left, easing out and back over 10 m
const PASS=3.1,latAt=(p,s)=>{if(!p)return 0;const f=t=>{t=clamp(t/10,0,1);return t*t*(3-2*t)};return PASS*f(s-p.a)*(1-f(s-p.b))};
function pathB(r,p,s,o){const l=latAt(p,s);pathAt(r,s-.7,_pn);const x=_pn[0],z=_pn[1];pathAt(r,s+.7,_pn);const ux=_pn[0]-x,uz=_pn[1]-z,n=Math.hypot(ux,uz)||1;pathAt(r,s,o);if(l){o[0]+=uz/n*l;o[1]-=ux/n*l}return o}
function tryPass(B){const r=B.r,w=B.what.own,f=B.s+B_L/2-AX_F,o=[0,0];if(B.ob<9.5)return;let last=f+B.ob;const parts=[];for(let s=last;s<Math.min(r.len,last+40);s+=1.5){pathAt(r,s,o);for(const p of w.parts)if(!p.gone&&(p.x-o[0])**2+(p.z-o[1])**2<(1.5+p.r)**2)last=s}
  const p={a:B.s,b:last+9.5};if(p.b+12>r.len){B.noPass=w;return}
  for(const C of BUSES)if(C!==B&&Math.cos(C.c.a-B.c.a)<0&&Math.hypot(C.c.x-w.x,C.c.z-w.z)<75)return;   // somebody is coming the other way: wait
  for(let s=p.a+2;s<p.b+10;s+=1.5){pathB(r,p,s,o);if(inBuilding(o[0],o[1])){B.noPass=w;return}const c0=Math.floor((o[0]-2+OX)/CS),c1=Math.floor((o[0]+2+OX)/CS),r0=Math.floor((o[1]-2+OZ)/CS),r1=Math.floor((o[1]+2+OZ)/CS);
    for(let a=r0;a<=r1;a++)for(let b=c0;b<=c1;b++){const L=pgrid[a*GW+b];if(L)for(const q of L)if(!q.gone&&!(q.top<.5)&&(q.x-o[0])**2+(q.z-o[1])**2<(1.2+q.r)**2){B.noPass=w;return}}}
  B.pass=p;while(B.next<r.s.length&&r.s[B.next][0]-1.3<p.b+10)B.next++}
function busPose(B){const c=B.c,r=B.r;pathB(r,B.pass,B.s,_pf);pathB(r,B.pass,B.s-AX_F-AX_R,_pr);let a=Math.atan2(_pf[0]-_pr[0],_pf[1]-_pr[1]);if(B.s<AX_F+AX_R){pathAt(r,B.s+2,_pr);a=Math.atan2(_pr[0]-_pf[0],_pr[1]-_pf[1])}
  const da=Math.atan2(Math.sin(a-c.a),Math.cos(a-c.a));c.a=a;const sa=Math.sin(a),ca=Math.cos(a);c.x=_pf[0]-sa*AX_F;c.z=_pf[1]-ca*AX_F;c.v=B.v;relevel(c);busParts(c);
  pathB(r,B.pass,B.s+2,_pr);const w=Math.atan2(_pr[0]-_pf[0],_pr[1]-_pf[1])-a;c.st=mix(c.st,clamp(Math.atan2(Math.sin(w),Math.cos(w)),-.6,.6),.2);return da}
function busParts(c){const sa=Math.sin(c.a),ca=Math.cos(c.a);c.parts.forEach((p,i)=>{const k=(i-3)*1.56;p.x=c.x+sa*k;p.z=c.z+ca*k})}
function busDraw(c,dt){const m=c.mesh;m.position.set(c.x,c.yo||0,c.z);m.rotation.y=c.a;for(let i=0;i<4;i++){c.wh[i].rotation.x+=c.v*dt/CARS[BUST].r;if(i<2)c.wh[i].rotation.y=c.st}}
function busDoors(c,open){if(c.open.visible===open)return;c.open.visible=open;c.shut.visible=!open;from(c.x,c.z,c.gy).door()}
const busDoor=(c,i,o)=>{const sa=Math.sin(c.a),ca=Math.cos(c.a),x=-(B_W/2+o);return[c.x+ca*x+sa*DOORS[i],c.z-sa*x+ca*DOORS[i]]};
// pushes somebody out of a bus that drives by itself
function outOfBus(e,r){for(const B of BUSES){const c=B.c,dx=e.x-c.x,dz=e.z-c.z;if(dx*dx+dz*dz>64)continue;const sa=Math.sin(c.a),ca=Math.cos(c.a),lz=dx*sa+dz*ca,lx=dx*ca-dz*sa,px=B_W/2+r-Math.abs(lx),pz=B_L/2+r-Math.abs(lz);if(px<=0||pz<=0)continue;
    if(px<pz){const k=lx<0?-px:px;e.x+=ca*k;e.z-=sa*k}else{const k=lz<0?-pz:pz;e.x+=sa*k;e.z+=ca*k}}}
function addBus(r,s){const B=mkBus(r,s);busPose(B);for(const p of B.c.parts)props.push(p);B.c.mesh.visible=false;scene.add(B.c.mesh);BUSES.push(B);return B}
function dropBus(B,keep){const i=BUSES.indexOf(B);if(i>=0)BUSES.splice(i,1);B.c.run=null;const ps=new Set(B.c.parts);for(let j=props.length-1;j>=0;j--)if(ps.has(props[j]))props.splice(j,1);B.c.parts=[];if(!keep){scene.remove(B.c.mesh);B.c.mesh.geometry.dispose()}}
function clearBuses(){for(const B of BUSES.slice())dropBus(B);FLEE.length=0;if(P.car&&P.car.mesh){scene.remove(P.car.mesh);P.car.mesh.geometry.dispose()}}
// a new bus starts somewhere you cannot see
function spawnBus(min){let best=null,bs=-1;for(let i=0;i<24;i++){const r=TR.runs[rnd(TR.runs.length)|0],s=rnd(r.len-60);pathAt(r,s,_pf);const d=Math.hypot(_pf[0]-P.x,_pf[1]-P.z);if(d<min||d>900)continue;let o=999;for(const B of BUSES)o=Math.min(o,Math.hypot(B.c.x-_pf[0],B.c.z-_pf[1]));if(o<120)continue;
    let no=false;const inWay=c=>{for(let q=s;q<Math.min(r.len,s+400)&&!no;q+=5){pathAt(r,q,_pr);if((_pr[0]-c.x)**2+(_pr[1]-c.z)**2<30)no=true}};leftBus(inWay);polCars.forEach(inWay);if(no)continue;
    let h=0;for(const z of zombies)if(!z.dead&&(z.x-_pf[0])**2+(z.z-_pf[1])**2<1600)h++;const q=Math.min(o,500)-d*.6-h*20+(BUSES.some(B=>B.r.n===r.n)?0:150);if(q>bs||!best){bs=q;best=[r,s]}}
  return best?addBus(...best):null}
let busT=0;
// buses left behind are towed away once nobody can see them, unless you have driven them; until then no new bus is sent down the same road
const leftBus=f=>{for(const t of tiles.values())if(t.state==='ready'&&t.cars)for(let i=t.cars.length-1;i>=0;i--)if(t.cars[i].bus)f(t.cars[i],t,i)};
function tow(){while(!waveOn&&polCars.length&&Math.hypot(polCars[0].x-P.x,polCars[0].z-P.z)>scene.fog.far+10)clearPolice(polCars.length-1);   // so is a police roadblock that nobody needs any more
  leftBus((c,t,i)=>{if(c===P.car||c.looted||Math.hypot(c.x-P.x,c.z-P.z)<scene.fog.far+10)return;t.cars.splice(i,1);for(const p of c.parts)p.gone=true;t.dyn=t.dyn.filter(L=>L.car!==c);t.group.remove(c.mesh);c.mesh.geometry.dispose()})}
// The end of the line for this bus: it stops, the doors open, and everybody on board runs
function abandon(B){const c=B.c,t=tileOf(c.x,c.z);const n=B.n;dropBus(B,true);if(!t||t.state!=='ready'){scene.remove(c.mesh);c.mesh.geometry.dispose();return}
  c.v=0;c.tile=t;t.cars.push(c);t.group.add(c.mesh);c.mesh.visible=true;busDraw(c,0);if(!c.dead)carProps(c,t);busDoors(c,true);c.riders.visible=false;for(const L of c.L)t.dyn.push(Object.assign({dyn:'on',car:c,ph:0},L,{stamp:-1}));FLEE.push({c,n:n+1,t:.3,i:0});evt(c.x,c.z,22,.4,'scream')}
function updFlee(dt){for(let i=FLEE.length-1;i>=0;i--){const F=FLEE[i];F.t-=dt;if(F.t>0||(F.c===P.car&&Math.abs(F.c.v)>1))continue;F.t=.28;if(F.n--<=0||!F.c.tile||F.c.tile.state!=='ready'){FLEE.splice(i,1);continue}if(people.length>=PMAX+200)continue;
    const d=F.i===0?0:F.i%2,[x,z]=busDoor(F.c,d,.6);F.i++;const n=nearestNode(x,z,false);if(n<0)continue;const q=spawnPerson(x,z,n,null,true);let b=null,bd=1e9;for(const o of zombies)if(!o.dead){const e=(o.x-x)**2+(o.z-z)**2;if(e<bd){bd=e;b=o}}q.bag=false;scare(q,b?b.x:P.x,b?b.z:P.z,Math.sqrt(bd))}}
// how far the road ahead of a bus is free, and what is in the way
function busAhead(B){const c=B.c,r=B.r,D=Math.min(34,B.v*B.v/4+16),s0=B.s+B_L/2-AX_F,pts=[],o=[0,0];for(let d=.8;d<D;d+=1.4){pathB(r,B.pass,s0+d,o);pts.push([o[0],o[1],d])}let bd=99,bw=null;const R=D+3,fx=c.x+Math.sin(c.a)*6,fz=c.z+Math.cos(c.a)*6;
  const t=(x,z,rad,w)=>{if(Math.abs(x-fx)>R||Math.abs(z-fz)>R)return;const m=(1.42+rad)**2;for(const q of pts){if(q[2]>=bd)return;if((q[0]-x)**2+(q[1]-z)**2<m){bd=q[2];bw=w;return}}};
  if(!P.car)t(P.x,P.z,.4,P);else for(const k of[-.35,0,.35]){const L=CARS[P.car.type].L*k;t(P.car.x+Math.sin(P.car.a)*L,P.car.z+Math.cos(P.car.a)*L,1,P)}
  for(const q of people)if(q.state!=='dead'&&!(q.cl>0)&&q.state!=='bus')t(q.x,q.z,.3,q);for(const a of flowA)t(a.x,a.z,.25,a);
  for(const C of BUSES){if(C===B)continue;const same=Math.cos(C.c.a-c.a);if((same<-.5&&!B.pass)||(same<.6&&BUSES.indexOf(C)>BUSES.indexOf(B)))continue;for(const p of C.c.parts)t(p.x,p.z,1.1,C)}
  const seen=new Set();for(const q of pts){const c0=Math.floor((q[0]-2+OX)/CS),c1=Math.floor((q[0]+2+OX)/CS),r0=Math.floor((q[1]-2+OZ)/CS),r1=Math.floor((q[1]+2+OZ)/CS);for(let a=r0;a<=r1;a++)for(let b=c0;b<=c1;b++){const k=a*GW+b;if(seen.has(k))continue;seen.add(k);const L=pgrid[k];if(L)for(const p of L)if(!p.gone&&!(p.top<.5)&&p.own!==c)t(p.x,p.z,p.r-.25,p)}}
  B.ob=bd;B.what=bw}
function updBuses(dt){if(!TR||!BUSG)return;updFlee(dt);busT-=dt;if(busT<=0){busT=2.5;tow();if(BUSES.length<BUSN&&!waveOn)spawnBus(scene.fog.far+30)}
  for(let i=BUSES.length-1;i>=0;i--){const B=BUSES[i],c=B.c,r=B.r,d=Math.hypot(c.x-P.x,c.z-P.z),seen=d<scene.fog.far+25;c.mesh.visible=seen;
    if(c.dead){abandon(B);continue}
    if(d>950||(B.s>=r.len-2&&d>scene.fog.far+10)){dropBus(B);continue}
    const sim=d<230;if(sim&&++B.ot%5===0){busAhead(B);
      if(!B.quit){let h=0;for(const z of zombies){if(z.dead)continue;const e=(z.x-c.x)**2+(z.z-c.z)**2;if(e<150||(e<(z.grp?1600:700)&&(z.alert>0||z.grp||z.prey))){h=1;break}}if(h||c.hp<480)B.quit=1}}
    if(!sim)B.ob=99;if(B.pass&&B.s>B.pass.b+10)B.pass=null;
    const w0=B.ob<30&&B.what&&B.what.own&&B.what.own.kind==='car'&&B.what.own!==P.car&&!(Math.abs(B.what.own.v)>.1)&&B.what.own!==B.noPass&&!B.pass?B.what.own:null;if(w0&&sim&&B.v<.3&&!B.quit)tryPass(B);   // a dead vehicle in the lane: round it
    let vt=r.V[Math.min(r.V.length-1,Math.floor(B.s))],acc=1.25;
    const st=r.s[B.next],ds=st?st[0]-1.3-B.s:99;
    if(B.quit)vt=0;
    else{if(st)vt=Math.min(vt,Math.sqrt(2*1.15*Math.max(0,ds)));vt=Math.min(vt,B.creep>0&&(!B.what||B.what.state||B.what.g)?.8:Math.sqrt(2*2.6*Math.max(0,B.ob-(w0?10:2.2))),B.pass?4:99,Math.sqrt(2*1.2*Math.max(0,r.len-1-B.s)))}
    if(w0&&!B.pass&&B.ob<9.6&&B.s>20&&B.wait<=0&&!B.quit)vt=-1.3;
    if(B.wait>0){vt=0;B.wait-=dt;if(sim)board(B,dt);if(B.wait<=0){if(B.leave&&B.leave.n>0&&B.hold-->0)B.wait=.5;else{busDoors(c,false);B.next++}}}
    else if(st&&ds<.35&&B.v<.25&&!B.quit){B.wait=sim?rnd(7,11):6;B.hold=12;B.door=0;B.dt=.8;B.off=Math.min(B.n,rnd(4)|0);if(seen)busDoors(c,true);B.leave={n:0};callBoard(B,TR.stops[st[1]])}
    B.v=vt<B.v?Math.max(vt,B.v-(B.quit?5:3.2)*dt):Math.min(vt,B.v+acc*dt);if(vt>=0&&B.v<.02&&vt<.05)B.v=0;B.s+=B.v*dt;
    for(let k=r.to.length-1;k>0;k--)if(B.s>r.to[k][0]&&B.to<k){B.to=k;c.sign.geometry=BUSG.sg[r.n+'|'+r.to[k][1]]}
    busPose(B);if(B.creep>0)B.creep-=dt;if(seen&&B.v>0){for(const q of people)if(q.state!=='dead'&&(q.x-c.x)**2+(q.z-c.z)**2<70)outOfBus(q,.45);for(const a of flowA)if((a.x-c.x)**2+(a.z-c.z)**2<60){const e={x:a.x,z:a.z};outOfBus(e,.4);a.px+=(e.x-a.x)*.5;a.pz+=(e.z-a.z)*.5}}if(seen)busDraw(c,dt);if(B.quit&&B.v===0){abandon(B);continue}
    // something is in the way: the horn, then whoever it is gets a hint to step aside, and after half a minute everybody gets off
    if(B.v<.3&&B.ob<4&&B.wait<=0&&!B.quit){B.blk+=dt;const w=B.what;if(B.blk>1.5&&(B.hk-=dt)<=0){B.hk=rnd(3,5);if(d<90){const v=.16/(1+d/14);tone(330,330,.45,v,'sawtooth');tone(415,415,.45,v,'sawtooth')}}
      if(B.blk>5&&w&&(w.state||w.g)){B.creep=5;B.blk=3}   // too many people crossing: it edges forward at walking pace and they make way
      if(B.blk>1.2&&w&&w.state&&w!==P){const lx=(w.x-c.x)*Math.cos(c.a)-(w.z-c.z)*Math.sin(c.a),sd=lx>0?3.4:-3.4;const k=1.3*dt*Math.sign(sd);if(w.state==='calm'||w.state==='look'||w.state==='chat'){w.chat=null;w.so=null;w.wait=.5;go(w,w.x+Math.cos(c.a)*sd,w.z-Math.sin(c.a)*sd,1.9,dt,4)}else{w.x+=Math.cos(c.a)*k;w.z-=Math.sin(c.a)*k}}
      if(w&&w.own&&KIND[w.own.kind]&&B.blk>.6)damageProp(w.own,999);else if(B.blk>30)B.quit=1}else B.blk=Math.max(0,B.blk-dt*2)}
  // the nearest one is heard
  let bn=null,bd=70;for(const B of BUSES){const d=Math.hypot(B.c.x-P.x,B.c.z-P.z);if(d<bd){bd=d;bn=B}}if(SND.engine&&SND.engine.length){SND.bus=SND.engine;loop('bus',bn?.11*(1-bd/70)**1.6:0,bn?.34+bn.v*.03:.34,bn?420+900*(1-bd/70):400)}}
// people at the stop walk to the front door; the ones getting off come out of the middle one
function callBoard(B,s){const L=[];for(const q of people)if(q.bst===s.i&&q.state==='calm'&&!q.chat&&(q.x-s.x)**2+(q.z-s.z)**2<100)L.push(q);let m=Math.min(L.length,14-B.n);const [x,z]=busDoor(B.c,0,.5);for(const q of L){if(m--<=0)break;q.so={x,z,fx:B.c.x,fz:B.c.z,T:-1,to:9,dur:9,bus:B};q.wait=0;q.phone=0;B.leave.n++}}
function board(B,dt){const c=B.c,[x,z]=busDoor(c,0,.5);let n=0;for(let i=people.length-1;i>=0;i--){const q=people[i];if(!q.so||q.so.bus!==B)continue;if(q.state!=='calm'){q.so=null;continue}if((q.x-x)**2+(q.z-z)**2<1.3){B.n++;rmPerson(i)}else n++}B.leave.n=n;
  if(B.off>0&&(B.dt-=dt)<=0){B.dt=.9;B.off--;const [a,b]=busDoor(c,1,.6),nn=nearestNode(a,b,false);if(nn>=0&&people.length<PMAX+100){const q=spawnPerson(a,b,nn,null,true);q.yaw=c.a-Math.PI/2;q.wait=0;B.n--}}}
/* ---------- driving one yourself ---------- */
const busNear=c=>{const sa=Math.sin(c.a),ca=Math.cos(c.a),k=clamp((P.x-c.x)*sa+(P.z-c.z)*ca,-5,5);return[c.x+sa*k,c.z+ca*k]};
// parked cars in front of a bus are shoved aside
function moveProp(p,x,z){const at=f=>{const c0=Math.floor((p.x-p.r+OX)/CS),c1=Math.floor((p.x+p.r+OX)/CS),r0=Math.floor((p.z-p.r+OZ)/CS),r1=Math.floor((p.z+p.r+OZ)/CS);for(let r=r0;r<=r1;r++)for(let c=c0;c<=c1;c++)f(r*GW+c)};at(k=>{const a=pgrid[k],i=a?a.indexOf(p):-1;if(i>=0)a.splice(i,1)});p.x=x;p.z=z;at(k=>{(pgrid[k]||(pgrid[k]=[])).push(p)})}
function shoveCars(c){const sp=Math.abs(c.v);if(sp<1)return;const sa=Math.sin(c.a),ca=Math.cos(c.a);for(const t of tiles.values()){if(t.state!=='ready'||!t.cars||tileDist(t)>12)continue;for(const o of t.cars){if(o===c||o.bus||(o.x-c.x)**2+(o.z-c.z)**2>110)continue;const T=CARS[o.type],oa=Math.sin(o.a),oc=Math.cos(o.a),h=T.L/2-T.W/2*.9;let mx=0,mz=0,tq=0;
      for(const k of[-h,0,h]){const x=o.x+oa*k,z=o.z+oc*k,dx=x-c.x,dz=z-c.z,lz=dx*sa+dz*ca,lx=dx*ca-dz*sa,r=T.W/2+.4,pz=B_L/2+r-Math.abs(lz),px=B_W/2+r-Math.abs(lx);if(px<=0||pz<=0)continue;let ux,uz;if(px<pz&&Math.abs(lz)<B_L/2-.3){const s=lx<0?-px:px;ux=ca*s;uz=-sa*s}else{const s=(lz<0?-pz:pz),g=Math.min(.12,Math.abs(s)*.4)*(lx<0?-1:1);ux=sa*s+ca*g;uz=ca*s-sa*g}mx+=ux;mz+=uz;tq+=(uz*-oa+ux*oc)*k}
      const m=Math.hypot(mx,mz);if(m<1e-3)continue;carDetach(o);o.x+=mx;o.z+=mz;o.a+=clamp(tq*.12,-.05,.05);for(const k of[-h,0,h]){const e={x:o.x+Math.sin(o.a)*k,z:o.z+Math.cos(o.a)*k},ex=e.x,ez=e.z;wallsOnly(e,T.W/2);o.x+=(e.x-ex)*.7;o.z+=(e.z-ez)*.7}
      if(!o.parts.length)carProps(o,t);o.parts.forEach((p,i)=>{const k=i?h:-h;moveProp(p,o.x+Math.sin(o.a)*k,o.z+Math.cos(o.a)*k)});relevel(o);o.mesh.position.set(o.x,o.yo,o.z);o.mesh.rotation.y=o.a;c.v*=1-Math.min(.06,m*.12);
      if(!(o.bt>frameN)){o.bt=frameN+25;if(sp>4){o.df=Math.min(1,o.df+sp*.05);carDeform(o);c.hp-=sp*.5;c.df=Math.min(1,c.df+.06);carDeform(c);shake=Math.max(shake,.14);evt(o.x,o.z,26,.6,'bang')}from(o.x,o.z,o.gy).sheet()}}}}
function wallsOnly(e,r){const c0=Math.floor((e.x-r+OX)/CS),c1=Math.floor((e.x+r+OX)/CS),r0=Math.floor((e.z-r+OZ)/CS),r1=Math.floor((e.z+r+OZ)/CS);for(let a=r0;a<=r1;a++)for(let b=c0;b<=c1;b++){const L=wgrid[a*GW+b];if(L)for(const j of L){const i=j*4,ex=SEG[i+2]-SEG[i],ez=SEG[i+3]-SEG[i+1],t=clamp(((e.x-SEG[i])*ex+(e.z-SEG[i+1])*ez)/(ex*ex+ez*ez||1),0,1),dx=e.x-SEG[i]-ex*t,dz=e.z-SEG[i+1]-ez*t,d=Math.hypot(dx,dz);if(d<r&&d>1e-4){e.x+=dx/d*(r-d);e.z+=dz/d*(r-d)}}}}
// those who follow you get in when you stop beside them, up to eight
function busCrew(c){const still=Math.abs(c.v)<1;c.pax=c.pax.filter(q=>!q.gone&&q.state==='bus');for(const q of c.pax){q.x=c.x;q.z=c.z}if(c.open.visible!==still)busDoors(c,still);if(!still||c.pax.length>=8)return;
  for(const q of people){if(q.state!=='follow'||(q.x-c.x)**2+(q.z-c.z)**2>100)continue;const sa=Math.sin(c.a),ca=Math.cos(c.a),k=clamp((q.x-c.x)*sa+(q.z-c.z)*ca,-5,5);if((q.x-c.x-sa*k)**2+(q.z-c.z-ca*k)**2>12)continue;unseat(q);q.state='bus';q.moving=0;q.sp=0;c.pax.push(q);if(c.pax.length>=8)break}}
function busOut(c){c.pax.forEach((q,i)=>{if(q.gone||q.state!=='bus')return;const [x,z]=busDoor(c,i%2,.7+(i>>1)*.5),e={x,z};collide(e,.3);q.x=e.x;q.z=e.z;q.state='follow';q.node=-1});c.pax.length=0}
/* ---------- the stops ---------- */
function buildStops(){const Z=TOUCH?.5:1,c=document.createElement('canvas'),CW=c.width=2048*Z,CH=c.height=2048*Z,x=c.getContext('2d'),W=2048,S=TR.stops,cell=i=>[(i%33)*62+1,Math.floor(i/33)*342+1,58,338],name=i=>[(i%5)*409+1,1030+Math.floor(i/5)*36,405,34],post=[4,1754,180,288];x.scale(Z,Z);
  const write=()=>{x.fillStyle='#13296b';x.fillRect(0,0,W,W);x.textBaseline='middle';
    for(const s of S){const [X,Y,w,h]=cell(s.i);x.fillStyle='#1b3b93';x.fillRect(X,Y,w,h);x.textAlign='center';x.fillStyle='#fff';x.font='bold 25px Arial,sans-serif';x.fillText('BUS',X+w/2,Y+18,w-6);drawLogo(x,X+12,Y+34,34,true);
      const n=s.l.length,two=n>5,rh=two?Math.min(20,150/Math.ceil(n/2)):24;s.l.forEach((l,i)=>{const a=two?X+4+(i%2)*26:X+8,b=Y+62+(two?i>>1:i)*rh,bw=two?24:w-16;x.fillStyle='#f4f4f0';x.fillRect(a,b,bw,rh-2);x.fillStyle='#c8281e';x.font='bold '+(rh-3)+'px Arial,sans-serif';x.fillText(l,a+bw/2,b+rh/2,bw-2)});
      x.fillStyle='#e9eef2';x.fillRect(X+6,Y+216,w-12,82);x.fillStyle='#5a6a80';for(let k=0;k<12;k++)x.fillRect(X+10,Y+221+k*6,w-20-(k*7%13),2);x.fillStyle='#fff';x.font='13px Arial,sans-serif';x.fillText(s.code,X+w/2,Y+318);
      const q=name(s.i);x.fillStyle='#1b3b93';x.fillRect(...q);x.textAlign='left';x.fillStyle='#fff';x.font='bold 23px Arial,sans-serif';x.fillText(s.n,q[0]+10,q[1]+18,385)}
    const [X,Y,w,h]=post;x.fillStyle='#eef0ec';x.fillRect(X,Y,w,h);x.fillStyle='#2a347c';x.fillRect(X,Y,w,44);x.fillStyle='#fff';x.fillRect(X+4,Y+4,54,36);drawLogo(x,X+6,Y+5,50);x.font='bold 17px Arial,sans-serif';x.textAlign='left';x.fillText('Málaga',X+68,Y+23);
    const C=['#d52e25','#1f6fb5','#2c8f4a','#e39a1c','#7a3a8c'];TR.runs.forEach((r,i)=>{x.strokeStyle=C[i];x.lineWidth=3;x.beginPath();for(let k=0;k<r.p.length;k+=2){const a=X+90+r.p[k]*.068+(i%2)*2,b=Y+190+r.p[k+1]*.12+i;k?x.lineTo(a,b):x.moveTo(a,b)}x.stroke()});x.fillStyle='#333';for(let k=0;k<8;k++)x.fillRect(X+10+(k%2)*84,Y+60+(k>>1)*11,70,4)};write();
  const tx=new THREE.CanvasTexture(c);tx.colorSpace=THREE.SRGBColorSpace;tx.anisotropy=8;emtLogo.addEventListener('load',()=>{write();tx.needsUpdate=true});
  const o={p:[],u:[],c:[]},G=[];
  for(const s of S){const X=[Math.cos(s.yaw),-Math.sin(s.yaw)],Zd=[Math.sin(s.yaw),Math.cos(s.yaw)],at=(a,y,b)=>[s.x+X[0]*a+Zd[0]*b,y,s.z+X[1]*a+Zd[1]*b],q=(a,y,b,T,w,h,R,l)=>quadUV(o,at(a,y,b),T[0],0,T[1],0,1,0,w,h,R,W,W,l),nz=[-Zd[0],-Zd[1]];
    if(s.sh){for(const k of[-1,1]){q(1.93+k*.056,1.3,-.05,k>0?nz:Zd,1,1.6,post,.42);q(-1.93+k*.03,1.35,.52,k>0?nz:Zd,.3,1.75,cell(s.i),.5)}q(0,2.56,.795,X,2.9,.24,name(s.i),.6);q(0,2.56,.765,[-X[0],-X[1]],2.9,.24,name(s.i),.6);
      s.pv=G.length;for(const a of[-1.25,0,1.25])G.push([UBOX,TM(...at(a,1.25,-.62),s.yaw,1.2,1.85,.02),[.03,.05,.055]])}
    else for(const k of[-1,1])q(k*.076,1.42,0,k>0?nz:Zd,.4,2.34,cell(s.i),.5)}
  const sm=new THREE.Mesh(onTop(uvGeo(o)),new THREE.MeshBasicMaterial({map:tx,vertexColors:true}));scene.add(sm);STOPG={sm,gl:null};
  if(G.length){const g=new THREE.Mesh(onTop(toGeo(mergeGeo(G))),BUSG.sgm);g.renderOrder=2;scene.add(g);STOPG.gl=g;STOPG.p0=g.geometry.attributes.position.array.slice()}}
function stopTile(t,statics,LT,FP){for(const s of TR&&TR.by.get(t.k)||[]){const M=TM(s.x,0,s.z,s.yaw),B=(x,y,z,sx,sy,sz,c,rx=0)=>FP.push([UBOX,M.clone().multiply(TM(x,y,z,0,sx,sy,sz,rx)),c]),st=[.34,.35,.37],bl=[.02,.08,.36],at=(a,b)=>[s.x+Math.cos(s.yaw)*a+Math.sin(s.yaw)*b,s.z-Math.sin(s.yaw)*a+Math.cos(s.yaw)*b];
    if(!s.sh){B(0,.14,0,.17,.28,.44,st);B(0,1.45,0,.14,2.4,.44,bl);B(0,2.68,0,.16,.06,.46,st);statics(s.x,s.z,.28);const l=at(.8,.3);LT(l[0],l[1],4,[150,180,255],{a:.35});s.panes=null;continue}
    for(const x of[-1.93,1.93])FP.push([new THREE.CylinderGeometry(.055,.055,2.5,8),M.clone().multiply(TM(x,1.25,-.62)),st]);FP.push([new THREE.CylinderGeometry(.05,.05,3.9,8),M.clone().multiply(new THREE.Matrix4().makeRotationZ(Math.PI/2).setPosition(0,2.42,-.55)),st]);
    B(0,2.52,.02,4.1,.04,1.5,[.12,.15,.17],-.06);for(const x of[-2,-1,0,1,2])B(x,2.48,.02,.05,.09,1.5,st,-.06);B(0,2.56,.78,4.1,.27,.03,bl);
    B(1.93,1.3,-.05,.11,1.8,1.12,st);B(1.93,.2,-.05,.09,.42,.9,st);B(-1.93,1.35,.52,.055,1.86,.34,bl);B(-1.93,.22,.52,.05,.44,.06,st);
    B(0,.62,-.56,3.8,.06,.06,st);for(let i=0;i<4;i++){B(-1.2+i*.6,.47,-.33,.5,.04,.36,st);B(-1.2+i*.6,.53,-.48,.04,.14,.16,st);const p=at(-1.2+i*.6,-.3);t.seats.push({x:p[0],z:p[1],yaw:s.yaw,by:null,bench:true})}
    const e=at(1.93,-.05);statics(e[0],e[1],.45);const l=at(0,.1);LT(l[0],l[1],9,[215,228,255],{a:.6});
    const pane={kind:'pane',s,hp:30,x:s.x,z:s.z,dead:false,parts:[]};s.panes=pane;for(const a of[-1.5,-.5,.5,1.5]){const p=at(a,-.62),q={x:p[0],z:p[1],r:.28,own:pane,gone:false,hit:.5,hh:2.2,tile:t};addProp(q);t.props.push(q);pane.parts.push(q)}paneShow(s,true)}}
function paneShow(s,on){const g=STOPG&&STOPG.gl;if(!g)return;const a=g.geometry.attributes.position;for(let i=s.pv*36*3;i<(s.pv+3)*36*3;i++)a.array[i]=on?STOPG.p0[i]:i%3===1?-90:a.array[i];a.needsUpdate=true}
function breakPane(o){o.dead=true;for(const p of o.parts)p.gone=true;paneShow(o.s,false);from(o.x,o.z,o.gy).glass();const X=Math.cos(o.s.yaw),Z=-Math.sin(o.s.yaw);for(const a of[-1.2,0,1.2])burst(o.x+X*a,1.3,o.z+Z*a,10,6,2,2.5,.6);evt(o.x,o.z,18,.4,'bang');lure(o.x,o.z,26,8)}
function stopPeople(t,k){for(const s of TR&&TR.by.get(t.k)||[]){const n=nearestNode(s.x,s.z,false);if(n<0)continue;const m=Math.round(rnd(1,s.l.length>6?5:3.4)*Math.min(1,k*1.2));for(let i=0;i<m&&people.length<PMAX;i++){const a=rnd(-2.6,2.6),b=s.sh?rnd(.0,.5):rnd(-.5,.3),x=s.x+Math.cos(s.yaw)*a+Math.sin(s.yaw)*b,z=s.z-Math.sin(s.yaw)*a+Math.cos(s.yaw)*b;if(inBuilding(x,z)||(x-P.x)**2+(z-P.z)**2<4)continue;
      const q=spawnPerson(x,z,n,null,true);q.bst=s.i;q.wait=rnd(200,900);q.face=s.yaw+rnd(-.8,.8);q.noplan=true;q.bag=false;q.phone=Math.random()<.35?1:0}}}
/* ================= patinetes: electric scooters at the real bike racks =================
   All of them are one instanced mesh; the one you ride is a mesh of its own. Fast and almost silent, one hand for the pistol, and you fall if you hit something at speed. */
const SCOOTS=[],SCV=7,FALLV=3.3;let SCM=null,SCR=null;
const SCP=()=>{const dk=[.03,.032,.035],gr=[.3,.31,.33],wh=new THREE.CylinderGeometry(.115,.115,.05,14);wh.rotateZ(Math.PI/2);const hb=new THREE.CylinderGeometry(.045,.045,.056,8);hb.rotateZ(Math.PI/2);const bar=new THREE.CylinderGeometry(.014,.014,.46,8);bar.rotateZ(Math.PI/2);const grip=new THREE.CylinderGeometry(.019,.019,.12,8);grip.rotateZ(Math.PI/2);
  return[[wh,TM(0,.115,.5),dk],[wh,TM(0,.115,-.5),dk],[hb,TM(0,.115,.5),gr],[hb,TM(0,.115,-.5),gr],[UBOX,TM(0,.14,-.03,0,.17,.05,.66),[1,1,1]],[UBOX,TM(0,.169,-.03,0,.145,.008,.6),dk],[UBOX,TM(0,.235,-.49,0,.07,.02,.24,.25),dk],[UBOX,TM(0,.2,.38,0,.07,.05,.24,-.5),[1,1,1]],
    [new THREE.CylinderGeometry(.024,.03,.95,10),TM(0,.62,.415,0,1,1,1,-.13),[1,1,1]],[UBOX,TM(0,.2,.48,0,.07,.16,.06,-.13),gr],[bar,TM(0,1.08,.355),dk],[grip,TM(.19,1.08,.355),[.05,.05,.05]],[grip,TM(-.19,1.08,.355),[.05,.05,.05]],[UBOX,TM(0,1.1,.36,0,.07,.03,.09,-.3),dk],[new THREE.CylinderGeometry(.006,.006,.3,5),TM(.07,.14,-.05,0,1,1,1,.5),gr]]};
const SCCOL=[[.72,.73,.7],[.1,.11,.12],[.08,.2,.36],[.72,.73,.7]];
function buildScooters(){if(!TR||!TR.racks)return;const geo=toGeo(mergeGeo(SCP()));
  TR.racks.forEach(([x,z,yaw,n,s],i)=>{const r={x,z,yaw,n,s,i};for(let k=0;k<s;k++){const o=(k-(n-1)/2)*.62,h=hash(x*3.7+z+k*5.3),c={x0:x+Math.cos(yaw)*o,z0:z-Math.sin(yaw)*o,a0:yaw+(h-.5)*.3,lie0:h<.13,i:SCOOTS.length,col:SCCOL[Math.floor(h*97)%4],prop:null,v:0,st:0,looted:false};if(c.lie0){c.x0+=Math.sin(yaw)*.5;c.z0+=Math.cos(yaw)*.5;c.a0+=1.2}SCOOTS.push(c)}TR.racks[i]=r});
  SCM=new THREE.InstancedMesh(geo,furnMatI,SCOOTS.length);SCM.castShadow=true;SCM.customDepthMaterial=INSTD;SCM.frustumCulled=false;const col=new THREE.Color();SCOOTS.forEach(s=>SCM.setColorAt(s.i,col.setRGB(...s.col)));scene.add(SCM);
  const E={pos:[],nor:[],col:[]};obox(E,0,.98,.425,1,0,0,1,.022,.012,.016,[7,6.8,6]);obox(E,0,.245,-.612,1,0,0,1,.02,.006,.012,[3,.08,.05]);obox(E,0,1.118,.355,1,0,0,1,.022,.03,.003,[.4,1.6,1.2]);
  SCR=new THREE.Mesh(geo.clone(),carMat);SCR.rotation.order='YXZ';SCR.castShadow=true;SCR.add(new THREE.Mesh(toGeo(E),new THREE.MeshBasicMaterial({vertexColors:true})));SCR.visible=false;SCR.userData.c0=geo.attributes.color.array.slice();scene.add(SCR);resetScoots()}
const _sd=new THREE.Object3D();_sd.rotation.order='YXZ';
function setScoot(s){relevel(s);_sd.position.set(s.x,(s.lie?.085:0)+s.yo,s.z);_sd.rotation.set(0,s.a,s.lie?1.5:.09);_sd.scale.setScalar(s===P.sc?0:1);_sd.updateMatrix();SCM.setMatrixAt(s.i,_sd.matrix);SCM.instanceMatrix.needsUpdate=true}
function propScoot(s,on){if(s.prop){unprop({prop:s.prop});s.prop=null}if(on&&!s.lie){s.prop={x:s.x,z:s.z,r:.2,top:.45,gone:false,tile:null,static:true,gy:lvf(s.x,s.z)?s.gy:undefined};addProp(s.prop)}}
function resetScoots(){if(!SCM)return;P.sc=null;P.dn=0;SCR.visible=false;for(const s of SCOOTS){s.x=s.x0;s.z=s.z0;s.a=s.a0;s.lie=s.lie0;s.v=0;s._x=undefined;propScoot(s,true);setScoot(s)}}
// a car or a bus that drives into parked ones knocks them over
function knockScoots(c,T){if(Math.abs(c.v)<1)return;const sa=Math.sin(c.a),ca=Math.cos(c.a);for(const s of SCOOTS){const dx=s.x-c.x,dz=s.z-c.z;if(s.lie||s===P.sc||dx*dx+dz*dz>60)continue;const lz=dx*sa+dz*ca,lx=dx*ca-dz*sa;if(Math.abs(lx)>T.W/2+.5||Math.abs(lz)>T.L/2+.6)continue;s.lie=true;const k=lx>0?.5:-.5;s.x+=ca*k+sa*.4*Math.sign(c.v);s.z+=-sa*k+ca*.4*Math.sign(c.v);s.a+=rnd(-1,1);propScoot(s,false);setScoot(s);from(s.x,s.z,s.gy).sheet()}}
function rackTile(t,FP,statics){if(!TR||!TR.racks)return;const st=[.36,.37,.39],tor=rackTile.t||(rackTile.t=new THREE.TorusGeometry(.31,.017,5,18)),hoop=rackTile.h||(rackTile.h=new THREE.TorusGeometry(.3,.022,6,12,Math.PI));const cols=[[.45,.05,.05],[.05,.14,.3],[.06,.06,.07],[.5,.5,.48],[.08,.25,.14]];
  for(const r of TR.racks){if(tkey(r.x,r.z)!==t.k)continue;const M=TM(r.x,0,r.z,r.yaw);for(let k=0;k<r.n;k+=2){const o=(k-(r.n-1)/2)*.62+.31;FP.push([hoop,M.clone().multiply(TM(o,.5,-.1,Math.PI/2)),st]);for(const e of[-.3,.3])FP.push([new THREE.CylinderGeometry(.022,.022,.5,6),M.clone().multiply(TM(o,.25,-.1+e)),st])}
    for(let k=r.s;k<r.n;k++){const o=(k-(r.n-1)/2)*.62,h=hash(r.x+k*3.1+r.z*1.7);if(h<.35)continue;const c=cols[Math.floor(h*50)%5],B=M.clone().multiply(TM(o,0,0,(h-.5)*.16)),b=(a,d,w=.018)=>{const A=new THREE.Vector3(...a),D=new THREE.Vector3(...d).sub(A),l=D.length();FP.push([new THREE.CylinderGeometry(w,w,l,6),B.clone().multiply(new THREE.Matrix4().compose(A.clone().addScaledVector(D,.5),new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0),D.normalize()),new THREE.Vector3(1,1,1))),w>.02?[.03,.03,.03]:c])};
      for(const z of[-.52,.52])FP.push([tor,B.clone().multiply(TM(0,.33,z,Math.PI/2)),[.025,.025,.025]]);b([0,.33,-.52],[0,.3,-.05]);b([0,.3,-.05],[0,.84,-.2]);b([0,.33,-.52],[0,.76,-.17]);b([0,.3,-.05],[0,.78,.36]);b([0,.78,-.18],[0,.84,.34]);b([0,.33,.52],[0,.96,.33]);b([-.26,.99,.33],[.26,.99,.33],.021);b([0,.86,-.3],[0,.87,-.08],.045);
      statics(r.x+Math.cos(r.yaw)*o,r.z-Math.sin(r.yaw)*o,.28,.45)}}}
/* ---------- riding ---------- */
function getOn(s){P.sc=s;s.v=0;s.st=0;propScoot(s,false);s.lie=false;P.x=s.x;P.z=s.z;P.yaw=P.by=s.a;P.cr=false;P.act=null;P.w=0;P.rel=0;P.aimK=0;setScoot(s);const a=SCR.geometry.attributes.color,c0=SCR.userData.c0;for(let i=0;i<c0.length;i+=3){const w=c0[i]>.99;a.array[i]=w?s.col[0]:c0[i];a.array[i+1]=w?s.col[1]:c0[i+1];a.array[i+2]=w?s.col[2]:c0[i+2]}a.needsUpdate=true;SCR.visible=true;
  if(!TIP.sc){TIP.sc=1;toast((TOUCH?'The stick rides':'W/S go and brake, A/D steer')+' · hit something fast and you fall',4200)}}
function getOff(fall){const s=P.sc;if(!s)return;const sa=Math.sin(s.a),ca=Math.cos(s.a);P.sc=null;SCR.visible=false;s.lie=!!fall;if(fall){s.x+=ca*.5-sa*.2;s.z+=-sa*.5-ca*.2;s.a+=rnd(.3,1)}propScoot(s,true);setScoot(s);if(!fall){P.x-=ca*.5;P.z+=sa*.5;collide(P,.4)}s.v=0;P.speed=0}
function fallOff(v){const s=P.sc;P.dvx=Math.sin(s.a)*v*.5;P.dvz=Math.cos(s.a)*v*.5;P.by=s.a;getOff(true);P.dn=.001;P.rel=0;sfx.sheet();shake=Math.max(shake,.2);evt(P.x,P.z,12,.2,'bang');alertNear(P.x,P.z,18,14,true);hurtP(4+(v-FALLV)*1.8)}
const DNT=1.5,dnF=()=>P.dn<.4?P.dn/.4:P.dn<.7?1:Math.max(0,1-(P.dn-.7)/(DNT-.7));   // down in under half a second, back on your feet a second later
function ride(dt,ix,iy){const s=P.sc,v0=s.v,hb=keys.Space?1:0;s.v+=(iy>0?(v0<0?9:5.2*(1-(v0/SCV)**2)):iy<0?(v0>0?-9:-2.2*(1+v0/1.4)):0)*Math.abs(iy)*dt;s.v-=s.v*((iy?0:.35)+hb*4+(P.grab>0?2.2:0))*dt;if(Math.abs(s.v)>.3||iy)s.v-=grade(P.x,P.z,Math.sin(s.a),Math.cos(s.a),P.gy)*8*dt;if(Math.abs(s.v)<.05&&!iy)s.v=0;s.v=clamp(s.v,-2,SCV*1.35);
  s.st+=(ix-s.st)*Math.min(1,dt*7);s.a-=s.st*clamp(s.v/2.2,-1,1)*(2.5-.16*Math.abs(s.v))*dt;const sa=Math.sin(s.a),ca=Math.cos(s.a),e={x:P.x+sa*s.v*dt,z:P.z+ca*s.v*dt,gy:P.gy},x=e.x,z=e.z,sp=Math.abs(s.v);collide(e,.3);
  const px=e.x-x,pz=e.z-z,pm=Math.hypot(px,pz);P.x=e.x;P.z=e.z;let hit=0;if(pm>1e-4){const al=Math.abs((px*sa+pz*ca)/pm);if(al>.55)hit=1;else s.v*=1-Math.min(.5,pm*3)}
  if(Math.abs(P.x)>HX-1.6||Math.abs(P.z)>HZ-1.6)s.v*=.5;
  const sg=Math.sign(s.v)||1;zC.near(P.x,P.z,1,q=>{if(hit||q.dead||q.rise>0)return;const dx=q.x-P.x,dz=q.z-P.z,f=(dx*sa+dz*ca)*sg;if(f<-.1||f>.95||Math.abs(dx*ca-dz*sa)>.48)return;hit=1;if(sp>FALLV){hurtZ(q,sp*7,sa*sg,ca*sg,3);sfx.chop();if(!q.dead){q.rise=1;q.dk='DB';q.at=null;q.yaw=Math.atan2(-sa*sg,-ca*sg)}}},P.gy);
  pG.near(P.x,P.z,2,q=>{if(hit||q.state==='dead'||q.cl>0||q.state==='follow')return;const dx=q.x-P.x,dz=q.z-P.z,f=(dx*sa+dz*ca)*sg,l=dx*ca-dz*sa;if(f>.9&&f<sp*.9&&Math.abs(l)<.7&&sp>2&&!q.cop){const k=(l>0?1:-1)*1.9*dt;q.x+=ca*k;q.z-=sa*k;return}   // they see you coming and step aside
    if(f<-.1||f>.8||Math.abs(l)>.42)return;hit=1;if(sp>FALLV&&!q.cop){unseat(q);q.pose=0;q.hidden=false;q.phone=0;q.chat=null;q.so=null;if(q.bag){q.bag=false;dropBag(q)}q.state='stun';q.stun=1.5;q.kx=sa*sg*4;q.kz=ca*sg*4;q.rage=!q.kid&&q.age!==4&&(q.fight||Math.random()<.45);P.rep--;from(q.x,q.z,q.gy).scream(1)}},P.gy);
  s.x=P.x;s.z=P.z;s.gy=P.gy;s._h=true;if(hit){if(sp>FALLV){fallOff(sp);return}s.v*=.2;if(pm<1e-4){P.x-=sa*s.v*dt;P.z-=ca*s.v*dt}}
  P.speed=sp;P.hid=false;P.by=s.a;if(sp>1.2&&!input.fire&&P.cd<-.5){let d=s.a-P.yaw;d=Math.atan2(Math.sin(d),Math.cos(d));P.yaw+=d*Math.min(1,dt*2.6)}
  s.nt=(s.nt||0)-dt;if(s.nt<=0){s.nt=.5;if(sp>2)alertNear(P.x,P.z,5,10,true)}}
function updRide(dt){if(!SCM)return;if(P.dn>0){P.dn+=dt;const k=Math.exp(-4*dt);P.x+=P.dvx*dt;P.z+=P.dvz*dt;P.dvx*=k;P.dvz*=k;collide(P,.4);if(P.dn>=DNT)P.dn=0}
  if(SND.engine&&SND.engine.length){SND.hum=SND.engine;const v=P.sc?Math.abs(P.sc.v):0;loop('hum',v>.3?.012+v*.004:0,1.5+v*.16,500+v*90)}}
/* ---------- the passages: walls, vaults, mouths, and the top over them ---------- */
function levelMesh(root,h){root.updateWorldMatrix(true,true);const v=new THREE.Vector3(),inv=new THREE.Matrix4();root.traverse(o=>{if(!o.geometry||o.isInstancedMesh)return;const g=o.geometry=o.geometry.clone(),p=g.attributes.position;inv.copy(o.matrixWorld).invert();for(let i=0;i<p.count;i++){v.fromBufferAttribute(p,i).applyMatrix4(o.matrixWorld);v.y+=h-H(v.x,v.z);v.applyMatrix4(inv);p.setXYZ(i,v.x,v.y,v.z)}p.needsUpdate=true;g.boundingSphere=null})}
// the bed, the banks, the bridges and the ramps of the Guadalmedina. C: solid things, E: things that glow
const RLT=[];
function buildRiver(C,E){const V=(x,z,y)=>[x,y-H(x,z),z],hill=(x,z)=>H(x,z,HG.hill),conc=[.5,.48,.44],low=[.33,.31,.28],cap=[.8,.79,.75],dark=[.2,.19,.18],pave=[.62,.59,.53],iron=[.66,.68,.68];
  const quad=(o,A,B,D,F,n,c)=>{for(const q of[A,B,D,A,D,F]){o.pos.push(...q);o.nor.push(...n);o.col.push(...c)}};
  // a bar between two points given with their real height
  const bar=(a,b,w,h,c,o=C)=>{const l=Math.hypot(b[0]-a[0],b[1]-a[1],b[2]-a[2])||1,hl=Math.hypot(b[0]-a[0],b[2]-a[2]),sx=hl>.01?-(b[2]-a[2])/hl:1,sz=hl>.01?(b[0]-a[0])/hl:0,ux=(b[0]-a[0])/l,uy=(b[1]-a[1])/l,uz=(b[2]-a[2])/l,tx=uy*sz,ty=uz*sx-ux*sz,tz=-uy*sx,P=(p,i,j)=>V(p[0]+sx*w*i+tx*h*j,p[2]+sz*w*i+tz*h*j,p[1]+ty*h*j),F=(i,j,k,m,n)=>quad(o,P(a,i,j),P(b,i,j),P(b,k,m),P(a,k,m),n,c);F(-1,-1,-1,1,[-sx,0,-sz]);F(1,-1,1,1,[sx,0,sz]);F(-1,1,1,1,[tx,Math.abs(ty)||1,tz]);F(-1,-1,1,-1,[-tx,-Math.abs(ty)||-1,-tz]);quad(o,P(a,-1,-1),P(a,1,-1),P(a,1,1),P(a,-1,1),[-ux,-uy,-uz],c);quad(o,P(b,-1,-1),P(b,1,-1),P(b,1,1),P(b,-1,1),[ux,uy,uz],c)};
  // ---- banks: a wall with a low white parapet. Open at the ramps, and only up to the bridge below one
  for(const side of[-1,1]){const X=z=>side<0?rW(z):rE(z),kind=z=>deckAt(X(z)+side*.1,z)?1:RAMPS.some(B=>B.side===-side&&Math.abs(z-B.zc)<3.2)?2:0;let z=-720,k=kind(z);
    while(z<719.9){let e=z;while(e<719.9&&(e===z||(e+720)%6>.01)&&kind(e+.25)===k)e+=.5;if(e===z)e+=.5;const x0=X(z),x1=X(e),f0=rF(z)-.4,f1=rF(e)-.4,h0=hill(x0+side*.3,z),h1=hill(x1+side*.3,e),n=[-side,0,0],t=.32*side,sh=.9+.16*hash(Math.round(z/6)*3.1+side);
      const c1=conc.map(v=>v*sh),t0=k===1?h0-CROWN+.05:h0+(k?0:.95),t1=k===1?h1-CROWN+.05:h1+(k?0:.95),m0=Math.min(t0,f0+1.3),m1=Math.min(t1,f1+1.3);
      quad(C,V(x0,z,f0),V(x1,e,f1),V(x1,e,m1),V(x0,z,m0),n,low);if(t0>m0)quad(C,V(x0,z,m0),V(x1,e,m1),V(x1,e,t1),V(x0,z,t0),n,c1);
      if(!k){quad(C,V(x0,z,h0+.5),V(x1,e,h1+.5),V(x1,e,t1),V(x0,z,t0),[-side*1.0001,0,0],cap);quad(C,V(x0,z,t0),V(x1,e,t1),V(x1+t,e,t1),V(x0+t,z,t0),[0,1,0],cap);quad(C,V(x0+t,z,h0-.4),V(x1+t,e,h1-.4),V(x1+t,e,t1),V(x0+t,z,t0),[side,0,0],cap)}
      addSeg(x0,z,x1,e,[Math.min(f0,f1)-3,k===1?Math.min(h0,h1)-CROWN-.05:k===2?Math.min(h0,h1)-.5:1e9]);z=e;k=kind(z+.25)}}
  for(const z of[-716,RWEIR])addSeg(rW(z),z,rE(z),z,[rF(z)-3,hill(rW(z)-2,z)-1]);
  // ---- the bed: earth in the middle, grass along the walls, a drain with a little water on each side; below the weir the water of the harbour stands in it
  const Ea={p:[],u:[]},Gr={p:[],u:[]},Wt={p:[],u:[]},flat=(o,A,B,D,F,y,s)=>{for(const q of[A,B,D,A,D,F]){o.p.push(...V(q[0],q[1],y===null?RLOW:rF(q[1])+y));o.u.push(q[0]/s,q[1]/s)}};
  const gw=z=>5.5+2.2*Math.sin(z*.045)+1.3*Math.sin(z*.17+1),ge=z=>5+2.4*Math.sin(z*.038+2)+1.2*Math.sin(z*.21);
  for(let z=-720;z<RWEIR;z+=3){const e=Math.min(RWEIR,z+3),c=[z=>rW(z),z=>rW(z)+gw(z),z=>(rW(z)+rE(z))/2,z=>rE(z)-ge(z),z=>rE(z)];for(let i=0;i<4;i++)flat(i===0||i===3?Gr:Ea,[c[i](z),z],[c[i](e),e],[c[i+1](e),e],[c[i+1](z),z],0,i===0||i===3?18:5)}
  for(let z=RWEIR-1;z<720;z+=6){const e=Math.min(720,z+6);flat(Wt,[rW(z),z],[rW(e),e],[rE(e),e],[rE(z),z],null,18)}
  {const z=RWEIR,f=rF(z);for(let x=rW(z);x<rE(z)-.1;x+=3){const e=Math.min(rE(z),x+3);bar([x,f+.25,z],[e,f+.25,z],.35,.45,conc)}}
  for(const D of RIVER.drains){const at=z=>{for(let i=0;i+1<D.length;i++){const [a,p]=D[i],[b,q]=D[i+1];if(z>=Math.min(p,q)&&z<=Math.max(p,q)&&p!==q)return a+(b-a)*(z-p)/(q-p)}return null};
    for(let z=-312;z<RWEIR-1;z+=6){const e=Math.min(RWEIR-1,z+6),a=at(z),b=at(e);if(a===null||b===null)continue;const s=a<(rW(z)+rE(z))/2?-1:1,lim=(x,z)=>clamp(x,rW(z)+2,rE(z)-2),x0=lim(a,z),x1=lim(b,e);
      for(const [d0,d1,y,o] of[[-1.3,-.75,.1],[.75,1.3,.1]])quad(C,V(x0+d0,z,rF(z)+y),V(x1+d0,e,rF(e)+y),V(x1+d1,e,rF(e)+y),V(x0+d1,z,rF(z)+y),[0,1,0],pave);flat(Wt,[x0-.75,z],[x1-.75,e],[x1+.75,e],[x0+.75,z],.05,6)}}
  const mesh=(o,mat)=>{const S=new Map();for(let i=0;i<o.p.length;i+=9){const k=Math.floor(o.p[i+2]/240);let q=S.get(k);if(!q)S.set(k,q={p:[],u:[]});for(let j=0;j<9;j++)q.p.push(o.p[i+j]);for(let j=i/3*2;j<i/3*2+6;j++)q.u.push(o.u[j])}
    for(const q of S.values()){const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(q.p,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(q.u,2));const N=new Float32Array(q.p.length);for(let i=1;i<N.length;i+=3)N[i]=1;g.setAttribute('normal',new THREE.BufferAttribute(N,3));const m=new THREE.Mesh(g,mat);m.receiveShadow=true;m.matrixAutoUpdate=false;scene.add(m);RHIDE.push(m)}};
  mesh(Ea,lit(new THREE.MeshStandardMaterial({map:TX.earth,normalMap:TX.earthN,normalScale:new THREE.Vector2(1.2,1.2),color:new THREE.Color(1.5,1.5,1.5),roughness:1,side:THREE.DoubleSide})));
  mesh(Gr,lit(new THREE.MeshStandardMaterial({map:TX.grass,normalMap:TX.grassN,normalScale:new THREE.Vector2(1.3,1.3),color:new THREE.Color(1.15,1.4,.62),roughness:1,side:THREE.DoubleSide})));mesh(Wt,waterMat);
  // ---- bridges
  for(const D of DK){const at=(t,d)=>[D.ax+D.ux*t-D.uz*d,D.az+D.uz*t+D.ux*d],top=(t,d)=>hill(...at(t,d)),foot=D.hw<4,lat=/Alemanes|Trinidad/.test(D.name),st=1.5,inR=(t,d)=>inRiver(...at(t,d),.25),thick=foot?.45:CROWN;
    for(let t=-3;t<D.L+3;t+=st){const e=t+st;for(let j=0;j<4;j++){const d0=-D.hw+j*D.hw/2,d1=d0+D.hw/2;if(!inR(t+st/2,(d0+d1)/2))continue;const q=(t,d)=>V(...at(t,d),top(t,d)-thick);quad(C,q(t,d0),q(e,d0),q(e,d1),q(t,d1),[0,-1,0],dark)}}
    for(const g of[-1,1]){const d=g*D.hw,n=[-D.uz*g,0,D.ux*g];let ta=-6,tb=D.L+6;while(ta<tb&&!inR(ta,d))ta+=.1;while(tb>ta&&!inR(tb,d))tb-=.1;const np=Math.max(1,Math.round((tb-ta)/st));   // from bank to bank
      for(let i=0;i<np;i++){const t=ta+(tb-ta)*i/np,e=ta+(tb-ta)*(i+1)/np;const q=(t,y)=>V(...at(t,d),top(t,d)+y);quad(C,q(t,-thick),q(e,-thick),q(e,.1),q(t,.1),n,lat?iron:cap);const a=at(t,d),b=at(e,d);addSeg(a[0],a[1],b[0],b[1],[top(t,d)-thick-.1,1e9]);
        const P=(t,y,o=0)=>{const q=at(t,d-g*o);return[q[0],top(t,d)+y,q[1]]};
        if(lat){bar(P(t,1.32),P(e,1.32),.09,.07,iron);bar(P(t,.05),P(e,.05),.09,.09,iron);bar(P(t,.05),P(t,1.32),.05,.05,iron);const k=i&1;bar(P(t,k?1.3:.08),P(e,k?.08:1.3),.045,.045,iron)}   // a lattice girder on each side
        else if(foot){bar(P(t,1.02),P(e,1.02),.04,.04,[.2,.21,.22]);bar(P(t,0),P(t,1),.035,.035,[.2,.21,.22]);for(const y of[.3,.65])bar(P(t,y),P(e,y),.015,.015,[.2,.21,.22])}
        else{bar(P(t,.22,.15),P(e,.22,.15),.16,.22,cap);bar(P(t,.98,.15),P(e,.98,.15),.05,.05,iron);bar(P(t,.4,.15),P(t,.98,.15),.05,.05,iron)}}}
    // the gates at both ends of Puente de los Alemanes: lattice posts with lanterns, an arch between them and a white board
    if(/Alemanes/.test(D.name))for(const t of[2.2,D.L-2.2]){const P=(d,y,o=0)=>{const q=at(t+o,d);return[q[0],top(t,0)+y,q[1]]},w=D.hw+.1;
      for(const g of[-1,1]){for(const o of[-.16,.16])for(const d of[-.16,.16])bar(P(g*w+d,0,o),P(g*w+d,4.1,o),.03,.03,iron);for(let y=0;y<4;y+=.5)for(const o of[-.16,.16]){bar(P(g*w-.16,y,o),P(g*w+.16,y+.5,o),.018,.018,iron);bar(P(g*w+.16,y,o),P(g*w-.16,y+.5,o),.018,.018,iron)}
        bar(P(g*w,4.1),P(g*w,4.45),.06,.06,iron);bar(P(g*w,4.45),P(g*w,4.9),.15,.15,[3.4,2.5,1.5],E);bar(P(g*w,4.9),P(g*w,5.1),.19,.19,[.2,.21,.22])}
      const N=10,A=(i,r)=>{const a=Math.PI*i/N;return P(-Math.cos(a)*(w-.1)*r,3.5+Math.sin(a)*1.15*r)};for(let i=0;i<N;i++){bar(A(i,1),A(i+1,1),.05,.04,iron);bar(A(i,.84),A(i+1,.84),.05,.04,iron);bar(A(i,i&1?1:.84),A(i+1,i&1?.84:1),.02,.02,iron)}
      bar(P(-.75,3.65),P(.75,3.65),.03,.42,[.85,.85,.82]);const q=at(t,0);RLT.push([q[0],q[1],undefined,9])}
    // pillars, and a lamp below the wide ones
    if(D.hw>5.5&&!/Aurora/.test(D.name)){const rows=D.hw>8?[.34,.66]:[.5];for(const f of rows){const nc=Math.max(2,Math.round(D.hw*2/6));for(let i=0;i<nc;i++){const d=-D.hw+1.2+(2*D.hw-2.4)*i/(nc-1),q=at(D.L*f,d),y0=rF(q[1])-.4,y1=top(D.L*f,d)-thick+.05,N=8,r=.5;if(!inRiver(...q,-1))continue;
            for(let k=0;k<N;k++){const a=k/N*6.2832,b=(k+1)/N*6.2832,A=[q[0]+Math.cos(a)*r,q[1]+Math.sin(a)*r],B=[q[0]+Math.cos(b)*r,q[1]+Math.sin(b)*r],m=(a+b)/2;quad(C,V(...A,y0),V(...B,y0),V(...B,y1),V(...A,y1),[Math.cos(m),0,Math.sin(m)],conc);if(k%2===0){const c=(k+2)/N*6.2832;addSeg(A[0],A[1],q[0]+Math.cos(c)*r,q[1]+Math.sin(c)*r,[y0-3,y1-.3])}}}
          const a=at(D.L*f,-D.hw+.6),b=at(D.L*f,D.hw-.6);bar([a[0],top(D.L*f,-D.hw)-thick-.25,a[1]],[b[0],top(D.L*f,D.hw)-thick-.25,b[1]],.55,.3,conc)}}
    if(D.hw>5.5)for(const d of D.hw>12?[-9,9]:[0]){const q=at(D.L/2,d),y=top(D.L/2,d)-thick-.04,a=at(D.L/2-.9,d),b=at(D.L/2+.9,d);bar([a[0],y,a[1]],[b[0],y,b[1]],.16,.03,[3,2.4,1.5],E);RLT.push([q[0],q[1],rF(q[1]),12])}}
  // Puente de la Aurora rests on three shallow concrete arches
  {const D=DK.find(D=>/Aurora/.test(D.name));if(D){const at=(t,d)=>[D.ax+D.ux*t-D.uz*d,D.az+D.uz*t+D.ux*d];for(const d of[-D.hw+.4,0,D.hw-.4])for(let i=0;i<12;i++){const q=i=>{const t=2+(D.L-4)*i/12,p=at(t,d),u=(i/6-1)**2;return[p[0],hill(...p)-CROWN-.15-1.9*u,p[1]]},a=q(i),b=q(i+1);bar(a,b,.3,.2,cap);quad(C,V(a[0],a[2],a[1]),V(b[0],b[2],b[1]),V(b[0],b[2],hill(b[0],b[2])-CROWN),V(a[0],a[2],hill(a[0],a[2])-CROWN),[-D.uz*Math.sign(d||1),0,D.ux*Math.sign(d||1)],conc)}}}
  // ---- ramps
  for(const B of RAMPS){const P=(s,d)=>boreAt(B,s,d),f=s=>floorOf(B,s),far=Math.abs(P(3,B.w)[0]-(rW(P(3,0)[1])+rE(P(3,0)[1]))/2)<Math.abs(P(3,-B.w)[0]-(rW(P(3,0)[1])+rE(P(3,0)[1]))/2)?1:-1,nx=B.side,wb=-far*(B.w+.2);   // far: the side towards the middle of the river; wb: up against the bank
    for(let s=0;s<B.len-.01;s+=1.5){const e=Math.min(B.len,s+1.5),b0=rF(P(s,0)[1])-.3,b1=rF(P(e,0)[1])-.3,q=(s,d,y)=>{const p=P(s,d);return V(p[0],p[1],y)},d=far*B.w,o=far*(B.w+.28),h=s<7?.95:.8;
      quad(C,q(s,wb,f(s)),q(e,wb,f(e)),q(e,d,f(e)),q(s,d,f(s)),[0,1,0],[.72,.69,.62]);const on=f(s)-b0>.75,h0=on?h:0,h1=on?h:0;
      quad(C,q(s,o,b0),q(e,o,b1),q(e,o,f(e)+h1),q(s,o,f(s)+h0),[nx,0,0],conc);if(on){quad(C,q(s,d,f(s)),q(e,d,f(e)),q(e,d,f(e)+h1),q(s,d,f(s)+h0),[-nx,0,0],cap);quad(C,q(s,d,f(s)+h0),q(e,d,f(e)+h1),q(e,o,f(e)+h1),q(s,o,f(s)+h0),[0,1,0],cap);const A=P(s,far*(B.w+.14)),Z=P(e,far*(B.w+.14));addSeg(A[0],A[1],Z[0],Z[1],[b0-3,1e9])}}
    const A=P(0,far*(B.w+.28)),Z=P(0,wb),y=f(0);quad(C,V(...A,rF(A[1])-.3),V(...Z,rF(Z[1])-.3),V(...Z,y+.95),V(...A,y+.95),[0,0,-B.dir],conc);const A2=P(.25,far*(B.w+.28)),Z2=P(.25,wb);quad(C,V(...A2,y),V(...Z2,y),V(...Z2,y+.95),V(...A2,y+.95),[0,0,B.dir],cap);quad(C,V(...A,y+.95),V(...Z,y+.95),V(...Z2,y+.95),V(...A2,y+.95),[0,1,0],cap);addSeg(A[0],A[1],Z[0],Z[1],[rF(A[1])-3,1e9])}}
// walls, towers, stairs and gates of the Castillo de Gibralfaro, and the Coracha down the hill
function buildCastle(){if(!CAS)return;const M={st:{p:[],n:[],u:[]},br:{p:[],n:[],u:[]},fl:{p:[],n:[],u:[]}},C={pos:[],nor:[],col:[]},IN=[345,-478],V=(x,z,y)=>[x,y-H(x,z),z],F=(B,s)=>floorOf(B,s);
  // one face: corners with their real height, and how many metres of picture they get (u along, v up)
  const quad=(o,A,B,D,E,n,uv)=>{for(const i of[0,1,2,0,2,3]){const q=[A,B,D,E][i];o.p.push(...V(q[0],q[2],q[1]));o.n.push(...n);o.u.push(uv[i][0]/2.4,uv[i][1]/2.4)}};
  const face=(o,a,b,ya,yb,ta,tb,n,ua,ub)=>quad(o,[a[0],ya,a[1]],[b[0],yb,b[1]],[b[0],tb,b[1]],[a[0],ta,a[1]],n,[[ua,ya],[ub,yb],[ub,tb],[ua,ta]]);
  const flat=(o,P)=>{for(let i=2;i<P.length;i++)for(const q of[P[0],P[i-1],P[i]]){o.p.push(...V(q[0],q[2],q[1]));o.n.push(0,1,0);o.u.push(q[0]/2.4,q[2]/2.4)}};
  const block=(o,x,z,y0,y1,tx,tz,ht,hn,top=0)=>{const nx=-tz,nz=tx,c=(a,b,k=1)=>[x+tx*ht*a*k+nx*hn*b*k,z+tz*ht*a*k+nz*hn*b*k],K=[[-1,1],[1,1],[1,-1],[-1,-1]];for(let i=0;i<4;i++){const a=c(...K[i]),b=c(...K[(i+1)%4]),m=[(K[i][0]+K[(i+1)%4][0])/2,(K[i][1]+K[(i+1)%4][1])/2],n=[tx*m[0]+nx*m[1],0,tz*m[0]+nz*m[1]],l=Math.hypot(b[0]-a[0],b[1]-a[1]);face(o,a,b,y0,y0,y1,y1,n,0,l);if(top)for(const q of[[a,y1],[b,y1],[[x,z],y1+top]]){o.p.push(...V(q[0][0],q[0][1],q[1]));o.n.push(n[0]*.75,.66,n[2]*.75);o.u.push((q[0][0]+q[0][1])/2.4,q[1]/2.4)}}if(!top)flat(o,K.map(k=>{const q=c(...k);return[q[0],y1,q[1]]}))};
  // the outline of a walk, in short pieces with the way out of it
  const outline=B=>{const o=[],add=(a,b,sa,sb,n)=>o.push({a,b,sa,sb,n});
    if(B.poly){const P=B.p,c=P.reduce((m,q)=>[m[0]+q[0]/P.length,m[1]+q[1]/P.length],[0,0]);for(let i=0;i<P.length;i++){const a=P[i],b=P[(i+1)%P.length],L=Math.hypot(b[0]-a[0],b[1]-a[1]),k=Math.ceil(L/.8);let n=[(b[1]-a[1])/L,-(b[0]-a[0])/L];if(inPoly(B.poly,(a[0]+b[0])/2+n[0]*.05,(a[1]+b[1])/2+n[1]*.05))n=[-n[0],-n[1]];for(let j=0;j<k;j++)add([mix(a[0],b[0],j/k),mix(a[1],b[1],j/k)],[mix(a[0],b[0],(j+1)/k),mix(a[1],b[1],(j+1)/k)],0,0,n)}return o}
    const P=B.p,w=B.w,nr=i=>{const a=P[i],b=P[i+1],L=Math.hypot(b[0]-a[0],b[1]-a[1]);return[-(b[1]-a[1])/L,(b[0]-a[0])/L]},arc=(c,s,t0,t1)=>{const k=Math.max(1,Math.ceil(Math.abs(t1-t0)*w/.7));for(let j=0;j<k;j++){const u=mix(t0,t1,j/k),v=mix(t0,t1,(j+1)/k),m=(u+v)/2;add([c[0]+Math.cos(u)*w,c[1]+Math.sin(u)*w],[c[0]+Math.cos(v)*w,c[1]+Math.sin(v)*w],s,s,[Math.cos(m),Math.sin(m)])}};
    for(const g of[1,-1]){for(let i=0;i+1<P.length;i++){const n=nr(i).map(v=>v*g),L=B.s[i+1]-B.s[i],k=Math.ceil(L/.8),a=P[i],b=P[i+1];for(let j=0;j<k;j++){const q=t=>[mix(a[0],b[0],t)+n[0]*w,mix(a[1],b[1],t)+n[1]*w];add(q(j/k),q((j+1)/k),B.s[i]+L*j/k,B.s[i]+L*(j+1)/k,n)}
        if(i+2<P.length){const m=nr(i+1).map(v=>v*g);let t0=Math.atan2(n[1],n[0]),d=Math.atan2(n[0]*m[1]-n[1]*m[0],n[0]*m[0]+n[1]*m[1]);if(d*g<0&&Math.abs(d)>.02)arc(b,B.s[i+1],t0,t0+d)}}}
    if(!B.stair){const n=nr(0),t=Math.atan2(n[1],n[0]);arc(P[0],0,t,t+Math.PI);const m=nr(P.length-2),v=Math.atan2(m[1],m[0]);arc(P[P.length-1],B.len,v-Math.PI,v)}
    else for(const [i,s,g] of[[0,0,-1],[P.length-1,B.len,1]]){const n=nr(Math.min(i,P.length-2)),d=[n[1]*g,-n[0]*g],c=P[i];add([c[0]+n[0]*w,c[1]+n[1]*w],[c[0]-n[0]*w,c[1]-n[1]*w],s,s,d)}
    return o.filter(q=>{const x=(q.a[0]+q.b[0])/2-q.n[0]*.0+q.n[0]*.05,z=(q.a[1]+q.b[1])/2+q.n[1]*.05;if(B.poly)return true;const r=inBore(B,x,z);return!r||Math.abs(r[1])>w-.03})};
  for(const B of WALK){let run=0;
    for(const q of outline(B)){const mx=(q.a[0]+q.b[0])/2,mz=(q.a[1]+q.b[1])/2,ox=mx+q.n[0]*.3,oz=mz+q.n[1]*.3,fa=F(B,q.sa),fb=F(B,q.sb),f=(fa+fb)/2,l=Math.hypot(q.b[0]-q.a[0],q.b[1]-q.a[1]),g=H(ox,oz),n=[q.n[0],0,q.n[1]];let y0=g-.6,skip=false;
      for(const N of WALK){if(N===B)continue;const r=inBore(N,ox,oz);if(!r||Math.abs(r[1])>N.w)continue;const fn=F(N,r[0]);if(fn>f-.8)skip=true;else y0=Math.max(y0,fn-.3)}if(skip)continue;
      const G=gateAt(mx,mz);if(G)y0=Math.max(y0,g+G.h);const ua=run,ub=run+=l;
      if(f-g<.6){if(f-g>.02)face(M.st,q.a,q.b,g-.5,g-.5,fa,fb,n,ua,ub);continue}   // the foot of a stair
      const hi=!B.stair&&(B.poly||(mx-IN[0])*q.n[0]+(mz-IN[1])*q.n[1]>0),ph=hi?.82:.5,t=.34,ai=[q.a[0]-q.n[0]*t,q.a[1]-q.n[1]*t],bi=[q.b[0]-q.n[0]*t,q.b[1]-q.n[1]*t];
      face(M.st,q.a,q.b,y0,y0,fa+ph,fb+ph,n,ua,ub);face(M.st,bi,ai,fb,fa,fb+ph,fa+ph,[-n[0],0,-n[2]],ub,ua);quad(M.br,[q.a[0],fa+ph,q.a[1]],[q.b[0],fb+ph,q.b[1]],[bi[0],fb+ph,bi[1]],[ai[0],fa+ph,ai[1]],[0,1,0],[[ua,0],[ub,0],[ub,t],[ua,t]]);
      if(hi&&Math.floor(ua/1.75)!==Math.floor(ub/1.75)){const tx=(q.b[0]-q.a[0])/l,tz=(q.b[1]-q.a[1])/l,k=Math.floor(ub/1.75)*1.75-ua,x=q.a[0]+tx*k-q.n[0]*.19,z=q.a[1]+tz*k-q.n[1]*.19,y=f+ph;block(M.st,x,z,y-.15,y+.52,tx,tz,.42,.19);block(M.br,x,z,y+.52,y+.59,tx,tz,.46,.23);block(M.st,x,z,y+.59,y+.6,tx,tz,.42,.19,.36)}   // a merlon: a block, a band of brick, a little pyramid
      addSeg(q.a[0],q.a[1],q.b[0],q.b[1],[G?g+G.h:g-4,Math.max(fa,fb)+1.06])}
    // what you walk on: brick, in steps where it is steep
    if(B.poly)for(const f of THREE.ShapeUtils.triangulateShape(B.p.map(q=>new THREE.Vector2(q[0],q[1])),[]))flat(M.fl,f.map(i=>[B.p[i][0],F(B,0),B.p[i][1]]));
    else for(let i=0;i+1<B.p.length;i++){const a=B.p[i],b=B.p[i+1],L=B.s[i+1]-B.s[i],tx=(b[0]-a[0])/L,tz=(b[1]-a[1])/L,nx=-tz*B.w,nz=tx*B.w,y0=F(B,B.s[i]),y1=F(B,B.s[i+1]),steps=Math.abs(y1-y0)/L>.17,k=steps?Math.max(1,Math.round(Math.abs(y1-y0)/.17)):Math.ceil(L/2),at=(t,g)=>[a[0]+tx*L*t+nx*g,a[1]+tz*L*t+nz*g];
      for(let j=0;j<k;j++){const t0=j/k,t1=(j+1)/k,h0=steps?mix(y0,y1,(j+.5)/k):mix(y0,y1,t0),h1=steps?h0:mix(y0,y1,t1),A=at(t0,1),D=at(t1,1),E=at(t1,-1),G=at(t0,-1);flat(M.fl,[[A[0],h0,A[1]],[D[0],h1,D[1]],[E[0],h1,E[1]],[G[0],h0,G[1]]]);if(steps){const r=(y1-y0)/k/2,up=r>0?-1:1,t=r>0?t0:t1,P=at(t,1),Q=at(t,-1);face(M.st,P,Q,h0-Math.abs(r)*2,h0-Math.abs(r)*2,h0,h0,[tx*up,0,tz*up],0,B.w*2)}}
      if(i)flat(M.fl,Array.from({length:12},(_,j)=>[a[0]+Math.cos(j*.5236)*B.w*.99,y0-.004,a[1]+Math.sin(j*.5236)*B.w*.99]))}}
  // the ways through: two sides and a round brick vault
  for(const g of GATE){const y=H(g.x,g.z)-.3,P=(a,d)=>[g.x+g.ux*a-g.uz*d,g.z+g.uz*a+g.ux*d],e=2;for(const d of[-g.hw,g.hw]){const a=P(-e,d),b=P(e,d);face(M.st,a,b,y,y,y+1.9,y+1.9,[g.uz*Math.sign(d),0,-g.ux*Math.sign(d)],0,2*e);addSeg(a[0],a[1],b[0],b[1],[y-4,y+g.h+.2]);
      for(const s of[-1,1]){const A=P(e*s*1.01,d),D=P(e*s*1.01,d*1.28);face(M.br,A,D,y-.3,y-.3,y+1.95,y+1.95,[g.ux*s,0,g.uz*s],0,.4)}}   // jambs of brick
    for(let i=0;i<8;i++){const q=i=>{const t=Math.PI*(1-i/8);return[Math.cos(t)*g.hw,y+1.9+Math.sin(t)*(g.h-1.6)]},[d0,h0]=q(i),[d1,h1]=q(i+1),a=P(-e,d0),b=P(e,d0),c=P(e,d1),f=P(-e,d1);quad(M.br,[a[0],h0,a[1]],[b[0],h0,b[1]],[c[0],h1,c[1]],[f[0],h1,f[1]],[0,-1,0],[[0,i*.3],[2*e,i*.3],[2*e,i*.3+.3],[0,i*.3+.3]]);
      for(const s of[-1,1]){const A=P(e*s*1.01,d0),D=P(e*s*1.01,d1),E=P(e*s*1.01,d1*1.28),G=P(e*s*1.01,d0*1.28),o=(h,d)=>y+1.9+(h-y-1.9)*1.25+.05;quad(M.br,[A[0],h0,A[1]],[D[0],h1,D[1]],[E[0],o(h1),E[1]],[G[0],o(h0),G[1]],[g.ux*s,0,g.uz*s],[[i*.3,0],[i*.3+.3,0],[i*.3+.3,.35],[i*.3,.35]])}}}
  // the low wall in front and the Coracha: stepped down the slope, with gates
  const hill=(x,z)=>topAt(x,z);
  for(const w of CAS.outer){const P=w.p,t=w.t/2;let u=0;for(let i=0;i+1<P.length;i++){const a=P[i],b=P[i+1],L=Math.hypot(b[0]-a[0],b[1]-a[1]);if(L<.05)continue;const tx=(b[0]-a[0])/L,tz=(b[1]-a[1])/L,nx=-tz*t,nz=tx*t,cut=[0,L];for(const [x,z,hw] of w.g){const s=(x-a[0])*tx+(z-a[1])*tz,d=Math.abs((x-a[0])*-tz+(z-a[1])*tx);if(d<1.2&&s>-hw&&s<L+hw)cut.push(clamp(s-hw,0,L),clamp(s+hw,0,L))}cut.sort((p,q)=>p-q);
      for(let c=0;c+1<cut.length;c++){const s0=cut[c],s1=cut[c+1],m=(s0+s1)/2;if(s1-s0<.02||w.g.some(([x,z,hw])=>Math.hypot(a[0]+tx*m-x,a[1]+tz*m-z)<hw-.02))continue;const k=Math.ceil((s1-s0)/3.2);
        for(let j=0;j<k;j++){const q0=mix(s0,s1,j/k)-(j||c?0:t),q1=mix(s0,s1,(j+1)/k)+(j===k-1&&s1===L?t:0),at=(s,g)=>[a[0]+tx*s+nx*g,a[1]+tz*s+nz*g],A=at(q0,1),B=at(q1,1),D=at(q1,-1),E=at(q0,-1),hs=[A,B,D,E].map(q=>hill(...q)),y=Math.max(...hs)+w.h,lo=Math.min(...hs)-.8;
          face(M.st,A,B,hs[0]-.8,hs[1]-.8,y,y,[nx/t,0,nz/t],u+q0,u+q1);face(M.st,D,E,hs[2]-.8,hs[3]-.8,y,y,[-nx/t,0,-nz/t],u+q1,u+q0);face(M.st,B,D,lo,lo,y,y,[tx,0,tz],0,2*t);face(M.st,E,A,lo,lo,y,y,[-tx,0,-tz],0,2*t);quad(M.br,[A[0],y,A[1]],[B[0],y,B[1]],[D[0],y,D[1]],[E[0],y,E[1]],[0,1,0],[[q0,0],[q1,0],[q1,2*t],[q0,2*t]]);
          for(const [p,q] of[[A,B],[D,E],[B,D],[E,A]])addSeg(p[0],p[1],q[0],q[1],[lo-2,y+.1])}}u+=L}
    for(const [x,z,hw] of w.g){let b=1e9,T=null;for(let i=0;i+1<P.length;i++){const a=P[i],c=P[i+1],L=Math.hypot(c[0]-a[0],c[1]-a[1]),s=clamp(((x-a[0])*(c[0]-a[0])+(z-a[1])*(c[1]-a[1]))/L/L,0,1),d=Math.hypot(a[0]+(c[0]-a[0])*s-x,a[1]+(c[1]-a[1])*s-z);if(d<b){b=d;T=[(c[0]-a[0])/L,(c[1]-a[1])/L]}}
      const y=hill(x,z),[tx,tz]=T;for(const g of[-1,1]){const X=x+tx*(hw+.55)*g,Z=z+tz*(hw+.55)*g;block(M.br,X,Z,y-1,y+3.6,tx,tz,.55,t+.18);block(M.st,X,Z,y+3.6,y+3.62,tx,tz,.6,t+.24,.5);for(const k of[-1,1]){const q=(a,b)=>[X+tx*.55*a-tz*(t+.18)*b,Z+tz*.55*a+tx*(t+.18)*b],A=q(-1,k),D=q(1,k),E=q(k,-1),G=q(k,1);addSeg(...A,...D,[y-4,y+3.6]);addSeg(...E,...G,[y-4,y+3.6])}}
      for(let i=0;i<10;i++){const q=i=>{const a=Math.PI*(1-i/10);return[Math.cos(a)*hw,y+2.3+Math.sin(a)*.95]},[d0,h0]=q(i),[d1,h1]=q(i+1);for(const k of[-1,1]){const p=(d,h)=>[x+tx*d-tz*t*k,h,z+tz*d+tx*t*k];quad(M.br,p(d0,h0),p(d1,h1),p(d1,y+3.7),p(d0,y+3.7),[-tz*k,0,tx*k],[[d0,h0],[d1,h1],[d1,y+3.7],[d0,y+3.7]])}const r=(d,h,k)=>[x+tx*d-tz*t*k,h,z+tz*d+tx*t*k];quad(M.br,r(d0,h0,-1),r(d0,h0,1),r(d1,h1,1),r(d1,h1,-1),[0,-1,0],[[0,0],[2*t,0],[2*t,.4],[0,.4]])}
      quad(M.br,[x-tx*hw-tz*t,y+3.7,z-tz*hw+tx*t],[x+tx*hw-tz*t,y+3.7,z+tz*hw+tx*t],[x+tx*hw+tz*t,y+3.7,z+tz*hw-tx*t],[x-tx*hw+tz*t,y+3.7,z-tz*hw-tx*t],[0,1,0],[[0,0],[2*hw,0],[2*hw,1],[0,1]])}}
  // brick sentry boxes with a little dome on the corners, and the air shafts in the courtyard that look like them
  const drum=(x,z,y,r,h,o=M.br)=>{const N=12,q=(i,r)=>[x+Math.cos(i/N*6.2832)*r,z+Math.sin(i/N*6.2832)*r];for(let i=0;i<N;i++){const a=(i+.5)/N*6.2832,n=[Math.cos(a),0,Math.sin(a)],l=r*.52;face(o,q(i,r),q(i+1,r),y-.3,y-.3,y+h,y+h,n,i*l,i*l+l);face(M.st,q(i,r*1.16),q(i+1,r*1.16),y+h,y+h,y+h+.14,y+h+.14,n,i*l,i*l+l);flat(M.st,[[x,y+h,z],[...q(i,r*1.16)].flatMap((v,k)=>k?[y+h+.14,v]:[v]),[...q(i+1,r*1.16)].flatMap((v,k)=>k?[y+h+.14,v]:[v])]);
      for(let k=0;k<4;k++){const e=j=>[Math.cos(j/4*1.5708)*r*1.02,y+h+.14+Math.sin(j/4*1.5708)*r*.8],[r0,h0]=e(k),[r1,h1]=e(k+1),A=q(i,r0),B=q(i+1,r0),D=q(i+1,r1),E=q(i,r1),s=Math.sin((k+.5)/4*1.5708),c=Math.cos((k+.5)/4*1.5708);quad(M.st,[A[0],h0,A[1]],[B[0],h0,B[1]],[D[0],h1,D[1]],[E[0],h1,E[1]],[n[0]*c,s,n[2]*c],[[i*.4,k*.3],[i*.4+.4,k*.3],[i*.4+.4,k*.3+.3],[i*.4,k*.3+.3]])}
      if(i%2===0){const A=q(i,r),D=q(i+2,r);addSeg(...A,...D,[y-2,y+h])}}};
  for(const [x,z] of CAS.sentries){const B=onWall(x,z),q=B&&inBore(B,x,z);if(!B)continue;const y=F(B,q[0]);drum(x,z,y,.78,2.15);for(let i=0;i<3;i++){const a=i*2.09+.5;obox(C,x+Math.cos(a)*.76,y+1.5-H(x,z),z+Math.sin(a)*.76,-Math.sin(a),Math.cos(a),Math.cos(a),Math.sin(a),.13,.04,.22,[.02,.02,.02])}}
  for(const [x,z] of CAS.shafts)drum(x,z,H(x,z),.8,1.9);
  // three flags on the big tower: Málaga, Andalusia and Spain
  {const top=CAS.decks.find(d=>/Mirador/.test(d.n)).y,K=[[[.3,.08,.36],[.07,.33,.14],1],[[.02,.3,.1],[.85,.85,.83],0],[[.6,.03,.04],[.85,.6,.04],0]];CAS.flags.forEach(([x,z],i)=>{const y=top-H(x,z);for(const [a,b] of[[.99,.05],[.05,.99]])obox(C,x,y+4,z,a>.5?1:0,a>.5?0:1,a>.5?0:1,a>.5?1:0,.045,.045,4,[.8,.8,.8]);
      const [c1,c2,ver]=K[i],W2=2.6,Hh=1.7,N=9;for(let j=0;j<N;j++)for(let r=0;r<3;r++){const wv=t=>Math.sin(t*5+i)*.16*t,p=(t,v)=>{const X=x+.05+W2*t*.82,Z=z+W2*t*.57+wv(t);return V(X,Z,top+7.9-Hh*v-.1*t)},c=ver?(j/N<.5?c1:c2):(r===1?c2:c1),v0=r===0?0:r===1?(i===2?.25:.333):(i===2?.75:.667),v1=r===0?(i===2?.25:.333):r===1?(i===2?.75:.667):1,A=p(j/N,v0),B=p((j+1)/N,v0),D=p((j+1)/N,v1),E=p(j/N,v1);for(const q of[A,B,D,A,D,E]){C.pos.push(...q);C.nor.push(-.57,0,.82);C.col.push(...c)}}})}
  // the old cannon by the tower
  {const [x,z,a]=CAS.cannon,y=H(x,z),sa=Math.sin(a),ca=Math.cos(a),ir=[.05,.05,.055],wd=[.2,.11,.05],at=(f,h,s)=>V(x+sa*f+ca*s,z+ca*f-sa*s,y+h);for(let i=0;i<7;i++){const f0=-1+i*.33,f1=f0+.33,r0=.2-.012*i,r1=.2-.012*(i+1),N=8;for(let k=0;k<N;k++){const u=k/N*6.2832,v=(k+1)/N*6.2832,A=at(f0,.82+Math.sin(u)*r0,Math.cos(u)*r0),B=at(f1,.82+Math.sin(u)*r1,Math.cos(u)*r1),D=at(f1,.82+Math.sin(v)*r1,Math.cos(v)*r1),E=at(f0,.82+Math.sin(v)*r0,Math.cos(v)*r0),m=(u+v)/2;for(const q of[A,B,D,A,D,E]){C.pos.push(...q);C.nor.push(ca*Math.cos(m),Math.sin(m),-sa*Math.cos(m));C.col.push(...ir)}}}
    for(const s of[-.34,.34]){obox(C,x-sa*.2+ca*s,.42,z-ca*.2-sa*s,sa,ca,ca,-sa,.95,.07,.3,wd);for(const f of[-.75,.45])obox(C,x+sa*f+ca*s*1.25,.2,z+ca*f-sa*s*1.25,sa,ca,ca,-sa,.2,.06,.2,wd)}for(const [d,e] of[[.5,1.2],[-.5,1.2]])addSeg(x+ca*d-sa*e,z-sa*d-ca*e,x+ca*d+sa*e,z-sa*d+ca*e,[y-2,y+1.1])}
  const mat=(u,o)=>{const m=photo(u,true);return lit(new THREE.MeshStandardMaterial({map:m,normalMap:photo(u+'n'),normalScale:new THREE.Vector2(1.2,1.2),roughness:.95,side:THREE.DoubleSide,emissiveMap:m,emissive:0xffc890,...o}))};
  const mats={st:mat('rubble',{color:new THREE.Color(1.3,1.2,1.08),emissiveIntensity:.13}),br:mat('brick',{color:new THREE.Color(1.3,1.15,1),emissiveIntensity:.12}),fl:mat('brick',{color:new THREE.Color(2.3,2.15,1.95),emissiveIntensity:.04})};
  for(const k in M){const o=M[k],S=new Map();for(let i=0;i<o.p.length;i+=9){const key=Math.floor((o.p[i]-226)/130)+'_'+Math.floor((o.p[i+2]+560)/130);let q=S.get(key);if(!q)S.set(key,q={p:[],n:[],u:[]});for(let j=0;j<9;j++){q.p.push(o.p[i+j]);q.n.push(o.n[i+j])}for(let j=i/3*2;j<i/3*2+6;j++)q.u.push(o.u[j])}
    for(const q of S.values()){const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(q.p,3));g.setAttribute('normal',new THREE.Float32BufferAttribute(q.n,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(q.u,2));const m=new THREE.Mesh(g,mats[k]);m.castShadow=k!=='fl';m.receiveShadow=true;m.matrixAutoUpdate=false;scene.add(m)}}
  const cm=new THREE.Mesh(toGeo(C),detailMat);cm.castShadow=true;scene.add(cm);
  for(let i=0;i<WALK[0].p.length;i+=7)RLT.push([...WALK[0].p[i],undefined,9]);for(const g of GATE)RLT.push([g.x,g.z,H(g.x,g.z),7]);for(const B of WALK)if(B.poly)RLT.push([B.p.reduce((m,q)=>m+q[0],0)/B.p.length,B.p.reduce((m,q)=>m+q[1],0)/B.p.length,undefined,/Mirador/.test(B.name)?17:8])}
function buildBores(){if(!LVF)return;const C={pos:[],nor:[],col:[]},E={pos:[],nor:[],col:[]},wall=[.58,.55,.49],tile=[.42,.44,.44],roof=[.2,.19,.185],stone=[.5,.43,.33],cap=[.56,.49,.39],conc=[.36,.355,.34],pave=[.95,.92,.87],asph=[.5,.5,.51];
  const quad=(o,A,B,D,F,n,c)=>{for(const q of[A,B,D,A,D,F]){o.pos.push(...q);o.nor.push(...n);o.col.push(...c)}};
  for(const B of BORES){if(B.river||B.ramp)continue;const {a,b,w}=B,V=(s,d,y)=>{const [x,z]=boreAt(B,s,d);return[x,y-H(x,z),z]},fl=s=>floorOf(B,s),dir=(s,d)=>{const p=boreAt(B,s,0),q=boreAt(B,s,d);return[q[0]-p[0],0,q[1]-p[1]]},top=(s,d)=>topAt(...boreAt(B,s,d)),seg=(s0,d0,s1,d1,r)=>{const p=boreAt(B,s0,d0),q=boreAt(B,s1,d1);addSeg(p[0],p[1],q[0],q[1],r)};
    const free=(s,d)=>{const [x,z]=boreAt(B,s,d);return!BORES.some(O=>{if(O===B||O===TUN||B===TUN||O.river||O.ramp)return false;const q=inBore(O,x,z);return q&&q[0]>0&&q[0]<O.len&&Math.abs(q[1])<O.w&&Math.abs(floorOf(O,q[0])-fl(s))<3})};
    if(B.open){   // the tunnel: a round vault
      const cs=[[-w,0],[-w,1.3],[-w,3.3]];for(let i=1;i<10;i++){const t=Math.PI*(1-i/10);cs.push([Math.cos(t)*w,3.3+2.3*Math.sin(t)])}cs.push([w,3.3],[w,1.3],[w,0]);
      for(let s=a;s<b-.01;s+=4){const e=Math.min(b,s+4);for(let i=0;i+1<cs.length;i++){const [d0,y0]=cs[i],[d1,y1]=cs[i+1],l=Math.hypot(d1-d0,y1-y0),nd=(y1-y0)/l,u=dir(s,1),m=Math.max(y0,y1);quad(C,V(s,d0,fl(s)+y0),V(e,d0,fl(e)+y0),V(e,d1,fl(e)+y1),V(s,d1,fl(s)+y1),[u[0]*nd,-(d1-d0)/l,u[2]*nd],m<=1.31?tile:m<=3.31?wall:roof)}
        for(const d of[-2,2])quad(E,V(s+.8,d-.12,fl(s)+5.25),V(s+2.6,d-.12,fl(s)+5.25),V(s+2.6,d+.12,fl(s)+5.25),V(s+.8,d+.12,fl(s)+5.25),[0,-1,0],[5,4.2,2.8]);for(const d of[-w,w])seg(s,d,e,d,[fl(s)-3,fl(s)+B.ceil])}
      const O=22,arch=d=>3.3+2.3*Math.sqrt(Math.max(0,1-(d/w)**2));for(const [s,f] of[[a,-1],[b,1]]){const p=boreAt(B,s,0),q=boreAt(B,s+f,0),n=[q[0]-p[0],0,q[1]-p[1]],s2=s-f*.7,hill=d=>{const [x,z]=boreAt(B,s2,d);return H(x,z,HG.hill)+1};
        for(let d=-O;d<O-.01;d+=.6){const e=d+.6,lo=Math.abs(d+.3)<w,y0=fl(s)+(lo?arch(d):-1.5),y1=fl(s)+(lo?arch(e):-1.5),t0=Math.max(hill(d),y0+.2),t1=Math.max(hill(e),y1+.2);quad(C,V(s,d,y0),V(s,e,y1),V(s,e,t1),V(s,d,t0),n,stone);quad(C,V(s,d,t0),V(s,e,t1),V(s2,e,t1),V(s2,d,t0),[0,1,0],cap);if(lo)quad(C,V(s+f*.18,d,y0),V(s+f*.18,e,y1),V(s+f*.18,e,y1+.55),V(s+f*.18,d,y0+.55),n,[.62,.56,.45])}
        for(const g of[-1,1])seg(s,g*w,s,g*O);seg(s,-w,s,w,[fl(s)+5.2,1e9])}continue}
    // an underpass: a cutting with a parapet, then a box under the street
    const st=3;let s=0;while(s<B.len-.01){let e=Math.min(B.len,s+st);for(const m of[a,b])if(s<m-.01&&e>m)e=m;const cov=s>=a-.01&&e<=b+.01,f0=fl(s),f1=fl(e);
      quad(C,V(s,-w,f0),V(e,-w,f1),V(e,w,f1),V(s,w,f0),[0,1,0],B.road?asph:pave);
      for(const d of[-w,w]){const g=Math.sign(d),n=dir(s,-g),mid=(s+e)/2;if(!free(mid,d))continue;
        if(cov){quad(C,V(s,d,f0),V(e,d,f1),V(e,d,f1+1.2),V(s,d,f0+1.2),n,tile);quad(C,V(s,d,f0+1.2),V(e,d,f1+1.2),V(e,d,f1+B.ceil),V(s,d,f0+B.ceil),n,wall);seg(s,d,e,d,[Math.min(f0,f1)-3,Math.max(f0,f1)+B.ceil])}
        else{const o=d+g*.32,t0=H(...boreAt(B,s,o),HG.hill),t1=H(...boreAt(B,e,o),HG.hill);if((t0-f0+t1-f1)/2<.45)continue;const p0=t0+.95,p1=t1+.95;quad(C,V(s,d,f0),V(e,d,f1),V(e,d,p1),V(s,d,p0),n,conc);quad(C,V(s,d,p0),V(e,d,p1),V(e,o,p1),V(s,o,p0),[0,1,0],cap);quad(C,V(s,o,t0-.3),V(e,o,t1-.3),V(e,o,p1),V(s,o,p0),[-n[0],0,-n[2]],conc);seg(s,d+g*.1,e,d+g*.1,[Math.min(f0,f1)-3,1e9])}}
      if(cov)quad(C,V(s,-w,f0+B.ceil),V(e,-w,f1+B.ceil),V(e,w,f1+B.ceil),V(s,w,f0+B.ceil),[0,-1,0],roof);s=e}
    for(let q=a+2;q<b-1;q+=6)quad(E,V(q,-.5,fl(q)+B.ceil-.06),V(Math.min(b,q+1.8),-.5,fl(q)+B.ceil-.06),V(Math.min(b,q+1.8),.5,fl(q)+B.ceil-.06),V(q,.5,fl(q)+B.ceil-.06),[0,-1,0],w>3.5?[3.2,2.8,2]:[2.4,1.7,.9]);
    for(const [m,f] of[[a,-1],[b,1]]){if(!free(m,0)&&B.name==='Cañaveral'&&f<0)continue;const p=boreAt(B,m,0),q=boreAt(B,m+f,0),n=[q[0]-p[0],0,q[1]-p[1]],W2=w+.32;for(let d=-W2;d<W2-.01;d+=W2/4){const e=d+W2/4,g=x=>H(...boreAt(B,m-f*.5,x),HG.hill)+.95,y=fl(m)+B.ceil;quad(C,V(m,d,y),V(m,e,y),V(m,e,g(e)),V(m,d,g(d)),n,stone);quad(C,V(m,d,g(d)),V(m,e,g(e)),V(m-f*.4,e,g(e)),V(m-f*.4,d,g(d)),[0,1,0],cap);quad(C,V(m-f*.4,d,g(d)-1.3),V(m-f*.4,e,g(e)-1.3),V(m-f*.4,e,g(e)),V(m-f*.4,d,g(d)),[-n[0],0,-n[2]],stone)}seg(m,-w,m,w,[fl(m)+B.ceil-.4,1e9])}}
  if(RIV)buildRiver(C,E);buildCastle();
  const cm=new THREE.Mesh(toGeo(C),detailMat);cm.castShadow=cm.receiveShadow=true;scene.add(cm);scene.add(new THREE.Mesh(toGeo(E),new THREE.MeshBasicMaterial({vertexColors:true,side:THREE.DoubleSide})));
  // the top: the real surface wherever the grid was lowered, cut out over the open cuttings
  {const p=[],n=[],u=[],put=(x,z)=>{p.push(x,topAt(x,z)-H(x,z)+.002,z);n.push(0,1,0);u.push((x+2300)/4600,(1800-z)/3600)},S=HG.s,cut=(x,z,m)=>inRiver(x,z,m)?RIV:trench(x,z,m),on=(x,z)=>!cut(x,z,.12)&&!mouth(x,z),
      edge=(x,z)=>{const B=cut(x,z,.16);if(!B)return[x,z];if(B.river)return[x<(rW(z)+rE(z))/2?rW(z)-.17:rE(z)+.17,z];const [s,d]=inBore(B,x,z),c=[[B.w+.17-Math.abs(d),s,d<0?-B.w-.17:B.w+.17],s<=B.a?[B.a+.2-s,B.a+.2,d]:[s-B.b+.2,B.b-.2,d]].sort((a,b)=>a[0]-b[0])[0];return boreAt(B,c[1],c[2])};
    for(let j=0;j+1<HG.nz;j++)for(let i=0;i+1<HG.nx;i++){const k=j*HG.nx+i;if(![k,k+1,k+HG.nx,k+HG.nx+1].some(c=>HG.hill[c]-HG.d[c]>.01))continue;const x=HG.x0+i*S,z=HG.z0+j*S;let y=0,t=0;for(let a=0;a<=6;a++)for(let b=0;b<=6;b++){t++;if(on(x+a,z+b))y++}
      if(!y)continue;const N=y===t?1:8,q=S/N;for(let a=0;a<N;a++)for(let b=0;b<N;b++){const X=x+a*q,Z=z+b*q;if(N===1){put(X,Z);put(X+q,Z+q);put(X+q,Z);put(X,Z);put(X,Z+q);put(X+q,Z+q);continue}if(mouth(X+q/2,Z+q/2))continue;const c=[[X,Z],[X+q,Z+q],[X+q,Z],[X,Z+q]];if(c.every(v=>cut(v[0],v[1],.16)))continue;const e=c.map(v=>edge(v[0],v[1]));for(const i of[0,1,2,0,3,1])put(...e[i])}}
    for(const D of DK){const at=(t,d)=>[D.ax+D.ux*t-D.uz*d,D.az+D.uz*t+D.ux*d],n=Math.ceil((D.L+4)/1.5),m=Math.ceil(D.hw/.75);for(let i=0;i<n;i++)for(let j=0;j<m;j++){const q=(a,b)=>at(-2+(D.L+4)*(i+a)/n,-D.hw+2*D.hw*(j+b)/m);if(!inRiver(...q(.5,.5),.8))continue;const A=q(0,0),B=q(1,0),C=q(1,1),E=q(0,1);put(...A);put(...C);put(...B);put(...A);put(...E);put(...C)}}   // the bridges
    const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(p,3));g.setAttribute('normal',new THREE.Float32BufferAttribute(n,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(u,2));const m=new THREE.Mesh(g,groundMat);m.castShadow=m.receiveShadow=true;m.matrixAutoUpdate=false;groundMat.shadowSide=THREE.DoubleSide;scene.add(m);RHIDE.push(m)}   // the sun must not shine through it into the passages
  levelNodes()}
function boreTile(t,LT){for(const q of RLT)if(tkey(q[0],q[1])===t.k)LT(q[0],q[1],q[3],[255,206,150],{a:.75,gy:q[2]});if(LVF)for(const B of BORES)for(let s=B.a+5;s<B.b;s+=B.open?13:9){const [x,z]=boreAt(B,s,0);if(tkey(x,z)===t.k)LT(x,z,B.open?12:8,[255,216,165],{a:B.open?.9:.8,gy:floorOf(B,s)})}}
// no furniture where there are two surfaces: it would be in the way on both
const overTunnel=(x,z)=>!!lvf(x,z)&&(inRiver(x,z,8)?inRiver(x,z,.6):onHill(x,z)>.3||!!trench(x,z,.6)||!!onWall(x,z,.9));
// what is made in one piece and stands on the street beside the river, where the grid is lower
function onTop(g){if(!RIVER)return g;const a=g.attributes.position.array;for(let i=0;i<a.length;i+=3)if(a[i]<-850&&lvf(a[i],a[i+2])&&a[i+1]>-50)a[i+1]+=onHill(a[i],a[i+2]);return g}
/* ================= tiles (streamed) ================= */
const tiles=new Map();const props=[];let activeNodes=[];let tilesDirty=true;
function addProp(p){props.push(p);const c0=Math.floor((p.x-p.r+OX)/CS),c1=Math.floor((p.x+p.r+OX)/CS),r0=Math.floor((p.z-p.r+OZ)/CS),r1=Math.floor((p.z+p.r+OZ)/CS);
  for(let r=r0;r<=r1;r++)for(let c=c0;c<=c1;c++)(pgrid[r*GW+c]||(pgrid[r*GW+c]=[])).push(p)}
function tileDist(t){const cx=-HX+(t.i+.5)*TS,cz=-HZ+(t.j+.5)*TS;return Math.hypot(Math.max(0,Math.abs(P.x-cx)-TS/2),Math.max(0,Math.abs(P.z-cz)-TS/2))}
function updateTiles(){
  const ci=Math.floor((P.x+HX)/TS),cj=Math.floor((P.z+HZ)/TS),n=Math.ceil(LOADR/TS)+1,ps=[];
  for(let j=cj-n;j<=cj+n;j++)for(let i=ci-n;i<=ci+n;i++){
    if(i<0||j<0||i>=NTX||j>=NTZ)continue;const k=i+'_'+j;let t=tiles.get(k);
    if(!t){t={i,j,k,state:'idle',first:true};tiles.set(k,t)}
    if(t.state==='idle'&&tileDist(t)<LOADR){t.state='loading';ps.push(loadTile(t))}
  }
  for(const t of tiles.values())if(t.state==='ready'&&tileDist(t)>LOADR+150)unloadTile(t);
  return Promise.all(ps);
}
let PKL=null;
function parkLamps(){if(PKL)return PKL;PKL=[];const PK=W.names.indexOf('Paseo del Parque');for(const s of roadSegs){if(s[4]!==PK||!(s[5]>0))continue;const L=Math.hypot(s[2]-s[0],s[3]-s[1]),ux=(s[2]-s[0])/L,uz=(s[3]-s[1])/L;
    for(let dd=7,kk=0;dd<L;dd+=15,kk++)for(const sd of[-1,1]){const px=-uz*sd,pz=ux*sd;for(const o of pz>0?(kk%2?[12,48]:[30,66]):[13]){const x=s[0]+ux*dd+px*o,z=s[1]+uz*dd+pz*o;let ok=!inBuilding(x,z)&&z<150;if(ok)for(const r of roadSegs){if(!(r[5]>0)||r===s)continue;const ex=r[2]-r[0],ez=r[3]-r[1],l2=ex*ex+ez*ez||1,t=clamp(((x-r[0])*ex+(z-r[1])*ez)/l2,0,1),dx=x-r[0]-ex*t,dz=z-r[1]-ez*t;if(dx*dx+dz*dz<(r[5]/2+1)**2){ok=false;break}}if(ok)PKL.push([x,z,tkey(x,z)])}}}
  return PKL}
let MU=null;
function muelleList(){if(MU)return MU;MU=[];const E0=[202,149],E1=[-11,572],len=Math.hypot(E1[0]-E0[0],E1[1]-E0[1]),ux=(E1[0]-E0[0])/len,uz=(E1[1]-E0[1])/len,ex=uz,ez=-ux;let last=-99;   // café tables between the real restaurants of Muelle Uno and the water
  for(const [name,x,z,food,s] of PORT?PORT.shops:[]){if(!food||s-last<9)continue;last=s;const d=(x-E0[0])*ex+(z-E0[1])*ez,q=[x-ex*(d-21),z-ez*(d-21)];MU.push({k:tkey(q[0],q[1]),t:[name,q[0],q[1],x,z,-ex,-ez,25]})}
  return MU}
// Building a tile is 100-300 ms of work. While you play it is done a few milliseconds per frame, one tile at a time, so walking into a new
// part of town does not stall the game; while a loading screen is up it runs straight through.
let tileQ=Promise.resolve();
const runBuild=(it,t)=>new Promise((res,rej)=>{const go=()=>{try{const t0=performance.now(),ms=tileDist(t)<scene.fog.far+35?14:4;   // about to come into view: hurry
  for(let r=it.next();!r.done;r=it.next())if(state==='play'&&(r.value===1||performance.now()-t0>ms)){requestAnimationFrame(go);return}res()}catch(e){rej(e)}};go()});   // a yield of 1 means: carry on next frame, whatever time is left
function loadTile(t){
  const p=TILESET.has(t.k)?fetch('tiles/t'+t.k+'.json').then(r=>r.json()):Promise.resolve({b:[],t:[]});
  return p.then(data=>tileQ=tileQ.then(async()=>{if(t.state!=='loading')return;
    for(const m of muelleList())if(m.k===t.k){if(m.b)data.b.push(m.b);else data.t.push(m.t)}
    if(CAS&&t.i>5)data.b=data.b.filter(b=>{let x=0,z=0;const n=(b.length-3)/2;for(let i=3;i<b.length;i+=2){x+=b[i]/n;z+=b[i+1]/n}for(const [a,c,h] of CAS.low)if(Math.hypot(x-a,z-c)<3)b[1]=h;return!CAS.hide.some(q=>Math.hypot(x-q[0],z-q[1])<4)});   // one-storey houses, and towers that are modelled in buildCastle
    if(!t.collided){registerBuildings(data.b);t.collided=true;drawMiniTile(data)}
    if(PORT)data.b=data.b.filter(b=>!PORT.hide.some(h=>{if(h[0]!==b[0])return false;let x=0,z=0;for(let i=3;i<b.length;i+=2){x+=b[i];z+=b[i+1]}const n=(b.length-3)/2;return Math.hypot(x/n-h[1],z/n-h[2])<15}));   // these are modelled in buildPort; their walls still count
    await runBuild(buildTile(t,data),t);t.state='ready';tilesDirty=true;LM.dirty=true;populateTile(t,data);t.first=false;
  }).catch(e=>{t.state='idle';console.error('tile',t.k,e&&e.stack||e)}));
}
function unloadTile(t){
  t.state='idle';tilesDirty=true;LM.dirty=true;t.mv=null;for(let i=LOOSE.length-1;i>=0;i--)if(LOOSE[i].tile===t)rmLoose(LOOSE[i]);
  if(t.group){scene.remove(t.group);t.group.traverse(o=>{if(o.geometry&&o.userData.own)o.geometry.dispose();else if(o.userData.sg){o.geometry.attributes={};o.geometry.index=null;o.geometry.dispose()}if(o.isInstancedMesh)o.dispose();if(o.material&&o.material.map&&o.userData.ownMat){o.material.map.dispose();o.material.dispose()}});t.group=null}
  if(t.props){for(const p of t.props)p.gone=true;t.props=null}t.lights=null;t.dyn=null;t.em=null;t.tl=null;t.carMesh=null;t.fires=null;t.poles=null;t.trees=null;t.flk=null;t.flkM=null;t.post=null;t.ix=null;t.seats=null;t.cars=null;
  {const c0=Math.max(0,Math.floor((-HX+t.i*TS+OX)/CS)-1),c1=Math.min(GW-1,Math.floor((-HX+(t.i+1)*TS+OX)/CS)+1),r0=Math.max(0,Math.floor((-HZ+t.j*TS+OZ)/CS)-1),r1=Math.min(GH-1,Math.floor((-HZ+(t.j+1)*TS+OZ)/CS)+1);
   for(let r=r0;r<=r1;r++)for(let c=c0;c<=c1;c++){const a=pgrid[r*GW+c];if(a)pgrid[r*GW+c]=a.filter(p=>!p.gone)}}
  for(let i=props.length-1;i>=0;i--)if(props[i].gone&&props[i].tile===t)props.splice(i,1);
  const x0=-HX+t.i*TS,z0=-HZ+t.j*TS,inT=e=>e.x>=x0&&e.x<x0+TS&&e.z>=z0&&e.z<z0+TS;
  for(let i=zombies.length-1;i>=0;i--){const z=zombies[i];if(inT(z)&&(z.dead||z.alert<=0)){zombies[i]=zombies[zombies.length-1];zombies.pop()}}
  for(let i=people.length-1;i>=0;i--){const q=people[i];if(q.state!=='follow'&&q.state!=='bus'&&inT(q))rmPerson(i)}
}
const BALP=TOUCH?.22:.42;
function* buildTile(t,data){   // a generator: each yield is a point where the work can pause until the next frame
  const g=new THREE.Group();t.group=g;t.props=[];t.lights=[];t.dyn=[];t.fires=[];t.poles=[];t.trees=[];t.flk=[];t.ix=[];t.seats=[];t.cars=[];
  const LT=(x,z,r,c,o)=>{const L=Object.assign({x,z,r,c,stamp:-1,fan:null,ph:hash(x*1.3+z*2.7)},o||{});(L.dyn?t.dyn:t.lights).push(L);return L};
  const G={pos:[],nor:[],col:[]},NS={p:[],u:[],n:[]},FP=[]; // emissive bits, neon signs, furniture parts
  const statics=(x,z,r,top)=>{const pr={x,z,r,top,gone:false,tile:t,static:true};addProp(pr);t.props.push(pr);return pr};
  t.mv=[];const lift=(kind,x,z,yaw,a,prop)=>{const m={kind,x,z,yaw,a,b:FP.length,prop,v0:0,vn:0,mesh:null,gone:false};t.mv.push(m);return m};let boxN=0;
  const stack=(x,z,yaw,hh,n)=>{const k=hh<.4?'crate':hh<.75?'fruit':'card';for(let i=0;i<n&&boxN<14;i++,boxN++)tileItem(t,k,x,i*KIND[k].h,z,yaw+(hash(x+i*7)-.5)*.3)};
  if(!data.plz&&data.b.some(b=>b[0]===951&&b[2]===2)){data.plz=1;data.t.push(['Bar El Obispo',-436,-131,-443,-131,1,0,45],['Taberna La Manquita',-436,-109,-443,-109,1,0,45],['Café de la Plaza',-424,-143,-424,-148,0,1,40])}
  if(data.b.length){
    const T={p:[],n:[],c:[],w:[],u:[]},D={pos:[],nor:[],col:[]},RL={p:[],n:[],u:[]};
    const rquad=(a,b,y0,y1,nx,nz)=>{const L=Math.hypot(b[0]-a[0],b[1]-a[1])/1.3;RL.p.push(a[0],y0,a[1],b[0],y0,b[1],b[0],y1,b[1],a[0],y0,a[1],b[0],y1,b[1],a[0],y1,a[1]);RL.u.push(0,0,L,0,L,1,0,0,L,1,0,1);for(let q=0;q<6;q++)RL.n.push(nx,0,nz)};
    for(const b of data.b){yield;const v0=[T.p.length,D.pos.length,RL.p.length,NS.p.length];
      if((b[0]===365||b[0]===35)&&b[3]<-90&&b[3]>-150&&b[4]<-210&&b[4]>-285)continue;
      if(b[0]===848&&Math.abs(b[3]-90.3)<3&&Math.abs(b[4]-542.9)<3)continue;
      const id=b[0],h=b[1],k=(b.length-3)/2,bs=id%64;let area=0;const con=[];
      for(let i=0;i<k;i++){const x=b[3+i*2],z=b[4+i*2],j=(i+1)%k;area+=x*b[4+j*2]-b[3+j*2]*z;con.push(new THREE.Vector2(x,z))}
      const s=area>0?1:-1,lm=b[2]===2,W4=bs+(s>0?0:100);const wc=lm?hex('#cdbd9a'):wallPal[(id+k)%wallPal.length],rc=(id%5<3)?roofT:roofF;let u0=(id%7)*2.6;
      const awc=[hex('#7a1d16'),hex('#1d4a34'),hex('#c9b88e'),hex('#26374f')][id%4];
      for(let i=0;i<k;i++){const ax=b[3+i*2],az=b[4+i*2],j=(i+1)%k,bx=b[3+j*2],bz=b[4+j*2];
        const ex=bx-ax,ez=bz-az,L=Math.hypot(ex,ez);if(L<.05)continue;const nx=s*ez/L,nz=-s*ex/L,tx=ex/L,tz=ez/L;
        if(s>0)T.p.push(ax,0,az,bx,h,bz,bx,0,bz, ax,0,az,ax,h,az,bx,h,bz);else T.p.push(ax,0,az,bx,0,bz,bx,h,bz, ax,0,az,bx,h,bz,ax,h,az);
        for(let q=0;q<6;q++){T.n.push(nx,0,nz);T.c.push(wc[0],wc[1],wc[2])}
        const U0=lm?-1000:u0,U1=lm?-1000:u0+L,a3=u0/3,b3=(u0+L)/3,h3=h/3;
        if(s>0){T.w.push(U0,0,h,W4,U1,h,h,W4,U1,0,h,W4,U0,0,h,W4,U0,h,h,W4,U1,h,h,W4);T.u.push(a3,0,b3,h3,b3,0,a3,0,a3,h3,b3,h3)}
        else{T.w.push(U0,0,h,W4,U1,0,h,W4,U1,h,h,W4,U0,0,h,W4,U1,h,h,W4,U0,h,h,W4);T.u.push(a3,0,b3,0,b3,h3,a3,0,b3,h3,a3,h3)}
        const mx=(ax+bx)/2,mz=(az+bz)/2;
        if(L>1.6&&!inBuilding(mx+nx*.9,mz+nz*.9)){
          obox(D,mx+nx*.26,h-.13,mz+nz*.26,tx,tz,nx,nz,L/2+.26,.3,.13,[wc[0]*1.1,wc[1]*1.1,wc[2]*1.1]);obox(D,mx+nx*.1,h-.4,mz+nz*.1,tx,tz,nx,nz,L/2+.1,.14,.14,[wc[0]*.94,wc[1]*.94,wc[2]*.94]);
          if(!lm&&h>=6){const floors=Math.floor((h-.4)/3);
            for(let kb=Math.ceil(u0/2.6);(kb+1)*2.6<=u0+L+.01;kb++){const sc=(kb+.5)*2.6-u0,px=ax+tx*sc,pz=az+tz*sc;
              if(FDET){const fh=hash(kb*5.3+id*.7),fc=fh<.25?[.1,.085,.075]:fh<.5?[.17,.11,.085]:fh<.75?[.07,.1,.085]:[.085,.095,.14];obox(D,px+nx*.045,2.72,pz+nz*.045,tx,tz,nx,nz,1.14,.05,.19,fc);obox(D,px-tx*1.3+nx*.04,1.3,pz-tz*1.3+nz*.04,tx,tz,nx,nz,.13,.05,1.3,[wc[0]*.84,wc[1]*.84,wc[2]*.84])}
              for(let f=1;f<floors;f++){const bal=hash(kb*7.31+f*3.17+id)<=BALP;if(f<=FDET){const lc=[wc[0]*1.14,wc[1]*1.14,wc[2]*1.14];if(!bal)obox(D,px+nx*.07,f*3+.185,pz+nz*.07,tx,tz,nx,nz,.63,.08,.035,lc);obox(D,px+nx*.05,f*3+2.53,pz+nz*.05,tx,tz,nx,nz,.67,.06,.055,lc)}if(!bal)continue;const y=f*3+.2;
                obox(D,px+nx*.34,y-.06,pz+nz*.34,tx,tz,nx,nz,.86,.34,.06,[.62,.6,.56]);
                const c1=[px-tx*.84+nx*.66,pz-tz*.84+nz*.66],c2=[px+tx*.84+nx*.66,pz+tz*.84+nz*.66];
                rquad(c1,c2,y,y+1,nx,nz);rquad([px-tx*.84,pz-tz*.84],c1,y,y+1,-tx,-tz);rquad(c2,[px+tx*.84,pz+tz*.84],y,y+1,tx,tz)}
              // the same random table the façade shader reads: is this shop open and lit?
              const r1=RND(kb+bs*5,bs),r2=RND(kb*3+bs,11+bs*3),shut=r1<=.45,litShop=!shut&&r2<=.34;
              if(shut||litShop)t.ix.push({k:'shop',x:px+nx*.75,z:pz+nz*.75,shut,nx,nz,done:false,h:hash(px*3.31+pz*1.73),word:litShop&&r1>.6?NEON[Math.floor(r2*997)%NEON.length]:null});
              if(litShop){const cool=r1>=.72;LT(px+nx*1.5,pz+nz*1.5,8,cool?[190,215,255]:[255,205,150],{a:.5});
                if(r1>.6){const wi=Math.floor(r2*997)%NEON.length,cl=NEONC[wi],bw=1.15,y0=2.62,y1=3.2,bx2=px+nx*.22,bz2=pz+nz*.22,u0n=(wi%2)*.5,u1n=u0n+.5,v1=1-(wi>>1)*.125,v0=v1-.125;
                  NS.p.push(bx2-tx*bw,y0,bz2-tz*bw, bx2+tx*bw,y0,bz2+tz*bw, bx2+tx*bw,y1,bz2+tz*bw, bx2-tx*bw,y0,bz2-tz*bw, bx2+tx*bw,y1,bz2+tz*bw, bx2-tx*bw,y1,bz2-tz*bw);
                  const fl=s>0?[u1n,u0n]:[u0n,u1n];NS.u.push(fl[0],v0,fl[1],v0,fl[1],v1,fl[0],v0,fl[1],v1,fl[0],v1);for(let q=0;q<6;q++)NS.n.push(nx,0,nz);
                  LT(px+nx*1.2,pz+nz*1.2,6.5,cl,{a:.55,dyn:hash(px+pz)<.15?'neon':null})}}
              else if(hash(kb*3.7+id*1.3)<.3){
                const w=1.15,A=[px-tx*w,2.85,pz-tz*w],B=[px+tx*w,2.85,pz+tz*w],C=[px+tx*w+nx*1.1,2.3,pz+tz*w+nz*1.1],E=[px-tx*w+nx*1.1,2.3,pz-tz*w+nz*1.1];
                for(const q of[A,B,C,A,C,E]){D.pos.push(q[0],q[1],q[2]);D.nor.push(nx*.45,.9,nz*.45);D.col.push(awc[0],awc[1],awc[2])}
                const C2=[C[0],2.1,C[2]],E2=[E[0],2.1,E[2]];for(const q of[E,C,C2,E,C2,E2]){D.pos.push(q[0],q[1],q[2]);D.nor.push(nx,0,nz);D.col.push(awc[0]*.8,awc[1]*.8,awc[2]*.8)}}
            }}
        }
        u0+=L}
      for(const f of THREE.ShapeUtils.triangulateShape(con,[])){const A=con[f[0]],Bq=con[f[1]],Cq=con[f[2]],o=((Bq.x-A.x)*(Cq.y-A.y)-(Bq.y-A.y)*(Cq.x-A.x))>0?[f[0],f[2],f[1]]:f;
        for(const vi of o){T.p.push(con[vi].x,h,con[vi].y);T.n.push(0,1,0);T.c.push(rc[0],rc[1],rc[2]);T.w.push(-1000,0,h,0);T.u.push(con[vi].x/3,con[vi].y/3)}}
      // on a slope the house stays level: at the middle height of its corners, with the walls carried down to the street on the low side
      let lo=1e9,hi=-1e9;for(let i=0;i<k;i++){const q=H(b[3+i*2],b[4+i*2],HG.hill||undefined);lo=Math.min(lo,q);hi=Math.max(hi,q)}
      b.base=null;let hung=false;for(let i=0;i<k&&!hung;i++)hung=onHill(b[3+i*2],b[4+i*2])>.05;if(hi-lo>1||hung){const m=b.base=(lo+hi)/2;for(let i=v0[0];i<T.p.length;i+=3){const q=m-H(T.p[i],T.p[i+2]);if(T.p[i+1]===0){const y=Math.min(-.3,q-.3);T.p[i+1]=y;const w=i/3*4;if(T.w[w]>-500)T.w[w+1]=y-q;T.u[i/3*2+1]=(y-q)/3}else T.p[i+1]+=q}level(D.pos,v0[1],D.pos.length,m);level(RL.p,v0[2],RL.p.length,m);level(NS.p,v0[3],NS.p.length,m)}
    }
    yield;const geo=new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.Float32BufferAttribute(T.p,3));geo.setAttribute('normal',new THREE.Float32BufferAttribute(T.n,3));
    geo.setAttribute('color',new THREE.Float32BufferAttribute(T.c,3));geo.setAttribute('wuv',new THREE.Float32BufferAttribute(T.w,4));geo.setAttribute('uv',new THREE.Float32BufferAttribute(T.u,2));
    const m=new THREE.Mesh(geo,bMat);m.castShadow=m.receiveShadow=true;m.userData.own=true;g.add(m);
    if(D.pos.length){const dm=new THREE.Mesh(toGeo(D),detailMat);dm.castShadow=dm.receiveShadow=true;dm.userData.own=true;g.add(dm)}
    if(RL.p.length){const rg=new THREE.BufferGeometry();rg.setAttribute('position',new THREE.Float32BufferAttribute(RL.p,3));rg.setAttribute('normal',new THREE.Float32BufferAttribute(RL.n,3));rg.setAttribute('uv',new THREE.Float32BufferAttribute(RL.u,2));
      const rm=new THREE.Mesh(rg,railMat);rm.userData.own=true;g.add(rm)}
  }
  yield;
  // real café terraces: furniture + lit name boards
  if(data.t.length){
    const n=data.t.length,rows=Math.ceil(n/2),cv=document.createElement('canvas');cv.width=1024;cv.height=Math.max(64,rows*64);const cx=cv.getContext('2d');
    const SP=[],SU=[],SN=[];t.terr=[];
    data.t.forEach((q,ti)=>{
      const [name,x,z,wx,wz,nx,nz,m2]=q,tx=-nz,tz=nx,hh=hash(x*3.1+z*7.7),pi=Math.floor(hh*5),pc=[hex('#8f2a20'),hex('#22503a'),hex('#d8cfb4'),hex('#24385a'),hex('#c08a2a')][pi];
      const nt=clamp(Math.round(m2/5),2,9),perRow=nt>4?Math.ceil(nt/2):nt,tabs=[];let placed=0;
      for(let i=0;i<nt;i++){const row=nt>4?(i<perRow?0:1):0,ii=nt>4&&i>=perRow?i-perRow:i;
        const px=x+tx*(ii-(perRow-1)/2)*2.3+nx*(row*2.1-.6),pz=z+tz*(ii-(perRow-1)/2)*2.3+nz*(row*2.1-.6);
        if(inBuilding(px,pz)||Math.abs(px)>HX-3||Math.abs(pz)>HZ-3)continue;placed++;
        const over=hash(px+pz*3)<.22;
        for(const [gq,mm,c] of tableParts)FP.push([gq,over?TM(px,.37,pz,hh*6,1,1,1,1.5).multiply(mm):TM(px,0,pz).multiply(mm),c]);
        const nc=2+Math.floor(hash(px*5+pz)*3);
        for(let c=0;c<nc;c++){const a=c/nc*6.283+hh*6,cxp=px+Math.cos(a)*.8,czp=pz+Math.sin(a)*.8,fall=hash(cxp*9+czp)<.3,fa=FP.length,fy=Math.atan2(px-cxp,pz-czp);
          for(const [gq,mm,col] of chairParts)FP.push([gq,TM(cxp,fall?.22:0,czp,Math.atan2(px-cxp,pz-czp)+(fall?1:0),1,1,1,fall?1.5:0).multiply(mm),col]);
          const mv=lift('chair',cxp,czp,fy+(fall?1:0),fa,null);mv.fall=fall;if(!fall&&!over&&!inBuilding(cxp,czp)){const s={x:cxp,z:czp,yaw:fy,by:null,terr:1,mv};mv.seat=s;t.seats.push(s)}}
        if(hash(px*2+pz*5)<.4)for(const [gq,mm,c] of parasolParts)FP.push([gq,TM(px+.5,0,pz+.5).multiply(mm),c[0]===1?pc:c]);
        if(!over){tabs.push([px+(wx+nx*.7-px)*.0+nx*-.95,pz+nz*-.95]);const ni=2+Math.floor(hash(px*7+pz*3)*3);   // what is on the table: plates, glasses of beer and wine, a bottle
          for(let c=0;c<ni;c++){const a=c/ni*6.283+hh*9,ix=px+Math.cos(a)*.2,iz=pz+Math.sin(a)*.2,r=hash(ix*31+iz*17);
            if(r<.3)FP.push([GEO.plate,TM(ix,.763,iz),[.85,.85,.82]]);else if(r<.85)FP.push([GEO.glass,TM(ix,.81,iz),r<.55?[.72,.46,.08]:r<.7?[.33,.03,.06]:[.5,.55,.55]]);else FP.push([GEO.bottle,TM(ix,.87,iz),[.04,.18,.07]])}}
        statics(px,pz,.5,.76)}
      t.terr.push({x,z,n:placed,tabs,door:[wx+nx*.7,wz+nz*.7]});if(placed>2){const hx=x+tx*(perRow*1.15+.5)+nx*.2,hz=z+tz*(perRow*1.15+.5)+nz*.2;if(!inBuilding(hx,hz)){for(const [gq,mm,c] of GEO.heater)FP.push([gq,TM(hx,0,hz).multiply(mm),c]);gbar(G,[hx-.11,1.98,hz],[hx+.11,1.98,hz],.07,[3.4,1.1,.22]);statics(hx,hz,.3);LT(hx,hz,5,[255,120,50],{a:.5})}}if(placed)LT(x+nx*1.2,z+nz*1.2,10,[255,196,128],{a:.62});   // the terrace's own lamps and heaters
      const col=ti%2,row=ti>>1,label=name.length>26?name.slice(0,25)+'…':name,pcs=['#7a2018','#1b4a32','#57503c','#22365a','#86601a'][pi];
      cx.fillStyle=pcs;cx.fillRect(col*512,row*64,512,64);cx.strokeStyle='rgba(255,235,190,.9)';cx.lineWidth=2;cx.strokeRect(col*512+5,row*64+5,502,54);
      cx.fillStyle='#fff3d6';cx.font='bold 32px Georgia,serif';cx.textAlign='center';cx.textBaseline='middle';cx.fillText(label,col*512+256,row*64+34,484);
      const bw=clamp(label.length*.2+.8,1.8,4.8)/2,bx=wx+nx*.3,bz=wz+nz*.3,y0=2.9,y1=3.42;
      const u0=col*.5,u1=u0+.5,v1=1-row*64/cv.height,v0=1-(row+1)*64/cv.height;
      const sp0=SP.length;SP.push(bx-tx*bw,y0,bz-tz*bw, bx+tx*bw,y0,bz+tz*bw, bx+tx*bw,y1,bz+tz*bw, bx-tx*bw,y0,bz-tz*bw, bx+tx*bw,y1,bz+tz*bw, bx-tx*bw,y1,bz-tz*bw);{const hb=buildingAt(wx-nx*.5,wz-nz*.5);if(hb&&hb.base)level(SP,sp0,SP.length,hb.base)}
      SU.push(u0,v0,u1,v0,u1,v1,u0,v0,u1,v1,u0,v1);for(let q2=0;q2<6;q2++)SN.push(nx,0,nz);
      LT(x,z,9,[255,190,120],{a:.7});
    });
    const sg=new THREE.BufferGeometry();sg.setAttribute('position',new THREE.Float32BufferAttribute(SP,3));sg.setAttribute('uv',new THREE.Float32BufferAttribute(SU,2));sg.setAttribute('normal',new THREE.Float32BufferAttribute(SN,3));
    const st=new THREE.CanvasTexture(cv);st.anisotropy=8;st.colorSpace=THREE.SRGBColorSpace;const sm=new THREE.Mesh(sg,new THREE.MeshBasicMaterial({map:st,side:THREE.DoubleSide,color:new THREE.Color(1.15,1.15,1.15)}));sm.userData.own=true;sm.userData.ownMat=true;g.add(sm);
  }else t.terr=[];
  const d=new THREE.Object3D(),col=new THREE.Color(),segs=roadByTile.get(t.k)||[],nodes=nodesByTile.get(t.k)||[];
  yield;
  // cars: parked, abandoned, some with lights still on
  const cars=[],EM=[];
  for(const s of segs){if(s[5]<5.5)continue;const L=Math.hypot(s[2]-s[0],s[3]-s[1]);if(L<6)continue;const ux=(s[2]-s[0])/L,uz=(s[3]-s[1])/L;
    for(let dd=3;dd<L-2&&cars.length<34;dd+=6.2)for(const side of[-1,1]){const h=hash(s[0]*1.3+s[1]*2.1+dd*side);if(h>.34)continue;
      const crash=h<.045,off=crash?rnd(-1,1):side*(s[5]/2-1.05),x=s[0]+ux*dd-uz*off,z=s[1]+uz*dd+ux*off;
      if(Math.abs(x)>HX-5||Math.abs(z)>HZ-5||inBuilding(x,z)||onRoute(x,z,3.6)||nearStop(x,z,3)||nearRack(x,z,1.2)||!boreOf(s)&&trench(x,z,1.2))continue;cars.push([x,z,Math.atan2(ux,uz)+(side<0?Math.PI:0)+(crash?rnd(-1.2,1.2):rnd(-.04,.04)),h,lvf(x,z)?(boreOf(s)?inBoreY(boreOf(s),x,z):onHill(x,z)):0,!boreOf(s)&&onHill(x,z)>.01])}}
  if(cars.length){const Pp=[],Nn=[],Cc=[];
    cars.forEach(([x,z,a,h,dy,top],i)=>{const yd=(x,z)=>top?onHill(x,z):dy;const h2=hash(x*5.1+z*3.3),sp=pickCar(h,h2),T=CARS[sp.t],police=sp.t===15,amb=sp.t===16,sa=Math.sin(a),ca=Math.cos(a),v0=Pp.length/3,at=(lx,ly,lz)=>{const X=x+ca*lx+sa*lz,Z=z-sa*lx+ca*lz;return[X,ly+yd(X,Z),Z]};
      const df=h<.045?.85:0;for(let k=0;k<T.pos.length;k+=3){const lx=T.pos[k]+T.dF[k]*df,lz=T.pos[k+2]+T.dF[k+2]*df,nx=T.nor[k],nz=T.nor[k+2],tn=T.tint[k/3];const X=x+ca*lx+sa*lz,Z=z-sa*lx+ca*lz;Pp.push(X,T.pos[k+1]+T.dF[k+1]*df+yd(X,Z),Z);Nn.push(ca*nx+sa*nz,T.nor[k+1],-sa*nx+ca*nz);Cc.push(tn?sp.c[0]:T.col[k],tn?sp.c[1]:T.col[k+1],tn?sp.c[2]:T.col[k+2])}
      const car={kind:'car',x,z,a,hp:150,type:sp.t,v0,vn:T.pos.length/3,dead:false,off:false,burn:0,parts:[],tile:t,v:0,st:0,df,dr:0,gy:H(x,z)+dy,dy,top,_h:true};t.cars.push(car);carProps(car,t);
      const em=(l,sz,c,kind,ph)=>EM.push({p:at(l[0],l[1],l[2]),a,sz,c,kind,ph,car}),zf=T.L/2-.02,ly=T.belt*.76,lx=T.W/2-.32;
      if(police||amb){em([-.3,T.roof+.13,amb?T.L/2-1.4:-.1],[.42,.1,.2],amb?[9,3.5,.2]:[.2,.6,9],'bcnA',h2);em([.3,T.roof+.13,amb?T.L/2-1.4:-.1],[.42,.1,.2],amb?[9,3.5,.2]:[.2,.6,9],'bcnB',h2);LT(x,z,17,amb?[255,150,40]:[60,110,255],{dyn:'beacon',car,a:.9,ph:h2})}
      if(h2<.14||police||amb){em([lx,ly,zf],[.36,.12,.05],[8,7.4,6],'on');em([-lx,ly,zf],[.36,.12,.05],[8,7.4,6],'on');em([lx,ly+.05,-zf],[.34,.1,.05],[2.2,.08,.05],'on');em([-lx,ly+.05,-zf],[.34,.1,.05],[2.2,.08,.05],'on');
        const f=at(0,0,zf+.1);LT(f[0],f[2],24,[255,240,205],{dir:a,half:.42,car,a:.95});const b2=at(0,0,-zf-.2);LT(b2[0],b2[2],4.5,[255,40,30],{car,a:.5})}
      else if(h2<.26){for(const c of[[lx+.1,ly,zf-.06],[-lx-.1,ly,zf-.06],[lx+.1,ly+.05,-zf+.06],[-lx-.1,ly+.05,-zf+.06]])em(c,[.14,.1,.1],[6,2.6,.2],'haz',h2);LT(x,z,8,[255,150,30],{dyn:'haz',car,a:.7,ph:h2})}});
    const cg=new THREE.BufferGeometry();cg.setAttribute('position',new THREE.Float32BufferAttribute(Pp,3));cg.setAttribute('normal',new THREE.Float32BufferAttribute(Nn,3));cg.setAttribute('color',new THREE.Float32BufferAttribute(Cc,3));
    const cm=new THREE.Mesh(cg,carMat);cm.userData.own=true;cm.castShadow=cm.receiveShadow=true;g.add(cm);t.carMesh=cm}
  yield;const gas=[];
  for(let q=0;q<nodes.length&&gas.length<10;q+=11){const n=nodes[(q*7+3)%nodes.length],e={x:NX[n]+(hash(n)-.5)*5,z:NZ[n]+(hash(n+9)-.5)*5};if(inBuilding(e.x,e.z))continue;collide(e,.4);if(inBuilding(e.x,e.z)||onRoute(e.x,e.z,2.2)||overTunnel(e.x,e.z))continue;gas.push(e)}
  for(const e of gas)tileItem(t,'gas',e.x,0,e.z,hash(e.x)*6);
  // street lamps on the nearest wall side, benches and bins, fire drums
  const bench=(x,z,ya)=>{for(const [gq,mm,c] of benchParts)FP.push([gq,TM(x,0,z,ya).multiply(mm),c]);statics(x,z,.6,.48);for(const o of[-.43,.43])t.seats.push({x:x+Math.cos(ya)*o,z:z-Math.sin(ya)*o,yaw:ya,by:null,bench:true})};
  const bin=(x,z)=>{const fa=FP.length;for(const [gq,mm,c] of binParts)FP.push([gq,TM(x,0,z).multiply(mm),c]);t.ix.push({k:'bin',x,z,done:false,mv:lift('bin',x,z,0,fa,statics(x,z,.3,.9))});
    const h=hash(x*2.7+z*1.9);if(h<.5)FP.push([GEO.sack,TM(x+.42,.17,z+.12,h*9,1,.62,1),[.03,.03,.035]]);if(h<.2)FP.push([GEO.sack,TM(x+.2,.15,z+.5,h*5,.85,.55,.9),[.05,.05,.04]])};
  const freeAt=(x,z,R)=>{if(inBuilding(x,z)||overTunnel(x,z)||onRoute(x,z,1.5+R)||nearStop(x,z,.9+R)||nearRack(x,z,R))return false;const a=pgrid[Math.floor((z+OZ)/CS)*GW+Math.floor((x+OX)/CS)];if(a)for(const p of a)if(!p.gone&&(p.x-x)**2+(p.z-z)**2<(R+p.r)**2)return false;return true};
  const pts=[];
  for(let q=0;q<nodes.length;q+=3){const i=nodes[q];let bd=9,bx=0,bz=0;
    for(let a=0;a<8;a++){const dx=Math.cos(a*Math.PI/4),dz=Math.sin(a*Math.PI/4),dd=rayWalls(NX[i],NZ[i],dx,dz,9);if(dd<bd){bd=dd;bx=dx;bz=dz}}
    if(bd>=9&&q%6===0){const x=NX[i]+hash(i)*3,z=NZ[i]+hash(i+5)*3;if(freeAt(x,z,.4)){pts.push([x,z,0]);statics(x,z,.14)}}   // open squares: free-standing lamps
    if(false){const x=NX[i]+rnd(-1,1),z=NZ[i]+rnd(-1,1);for(const [gq,mm,c] of drumParts)FP.push([gq,TM(x,0,z).multiply(mm),c]);statics(x,z,.36,.9);t.fires.push([x,z,.9]);LT(x,z,11,[255,130,40],{dyn:'fire'})}
    else if(false){const x=NX[i]+(hash(i*2.2)-.5)*4,z=NZ[i]+(hash(i*6.1)-.5)*4;if(freeAt(x,z,.6)){for(let k=0;k<4;k++)FP.push([GEO.sack,TM(x+Math.cos(k*1.7)*.35,.15,z+Math.sin(k*1.7)*.35,k,1,.6,1),[.02,.02,.02]]);t.fires.push([x,z,.35]);LT(x,z,8,[255,120,35],{dyn:'fire'})}}   // a pile of rubbish somebody set alight
    // a chestnut seller's cart with its brazier still glowing: a winter fixture of the centre
    else if(nodeW[i]>=1&&hash(i*5.31)<.07){const x=NX[i]+(hash(i*8.3)-.5)*5,z=NZ[i]+(hash(i*3.7)-.5)*5;if(freeAt(x,z,.8)){const ya=hash(i)*6,C=(gq,m,c)=>FP.push([gq,TM(x,0,z,ya).multiply(m),c]);
        C(UBOX,TM(0,.72,0,0,1.0,.5,.62),[.18,.12,.07]);C(UBOX,TM(0,.99,0,0,1.08,.04,.7),[.25,.25,.24]);for(const sx of[-.42,.42]){C(UBOX,TM(sx,.24,.27,0,.05,.48,.05),[.05,.05,.05]);C(UBOX,TM(sx,.24,-.27,0,.05,.48,.05),[.05,.05,.05])}
        C(new THREE.CylinderGeometry(.2,.16,.26,10),TM(-.22,1.14,0),[.04,.04,.04]);C(new THREE.CylinderGeometry(.17,.17,.1,10),TM(.26,1.06,0),[.3,.2,.12]);obox(G,x-Math.cos(ya)*.22,1.275,z+Math.sin(ya)*.22,1,0,0,1,.13,.13,.012,[7,1.8,.25]);
        statics(x,z,.62);LT(x,z,7,[255,140,50],{dyn:'fire'});t.ix.push({k:'stall',x,z,done:false})}}}
  yield;
  // Street furniture goes where a town hall puts it. Roads: lamp posts on the kerb every 23-27 m, both sides staggered on avenues, one side on narrow streets.
  // Wide pedestrian streets: posts in a line down each side, with benches between them. Old-town lanes too narrow for a post: lanterns bracketed to the walls.
  // A litter bin stands by every third post. Scooters park in rows on the pavement of the bigger roads.
  for(const s of segs){const L=Math.hypot(s[2]-s[0],s[3]-s[1]);if(L<5)continue;const ux=(s[2]-s[0])/L,uz=(s[3]-s[1])/L,w=s[5],ped=w<=0,lar=s[4]===LARIOS,hs=hash(s[0]*.37+s[1]*.91),sp=ped?(lar?16:18):w>=9?27:23;let k=Math.floor(hs*4);
    for(let dd=sp*(.25+hs*.5);dd<L-1;dd+=sp,k++){const side=(!ped&&w<7)?(hs<.5?1:-1):(k%2?1:-1),cx=s[0]+ux*dd,cz=s[1]+uz*dd,px=-uz*side,pz=ux*side,wl=rayWalls(cx,cz,px,pz,15);let off,wm=0;
      if(ped){if(lar)off=Math.min(wl-1.2,4.3);else if(wl>4.2)off=Math.min(wl-1,2.8);else{off=wl-.3;wm=1}}else off=Math.min(w/2+.75,wl-.45);
      if(off<.5)continue;const x=cx+px*off,z=cz+pz*off;if(PORT&&onWalk(x,z))continue;if(Math.abs(x)>HX-3||Math.abs(z)>HZ-3||inBuilding(x,z)||(!wm&&!freeAt(x,z,.35)))continue;
      pts.push([x,z,wm]);if(wm){FP.push([UBOX,TM(x+px*.16,4.02,z+pz*.16,Math.atan2(px,pz),.05,.05,.42),[.05,.05,.05]]);continue}
      statics(x,z,.14);
      if(k%3===0){const bx2=x+ux*.8,bz2=z+uz*.8;if(freeAt(bx2,bz2,.4))bin(bx2,bz2)}
      if(ped&&(lar||wl>6)&&k%2===0){const bx2=x+ux*sp*.5-px*.1,bz2=z+uz*sp*.5-pz*.1;if(freeAt(bx2,bz2,1.1))bench(bx2,bz2,Math.atan2(-px,-pz))}
      else if(!ped&&w>=7&&hash(x*3.7+z)<.2&&wl-off>1.6){const n=3+Math.floor(hash(x+z*2)*3),ya=Math.atan2(px,pz);let ok=true;for(let j=0;j<n&&ok;j++)ok=freeAt(x+ux*(1.1+j*.72)+px*.75,z+uz*(1.1+j*.72)+pz*.75,.4);
        if(ok){for(let j=0;j<n;j++){const sx=x+ux*(1.1+j*.72)+px*.75,sz=z+uz*(1.1+j*.72)+pz*.75,hc=hash(sx*9+sz),pc=[[.75,.75,.73],[.03,.03,.03],[.5,.05,.05],[.08,.16,.4],[.65,.5,.08],[.2,.3,.22]][Math.floor(hc*6)];
            for(const [gq,mm,c] of scooterParts)FP.push([gq,TM(sx,0,sz,ya+(hc-.5)*.25,hc<.3?.92:1,1,hc<.3?.9:1).multiply(mm),c[0]===1?pc:c])}statics(x+ux*(1.1+(n-1)*.36)+px*.75,z+uz*(1.1+(n-1)*.36)+pz*.75,.5+n*.18,.9)}}}}
  yield;
  // cardboard and crates left outside the shops
  for(let q=1;q<nodes.length;q+=5){const i=nodes[q],x=NX[i]+(hash(i*1.7)-.5)*8,z=NZ[i]+(hash(i*2.9)-.5)*8;if(!freeAt(x,z,.5))continue;const h=hash(i*9.1),n=1+Math.floor(h*3);
    for(let k=0;k<n;k++)FP.push([UBOX,TM(x+k*.12,.17+k*.33,z+k*.07,h*6+k*.4,.5-k*.05,.33,.4-k*.04),k%2?[.4,.29,.17]:[.47,.35,.2]])}
  for(const l of parkLamps())if(l[2]===t.k){pts.push([l[0],l[1],0]);statics(l[0],l[1],.14)}   // lamps among the trees of the park
  if(pts.length){const post=new THREE.InstancedMesh(GEO.post,lampPostMat,pts.length),bulb=new THREE.InstancedMesh(GEO.bulb,lampBulbMat,pts.length),cone=new THREE.InstancedMesh(GEO.cone,coneMat,pts.length);
    pts.forEach(([x,z,wm],i)=>{const y=ground(x,z);d.rotation.set(0,0,0);d.scale.set(1,1,1);d.position.set(x,y,z);d.updateMatrix();post.setMatrixAt(i,wm?zeroM:d.matrix);d.position.y=y+(wm?3.98:4.26);d.updateMatrix();bulb.setMatrixAt(i,d.matrix);d.position.y=y+(wm?3.92:4.2);d.updateMatrix();cone.setMatrixAt(i,d.matrix);
      const fk=hash(x*7.7+z*3.1)<.08,L=LT(x,z,15,[255,176,92],fk?{a:.85,dyn:'flick'}:{a:.85});t.poles.push({x,z,busy:!!wm,wall:!!wm,h:2.3,fk,ph:L.ph,i,L,y:wm?3.98:4.26,off:false});bulb.setColorAt(i,col.setRGB(1,1,1));cone.setColorAt(i,col);if(fk)t.flk.push({i,ph:L.ph})});t.flkM={bulb,cone};
    post.castShadow=true;post.userData.sd=1;cone.renderOrder=3;g.add(post,bulb,cone);t.post={m:post,far:null}}
  yield;
  // traffic lights
  const tls=(tlByTile.get(t.k)||[]).filter(l=>!overTunnel(l.x,l.z));
  if(tls&&tls.length){const im=new THREE.InstancedMesh(GEO.sph,emMat,tls.length*3);t.tl={im,list:tls};
    tls.forEach((l,i)=>{t.poles.push({x:l.x,z:l.z,busy:false,h:1.55});for(const [gq,mm,c] of tlParts)FP.push([gq,TM(l.x,0,l.z,l.yaw).multiply(mm),c]);
      for(let k=0;k<3;k++){d.rotation.set(0,0,0);d.scale.set(1,1,1);d.position.set(l.x+Math.sin(l.yaw)*.27,3.18-k*.28,l.z+Math.cos(l.yaw)*.27);d.updateMatrix();im.setMatrixAt(i*3+k,d.matrix);im.setColorAt(i*3+k,col.setRGB(.02,.02,.02))}
      LT(l.x+Math.sin(l.yaw)*1.5,l.z+Math.cos(l.yaw)*1.5,8,TLC[1],{dyn:'tl',tl:l,a:.8})});g.add(im)}
  // Calle Larios light arches and strings of bulbs over the pedestrian streets
  for(const s of segs){if(s[5]>0||inCas(s[0],s[1]))continue;const L=Math.hypot(s[2]-s[0],s[3]-s[1]);if(L<5)continue;const ux=(s[2]-s[0])/L,uz=(s[3]-s[1])/L,lar=s[4]===LARIOS,hs=hash(s[0]*.71+s[1]*1.93);
    if(!lar&&hs>.3)continue;
    for(let dd=lar?3:L/2;dd<L;dd+=lar?11:40){const cx=s[0]+ux*dd,cz=s[1]+uz*dd,wl=Math.min(lar?9:7,rayWalls(cx,cz,-uz,ux,10)),wr=Math.min(lar?9:7,rayWalls(cx,cz,uz,-ux,10));if(wl+wr<3)continue;
      const A=[cx-uz*wl,0,cz+ux*wl],B=[cx+uz*wr,0,cz-ux*wr],N=lar?14:10;let prev=null;
      for(let i=0;i<=N;i++){const f=i/N,x=A[0]+(B[0]-A[0])*f,z=A[2]+(B[2]-A[2])*f,y=lar?5.2+3*Math.sin(f*Math.PI):5.6-1.1*Math.sin(f*Math.PI),p=[x,y,z];
        if(prev){if(lar){gbar(G,prev,p,.06,[3.6,2.6,1.2]);if(i%2===0)gbar(G,p,[x,y-.9,z],.04,[3,2.3,1.2])}else{gbar(G,prev,p,.012,[.05,.05,.05]);obox(G,x,y-.09,z,1,0,0,1,.07,.07,.09,hs<.1?[[7,1,1],[1,6,2],[1,2,8],[7,5,1]][i%4]:[7,5,2.4])}}
        prev=p}
      LT(cx,cz,lar?12:9,lar?[255,205,130]:[255,190,120],{a:lar?.42:.4})}}
  yield;
  // palms lining the avenues
  const pal=[];
  for(const s of segs){if(s[5]<8)continue;const L=Math.hypot(s[2]-s[0],s[3]-s[1]),ux=(s[2]-s[0])/L,uz=(s[3]-s[1])/L;
    for(let dd=4;dd<L&&pal.length<60;dd+=13)for(const side of[-1,1]){const x=s[0]+ux*dd-uz*side*(s[5]/2+1.7),z=s[1]+uz*dd+ux*side*(s[5]/2+1.7);if(inBuilding(x,z)||Math.abs(x)>HX-3||Math.abs(z)>HZ-3||onRoute(x,z,1.7)||nearStop(x,z,1.4)||nearRack(x,z,.5)||overTunnel(x,z))continue;pal.push([x,z,7+hash(x+z)*4])}}
  if(pal.length){const pt=new THREE.InstancedMesh(GEO.palmT,palmMat,pal.length),pf=new THREE.InstancedMesh(GEO.frond,frondMat,pal.length);
    pal.forEach(([x,z,h],i)=>{const y=ground(x,z);d.position.set(x,y+h/2,z);d.scale.set(1,h,1);d.rotation.set(0,0,0);d.updateMatrix();pt.setMatrixAt(i,d.matrix);d.position.y=y+h;d.scale.set(1,1,1);d.rotation.y=h*3;d.updateMatrix();pf.setMatrixAt(i,d.matrix);statics(x,z,.25);t.trees.push({x,z,r:.22,n:'Palm tree',h:2.3,busy:false})});
    pt.castShadow=pf.castShadow=true;g.add(pt,pf)}
  // litter
  if(nodes.length){const n=Math.min(TOUCH?110:340,nodes.length*4),pm=new THREE.InstancedMesh(GEO.paper,flatMatI,n);
    for(let i=0;i<n;i++){const nd=nodes[(i*13)%nodes.length];d.position.set(NX[nd]+(hash(i*1.1+nd)-.5)*9,.12+i*.0004,NZ[nd]+(hash(i*2.3+nd)-.5)*9);d.rotation.set(0,hash(i)*6,0);const s=.18+hash(i*5)*.3;d.scale.set(s,1,s*1.4);d.updateMatrix();pm.setMatrixAt(i,d.matrix);const v=.25+hash(i*9)*.5,fl=hash(i*4.7);if(fl<.1)pm.setColorAt(i,col.setRGB(.5,.08,.06));else if(fl<.17)pm.setColorAt(i,col.setRGB(.55,.42,.08));else if(fl<.22)pm.setColorAt(i,col.setRGB(.1,.2,.4));else pm.setColorAt(i,col.setRGB(v,v*.97,v*.9))}
    g.add(pm)}
  portTile(t,statics,LT,freeAt);stopTile(t,statics,LT,FP);rackTile(t,FP,statics);boreTile(t,LT);
  // boxes: deliveries left beside shop doors, and stacks on the quays and round the market
  for(const s of t.ix)if(s.k==='shop'&&!s.big){const q=hash(s.x*7.1+s.z*2.3);if(q>.3)continue;const sg=q<.15?1:-1,x=s.x-s.nx*.33-s.nz*1.25*sg,z=s.z-s.nz*.33+s.nx*1.25*sg;if(freeAt(x,z,.3))stack(x,z,Math.atan2(s.nx,s.nz),hash(s.x+s.z*3),1+Math.floor(q*9.9))}
  for(const n of nodes){const nm=nodeName[n]>=0?W.names[nodeName[n]]:'';if(!/Atarazanas|Muelle|Puerto/.test(nm)||hash(n*2.7)>.3)continue;const e={x:NX[n]+(hash(n*3.3)-.5)*5,z:NZ[n]+(hash(n*4.1)-.5)*5};if(inBuilding(e.x,e.z))continue;collide(e,.45);if(freeAt(e.x,e.z,.4))stack(e.x,e.z,hash(n)*6,hash(n*1.3),2+(hash(n*5.9)>.5?1:0))}
  yield;if(FP.length){const m=new THREE.Mesh(onTop(toGeo(mergeGeo(FP))),furnMat);m.castShadow=m.receiveShadow=true;m.userData.own=true;g.add(m);
    const at=new Uint32Array(FP.length+1);for(let i=0;i<FP.length;i++){const q=FP[i][0];at[i+1]=at[i]+(q.index?q.index.count:q.attributes.position.count)}for(const q of t.mv){q.v0=at[q.a];q.vn=at[q.b]-q.v0;q.mesh=m}}
  yield;if(G.pos.length){const m=new THREE.Mesh(toGeo(G),glowMat);m.userData.own=true;g.add(m)}
  if(NS.p.length){const ng=new THREE.BufferGeometry();ng.setAttribute('position',new THREE.Float32BufferAttribute(NS.p,3));ng.setAttribute('uv',new THREE.Float32BufferAttribute(NS.u,2));ng.setAttribute('normal',new THREE.Float32BufferAttribute(NS.n,3));const m=new THREE.Mesh(ng,neonMat);m.userData.own=true;g.add(m)}
  if(EM.length){const im=new THREE.InstancedMesh(GEO.em,emMat,EM.length);EM.forEach((e,i)=>{d.position.set(e.p[0],e.p[1],e.p[2]);d.rotation.set(0,e.a,0);d.scale.set(e.sz[0],e.sz[1],e.sz[2]);d.updateMatrix();im.setMatrixAt(i,d.matrix);im.setColorAt(i,col.setRGB(e.c[0],e.c[1],e.c[2]))});g.add(im);t.em={im,list:EM}}
  yield;tune(g,true);
  // shown one mesh per frame: the vertex data of a whole tile is tens of megabytes, and handing it to the graphics card in a single frame is a visible stall
  const parts=g.children.filter(o=>o.visible);for(const o of parts)o.visible=false;scene.add(g);for(const o of parts){o.visible=true;yield 1}
}
const emC=new THREE.Color();
function updateEmissives(time){ // blinking hazards, beacons, traffic lights
  for(const t of tiles.values()){if(t.state!=='ready')continue;const td=tileDist(t);if(t.post&&t.post.m.userData.sg){const q=t.post,far=td>60;if(far!==q.far){q.far=far;q.hi=q.hi||q.m.geometry;q.lo=q.lo||shareGeo(GEO.postLo);q.m.geometry=far?q.lo:q.hi}}if(td>140)continue;   // lamp posts of the next streets are a simpler model
    if(t.em){const {im,list}=t.em;let ch=false;for(let i=0;i<list.length;i++){const e=list[i];if(e.kind==='on'&&!e.car.off&&e.done)continue;e.done=1;let m=1;
        if(e.car.off)m=0;else if(e.kind==='haz')m=(time*1.4+e.ph)%1<.5?1:.02;else if(e.kind==='bcnA')m=Math.sin(time*13+e.ph*6)>0?1:.03;else if(e.kind==='bcnB')m=Math.sin(time*13+e.ph*6)>0?.03:1;
        im.setColorAt(i,emC.setRGB(e.c[0]*m,e.c[1]*m,e.c[2]*m));ch=true}if(ch)im.instanceColor.needsUpdate=true}
    if(t.flk&&t.flk.length&&t.flkM){for(const f of t.flk){const m=flick(time,f.ph);emC.setRGB(m,m,m);t.flkM.bulb.setColorAt(f.i,emC);t.flkM.cone.setColorAt(f.i,emC)}t.flkM.bulb.instanceColor.needsUpdate=t.flkM.cone.instanceColor.needsUpdate=true}
    if(t.tl){const {im,list}=t.tl;list.forEach((l,i)=>{const s=tlState(l,time);for(let k=0;k<3;k++){const on=s===k,c=TLC[k];im.setColorAt(i*3+k,on?emC.setRGB(c[0]/28,c[1]/28,c[2]/28):emC.setRGB(.02,.02,.02))}});im.instanceColor.needsUpdate=true}}
}
function populateTile(t,data){
  const nodes=nodesByTile.get(t.k)||[];if(!nodes.length)return;
  let want=Math.round(nodes.length*DENS*(1+.15*(day-1))),guard=0;
  while(want>0&&zombies.length<ZMAX&&guard++<500){const n=nodes[rnd(nodes.length)|0];if((NX[n]-P.x)**2+(NZ[n]-P.z)**2<(grace>0?170*170:55*55))continue;if(nodeW[n]>=1.5&&Math.random()<.85)continue;
    const c=1+(rnd(1)<.35?rnd(7)|0:rnd(2)|0);for(let i=0;i<c&&want>0;i++){spawnZombieAt(n);want--}}
  if(t.first){for(let i=0;i<2;i++)spawnPickup(Math.random()<.7?'ammo':'med',nodes[rnd(nodes.length)|0]);const bed=nodes.filter(n=>NU[n]&&BORES[NU[n]-1].river);if(bed.length>4)for(const k of['ammo','med'])spawnPickup(k,bed[rnd(bed.length)|0])   // worth the climb down
    }
  // the crowd: people fill the main streets, some stand talking, some walk in pairs, some sit
  const k=CROWD*(t.first?1:.4);
  for(const n of nodes){if(people.length>=PMAX)break;const w=nodeW[n];if(people.length>=PMAX*(w>=6?1:w>=3?.66:.45))continue;let c=w>=1?w*k:(Math.random()<.02*k?1:0);c=Math.floor(c)+(Math.random()<c%1?1:0);
    for(let i=0;i<c&&people.length<PMAX;i++){const R=w>=5?7:4.5,e={x:NX[n]+rnd(-R,R),z:NZ[n]+rnd(-R,R)};if(inBuilding(e.x,e.z))continue;if(TR)offRoad(e,e.x,e.z);e.gy=NY[n];collide(e,.4);if(inBuilding(e.x,e.z))continue;const q=spawnPerson(e.x,e.z,n),r=Math.random();
      if(r<.13&&w>=1.5){const m=1+(rnd(3)|0);q.chat=[e.x,e.z];q.wait=rnd(12,70);q.x+=.7;for(let j=0;j<m&&people.length<PMAX;j++){const a=(j+1)/(m+1)*6.283,o=spawnPerson(e.x+Math.cos(a)*.7,e.z+Math.sin(a)*.7,n);o.chat=q.chat;o.wait=q.wait+rnd(-6,6);o.bag=false;i++}}
      else if(r<.3&&people.length<PMAX){const o=spawnPerson(e.x+.6,e.z,n);o.guard=q;o.pal=true;o.bag=false;o.phone=0;o.kind=q.kind==='obliv'?'norm':q.kind;q.wait=o.wait=0;i++}
      else if(r<.75)q.wait=0}}
  stopPeople(t,k);
  let sat=0;for(const q of people)if(q.state==='sit')sat++;
  if(t.seats)for(const s of t.seats){if(people.length>=PMAX*.8||sat>PMAX*.3)break;if(s.by||Math.random()>(s.bench?.3:.62)*Math.min(1,k*1.3))continue;const n=nearestNode(s.x,s.z,false);if(n<0||(s.x-P.x)**2+(s.z-P.z)**2<9)continue;
    const q=spawnPerson(s.x,s.z,n,null,true,s.terr?'B':undefined);q.state='sit';q.pose=2;q.seat=s;s.by=q;q.yaw=s.yaw;q.sitT=s.terr?rnd(90,600):rnd(25,120);q.sv=s.terr?1+(rnd(3)|0):Math.random()<.35?3:0;q.bag=false;sat++;if(q.kind==='obliv'&&!q.sv)q.phone=1}
  // a waiter for each terrace worth the name, going between the door and the tables
  if(t.terr)for(const tr of t.terr){if(tr.n<3||!tr.tabs.length||people.length>=PMAX||Math.random()>k*.45||inBuilding(tr.door[0],tr.door[1]))continue;const n=nearestNode(tr.x,tr.z,false);if(n<0)continue;
    const q=spawnPerson(tr.door[0],tr.door[1],n,null,true,'W');q.wtr=[tr.door,...tr.tabs.slice(0,4)];q.wait=rnd(1,5);q.bag=false;q.phone=0;q.kind='norm'}
}

/* ================= characters: GPU-skinned and instanced ================= */
const rigs=[];let CLIP={},player=null;
const FDET=TOUCH?0:2,HI_MAX=TOUCH?22:70,LO_MAX=ZMAX+PMAX+120;
const _a=new THREE.Vector3(),_b=new THREE.Vector3(),_q=new THREE.Quaternion(),_wq=new THREE.Quaternion(),_pq=new THREE.Quaternion();
function turnBoneWorld(bone,q){bone.getWorldQuaternion(_wq);_wq.premultiply(q);bone.parent.getWorldQuaternion(_pq);bone.quaternion.copy(_pq.invert().multiply(_wq));bone.updateMatrixWorld(true)}
function aimBone(bone,child,dir){_a.setFromMatrixPosition(bone.matrixWorld);_b.setFromMatrixPosition(child.matrixWorld).sub(_a).normalize();_q.setFromUnitVectors(_b,dir);turnBoneWorld(bone,_q)}
const rigBones=root=>{const B={};root.traverse(o=>{if(o.isBone||o.userData.bone){const n=o.name.replace(/^mixamorig:?/,'');B[n]=o}});return B};
const PLAN=[['ZW','m_zombie',40,null],['ZI','m_sway',44,'zi'],['HR','m_run',24,null],['HI','m_idle',30,null],['HW','m_walk',32,null],['HP','m_run',24,'panic'],['HC','m_idle',16,'cower'],['HL','m_idle',12,'cling'],['ZL','m_limp',40,null],['HO','m_slow',36,'old'],['HS','m_idle',12,'sit'],
  ['DB','m_fallB',30,null,2],['DF','m_idle',24,'dieF',1],['DS','m_idle',24,'dieS',1],['ZA','m_idle',16,'zatk'],['ZF','m_idle',20,'zfeed'],['HT','m_talk',48,null],['HF','m_phone',30,null],['HK','m_scared',30,null],['RB','m_riseB',44,null,2],['ZM','m_mummy',40,null],['HJ','m_jog',24,null],['SD','m_idle',40,'sitDrink'],['SE','m_idle',32,'sitEat'],['SC','m_talk',48,'legs'],['CA','m_idle',8,'aimP'],
  ['CG','m_idle',16,'lowReady'],['CF','m_idle',10,'aimKick',1],['PG','m_idle',16,'guard'],['PJ','m_idle',12,'jab',1],['PC','m_idle',12,'cross',1],['PH','m_idle',12,'hook',1],['PK','m_idle',14,'kick',1],['ZL1','m_idle',12,'swipeL',1],['ZR1','m_idle',12,'swipeR',1],['ZB1','m_idle',12,'biteP',1]];
const GUNCLIP={CA:1,CG:1,CF:1},GHAND=[];   // GHAND: where the right hand is in every row of the gun clips, for each body, so a pistol can be put in it
const SITC=['HS','SD','SE','SC'];
const CLIPD={};   // per clip: metres covered in one cycle (so feet do not slide), and where a one-shot move ends up

const V3=(x,y,z)=>new THREE.Vector3(x,y,z).normalize();
const _q2=new THREE.Quaternion(),_q3=new THREE.Quaternion();
function aimW(bone,child,dir,w){if(w<=.001)return;if(w>=.999){aimBone(bone,child,dir);return}_q2.copy(bone.quaternion);aimBone(bone,child,dir);_q3.copy(bone.quaternion);bone.quaternion.copy(_q2).slerp(_q3,w);bone.updateMatrixWorld(true)}
function makeMods(RB){const X=new THREE.Vector3(1,0,0),Zx=new THREE.Vector3(0,0,1),Y=new THREE.Vector3(0,1,0);return{
    // a body going down: the knees give, it tips over, lands and settles. sign -1 lands on its back, +1 on its face; roll turns it onto its side
    die(f,s,roll){const E=t=>t*t*(3-2*t),C=(t,a,b)=>clamp((t-a)/(b-a),0,1),hp=_a.setFromMatrixPosition(RB.Hips.matrixWorld),h=hp.y,x0=hp.x,z0=hp.z,bk=C(f,0,.3),tip=E(C(f,.08,.68)),ld=C(f,.68,1),th=Math.PI/2*tip*(1+.06*Math.sin(ld*Math.PI)),wf=Math.sin(C(f,.04,.6)*Math.PI);
      aimW(RB.LeftArm,RB.LeftForeArm,V3(.7,.5,-.5*s),wf*.8);aimW(RB.RightArm,RB.RightForeArm,V3(-.7,.6,-.3*s),wf*.8);
      _q.setFromAxisAngle(X,-s*.3*Math.sin(tip*Math.PI));turnBoneWorld(RB.Spine,_q);
      _q.setFromAxisAngle(X,s*th);turnBoneWorld(RB.Hips,_q);if(roll){_q.setFromAxisAngle(Zx,roll*tip);turnBoneWorld(RB.Hips,_q)}
      _a.set(x0,Math.max(roll?.2:.12,h*Math.cos(th)*(1-.3*bk*(1-tip))),z0+s*h*Math.sin(th)*.72);RB.Hips.parent.worldToLocal(_a);RB.Hips.position.copy(_a);RB.Hips.updateMatrixWorld(true);
      return E(C(f,.42,.95))},
    dieB(f){const w=this.die(f,-1,0);
      aimW(RB.LeftArm,RB.LeftForeArm,V3(1,-.02,-.4),w);aimW(RB.LeftForeArm,RB.LeftHand,V3(.55,0,-.85),w);aimW(RB.RightArm,RB.RightForeArm,V3(-1,-.02,.25),w);aimW(RB.RightForeArm,RB.RightHand,V3(-.8,0,.6),w);
      aimW(RB.LeftUpLeg,RB.LeftLeg,V3(.28,0,1),w);aimW(RB.LeftLeg,RB.LeftFoot,V3(.15,-.05,1),w);aimW(RB.RightUpLeg,RB.RightLeg,V3(-.2,.5,1),w);aimW(RB.RightLeg,RB.RightFoot,V3(-.1,-.8,.55),w);
      _q.setFromAxisAngle(Zx,.6*w);turnBoneWorld(RB.Head,_q)},
    dieF(f){const w=this.die(f,1,0);
      aimW(RB.LeftArm,RB.LeftForeArm,V3(.55,0,1),w);aimW(RB.LeftForeArm,RB.LeftHand,V3(.15,0,1),w);aimW(RB.RightArm,RB.RightForeArm,V3(-1,0,.15),w);aimW(RB.RightForeArm,RB.RightHand,V3(-.25,0,-1),w);
      aimW(RB.LeftUpLeg,RB.LeftLeg,V3(.22,0,-1),w);aimW(RB.LeftLeg,RB.LeftFoot,V3(.1,0,-1),w);aimW(RB.RightUpLeg,RB.RightLeg,V3(-.55,0,-.85),w);aimW(RB.RightLeg,RB.RightFoot,V3(-.5,0,.6),w);
      _q.setFromAxisAngle(Zx,-.7*w);turnBoneWorld(RB.Head,_q)},
    dieS(f){const w=this.die(f,-1,1.15);
      aimW(RB.LeftArm,RB.LeftForeArm,V3(-1,-.1,-.35),w);aimW(RB.LeftForeArm,RB.LeftHand,V3(-.45,-.1,-.9),w);aimW(RB.RightArm,RB.RightForeArm,V3(-.8,-.15,.35),w);aimW(RB.RightForeArm,RB.RightHand,V3(-.6,0,-.7),w);
      aimW(RB.LeftUpLeg,RB.LeftLeg,V3(-.6,-.05,1),w);aimW(RB.LeftLeg,RB.LeftFoot,V3(.45,-.05,1),w);aimW(RB.RightUpLeg,RB.RightLeg,V3(-.1,0,1),w);aimW(RB.RightLeg,RB.RightFoot,V3(.1,0,1),w)},
    zatk(f){const u=Math.max(0,Math.sin(f*6.283));_q.setFromAxisAngle(X,.28+.28*u);turnBoneWorld(RB.Spine,_q);_q.setFromAxisAngle(X,-.3+.55*u);turnBoneWorld(RB.Head,_q);   // lunge, grab, snap
      aimBone(RB.LeftArm,RB.LeftForeArm,V3(.25,.08-.3*u,1));aimBone(RB.LeftForeArm,RB.LeftHand,V3(-.12,.12-.45*u,1));aimBone(RB.RightArm,RB.RightForeArm,V3(-.25,.16-.3*u,1));aimBone(RB.RightForeArm,RB.RightHand,V3(.12,.02-.35*u,1))},
    zfeed(f){const fy=()=>Math.min(_a.setFromMatrixPosition(RB.LeftFoot.matrixWorld).y,_b.setFromMatrixPosition(RB.RightFoot.matrixWorld).y),f0=fy(),b=Math.sin(f*12.566);   // down over the body, tearing at it
      aimBone(RB.LeftUpLeg,RB.LeftLeg,V3(.3,-.15,1));aimBone(RB.LeftLeg,RB.LeftFoot,V3(.05,-1,-.5));aimBone(RB.RightUpLeg,RB.RightLeg,V3(-.3,-.15,1));aimBone(RB.RightLeg,RB.RightFoot,V3(-.05,-1,-.5));
      const dy=fy()-f0;_a.setFromMatrixPosition(RB.Hips.matrixWorld);_a.y-=dy;RB.Hips.parent.worldToLocal(_a);RB.Hips.position.copy(_a);RB.Hips.updateMatrixWorld(true);
      _q.setFromAxisAngle(X,.85+.07*b);turnBoneWorld(RB.Spine,_q);_q.setFromAxisAngle(X,.25+.2*b);turnBoneWorld(RB.Head,_q);
      aimBone(RB.LeftArm,RB.LeftForeArm,V3(.22,-.8,.6));aimBone(RB.LeftForeArm,RB.LeftHand,V3(-.1,-.9+.2*b,.5));aimBone(RB.RightArm,RB.RightForeArm,V3(-.22,-.8,.6));aimBone(RB.RightForeArm,RB.RightHand,V3(.1,-.9-.2*b,.5))},
    talk(f){this.arms(0,0);const s=Math.sin(f*6.283),s2=Math.sin(f*12.566+1);aimBone(RB.RightArm,RB.RightForeArm,V3(-.3,-1,.25+.1*s));aimBone(RB.RightForeArm,RB.RightHand,V3(-.05+.25*s2,.25+.3*s,1));_q.setFromAxisAngle(X,.07*s2);turnBoneWorld(RB.Head,_q)},
    phone(f){this.arms(0,0);aimBone(RB.RightArm,RB.RightForeArm,V3(-.2,-1,.45));aimBone(RB.RightForeArm,RB.RightHand,V3(.3,.55,1));_q.setFromAxisAngle(X,.38+.03*Math.sin(f*6.283));turnBoneWorld(RB.Head,_q)},
    startle(f){const s=Math.sin(f*6.283);_q.setFromAxisAngle(X,-.1);turnBoneWorld(RB.Spine,_q);aimBone(RB.LeftArm,RB.LeftForeArm,V3(.35,-1,.2));aimBone(RB.LeftForeArm,RB.LeftHand,V3(.1,.3+.05*s,1));aimBone(RB.RightArm,RB.RightForeArm,V3(-.35,-1,.2));aimBone(RB.RightForeArm,RB.RightHand,V3(-.1,.35+.05*s,1))},
    zw(){_q.setFromAxisAngle(X,.3);turnBoneWorld(RB.Spine,_q);_q.setFromAxisAngle(Zx,.22);turnBoneWorld(RB.Head,_q);_q.setFromAxisAngle(X,.25);turnBoneWorld(RB.Head,_q);
      aimBone(RB.LeftArm,RB.LeftForeArm,V3(.22,-.28,1));aimBone(RB.LeftForeArm,RB.LeftHand,V3(.05,-.12,1));aimBone(RB.RightArm,RB.RightForeArm,V3(-.3,-.62,1));aimBone(RB.RightForeArm,RB.RightHand,V3(-.1,-.3,1))},
    aimP(){aimBone(RB.RightArm,RB.RightForeArm,V3(-.14,-.1,1));aimBone(RB.RightForeArm,RB.RightHand,V3(.06,.02,1));aimBone(RB.LeftArm,RB.LeftForeArm,V3(.34,-.3,1));aimBone(RB.LeftForeArm,RB.LeftHand,V3(-.55,.14,1))},   // two hands on a pistol
    lowReady(){this.stance(1);aimBone(RB.RightArm,RB.RightForeArm,V3(-.12,-1,.22));aimBone(RB.RightForeArm,RB.RightHand,V3(.3,-.62,.8));aimBone(RB.LeftArm,RB.LeftForeArm,V3(.2,-1,.25));aimBone(RB.LeftForeArm,RB.LeftHand,V3(-.5,-.55,.8))},   // both hands on it, pointing at the ground
    aimKick(f){const k=Math.min(1,f*9)*(1-f)*(1-f);_q.setFromAxisAngle(X,-.16*k);turnBoneWorld(RB.Spine,_q);aimBone(RB.RightArm,RB.RightForeArm,V3(-.14,-.1+.3*k,1));aimBone(RB.RightForeArm,RB.RightHand,V3(.06,.02+.75*k,1-.2*k));aimBone(RB.LeftArm,RB.LeftForeArm,V3(.34,-.3+.3*k,1));aimBone(RB.LeftForeArm,RB.LeftHand,V3(-.55,.14+.6*k,1-.2*k))},
    // blows. ext(): 0 at rest, a little negative while winding up, 1 at full reach at 42% of the clip, which is when the damage lands
    ext(f){return f<.2?-.35*Math.sin(f/.2*1.571):f<.42?-.35+1.35*Math.pow((f-.2)/.22,1.6):f<.52?1:Math.pow(1-(f-.52)/.48,1.5)},
    stance(w){const fy=()=>Math.min(_a.setFromMatrixPosition(RB.LeftFoot.matrixWorld).y,_b.setFromMatrixPosition(RB.RightFoot.matrixWorld).y),f0=fy();aimW(RB.LeftUpLeg,RB.LeftLeg,V3(.14,-1,.36),w);aimW(RB.LeftLeg,RB.LeftFoot,V3(.03,-1,-.12),w);aimW(RB.RightUpLeg,RB.RightLeg,V3(-.16,-1,-.08),w);aimW(RB.RightLeg,RB.RightFoot,V3(-.05,-1,-.42),w);
      const dy=fy()-f0;_a.setFromMatrixPosition(RB.Hips.matrixWorld);_a.y-=dy;RB.Hips.parent.worldToLocal(_a);RB.Hips.position.copy(_a);RB.Hips.updateMatrixWorld(true)},   // feet back on the ground
    turnUp(a,lean){_q.setFromAxisAngle(Y,a);turnBoneWorld(RB.Spine,_q);if(lean){_q.setFromAxisAngle(X,lean);turnBoneWorld(RB.Spine,_q)}_q.setFromAxisAngle(Y,-a*.8);turnBoneWorld(RB.Neck,_q)},
    fists(l,r,L,R){const m=(a,b,t)=>V3(a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,a[2]+(b[2]-a[2])*t);   // each arm goes from the guard toward the blow by l or r
      aimBone(RB.LeftArm,RB.LeftForeArm,m([.3,-.8,.45],L?L[0]:[0,0,0],L?l:0));aimBone(RB.LeftForeArm,RB.LeftHand,m([-.18,.8,.6],L?L[1]:[0,0,0],L?l:0));
      aimBone(RB.RightArm,RB.RightForeArm,m([-.3,-.85,.35],R?R[0]:[0,0,0],R?r:0));aimBone(RB.RightForeArm,RB.RightHand,m([.2,.85,.5],R?R[1]:[0,0,0],R?r:0))},
    guard(f){this.stance(1);const b=Math.sin(f*6.283);this.turnUp(.25+.05*b,.1+.03*b);this.fists(0,0)},
    jab(f){const e=this.ext(f);this.stance(1);this.turnUp(.25-.6*e,.1+.12*e);this.fists(e,0,[[.1,.02,1],[-.04,.06,1]])},
    cross(f){const e=this.ext(f);this.stance(1);this.turnUp(.25+.5*e,.1+.2*e);this.fists(0,e,null,[[-.05,.02,1],[.1,.08,1]])},
    hook(f){const e=this.ext(f);this.stance(1);this.turnUp(.1+1.05*e,.12+.1*e);this.fists(0,e,null,[[-.75,.05,.8],[.75,.12,.7]])},
    kick(f){const e=Math.max(0,this.ext(f)),c=clamp(f/.25,0,1)*(1-clamp((f-.7)/.3,0,1));this.stance(1);this.turnUp(.2,.08-.42*e);this.fists(0,0);aimW(RB.RightUpLeg,RB.RightLeg,V3(-.08,-.45+.4*e,1),c);aimW(RB.RightLeg,RB.RightFoot,V3(0,-1+1.02*e,-.15+1.15*e),c)},
    // the infected: one arm raked across, or both hands grabbing and the teeth going in
    swipe(f,s){const e=this.ext(f),w=clamp(-e/.35,0,1),r=Math.max(0,e);this.stance(.6);this.turnUp(-s*(.45*r-.4*w),.22+.35*r);_q.setFromAxisAngle(X,-.3-.1*r);turnBoneWorld(RB.Head,_q);
      const A=s>0?[RB.LeftArm,RB.LeftForeArm,RB.LeftHand]:[RB.RightArm,RB.RightForeArm,RB.RightHand],O=s>0?[RB.RightArm,RB.RightForeArm,RB.RightHand]:[RB.LeftArm,RB.LeftForeArm,RB.LeftHand];
      aimBone(A[0],A[1],V3(s*(.35+.4*w-.45*r),.05+.8*w-.15*r,1-.7*w));aimBone(A[1],A[2],V3(s*(.05-.55*r),.2+.75*w-.6*r,1-.6*w));aimBone(O[0],O[1],V3(-s*.3,-.35,1));aimBone(O[1],O[2],V3(s*.1,.1,1))},
    swipeL(f){this.swipe(f,1)},swipeR(f){this.swipe(f,-1)},
    biteP(f){const e=this.ext(f),r=Math.max(0,e);this.stance(.8);_q.setFromAxisAngle(X,.12+.6*e);turnBoneWorld(RB.Spine,_q);_q.setFromAxisAngle(X,-.55+.35*r);turnBoneWorld(RB.Head,_q);
      aimBone(RB.LeftArm,RB.LeftForeArm,V3(.4,.05-.2*r,1));aimBone(RB.LeftForeArm,RB.LeftHand,V3(-.1-.5*r,.15-.1*r,1-.5*r));aimBone(RB.RightArm,RB.RightForeArm,V3(-.4,.05-.2*r,1));aimBone(RB.RightForeArm,RB.RightHand,V3(.1+.5*r,.15-.1*r,1-.5*r))},
    zi(){_q.setFromAxisAngle(X,.36);turnBoneWorld(RB.Spine,_q);_q.setFromAxisAngle(Zx,.3);turnBoneWorld(RB.Head,_q);_q.setFromAxisAngle(X,.4);turnBoneWorld(RB.Head,_q)},
    cower(){const fy=()=>Math.min(_a.setFromMatrixPosition(RB.LeftFoot.matrixWorld).y,_b.setFromMatrixPosition(RB.RightFoot.matrixWorld).y),f0=fy();   // squat with the arms over the head
      aimBone(RB.LeftUpLeg,RB.LeftLeg,V3(.2,-.2,1));aimBone(RB.LeftLeg,RB.LeftFoot,V3(.05,-1,-.4));aimBone(RB.RightUpLeg,RB.RightLeg,V3(-.2,-.2,1));aimBone(RB.RightLeg,RB.RightFoot,V3(-.05,-1,-.4));
      const dy=fy()-f0;_a.setFromMatrixPosition(RB.Hips.matrixWorld);_a.y-=dy;RB.Hips.parent.worldToLocal(_a);RB.Hips.position.copy(_a);RB.Hips.updateMatrixWorld(true);
      _q.setFromAxisAngle(X,.7);turnBoneWorld(RB.Spine,_q);_q.setFromAxisAngle(X,.3);turnBoneWorld(RB.Head,_q);
      aimBone(RB.LeftArm,RB.LeftForeArm,V3(.45,.5,.7));aimBone(RB.LeftForeArm,RB.LeftHand,V3(-.55,.55,-.2));aimBone(RB.RightArm,RB.RightForeArm,V3(-.45,.5,.7));aimBone(RB.RightForeArm,RB.RightHand,V3(.55,.55,-.2))},
    cling(){aimBone(RB.LeftUpLeg,RB.LeftLeg,V3(.35,-.45,.8));aimBone(RB.LeftLeg,RB.LeftFoot,V3(-.2,-.9,-.3));aimBone(RB.RightUpLeg,RB.RightLeg,V3(-.35,-.45,.8));aimBone(RB.RightLeg,RB.RightFoot,V3(.2,-.9,-.3));
      aimBone(RB.LeftArm,RB.LeftForeArm,V3(.3,.6,.75));aimBone(RB.LeftForeArm,RB.LeftHand,V3(-.5,.45,.7));aimBone(RB.RightArm,RB.RightForeArm,V3(-.3,.6,.75));aimBone(RB.RightForeArm,RB.RightHand,V3(.5,.45,.7))},
    zl(){_q.setFromAxisAngle(X,.44);turnBoneWorld(RB.Spine,_q);_q.setFromAxisAngle(Zx,-.32);turnBoneWorld(RB.Spine1||RB.Spine,_q);_q.setFromAxisAngle(Zx,-.5);turnBoneWorld(RB.Head,_q);   // dragging lurch: twisted trunk, one dead arm, lolling head
      aimBone(RB.RightArm,RB.RightForeArm,V3(-.25,-.15,1));aimBone(RB.RightForeArm,RB.RightHand,V3(.1,.15,1));aimBone(RB.LeftArm,RB.LeftForeArm,V3(.3,-1,.05));aimBone(RB.LeftForeArm,RB.LeftHand,V3(.12,-1,.25))},
    // the motion clips were made for a soldier carrying a rifle; ordinary people let their arms hang and swing with the opposite leg
    arms(sw,bend){const lz=(u,l)=>{_a.setFromMatrixPosition(u.matrixWorld);return _b.setFromMatrixPosition(l.matrixWorld).sub(_a).normalize().z},l=lz(RB.RightUpLeg,RB.RightLeg)*sw,r=lz(RB.LeftUpLeg,RB.LeftLeg)*sw;
      aimBone(RB.LeftArm,RB.LeftForeArm,V3(.13,-1,l));aimBone(RB.LeftForeArm,RB.LeftHand,V3(.04,-1+bend,l+.18+bend));aimBone(RB.RightArm,RB.RightForeArm,V3(-.13,-1,r));aimBone(RB.RightForeArm,RB.RightHand,V3(-.04,-1+bend,r+.18+bend))},
    civI(){this.arms(0,0)},civW(){this.arms(.9,0)},civR(){this.arms(1.1,.75)},
    old(){_q.setFromAxisAngle(X,.27);turnBoneWorld(RB.Spine,_q);_q.setFromAxisAngle(X,-.12);turnBoneWorld(RB.Head,_q)},
    legs(){const fy=()=>Math.min(_a.setFromMatrixPosition(RB.LeftFoot.matrixWorld).y,_b.setFromMatrixPosition(RB.RightFoot.matrixWorld).y),f0=fy();
      aimBone(RB.LeftUpLeg,RB.LeftLeg,V3(.14,-.08,1));aimBone(RB.LeftLeg,RB.LeftFoot,V3(.02,-1,.1));aimBone(RB.RightUpLeg,RB.RightLeg,V3(-.14,-.08,1));aimBone(RB.RightLeg,RB.RightFoot,V3(-.02,-1,.1));
      const dy=fy()-f0;_a.setFromMatrixPosition(RB.Hips.matrixWorld);_a.y-=dy;RB.Hips.parent.worldToLocal(_a);RB.Hips.position.copy(_a);RB.Hips.updateMatrixWorld(true)},
    sit(){this.legs();aimBone(RB.LeftArm,RB.LeftForeArm,V3(.25,-1,.3));aimBone(RB.LeftForeArm,RB.LeftHand,V3(-.15,-.35,1));aimBone(RB.RightArm,RB.RightForeArm,V3(-.25,-1,.3));aimBone(RB.RightForeArm,RB.RightHand,V3(.15,-.35,1))},
    sitDrink(f){this.legs();const k=Math.sin(Math.PI*clamp((f-.12)/.34,0,1)),m=(a,b)=>a+(b-a)*k;   // the glass comes up, a sip, and down again
      _q.setFromAxisAngle(X,-.12*k);turnBoneWorld(RB.Head,_q);aimBone(RB.LeftArm,RB.LeftForeArm,V3(.25,-1,.3));aimBone(RB.LeftForeArm,RB.LeftHand,V3(-.15,-.3,1));
      aimBone(RB.RightArm,RB.RightForeArm,V3(-.25,m(-1,-.3),m(.35,1)));aimBone(RB.RightForeArm,RB.RightHand,V3(m(.1,.3),m(-.15,1),m(1,.12)))},
    sitEat(f){this.legs();const k=Math.max(0,Math.sin(f*12.566))**2,m=(a,b)=>a+(b-a)*k;_q.setFromAxisAngle(X,.2);turnBoneWorld(RB.Spine,_q);_q.setFromAxisAngle(X,.16);turnBoneWorld(RB.Head,_q);   // leaning over the plate
      aimBone(RB.LeftArm,RB.LeftForeArm,V3(.28,-.9,.45));aimBone(RB.LeftForeArm,RB.LeftHand,V3(-.12,-.08,1));aimBone(RB.RightArm,RB.RightForeArm,V3(-.28,m(-.9,-.45),m(.45,.9)));aimBone(RB.RightForeArm,RB.RightHand,V3(m(.12,.3),m(-.08,.9),m(1,.25)))},
    // the player, over whatever the walk is doing: down on bent legs and stepping (p: where in the stride, m: how much of one), and knees up in the air
    crouch(k,p,m){const fy=()=>Math.min(_a.setFromMatrixPosition(RB.LeftFoot.matrixWorld).y,_b.setFromMatrixPosition(RB.RightFoot.matrixWorld).y),f0=fy(),
      leg=(U,L,F,s,q)=>{const sw=Math.sin(q)*m,up=Math.max(0,Math.cos(q))*m,a=1.12+.34*sw+.1*up,b=1.02-.3*sw+.3*up;aimW(U,L,V3(s*.17,-Math.cos(a),Math.sin(a)),k);aimW(L,F,V3(s*.03,-Math.cos(b),-Math.sin(b)),k)};
      leg(RB.LeftUpLeg,RB.LeftLeg,RB.LeftFoot,1,p);leg(RB.RightUpLeg,RB.RightLeg,RB.RightFoot,-1,p+Math.PI);
      const dy=fy()-f0;_a.setFromMatrixPosition(RB.Hips.matrixWorld);_a.y-=dy;RB.Hips.parent.worldToLocal(_a);RB.Hips.position.copy(_a);RB.Hips.updateMatrixWorld(true);
      _q.setFromAxisAngle(X,.42*k);turnBoneWorld(RB.Spine,_q);_q.setFromAxisAngle(X,-.34*k);turnBoneWorld(RB.Head,_q)},
    // standing on a scooter: one foot behind the other, both hands on the bar
    ride(){const fy=()=>Math.min(_a.setFromMatrixPosition(RB.LeftFoot.matrixWorld).y,_b.setFromMatrixPosition(RB.RightFoot.matrixWorld).y),f0=fy();
      aimBone(RB.LeftUpLeg,RB.LeftLeg,V3(-.05,-.95,.34));aimBone(RB.LeftLeg,RB.LeftFoot,V3(-.05,-.97,-.1));aimBone(RB.RightUpLeg,RB.RightLeg,V3(.03,-.99,.1));aimBone(RB.RightLeg,RB.RightFoot,V3(.04,-.93,-.36));
      const dy=fy()-f0;_a.setFromMatrixPosition(RB.Hips.matrixWorld);_a.y-=dy;RB.Hips.parent.worldToLocal(_a);RB.Hips.position.copy(_a);RB.Hips.updateMatrixWorld(true);_q.setFromAxisAngle(X,.1);turnBoneWorld(RB.Spine,_q);
      for(const [A,F,H,s] of[[RB.LeftArm,RB.LeftForeArm,RB.LeftHand,1],[RB.RightArm,RB.RightForeArm,RB.RightHand,-1]]){aimBone(A,F,V3(.3*s,-.88,.36));_a.setFromMatrixPosition(F.matrixWorld);aimBone(F,H,V3(.2*s-_a.x,.95-_a.y,.45-_a.z))}},
    air(k){aimW(RB.LeftUpLeg,RB.LeftLeg,V3(.14,-.45,.9),k);aimW(RB.LeftLeg,RB.LeftFoot,V3(.03,-.85,-.5),k);aimW(RB.RightUpLeg,RB.RightLeg,V3(-.14,-.85,.4),k);aimW(RB.RightLeg,RB.RightFoot,V3(-.03,-.6,-.8),k);
      aimW(RB.LeftArm,RB.LeftForeArm,V3(.6,-.5,.35),k);aimW(RB.RightArm,RB.RightForeArm,V3(-.6,-.5,.35),k)},
    panic(){aimBone(RB.LeftArm,RB.LeftForeArm,V3(.55,.6,.35));aimBone(RB.LeftForeArm,RB.LeftHand,V3(.2,1,.25));aimBone(RB.RightArm,RB.RightForeArm,V3(-.55,.6,.35));aimBone(RB.RightForeArm,RB.RightHand,V3(-.2,1,.25))}}}
// skin tones, hair, winter coats, trousers, shoes
const PAL=['#f1cdb4','#e6b99a','#d9a882','#c69368','#b07c52','#8d5a38','#6a4028','#4a2c1c','#141110','#2b1d14','#4a3220','#6b4526','#a8824e','#7a3220','#8d8a86','#d6d3cd',
  '#1f2a44','#18181a','#3a3d42','#7c7f84','#b58a56','#cdbf9f','#56603a','#6e1f2a','#e6e0d2','#b3261e','#c8962a','#4a6a94','#1f4a36','#c98a94','#c8e628','#f2f2f0',
  '#22304a','#3f5a82','#7d98b8','#151517','#55585c','#b9a987','#4a3626','#3d4230','#101010','#e8e8e6','#5a3a22','#77797c'].map(h=>new THREE.Color(h));
const SKIN_HEAD=`uniform sampler2D uBones;uniform vec3 uPal[44];uniform vec2 uRig;attribute vec4 iA;attribute vec4 iB;attribute vec3 iC;attribute vec4 iD;attribute vec4 iE;attribute vec3 zFat;uniform float uTint;uniform vec2 uKeep;uniform vec3 uMean[10];uniform vec4 uHeadB;attribute vec4 zIdx;attribute vec4 zWt;attribute float zPt;attribute float zSh;attribute vec3 zAlt;varying vec3 vRest;varying vec2 vZ;mat4 zs;vec3 zp;
  mat4 zbm(float b,float r){int x=int(b)*4;int y=int(r);return mat4(texelFetch(uBones,ivec2(x,y),0),texelFetch(uBones,ivec2(x+1,y),0),texelFetch(uBones,ivec2(x+2,y),0),texelFetch(uBones,ivec2(x+3,y),0));}
  mat4 zskA(float r){return zWt.x*zbm(zIdx.x,r)+zWt.y*zbm(zIdx.y,r)+zWt.z*zbm(zIdx.z,r)+zWt.w*zbm(zIdx.w,r);}
  mat4 zSkin(){float r=floor(iB.x);float f=iB.x-r;mat4 m=zskA(r);if(f>.002)m=m*(1.-f)+zskA(r+1.)*f;if(iE.y>.004)m=m*(1.-iE.y)+zskA(floor(iE.x))*iE.y;return m;}
  vec3 zHd(vec3 v,float w1){float hw=clamp(fract(zPt)/.9,0.,1.);if(hw<.02||abs(iE.w)<.01)return v;mat4 hm=zbm(uHeadB.x,floor(iB.x));vec3 piv=(hm*vec4(uHeadB.yzw,1.)).xyz*w1,ax=normalize((hm*vec4(0.,1.,0.,0.)).xyz);
    float a=iE.w*hw,c=cos(a),s=sin(a);vec3 d=v-piv;return piv+d*c+cross(ax,d)*s+ax*dot(ax,d)*(1.-c);}
  vec3 zPos(){int pp=int(floor(zPt+.01));float fl=iD.y;vec3 fat=zFat*(uRig.y!=0.&&uTint>.5?iC.y:0.);bool alt=(pp==8&&mod(fl,2.)<1.)||(pp==9&&mod(floor(fl/2.),2.)<1.)||(pp==1&&mod(floor(fl/4.),2.)>=1.);return (alt?zAlt:position)+fat;}
  vec3 zPlace(vec3 p){float c=cos(iE.z),s=sin(iE.z);p=vec3(p.x,p.y*c-p.z*s,p.y*s+p.z*c);c=cos(iD.w);s=sin(iD.w);p=vec3(p.x*c-p.y*s,p.x*s+p.y*c,p.z);c=cos(iA.z);s=sin(iA.z);return vec3(p.x*c+p.z*s,p.y,-p.x*s+p.z*c);}\n`;
const SKIN_PLACE='vec3 transformed=zPlace(zHd((zs*vec4(zp,1.)).xyz,1.))*iA.w+vec3(iA.x,iB.y,iA.y);';
// people are coloured part by part from the palette; the infected go grey and are spattered with blood around the mouth, chest and hands
const SKIN_COL=`{int pp=int(floor(zPt+.01));float a=iD.x;int sk=int(mod(a,8.));int hr=int(mod(floor(a/8.),8.));int so=int(mod(floor(a/64.),4.));bool bald=mod(floor(iD.y/8.),2.)>=1.;
  vec3 top=uPal[16+int(iB.z)]*(.84+.32*fract(iB.z)),bot=uPal[32+int(iB.w)]*(.84+.32*fract(iB.w)),skin=uPal[sk],hair=uPal[8+hr],base=vec3(1.);bool isSkin=pp==0||(pp==1&&bald);
  // the model's own texture supplies the detail (faces, folds, stitching); each part is tinted so that its average colour becomes this person's skin, hair or clothing colour
  if(uKeep.x>.5){if(pp==2&&uKeep.y>.5)base=top/uMean[2];else if(pp==1&&hr>=6)base=hair/uMean[1];}else if(isSkin)base=skin/uMean[pp];else if(pp==1||pp==9)base=hair/uMean[pp];else if(pp==2||pp==6||pp==7)base=top/uMean[pp];else if(pp==3)base=bot/uMean[3];else if(pp==4)base=uPal[40+so]/uMean[4];else if(pp==8)base=mix(bot,vec3(.02),.55)/uMean[8];
  base=min(base,vec3(2.));float zk=iD.z;if(zk>0.){if(isSkin)base=mix(base,vec3(.3,.36,.33)/uMean[pp],zk);else{float gy=dot(base,vec3(.33));base=mix(base,mix(base,vec3(gy),.6)*.62,zk);}}
  vColor.xyz=base*iC.x;}`;
const BLOOD_HEAD=`varying vec3 vRest;varying vec2 vZ;uniform vec2 uRig;
  float zH(vec3 p){p=fract(p*.3183099+.1);p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
  float zN3(vec3 x){vec3 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);return mix(mix(mix(zH(i),zH(i+vec3(1,0,0)),f.x),mix(zH(i+vec3(0,1,0)),zH(i+vec3(1,1,0)),f.x),f.y),mix(mix(zH(i+vec3(0,0,1)),zH(i+vec3(1,0,1)),f.x),mix(zH(i+vec3(0,1,1)),zH(i+vec3(1,1,1)),f.x),f.y),f.z);}\n`;
const BLOOD=`if(vZ.x>.01){vec3 rp=vRest;float sd=vZ.y*40.;float n=zN3(rp*11.+sd),n2=zN3(rp*3.6+sd*1.7);
    float mouth=smoothstep(.13,.04,length(rp-vec3(0.,uRig.x+.05,.11)));float chest=smoothstep(.34,.1,length((rp-vec3(0.,uRig.x-.3,.12))*vec3(1.,.75,1.4)))*smoothstep(uRig.x-.01,uRig.x-.13,rp.y);float hands=smoothstep(.44,.66,abs(rp.x));
    float m=max(max(mouth*1.3,chest*.95),hands*.85);float b=max(smoothstep(.5,.62,n+m*.6-.29),smoothstep(.66,.72,n2)*smoothstep(.3,.55,n));
    diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.15,.004,.003)*(.45+n),b*vZ.x);}`;
const MEAN1=Array.from({length:10},()=>new THREE.Vector3(1,1,1));
const flat3=a=>{const f=new Float32Array(a.length*3);a.forEach((v,i)=>v.toArray(f,i*3));return f},PALF=flat3(PAL);   // the shader gets these as plain number arrays: arrays of colour objects are flattened again on every draw
function partMeans(o){const s=Array.from({length:10},()=>[0,0,0,0]);for(let i=0;i<o.pt.length;i++){const p=o.pt[i]|0,a=s[p];a[0]+=Math.pow(o.col[i*3]/255,2.2);a[1]+=Math.pow(o.col[i*3+1]/255,2.2);a[2]+=Math.pow(o.col[i*3+2]/255,2.2);a[3]++}
  return s.map(a=>new THREE.Vector3(Math.max(.03,a[0]/(a[3]||1)),Math.max(.03,a[1]/(a[3]||1)),Math.max(.03,a[2]/(a[3]||1))))}
function headInfo(skel){const i=skel.bones.findIndex(b=>/^(mixamorig:?)?Head$/.test(b.name)),hb=skel.bones[i],set=new Set();skel.bones.forEach((b,k)=>{for(let p=b;p;p=p.parent)if(p===hb){set.add(k);break}});
  const p=new THREE.Vector3().setFromMatrixPosition(new THREE.Matrix4().copy(skel.boneInverses[i]).invert());return{u:{value:new THREE.Vector4(i,p.x,p.y,p.z)},set}}
const ZERO2=new THREE.Vector2(0,0);
function makeRig(boneTex,hi,lo,matOpts,tintMode,headY,front,head,means,keep){
  const mat=new THREE.MeshStandardMaterial(Object.assign({vertexColors:true,roughness:.8,metalness:0},matOpts)),uRig={value:new THREE.Vector2(headY,front)},uPal={value:PALF},uMean={value:flat3(means||MEAN1)};
  mat.onBeforeCompile=sh=>{sh.uniforms.uBones={value:boneTex};sh.uniforms.uPal=uPal;sh.uniforms.uRig=uRig;sh.uniforms.uHeadB=head.u;sh.uniforms.uTint={value:tintMode?1:0};sh.uniforms.uKeep={value:keep||ZERO2};sh.uniforms.uMean=uMean;sh.vertexShader=sh.vertexShader.replace('#include <common>','#include <common>\n'+SKIN_HEAD)
    .replace('#include <beginnormal_vertex>','vec3 objectNormal=zPlace(zHd(mat3(zs)*normal,0.));').replace('#include <begin_vertex>',SKIN_PLACE)
    .replace('#include <color_vertex>','#include <color_vertex>\nzs=zSkin();zp=zPos();vRest=vec3(position.xy,position.z*uRig.y);vZ=vec2(iD.z,fract(iB.z*3.71+iB.w*1.37+iA.w*5.3));'+(tintMode?SKIN_COL:'vColor.xyz=iC;'));
    sh.fragmentShader=sh.fragmentShader.replace('#include <common>','#include <common>\n'+BLOOD_HEAD).replace('#include <color_fragment>','#include <color_fragment>\n'+BLOOD)};lit(mat,'rig'+(tintMode?1:0));
  const dmat=new THREE.MeshDepthMaterial({depthPacking:THREE.RGBADepthPacking});
  dmat.onBeforeCompile=sh=>{sh.uniforms.uBones={value:boneTex};sh.uniforms.uHeadB=head.u;sh.uniforms.uTint={value:tintMode?1:0};sh.uniforms.uKeep={value:keep||ZERO2};sh.uniforms.uRig=uRig;sh.vertexShader=sh.vertexShader.replace('#include <common>','#include <common>\n'+SKIN_HEAD).replace('#include <begin_vertex>','zs=zSkin();zp=zPos();'+SKIN_PLACE)};
  dmat.customProgramCacheKey=()=>'zd';
  const mk=(o,max,shadow)=>{const g=new THREE.InstancedBufferGeometry(),nV=o.pos.length/3;g.setAttribute('position',new THREE.Float32BufferAttribute(o.pos,3));g.setAttribute('normal',new THREE.Float32BufferAttribute(o.nor,3));if(o.uv)g.setAttribute('uv',new THREE.Float32BufferAttribute(o.uv,2));
    g.setAttribute('color',new THREE.Float32BufferAttribute(o.col||new Float32Array(o.pos.length).fill(1),3));g.setAttribute('zIdx',new THREE.Float32BufferAttribute(o.si,4));g.setAttribute('zWt',new THREE.Float32BufferAttribute(o.sw,4));g.setIndex(o.ix);
    {const pt=new Float32Array(nV);for(let i=0;i<nV;i++){let hw=0;for(let k=0;k<4;k++)if(head.set.has(o.si[i*4+k]))hw+=o.sw[i*4+k];pt[i]=(o.pt?o.pt[i]:5)+Math.min(1,hw)*.9}g.setAttribute('zPt',new THREE.Float32BufferAttribute(pt,1))}   // body part, with how much of the vertex follows the head packed into the fraction
    g.setAttribute('zSh',new THREE.Float32BufferAttribute(o.sh||new Float32Array(nV).fill(1),1));g.setAttribute('zAlt',new THREE.Float32BufferAttribute(o.alt||o.pos,3));
    {const ft=new Float32Array(nV*3);if(o.pt){let H=0;for(let i=1;i<o.pos.length;i+=3)H=Math.max(H,o.pos[i]);   // belly, hips and thighs swell or slim along the surface normal; arms, head and feet stay put
      for(let i=0;i<nV;i++){const p=o.pt[i],x=o.pos[i*3],y=o.pos[i*3+1]/H;if(Math.abs(x)>.24*H/1.7||!(p===0||p===2||p===3||p===6||p===7))continue;const w=Math.exp(-(((y-.6)/.14)**2))+.45*Math.exp(-(((y-.42)/.1)**2))+.3*Math.exp(-(((y-.76)/.08)**2)),nx=o.nor[i*3],nz=o.nor[i*3+2],nl=Math.hypot(nx,nz)||1;
        ft[i*3]=nx/nl*.075*w;ft[i*3+2]=nz/nl*.075*w}}g.setAttribute('zFat',new THREE.Float32BufferAttribute(ft,3))}
    // what differs from person to person travels in one interleaved buffer (19 numbers each), so a rig is one upload a frame instead of five
    const I=new THREE.InstancedInterleavedBuffer(new Float32Array(max*19),19),at=(n,o)=>new THREE.InterleavedBufferAttribute(I,n,o);I.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iA',at(4,0));g.setAttribute('iB',at(4,4));g.setAttribute('iC',at(3,8));g.setAttribute('iD',at(4,11));g.setAttribute('iE',at(4,15));g.instanceCount=0;
    const m=new THREE.Mesh(g,mat);m.customDepthMaterial=dmat;m.castShadow=shadow;m.receiveShadow=true;m.frustumCulled=false;scene.add(m);return{g,I,F:I.array,m,max,n:0}};
  return{hi:mk(hi,HI_MAX,true),lo:mk(lo,LO_MAX,false)};
}
const BODY={},RSC=[];
function bodyFor(sex,age){const a=BODY[sex*8+age];return a?a[pick(a.map(b=>b.w))].rb:bodyFor(sex,age?2:0)}
const PPL_PHONE=['pol1','f01','f02','f07','f09','f13','m02','m03','m06','m08','m17','cf1','cm1'];
/* people/*.bin are compressed by tools/people/pack.mjs. This puts one back in the layout buildCharacters reads: for each level of detail position, uv, triangles, normal, part, joints, weights, colour.
   A piece holds blocks that travel side by side, vertex by vertex (at: where each one goes, and its bytes per vertex); the last piece is the triangles. Files that are not packed yet pass through. */
function unpackPerson(buf,p){if(!p.hi.z)return buf;const src=new Uint8Array(buf),L=[p.hi,p.lo],out=new Uint8Array(L.reduce((s,m)=>s+(m.nV*25+m.nI*2+1&~1),0));let i=0,o=0;
  for(const m of L){const n=m.nV,t=o+n*10,q=t+m.nI*2,at=[[[o,6],[q+n*3,1]],[[o+n*6,4],[q,3]],[[q+n*4,4],[q+n*8,4]],[[q+n*12,3]]];
    at.forEach((B,j)=>{const w=j<3?8:4,a=new Uint8Array(n*w);MeshoptDecoder.decodeVertexBuffer(a,n,w,src.subarray(i,i+=m.z[j]));let c=0;for(const [d,k] of B){for(let v=0;v<n;v++)for(let b=0;b<k;b++)out[d+v*k+b]=a[v*w+c+b];c+=k}});
    MeshoptDecoder.decodeIndexBuffer(out.subarray(t,q),m.nI,2,src.subarray(i,i+=m.z[4]));o=q+n*15;o+=o&1}
  return out.buffer}
async function loadPeople(){try{const ix=await (await fetch('people/index.json')).json(),hero=ix.list.find(p=>p.id==='hero'),list=ix.list.filter(p=>p.id!=='hero'&&(!TOUCH||PPL_PHONE.includes(p.id))),get=p=>fetch('people/'+p.id+'.bin').then(r=>r.arrayBuffer()).then(b=>unpackPerson(b,p));await MeshoptDecoder.ready;const bins=await Promise.all(list.map(get));
  const out=list.map((p,i)=>({meta:p,buf:bins[i]}));out.order=ix.order;if(hero)out.hero={meta:hero,buf:await get(hero)};return out}catch(e){console.error('people',e);throw e}}
function buildCharacters(mo,ppl){
  const tl=new THREE.TextureLoader(),faceFix=0;
  // ---- the skeleton the motion clips play on: the player's own joints, scaled to a hip height of 1.06 m, standing in a T-pose ----
  const src=new THREE.Group();{const m=ppl.hero.meta,nm=ppl.order.map(o=>o[0]),kH=1.0613/m.j[1],bs=ppl.order.map(([n,p],i)=>{const b=new THREE.Bone(),q=nm.indexOf(p);b.name=n;b.position.set(m.j[i*3]-(q<0?0:m.j[q*3]),m.j[i*3+1]-(q<0?0:m.j[q*3+1]),m.j[i*3+2]-(q<0?0:m.j[q*3+2])).multiplyScalar(kH);return b});
    ppl.order.forEach(([,p],i)=>(p?bs[nm.indexOf(p)]:src).add(bs[i]));src.updateMatrixWorld(true);const R=rigBones(src);
    aimBone(R.LeftArm,R.LeftForeArm,V3(1,0,0));aimBone(R.LeftForeArm,R.LeftHand,V3(1,0,0));aimBone(R.RightArm,R.RightForeArm,V3(-1,0,0));aimBone(R.RightForeArm,R.RightHand,V3(-1,0,0));src.updateMatrixWorld(true)}
  const clips={};let poseSrc=null,srcRig=null;
  {const rig=SkeletonUtils.clone(src);rig.updateMatrixWorld(true);const mixer=new THREE.AnimationMixer(rig),acts={},mods=makeMods(rigBones(rig));let cur=null;
   const mixPose=(clipName,f)=>{const a=acts[clipName]||(acts[clipName]=mixer.clipAction(clips[clipName]));if(cur!==a){if(cur)cur.stop();a.reset().play();cur=a}mixer.setTime(clips[clipName].duration*f);rig.updateMatrixWorld(true)};
   const bl=[];rig.traverse(o=>{if(o.isBone)bl.push(o)});
   {// motion-capture clips arrive as each joint's world rotation away from a T-pose; turn them into ordinary animation clips for this skeleton
    const keep=bl.map(b=>[b.position.clone(),b.quaternion.clone()]);const RBm=rigBones(rig),names=mo.j,J=names.length,tW={},hipT=new THREE.Vector3().setFromMatrixPosition(RBm.Hips.matrixWorld),hY=hipT.y;
    const depth=o=>{let d=0;for(let p=o.parent;p;p=p.parent)d++;return d},order=names.map((n,k)=>[n,k]).sort((a,b)=>depth(RBm[a[0]])-depth(RBm[b[0]]));for(const n of names)tW[n]=RBm[n].getWorldQuaternion(new THREE.Quaternion());
    const kS=names.indexOf('Spine2'),hq=new THREE.Quaternion();
    for(const key in mo.c){const straight=kS>=0&&/^(walk|slow|run|jog|wary|idle)$/.test(key);const c=mo.c[key],N=c.n,times=new Float32Array(N+1),tr=names.map(()=>new Float32Array((N+1)*4)),hp=new Float32Array((N+1)*3);
      for(let i=0;i<=N;i++){times[i]=c.dur*i/N;
        for(const [n,k] of order){const bn=RBm[n],o=(i*J+k)*4;_wq.set(c.q[o],c.q[o+1],c.q[o+2],c.q[o+3]);if(straight&&(n==='Neck'||n==='Head')){const o2=(i*J+kS)*4;_wq.copy(hq.set(c.q[o2],c.q[o2+1],c.q[o2+2],c.q[o2+3]).slerp(_wq,.15))}_wq.multiply(tW[n]);bn.parent.getWorldQuaternion(_pq);bn.quaternion.copy(_pq.invert().multiply(_wq));
          if(n==='Hips'){_a.set(hipT.x+c.p[i*3]*hY,c.p[i*3+1]*hY,hipT.z+c.p[i*3+2]*hY);bn.parent.worldToLocal(_a);bn.position.copy(_a);hp.set([_a.x,_a.y,_a.z],i*3)}
          bn.updateMatrixWorld(true);tr[k].set([bn.quaternion.x,bn.quaternion.y,bn.quaternion.z,bn.quaternion.w],i*4)}}
      const tracks=names.map((n,k)=>new THREE.QuaternionKeyframeTrack(RBm[n].name+'.quaternion',times,tr[k]));tracks.push(new THREE.VectorKeyframeTrack(RBm.Hips.name+'.position',times,hp));
      clips['m_'+key]=new THREE.AnimationClip('m_'+key,c.dur,tracks);CLIPD['m_'+key]={dist:(c.dist||0)*hY,dur:c.dur,end:c.end?[c.end[0]*hY,c.end[1]*hY,c.end[2]]:null}}
    bl.forEach((b,i)=>{b.position.copy(keep[i][0]);b.quaternion.copy(keep[i][1])});rig.updateMatrixWorld(true)}
   const cache=new Map(),ck=(c,f)=>c+'|'+f.toFixed(4),need=[],snap=()=>{const a=new Float32Array(bl.length*7);bl.forEach((b,i)=>{a[i*7]=b.position.x;a[i*7+1]=b.position.y;a[i*7+2]=b.position.z;a[i*7+3]=b.quaternion.x;a[i*7+4]=b.quaternion.y;a[i*7+5]=b.quaternion.z;a[i*7+6]=b.quaternion.w});return a};cache.set(ck('TPose',0),snap());for(const [,cn,N,,once] of PLAN)for(let i=0;i<=N;i++)need.push([cn,once===1?0:once?Math.min(.9999,i/N):(i%N)/N]);
   for(const [cn,f] of need){if(cache.has(ck(cn,f)))continue;mixPose(cn,f);cache.set(ck(cn,f),snap())}
   poseSrc=(clipName,ft,mod,f)=>{const a=cache.get(ck(clipName,ft));bl.forEach((b,i)=>{b.position.set(a[i*7],a[i*7+1],a[i*7+2]);b.quaternion.set(a[i*7+3],a[i*7+4],a[i*7+5],a[i*7+6])});rig.updateMatrixWorld(true);if(mod){mods[mod](f);rig.updateMatrixWorld(true)}};srcRig=rig;
  }
  const strip=n=>n,SB=rigBones(srcRig);
  const setup=J=>{
    const objs=J.nodes.map(n=>{const b=new THREE.Bone();b.name=n.n;b.position.fromArray(n.t);b.quaternion.fromArray(n.r);b.scale.fromArray(n.s);return b}),root=new THREE.Group();
    J.nodes.forEach((n,i)=>(n.p<0?root:objs[n.p]).add(objs[i]));
    const bones=J.joints.map(i=>objs[i]),inv=bones.map((b,i)=>new THREE.Matrix4().fromArray(J.ibm,i*16)),skel=new THREE.Skeleton(bones,inv);
    root.updateMatrixWorld(true);const RB=rigBones(root);_a.setFromMatrixPosition(RB.LeftToeBase.matrixWorld);_b.setFromMatrixPosition(RB.LeftFoot.matrixWorld);root.rotation.y=(_a.z-_b.z)<0?Math.PI:0;const front=root.rotation.y?-1:1,headY=_a.setFromMatrixPosition(RB.Head.matrixWorld).y;
    // retarget: copy each bone's world-space turn away from the T-pose, so the character keeps its own proportions
    root.updateMatrixWorld(true);poseSrc('TPose',0,null);
    // some avatars rest with their arms hanging at an angle; bring them to a true T first, or every retargeted arm ends up offset by that angle
    aimBone(RB.LeftArm,RB.LeftForeArm,V3(1,0,0));aimBone(RB.LeftForeArm,RB.LeftHand,V3(1,0,0));aimBone(RB.RightArm,RB.RightForeArm,V3(-1,0,0));aimBone(RB.RightForeArm,RB.RightHand,V3(-1,0,0));root.updateMatrixWorld(true);
    const sInv={},tRest={},order=objs.filter(o=>SB[strip(o.name)]);
    for(const o of order){const nm=strip(o.name);sInv[nm]=SB[nm].getWorldQuaternion(new THREE.Quaternion()).invert();tRest[nm]=o.getWorldQuaternion(new THREE.Quaternion())}
    const sHip=new THREE.Vector3().setFromMatrixPosition(SB.Hips.matrixWorld),tHip=new THREE.Vector3().setFromMatrixPosition(RB.Hips.matrixWorld);
    return{objs,root,skel,RB,order,sInv,tRest,sHip,tHip,ratio:tHip.y/sHip.y,front,headY}};
  let heroJ=null,heroCh=null,heroOpt=null;
  // ---- scanned people (Microsoft Rocketbox, MIT): each has their own body, face and clothes. All are baked in one pass over the motion clips ----
  {
    const names=ppl.order.map(o=>o[0]),par=ppl.order.map(o=>names.indexOf(o[1])),nB=names.length,srcB=names.map(n=>SB[n]),sq=names.map(()=>new THREE.Quaternion()),wq=names.map(()=>new THREE.Quaternion()),sh=new THREE.Vector3();
    const mkJ=m=>{const nodes=[],ibm=new Float32Array(nB*16);
      for(let b=0;b<nB;b++){const x=m.j[b*3],y=m.j[b*3+1],z=m.j[b*3+2],p=par[b];nodes.push({n:names[b],p,t:p<0?[x,y,z]:[x-m.j[p*3],y-m.j[p*3+1],z-m.j[p*3+2]],r:[0,0,0,1],s:[1,1,1]});ibm.set([1,0,0,0,0,1,0,0,0,0,1,0,-x,-y,-z,1],b*16)}
      return{nodes,joints:names.map((_,i)=>i),ibm}};
    const TS=ppl.map(pp=>{const T=setup(mkJ(pp.meta));T.bn=names.map(n=>T.RB[n]);T.rootI=new THREE.Matrix4().copy(T.root.matrixWorld).invert();return T});
    const rows=PLAN.reduce((s,p)=>s+p[2]+1,0),datas=TS.map(()=>new Float32Array(rows*nB*16));let row=0;
    for(const [key,clipName,N,mod,once] of PLAN){CLIP[key]=Object.assign({base:row,n:N,key},CLIPD[clipName]);for(let i=0;i<=N;i++){const f=once?Math.min(.9999,i/N):(i%N)/N;poseSrc(clipName,once===1?0:f,mod,f);
      for(let b=0;b<nB;b++)srcB[b].getWorldQuaternion(sq[b]);sh.setFromMatrixPosition(SB.Hips.matrixWorld);
      for(let k=0;k<TS.length;k++){const T=TS[k];
        for(let b=0;b<nB;b++){const o=T.bn[b],nm=names[b];wq[b].copy(sq[b]).multiply(T.sInv[nm]).multiply(T.tRest[nm]);o.quaternion.copy(_pq.copy(par[b]<0?T.root.quaternion:wq[par[b]]).invert().multiply(wq[b]));
          if(b===0)o.position.copy(_a.copy(sh).sub(T.sHip).multiplyScalar(T.ratio).add(T.tHip).applyMatrix4(T.rootI))}
        T.root.updateMatrixWorld(true);T.skel.update();datas[k].set(T.skel.boneMatrices,row*nB*16);if(GUNCLIP[key]){_a.setFromMatrixPosition(T.RB.RightHand.matrixWorld);(T.gh||(T.gh=new Float32Array(rows*3))).set([_a.x,_a.y,_a.z],row*3)}}
      row++}}
    const dec=(buf,off,m)=>{const nV=m.nV,nI=m.nI,p16=new Int16Array(buf,off,nV*3),u16=new Uint16Array(buf,off+nV*6,nV*2),ix=new Uint16Array(buf,off+nV*10,nI);let o=off+nV*10+nI*2;
      const n8=new Int8Array(buf,o,nV*3),pt=new Uint8Array(buf,o+nV*3,nV),ji=new Uint8Array(buf,o+nV*4,nV*4),jw=new Uint8Array(buf,o+nV*8,nV*4),c8=new Uint8Array(buf,o+nV*12,nV*3);o+=nV*15;if(o%2)o++;
      return{end:o,raw:{pt,col:c8},o:{pos:Float32Array.from(p16,v=>v/8192),nor:Float32Array.from(n8,v=>v/127),uv:Float32Array.from(u16,v=>v/65535),si:Float32Array.from(ji),sw:Float32Array.from(jw,v=>v/255),ix:Array.from(ix),pt:Float32Array.from(pt),col:Float32Array.from(c8,v=>Math.pow(v/255,2.2))}}};
    ppl.forEach((pp,k)=>{const m=pp.meta,T=TS[k],hi=dec(pp.buf,0,m.hi),lo2=dec(pp.buf,hi.end,m.lo),tex=new THREE.DataTexture(datas[k],nB*4,rows,THREE.RGBAFormat,THREE.FloatType);tex.minFilter=tex.magFilter=THREE.NearestFilter;tex.needsUpdate=true;
      const mp=tl.load('people/'+m.id+'.jpg');mp.flipY=false;mp.colorSpace=THREE.SRGBColorSpace;mp.anisotropy=4;const opt={roughness:.78,map:mp};
      if(m.a){const am=tl.load('people/'+m.id+'a.png');am.flipY=false;opt.alphaMap=am;opt.alphaTest=.5}
      if(m.n&&!TOUCH){const nm=tl.load('people/'+m.id+'n.jpg');nm.flipY=false;opt.normalMap=nm}
      const rb=rigs.length;rigs.push(makeRig(tex,hi.o,lo2.o,opt,true,T.headY,T.front,headInfo(T.skel),partMeans(hi.raw),new THREE.Vector2(1,m.tt||0)));RSC[rb]=m.sc||1;GHAND[rb]=T.gh;
      if(m.id.startsWith('pol'))COPB.push(rb);for(const a of m.ages)(BODY[m.sex*8+a]=BODY[m.sex*8+a]||[]).push({rb,w:m.w})});
    if(ppl.hero){const m=ppl.hero.meta,o=dec(ppl.hero.buf,0,m.hi).o;o.col=new Float32Array(o.pos.length).fill(1);delete o.pt;heroJ=mkJ(m);heroCh=o;const mp=tl.load('people/hero.jpg');mp.flipY=false;mp.colorSpace=THREE.SRGBColorSpace;mp.anisotropy=8;heroOpt={vertexColors:true,roughness:.8,map:mp};{const nm=tl.load('people/heron.jpg');nm.flipY=false;nm.anisotropy=8;heroOpt.normalMap=nm}
      if(m.a){const am=tl.load('people/heroa.png');am.flipY=false;heroOpt.alphaMap=am;heroOpt.alphaTest=.5}}
  }
  // ---- the player: an ordinary person, animated live by retargeting the same clips ----
  const T=setup(heroJ),ch=heroCh,pg=new THREE.BufferGeometry();
  pg.setAttribute('position',new THREE.Float32BufferAttribute(ch.pos,3));pg.setAttribute('normal',new THREE.Float32BufferAttribute(ch.nor,3));pg.setAttribute('color',new THREE.Float32BufferAttribute(ch.col,3));
  if(ch.uv)pg.setAttribute('uv',new THREE.Float32BufferAttribute(ch.uv,2));pg.setAttribute('skinIndex',new THREE.Uint16BufferAttribute(ch.si,4));pg.setAttribute('skinWeight',new THREE.Float32BufferAttribute(ch.sw,4));pg.setIndex(ch.ix);
  const pmesh=new THREE.SkinnedMesh(pg,lit(new THREE.MeshStandardMaterial(heroOpt)));pmesh.castShadow=pmesh.receiveShadow=true;pmesh.frustumCulled=false;T.root.add(pmesh);pmesh.bind(T.skel,new THREE.Matrix4());
  const prig=SkeletonUtils.clone(src);prig.rotation.y=faceFix;const PB=rigBones(prig),pmix=new THREE.AnimationMixer(prig),acts={idle:pmix.clipAction(clips.m_idle),walk:pmix.clipAction(clips.m_walk),run:pmix.clipAction(clips.m_run)};
  for(const k in acts){acts[k].play();acts[k].setEffectiveWeight(k==='idle'?1:0)}
  T.root.updateMatrixWorld(true);const hipPI=new THREE.Matrix4().copy(T.RB.Hips.parent.matrixWorld).invert(),rq=T.objs.map(()=>new THREE.Quaternion()),rootQ=T.root.quaternion.clone(),par=heroJ.nodes.map(n=>n.p);
  const retarget=()=>{prig.updateMatrixWorld(true);
    for(let i=0;i<T.objs.length;i++){const o=T.objs[i],pq=par[i]<0?rootQ:rq[par[i]],nm=strip(o.name),sb=PB[nm];
      if(sb&&T.sInv[nm]){sb.getWorldQuaternion(_wq);_wq.multiply(T.sInv[nm]).multiply(T.tRest[nm]);rq[i].copy(_wq);o.quaternion.copy(_pq.copy(pq).invert().multiply(_wq));
        if(nm==='Hips'){_a.setFromMatrixPosition(sb.matrixWorld).sub(T.sHip).multiplyScalar(T.ratio).add(T.tHip).applyMatrix4(hipPI);o.position.copy(_a)}}
      else rq[i].copy(pq).multiply(o.quaternion)}};
  const holder=new THREE.Group();holder.rotation.order='YXZ';holder.add(T.root);scene.add(holder);
  const pack=new THREE.Group(),pkm=lit(new THREE.MeshStandardMaterial({color:0x26323f,roughness:.9}));
  {const b1=new THREE.Mesh(new THREE.BoxGeometry(.3,.42,.15),pkm),b2=new THREE.Mesh(new THREE.BoxGeometry(.22,.16,.06),lit(new THREE.MeshStandardMaterial({color:0x8a5a2a,roughness:.9})));b2.position.set(0,-.08,-.1);b1.castShadow=true;pack.add(b1,b2);scene.add(pack)}
  const gun=new THREE.Group(),gm=lit(new THREE.MeshStandardMaterial({color:0x101112,roughness:.45,metalness:.8}));
  const gb=new THREE.Mesh(new THREE.BoxGeometry(.05,.11,.42),gm);gb.position.z=.12;const gbar2=new THREE.Mesh(new THREE.CylinderGeometry(.014,.014,.4,8),gm);gbar2.rotation.x=Math.PI/2;gbar2.position.set(0,.03,.5);
  const gg=new THREE.Mesh(new THREE.BoxGeometry(.045,.16,.07),gm);gg.position.set(0,-.1,0);const gmag=new THREE.Mesh(new THREE.BoxGeometry(.04,.2,.07),gm);gmag.position.set(0,-.13,.2);const gLong=new THREE.Group(),gPistol=new THREE.Group();gLong.add(gb,gbar2,gg,gmag);gb.castShadow=true;
  {const sl=new THREE.Mesh(new THREE.BoxGeometry(.028,.034,.185),gm);sl.position.set(0,.03,.07);const br=new THREE.Mesh(new THREE.CylinderGeometry(.007,.007,.03,8),gm);br.rotation.x=Math.PI/2;br.position.set(0,.032,.172);
   const fr=new THREE.Mesh(new THREE.BoxGeometry(.026,.02,.12),gm);fr.position.set(0,.006,.055);const gr=new THREE.Mesh(new THREE.BoxGeometry(.027,.1,.04),gm);gr.position.set(0,-.045,-.012);gr.rotation.x=.28;
   const tg=new THREE.Mesh(new THREE.TorusGeometry(.016,.003,6,10,Math.PI),gm);tg.rotation.set(Math.PI,Math.PI/2,0);tg.position.set(0,-.004,.045);gPistol.add(sl,br,fr,gr,tg);sl.castShadow=true}
  const gMach=new THREE.Group();{const bl=new THREE.Mesh(new THREE.BoxGeometry(.006,.05,.46),lit(new THREE.MeshStandardMaterial({color:0x9aa0a6,roughness:.3,metalness:.9})));bl.position.set(0,.01,.3);const hd=new THREE.Mesh(new THREE.BoxGeometry(.026,.032,.13),gm);hd.position.set(0,0,0);gMach.add(bl,hd);gMach.visible=false}
  gun.add(gLong,gPistol,gMach);gun.userData={gLong,gPistol,gMach};scene.add(gun);
  const mf=new THREE.Mesh(new THREE.PlaneGeometry(.7,.7),new THREE.MeshBasicMaterial({color:new THREE.Color(8,5,1.5),transparent:true,opacity:0,blending:THREE.AdditiveBlending,depthWrite:false,side:THREE.DoubleSide,forceSinglePass:true,
    map:(()=>{const c=document.createElement('canvas');c.width=c.height=64;const x=c.getContext('2d'),gr=x.createRadialGradient(32,32,0,32,32,32);gr.addColorStop(0,'#fff');gr.addColorStop(.3,'rgba(255,200,90,.85)');gr.addColorStop(1,'rgba(255,120,0,0)');x.fillStyle=gr;
      x.translate(32,32);x.beginPath();for(let i=0;i<14;i++){const a=i/14*6.283,r=i%2?8:[31,20,27,17,30,22,25][i>>1];x.lineTo(Math.cos(a)*r,Math.sin(a)*r)}x.closePath();x.translate(-32,-32);x.fill();x.globalAlpha=.5;x.beginPath();x.arc(32,32,15,0,7);x.fill();return new THREE.CanvasTexture(c)})()}));scene.add(mf);
  for(let i=0;i<8;i++){const m=new THREE.Mesh(mf.geometry,mf.material.clone());m.visible=false;scene.add(m);flashes.push(m)}
  brassM=new THREE.InstancedMesh(new THREE.BoxGeometry(.014,.014,.04),new THREE.MeshStandardMaterial({color:0xd9a441,roughness:.35,metalness:.6,emissive:0x4a3208}),BRN);brassM.frustumCulled=false;brassM.count=0;scene.add(brassM);
  const laser=new THREE.Mesh(new THREE.BoxGeometry(.012,.012,1).translate(0,0,.5),new THREE.MeshBasicMaterial({color:new THREE.Color(5,.25,.2),transparent:true,opacity:.55,blending:THREE.AdditiveBlending,depthWrite:false}));laser.visible=false;scene.add(laser);
  const dot=new THREE.Mesh(new THREE.SphereGeometry(.035,8,6),new THREE.MeshBasicMaterial({color:new THREE.Color(9,.4,.3)}));dot.visible=false;scene.add(dot);
  player={holder,mix:pmix,acts,B:T.RB,retarget,pack,gun,mf,laser,dot,w:{idle:1,walk:0,run:0},mods:makeMods(T.RB),vw:CLIPD.m_walk.dist/CLIPD.m_walk.dur,vr:CLIPD.m_run.dist/CLIPD.m_run.dur};
  // things people carry and drop
  const d=new THREE.Object3D(),hide=()=>{d.position.set(0,-60,0);d.scale.set(1,1,1);d.rotation.set(0,0,0);d.updateMatrix();return d.matrix};
  const bagG=toGeo(mergeGeo([[UBOX,TM(0,0,0,0,.3,.34,.14),[1,1,1]],[UBOX,TM(0,.22,0,0,.16,.1,.02),[.7,.7,.7]]]));
  CARRY.bag=new THREE.InstancedMesh(bagG,furnMatI,260);CARRY.phone=new THREE.InstancedMesh(new THREE.BoxGeometry(.075,.14,.012),new THREE.MeshBasicMaterial({color:new THREE.Color(1.6,2.1,3)}),200);
  CARRY.drop=new THREE.InstancedMesh(bagG,furnMatI,90);{const sg=new THREE.SphereGeometry(.05,8,6);sg.setAttribute('color',new THREE.Float32BufferAttribute(new Float32Array(sg.attributes.position.count*3).fill(1),3));CARRY.fruit=new THREE.InstancedMesh(sg,furnMatI,450)}
  for(const k of['drop','fruit']){const m=CARRY[k];for(let i=0;i<m.count;i++){m.setMatrixAt(i,hide());m.setColorAt(i,new THREE.Color(1,1,1))}}
  CARRY.gun=new THREE.InstancedMesh(toGeo(mergeGeo([[UBOX,TM(0,.034,.08,0,.034,.04,.21),[1,1,1]],[UBOX,TM(0,.006,.06,0,.03,.024,.14),[.7,.7,.7]],[UBOX,TM(0,-.05,-.012,0,.032,.11,.046,.25),[.6,.6,.6]]])),furnMatI,24);CARRY.gun.setColorAt(0,_c.setRGB(.05,.05,.055));for(let i=1;i<24;i++)CARRY.gun.setColorAt(i,_c);CARRY.gun.count0=24;
  CARRY.bag.count0=260;CARRY.phone.count0=200;
  for(const k in CARRY){const m=CARRY[k];m.frustumCulled=false;m.castShadow=k!=='phone';m.userData.sd=m.castShadow?1:0;if(k==='bag'||k==='phone'||k==='gun'){m.count=0;if(k==='bag')m.setColorAt(0,new THREE.Color(1,1,1))}scene.add(m)}
}
const CARRY={},bags=[];let dropI=0,fruitI=0;const _d=new THREE.Object3D(),_c=new THREE.Color();
function dropBag(q){ // the shopping hits the ground and scatters
  const m=CARRY.drop,f=CARRY.fruit;if(!m)return;for(let i=bags.length-1;i>=0;i--)if(bags[i].i===dropI)bags.splice(i,1);bags.push({x:q.x,z:q.z,i:dropI});_d.position.set(q.x+rnd(-.3,.3),.09+(q.yo||0),q.z+rnd(-.3,.3));_d.rotation.set(Math.PI/2,0,rnd(6));_d.scale.set(1,1,1);_d.updateMatrix();m.setMatrixAt(dropI,_d.matrix);m.setColorAt(dropI,_c.setHSL(q.bagH,.25,.75));dropI=(dropI+1)%m.count;
  for(let i=0;i<5;i++){_d.position.set(q.x+rnd(-.8,.8),.05+(q.yo||0),q.z+rnd(-.8,.8));_d.rotation.set(0,0,0);const s=rnd(.8,1.4);_d.scale.set(s,s,s);_d.updateMatrix();f.setMatrixAt(fruitI,_d.matrix);f.setColorAt(fruitI,_c.set([0xe8801a,0xe8801a,0xc22a1e,0x8fb83a,0xe6c83a][rnd(5)|0]));fruitI=(fruitI+1)%f.count}
  m.instanceMatrix.needsUpdate=f.instanceMatrix.needsUpdate=true;m.instanceColor.needsUpdate=f.instanceColor.needsUpdate=true;
}

/* ================= effects ================= */
const PN=1100,pPos=new Float32Array(PN*3),pCol=new Float32Array(PN*3),pVel=new Float32Array(PN*3),pLife=new Float32Array(PN),pType=new Uint8Array(PN);let pHead=0,points;
const tracers=[];let trI=0;const DEC=300;let decals,decI=0;const dd=new THREE.Object3D(),dcol=new THREE.Color();const booms=[];
let windM,shadowM,shN=0;const windP=[],SHMAX=TOUCH?110:380;
const flick=(time,ph)=>Math.sin(time*2.3+ph*50)>.5?(Math.sin(time*41+ph*9)>0?.12:1):1;   // a failing lamp: steady, then a burst of stutter
// every figure near a street lamp throws a long soft shadow away from it, which swings and stretches as they walk past; plus a contact shadow at the feet
function shadow(x,z,e2,s,lie,yaw,dy=0){if(shN>=SHMAX-2)return;const a0=e2<400?.5:.5*(1-(e2-400)/825);
  if(lie){const k=Math.abs(lie),sg=lie>0?1:-1;_d.position.set(x+Math.sin(yaw)*sg*.85*s*k,.118+dy,z+Math.cos(yaw)*sg*.85*s*k);_d.rotation.set(0,yaw,0);_d.scale.set(.75+.2*k,1,.75+1.3*k*s);_d.updateMatrix();shadowM.setMatrixAt(shN,_d.matrix);shadowM.setColorAt(shN++,_c.setRGB(a0*1.2,0,0));return}
  _d.position.set(x,.118+dy,z);_d.rotation.set(0,0,0);_d.scale.set(.78*s,1,.78*s);_d.updateMatrix();shadowM.setMatrixAt(shN,_d.matrix);shadowM.setColorAt(shN++,_c.setRGB(a0,0,0));
  const t=tileOf(x,z);if(!t||!t.poles)return;let b=null,bd=170;for(const p of t.poles){if(p.h<2)continue;const e=(p.x-x)**2+(p.z-z)**2;if(e<bd){bd=e;b=p}}
  if(!b||bd<.5)return;const d=Math.sqrt(bd),L=Math.min(6.5,1.7*s*d/(4.26-1.5*s)),a=.8*Math.pow(1-d/13.1,1.2)*(b.fk?flick(U.uTime.value,b.ph):1)*(e2<400?1:1-(e2-400)/825);if(a<.03)return;
  const ux=(x-b.x)/d,uz=(z-b.z)/d;_d.position.set(x+ux*L*.47,.117,z+uz*L*.47);_d.rotation.set(0,Math.atan2(ux,uz),0);_d.scale.set(.7*s,1,L+.55);_d.updateMatrix();shadowM.setMatrixAt(shN,_d.matrix);shadowM.setColorAt(shN++,_c.setRGB(a,0,0))}
function buildFx(){
  {const c=document.createElement('canvas');c.width=c.height=64;const x=c.getContext('2d'),gr=x.createRadialGradient(32,32,2,32,32,32);gr.addColorStop(0,'rgba(255,255,255,1)');gr.addColorStop(.62,'rgba(255,255,255,.9)');gr.addColorStop(1,'rgba(255,255,255,0)');x.fillStyle=gr;x.fillRect(0,0,64,64);
   const sm=new THREE.MeshBasicMaterial({map:new THREE.CanvasTexture(c),transparent:true,depthWrite:false,fog:false,polygonOffset:true,polygonOffsetFactor:-3,polygonOffsetUnits:-3});
   sm.onBeforeCompile=sh=>{sh.fragmentShader=sh.fragmentShader.replace('#include <color_fragment>','#include <color_fragment>\ndiffuseColor.a*=vColor.r;diffuseColor.rgb=vec3(0.);')};
   const pg=new THREE.PlaneGeometry(1,1);pg.rotateX(-Math.PI/2);shadowM=new THREE.InstancedMesh(pg,sm,SHMAX);shadowM.frustumCulled=false;shadowM.renderOrder=2;for(let i=0;i<SHMAX;i++)shadowM.setColorAt(i,new THREE.Color(0,0,0));shadowM.count=0;scene.add(shadowM)}
  const g=new THREE.BufferGeometry();pPos.fill(-999);g.setAttribute('position',new THREE.BufferAttribute(pPos,3));g.setAttribute('color',new THREE.BufferAttribute(pCol,3));
  {const c=document.createElement('canvas');c.width=c.height=32;const x=c.getContext('2d'),gr=x.createRadialGradient(16,16,0,16,16,16);gr.addColorStop(0,'rgba(255,255,255,1)');gr.addColorStop(.45,'rgba(255,255,255,.55)');gr.addColorStop(1,'rgba(255,255,255,0)');x.fillStyle=gr;x.fillRect(0,0,32,32);
   points=new THREE.Points(g,new THREE.PointsMaterial({size:.13,map:new THREE.CanvasTexture(c),vertexColors:true,transparent:true,opacity:.9,depthWrite:false}))}
  {const c=document.createElement('canvas');c.width=64;c.height=128;const x=c.getContext('2d');x.translate(32,92);x.scale(1,2.6);const gr=x.createRadialGradient(0,0,0,0,-4,30);gr.addColorStop(0,'rgba(255,250,210,1)');gr.addColorStop(.25,'rgba(255,190,70,.9)');gr.addColorStop(.6,'rgba(255,90,20,.45)');gr.addColorStop(1,'rgba(200,30,0,0)');x.fillStyle=gr;x.beginPath();x.arc(0,0,30,0,7);x.fill();
   const ft=new THREE.CanvasTexture(c);ft.colorSpace=THREE.SRGBColorSpace;for(let i=0;i<10;i++){const s=new THREE.Sprite(new THREE.SpriteMaterial({map:ft,blending:THREE.AdditiveBlending,depthWrite:false,transparent:true,fog:false,color:new THREE.Color(1.6,1.3,1)}));s.visible=false;s.center.set(.5,.12);scene.add(s);flames.push(s)}}points.frustumCulled=false;scene.add(points);
  {const tg=new THREE.BoxGeometry(.022,.022,1).translate(0,0,.5),mk=(c,o)=>{const m=new THREE.Mesh(tg,new THREE.MeshBasicMaterial({color:c,transparent:true,opacity:o,blending:THREE.AdditiveBlending,depthWrite:false}));m.visible=false;scene.add(m);return m};
   for(let i=0;i<40;i++)tracers.push({m:mk(new THREE.Color(7,5,2.2),1),w:mk(new THREE.Color(.9,.75,.5),0),a:new THREE.Vector3(),d:new THREE.Vector3(),l:0,t:9})}
  const cg=new THREE.PlaneGeometry(5,5);cg.rotateX(-Math.PI/2);cg.setAttribute('cell',new THREE.InstancedBufferAttribute(new Float32Array(DEC),1));
  const sp=new THREE.TextureLoader().load('models/splat.png'),dm=new THREE.MeshStandardMaterial({color:0xffffff,map:sp,roughness:.1,metalness:0,transparent:true,opacity:.94,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-4,polygonOffsetUnits:-4});
  dm.onBeforeCompile=sh=>{sh.vertexShader=sh.vertexShader.replace('#include <common>','#include <common>\nattribute float cell;').replace('#include <uv_vertex>','#include <uv_vertex>\nvMapUv=(vMapUv+vec2(mod(cell,4.),floor(cell/4.)))*vec2(.25,.5);')};   // each stain picks one of eight shapes from the atlas
  decals=new THREE.InstancedMesh(cg,lit(dm,'dec'),DEC);
  dd.position.set(0,-50,0);dd.updateMatrix();for(let i=0;i<DEC;i++){decals.setMatrixAt(i,dd.matrix);decals.setColorAt(i,new THREE.Color(0))}decals.frustumCulled=false;scene.add(decals);
  windM=new THREE.InstancedMesh(GEO.paper,flatMatI,12);windM.frustumCulled=false;for(let i=0;i<12;i++){windM.setColorAt(i,new THREE.Color(.5,.49,.45));windP.push({x:0,z:0,a:rnd(6),ph:rnd(6),life:0})}scene.add(windM);
  for(let i=0;i<4;i++){const m=new THREE.Mesh(new THREE.SphereGeometry(1,16,12),new THREE.MeshBasicMaterial({color:new THREE.Color(7,3,.6),transparent:true,opacity:0,blending:THREE.AdditiveBlending,depthWrite:false}));m.visible=false;scene.add(m);booms.push({m,t:1,r:1})}
}
const flames=[];
let RAWY=false;const pBase=new Float32Array(PN);
function part(x,y,z,vx,vy,vz,life,type){let b=0;if(lvf(x,z)){if(RAWY){const g=y+H(x,z);y=ABS+g;b=ABS+surf(x,z,g)}else{const g=surf(x,z,P.gy);y+=ABS+g;b=ABS+g}}const i=pHead;pHead=(pHead+1)%PN;pBase[i]=b;pPos[i*3]=x;pPos[i*3+1]=y;pPos[i*3+2]=z;pVel[i*3]=vx;pVel[i*3+1]=vy;pVel[i*3+2]=vz;pLife[i]=life;pType[i]=type;
  const c=type===0?[.3,.006,.006]:type===1?[5,3.5,1]:type===2?[6,2,.3]:type===3?[.05,.05,.05]:type===5?[7,1.9,.25]:type===7?[.2,.19,.18]:[.3,2.5,.6];pCol[i*3]=c[0];pCol[i*3+1]=c[1];pCol[i*3+2]=c[2]}
function burst(x,y,z,n,type,sp,up,life){for(let i=0;i<n;i++){const a=rnd(6.283),s=rnd(sp);part(x,y,z,Math.cos(a)*s,rnd(up*.2,up),Math.sin(a)*s,rnd(life*.5,life),type)}}
function updFx(dt){
  for(let i=0;i<PN;i++){if(pLife[i]<=0)continue;pLife[i]-=dt;const j=i*3;if(pLife[i]<=0){pPos[j+1]=-999;continue}
    const t=pType[i];pVel[j+1]+=(t===0||t===1?-12:t===4?0:1.2)*dt;pPos[j]+=pVel[j]*dt;pPos[j+1]+=pVel[j+1]*dt;pPos[j+2]+=pVel[j+2]*dt;
    if(pPos[j+1]<pBase[i]+.05&&t<2){pPos[j+1]=pBase[i]+.05;pVel[j]=pVel[j+1]=pVel[j+2]=0}
    if(t===2){pCol[j]*=.97;pCol[j+1]*=.93;pCol[j+2]*=.88}else if(t===5){pCol[j]*=.988;pCol[j+1]*=.975;pVel[j]+=rnd(-1,1)*dt*2.5;pVel[j+2]+=rnd(-1,1)*dt*2.5;pVel[j+1]-=1.05*dt}}
  points.geometry.attributes.position.needsUpdate=true;points.geometry.attributes.color.needsUpdate=true;
}
// a round in flight: a short bright streak runs from the muzzle to where it lands, and leaves a faint line behind it for a moment
const BSPD=300,BLEN=5;
function tracer(a,b){if(lvNear(a.x,a.z)||lvNear(b.x,b.z)){a.y+=ABS+H(a.x,a.z);b.y+=ABS+H(b.x,b.z)}const t=tracers[trI];trI=(trI+1)%tracers.length;t.a.copy(a);t.d.copy(b).sub(a);t.l=t.d.length();if(t.l<.2){t.t=9;return}t.d.multiplyScalar(1/t.l);t.t=.006;t.m.position.copy(a);t.m.lookAt(b);t.w.position.copy(a);t.w.quaternion.copy(t.m.quaternion);t.m.visible=t.w.visible=false}
function updTracers(dt){for(const t of tracers){if(t.t>1)continue;const h=Math.min(t.l,t.t*BSPD),b=Math.max(0,t.t*BSPD-BLEN);t.m.visible=b<t.l;if(t.m.visible){t.m.position.copy(t.a).addScaledVector(t.d,b);t.m.scale.set(1,1,Math.max(.1,h-b))}
    const o=.2*(1-t.t/(.1+t.l/BSPD));t.w.visible=o>0;if(o>0){t.w.scale.set(.5,.5,h);t.w.material.opacity=o}t.t=o<=0&&!t.m.visible?9:t.t+dt}}
const flashes=[],BRN=32,br=[];let flI=0,brI=0,brassM;for(let i=0;i<BRN;i++)br.push({x:0,y:0,z:0,vx:0,vy:0,vz:0,a:0,t:0});
function gunFlash(x,y,z){const m=flashes[flI];flI=(flI+1)%flashes.length;m.position.set(x,y,z);m.scale.setScalar(rnd(.6,1));m.userData.r=rnd(6);m.material.opacity=1;m.visible=true}
// smoke from the barrel, and the case thrown out to the right
function muzzleFx(x,y,z,ux,uz,big){for(let i=0;i<(big?5:2);i++)part(x+ux*.1,y,z+uz*.1,ux*rnd(.4,1.6)+rnd(-.2,.2),rnd(.1,.5),uz*rnd(.4,1.6)+rnd(-.2,.2),rnd(.2,.45),7);for(let i=0;i<(big?7:2);i++)part(x,y,z,ux*rnd(5,11)+rnd(-1.5,1.5),rnd(-.5,1.8),uz*rnd(5,11)+rnd(-1.5,1.5),rnd(.04,.12),1);
  const b=br[brI];brI=(brI+1)%BRN;b.x=x-ux*.35;b.y=y+.03;b.b=yoAt(x,z);b.z=z-uz*.35;b.vx=-uz*rnd(1.2,2.2);b.vy=rnd(1.4,2.4);b.vz=ux*rnd(1.2,2.2);b.a=rnd(6);b.t=2.5}
function updGunFx(dt){updTracers(dt);for(const m of flashes)if(m.visible){m.quaternion.copy(cam.quaternion);m.rotateZ(m.userData.r);m.material.opacity*=Math.exp(-28*dt);if(m.material.opacity<.03)m.visible=false}
  let n=0;for(const b of br){if(b.t<=0)continue;b.t-=dt;if(b.y>.13||b.vy>0){b.vy-=12*dt;b.x+=b.vx*dt;b.y+=b.vy*dt;b.z+=b.vz*dt;b.a+=dt*22;if(b.y<.13){b.y=.13;b.vy=b.vy<-1.2?-b.vy*.35:0;b.vx*=.4;b.vz*=.4}}_d.position.set(b.x,b.y+(b.b||0),b.z);_d.rotation.set(b.a*.7,b.a,0);_d.scale.set(1,1,1);_d.updateMatrix();brassM.setMatrixAt(n++,_d.matrix)}
  brassM.count=n;brassM.visible=n>0;if(n)brassM.instanceMatrix.needsUpdate=true}
// where a round lands on something hard: sparks and dust come back the way it came
function impact(x,y,z,ux,uz,metal){RAWY=true;for(let i=0;i<(metal?7:4);i++)part(x-ux*.05,y,z-uz*.05,-ux*rnd(1,4.5)+rnd(-1.6,1.6),rnd(.3,3),-uz*rnd(1,4.5)+rnd(-1.6,1.6),rnd(.12,.35),1);for(let i=0;i<3;i++)part(x-ux*.1,y,z-uz*.1,-ux*rnd(.2,1)+rnd(-.3,.3),rnd(.1,.7),-uz*rnd(.2,1)+rnd(-.3,.3),rnd(.3,.7),7);RAWY=false}
// blood: most of it leaves with the bullet, a little comes back
function gore(x,y,z,ux,uz,n){RAWY=true;for(let i=0;i<n;i++){const k=i%4?rnd(1,3.8):-rnd(.4,1.4);part(x+ux*.15,y,z+uz*.15,ux*k+rnd(-.7,.7),rnd(.1,1.9),uz*k+rnd(-.7,.7),rnd(.3,.65),0)}RAWY=false}
function decal(x,z,r,hexc){dd.position.set(x,.11+decI*.0002+yoAt(x,z),z);dd.scale.set(r*rnd(.8,1.3),1,r*rnd(.8,1.3));dd.rotation.y=rnd(6);dd.updateMatrix();decals.setMatrixAt(decI,dd.matrix);decals.setColorAt(decI,dcol.set(hexc));{const ca=decals.geometry.attributes.cell;ca.array[decI]=rnd(8)|0;ca.needsUpdate=true}decI=(decI+1)%DEC;decals.instanceMatrix.needsUpdate=true;decals.instanceColor.needsUpdate=true}

/* ================= audio ================= */
let AC,master,nbuf;
const setVol=()=>{if(master)master.gain.value=.55*(cfg.vol===undefined?1:cfg.vol)};
function initAudio(){if(AC)return;try{AC=new(window.AudioContext||window.webkitAudioContext)();master=AC.createGain();setVol();{const c=AC.createDynamicsCompressor();c.threshold.value=-10;c.ratio.value=8;c.attack.value=.003;c.release.value=.16;master.connect(c);c.connect(AC.destination)};
  nbuf=AC.createBuffer(1,AC.sampleRate,AC.sampleRate);const d=nbuf.getChannelData(0);for(let i=0;i<d.length;i++)d[i]=Math.random()*2-1;
  const s=AC.createBufferSource();s.buffer=nbuf;s.loop=true;const f=AC.createBiquadFilter();f.type='lowpass';f.frequency.value=320;const g=AC.createGain();g.gain.value=.05;s.connect(f);f.connect(g);g.connect(master);s.start()}catch(e){AC=null}}
function noise(dur,freq,vol){if(!AC)return;const s=AC.createBufferSource();s.buffer=nbuf;const f=AC.createBiquadFilter();f.type='lowpass';f.frequency.setValueAtTime(freq,AC.currentTime);f.frequency.exponentialRampToValueAtTime(Math.max(60,freq*.15),AC.currentTime+dur);
  const g=AC.createGain();g.gain.setValueAtTime(vol,AC.currentTime);g.gain.exponentialRampToValueAtTime(.001,AC.currentTime+dur);s.connect(f);f.connect(g);g.connect(master);s.start(0,Math.random()*.5,dur+.05)}
function tone(f0,f1,dur,vol,type){if(!AC)return;const o=AC.createOscillator();o.type=type||'sine';o.frequency.setValueAtTime(f0,AC.currentTime);o.frequency.exponentialRampToValueAtTime(Math.max(20,f1),AC.currentTime+dur);
  const g=AC.createGain();g.gain.setValueAtTime(vol,AC.currentTime);g.gain.exponentialRampToValueAtTime(.001,AC.currentTime+dur);o.connect(g);g.connect(master);o.start();o.stop(AC.currentTime+dur+.02)}
let screamT=0;
const syn={pistol(){noise(.14,2600,.5);tone(190,50,.09,.35,'square')},shotgun(){noise(.34,1500,.85);tone(120,35,.2,.5,'square')},rifle(){noise(.1,3200,.42);tone(240,70,.06,.3,'square')},
  swing(){noise(.1,4500,.22)},boom(){noise(1.1,700,1);tone(90,22,.8,.9,'sine')},groan(v){tone(rnd(60,115),rnd(40,70),rnd(.6,1.2),.07*v,'sawtooth')},
  hurt(){tone(280,110,.22,.35,'triangle')},pick(){tone(660,1100,.13,.22,'sine')},empty(){tone(1400,1400,.03,.1,'square')},hit(){noise(.05,900,.16)},head(){noise(.06,2400,.3);tone(900,300,.07,.2,'triangle')},chop(){noise(.07,500,.4);tone(140,60,.08,.3,'triangle')},
  reload(){tone(500,300,.05,.15,'square');setTimeout(()=>tone(700,900,.05,.15,'square'),220)},drop(){tone(440,880,.3,.25,'sine');setTimeout(()=>tone(660,1320,.4,.25,'sine'),180)},
  siren(){tone(420,860,1.1,.13,'sawtooth');setTimeout(()=>tone(420,860,1.1,.13,'sawtooth'),1200);setTimeout(()=>tone(860,300,1.4,.11,'sawtooth'),2400)},
  horn(){tone(392,392,.55,.16,'square');tone(494,494,.55,.14,'square')},glass(){noise(.22,7000,.45);tone(2400,900,.1,.12,'triangle')},
  scream(v){scream2(.085*v)}};
/* ---------- recorded sounds (sounds/, made by tools/sound/build.mjs) ----------
   name: how many takes there are. They load once the first click has allowed sound; until then, and if one is missing, the synthesised sound above plays. */
const TAKES={pistol:4,shotgun:1,rifle:3,reload:1,empty:1,groan:12,attack:6,scream:1,hurt:4,hit:6,thump:4,glass:5,boom:2,rumble:1,stone:6,grass:6,clank:4,sheet:4,wood:4,crack:4,door:1,keys:2,start:1,siren:1,gull:4,wave:4,engine:1,crowd:1},
  SND={},VO={n:0,by:{}},LOOP={};let sndLoad=false;
function loadSounds(){if(sndLoad||!AC)return;sndLoad=true;const q=[];for(const k in TAKES){SND[k]=[];for(let i=0;i<TAKES[k];i++)q.push([k,i])}
  const next=async()=>{for(let e;e=q.shift();){const [k,i]=e;try{const b=await AC.decodeAudioData(await (await fetch('sounds/'+k+i+(k==='engine'?'.wav':'.mp3'))).arrayBuffer()),d=b.getChannelData(0);let o=0;if(!/engine|crowd|wave/.test(k))while(o<d.length&&Math.abs(d[o])<.015)o++;   // mp3 puts a little silence in front
      if(k==='crowd'){const n=AC.sampleRate|0,L=d.length-n;for(let j=0;j<n;j++){const t=j/n;d[j]=d[j]*Math.sqrt(t)+d[L+j]*Math.sqrt(1-t)}b.end=L/AC.sampleRate}   // its end is folded into its beginning, so it goes round without a seam
      b.off=Math.max(0,o/AC.sampleRate-.002);SND[k].push(b)}catch(err){console.warn('sound',k,i,err&&err.message)}}};
  return Promise.all([next(),next(),next(),next()])}
// play one take. o: v volume, x,z where it is (none: at the listener), r range of playback rate, far: how many metres until it is half as loud. Returns false if it has no recording
function snd(k,o={}){const L=SND[k];if(!AC||!L||!L.length)return false;const by=VO.by[k]||0;let v=o.v===undefined?1:o.v,pan=0,cut=20000;
  if(o.x!==undefined){const dx=o.x-CAMS.x,dz=o.z-CAMS.z,d=Math.hypot(dx,dz),f=o.far||9;v*=1/(1+(d/f)**1.5);if(v<.004)return true;if(d>.8)pan=clamp((-dx*Math.cos(P.yaw)+dz*Math.sin(P.yaw))/d,-1,1)*.8*Math.min(1,d/4);
    cut=20000*Math.exp(-d/70);if(d>5&&d<160&&!los(P.x,P.z,o.x,o.z)){v*=.6;cut=Math.min(cut,1400)}
    if(o.g!==undefined&&Math.abs(o.g-P.gy)>3.5&&(lvf(o.x,o.z)||lvf(P.x,P.z))){v*=.3;cut=Math.min(cut,500)}}   // round a corner: duller and quieter; through the ground: hardly more than a thud
  if(VO.n>=(TOUCH?18:32)&&v<.5||by>=(k==='groan'||k==='scream'?4:8))return true;
  const s=AC.createBufferSource(),g=AC.createGain(),b=L[rnd(L.length)|0],R=o.r||[.94,1.06];s.buffer=b;s.playbackRate.value=rnd(R[0],R[1]);g.gain.value=v;let e=s;
  if(cut<15000){const f=AC.createBiquadFilter();f.type='lowpass';f.frequency.value=Math.max(300,cut);e.connect(f);e=f}if(pan&&AC.createStereoPanner){const p=AC.createStereoPanner();p.pan.value=pan;e.connect(p);e=p}
  e.connect(g);g.connect(master);VO.n++;VO.by[k]=by+1;s.onended=()=>{VO.n--;VO.by[k]--;g.disconnect()};s.start(0,b.off||0);return true}
// something that goes on and on: call it with the volume it should have now (0: fade out)
function loop(k,v,rate=1,cut=20000){let l=LOOP[k];if(!l){if(!(v>0)||!AC||!SND[k]||!SND[k].length)return;const s=AC.createBufferSource(),g=AC.createGain(),f=AC.createBiquadFilter(),b=SND[k][0];s.buffer=b;s.loop=true;if(b.end)s.loopEnd=b.end;f.type='lowpass';g.gain.value=0;s.connect(f);f.connect(g);g.connect(master);s.start();l=LOOP[k]={s,g,f}}
  const t=AC.currentTime;l.g.gain.setTargetAtTime(v,t,.12);l.s.playbackRate.setTargetAtTime(rate,t,.08);l.f.frequency.setTargetAtTime(Math.min(cut,20000),t,.1)}
let sAt=null;const from=(x,z,g)=>{sAt={x,z,g};return sfx},here=o=>{const a=sAt;sAt=null;return a?Object.assign(o,a):o};
const sfx=(t=>{const o={};for(const k in t)o[k]=(...a)=>{const p=here({});if(!t[k](p,...a)&&syn[k])syn[k](...a)};return o})({
  pistol:p=>snd('pistol',{...p,v:.62,far:30}),shotgun:p=>snd('shotgun',{...p,v:.85,far:30}),rifle:p=>snd('rifle',{...p,v:.6,far:30}),reload:p=>snd('reload',{...p,v:.4}),empty:p=>snd('empty',{...p,v:.3}),
  swing:()=>false,drop:()=>false,horn:()=>false,hurt:p=>{snd('thump',{v:.35});return snd('hurt',{...p,v:.34,r:[.72,.82]})},pick:p=>snd('keys',{...p,v:.22}),
  hit:p=>snd('hit',{...p,v:.3}),head:p=>{snd('crack',{...p,v:.3,r:[1.1,1.3]});return snd('hit',{...p,v:.5,r:[1.05,1.2]})},chop:p=>snd('hit',{...p,v:.55,r:[.8,.95]}),
  glass:p=>snd('glass',{...p,v:.55,far:14}),boom:p=>{snd('rumble',{...p,v:1,far:60,r:[.8,.95]});return snd('boom',{...p,v:1,far:45,r:[.6,.75]})},siren:p=>snd('siren',{...p,v:.16,r:[.92,.92]}),
  groan:(p,v)=>snd('groan',{...p,v:.34*Math.min(1.3,v),far:7,r:[.8,1.05]}),attack:p=>snd('attack',{...p,v:.42,far:7,r:[.85,1.05]}),
  scream:(p,v,kid)=>{if(screamT>0)return true;screamT=.3;return snd('scream',{...p,v:.42*clamp(v,.3,1.2),far:16,r:kid?[1.2,1.4]:[.74,1.12]})},
  crack:p=>snd('crack',{...p,v:.55}),sheet:p=>snd('sheet',{...p,v:.45}),door:p=>snd('door',{...p,v:.35}),start:p=>snd('start',{...p,v:.4})});
syn.attack=()=>{};syn.crack=()=>{syn.chop()};syn.sheet=()=>{syn.chop()};syn.door=syn.start=()=>{};
function step1(run,quiet){const k=AMB.grass?'grass':'stone';if(!snd(k,{v:run?.3:quiet?.05:.16,r:AMB.road&&!AMB.grass?[.78,.88]:[.92,1.08]}))noise(.035,run?1500:950,run?.085:quiet?.015:.045)}
// what is around: the sea, gulls, voices
const AMB={t:0,sea:999,grass:false,road:false,wT:0,gT:5};
const pd=(x,z,a,b)=>{const ex=b[0]-a[0],ez=b[1]-a[1],t=clamp(((x-a[0])*ex+(z-a[1])*ez)/(ex*ex+ez*ez||1),0,1);return Math.hypot(x-a[0]-ex*t,z-a[1]-ez*t)};   // how far a point is from a line
function segD(ax,az,bx,bz){const ex=bx-ax,ez=bz-az,l=ex*ex+ez*ez,t=l?clamp(((P.x-ax)*ex+(P.z-az)*ez)/l,0,1):0;return Math.hypot(P.x-ax-ex*t,P.z-az-ez*t)}
function inPoly(a,x,z){let c=false;for(let i=0,j=a.length-2;i<a.length;j=i,i+=2)if((a[i+1]>z)!==(a[j+1]>z)&&x<(a[j]-a[i])*(z-a[i+1])/(a[j+1]-a[i+1])+a[i])c=!c;return c}
function surround(dt){AMB.t-=dt;if(AMB.t<=0){AMB.t=.4;let d=999;for(const a of W.sea)for(let i=0;i+3<a.length;i+=2)d=Math.min(d,segD(a[i],a[i+1],a[i+2],a[i+3]));AMB.sea=d;
    AMB.grass=W.p.some(a=>inPoly(a,P.x,P.z));AMB.road=false;for(const s of roadSegs)if(s[5]>0&&Math.abs(s[0]-P.x)<160&&Math.abs(s[1]-P.z)<160&&segD(s[0],s[1],s[2],s[3])<s[5]/2){AMB.road=true;break}
    let calm=0,bad=0;for(const q of people){const e=(q.x-P.x)**2+(q.z-P.z)**2;if(e<1600){if(q.state==='panic')bad++;else if(q.state==='calm'||q.state==='sit'||q.state==='look')calm++}}
    loop('crowd',Math.min(.2,Math.min(.1,calm*.0018)+bad*.011),bad>calm?1.08:.96,700+Math.min(2400,(calm+bad*3)*40))}
  AMB.wT-=dt;if(AMB.wT<=0){AMB.wT=rnd(1.6,3.2);if(AMB.sea<130)snd('wave',{v:.3*(1-AMB.sea/130)**1.5,r:[.75,1]})}
  AMB.gT-=dt;if(AMB.gT<=0){AMB.gT=rnd(7,22);if(AMB.sea<260){const a=rnd(6.283);snd('gull',{v:.22,x:P.x+Math.cos(a)*18,z:P.z+Math.sin(a)*18,far:16,r:[.9,1.05]})}}
  const c=P.car;if(c&&SND.engine&&SND.engine.length){const s=Math.abs(c.v);loop('engine',.07+s*.0055,(c.bus?.3:.5)+s*(c.bus?.04:.062)+(input.my?.08:0),700+s*160)}else loop('engine',0)}

/* ================= game state ================= */
const WEAP=[{n:'PISTOLA',dmg:42,rate:.24,mag:15,rel:1.1,hip:.03,ads:.004,pel:1,cost:1,snd:'pistol',auto:false,loud:70,kick:.014},
            {n:'ESCOPETA',dmg:34,rate:.8,mag:7,rel:1.9,hip:.11,ads:.075,pel:9,cost:2,snd:'shotgun',auto:false,loud:110,kick:.06},
            {n:'FUSIL',dmg:46,rate:.1,mag:30,rel:1.7,hip:.04,ads:.009,pel:1,cost:1,snd:'rifle',auto:true,loud:90,kick:.01}];
const P={x:0,z:0,yaw:Math.PI,pitch:0,hp:100,st:100,w:0,unl:1,mags:[15,7,30],ammo:15,cd:0,rel:0,hurtT:0,melee:0,mcd:0,grab:0,moving:0,speed:0,followers:0,aimK:0,side:1,rec:0,bloom:0,by:Math.PI,turn:0,stepT:0,sit:null,sitT:0,cl:0,pole:null,car:null,hid:false,act:null,byaw:0,bottles:0,rep:0,ox:0,oz:0,y:0,vy:0,vl:null,cr:false,crK:0,airK:0,gait:0,carry:null,sc:null,dn:0,dvx:0,dvz:0};
let zombies=[],people=[],pickups=[],drop=null,kills=0,rescued=0,day=1,tday=.1,state='menu',shake=0,flowT=0,spawnT=0,nameT=0,groanT=0,tileT=0,emT=0,best={d:0,k:0},frameN=0,hitT=0,hitHead=false;
const CYCLE=360;
const input={mx:0,my:0,fire:false,held:false,run:false,aim:false};
let landmarks=[];
const ICO={aim:'<svg viewBox="0 0 16 16" width="18" height="18" fill="currentColor"><circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" stroke-width="1.500"/><path d="M8 0v5M8 11v5M0 8h5M11 8h5" stroke="currentColor" stroke-width="1.500"/></svg>',fire:'<svg viewBox="0 0 16 16" width="18" height="18" fill="currentColor"><path d="M6 15V7c0-3 1-5 2-6 1 1 2 3 2 6v8z"/></svg>',mach:'<svg viewBox="0 0 16 16" width="18" height="18" fill="currentColor"><path d="M2 14l1.500-1.500 1 1L3 15zM5 11 13 1.500c1 1.500 1 3 .2 4.300L6.200 12.200z"/></svg>',rel:'<svg viewBox="0 0 16 16" width="18" height="18" fill="currentColor"><path d="M8 2a6 6 0 1 0 6 6h-2a4 4 0 1 1-4-4v2.500L12 3 8 0z"/></svg>',swap:'<svg viewBox="0 0 16 16" width="18" height="18" fill="currentColor"><path d="M4 1 1 4l3 3V5h8V3H4zM12 9v2H4v2h8v2l3-3z"/></svg>',push:'<svg viewBox="0 0 16 16" width="18" height="18" fill="currentColor"><path d="M5 15V8L3.500 9.500 2.500 8.500 6 4h1V1.500h1.500V7h1V2.500H11V7h1V4h1.500v7c0 2.500-1.500 4-4 4z"/></svg>',bot:'<svg viewBox="0 0 16 16" width="18" height="18" fill="currentColor"><path d="M6.500 1h3v3L11 6.500V14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6.500L6.500 4z"/></svg>',heart:'<svg viewBox="0 0 16 16" width="18" height="18" fill="currentColor"><path d="M8 14.200 2.300 8.600a3.600 3.600 0 0 1 5.100-5.100l.6.6.6-.6a3.600 3.600 0 0 1 5.100 5.100z"/></svg>',pist:'<svg viewBox="0 0 16 16" width="18" height="18" fill="currentColor"><path d="M1 4h13v3H8.500l-1 2H5.500v4h-3V8H1z"/></svg>',long:'<svg viewBox="0 0 16 16" width="18" height="18" fill="currentColor"><path d="M0 6h11l5 1v2h-6l-1 1H6.500v3H4V9.500H0z"/></svg>'};
// the signs on the half circle, one to an action
const AIC=(s=>{const o={};for(const k in s)o[k]='<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.500" stroke-linecap="round" stroke-linejoin="round"><path d="'+s[k]+'"/></svg>';
  for(const [a,b] of[['body','search'],['bin','search'],['shop','search'],['take','lift'],['bag','lift'],['free','out'],['off','out']])o[a]=o[b];o.throw=ICO.push;o.reload=ICO.rel;return o})({ask:'M2.500 3h11v7.500H7.500l-3 2.800v-2.800h-2z',snatch:'M3 5.500h10l.8 8.500H2.200zM5.500 7.500V4.200a2.500 2.500 0 0 1 5 0v3.300',grab:'M8 1.800l5 1.800v4c0 3.200-2.200 5.400-5 6.600-2.800-1.200-5-3.400-5-6.600v-4z',search:'M11 6.800a4.200 4.200 0 1 1-8.400 0 4.200 4.200 0 0 1 8.400 0zM10 10l4 4',stall:'M2.500 7h11c0 4-2.300 6.500-5.500 6.500S2.500 11 2.500 7zM6 4.800V2.300M10 4.800V2.300',sit:'M4.500 2v7.500h7V14M4.500 9.500V14',up:'M8 13.500V3M4 7l4-4 4 4',down:'M8 2.500V13M4 9l4 4 4-4',pole:'M4.500 1.500v13M10.500 13.500V4M7.300 7.200 10.500 4l3.200 3.200',car:'M14 8A6 6 0 1 1 2 8a6 6 0 0 1 12 0zM2.300 7h11.400M8 8.500V14',ride:'M5.500 2.500h2.500l3 8.500M5.500 12.500h4M5.500 12.500a1.500 1.500 0 1 1-3 0 1.500 1.500 0 0 1 3 0zM13 12.500a1.500 1.500 0 1 1-3 0 1.500 1.500 0 0 1 3 0z',lift:'M3 9.500h10V14H3zM8 7.500v-6M5.300 4.200 8 1.500l2.700 2.700',put:'M3 9.500h10V14H3zM8 1.500v6M5.300 4.800 8 7.500l2.700-2.700',toss:'M2 13C3.500 5.500 9 3.800 13 7.500M13.300 3.300v4.500H8.800',out:'M9 2H3v12h6M7 8h7M11.200 5.200 14 8l-2.800 2.800',horn:'M2 6.500h2.500L9 3v10L4.500 9.500H2zM11.500 5.500c1.300 1.500 1.300 3.500 0 5',over:'M2 13.500h12M3 10.500C3.800 3.500 10 2.300 12.500 7.500M13 3.600v4.200H8.800'});
// Written messages: one line in the lower half of the screen, clear of the crosshair. What people say, in the manner of Volta (github.com/jcllobet/volta), goes
// in a bubble over their head, the line as spoken with its meaning underneath.
const EN={'¡Eh! ¡Déjala en paz!':'Hey! Leave her alone!','¡Suéltala!':'Let her go!','¡Asesino!':'Murderer!','¡Suéltame!':'Let go of me!','¿Tú de qué vas?':'What is your problem?','Vale. Voy contigo.':'All right. I am coming with you.','No me dejes aquí.':'Do not leave me here.','¿Qué dices, chaval?':'What are you talking about, kid?','Déjame en paz.':'Leave me alone.'};
const SAY={q:null,t:0,x:0,y:1.8,z:0};
function say(q,line){line=line.replace(/^“|”$/g,'');const m=/^Voy a (.+)\.$/.exec(line),e=$('says');e.children[0].textContent=line;e.children[1].textContent=EN[line]||(m?'I am going to '+m[1]+'.':'');
  SAY.q=q;SAY.t=clamp(.9+line.length*.055,1.3,4);e.classList.remove('off')}
function sayAt(dt){if(SAY.t<=0)return;const e=$('says'),q=SAY.q;SAY.t-=dt;if(SAY.t<=0){e.classList.add('off');return}
  if(q&&!q.gone){SAY.x=q.x;SAY.z=q.z;SAY.y=(q.state==='dead'?.6:1.9)*(q.s||1)+(q.cl||0)}   // follows the head; stays where it was if they are gone
  v3.set(SAY.x,SAY.y+(SAY.q&&SAY.q.gy!==undefined?SAY.q.gy-HK.x:up(SAY.x,SAY.z)),SAY.z).project(cam);const W=innerWidth,H=innerHeight,back=v3.z>1,d=Math.hypot(SAY.x-cam.position.x,SAY.z-cam.position.z),k=clamp(1.05-d/60,.72,1);
  let x=(v3.x*.5+.5)*W,y=(-v3.y*.5+.5)*H;if(back){x=x<W/2?W-70:70;y=H*.4}   // behind you: pinned to the side they are on
  e.style.transform=`translate(${clamp(x,90,W-90)}px,${clamp(y,70,H-90)}px) translate(-50%,-100%) scale(${k.toFixed(2)})`}
// toast(text, ms, who): one line under the action prompt. Quoted words go to the speaker's bubble; "A: b" gets a bold start; things picked up lead with their icon
function toast(t,ms=2600,who){const e=$('toast');let m,title=t,body='';
  if((m=/^“([^”]*)”\s*(.*)$/.exec(t))){if(who){say(who,m[1]);if(!m[2])return;t=title=m[2]}else{title=m[1];body=m[2]}}
  if((m=/(\d+)\s*(loose |)(rounds|cartridges)/i.exec(t))&&!/^Out of/.test(t)){title=ICO.fire+' +'+m[1];body=/^\+?\d+ rounds$/.test(t)?'':t}
  else if(/^<svg/.test(t)){}
  else if(/bottle/i.test(t)&&!/^An empty/.test(t)){title=ICO.bot+' +1';body=t==='A bottle'?'':t}
  else if(!body&&(m=/^(.{3,40}?)(: )(.+)$/.exec(t))){title=m[1]+':';body=m[3]}
  e.children[0].innerHTML=title;e.children[1].innerHTML=body;e.classList.remove('off');clearTimeout(toast.t);toast.t=setTimeout(()=>e.classList.add('off'),Math.max(ms,1500+t.replace(/<[^>]*>/g,'').length*45))}
const ZT=[[.85,.55,.5],[.6,.8,.58],[.62,.72,.78],[.7,.74,.6]];
function spawnZombieAt(n,alert,rig){
  const r=Math.random(),type=r<.04+day*.008?2:r>.985-day*.004&&day>=2?3:0,v=rnd(.45,.85),tt=ZT[rnd(4)|0];
  if(rig===undefined)rig=type===3?2:r*13%1<.5?1:2;
  const L=tplLook(ZT_[rig][rnd(ZT_[rig].length)|0]),v2=rnd(.72,1),tint=type===3?[.6,1,0]:[v2,L.build||0,0];
  const z={x:NX[n]+rnd(-2,2),z:NZ[n]+rnd(-2,2),yaw:rnd(6.28),node:n,type,rig,rb:L.rb,hp:[85,0,55,420][type]*(1+day*.05),sp:[rnd(.55,1.05),0,rnd(2.4,3.1),.9][type],s:type===3?1.3:rnd(.93,1.06),dmg:type===3?22:8,
    cyc:rnd(1),mv:0,alert:alert||0,atk:rnd(1),dead:false,fall:0,gone:0,losT:rnd(.5),see:false,kx:0,kz:0,wait:rnd(8),lx:0,lz:0,stuck:0,c0:tint[0],c1:tint[1],c2:tint[2],h1:L.h1,h2:L.h2,la:L.la,lf:L.lf,prey:null,pt:rnd(.6),feed:0,bt:0,bx:0,bz:0,wave:0,lp:rnd(6.28),wob:rnd(.2,.55),lean:rnd(-.07,.07),roll:0,limp:Math.random()<.4,ck:'ZW',hit:0,act:0,rise:0,dk:'DB',pool:0};
  if(rig!==0&&type!==3)z.s=L.s;z.gy=NY[n];z._h=true;
  zombies.push(z);return z;
}
const pick=w=>{let s=0;for(const v of w)s+=v;let r=Math.random()*s,i=0;for(;i<w.length-1;i++){r-=w[i];if(r<0)break}return i};
// Who is out on the street. Ages follow Málaga's 2025 municipal register (13% under 15, 13% aged 15-25, 19% 26-40, 36% 41-64, 19% over 64); nine in ten residents are Spanish,
// the largest foreign communities are Moroccan, Ukrainian, Colombian, Paraguayan and Italian, and about one person in ten in the centre is a visitor (mostly British, German, French, Dutch).
const W_SKIN=[.08,.24,.31,.22,.09,.03,.02,.01],W_SKINV=[.42,.36,.12,.05,.02,.01,.01,.01],W_BOT=[.28,.22,.08,.2,.08,.07,.03,.04],W_SHOE=[.34,.36,.2,.1];
const W_TOP=[.16,.15,.1,.07,.08,.06,.07,.05,.05,.05,.03,.05,.03,.03,0,.02],W_TOPK=[.1,.03,.03,.05,.03,.04,.06,.06,.06,.16,.1,.12,.07,.09,0,0];
const KNAME=['norm','obliv','shop','hide','climb','cur'],W_KIND=[[1,0,0,0,0,0],[.37,.25,.06,.08,.1,.14],[.42,.16,.14,.12,.08,.08],[.45,.11,.18,.16,.04,.06],[.43,.04,.2,.3,0,.03]],W_KINDV=[.4,.15,.05,.08,.02,.3];
// Who lives in this city. Each line is one kind of person you would meet in the centre of Málaga on a December evening:
// name | body and age band | skin | hair | coat | trousers | shoes | hat, beard, short hair, bald | build | temperament | where they are found | how common
// Places: L main shopping streets, P squares, R residential and back streets, M port and promenade, K park and Alameda, B sitting at a bar terrace, W waiting tables, k children
const TPL=`Abuela de abrigo camel|F4|2|6|4|3|2|s|3|h|LPRB|3
Abuela de luto|F4|2|7|1|3|0|s|1|h|PR|2
Abuela teñida de rubio|F4|1|4|7|4|2|s|4|s|LPB|2
Señora con bolsas del súper|F4|3|5|12|3|0|s|5|s|LR|2
Jubilada de paseo|F4|2|6|5|5|2|s|2|n|PKMB|2
Vecina en bata y abrigo|F4|3|7|13|4|3|s|4|h|R|1
Abuelo con gorra|M4|2|6|2|4|2|h|3|h|PRB|3
Abuelo calvo de chaqueta|M4|3|7|0|5|2|d|4|n|PRKB|3
Jubilado con periódico|M4|2|6|6|4|0|d|2|n|PKB|2
Abuelo de bigote y rebeca|M4|3|6|7|6|2|b|3|h|RB|2
Viejo marinero|M4|4|7|0|0|0|hb|1|n|M|2
Pensionista elegante|M4|1|7|4|3|2|-|0|n|LPB|2
Madre con abrigo largo|F3|2|1|0|0|0|s|1|s|LP|4
Madre apurada|F3|3|2|9|1|1|s|0|n|LR|3
Oficinista|F3|2|1|1|3|0|s|-1|o|L|3
Profesora|F3|1|3|12|4|2|s|1|n|LPB|3
Dependienta|F3|2|0|15|3|0|s|0|n|L|2
Funcionaria|F3|3|4|5|4|2|s|2|n|LPB|2
Enfermera de camino a casa|F3|2|1|8|2|1|s|0|n|R|2
Peluquera|F3|2|5|13|3|1|-|1|u|LR|1
Abogada|F3|1|1|2|3|0|s|-2|o|LB|2
Limpiadora|F3|4|0|11|0|1|s|3|n|R|2
Cocinera|F3|3|0|15|3|0|s|4|n|R|1
Vecina del barrio|F3|3|2|6|1|1|s|3|h|R|3
Señora de compras de Navidad|F3|2|4|7|3|2|s|1|s|L|4
Cuidadora colombiana|F3|4|0|10|1|1|s|2|n|PRK|2
Madre marroquí|F3|4|0|5|3|0|sh|2|h|RP|2
Vecina ucraniana|F3|0|4|0|2|3|s|0|n|RL|2
Camarera|F3|2|1|15|3|0|s|-1|n|W|2
Padre con carrito de la compra|M3|2|1|0|0|0|b|2|s|LR|3
Oficinista de traje|M3|2|0|2|3|0|-|0|o|L|3
Funcionario|M3|3|1|3|4|2|d|3|n|LPB|2
Taxista|M3|3|0|11|3|0|b|4|n|LR|2
Camarero|M3|2|0|15|3|0|-|0|n|W|4
Encargado del bar|M3|3|1|1|3|0|b|3|n|W|1
Repartidor|M3|3|0|10|0|1|h|0|n|LR|2
Barrendero|M3|3|1|14|7|0|-|2|n|LPR|2
Policía local fuera de servicio|M3|2|1|0|0|0|-|1|n|PL|1
Portero de finca|M3|3|6|2|4|0|d|3|h|R|1
Albañil|M3|4|0|3|1|2|b|2|n|R|2
Pescador del puerto|M3|4|1|0|7|2|hb|2|n|M|2
Profesor|M3|1|2|6|5|2|b|0|u|LPB|2
Médico|M3|2|6|0|3|0|-|0|n|L|1
Padre de familia|M3|2|1|12|1|3|b|3|n|LPK|4
Vecino calvo|M3|3|0|1|0|0|d|4|h|R|3
Comerciante|M3|3|6|4|6|2|b|4|n|LB|2
Mecánico|M3|3|0|0|0|0|b|1|n|R|1
Vecino paraguayo|M3|4|0|9|1|1|-|1|n|R|2
Vecino marroquí|M3|4|0|2|0|2|b|0|n|RP|3
Vecino italiano|M3|2|1|4|3|2|b|-1|u|LB|2
Vecino senegalés|M3|7|0|10|1|1|-|-1|n|LM|1
Vecino colombiano|M3|4|0|11|0|1|-|2|n|RL|2
Aficionado del Málaga|M3|3|1|11|1|1|h|3|u|PB|1
Runner de noche|M3|2|1|14|3|1|-|-3|o|MK|1
Estudiante con cascos|F2|2|1|3|2|1|h|-2|o|LP|4
Universitaria|F2|2|2|8|1|1|-|-2|u|LPB|4
Chica de plumas rojo|F2|1|4|9|0|1|s|-1|n|L|3
Influencer|F2|1|4|13|2|1|-|-3|u|LM|2
Camarera joven|F2|3|0|1|3|0|s|-2|n|W|2
Dependienta de moda|F2|2|0|1|3|1|s|-2|n|L|3
Chica deportista|F2|2|2|14|3|1|s|-3|o|MK|1
Madre joven|F2|3|1|5|1|1|s|0|n|PKR|3
Enfermera joven|F2|2|3|0|2|1|s|-1|n|R|1
Chica latina|F2|4|0|10|1|1|-|1|n|LR|2
Chica marroquí|F2|4|0|12|3|0|s|-1|n|RP|2
Erasmus alemana|F2|0|4|11|2|1|-|-1|u|LPB|2
Turista británica|F2|0|5|13|5|1|s|2|u|LMB|2
Turista francesa|F2|1|2|8|0|2|s|-2|u|LPB|2
Turista holandesa|F2|0|4|10|2|1|s|-1|u|LM|1
Artista callejera|F2|2|5|7|6|2|-|-2|c|P|1
Opositora|F2|2|1|2|1|3|s|0|o|LR|2
Chica del barrio|F2|3|0|6|0|1|-|1|c|R|2
Novia de paseo|F2|2|3|4|0|2|s|-1|n|LPMB|3
Estudiante con mochila|M2|2|1|6|1|1|-|-2|o|LP|4
Universitario barbudo|M2|2|1|12|0|1|b|-1|u|LPB|3
Chaval con capucha|M2|3|0|1|3|1|h|-2|c|R|3
Repartidor en moto|M2|3|0|10|0|0|h|0|n|LR|2
Camarero joven|M2|2|1|15|3|0|-|-2|n|W|3
Informático|M2|1|2|3|1|1|b|2|o|L|2
Novio de paseo|M2|2|1|0|0|2|b|0|n|LPMB|3
Turista británico|M2|0|4|9|5|1|-|4|u|LMB|2
Turista alemán|M2|0|4|12|5|2|d|3|u|LPB|2
Turista americano|M2|1|2|11|5|1|h|5|u|LM|1
Erasmus italiano|M2|2|0|7|0|1|b|-1|u|LPB|2
Skater|M2|2|2|8|2|1|h|-3|c|PK|1
Gimnasio|M2|3|0|3|3|1|-|1|n|MK|1
Músico callejero|M2|2|1|6|6|2|hb|-1|n|LP|1
Mantero|M2|7|0|2|0|1|-|-2|h|LM|1
Vecino ucraniano|M2|0|3|2|0|0|-|0|n|R|1
Chaval del barrio|M2|3|0|9|1|1|-|-1|c|R|3
Vigilante de seguridad|M2|3|0|0|3|0|-|2|n|LM|1
Adolescente con móvil|F1|2|1|13|2|1|-|-3|o|LP|4
Adolescente de chándal|F1|3|0|3|3|1|s|-2|c|RP|3
Quinceañera|F1|2|2|8|1|1|-|-2|u|L|3
Chica gitana|F1|4|0|9|3|0|-|-1|n|RP|1
Adolescente futbolero|M1|3|0|11|3|1|-|-3|c|RPK|3
Adolescente con gorra|M1|2|1|1|1|1|h|-2|c|LP|4
Chaval tímido|M1|1|2|6|0|1|-|-4|h|R|2
Monaguillo crecido|M1|2|1|15|3|0|-|-1|n|P|1
Niña de abrigo rosa|F0|2|2|13|1|1|-|0|n|k|4
Niña con coletas|F0|3|0|9|2|1|-|-1|n|k|3
Niña rubia|F0|0|4|10|0|1|s|0|n|k|2
Niño de plumas azul|M0|2|1|11|0|1|-|0|n|k|4
Niño con gorro|M0|3|0|9|1|1|h|1|n|k|3
Niño pelirrojo|M0|0|5|12|1|1|-|-1|n|k|1
Niño futbolista|M0|4|0|14|3|1|-|0|n|k|2`.split('\n').map(l=>{const f=l.split('|'),fl=f[7];return{name:f[0],rig:f[1][0]==='F'?1:2,age:+f[1][1],skin:+f[2],hair:+f[3],top:+f[4],bot:+f[5],shoe:+f[6],lf:(fl.includes('h')?1:0)|(fl.includes('b')?2:0)|(fl.includes('s')?4:0)|(fl.includes('d')?8:0),build:+f[8]/5,kind:{n:'norm',o:'obliv',s:'shop',h:'hide',c:'climb',u:'cur'}[f[9]],pl:f[10],w:+f[11]}});
const TPI={};for(const t of TPL)for(const p of t.pl)for(const a of[t.age,9]){const k=p+a;(TPI[k]=TPI[k]||[]).push(t)}
function pickTpl(place,age){const a=TPI[place+age]||TPI[place+9]||TPI['L'+age]||TPL;return a[pick(a.map(t=>t.w))]}
function tplLook(t){const L=tplLook0(t),rb=bodyFor(t.rig,t.age);L.rb=rb;L.lf=0;L.s=rnd(.95,1.04)*(RSC[rb]||1)*(t.age===0?rnd(.88,1.08):t.age===4?.97:1);return L}
function tplLook0(t){const fem=t.rig===1,kid=t.age===0,j=Math.random();let skin=t.skin;if(j<.18&&skin>0)skin--;else if(j>.82&&skin<7)skin++;let top=t.top,bot=t.bot;if(Math.random()<.22)top=pick(kid?W_TOPK:W_TOP);if(Math.random()<.25)bot=pick(W_BOT);
  return{rig:t.rig,age:t.age,vis:/Turista|Erasmus/.test(t.name),role:t.pl==='W'?1:0,name:t.name,kind:t.kind,build:clamp(t.build+rnd(-.25,.25),-1,1),h1:top+rnd(.99),h2:bot+rnd(.99),la:skin+8*t.hair+64*(Math.random()<.7?t.shoe:pick(W_SHOE)),lf:fem?(t.age<=1&&Math.random()<.2?t.lf&~4:t.lf|4):t.lf&~1,s:(fem?rnd(.94,1.02):rnd(.92,.99))*(t.age===4?.97:1)*(kid?rnd(.56,.76):1)}}
const AGEW=[0,.145,.22,.41,.225],ZT_={1:TPL.filter(t=>t.rig===1&&t.age>0),2:TPL.filter(t=>t.rig===2&&t.age>0)};
function placeOf(n){const nm=nodeName[n]>=0?W.names[nodeName[n]]:'';return /Muelle|Farola|Mar[ií]timo|Levante|Puerto|Curas/.test(nm)?'M':/Plaza/.test(nm)?'P':/Parque|Alameda|Jard/.test(nm)?'K':nodeW[n]>=2?'L':'R'}
function mkLook(kid,rig){
  const r=Math.random(),age=kid?0:r<.145?1:r<.365?2:r<.775?3:4,vis=!kid&&age<4&&Math.random()<.1;if(rig===undefined)rig=Math.random()<.52?1:2;const fem=rig===1;
  const skin=pick(vis?W_SKINV:W_SKIN),hair=pick(vis?[.06,.14,.24,.2,.3,.04,.02,0]:age===4?[.03,.06,.05,.03,fem?.2:0,fem?.1:0,.33,.2]:age===3?[.22,.28,.14,.07,fem?.1:.02,fem?.04:0,.12,.03]:[.3,.34,.16,.09,fem?.08:.03,fem?.03:0,0,0]);
  let fl=0;if(fem){if(Math.random()<[.5,.6,.72,.88,.97][age])fl|=4}else{if(Math.random()<[0,.3,.42,.38,.2][age])fl|=2;if(Math.random()<[0,.03,.1,.3,.45][age])fl|=8;if(Math.random()<(age===4?.3:.12))fl|=1}
  let top=pick(kid?W_TOPK:W_TOP);if(age===4&&top>8&&top!==12)top=pick([.3,.2,.2,.1,.1,.1]);if(vis&&Math.random()<.5)top=[8,9,11,5,13,15][rnd(6)|0];
  const role=!kid&&age>1&&age<4?(Math.random()<.02?1:Math.random()<.012?2:0):0;let bot=pick(W_BOT);if(role===1){top=15;bot=3}else if(role===2){top=14;bot=7}   // a waiter, a street cleaner
  return{rig,age,vis,role,h1:top+rnd(.99),h2:bot+rnd(.99),la:skin+8*hair+64*pick(W_SHOE),lf:fl,s:(fem?rnd(.94,1.02):rnd(.92,.99))*(age===4?.97:1)*(kid?rnd(.56,.76):1)}}
function spawnPerson(x,z,n,kidOf,noKid,place){const L=tplLook(kidOf?pickTpl('k',0):pickTpl(place||placeOf(n),1+pick(AGEW.slice(1)))),rig=L.rig,v=rnd(.92,1.06),age=L.age;let kind=Math.random()<.75?L.kind:KNAME[pick(L.vis?W_KINDV:W_KIND[age])];if(kind==='obliv'&&rig===1)L.lf|=1;
  const q={x,z,yaw:rnd(6.28),cyc:rnd(1),rig,rb:L.rb,s:L.s,c0:v,c1:L.build,c2:0,tn:L.name,sv:0,wtr:null,wi:0,h1:L.h1,h2:L.h2,la:L.la,lf:L.lf,age,vis:L.vis,role:L.role,bagH:Math.random(),state:'calm',kind,node:n,prev:-1,tx:undefined,tz:0,lane:rnd(.3,2.6),
    v:0,sp:0,moving:0,walk:[1.2,1.45,1.38,1.28,.86][age]*rnd(.9,1.1),run:[4,5.4,5.1,4.4,2.9][age]*rnd(.9,1.1),alarm:0,calmT:0,seenT:99,ev:evtId,fear:0,stam:rnd(8,18),tired:0,fall:0,t:0,thX:x,thZ:z,thD:1e9,dk:'DB',
    wait:rnd(2,18),hands:Math.random()<.4,asked:false,bag:kind==='shop',phone:kind==='obliv'?1:0,pose:0,hidden:false,cl:0,up:0,pole:null,hold:0,safe:0,sx:0,sz:0,kid:false,guard:null,pal:false,seat:null,sitT:0,chat:null,face:undefined,
    stun:0,kx:0,kz:0,lx:x,lz:z,stk:0,looted:false,gone:false,gy:n>=0?NY[n]:undefined,_h:n>=0};
  if(kidOf){q.kid=true;q.guard=kidOf;q.kind='norm';q.bag=false;q.phone=0}
  if(!kidOf&&age>=1&&age<=3&&Math.random()<.12)q.fight=1;   // one in eight stands and fights
  people.push(q);
  if(!kidOf&&!noKid&&age>1&&age<4&&people.length<PMAX&&Math.random()<.36){spawnPerson(x+rnd(-.6,.6),z+rnd(-.6,.6),n,q);q.hasKid=1}   // a child of this adult
  return q}
function unseat(q){if(q.seat){if(q.seat.by===q)q.seat.by=null;q.seat=null}if(q.pose===2)q.pose=0}
function rmPerson(i){const q=people[i];q.gone=true;unseat(q);if(q.pole){q.pole.busy=false;q.pole=null}people[i]=people[people.length-1];people.pop()}
function findSpot(q){ // somewhere to crouch out of sight: behind a car, a bench, a table, or flat against a wall
  let best=null,bd=14*14;const c0=Math.floor((q.x-12+OX)/CS),c1=Math.floor((q.x+12+OX)/CS),r0=Math.floor((q.z-12+OZ)/CS),r1=Math.floor((q.z+12+OZ)/CS);
  for(let r=r0;r<=r1;r++)for(let c=c0;c<=c1;c++){if(c<0||r<0||c>=GW||r>=GH)continue;const a=pgrid[r*GW+c];if(!a)continue;
    for(const p of a){if(p.gone||p.r<.3||(p.own&&(p.own.dead||KIND[p.own.kind])))continue;let ax=p.x-q.thX,az=p.z-q.thZ;const al=Math.hypot(ax,az)||1,sx=p.x+ax/al*(p.r+.45),sz=p.z+az/al*(p.r+.45),e=(sx-q.x)**2+(sz-q.z)**2;
      if(e<bd&&!inBuilding(sx,sz)){bd=e;best=[sx,sz]}}}
  if(!best){let wd=9;for(let a=0;a<8;a++){const dx=Math.cos(a*.7854),dz=Math.sin(a*.7854),w=rayWalls(q.x,q.z,dx,dz,9);if(w<wd){wd=w;best=[q.x+dx*(w-.4),q.z+dz*(w-.4)]}}}
  if(!best)return false;q.sx=best[0];q.sz=best[1];return true}
function findPole(q){let best=null,bd=11*11;for(const t of tiles.values())if(t.state==='ready'&&t.poles)for(const p of t.poles){if(p.busy)continue;const e=(p.x-q.x)**2+(p.z-q.z)**2;if(e<bd&&(p.x-q.thX)**2+(p.z-q.thZ)**2>9){bd=e;best=p}}
  if(!best)return false;best.busy=true;q.pole=best;q.hold=rnd(22,45);q.safe=0;q.up=0;return true}
/* ---------- what people notice, and what they do about it ----------
   Nobody runs without a reason. Alarm builds from things a person can actually perceive: one of the infected in view (walls block sight, and it has to be
   close enough to see what it is), a scream, a gunshot, an explosion, other people running past. Low alarm: they stop and look. Higher: they walk away fast.
   Only when it peaks, or the thing is right on top of them, do they run, hide or climb. With nothing new to fear, alarm drains and they slow down again. */
const evts=[];let evtId=0;
function evt(x,z,R,lv,kind){evts.push({x,z,R,lv,kind,id:++evtId,t:.7})}
function react(q,d){unseat(q);q.pose=0;q.phone=0;q.node=-1;q.fear=rnd(7,14);q.seenT=0;q.chat=null;q.alarm=1.2;
  if(q.bag){q.bag=false;if(d<70)dropBag(q)}
  if((q.kind==='hide'||(q.age===4&&Math.random()<.45))&&findSpot(q))q.state='hide';else if(q.kind==='climb'&&findPole(q))q.state='climb';else q.state='panic';
  if(d<40)from(q.x,q.z,q.gy).scream(clamp(1-d/45,.2,.8)*(q.kid?1.3:1));evt(q.x,q.z,15,.3,'scream')}
function scare(q,x,z,d){q.thX=x;q.thZ=z;react(q,d)}
const turn=(q,vx,vz,k)=>{let dy=Math.atan2(vx,vz)-q.yaw;dy=Math.atan2(Math.sin(dy),Math.cos(dy));q.yaw+=dy*Math.min(1,k)};
function tileOf(x,z){return tiles.get(Math.floor((x+HX)/TS)+'_'+Math.floor((z+HZ)/TS))}
function walkTo(q,n){const px=NX[n]-q.x,pz=NZ[n]-q.z,l=Math.hypot(px,pz)||1,ln=q.lane*Math.min(1,.35+nodeW[n]*.2);let tx=NX[n]-pz/l*ln,tz=NZ[n]+px/l*ln;if(inBuilding(tx,tz)){tx=NX[n];tz=NZ[n]}if(TR&&onRoute(tx,tz,2.6)){const e=offRoad({x:tx,z:tz},q.x,q.z);tx=e.x;tz=e.z}q.node=n;q.tx=tx;q.tz=tz}   // keep to the right, like everybody else
function trySit(q){const t=tileOf(q.x,q.z);if(!t||t.state!=='ready'||!t.seats)return false;let b=null,bd=150;for(const s of t.seats){if(s.by)continue;const e=(s.x-q.x)**2+(s.z-q.z)**2;if(e<bd){bd=e;b=s}}
  if(!b)return false;b.by=q;q.seat=b;q.state='sit';q.pose=0;q.sitT=rnd(15,70);q.wait=14;return true}
// walk towards a point: ease up to speed, and steer round whoever is in the way (pass on the right, slow down behind someone slower)
// the climb ahead, as a fraction (.1: ten metres up in a hundred), and what it does to somebody on foot
const grade=(x,z,dx,dz,g)=>HG.d?(g!==undefined&&lvf(x,z)?surf(x+dx*1.5,z+dz*1.5,g)-surf(x-dx*1.5,z-dz*1.5,g):H(x+dx*1.5,z+dz*1.5)-H(x-dx*1.5,z-dz*1.5))/3:0,slow=g=>g>0?Math.max(.55,1-g*1.5):Math.min(1.1,1-g*.5);
function go(q,tx,tz,sp,dt,acc){let dx=tx-q.x,dz=tz-q.z;const l=Math.hypot(dx,dz);if(l<.05){q.v=0;return l}dx/=l;dz/=l;sp*=slow(grade(q.x,q.z,dx,dz,q.gy));let sx=0,sz=0,block=0;
  pG.near(q.x,q.z,1,o=>{if(o===q||o.cl>0)return;const ex=o.x-q.x,ez=o.z-q.z,e2=ex*ex+ez*ez;if(e2>3.3||e2<1e-4)return;const f=ex*dx+ez*dz;if(f<.05)return;
    const e=Math.sqrt(e2),lat=-ex*dz+ez*dx;if(Math.abs(lat)>.75)return;const w=1-e/1.82,sg=lat>.03?-1:1;sx+=-dz*sg*w;sz+=dx*sg*w;if(e<.9&&Math.abs(lat)<.42&&o.sp<q.v+.3)block=Math.max(block,w)},q.gy);
  if(sx||sz){dx+=sx*.9;dz+=sz*.9;const n=Math.hypot(dx,dz)||1;dx/=n;dz/=n}
  const want=sp*(1-.65*block);q.v+=clamp(want-q.v,-acc*2*dt,acc*dt);q.x+=dx*q.v*dt;q.z+=dz*q.v*dt;q.sp=q.v;q.moving=q.v>.12?1:0;q.cyc=(q.cyc+dt*Math.max(.2,q.v/((q.v>3.4?CLIP.HR:q.v>1.9?CLIP.HJ:q.age===4?CLIP.HO:CLIP.HW).dist*q.s)))%1;turn(q,dx,dz,dt*(sp>3?9:5));return l}
function fleeStep(q,zNear){if(q.node<0)q.node=nearestNode(q.x,q.z,false,q.gy);if(q.node<0)return false;
  if((NX[q.node]-q.x)**2+(NZ[q.node]-q.z)**2<6){let ax=q.x-q.thX,az=q.z-q.thZ;const al=Math.hypot(ax,az)||1;ax/=al;az/=al;let bs=-9,bn=q.node;
    for(const v of ADJ[q.node]){const ex=NX[v]-q.x,ez=NZ[v]-q.z,el=Math.hypot(ex,ez)||1,sc=(ex*ax+ez*az)/el+rnd(.6)-.5*Math.min(4,zNear(NX[v],NZ[v]))-(v===q.bad?1.5:0);if(sc>bs){bs=sc;bn=v}}q.node=bn}
  q.tx=NX[q.node];q.tz=NZ[q.node];return true}
/* Nobody wanders. Each walker has a plan: across town to a named place and perhaps back, or a circuit of three places near home.
   Routes follow the street graph and prefer the main streets; on arrival they linger, then set off for the next stop. */
let DEST=[];const goalF=new Map();
function dests(){if(!DEST.length)DEST=landmarks.map(l=>({n:nearestNode(l.x,l.z,false),name:l.name,x:l.x,z:l.z})).filter(d=>d.n>=0);return DEST}
function fieldTo(n){let f=goalF.get(n);if(f)return f;const N=NX.length,dist=new Float32Array(N).fill(1e9),nxt=new Int32Array(N).fill(-1),qu=[n];dist[n]=0;
  for(let h=0;h<qu.length;h++){const u=qu[h],du=dist[u];for(const v of ADJ[u]){const nd=du+Math.hypot(NX[v]-NX[u],NZ[v]-NZ[u])/(1+.3*Math.min(nodeW[v],4));if(nd<dist[v]-.01){dist[v]=nd;nxt[v]=u;qu.push(v)}}}
  f={dist,nxt,n};goalF.set(n,f);return f}
function mkPlan(q){const D=dests();if(!D.length){q.noplan=true;return}const near=D.map((d,i)=>[i,(d.x-q.x)**2+(d.z-q.z)**2]).sort((a,b)=>a[1]-b[1]),r=Math.random();
  if(r<.3){q.plan=near.slice(0,4).sort(()=>Math.random()-.5).slice(0,3).map(a=>a[0]);q.loop=true}
  else{const far=near.filter(a=>a[1]>150*150),pool=far.length?far:near;q.plan=[pool[rnd(Math.min(6,pool.length))|0][0]];if(r<.6)q.plan.push(near[rnd(Math.min(3,near.length))|0][0]);q.loop=false}
  q.pi=0;q.gf=fieldTo(D[q.plan[0]].n)}
function arrive(q){q.pi++;if(q.pi>=q.plan.length){if(q.loop)q.pi=0;else q.plan=null}q.gf=q.plan?fieldTo(dests()[q.plan[q.pi]].n):null;q.wait=rnd(5,18);q.face=undefined;if(Math.random()<.3)trySit(q);else if(Math.random()<.3&&!q.bag)q.phone=1}
function notice(q,d){
  const st=q.state;let bd=441,zb=null;zC.near(q.x,q.z,3,z=>{const e=(z.x-q.x)**2+(z.z-q.z)**2;if(e<bd){bd=e;zb=z}},q.gy);
  q.thD=zb?bd:1e9;let stim=0,saw=false;const deaf=q.kind==='obliv';
  if(zb){const e=Math.sqrt(bd),R=deaf?4.5:19;
    if(e<R&&q.pose!==1){const fwd=((zb.x-q.x)*Math.sin(q.yaw)+(zb.z-q.z)*Math.cos(q.yaw))/(e||1);
      if((fwd>-.3||e<4.5||q.alarm>.2)&&los(q.x,q.z,zb.x,zb.z,q.gy,zb.gy)){saw=true;stim=e<6.5?1.3:(1.45-e/R)*.15*(q.kind==='cur'?.4:1)*(zb.feed>0?1.7:1)}}
    if(saw||(e<15&&(st==='panic'||st==='wary'))){q.thX=zb.x;q.thZ=zb.z;q.seenT=0}}
  for(const e of evts){if(e.id<=q.ev)continue;const ex=e.x-q.x,ez=e.z-q.z,e2=ex*ex+ez*ez;if(e2>e.R*e.R)continue;let k=e.lv*(1-Math.sqrt(e2)/e.R)*(deaf?.3:1);
    if(e.kind==='scream')k=Math.max(0,Math.min(k,.8-q.alarm));if(k>.02){stim+=k;if(!saw){q.thX=e.x;q.thZ=e.z}}}
  q.ev=evtId;
  if(st!=='panic'&&!deaf){let run=0,rx=0,rz=0;pG.near(q.x,q.z,2,o=>{if(o.state==='panic'&&o.sp>3&&(o.x-q.x)**2+(o.z-q.z)**2<49){run++;rx=o.thX;rz=o.thZ}},q.gy);   // people running past: unsettling, and a stampede if there are enough of them
    if(run){const cap=run>=4&&(rx-q.x)**2+(rz-q.z)**2<900?1.2:.8;if(q.alarm<cap){   // a stampede only where the danger really is; further off, people just hurry along
      stim+=Math.min(.05+run*.035,cap-q.alarm);if(!saw){q.thX=rx;q.thZ=rz}}}}
  if(d<8&&P.aimK>.5&&q.alarm<.45&&!P.car){stim+=.09;if(!saw){q.thX=P.x;q.thZ=P.z}}   // somebody raising a gun in the street gets stared at
  if(stim>0){q.alarm=Math.min(1.5,q.alarm+stim);q.calmT=0}else q.alarm=Math.max(0,q.alarm-.016);
  if(st==='calm'||st==='sit'||st==='look'||st==='wary'){
    if(q.alarm>=1)react(q,d);
    else if(q.alarm>=.55){if(st!=='wary'){unseat(q);q.state='wary';q.node=-1;q.chat=null;if(q.kind!=='cur')q.phone=0}}
    else if(q.alarm>=.2){if(st==='calm'){q.state='look';q.chat=null;if(q.kind==='cur')q.phone=2}}
    else if(q.alarm<.05&&(st==='look'||st==='wary')){q.calmT+=.1;if(q.calmT>(st==='wary'?.5:.25)){q.state='calm';q.wait=rnd(.5,4);q.face=undefined;q.phone=deaf?1:0;q.calmT=0}}}
  if(q.moving&&st==='calm'){if((q.x-q.lx)**2+(q.z-q.lz)**2<.003){if(++q.stk>7){q.stk=0;q.lane*=.4;const n=nearestNode(q.x,q.z,true,q.gy);if(n>=0){q.node=n;q.tx=NX[n];q.tz=NZ[n]}}}else q.stk=0}
  if(st==='panic'&&q.sp>2.5)vaultCar(q,.55);   // a parked car in the way of somebody running for their life: over it
  if(q.moving&&(st==='panic'||st==='wary')&&!q.vl){if((q.x-q.lx)**2+(q.z-q.lz)**2<(st==='panic'?.012:.003)){if(++q.stk>=2)unstick(q)}else q.stk=0}
  if(st==='panic'&&q.thD<12&&!q.kid&&!(q.cor>0)&&!q.vl&&(q.tired>0||q.stk>0||(q.thD<4&&Math.random()<.5))){q.cor=rnd(4,7);q.stk=0}   // caught with nowhere to go: turn and fight
  q.lx=q.x;q.lz=q.z;
}
function alertNear(x,z,R,t,quiet){if(t>=12)hear(x,z,R);const R2=R*R;for(const zb of zombies){if(zb.dead)continue;const d2=(zb.x-x)**2+(zb.z-z)**2;if(d2<R2&&zb.alert<t)zb.alert=t*(1-.5*d2/R2)}
  if(!quiet)evt(x,z,R*.6,t>=40?2.2:t>=30?1:.3,'bang')}
function hurtZ(z,d,nx,nz,kb,head,at){   // at: the point a bullet went in, if it was a bullet
  if(z.dead)return;z.hp-=d;z.kx+=nx*kb/z.s;z.kz+=nz*kb/z.s;z.alert=Math.max(z.alert,30);z.hit=.3;if(at)gore(at.x,at.y,at.z,nx,nz,head?14:8);else burst(z.x,(head?1.65:1.3)*z.s,z.z,head?12:6,0,2,2.4,.6);
  if(z.hp<=0){z.dead=true;z.gone=24;kills++;z.kx*=.45;z.kz*=.45;   // it drops away from the shot: mostly onto its back, sometimes spinning onto its side, sometimes pitching forward
    if(z.rise>.05&&(z.dk!=='DB'||z.rise>.5)){z.fall=z.dk==='DB'?1:clamp(z.rise,0,1);z.rise=0}else{z.rise=0;const r=Math.random();z.fall=0;z.dk=r<.55?'DB':r<.8?'DS':'DF';z.yaw=z.dk==='DF'?Math.atan2(nx,nz):Math.atan2(-nx,-nz)}decal(z.x+nx*.6,z.z+nz*.6,rnd(.45,.9),0x3a0404);burst(z.x,1.3,z.z,10,0,2.6,3.2,.8);hitHead=hitHead||!!head;hitT=.22}
}
// a blow or a shot from somebody else: it does not count as yours
function npcHurt(z,d,nx,nz,kb,head,at){const k=kills,t=hitT,h=hitHead;hurtZ(z,d,nx,nz,kb,head,at);kills=k;hitT=t;hitHead=h}
/* blows: startAt() picks a move, tickAt() says when it connects. The one who throws it then checks whether the target is still in reach */
const ATK={PJ:.4,PC:.48,PH:.54,PK:.66,ZL1:.7,ZR1:.7,ZB1:.8},FISTS=['PJ','PC','PJ','PH','PK','PC'],CLAWS=['ZL1','ZR1','ZB1','ZR1','ZL1'],HITF=.42;
function startAt(e,L,max){const k=L[rnd(L.length)|0];e.at={k,t:0,d:Math.min(ATK[k],max||9),hit:false}}
function tickAt(e,dt){const a=e.at;a.t+=dt/a.d;const c=!a.hit&&a.t>=HITF;if(c)a.hit=true;if(a.t>=1)e.at=null;return c}
function hurtP(d){if(state!=='play')return;P.hp-=d;P.hurtT=1;sfx.hurt();shake=Math.max(shake,.1);if(P.hp<=0){P.hp=0;gameOver()}}
function explode(x,z,R,dmg,o={}){const lv=e=>sameLv(o,e);
  from(x,z).boom();shake=Math.max(shake,clamp(.5-Math.hypot(x-P.x,z-P.z)/60,0,.45));alertNear(x,z,170,40);
  const b=booms.find(b=>b.t>=1)||booms[0];b.t=0;b.r=R;b.m.position.set(x,1+(o.yo===undefined?o.top?TOP:o.dy||0:o.yo),z);b.m.visible=true;flashL.position.set(x,3,z);flashL.intensity=2500;
  tempLights.push({x,z,r:26,c:[255,150,60],stamp:-1,fan:null,life:1.2,life0:1.2});tempLights.push({x,z,r:12,c:[255,120,40],stamp:-1,fan:null,life:9,life0:9,a:.6});
  burst(x,1,z,70,2,9,9,1.1);burst(x,1.5,z,36,3,3,5,2.8);burst(x,.6,z,30,1,12,8,.8);decal(x,z,R*.45,0x050505);
  for(const zb of zombies){if(zb.dead||!lv(zb))continue;const d=Math.hypot(zb.x-x,zb.z-z);if(d<R)hurtZ(zb,dmg*(1-d/R*.7),(zb.x-x)/(d||1),(zb.z-z)/(d||1),6)}
  for(const q of people){if(q.state==='dead'||!lv(q))continue;const d=Math.hypot(q.x-x,q.z-z);if(d<R*.7){unseat(q);q.pose=0;q.cl=0;q.state='dead';q.t=1e9;q.fall=0;q.noTurn=true;q.dk=Math.random()<.6?'DB':'DS';q.yaw=Math.atan2(x-q.x,z-q.z)}}
  const dp=Math.hypot(P.x-x,P.z-z);if(dp<R&&lv(P))hurtP(70*(1-dp/R));
  for(const p of props){if(p.gone||!p.own||!lv(p))continue;const q=p.own;if(q.dead||q.gone)continue;const d=Math.hypot(p.x-x,p.z-z);if(d<R+1&&d>.01)setTimeout(()=>damageProp(q,90),120+rnd(220))}
}
const zeroM=new THREE.Matrix4().makeScale(0,0,0),blackC=new THREE.Color(0x070707);
function damageProp(o,d){
  if(o.dead||o.gone)return;o.hp-=d;if(o.hp>0)return;if(o.kind==='pane'){breakPane(o);return}
  if(KIND[o.kind]){if(o===P.carry)P.carry=null;wakeAbove(o);rmLoose(o);if(o.kind==='gas')explode(o.x,o.z,7.5,300,o);else{burst(o.x,o.y+.25,o.z,12,3,1.6,1.6,.5);from(o.x,o.z,o.gy)[o.kind==='bin'?'sheet':'crack']()}}
  else{if(P.car===o)exitCar();o.dead=true;o.off=true;o.burn=9;if(o.bus)o.lit.visible=o.sign.visible=o.riders.visible=false;carBurn(o);LM.dirty=true;explode(o.x,o.z,9,340,o)}
}
/* ---------- things you can carry: one list for everything loose, drawn as one instanced mesh per kind ----------
   h height, r radius, hp, v throwing speed, slow walking with it, dmg to a body it hits, heavy knocks people over, lie: thrown, it ends up on its side and is this high */
const KIND={gas:{n:'gas bottle',h:.66,r:.17,hp:20,v:8.5,slow:.7,dmg:45,heavy:1,lie:.31,b:.28,max:450},crate:{n:'crate',h:.4,r:.34,hp:80,v:9.5,slow:.8,dmg:35,heavy:1,b:.12,max:420},
  fruit:{n:'fruit crate',h:.3,r:.32,hp:45,v:11,slow:.92,dmg:20,heavy:1,b:.2,max:420},card:{n:'box',h:.38,r:.3,hp:20,v:11,slow:.95,dmg:8,b:.08,max:420},
  chair:{n:'chair',h:.88,r:.26,hp:50,v:10,slow:.9,dmg:28,heavy:1,lie:.45,b:.2,max:60},bin:{n:'bin',h:.9,r:.27,hp:90,v:7.5,slow:.72,dmg:40,heavy:1,lie:.5,b:.2,max:60},glass:{n:'bottle',h:.2,r:.05,hp:1,v:17,slow:1,dmg:12,b:0,max:12}};
const LOOSE=[],FLY=[],_lm=new THREE.Matrix4(),_lq=new THREE.Quaternion(),_le=new THREE.Euler(0,0,0,'YXZ'),_lp=new THREE.Vector3(),_ls=new THREE.Vector3(1,1,1),_lt=new THREE.Matrix4();
function buildLoose(){const wd=[.34,.22,.12],wd2=[.27,.17,.09],pl=[[.05,.22,.1],[.5,.06,.04],[.04,.12,.34]][1],cd=[.42,.29,.17],P={crate:[],fruit:[],card:[]},B=(k,x,y,z,sx,sy,sz,c)=>P[k].push([UBOX,TM(x,y,z,0,sx,sy,sz),c]);
  B('crate',0,.03,0,.58,.03,.44,wd2);for(const y of[.08,.2,.32]){for(const s of[-1,1]){B('crate',0,y,s*.225,.6,.095,.02,wd);B('crate',s*.295,y,0,.02,.095,.43,wd)}}for(const a of[-1,1])for(const b of[-1,1])B('crate',a*.27,.2,b*.2,.045,.38,.045,wd2);B('crate',0,.385,0,.6,.02,.46,wd);
  B('fruit',0,.02,0,.54,.03,.36,pl);for(const y of[.07,.16,.25])for(const s of[-1,1]){B('fruit',0,y,s*.185,.56,.05,.018,pl);B('fruit',s*.275,y,0,.018,.05,.36,pl)}for(const a of[-1,1])for(const b of[-1,1])B('fruit',a*.265,.15,b*.175,.03,.3,.03,pl);
  for(let i=0;i<15;i++)P.fruit.push([GEO.sph,TM((i%5-2)*.1,.2+hash(i)*.03,(Math.floor(i/5)-1)*.11,0,.62/.5,.62/.5,.62/.5),[.75,.3,.03]]);
  B('card',0,.19,0,.5,.38,.4,cd);B('card',0,.382,0,.505,.006,.07,[.55,.45,.3]);B('card',0,.19,.201,.16,.1,.004,[.7,.68,.62]);
  const gs={gas:gasGeo,crate:toGeo(mergeGeo(P.crate)),fruit:toGeo(mergeGeo(P.fruit)),card:toGeo(mergeGeo(P.card)),chair:toGeo(mergeGeo(chairParts)),bin:toGeo(mergeGeo(binParts)),glass:toGeo(mergeGeo([[GEO.bottle,TM(0,.1,0),[.04,.18,.07]]]))};
  for(const k in KIND){const K=KIND[k],m=new THREE.InstancedMesh(gs[k],furnMatI,K.max);m.count=0;m.frustumCulled=false;m.castShadow=m.receiveShadow=true;m.userData.sd=1;m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);scene.add(m);K.m=m;K.L=[]}}
function setLoose(L){const K=KIND[L.kind],c=mix(K.h/2,(K.lie||K.h)/2,Math.abs(Math.sin(L.rx)));_lp.set(L.x,L.y+c+(L.yo||0),L.z);_le.set(L.rx,L.yaw,0);_lm.compose(_lp,_lq.setFromEuler(_le),_ls).multiply(_lt.makeTranslation(0,-K.h/2,0));K.m.setMatrixAt(L.idx,_lm);K.m.instanceMatrix.needsUpdate=true}
function mkLoose(kind,x,y,z,yaw){const K=KIND[kind];if(K.L.length>=K.max)return null;const L={kind,x,y,z,yaw,rx:0,vx:0,vy:0,vz:0,hp:K.hp,idx:K.L.length,prop:null,tile:null,gone:false,lie:false,hits:0,t:0};K.L.push(L);K.m.count=K.L.length;LOOSE.push(L);setLoose(L);return L}
function unprop(L){if(!L.prop)return;L.prop.gone=true;const i=props.indexOf(L.prop);if(i>=0){props[i]=props[props.length-1];props.pop()}L.prop=null}
function rmLoose(L){if(L.gone)return;L.gone=true;unprop(L);const K=KIND[L.kind],e=K.L.pop();if(e!==L){K.L[L.idx]=e;e.idx=L.idx;setLoose(e)}K.m.count=K.L.length;LOOSE.splice(LOOSE.indexOf(L),1);const f=FLY.indexOf(L);if(f>=0)FLY.splice(f,1)}
// standing still it is an obstacle like any other; in the air it can only be shot
function settle(L){const K=KIND[L.kind],hh=L.lie?K.lie:K.h;unprop(L);L.vx=L.vy=L.vz=0;L.hits=0;L.prop={x:L.x,z:L.z,r:K.r,y:L.y,hh,top:L.y+hh,hit:Math.max(.3,K.r),own:L,gone:false,tile:null,gy:lvf(L.x,L.z)?relevel(L).gy:undefined};addProp(L.prop);setLoose(L)}
function launch(L){unprop(L);L.tile=null;L.t=0;const K=KIND[L.kind];L.prop={x:L.x,z:L.z,r:K.r,y:L.y,hh:K.h,hit:Math.max(.3,K.r),own:L,gone:false,tile:null};props.push(L.prop);if(!FLY.includes(L))FLY.push(L)}
function wakeAbove(o){for(const L of LOOSE.slice())if(L!==o&&L!==P.carry&&L.y>o.y+.05&&(L.x-o.x)**2+(L.z-o.z)**2<.12&&!FLY.includes(L))launch(L)}
function tileItem(t,kind,x,y,z,yaw){const L=mkLoose(kind,x,y,z,yaw);if(L){settle(L);L.tile=t}return L}
function take(L){if(P.carry||L.gone)return;wakeAbove(L);unprop(L);const f=FLY.indexOf(L);if(f>=0)FLY.splice(f,1);L.tile=null;L.lie=false;L.rx=0;P.carry=L;P.rel=0;noise(.05,600,.12)}
// a chair or a bin is part of the street's merged mesh: sink those vertices and put a loose one in its place
function takeFixed(m){if(m.gone||P.carry)return;const L=mkLoose(m.kind,m.x,0,m.z,m.yaw);if(!L)return;m.gone=true;if(m.prop)m.prop.gone=true;if(m.seat){const t=tileOf(m.x,m.z),i=t&&t.seats?t.seats.indexOf(m.seat):-1;if(i>=0)t.seats.splice(i,1)}
  const a=m.mesh.geometry.attributes.position;for(let i=m.v0;i<m.v0+m.vn;i++)a.array[i*3+1]=-90;a.addUpdateRange(m.v0*3,m.vn*3);a.needsUpdate=true;take(L)}
function handPos(L){const s=Math.sin(P.by),c=Math.cos(P.by),K=KIND[L.kind];L.x=P.x+s*.43;L.z=P.z+c*.43;L.y=P.y+1.06-P.crK*.5-K.h*.45;L.yaw=P.by;L.gy=P.gy;L.dy=P.dy;L.yo=P.yo}
function putDown(){const L=P.carry;if(!L)return;P.carry=null;const s=Math.sin(P.yaw),c=Math.cos(P.yaw),d=Math.max(.15,Math.min(.85,rayWalls(P.x,P.z,s,c,1.3,P.gy)-KIND[L.kind].r-.05));L.x=P.x+s*d;L.z=P.z+c*d;L.yaw=P.yaw;L.y=0;L.gy=P.gy;L._h=true;relevel(L);
  for(const o of LOOSE)if(o!==L&&o.prop&&o.prop.top&&o.prop.top<1.3&&!o.lie&&(o.x-L.x)**2+(o.z-L.z)**2<.16&&o.prop.top>L.y){L.y=o.prop.top;L.x=o.x;L.z=o.z}   // onto the stack
  L.y+=.04;launch(L);noise(.06,500,.16)}
function toss(L,up){const K=KIND[L.kind],s=Math.sin(P.yaw),c=Math.cos(P.yaw),d=Math.min(.55,Math.max(0,rayWalls(P.x,P.z,s,c,.9,P.gy)-.3));L.x=P.x+s*d;L.z=P.z+c*d;L.y=P.y+1.25-P.crK*.5;L.yaw=P.yaw;P.by=P.yaw;L.gy=P.gy;L._h=true;relevel(L);launch(L);
  L.vx=CAMS.fx*K.v;L.vz=CAMS.fz*K.v;L.vy=CAMS.fy*K.v+up;L.lie=!!K.lie;L.own=true;P.mcd=.4;P.melee=.2;P.thr=true;sfx.swing()}
function throwIt(){const L=P.carry;if(!L||P.vl)return;P.carry=null;P.st=Math.max(0,P.st-(KIND[L.kind].slow<.85?12:5));toss(L,2.6)}
function shatter(L){from(L.x,L.z,L.gy).glass();burst(L.x,L.y+.2,L.z,16,1,3.5,2.5,.5);evt(L.x,L.z,12,.3,'bang');lure(L.x,L.z,36,10);rmLoose(L)}
// what it runs into on the way
function strike(L){const K=KIND[L.kind],sp=Math.hypot(L.vx,L.vz);if(sp<3.2||L.hits>=3||!L.own)return;const ux=L.vx/sp,uz=L.vz/sp,R=(K.r+.34)**2;
  for(const z of zombies){if(z.dead||z.rise>0||z===L.last||!sameLv(z,L)||L.y>1.9*z.s||(z.x-L.x)**2+(z.z-L.z)**2>R)continue;hurtZ(z,K.dmg*sp/K.v,ux,uz,K.heavy?3.5:1.5,false);sfx.chop();hitT=Math.max(hitT,.12);if(K.heavy&&!z.dead){z.rise=1;z.dk='DB';z.at=null;z.yaw=Math.atan2(-ux,-uz)}L.last=z;L.hits++;L.vx*=.55;L.vz*=.55;if(L.kind==='glass'){shatter(L);return}break}
  for(const q of people){if(q.state==='dead'||q.state==='held'||q===L.last||!sameLv(q,L)||q.cl>0||L.y>1.8||(q.x-L.x)**2+(q.z-L.z)**2>R)continue;L.last=q;L.hits++;L.vx*=.4;L.vz*=.4;unseat(q);q.pose=0;q.hidden=false;q.phone=0;q.chat=null;if(q.bag){q.bag=false;dropBag(q)}if(!q.cop){q.state='stun';q.stun=1.5;q.kx=ux*3.5;q.kz=uz*3.5;q.rage=!q.kid&&q.age!==4&&(q.fight||Math.random()<.45);P.rep--}from(q.x,q.z,q.gy).scream(1);evt(q.x,q.z,14,.5,'scream');if(L.kind==='glass'){shatter(L);return}break}}
let fireT=0;
function updLoose(dt){if(P.carry){handPos(P.carry);setLoose(P.carry)}
  for(let i=FLY.length-1;i>=0;i--){const L=FLY[i],K=KIND[L.kind];if(!L)continue;L.t+=dt;L.vy-=12.5*dt;const y0=L.y;L.x+=L.vx*dt;L.z+=L.vz*dt;L.y+=L.vy*dt;const sp=Math.hypot(L.vx,L.vz);
    relevel(L);const e={x:L.x,z:L.z,gy:L.gy};collide(e,K.r,Math.max(.06,L.y));const nx=e.x-L.x,nz=e.z-L.z,nl=Math.hypot(nx,nz);
    if(nl>1e-4){L.x=e.x;L.z=e.z;const d=(L.vx*nx+L.vz*nz)/nl;if(d<0){L.vx-=1.35*d*nx/nl;L.vz-=1.35*d*nz/nl;if(d<-2){if(L.kind==='glass'){shatter(L);continue}thud(L,-d)}}}
    strike(L);if(L.gone)continue;
    const f=floorAt(L.x,L.z,Math.max(y0,L.y)+.02);let down=false,steep=false;
    if(L.y<=f&&L.vy<=0){L.y=f;if(L.kind==='glass'){shatter(L);continue}if(L.vy<-1.6){thud(L,-L.vy);L.vy*=-K.b;L.vx*=.62;L.vz*=.62}else{L.vy=0;down=true}}
    if(down){const S=(x,z)=>lvf(x,z)?surf(x,z,L.gy):H(x,z),gx=f>.05?0:(S(L.x+.8,L.z)-S(L.x-.8,L.z))/1.6,gz=f>.05?0:(S(L.x,L.z+.8)-S(L.x,L.z-.8))/1.6,gr=Math.hypot(gx,gz),round=L.lie&&(L.kind==='gas'||L.kind==='bin'),lim=round?.06:.2;steep=gr>lim;
      // round things lying on a slope roll down it and gather speed; boxes slide, where it is steep enough
      if(steep){const k=9.8*(round?.6:.5)*(1-lim/gr*.7);L.vx-=gx*k*dt;L.vz-=gz*k*dt;if(round&&sp>.4){let w=Math.atan2(L.vx,L.vz)+Math.PI/2-L.yaw;w=Math.atan2(Math.sin(2*w),Math.cos(2*w))/2;L.yaw+=w*Math.min(1,dt*6)}if(sp>4&&L.hits>1)L.hits=1;if(sp>3.5)L.last=null;if(sp>1.5&&(L.nt=(L.nt||0)-dt)<0){L.nt=rnd(.22,.5);snd(L.kind==='gas'?'clank':L.kind==='bin'?'sheet':'wood',{v:Math.min(.3,.04*sp),x:L.x,z:L.z,g:L.gy,far:12,r:[.9,1.2]})}}
      const roll=round?(steep?.14:1.1):steep?2:5;L.vx*=Math.exp(-roll*dt);L.vz*=Math.exp(-roll*dt);const g=L.lie?Math.PI/2+Math.round((L.rx-Math.PI/2)/Math.PI)*Math.PI:Math.round(L.rx/6.2832)*6.2832;L.rx+=(g-L.rx)*Math.min(1,dt*11);
      if((sp<.35&&!steep&&Math.abs(g-L.rx)<.04)||L.t>(steep?60:12)){L.rx=L.lie?Math.PI/2:0;FLY.splice(i,1);settle(L);continue}}
    else if(L.own)L.rx+=dt*(2+sp*.55);
    L.prop.x=L.x;L.prop.z=L.z;L.prop.y=L.y;setLoose(L)}
  fireT-=dt;if(fireT<=0){fireT=.5;for(const t of tiles.values())if(t.state==='ready'&&t.cars)for(const c of t.cars)if(c.burn>0)for(const L of KIND.gas.L)if(L!==P.carry&&!L.gone&&(L.x-c.x)**2+(L.z-c.z)**2<12)setTimeout(()=>damageProp(L,8),rnd(300));   // a bottle left by a burning car goes off after a second or two
    let n=0;for(const L of LOOSE)if(!L.tile)n++;for(let i=0;n>40&&i<LOOSE.length;i++){const L=LOOSE[i];if(!L.tile&&L!==P.carry&&(L.x-P.x)**2+(L.z-P.z)**2>900){rmLoose(L);i--;n--}}}}
function thud(L,v){const k=clamp(v/8,.2,1),n=L.kind==='gas'?'clank':L.kind==='bin'?'sheet':L.kind==='card'?'thump':'wood';if(!snd(n,{v:.6*k,x:L.x,z:L.z,g:L.gy,far:12,r:L.kind==='gas'?[.7,.85]:[.9,1.1]}))noise(.08,900,.4*k*clamp(1.2-Math.hypot(L.x-P.x,L.z-P.z)/40,0,1));if(v>3&&L.own){evt(L.x,L.z,10,.25,'bang');lure(L.x,L.z,KIND[L.kind].heavy?16:8,5)}}
// the infected hammer at whatever bars the way until it gives
function batter(z){const x=z.x+Math.sin(z.yaw)*.45,zz=z.z+Math.cos(z.yaw)*.45,a=pgrid[Math.floor((zz+OZ)/CS)*GW+Math.floor((x+OX)/CS)];if(a)for(const p of a){if(p.gone||!p.own||!KIND[p.own.kind]||p.own.kind==='gas'||p.y>.1||(p.x-x)**2+(p.z-zz)**2>(p.r+.25)**2)continue;if(!z.at){startAt(z,CLAWS);z.at.show=true}if(p.own.hp>13)snd('wood',{v:.4,x:z.x,z:z.z,g:z.gy});damageProp(p.own,13);return}}
function clearLoose(){P.carry=null;while(LOOSE.length)rmLoose(LOOSE[LOOSE.length-1])}
function spawnPickup(type,n){
  const e={x:NX[n]+rnd(-1.5,1.5),z:NZ[n]+rnd(-1.5,1.5),gy:NY[n]};collide(e,.5);const ammo=type==='ammo',g=new THREE.Group();
  const box=new THREE.Mesh(new THREE.BoxGeometry(.46,.3,.32),lit(new THREE.MeshStandardMaterial({color:ammo?0x3d5626:0xe8e8e8,roughness:.6,metalness:ammo?.4:0})));box.castShadow=true;g.add(box);
  if(!ammo){const c=new THREE.Mesh(new THREE.BoxGeometry(.48,.09,.09),new THREE.MeshBasicMaterial({color:0xb01414}));const c2=c.clone();c2.scale.set(.19,3,1);g.add(c,c2);c.position.z=c2.position.z=.13}
  const beam=new THREE.Mesh(new THREE.CylinderGeometry(.04,.04,6,5,1,true),new THREE.MeshBasicMaterial({color:ammo?new THREE.Color(.6,1.6,.4):new THREE.Color(1.5,1.5,1.5),transparent:true,opacity:.22,blending:THREE.AdditiveBlending,depthWrite:false}));beam.position.y=3;g.add(beam);
  g.position.set(e.x,.16+NY[n]-H(e.x,e.z),e.z);g.rotation.y=rnd(6);scene.add(g);pickups.push({type,x:e.x,z:e.z,g,gy:NY[n]});
}
// news about supplies: green, under the street name at the top left
function supply(t){const e=$('sup');e.textContent=t;e.classList.remove('off');clearTimeout(supply.t);supply.t=setTimeout(()=>e.classList.add('off'),5000)}
function newDrop(){
  if(drop)scene.remove(drop.g);
  const ok=landmarks.filter(l=>{const d=Math.hypot(l.x-P.x,l.z-P.z);return d>140&&d<520}),pool=ok.length?ok:landmarks,L=pool[rnd(pool.length)|0];
  const g=new THREE.Group(),crate=new THREE.Mesh(new THREE.BoxGeometry(1.3,1,1.3),lit(new THREE.MeshStandardMaterial({color:0x4b5a3a,roughness:.7,metalness:.3})));crate.position.y=.5;crate.castShadow=true;
  const beam=new THREE.Mesh(new THREE.CylinderGeometry(.5,.5,160,8,1,true),new THREE.MeshBasicMaterial({color:new THREE.Color(.5,2.4,.7),transparent:true,opacity:.22,blending:THREE.AdditiveBlending,depthWrite:false,side:THREE.DoubleSide,forceSinglePass:true,fog:false}));beam.position.y=80;
  g.add(crate,beam);g.position.set(L.x,onHill(L.x,L.z),L.z);scene.add(g);drop={x:L.x,z:L.z,g,name:L.name};supply('Supply drop: '+L.name);
}

/* ---------- using the street: bins, shutters, benches, lamp posts, cars, other people ---------- */
/* The half circle of actions. Five fixed places, each with its own key, and a key always means the same sort of thing, so the hand learns it:
   T take it with you · X hold somebody · E the plain use · G by force: shove, throw, sound the horn · Space or R what your own state asks for.
   scanUse picks the one thing you are facing and puts everything it lets you do in USE.acts; its name goes in USE.name. */
const USE={tgt:null,push:null,acts:[],name:''},SLOT={KeyT:0,KeyX:1,KeyE:2,KeyG:3};
const TIP={};   // how-to hints already given
const cap=s=>s[0].toUpperCase()+s.slice(1),me=(k,label,o)=>({k,label,o,hold:0,x:P.x,z:P.z,reach:9});
function heal(n,msg){P.hp=Math.min(100,P.hp+n);const m=/(\d+) rounds/.exec(msg);toast(ICO.heart+' +'+n+(m?' &nbsp; '+ICO.fire+' +'+m[1]:''),2000);sfx.pick()}
// the far side of a car you stand beside, if there is room to land there
function overCar(c){if(!feet()||P.cr||P.tired||P.st<10||P.host||P.y>floorAt(P.x,P.z,P.y)+.02)return null;const sa=Math.sin(c.a),ca=Math.cos(c.a),lx=(P.x-c.x)*ca-(P.z-c.z)*sa,q={x:P.x,z:P.z,gy:P.gy,tx:P.x-ca*lx*2,tz:P.z+sa*lx*2};return vaultCar(q,.35)?q:null}
function scanUse(){
  const A=USE.acts=[null,null,null,null,null];USE.push=null;USE.name='';if(P.vl||P.dn>0)return null;
  const zNear=R=>zombies.some(z=>!z.dead&&!(z.rise>0)&&(z.x-P.x)**2+(z.z-P.z)**2<R*R);
  if(P.sc){USE.name='Scooter';A[2]=me('off','Get off')}
  else if(P.carry){USE.name=cap(KIND[P.carry.kind].n);A[2]=me('put','Put down');A[3]=me('push','Throw')}
  else if(P.car){USE.name=cap(CARS[P.car.type].name);A[2]=me('out','Get out');A[3]=me('horn','Horn')}
  else if(P.cl>0){USE.name=P.pole&&P.pole.n||'';A[2]=me('down','Drop down')}
  else if(P.sit){USE.name=P.sit.terr?'Chair':'Bench';A[2]=me('up','Stand up')}
  else if(P.host){USE.name='Your shield';A[2]=me('free','Let go',P.host);if(zNear(8))A[3]=me('throw','Shove at them',P.host)}
  else scanNear(A,zNear);
  if(!A[3]&&P.bottles>0&&!P.sc&&!P.car&&!(P.cl>0))A[3]=me('push','Throw bottle');
  const W0=WEAP[P.w];if(!A[4]&&feet()&&!P.host&&!P.carry&&P.rel<=0&&P.ammo>=W0.cost&&P.mags[P.w]<=W0.mag*.3)A[4]=me('reload','Reload');
  return A[2]}
function scanNear(A,zNear){
  const fx=Math.sin(P.yaw),fz=Math.cos(P.yaw),C=[];let pb=1e9,zn=-1;const zN=()=>zn<0?(zn=zNear(22.4)?1:0):zn;
  // g is the thing itself, o what the action works on: a chair and the seat on it are one thing
  const tryT=(g,name,o,k,slot,x,z,reach,label,hold,bias)=>{if(o&&o.gy!==undefined&&!sameLv(o,P))return;const dx=x-P.x,dz=z-P.z,d=Math.hypot(dx,dz);if(d>reach)return;const f=d>.5?(dx*fx+dz*fz)/d:1;if(f<.1)return;C.push({g,name,s:d-(bias||0)-f*.5,slot,k,o,label,hold:hold||0,x,z,reach})};
  for(const q of people){const e=(q.x-P.x)**2+(q.z-P.z)**2;if(e>4||!sameLv(q,P))continue;
    if(q.state==='dead'){if(!q.looted&&!q.noTurn)tryT(q,'Body',q,'body',2,q.x,q.z,1.6,'Search',1.3);continue}
    if(q.cl>0||q.state==='stun'||q.state==='held'||q.vl)continue;const n=q.cop?'Police officer':q.kid?'Child':q.state==='follow'?'With you':'Passer-by';
    if(!q.kid&&!q.cop&&q.pose!==2&&zN())tryT(q,n,q,'grab',1,q.x,q.z,1.7,'Use as shield',0,.5);
    if(q.state!=='follow'){const f=((q.x-P.x)*fx+(q.z-P.z)*fz)/(Math.sqrt(e)||1);if(e<3.2&&f>.3&&e<pb){pb=e;USE.push=q;USE.name=n}}
    if(q.bag)tryT(q,n,q,'snatch',0,q.x,q.z,1.8,'Take shopping',0,.3);if(!q.kid&&!q.asked&&q.state!=='follow'&&q.pose!==1)tryT(q,n,q,'ask',2,q.x,q.z,1.9,'Ask along',0,.3)}
  const tree=p=>{if(!p.busy)tryT(p,p.n,p,'pole',2,p.x,p.z,1.1+p.r,'Climb',0,-.1)};
  for(const k of new Set([tkey(P.x-2,P.z-2),tkey(P.x+2,P.z-2),tkey(P.x-2,P.z+2),tkey(P.x+2,P.z+2)]))for(const p of TREES.get(k)||[])tree(p);
  for(const t of tiles.values()){if(t.state!=='ready'||tileDist(t)>4)continue;
    for(const o of t.ix){if(o.k==='bin'){if(o.mv&&o.mv.gone)continue;if(!o.done)tryT(o,'Bin',o,'bin',2,o.x,o.z,1.5,'Search',1.6);if(o.mv)tryT(o,'Bin',o.mv,'lift',0,o.x,o.z,1.5,'Pick up')}
      else if(o.done)continue;
      else if(o.k==='shop')tryT(o,o.word?cap(o.word.toLowerCase()):o.shut?'Closed shop':'Shop',o,'shop',2,o.x,o.z,o.big?4.5:1.45,o.shut?'Force open':'Search',o.shut?3.6:1.5,-.35);
      else tryT(o,'Chestnut stall',o,'stall',2,o.x,o.z,1.8,'Take some',.8)}
    for(const s of t.seats)if(!s.by){const g=s.mv||s,n=s.terr?'Chair':'Bench';tryT(g,n,s,'sit',2,s.x,s.z,1.4,'Sit down',0,-.1);if(s.mv&&!s.mv.gone)tryT(g,n,s.mv,'lift',0,s.x,s.z,1.4,'Pick up',0,-.1)}
    for(const m of t.mv)if(m.fall&&!m.gone)tryT(m,'Chair',m,'lift',0,m.x,m.z,1.4,'Pick up',0,.3);
    for(const p of t.poles)if(!p.busy){p.n=p.h>2?'Lamp post':'Traffic light';tryT(p,p.n,p,'pole',2,p.x,p.z,1.25,'Climb',0,-.1)}
    for(const p of t.trees)tree(p);
    for(const c of t.cars)if(!c.dead){const b=c.bus?busNear(c):[c.x,c.z];tryT(c,cap(CARS[c.type].name),c,'car',2,b[0],b[1],c.bus?2.7:CARS[c.type].L/2+.7,'Drive',.6,-.7)}}
  for(const B of BUSES)if(B.v<1){const b=busNear(B.c);tryT(B.c,'Bus',B.c,'car',2,b[0],b[1],2.7,'Drive',.6,-.7)}   // one still on its line, standing at a stop
  for(const L of LOOSE)if(Math.abs(L.x-P.x)<2&&Math.abs(L.z-P.z)<2&&L.kind!=='glass'){const n=cap(KIND[L.kind].n);tryT(L,n,L,'take',0,L.x,L.z,1.5,'Pick up',0,L.y*.5);if(L.ix&&!L.ix.done)tryT(L,n,L.ix,'bin',2,L.x,L.z,1.5,'Search',1.6)}
  for(const s of SCOOTS)if(Math.abs(s.x-P.x)<2&&Math.abs(s.z-P.z)<2)tryT(s,'Scooter',s,'ride',2,s.x,s.z,1.5,'Ride',0,.25);
  for(const b of bags)tryT(b,'Shopping',b,'bag',2,b.x,b.z,1.5,'Pick up',0,.2);
  let best=null;for(const c of C)if(!best||c.s<best.s)best=c;
  if(best){USE.name=best.name;for(const c of C)if(c.g===best.g&&(!A[c.slot]||c.s<A[c.slot].s))A[c.slot]=c;
    if(!A[2]&&A[0]&&(A[0].k==='take'||A[0].k==='lift')){A[2]=A[0];A[0]=null}   // picking it up is all it offers: then that is the plain use
    if(best.g.type!==undefined&&!best.g.bus&&CARS[best.g.type]&&A[2]&&A[2].k==='car'&&overCar(best.g))A[4]=me('over','Jump over',best.g)}
  if(USE.push)A[3]=me('push',best&&best.g!==USE.push?'Shove them':'Shove',USE.push)}
function exitCar(){const c=P.car;if(!c)return;P.car=null;P.hid=false;c.v=0;if(c.bus){busOut(c);busDoors(c,true)}const T=CARS[c.type],o=T.W/2+.85,e={x:c.x-Math.cos(c.a)*o,z:c.z+Math.sin(c.a)*o,gy:c.gy};
  const nt=tileOf(c.x,c.z);if(nt&&nt.state==='ready'&&nt!==c.tile){const i=c.tile.cars?c.tile.cars.indexOf(c):-1;if(i>=0)c.tile.cars.splice(i,1);nt.cars.push(c);c.tile=nt}
  if(c.mesh&&c.tile.group)c.tile.group.add(c.mesh);
  if(!c.dead&&c.tile.state==='ready')carProps(c,c.tile);collide(e,.4);if(inBuilding(e.x,e.z)){e.x=c.x+Math.cos(c.a)*o;e.z=c.z-Math.sin(c.a)*o;collide(e,.4)}P.x=e.x;P.z=e.z;P.gy=c.gy;P._h=true;P.by=P.yaw}
// Arcade driving: throttle and brake on forward/back, steering scaled by speed, three probes along the body against walls and street furniture.
// Whatever is in front gets hit: the infected take damage with speed, people try to get out of the way, and the car pays for every impact.
function drive(dt,ix,iy){const c=P.car,T=CARS[c.type];if(c.dead||!c.mesh)return;const hb=keys.Space?1:0,v0=c.v,bus=!!c.bus;if(bus)busCrew(c);knockScoots(c,T);
  const acc=bus?(iy>0?(c.v>=0?3.4*(1-c.v/15):8):iy<0?(c.v>0?-8:-2*(1+c.v/4)):0):iy>0?(c.v>=0?7.5*(1-c.v/21):15):iy<0?(c.v>0?-16:-5*(1+c.v/7)):0;c.v+=acc*Math.abs(iy)*dt;c.v-=c.v*(.32+hb*2.8)*dt;if(Math.abs(c.v)>.3||iy)c.v-=grade(c.x,c.z,Math.sin(c.a),Math.cos(c.a),c.gy)*(bus?5:7)*dt;if(Math.abs(c.v)<.05&&!iy)c.v=0;c.v=clamp(c.v,-7,bus?16:23);
  c.st+=(ix-c.st)*Math.min(1,dt*(bus?3:6));if(bus){const a0=c.a;c.a-=c.st*clamp(c.v/6,-1,1)*(.95-.035*Math.abs(c.v))*dt;c.x+=(Math.sin(c.a)-Math.sin(a0))*AX_R;c.z+=(Math.cos(c.a)-Math.cos(a0))*AX_R;shoveCars(c)}   // a bus turns about its back axle
  else c.a-=c.st*clamp(c.v/5,-1,1)*(1.8-.05*Math.abs(c.v))*dt;
  const sa=Math.sin(c.a),ca=Math.cos(c.a),o=T.L/2-T.W/2*.9,r=T.W/2+.05;c.x+=sa*c.v*dt;c.z+=ca*c.v*dt;relevel(c);let px=0,pz=0,tq=0;
  for(const k of bus?[-4.7,-2.4,0,2.4,4.7]:[-o,0,o]){const e={x:c.x+sa*k,z:c.z+ca*k,gy:c.gy},ex=e.x,ez=e.z;collide(e,r);const dx=e.x-ex,dz=e.z-ez;if(Math.abs(dx)+Math.abs(dz)>Math.abs(px)+Math.abs(pz)){px=dx;pz=dz}tq+=(dx*-ca+dz*sa)*k}
  const pm=Math.hypot(px,pz);if(pm>1e-4){c.x+=px;c.z+=pz;c.a-=clamp(tq*(bus?.03:.35),bus?-.02:-.06,bus?.02:.06);const along=Math.abs((px*sa+pz*ca)/pm);c.v*=1-Math.min(.9,pm*(2+along*10));
    if(pm>.04&&Math.abs(v0)>4&&along>.4){if(v0>0)c.df=Math.min(1,c.df+Math.abs(v0)/22);else c.dr=Math.min(1,c.dr+Math.abs(v0)/9);carDeform(c)}
    if(Math.abs(v0)>3)for(const s of TR?TR.by.get(tkey(c.x,c.z))||[]:[])if(s.panes&&!s.panes.dead&&(s.x-c.x-sa*o*Math.sign(v0))**2+(s.z-c.z-ca*o*Math.sign(v0))**2<9)breakPane(s.panes);
    if(pm>.04&&Math.abs(v0)>6&&along>.4){c.hp-=Math.abs(v0)*1.6;if(!snd('sheet',{v:.8,r:[.6,.8]}))noise(.25,500,.5);shake=Math.max(shake,.25);burst(c.x+sa*o*Math.sign(v0),.7,c.z+ca*o*Math.sign(v0),10,1,4,3,.5);evt(c.x,c.z,30,.8,'bang')}}
  c.x=clamp(c.x,-HX+3,HX-3);c.z=clamp(c.z,-HZ+3,HZ-3);const sp=Math.abs(c.v),sg=Math.sign(c.v)||1,hw=T.W/2+.35,hl=T.L/2+.35;
  zC.near(c.x,c.z,1,z=>{if(z.dead)return;const dx=z.x-c.x,dz=z.z-c.z,lz=dx*sa+dz*ca,lx=dx*ca-dz*sa;if(Math.abs(lx)>hw||Math.abs(lz)>hl)return;
    if(sp>2.5){hurtZ(z,sp*17,sa*sg,ca*sg,sp*.7);c.v*=.94;c.hp-=1;if(sg>0)c.df=Math.min(1,c.df+.015);else c.dr=Math.min(1,c.dr+.02);carDeform(c);sfx.chop();shake=Math.max(shake,.06)}else{const s2=lx>0?1:-1;z.x+=ca*s2*.12;z.z-=sa*s2*.12}},c.gy);
  pG.near(c.x,c.z,bus?5:3,q=>{if(q.state==='dead'||q.cl>0)return;const dx=q.x-c.x,dz=q.z-c.z,lz=dx*sa+dz*ca,lx=dx*ca-dz*sa;
    if(Math.abs(lx)<hw&&Math.abs(lz)<hl){if(sp>3){unseat(q);q.pose=0;q.hidden=false;q.phone=0;if(q.bag){q.bag=false;dropBag(q)}q.state='dead';q.t=1e9;q.noTurn=true;q.fall=0;q.dk=Math.random()<.6?'DB':'DS';q.yaw=Math.atan2(-sa*sg,-ca*sg);burst(q.x,1.1,q.z,8,0,2,3,.7);decal(q.x,q.z,.6,0x3a0404);evt(q.x,q.z,26,.7,'scream');sfx.chop();from(q.x,q.z,q.gy).scream(1.2);P.rep--;civK++;c.v*=.95;c.hp-=.6}
      else{const s2=lx>0?1:-1;q.x+=ca*s2*.1;q.z-=sa*s2*.1}}
    else if(sp>1&&lz*sg>0&&lz*sg<5+sp*.9&&Math.abs(lx)<2.6&&(q.state==='calm'||q.state==='look'||q.state==='sit')){q.alarm=Math.max(q.alarm,q.state==='sit'?.4:.75);q.thX=c.x;q.thZ=c.z}},c.gy);   // anyone in the way hurries out of it
  c.nt=(c.nt||0)-dt;if(c.nt<=0){c.nt=.5;if(sp>1)alertNear(c.x,c.z,24+sp*2.5,14,true)}c.et=(c.et||0)-dt;if(c.et<=0&&(sp>.3||iy)){c.et=.1;if(!SND.engine||!SND.engine.length)tone(46+sp*7,44+sp*7,.12,.03,'sawtooth')}
  if(c.hp<70&&Math.random()<.4)part(c.x+sa*o,T.belt,c.z+ca*o,rnd(-.3,.3),rnd(1,2.2),rnd(-.3,.3),rnd(.6,1.4),3);if(c.hp<=0){toast('The engine is on fire',1800);damageProp(c,1e3);return}
  if(sp>.6)P.hid=false;P.x=c.x;P.z=c.z;P.gy=c.gy;P._h=true;P.speed=sp;if(sp>1.5){let d=c.a-P.yaw;d=Math.atan2(Math.sin(d),Math.cos(d));P.yaw+=d*Math.min(1,dt*2.4)}
  for(let i=0;i<4;i++){c.wh[i].rotation.x+=c.v*dt/T.r;if(i<2)c.wh[i].rotation.y=-c.st*.45}
  c.mesh.position.set(c.x,c.yo||0,c.z);c.mesh.rotation.set(clamp((v0-c.v)*(bus?.15:.4),-.03,.03),c.a,clamp(c.st*c.v*(bus?.003:.006),-.06,.06))}
function carHit(){const c=P.car;c.glass=(c.glass===undefined?12:c.glass)-1;if(c.bus&&c.glass===0)c.win.visible=false;sfx.chop();shake=Math.max(shake,.12);if(c.glass===5)toast('The windows are breaking',1600);if(c.glass<=0){toast('They broke the windows',1800);exitCar()}}
let hornT=0;
function honk(){if(hornT>0)return;hornT=.9;sfx.horn();alertNear(P.x,P.z,95,30);if(P.hid){P.hid=false}}
function lure(x,z,R,T){hear(x,z,R);for(const zb of zombies){if(zb.dead||zb.wave)continue;const e=(zb.x-x)**2+(zb.z-z)**2;if(e<R*R&&!(zb.see&&(zb.x-P.x)**2+(zb.z-P.z)**2<49)){zb.bt=T;zb.bx=x+rnd(-1.5,1.5);zb.bz=z+rnd(-1.5,1.5);zb.alert=0;zb.prey=null;zb.node=-1}}}
function throwBottle(){if(P.bottles<=0||P.sc||P.dn>0||P.car||P.cl>0||P.vl||state!=='play')return;const L=mkLoose('glass',P.x,1,P.z,P.yaw);if(!L)return;P.bottles--;toss(L,2.4)}
const feet=()=>state==='play'&&!(P.car||P.sit||P.cl>0||P.vl||P.sc||P.dn>0);
// Space: jump. Moving at the side of a car, you go over the bonnet instead
function jump(){if(!feet()||P.y>floorAt(P.x,P.z,P.y)+.02)return;if(P.cr){P.cr=false;return}if(P.host||P.tired||P.st<10)return;P.act=null;
  const sy=Math.sin(P.yaw),cy=Math.cos(P.yaw),mx=sy*input.my-cy*input.mx,mz=cy*input.my+sy*input.mx,l=Math.hypot(mx,mz);P.st-=10;
  if(l>.3){P.tx=P.x+mx/l*4;P.tz=P.z+mz/l*4;if(vaultCar(P,.35)){P.vl.h=Math.max(1.05,P.vl.h);noise(.08,700,.16);return}}
  P.vy=5.1;noise(.06,900,.1)}
// C: crouch. You are slower and quieter, they notice you from much closer, and cars and furniture hide you
function crouch(){if(!feet()||P.y>0||P.host)return;P.cr=!P.cr;if(P.cr)input.run=false}
function updBody(dt){if(P.cr&&(P.car||P.sit||P.cl>0||P.host||(input.run&&!TOUCH)))P.cr=false;
  if(P.vl){const v=P.vl;v.t+=dt;const k=Math.min(1,v.t/v.T),e=k*k*(3-2*k);P.x=mix(v.x0,v.x1,e);P.z=mix(v.z0,v.z1,e);P.y=Math.sin(k*Math.PI)*v.h;P.by=Math.atan2(v.x1-v.x0,v.z1-v.z0);if(k>=1){P.vl=null;P.y=P.vy=0;noise(.07,500,.14)}}
  else if(P.car||P.sit||P.cl>0)P.y=P.vy=0;
  else if(P.y>0||P.vy>0){const f=floorAt(P.x,P.z,P.y);P.vy-=12.5*dt;P.y+=P.vy*dt;if(P.vy<=0&&P.y<=f){if(P.vy<-2)noise(.06,f?700:450,.13);P.y=f;P.vy=0}}
  P.crK+=((P.cr?1:0)-P.crK)*Math.min(1,dt*9);P.airK+=((P.vl||P.y>floorAt(P.x,P.z,P.y)+.12?1:0)-P.airK)*Math.min(1,dt*12);P.gait+=dt*P.speed*2.1}
function shove(){ // G: push whoever is in front of you. Anything hunting nearby goes for them instead of you
  if(state!=='play')return;if(P.carry){throwIt();return}const q=USE.push;if(!q||q.gone||q.state==='dead'||(q.x-P.x)**2+(q.z-P.z)**2>4){throwBottle();return}
  if(P.mcd>0||P.car||P.cl>0||P.sc||P.dn>0)return;P.mcd=.5;P.melee=.2;P.thr=false;sfx.swing();const fx=Math.sin(P.yaw),fz=Math.cos(P.yaw);
  unseat(q);q.pose=0;q.hidden=false;q.state='stun';q.stun=1.5;q.kx=fx*6;q.kz=fz*6;q.ang=0;q.cor=0;q.aim=0;q.rage=!q.kid&&q.age!==4&&(q.fight||Math.random()<.45);kin(q,'“¡Eh! ¡Déjala en paz!”');q.phone=0;q.chat=null;if(q.bag){q.bag=false;dropBag(q)}
  let n=0;zC.near(q.x,q.z,2,z=>{if(!z.dead&&(z.x-q.x)**2+(z.z-q.z)**2<150){z.prey=q;z.pt=3;z.shv=3.5;z.alert=Math.max(z.alert,8);n++}},q.gy);
  P.rep--;from(q.x,q.z,q.gy).scream(1);evt(q.x,q.z,14,.5,'scream');let left=0;
  for(const o of people)if(o.state==='follow'&&Math.random()<.75&&los(o.x,o.z,P.x,P.z,o.gy,P.gy)){o.state='panic';o.thX=P.x;o.thZ=P.z;o.seenT=0;o.fear=8;o.node=-1;o.asked=true;left++}
  if(left)toast('The people with you run away',2200);USE.push=null}
// one of the five places was pressed. Pressing the same one again stops what it started
function act(s){if(state!=='play')return;hudT=0;if(P.act){const same=P.act.s===s;P.act=null;if(same)return}scanUse();const A=USE.acts,T=USE.tgt=A[s]||(s===0&&A[2]&&(A[2].k==='take'||A[2].k==='lift')?A[2]:null);if(!T)return;if(T.hold>0){P.act={T,t:0,n:0,s};return}useDone(T)}
const useKey=()=>act(2);
function useDone(T){const o=T.o,r=Math.random();
  switch(T.k){
    case'grab':{if(P.host||o.state==='dead'||o.gone||o.state==='held')break;unseat(o);o.pose=0;o.hidden=false;o.phone=0;o.chat=null;o.so=null;o.guard=null;o.ang=0;o.cor=0;o.aim=0;o.vl=null;o.vy=0;if(o.bag){o.bag=false;dropBag(o)}
      o.state='held';o.hp3=3;o.heldT=rnd(16,24);o.asked=true;P.host=o;P.rep-=2;from(o.x,o.z,o.gy).scream(1);evt(o.x,o.z,14,.5,'scream');kin(o,'“¡Suéltala!”');
      for(const c of people)if(c.state==='follow'&&Math.random()<.75&&los(c.x,c.z,P.x,P.z,c.gy,P.gy)){c.state='panic';c.thX=P.x;c.thZ=P.z;c.seenT=0;c.fear=8;c.node=-1;c.asked=true}}break;
    case'ride':getOn(o);break;case'off':if(P.sc&&Math.abs(P.sc.v)>3){toast('Slow down first',1200);break}getOff();break;
    case'take':take(o);break;case'lift':{takeFixed(o);const t=P.carry&&tileOf(o.x,o.z),b=t&&t.ix&&t.ix.find(b=>b.mv===o);if(b&&!b.done)P.carry.ix=b}break;case'put':putDown();break;   // a bin keeps what is in it
    case'push':shove();break;case'horn':honk();break;case'reload':startReload();break;
    case'over':{const q=overCar(o);if(!q)break;P.vl=q.vl;P.vl.h=Math.max(1.05,P.vl.h);P.st-=10;noise(.08,700,.16)}break;
    case'free':freeHost(o,true);break;
    case'throw':{if(o.state!=='held')break;P.host=null;o.state='calm';USE.push=o;P.mcd=0;shove()}break;
    case'out':if(P.car&&Math.abs(P.car.v)>3){toast('Slow down first',1200);break}exitCar();break;
    case'down':if(P.pole){P.pole.busy=false;P.pole=null}P.cl=0;break;
    case'up':if(P.sit){P.sit.by=null;P.x+=Math.sin(P.byaw)*.6;P.z+=Math.cos(P.byaw)*.6;P.sit=null}break;
    case'sit':if(o.by)break;P.sit=o;o.by=P;P.x=o.x;P.z=o.z;P.byaw=o.yaw;P.sitT=0;break;
    case'pole':if(o.busy)break;{const vx=o.x-P.x,vz=o.z-P.z,vl=Math.hypot(vx,vz)||1;o.busy=true;P.pole=o;P.cl=.02;P.byaw=Math.atan2(vx,vz);const d=.18+(o.r||.12);P.x=o.x-vx/vl*d;P.z=o.z-vz/vl*d}break;
    case'car':{if(o.run){if(o.run.v>1.5)break;abandon(o.run);if(!o.tile)break}sfx.door();sfx.start();P.ox=P.x;P.oz=P.z;let seen=false;for(const z of zombies)if(!z.dead&&z.alert>0&&(z.x-P.x)**2+(z.z-P.z)**2<400&&(z.see||(z.x-P.x)**2+(z.z-P.z)**2<36)){seen=true;break}
      carDetach(o);scene.add(o.mesh);for(const p of o.parts)p.gone=true;o.parts=[];o.off=true;P.car=o;P.x=o.x;P.z=o.z;P.hid=!seen&&!o.bus;P.aimK=0;P.yaw=o.a;let msg=o.bus?'Stop beside the people with you and they get in':seen?'They saw you get in':'Hidden in the car';
      if(!o.looted){o.looted=true;if(r<.22){P.ammo+=8;msg+=' · 8 rounds in the glovebox'}else if(r<.4){P.hp=Math.min(100,P.hp+15);msg+=' · first aid in the glovebox'}}toast(msg+(TIP.car?'':TOUCH?' · the stick drives, FIRE is the horn':' · W/S drive, A/D steer, Space brakes, click is the horn'),TIP.car?2200:4200);TIP.car=1}break;
    case'bin':o.done=true;if(r<.2)toast('Nothing',1200);else if(r<.36){P.bottles++;toast(TIP.bot?'A bottle':'Bottle: throw it and they follow the noise',TIP.bot?1200:3200);TIP.bot=1;sfx.pick()}else if(r<.48)heal(10,'Half a bocadillo, still wrapped');else if(r<.88){const n=3+(rnd(5)|0);P.ammo+=n;toast(n+' rounds',1500);sfx.pick()}else toast('Nothing',1200);break;
    case'stall':o.done=true;heal(15,'Roast chestnuts, still warm');break;
    case'bag':{const i=bags.indexOf(o);if(i>=0)bags.splice(i,1);CARRY.drop.setMatrixAt(o.i,zeroM);CARRY.drop.instanceMatrix.needsUpdate=true;if(r<.6){const n=2+(rnd(5)|0);P.ammo+=n;heal(6,'Bread, oranges and '+n+' rounds somebody was taking home')}else heal(10,'Bread and oranges off the ground')}break;
    case'body':o.looted=true;if(r<.5){const n=4+(rnd(8)|0);P.ammo+=n;toast('+'+n+' rounds',1500);sfx.pick()}else if(r<.66)heal(15,'A bandage from a handbag');else if(r<.76){P.bottles++;toast('A bottle',1200);sfx.pick()}else toast('Nothing',1200);break;
    case'snatch':if(!o.bag)break;o.bag=false;if(r<.55){const n=3+(rnd(4)|0);P.ammo+=n;heal(6,'Their shopping. Under the bread: '+n+' rounds')}else heal(12,'Their shopping: bread, oranges, a carton of milk');o.asked=true;P.rep--;o.thX=P.x;o.thZ=P.z;react(o,1);break;
    case'ask':{o.asked=true;const st=o.state,ch=(st==='panic'||st==='wary'||st==='hide'?.75:st==='look'?.5:.3)*(o.kind==='obliv'?.4:1)+P.rep*.12;
      if(P.followers>=8)toast('You cannot lead more people',1800);
      else if(r<ch){unseat(o);o.state='follow';o.phone=0;o.chat=null;o.hidden=false;o.pose=0;if(o.bag){o.bag=false;dropBag(o)}for(const c of people)if(c.guard===o)c.asked=true;toast(['“Vale. Voy contigo.”','“No me dejes aquí.”'][rnd(2)|0],1900,o);sfx.pick()}
      else toast(st==='calm'||st==='sit'?[o.plan?'“Voy a '+dests()[o.plan[o.pi]].name+'.”':'“¿Qué dices, chaval?”','“Déjame en paz.”'][rnd(2)|0]:'Too frightened to listen',2400,o)}break;
    case'shop':{o.done=true;const w=o.word,h=o.h;
      if(o.shut){if(h<.14)heal(45,'A pharmacy. Dressings and painkillers');else if(h<.32)heal(25,'A grocer’s. You eat standing up');else if(h<.44){P.bottles+=2;heal(10,'A bar. Two bottles and a plate of cold tortilla')}else if(h<.86){const n=12+(rnd(10)|0);P.ammo+=n;toast(n+' rounds',1800);sfx.pick()}else toast('Nothing left',1400)}
      else if(w==='FARMACIA')heal(30,'From the pharmacy shelves');else if(w&&/BAR|CAF|TAPAS|HELAD|PANAD|SUPER/.test(w))heal(15,'Food off the counter');else if(w&&/ESTANCO|24H|LOTER/.test(w)){P.bottles++;toast('A bottle',1200);sfx.pick()}
      else if(!w&&r<.5)heal(10,'A packet of biscuits by the till');else toast('Nothing',1200)}break;
  }USE.tgt=null}

/* ---------- one test for everything that flies: the first thing in the way takes it ---------- */
// the space a body fills in the posture it is in: an upright cylinder from y to y+h, and the height above which it is the head
const BB={y:0,h:0,r:0,hd:0};
function bodyBox(e,zb){const s=e.s||1;BB.y=e.cl>0?e.cl:e.vy||0;BB.r=(zb?.42:.32)*s;let h=1.78,hd=99;
  if(zb){h=1.92;hd=1.47;if(e.rise>0){h=mix(1.8,.5,Math.min(1,e.rise*1.5));hd=99}else if(e.feed>0){h=1.2;hd=.85}}else if(e.pose===2)h=1.35;else if(e.pose===1)h=1.12;
  BB.h=h*s;BB.hd=BB.y+hd*s;return BB}
const mkHit=()=>({t:0,kind:'',e:null,head:false,x:0,y:0,z:0}),SH=mkHit(),AH=mkHit(),PH=[];for(let i=0;i<12;i++)PH.push(mkHit());
let C0=0,CB=0;   // the stretch of the ray still open, in metres along the ground
// distance along the ray at which it enters an upright cylinder, or -1. Nothing whose middle is behind the start counts
function enterCyl(rx,rz,dx,dz,sl,oy,r,y0,h){const m=rx*dx+rz*dz;if(m<C0||m-r>CB)return-1;const c=rx*dz-rz*dx,q=r*r-c*c;if(q<=0)return-1;const w=Math.sqrt(q);let a=Math.max(C0,m-w),b=m+w;
  const ya=oy+sl*a;if(ya>y0+h){if(sl>=0)return-1;a=(y0+h-oy)/sl}else if(ya<y0){if(sl<=0)return-1;a=(y0-oy)/sl}
  return a<=b&&a<CB?a:-1}
// a shotgun sends nine rounds nearly the same way: pick out what is in that cone once (k: its slope), then test each pellet against that
const NEAR={p:[],z:[],q:[],a:[]};
function gather(ox,oz,dx,dz,k){const f=(L,O)=>{O.length=0;for(const e of L){const rx=e.x-ox,rz=e.z-oz,m=rx*dx+rz*dz;if(m>-2&&m<93&&Math.abs(rx*dz-rz*dx)<1.6+k*Math.max(0,m))O.push(e)}};f(props,NEAR.p);f(zombies,NEAR.z);f(people,NEAR.q);f(flowA,NEAR.a)}
// from a point, along a unit direction, up to max metres. from: ignore anything nearer than this. skip: whoever is shooting. low: ignore cars and street furniture nearer than this (police shoot over their own)
function castShot(Ht,ox,oy,oz,ux,uy,uz,max,from,skip,low,near){
  let EH=0;const hl=Math.max(.05,Math.hypot(ux,uz)),dx=ux/hl,dz=uz/hl,sl=uy/hl;let v;C0=(from||0)*hl;CB=max*hl;Ht.kind='';Ht.e=null;Ht.head=false;
  const o0=up(ox,oz);oy+=o0;   // heights along the ray, like the picture, are measured from where you stand
  if(HG.d){let a=0;for(let t=Math.max(.5,C0);t<CB;t+=a<20?1.5:3){a=t;if(solid(ox+dx*t,oy+sl*t+HK.x,oz+dz*t)){let p=Math.max(0,t-3),q=t;for(let i=0;i<7;i++){const m=(p+q)/2;if(solid(ox+dx*m,oy+sl*m+HK.x,oz+dz*m))q=m;else p=m}CB=q;Ht.kind='ground';break}}}
  else if(sl<-.002&&oy/-sl<CB){CB=oy/-sl;Ht.kind='ground'}
  v=rayWalls(ox,oz,dx,dz,CB,oy+HK.x-1,sl);if(v<CB){CB=v;Ht.kind='wall'}
  for(const p of near?NEAR.p:props){if(p.gone||!(p.own?!p.own.dead&&!p.own.gone:p.car))continue;const rx=p.x-ox,rz=p.z-oz;if(low&&rx*rx+rz*rz<low*low)continue;v=enterCyl(rx,rz,dx,dz,sl,oy,p.car||p.hit>1?p.r:p.hit,(p.y||0)+(p.gy!==undefined?p.gy-HK.x:up(p.x,p.z)),p.hh||1.5);if(v>=0){CB=v;Ht.kind='prop';Ht.e=p}}
  for(const z of near?NEAR.z:zombies){if(z.dead||z===skip)continue;const rx=z.x-ox,rz=z.z-oz;if(Math.abs(rx*dz-rz*dx)>.6)continue;bodyBox(z,true);EH=z.gy===undefined?up(z.x,z.z):z.gy-HK.x;v=enterCyl(rx,rz,dx,dz,sl,oy,BB.r,BB.y+EH,BB.h);if(v>=0){CB=v;Ht.kind='z';Ht.e=z;Ht.head=oy+sl*Math.min(v+BB.r*.6,Math.max(v,rx*dx+rz*dz))>BB.hd+EH}}
  for(const q of near?NEAR.q:people){if(q.state==='dead'||q.state==='bus'||q===P.host||q===skip)continue;const rx=q.x-ox,rz=q.z-oz;if(Math.abs(rx*dz-rz*dx)>.6)continue;bodyBox(q,false);EH=q.gy===undefined?up(q.x,q.z):q.gy-HK.x;v=enterCyl(rx,rz,dx,dz,sl,oy,BB.r,BB.y+EH,BB.h);if(v>=0){CB=v;Ht.kind='q';Ht.e=q;Ht.head=false}}
  for(const a of near?NEAR.a:flowA){const rx=a.x-ox,rz=a.z-oz;if(Math.abs(rx*dz-rz*dx)>.6)continue;v=enterCyl(rx,rz,dx,dz,sl,oy,.32,up(a.x,a.z),1.78);if(v>=0){CB=v;Ht.kind='f';Ht.e=a;Ht.head=false}}
  Ht.t=CB/hl;Ht.x=ox+dx*CB;Ht.z=oz+dz*CB;Ht.y=Math.max(.03,oy+sl*CB-up(Ht.x,Ht.z));return Ht}
/* ---------- camera rig and aiming: the shot goes where the crosshair points ---------- */
const CAMS={x:0,y:2,z:0,fx:0,fy:0,fz:1,d:3},AIM={tx:0,ty:1.4,tz:0,z:null,q:null,head:false,dist:50};
let camD=3;
function camPose(dt){
  const cp=Math.cos(P.pitch),sp=Math.sin(P.pitch),sy=Math.sin(P.yaw),cy=Math.cos(P.yaw),rx=-cy*P.side,rz=sy*P.side;
  let sh=P.car?0:mix(.62,.46,P.aimK);const sm=P.un&&BORES[P.un-1].wall?.8:.35,sw=rayWalls(P.x,P.z,rx,rz,sh+sm,P.gy);if(sw<sh+sm)sh=Math.max(.05,sw-sm);
  const px=P.x+rx*sh,pz=P.z+rz*sh,py=P.car?(P.car.bus?4.9:2.15):1.6+P.cl*.8+P.y*.75-P.crK*.55,want0=P.sc?4.1:P.car?(P.car.bus?11.5:6.6):mix(innerWidth<innerHeight?3.4:3.0,1.5,P.aimK),hd=want0*cp;
  const wd=rayWalls(px,pz,-sy,-cy,hd+.45,P.gy),want=Math.max(.35,hd>1e-3?want0*Math.min(1,(wd-.4)/hd):want0);
  camD=want<camD?want:camD+(want-camD)*Math.min(1,dt*5);
  CAMS.fx=sy*cp;CAMS.fy=sp;CAMS.fz=cy*cp;CAMS.x=px-CAMS.fx*camD;CAMS.z=pz-CAMS.fz*camD;CAMS.y=Math.max(.3+(lvf(CAMS.x,CAMS.z)?surf(CAMS.x,CAMS.z,P.gy)-HK.x:up(CAMS.x,CAMS.z)),py-sp*camD);if(P.un){const B=BORES[P.un-1],q=inBore(B,CAMS.x,CAMS.z);if(q&&q[0]>=B.a-.5&&q[0]<=B.b+.5)CAMS.y=Math.min(CAMS.y,floorOf(B,q[0])+B.ceil-.35-HK.x);if((B.river||B.ramp)&&deckAt(CAMS.x,CAMS.z))CAMS.y=Math.min(CAMS.y,topAt(CAMS.x,CAMS.z)-CROWN-.35-HK.x)}CAMS.d=camD;
  // what is under the crosshair?
  castShot(AH,CAMS.x,CAMS.y-up(CAMS.x,CAMS.z),CAMS.z,CAMS.fx,CAMS.fy,CAMS.fz,120,camD+.1,null);const t=Math.max(AH.t,camD+1.2);
  AIM.z=AH.kind==='z'&&AH.t<90?AH.e:null;AIM.q=AH.kind==='q'||AH.kind==='f'?AH.e:null;AIM.head=!!AIM.z&&AH.head;
  AIM.tx=CAMS.x+CAMS.fx*t;AIM.ty=CAMS.y+CAMS.fy*t;AIM.tz=CAMS.z+CAMS.fz*t;AIM.dist=t;
}
const _m=new THREE.Vector3(),_e=new THREE.Vector3();
function muzzle(){const sy=Math.sin(P.yaw),cy=Math.cos(P.yaw);_m.set(P.x-cy*.22*P.side+sy*.55,1.46+P.y-P.crK*.5,P.z+sy*.22*P.side+cy*.55);return _m}
let dryT=-99,civK=0;
// a bullet does not care who it hits
function shootCiv(H,ux,uz){let q=H.e;if(H.kind==='f'){const i=flowA.indexOf(q);if(i<0)return;const a=q;q=flowToPerson(i);if(!q){flowA[i]=flowA[flowA.length-1];flowA.pop();gore(H.x,H.y,H.z,ux,uz,12);decal(a.x,a.z,.6,0x3a0404);return}}killCiv(q,ux,uz,H)}
function killCiv(q,ux,uz,at){if(q.state==='dead')return;if(P.host===q)P.host=null;q.vl=null;q.vy=0;q.ang=0;q.cor=0;q.aim=0;kin(q,'“¡Asesino!”');for(const o of people)if(o.fight&&o!==q&&Math.random()<.5&&(o.x-q.x)**2+(o.z-q.z)**2<100&&los(o.x,o.z,P.x,P.z,o.gy,P.gy))provoke(o);unseat(q);q.pose=0;q.hidden=false;q.phone=0;q.cl=0;if(q.pole){q.pole.busy=false;q.pole=null}if(q.bag){q.bag=false;dropBag(q)}
  q.state='dead';q.t=1e9;q.noTurn=true;q.fall=0;q.dk=Math.random()<.6?'DB':'DS';q.yaw=Math.atan2(-ux,-uz);q.at=null;if(at)gore(at.x,at.y,at.z,ux,uz,12);else burst(q.x,1.2,q.z,8,0,2,3,.7);decal(q.x,q.z,.6,0x3a0404);evt(q.x,q.z,30,.9,'scream');from(q.x,q.z,q.gy).scream(1.2);P.rep-=2;civK++;
  toast('You killed a bystander',2000)}
function lampOff(t,p){if(p.off)return;p.off=true;p.L.off=true;LM.dirty=true;const k=new THREE.Color(.02,.02,.02),m=t.flkM;if(m){m.bulb.setColorAt(p.i,k);m.cone.setColorAt(p.i,k.setRGB(0,0,0));m.bulb.instanceColor.needsUpdate=m.cone.instanceColor.needsUpdate=true}
  if(t.flk)t.flk=t.flk.filter(f=>f.i!==p.i);if(!snd('glass',{v:.35,x:p.x,z:p.z,r:[1.2,1.5]}))noise(.1,6000,.45);burst(p.x,p.y,p.z,10,1,2.5,1,.5)}
function fire(){
  const Wp=WEAP[P.w];if(P.rel>0||P.cd>0)return;
  if(P.mags[P.w]<=0){if(P.ammo>=Wp.cost)startReload();else{melee();{const tn=performance.now()/1e3;if(tn-dryT>12){dryT=tn;toast('Out of rounds: search bins, bodies and shops',3000)}}}return}
  P.mags[P.w]--;P.cd=Wp.rate;sfx[Wp.snd]();shake=Math.max(shake,Wp.pel>1?.07:.02);alertNear(P.x,P.z,Wp.loud,35);
  const M=muzzle();let tx=AIM.tx,ty=AIM.ty,tz=AIM.tz;
  // on a touch screen, bend a hip shot toward the nearest target close to the crosshair
  if(TOUCH&&!AIM.z&&!AIM.q){let ba=.12,bz=null;const a0=Math.atan2(tx-M.x,tz-M.z);for(const z of zombies){if(z.dead)continue;const dx=z.x-M.x,dz=z.z-M.z,d2=dx*dx+dz*dz;if(d2>1200)continue;let da=Math.atan2(dx,dz)-a0;da=Math.atan2(Math.sin(da),Math.cos(da));if(Math.abs(da)<ba){ba=Math.abs(da);bz=z}}
    if(bz&&los(M.x,M.z,bz.x,bz.z,P.gy,bz.gy)){tx=bz.x;tz=bz.z;ty=1.25*bz.s+bz.gy-HK.x}}
  {const cx=cam.position.x,cy=cam.position.y,cz=cam.position.z;let rx=AIM.tx-cx,ry=AIM.ty-cy,rz=AIM.tz-cz;const rl=Math.hypot(rx,ry,rz)||1;rx/=rl;ry/=rl;rz/=rl;let bt=75,bl=null,bT=null;
    for(const t of tiles.values())if(t.state==='ready'&&t.poles)for(const lp of t.poles){if(lp.off||lp.y===undefined)continue;const ex=lp.x-cx,ey=lp.y+up(lp.x,lp.z)-cy,ez=lp.z-cz,tt=ex*rx+ey*ry+ez*rz;if(tt<1.5||tt>=bt||tt>rl+1.5)continue;const px=ex-rx*tt,py=ey-ry*tt,pz=ez-rz*tt;if(px*px+py*py+pz*pz<(.26+tt*(TOUCH?.03:.013))**2&&los(M.x,M.z,lp.x,lp.z)){bt=tt;bl=lp;bT=t}}
    if(bl){tx=bl.x;ty=bl.y+up(bl.x,bl.z);tz=bl.z;lampOff(bT,bl)}}
  // the round starts at the shoulder, half a metre behind the muzzle, so somebody right on top of you is in its way too
  const sx=M.x-Math.sin(P.yaw)*.55,sy=M.y,sz=M.z-Math.cos(P.yaw)*.55,dx=tx-sx,dy=ty-sy,dz=tz-sz,l0=Math.hypot(dx,dz)||1,baseA=Math.atan2(dx,dz),baseS=dy/l0,spread=mix(Wp.hip,Wp.ads,P.aimK)+P.bloom+(P.sc?.035+Math.abs(P.sc.v)*.006:P.aimK<.5?P.moving*.02:0);
  flashL.position.set(M.x,M.y+.04,M.z);flashL.intensity=420;if(player)player.mf.material.opacity=1;P.fr=rnd(6);P.fs=rnd(.7,1.15)*(Wp.pel>1?1.5:1);muzzleFx(M.x,M.y,M.z,Math.sin(baseA),Math.cos(baseA),Wp.pel>1);
  tempLights.push({x:M.x,z:M.z,r:14,c:[255,200,120],stamp:-1,fan:null,life:.09,life0:.09});
  let any=false,anyHead=false;
  // where every pellet lands is settled before anybody falls, so the ones behind are not shot through a body that has just dropped
  if(Wp.pel>1)gather(sx,sz,Math.sin(baseA),Math.cos(baseA),Math.tan(spread)*1.05);
  for(let p=0;p<Wp.pel;p++){const a=baseA+rnd(-spread,spread),sl=baseS+rnd(-spread,spread)*.7,n=1/Math.hypot(1,sl);castShot(PH[p],sx,sy+P.dy,sz,Math.sin(a)*n,sl*n,Math.cos(a)*n,90,0,null,0,Wp.pel>1)}
  for(let p=0;p<Wp.pel;p++){const H=PH[p],ex=H.x-sx,ez=H.z-sz,el=Math.hypot(ex,ez)||1,ux=ex/el,uz=ez/el,sl=(H.y-sy)/el;
    for(const t of tiles.values())if(t.state==='ready'&&t.poles)for(const lp of t.poles){if(lp.off)continue;const rx=lp.x-sx,rz=lp.z-sz,tt=rx*ux+rz*uz;if(tt<0||tt>el+.4||Math.abs(rx*uz-rz*ux)>.3||Math.abs(sy+sl*tt-lp.y)>.4)continue;lampOff(t,lp)}   // a bullet through a lantern puts it out
    _e.set(H.x,H.y,H.z);if(el>.7){_a.copy(M);_a.y+=P.dy;tracer(_a,_e)}
    if(H.kind==='z'){hurtZ(H.e,Wp.dmg*(H.head?3:1),ux,uz,Wp.pel>1?1.4:2,H.head,H);any=true;anyHead=anyHead||H.head}
    else if(H.kind==='q'||H.kind==='f'){shootCiv(H,ux,uz);any=true}
    else if(H.kind){impact(H.x,H.y,H.z,ux,uz,H.kind==='prop');if(H.kind==='prop'&&H.e.own)damageProp(H.e.own,Wp.dmg);else if(H.kind==='ground'&&Math.random()<.3)decal(H.x,H.z,.07,0x0a0a0a)}
  }
  if(any){anyHead?sfx.head():sfx.hit();hitT=Math.max(hitT,.12);hitHead=hitHead||anyHead}
  const k=Wp.kick*(P.aimK>.5?.7:1);P.pitch=clamp(P.pitch+k,-.9,.75);P.rec+=k;P.yaw+=rnd(-k,k)*.5;P.bloom=Math.min(.05,P.bloom+(Wp.auto?.006:.012));
  if(P.mags[P.w]<=0&&P.ammo>=Wp.cost)startReload();
}
const _up=new THREE.Vector3(0,1,0);
function melee(){
  if(P.carry||P.mcd>0||P.st<6||state!=='play'||P.sit||P.cl>0||P.car||P.sc||P.dn>0)return;P.mcd=.6;P.melee=.36;P.thr=false;P.st-=7;sfx.swing();let hit=false;const fx=Math.sin(P.yaw),fz=Math.cos(P.yaw);
  for(const z of zombies){if(z.dead||!sameLv(z,P))continue;const dx=z.x-P.x,dz=z.z-P.z,d=Math.hypot(dx,dz);if(d<2.2&&(dx*fx+dz*fz)/(d||1)>.25){hurtZ(z,75,dx/(d||1),dz/(d||1),6);hit=true}}
  if(!hit){let bq=null,bd=1.9;for(const q of people){if(q.state==='dead'||q.hidden||q===P.host||!sameLv(q,P))continue;const dx=q.x-P.x,dz=q.z-P.z,d=Math.hypot(dx,dz);if(d<bd&&(dx*fx+dz*fz)/(d||1)>.45){bd=d;bq=q}}
    if(bq){killCiv(bq,(bq.x-P.x)/(bd||1),(bq.z-P.z)/(bd||1));hit=true}}
  if(hit){sfx.chop();shake=Math.max(shake,.06)}
}
function startReload(){const Wp=WEAP[P.w];if(P.carry||P.rel>0||P.mags[P.w]>=Wp.mag||P.ammo<Wp.cost)return;P.rel=Wp.rel;sfx.reload()}
function finishReload(){const Wp=WEAP[P.w];const can=Math.min(Wp.mag-P.mags[P.w],Math.floor(P.ammo/Wp.cost));P.mags[P.w]+=can;P.ammo-=can*Wp.cost}
function swap(){if(P.carry||P.sc||P.unl<2||state!=='play')return;P.w=(P.w+1)%P.unl;P.rel=0;P.cd=.25;sfx.empty()}
function setupLandmarks(){
  const want=['Plaza de la Merced','Plaza de la Marina','Plaza del Siglo','Calle Alcazabilla','Calle Granada','Calle Marqués de Larios','Paseo del Parque','Calle Císter','Calle Carretería','Calle Nueva','Paseo de Reding','Alameda Principal','Paseo de la Farola','Paseo Marítimo Pablo Ruiz Picasso','Calle Maestranza','Calle Trinidad Grund','Avenida de Cervantes','Calle Victoria','Calle Molina Lario','Plaza Santa María','Castillo de Gibralfaro'];
  for(const nm of want){const idx=W.names.indexOf(nm);if(idx<0)continue;let sx=0,sz=0,c=0;for(const s of roadSegs)if(s[4]===idx&&Math.abs(s[0])<HX-20&&Math.abs(s[1])<HZ-20){sx+=s[0];sz+=s[1];c++}
    if(!c)continue;const n=nearestNode(sx/c,sz/c);if(n>=0)landmarks.push({name:nm,x:NX[n],z:NZ[n]})}
  for(const [nm,la,lo] of[['Catedral de Málaga',36.7199,-4.4203],['Plaza de la Constitución',36.7213,-4.4216],['Teatro Romano',36.7212,-4.4168],['Museo Picasso',36.7217,-4.4184],['Plaza de Toros de La Malagueta',36.7206,-4.4118],['La Farola',36.7130,-4.4147],['Muelle Uno',36.7160,-4.4150],['Mercado de Atarazanas',36.7184,-4.4252]]){
    const [x,z]=ll(la,lo);if(Math.abs(x)>HX-20||Math.abs(z)>HZ-20)continue;const n=nearestNode(x,z);if(n>=0&&Math.hypot(NX[n]-x,NZ[n]-z)<70)landmarks.push({name:nm,x:NX[n],z:NZ[n]})}
  if(!landmarks.length)landmarks.push({name:'Centro',x:NX[0],z:NZ[0]});
}
/* ---------- minimap ---------- */
let mm,mmx;const MS=.4;
function buildMini(){
  mm=document.createElement('canvas');mm.width=Math.ceil((HX*2+120)*MS);mm.height=Math.ceil((HZ*2+120)*MS);const x=mmx=mm.getContext('2d');
  x.fillStyle='#1d2026';x.fillRect(0,0,mm.width,mm.height);
  const poly=(a,o)=>{x.beginPath();for(let i=o;i<a.length;i+=2)i===o?x.moveTo((a[i]+HX+60)*MS,(a[i+1]+HZ+60)*MS):x.lineTo((a[i]+HX+60)*MS,(a[i+1]+HZ+60)*MS);x.closePath();x.fill()};
  mmx.poly=poly;x.fillStyle='#2f4a2a';for(const p of W.p)poly(p,0);x.fillStyle='#1f4a63';for(const w of W.w)poly(w,0);for(const w of W.sea)poly(w,0);
  if(RIVER){const q=(z0,z1,a=[])=>{for(let z=z0;z<=z1;z+=6)a.push(rW(z),z);for(let z=z1;z>=z0;z-=6)a.push(rE(z),z);return a};x.fillStyle='#4a3f2c';poly(q(-720,RWEIR),0);x.fillStyle='#1f4a63';poly(q(RWEIR,718),0)}
  x.lineCap='round';for(const s of roadSegs){x.strokeStyle=s[5]?'#50535a':'#5f5b52';x.lineWidth=s[5]?s[5]*MS:1.3;x.beginPath();x.moveTo((s[0]+HX+60)*MS,(s[1]+HZ+60)*MS);x.lineTo((s[2]+HX+60)*MS,(s[3]+HZ+60)*MS);x.stroke()}
}
function drawMiniTile(data){mmx.fillStyle='#a79f8f';for(const b of data.b)mmx.poly(b,3)}
let mapBig=false;
function drawMini(){
  const c=$('mini'),x=c.getContext('2d'),R=mapBig?250:95,Wd=c.width,k=Wd/(R*2),ds=mapBig?.7:1;
  x.fillStyle='#111';x.fillRect(0,0,Wd,Wd);x.drawImage(mm,(P.x-R+HX+60)*MS,(P.z-R+HZ+60)*MS,R*2*MS,R*2*MS,0,0,Wd,Wd);
  const dot=(wx,wz,col,r)=>{const px=(wx-P.x+R)*k,pz=(wz-P.z+R)*k;if(px<0||pz<0||px>Wd||pz>Wd)return;x.fillStyle=col;x.fillRect(px-r,pz-r,r*2,r*2)};
  for(const p of pickups)dot(p.x,p.z,p.type==='ammo'?'#9fd36a':'#fff',2.5*ds);
  for(const s of SCOOTS)if(s!==P.sc)dot(s.x,s.z,'#c8e36a',1.5*ds);
  for(const B of BUSES)dot(B.c.x,B.c.z,'#36b4f0',4*ds);
  for(const q of people)if(q.state!=='dead'&&q.state!=='bus')dot(q.x,q.z,q.state==='follow'?'#5fd0ff':'#d8d2c0',(q.state==='follow'?2.6:1.3)*ds);
  for(const z of zombies)if(!z.dead)dot(z.x,z.z,z.wave===wave&&waveOn?'#ffa018':z.alert>0?'#ff4a35':'#9a3a30',(z.type===3?3:z.wave===wave&&waveOn?2.1:1.6)*ds);
  if(drop){const dx=drop.x-P.x,dz=drop.z-P.z,d=Math.hypot(dx,dz),m=Math.min(d,R-6);dot(P.x+dx/(d||1)*m,P.z+dz/(d||1)*m,'#58ff7a',5)}
  if(waveOn)for(const G of HD.g){if(!G.c)continue;const dx=G.x-P.x,dz=G.z-P.z,d=Math.hypot(dx,dz),m=Math.min(d,R-8),px=(dx/(d||1)*m+R)*k,pz=(dz/(d||1)*m+R)*k,pu=(performance.now()/500)%1;   // the horde: a pulsing ring, pinned to the edge when off the map
    x.strokeStyle=`rgba(255,160,24,${1-pu})`;x.lineWidth=3;x.beginPath();x.arc(px,pz,8+pu*20,0,7);x.stroke();x.fillStyle='#ffa018';x.font='bold 20px sans-serif';x.textAlign='center';x.textBaseline='middle';x.fillText('☠',px,pz)}
  x.save();x.translate(Wd/2,Wd/2);x.rotate(Math.PI-P.yaw);x.fillStyle='#fff';x.beginPath();x.moveTo(0,-10);x.lineTo(7,8);x.lineTo(-7,8);x.fill();x.restore();
}
function startNode(){let sx=0,sz=0,c=0;for(const s of roadSegs)if(s[4]===LARIOS){sx+=s[0];sz+=s[1];c++}const n0=nearestNode(c?sx/c:0,c?sz/c:0);let best=n0,bs=-1;
  for(let n=0;n<NX.length;n++){if(nodeName[n]!==LARIOS||(NX[n]-NX[n0])**2+(NZ[n]-NZ[n0])**2>70*70)continue;let m=1e9;for(const s of roadSegs){if(s[4]===LARIOS||s[4]<0)continue;m=Math.min(m,(s[0]-NX[n])**2+(s[1]-NZ[n])**2,(s[2]-NX[n])**2+(s[3]-NZ[n])**2)}if(m>bs){bs=m;best=n}}   // mid-block, away from the side streets
  return best}
function startYaw(n){let b=null,bz=1e9;for(const v of ADJ[n])if(nodeName[v]===LARIOS&&NZ[v]<bz){bz=NZ[v];b=v}return b===null?Math.PI:Math.atan2(NX[b]-NX[n],NZ[b]-NZ[n])}
async function resetGame(saved){gridOK=false;clearBuses();resetScoots();P._x=undefined;P._h=false;
  zombies=[];people=[];HD.g=[];HD.wait=0;for(const p of pickups)scene.remove(p.g);pickups=[];for(const t of tiles.values())if(t.state==='ready')unloadTile(t);clearLoose();for(const t of tiles.values())t.first=true;
  if(player)player.dieT=0;Object.assign(P,{by:Math.PI,turn:0,hp:100,st:100,w:0,unl:1,mags:[15,7,30],ammo:15,cd:0,rel:0,hurtT:0,yaw:Math.PI,pitch:0,aimK:0,rec:0,sit:null,cl:0,pole:null,car:null,hid:false,act:null,bottles:0,rep:0,y:0,vy:0,vl:null,cr:false,crK:0,airK:0});bags.length=0;evts.length=0;USE.tgt=USE.push=null;kills=0;civK=0;dryT=-99;clearPolice(0);initFlow();rescued=0;day=1;tday=.1;wave=0;waveT=34;waveOn=false;grace=saved&&saved.hp>0?0:26;
  const n=startNode();P.x=NX[n];P.z=NZ[n];P.yaw=P.by=startYaw(n);
  if(saved&&saved.hp>0){Object.assign(P,{hp:saved.hp,ammo:saved.ammo,unl:saved.unl,w:saved.w,mags:saved.mags,x:saved.x,z:saved.z,yaw:saved.yaw||0,by:saved.yaw||0});kills=saved.kills;day=saved.day;tday=saved.t;rescued=saved.rescued||0}
  {const k=Math.floor((P.x+HX)/TS)+'_'+Math.floor((P.z+HZ)/TS);let t=tiles.get(k);if(!t){t={i:+k.split('_')[0],j:+k.split('_')[1],k,state:'idle',first:true};tiles.set(k,t)}if(t.state==='idle'){t.state='loading';await loadTile(t)}}
  await updateTiles();flow(P.x,P.z);camD=3;LM.cx=1e9;if(TR)for(let i=0;i<BUSN;i++)spawnBus(i?120:60);newDrop();
}

/* ================= simulation ================= */
const GC=1,GN=150;const gHead=new Int32Array(GN*GN),gNext=new Int32Array(ZMAX+PMAX+128);let gX0=0,gZ0=0,gridOK=false;
const zC=new Grid(7,48),pG=new Grid(2.5,128);
let grace=0,panT=0;
let wave=0,waveT=38,waveOn=false,waveN=0,waveLeft=0,waveAge=0,waveX=0,waveZ=0,waveChk=0;
const COMP=['north','north-east','east','south-east','south','south-west','west','north-west'];
const COPB=[],polCars=[];
// when a horde is reported, two patrol cars block the street (never a passage or a footbridge: nobody could get past) between it and you and the officers hold the line: they shoot, and they can be overrun
function policeCar(x,z,a,gy){const T=CARS[15];if(!T)return;const lv=relevel({x,z,gy,_h:gy!==undefined});const n=T.pos.length/3,col=new Float32Array(n*3);let top=0;for(let i=0;i<n;i++){const tn=T.tint[i];col[i*3]=tn?.9:T.col[i*3];col[i*3+1]=tn?.9:T.col[i*3+1];col[i*3+2]=tn?.87:T.col[i*3+2];top=Math.max(top,T.pos[i*3+1])}
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(T.pos,3));g.setAttribute('normal',new THREE.Float32BufferAttribute(T.nor,3));g.setAttribute('color',new THREE.BufferAttribute(col,3));
  const m=new THREE.Mesh(g,carMat);m.position.set(x,lv.yo,z);m.rotation.y=a;m.castShadow=m.receiveShadow=true;scene.add(m);const bar=new THREE.Mesh(new THREE.BoxGeometry(1.05,.11,.26),new THREE.MeshBasicMaterial({color:0x2040ff}));bar.position.set(0,top+.05,-.1);m.add(bar);
  const sa=Math.sin(a),ca=Math.cos(a),o=T.L/2-T.W/2*.9,ps=[];for(const k of[-o,0,o]){const p={x:x+sa*k,z:z+ca*k,r:T.W/2+.15,gone:false,tile:null,static:true,car:true,gy:lvf(x,z)?lv.gy:undefined};addProp(p);ps.push(p)}
  polCars.push({m,bar,x,z,ps,ph:Math.random(),lt:0})}
function clearPolice(keep){while(polCars.length>keep){const c=polCars.shift();scene.remove(c.m);c.m.geometry.dispose();for(const p of c.ps)p.gone=true}}
function callPolice(n){if(!COPB.length)return;const narrow=i=>!!NU[i]||!!lvf(NX[i],NZ[i])&&((deckAt(NX[i],NZ[i])||{hw:9}).hw<5||BORES.some(B=>{const q=inBore(B,NX[i],NZ[i]);return!!q&&q[0]>-6&&q[0]<B.len+6&&Math.abs(q[1])<B.w+3&&Math.abs(floorOf(B,q[0])-NY[i])<3}));let m=n,d=0;for(let k=0;k<60&&(d<60||narrow(m));k++){const u=nxt[m];if(u===undefined||u<0||u===m)break;d+=Math.hypot(NX[u]-NX[m],NZ[u]-NZ[m]);m=u}
  const u=nxt[m];if(u===undefined||u<0||u===m||dist[m]<30||narrow(m))return;let ux=NX[u]-NX[m],uz=NZ[u]-NZ[m];const l=Math.hypot(ux,uz)||1;ux/=l;uz/=l;const px=-uz,pz=ux,cx=NX[m],cz=NZ[m];
  clearPolice(2);for(const s of[-1,1]){const x=cx+px*s*2.5,z=cz+pz*s*2.5;if(!inBuilding(x,z))policeCar(x,z,Math.atan2(px,pz)+s*.22,NY[m])}
  const N=TOUCH?4:7;let got=0;for(let i=0;i<N;i++){const k=(i-(N-1)/2)*1.3,f=2.3+hash(i*3.1+m)*1.6,x=cx+px*k+ux*f,z=cz+pz*k+uz*f;if(inBuilding(x,z))continue;const n0=people.length;spawnPerson(x,z,m,null,true);if(people.length===n0)continue;
    const q=people[people.length-1];if(q.seat)unseat(q);Object.assign(q,{x,z,cop:true,rb:COPB[i%COPB.length],rig:2,s:rnd(.97,1.04),lf:0,bag:false,phone:0,kid:false,age:2,yaw:Math.atan2(-ux,-uz),state:'cop',plan:null,chat:null,pose:0,aim:0,ct:rnd(.3,1),tn:'Policía'});got++}}
function copAI(q,dt){q.state='cop';q.moving=0;q.sp=0;q.cyc=(q.cyc+dt*.4)%1;q.aim=Math.max(0,(q.aim||0)-dt);q.sh=Math.max(0,(q.sh||0)-dt);q.ct-=dt;
  if(q.tg&&!q.tg.dead&&q.aim>0)turn(q,q.tg.x-q.x,q.tg.z-q.z,dt*12);if(q.ct>0)return;q.ct=rnd(.45,.95);
  let best=null,bd=30*30;for(const z of zombies){if(z.dead||z.rise>0)continue;const d=(z.x-q.x)**2+(z.z-q.z)**2;if(d<bd){bd=d;best=z}}
  q.tg=best;if(!best||!los(q.x,q.z,best.x,best.z,q.gy,best.gy))return;
  if(q.aim<=0){q.aim=1.6;q.ct=rnd(.25,.4);return}   // the gun comes up first
  q.aim=1.6;const head=Math.random()<.18,y=1.42*q.s;bodyBox(best,true);const d=Math.sqrt(bd)||1,ty=BB.y+BB.h*(head?.88:.65)+(best.gy-q.gy||0);let a=Math.atan2(best.x-q.x,best.z-q.z);
  const lineUp=a=>{const sl=(ty-y)/d,n=1/Math.hypot(1,sl),ux=Math.sin(a),uz=Math.cos(a);castShot(SH,q.x,y+(q.dy||0),q.z,ux*n,sl*n,uz*n,60,.1,q,5);
    const px=P.x-q.x,pz=P.z-q.z,pt=px*ux+pz*uz;return SH.kind!=='q'&&SH.kind!=='f'&&!(pt>0&&pt<SH.t&&Math.abs(px*uz-pz*ux)<.6)};   // false: you or somebody else would take it
  if(!lineUp(a)){q.ct=.3;return}
  if(Math.random()>=.6){a+=(Math.random()<.5?-1:1)*rnd(.5,1)/Math.max(2,d);if(!lineUp(a)){q.ct=.15;return}}   // a miss is still a round going somewhere
  const ux=Math.sin(a),uz=Math.cos(a),mx=q.x+ux*.74*q.s,mz=q.z+uz*.74*q.s;q.sh=.26;
  _a.set(mx,y+(q.dy||0),mz);_e.set(SH.x,SH.y,SH.z);tracer(_a,_e);gunFlash(mx,y+(q.yo||0),mz);muzzleFx(mx,y,mz,ux,uz,false);tempLights.push({x:mx,z:mz,r:9,c:[255,200,120],stamp:-1,fan:null,life:.08,life0:.08});
  if(SH.kind==='z')npcHurt(SH.e,40,ux,uz,2,head,SH);else if(SH.kind)impact(SH.x,SH.y,SH.z,ux,uz,SH.kind==='prop');if((q.x-P.x)**2+(q.z-P.z)**2<12000)from(q.x,q.z,q.gy).pistol()}
function updPolice(dt){const time=performance.now()/1e3;for(const c of polCars){const on=(time*2.4+c.ph)%1<.5;c.bar.material.color.setRGB(on?.25:.03,on?.5:.06,on?7:.5);c.lt-=dt;if(c.lt<=0&&on&&(c.x-P.x)**2+(c.z-P.z)**2<170*170){c.lt=.42;tempLights.push({x:c.x,z:c.z,r:17,c:[70,110,255],stamp:-1,fan:null,life:.2,life0:.2})}}}
const flowA=[],zcell=new Set();let zcT=0;
function initFlow(){flowA.length=0;const re=/Larios|Granada|Nueva|Constituci|Alameda Principal|Molina Lario|Muelle|Santa Mar|Compañ|Especer|Parque|Obispo/,S=[];let tot=0;
  for(const s of roadSegs){if(!re.test(W.names[s[4]]||''))continue;const L=Math.hypot(s[2]-s[0],s[3]-s[1]);if(L<8)continue;const w=L*(s[4]===LARIOS?3:1);S.push({s,L,ux:(s[2]-s[0])/L,uz:(s[3]-s[1])/L,w,lat:s[5]>0?s[5]/2+2.2:s[4]===LARIOS?3.8:1.3,road:s[5]>0});tot+=w}
  const rbs=[];for(const k of[9,10,11,17,18,19])if(BODY[k])for(const b of BODY[k])rbs.push(b.rb);if(!S.length||!rbs.length)return;
  for(let i=0,N=TOUCH?450:3000;i<N;i++){let r=Math.random()*tot,k=0;for(;k<S.length-1;k++){r-=S[k].w;if(r<0)break}const g=S[k];
    flowA.push({g,t:Math.random()*g.L,dir:Math.random()<.5?1:-1,lat:g.road?(Math.random()<.5?-1:1)*(g.lat+rnd(-.9,.9)):rnd(-g.lat,g.lat),v:rnd(.9,1.45),rb:rbs[rnd(rbs.length)|0],s:rnd(.95,1.04),cyc:Math.random(),c0:rnd(.9,1.05),x:0,z:0,yaw:0,run:0,px:0,pz:0})}}
// one of the passers-by in the distance becomes somebody with a mind of their own; null if the street is full
function flowToPerson(i){const a=flowA[i];if(people.length>=PMAX+300)return null;const n=nearestNode(a.x,a.z,false),n0=people.length;if(n<0)return null;spawnPerson(a.x,a.z,n,null,true);if(people.length===n0)return null;
  const q=people[people.length-1];q.x=a.x;q.z=a.z;q.rb=a.rb;q.s=a.s;q.yaw=a.yaw;q.lf=0;q.bag=false;flowA[i]=flowA[flowA.length-1];flowA.pop();return q}
function updFlow(dt0){if(!flowA.length)return;zcT-=dt0;if(zcT<=0){zcT=.4;zcell.clear();for(const z of zombies)if(!z.dead)zcell.add((Math.floor(z.x/14)+600)*2048+Math.floor(z.z/14)+600)}
  const sd=CLIPD.m_walk.dist||1.4;
  const sf2=Math.min(Q.sf,40)**2;
  for(let i=flowA.length-1;i>=0;i--){const a=flowA[i];if(a.fd&&((i+frameN)&1))continue;const dt=a.fd?dt0*2:dt0,g=a.g,sp=a.v*(a.run?3:1);a.t+=a.dir*sp*dt;   // the same saving as for people: far walkers move every other frame
if(a.t<0||a.t>g.L){a.dir=-a.dir;a.t=clamp(a.t,0,g.L);a.lat=-a.lat}
    const x=g.s[0]+g.ux*a.t-g.uz*a.lat,z=g.s[1]+g.uz*a.t+g.ux*a.lat,dx=x-P.x,dz=z-P.z,d2=dx*dx+dz*dz;a.fd=d2>sf2;
    if(d2<4e4){const ex=x-cam.position.x,ez=z-cam.position.z,c2=ex*ex+ez*ez;if(d2<1.5){const d=Math.sqrt(d2)||.01;a.px+=(dx/d*(1.25-d)-a.px)*.3;a.pz+=(dz/d*(1.25-d)-a.pz)*.3}else if(c2<2.2){const d=Math.sqrt(c2)||.01;a.px+=(ex/d*(1.5-d)-a.px)*.3;a.pz+=(ez/d*(1.5-d)-a.pz)*.3}else{a.px*=.94;a.pz*=.94}
      const ck=(Math.floor(x/14)+600)*2048+Math.floor(z/14)+600;a.run=0;
      if(zcell.size&&(zcell.has(ck)||zcell.has(ck+1)||zcell.has(ck-1)||zcell.has(ck+2048)||zcell.has(ck-2048))){a.run=1;
        a.x=x+a.px;a.z=z+a.pz;if(flowToPerson(i))continue}}
    a.x=x+a.px;a.z=z+a.pz;a.yaw=Math.atan2(g.ux*a.dir,g.uz*a.dir);a.cyc=(a.cyc+dt*sp*(a.run?.55:1)/(sd*a.s))%1}}
const amb={pol:null,amb:null,t:0,scT:0};
function sirenVoice(kind){const o=AC.createOscillator(),l=AC.createOscillator(),lg=AC.createGain(),f=AC.createBiquadFilter(),g=AC.createGain();o.type='sawtooth';f.type='bandpass';f.frequency.value=1100;f.Q.value=.8;g.gain.value=0;
  if(kind==='pol'){o.frequency.value=950;l.type='sine';l.frequency.value=.32;lg.gain.value=380}else{o.frequency.value=770;l.type='square';l.frequency.value=.9;lg.gain.value=110}   // police: a rising and falling wail; ambulance: two alternating notes
  l.connect(lg);lg.connect(o.frequency);o.connect(f);f.connect(g);g.connect(master);o.start();l.start();return g}
function quietAmb(){if(!AC)return;for(const k in LOOP)loop(k,0);AMB.t=0;for(const k of['pol','amb'])if(amb[k])amb[k].gain.setTargetAtTime(0,AC.currentTime,.05)}
function scream2(vol){if(!AC)return;const t=AC.currentTime,dur=rnd(.45,1.1),f0=rnd(700,1250),o=AC.createOscillator(),o2=AC.createOscillator(),f=AC.createBiquadFilter(),g=AC.createGain(),v=AC.createOscillator(),vg=AC.createGain();
  o.type='sawtooth';o2.type='square';f.type='bandpass';f.Q.value=3;f.frequency.setValueAtTime(f0*1.9,t);o.frequency.setValueAtTime(f0*.7,t);o.frequency.linearRampToValueAtTime(f0,t+dur*.25);o.frequency.linearRampToValueAtTime(f0*rnd(.55,.8),t+dur);
  o2.frequency.setValueAtTime(f0*.705,t);o2.frequency.linearRampToValueAtTime(f0*1.01,t+dur*.25);o2.frequency.linearRampToValueAtTime(f0*.6,t+dur);v.frequency.value=rnd(5,8);vg.gain.value=f0*.03;v.connect(vg);vg.connect(o.frequency);
  g.gain.setValueAtTime(.0001,t);g.gain.linearRampToValueAtTime(vol,t+.05);g.gain.setValueAtTime(vol,t+dur*.6);g.gain.exponentialRampToValueAtTime(.0005,t+dur);o.connect(f);o2.connect(f);f.connect(g);g.connect(master);o.start(t);o2.start(t);v.start(t);o.stop(t+dur+.05);o2.stop(t+dur+.05);v.stop(t+dur+.05)}
function updAmbient(dt){if(!AC)return;surround(dt);amb.t-=dt;if(amb.t<=0){amb.t=.5;let dp=1e9,da=1e9;for(const c of polCars)dp=Math.min(dp,(c.x-P.x)**2+(c.z-P.z)**2);
    for(const t of tiles.values())if(t.state==='ready'&&t.cars)for(const c of t.cars)if(c.type===16&&!c.dead)da=Math.min(da,(c.x-P.x)**2+(c.z-P.z)**2);
    const vol=(d2,R)=>d2>R*R?0:.085*Math.pow(1-Math.sqrt(d2)/R,1.6),vp=vol(dp,140),va=vol(da,85);if(vp>0&&!amb.pol)amb.pol=sirenVoice('pol');if(va>0&&!amb.amb)amb.amb=sirenVoice('amb');
    if(amb.pol)amb.pol.gain.setTargetAtTime(vp,AC.currentTime,.25);if(amb.amb)amb.amb.gain.setTargetAtTime(va,AC.currentTime,.25)}
  amb.scT-=dt;if(amb.scT<=0){amb.scT=rnd(.7,1.9);let n=0,bd=1e9,bq=null;for(const q of people){if(q.state!=='panic')continue;const d=(q.x-P.x)**2+(q.z-P.z)**2;if(d<3600){n++;if(d<bd||Math.random()<.2){bd=d;bq=q}}}
    if(n&&Math.random()<Math.min(1,.25+n*.06)){from(bq.x,bq.z,bq.gy).scream(.9,bq.kid)}}}
// smart objects: things in the street that tell a passer-by how to use them (where to stand, what to face, for how long, phone out or not)
// some people do not run: one in eight goes at the nearest infected with their hands, and a parent puts themselves between an infected and their child
function vaultCar(q,need){if(q.tx===undefined||q.vl)return false;let ax=q.tx-q.x,az=q.tz-q.z;const al=Math.hypot(ax,az)||1;ax/=al;az/=al;const t=tileOf(q.x,q.z);
  if(t&&t.cars&&q.age!==4)for(const c of t.cars){const T=CARS[c.type];if(!T||c===P.car||Math.abs(c.v)>1||(c.x-q.x)**2+(c.z-q.z)**2>16)continue;const sa=Math.sin(c.a),ca=Math.cos(c.a),ex=q.x-c.x,ez=q.z-c.z,lz=ex*sa+ez*ca,lx=ex*ca-ez*sa;
    if(Math.abs(lz)>T.L/2+.2||Math.abs(lx)<T.W/2-.25||Math.abs(lx)>T.W/2+1)continue;const sg=lx>0?1:-1;if((ax*ca-az*sa)*sg>-need)continue;   // only when the way out lies across it
    const nl=-sg*(T.W/2+.7),x1=c.x+ca*nl+sa*lz,z1=c.z-sa*nl+ca*lz,dl=Math.hypot(x1-q.x,z1-q.z)||1;if(inBuilding(x1,z1)||rayWalls(q.x,q.z,(x1-q.x)/dl,(z1-q.z)/dl,dl)<dl)continue;
    q.vl={x0:q.x,z0:q.z,x1,z1,t:0,T:.62+dl*.05,h:Math.min(1.25,(T.roof||1.4)*.8)};q.stk=0;return true}
  return false}
function unstick(q){if(q.tx===undefined||vaultCar(q,.25))return;let ax=q.tx-q.x,az=q.tz-q.z;const al=Math.hypot(ax,az)||1;ax/=al;az/=al;
  const n=nearestNode(q.x,q.z,false,q.gy);if(n>=0){q.bad=q.node;let bs=-9,bn=-1;const fx=q.x-q.thX,fz=q.z-q.thZ,fl=Math.hypot(fx,fz)||1;for(const v of ADJ[n]){if(v===q.bad)continue;const ex=NX[v]-q.x,ez=NZ[v]-q.z,el=Math.hypot(ex,ez)||1,sc=(ex*fx+ez*fz)/el/fl+rnd(.8);if(sc>bs){bs=sc;bn=v}}
    q.node=bn>=0?bn:n;q.tx=NX[q.node];q.tz=NZ[q.node]}
  const sd=Math.random()<.5?.3:-.3;q.x-=az*sd;q.z+=ax*sd;q.stk=1}
// Somebody you have wronged, or whose child or partner you have: they come for you with their fists
function provoke(q,line){if(!q||q.gone||q.state==='dead'||q.state==='held'||q.kid||q.cop||q.cl>0||q.pole||q.vl)return false;unseat(q);q.pose=0;q.hidden=false;q.phone=0;q.chat=null;q.so=null;q.guard=null;q.asked=true;q.cor=0;q.ang=rnd(9,15);q.state='wary';q.node=-1;if(q.bag){q.bag=false;dropBag(q)}if(line)say(q,line);return true}
function kin(v,line){for(const o of people)if(o!==v&&(o.guard===v||v.guard===o)&&(o.x-v.x)**2+(o.z-v.z)**2<400)provoke(o,line)}
function angryAI(q,dt){const dx=P.x-q.x,dz=P.z-q.z,d=Math.hypot(dx,dz)||1;q.ang-=dt;q.moving=0;q.sp=0;
  if(q.ang<=0||d>32||P.car||P.cl>1||state!=='play'){q.ang=0;q.aim=0;q.thX=P.x;q.thZ=P.z;q.state='panic';q.fear=rnd(6,10);q.node=-1;q.seenT=0;return}
  if(q.at&&tickAt(q,dt)&&d<1.5){hurtP(q.fight?7:4);sfx.hit();burst(P.x-dx/d*.2,1.5,P.z-dz/d*.2,3,0,1.4,1.6,.4)}
  if(d>1.05&&!q.at){go(q,P.x,P.z,Math.max(q.run*.95,3.7),dt,6);q.aim=0;collide(q,.3)}
  else{q.yaw=Math.atan2(dx,dz);q.aim=.4;q.v=0;q.cyc=(q.cyc+dt)%1;if(q.at&&!q.at.hit&&d>.8){q.x+=dx/d*dt*1.4;q.z+=dz/d*dt*1.4}q.hitT=(q.hitT||0)-dt;if(q.hitT<=0&&!q.at){q.hitT=rnd(.9,1.4);startAt(q,FISTS);sfx.swing()}}
  q.state='wary'}
function freeHost(q,mad){if(P.host===q)P.host=null;if(q.state!=='held')return;q.x+=Math.sin(P.yaw)*.4;q.z+=Math.cos(P.yaw)*.4;q.thX=P.x;q.thZ=P.z;react(q,1);if(mad&&(q.fight||Math.random()<.4))provoke(q,'“¡Suéltame!”')}
function fightAI(q,dt){if(q.cl>0||q.pole||q.state==='climb')return false;q.ft=(q.ft||0)-dt;if(q.ft<=0){q.ft=.35;let best=null,bd=(q.fight?13:7)**2;for(const z of zombies){if(z.dead||z.rise>0)continue;const d=(z.x-q.x)**2+(z.z-q.z)**2;if(d<bd){bd=d;best=z}}q.fz=best}
  const z=q.fz;if(!z||z.dead){q.fz=null;return false}unseat(q);q.pose=0;q.hidden=false;q.phone=0;q.so=null;q.chat=null;q.moving=0;q.sp=0;const dx=z.x-q.x,dz=z.z-q.z,d=Math.hypot(dx,dz)||1;
  if(q.at&&tickAt(q,dt)&&d<1.7){npcHurt(z,q.fight?24:16,dx/d,dz/d,3.5);if((q.x-P.x)**2+(q.z-P.z)**2<900)sfx.hit()}
  if(d>1.25&&!q.at){go(q,z.x,z.z,3.6,dt,1);q.aim=0}
  else{q.yaw=Math.atan2(dx,dz);q.aim=.4;q.cyc=(q.cyc+dt)%1;if(q.at&&!q.at.hit&&d>.95){q.x+=dx/d*dt*1.4;q.z+=dz/d*dt*1.4}q.hitT=(q.hitT||0)-dt;if(q.hitT<=0&&!q.at){q.hitT=rnd(.55,.9);startAt(q,FISTS,q.hitT)}}
  q.state='wary';q.fear=0;return true}
function useSmart(q){const now=performance.now(),tour=q.vis||Math.random()<.25;
  if(tour){const dx=-398-q.x,dz=-147.5-q.z,d2=dx*dx+dz*dz;if(d2<95*95&&d2>30*30){q.so={x:q.x,z:q.z,fx:-398,fz:-147.5,T:-1,to:1,dur:rnd(4,8),ph:2};return true}   // a photo of the cathedral tower
    if(q.node>=0&&nodeName[q.node]===LARIOS&&Math.random()<.35){q.so={x:q.x,z:q.z,fx:q.x+Math.sin(q.yaw)*9,fz:q.z+Math.cos(q.yaw)*9,T:-1,to:1,dur:rnd(3,6),ph:2};return true}}   // and of the lights down Calle Larios
  let best=null,bd=1e9;for(const t of tiles.values()){if(t.state!=='ready'||!t.ix)continue;for(const o of t.ix){const R=o.k==='bin'?6:o.k==='shop'?10:12,d=(o.x-q.x)**2+(o.z-q.z)**2;if(d>R*R||d>=bd||o.done&&o.k!=='shop'||o.k==='shop'&&o.shut||(o.sbT||0)>now)continue;if(o.k!=='shop'&&o.k!=='bin'&&o.k!=='stall')continue;bd=d;best=o}}
  if(!best)return false;const o=best,k=o.k,dur=k==='bin'?rnd(1.5,2.6):k==='stall'?rnd(5,9):rnd(4,10),a=rnd(6.283),r=k==='shop'?rnd(0,.9):rnd(.75,1);o.sbT=now+(k==='shop'?1500:dur*1000+4000);
  q.so={x:o.x+Math.cos(a)*r,z:o.z+Math.sin(a)*r,fx:o.x,fz:o.z,T:-1,to:9,dur,wall:k==='shop',ph:k==='shop'&&Math.random()<.18?1:0};return true}
/* ---------- hordes ----------
   A horde comes in groups, each down a street of its own, and one street is left open when it sets off. The front walks straight at you. Flanks come up
   their own streets and wait round the corner until the front is close. The cut-off heads for where you are running to.
   None of them knows where you are: they share the last place you were seen or heard (K), and search the streets around it when you are not there. */
const HD={g:[],K:{x:0,z:0,t:0,sure:false},free:-1,tick:0,wait:0};
function hear(x,z,R){if(!waveOn)return;const R2=R*R;for(const q of zombies)if(q.grp&&!q.dead&&(q.x-x)**2+(q.z-z)**2<R2){const K=HD.K;if(K.sure&&K.t<1)return;K.x=x;K.z=z;K.t=0;K.sure=false;return}}
// the way to node n from everywhere within half a kilometre, for one group
function route(G,n){if(G.n===n)return;G.n=n;const D=G.dist,X=G.nxt;D.fill(1e9);if(n<0)return;D[n]=0;X[n]=n;fq.length=0;fq.push(n);
  for(let qi=0;qi<fq.length;qi++){const u=fq[qi],a=ADJ[u],du=D[u];if(du>520)continue;for(let k=0;k<a.length;k++){const v=a[k],nd=du+Math.hypot(NX[u]-NX[v],NZ[u]-NZ[v]);if(nd<D[v]-.01){D[v]=nd;X[v]=u;fq.push(v)}}}}
// the streets that lead to you: possible starting points grouped by where their way in passes at about 60 m (further out if few streets fork that close)
function gates(){let L;for(const r of[60,80,100]){L=gatesAt(r);if(L.length>2)break}return L}
function gatesAt(r){const L=[];for(const n of activeNodes){const dn=dist[n];if(!(dn>105&&dn<200)||(NX[n]-P.x)**2+(NZ[n]-P.z)**2<80*80)continue;let m=n,k=0;while(dist[m]>r&&k++<400&&nxt[m]>=0&&nxt[m]!==m)m=nxt[m];
    let q=L.find(q=>(NX[q.m]-NX[m])**2+(NZ[q.m]-NZ[m])**2<20*20);if(!q)L.push(q={m,c:[],a:Math.atan2(NX[m]-P.x,NZ[m]-P.z)});q.c.push(n)}
  return L}
const adiff=(a,b)=>Math.abs(Math.atan2(Math.sin(a-b),Math.cos(a-b)));
// c infected come into one of those streets as a group
function enter(q,c,role,o){const n=q.c[rnd(q.c.length)|0],G={role,state:'go',n:-2,at:n,gate:q.m,c,x:NX[n],z:NZ[n],lead:999,hold:0,via:-1,s:-1,sT:0,ahead:-1,dist:o?o.dist:new Float32Array(NX.length),nxt:o?o.nxt:new Int32Array(NX.length)},R=Math.sqrt(c)*.8;
  route(G,nearestNode(HD.K.x,HD.K.z,true));HD.g.push(G);
  for(let i=0;i<c;i++){const z=spawnZombieAt(n,60),a=rnd(6.283),r=Math.sqrt(Math.random())*R;z.x=NX[n]+Math.cos(a)*r;z.z=NZ[n]+Math.sin(a)*r;if(inBuilding(z.x,z.z)){z.x=NX[n]+rnd(-1.5,1.5);z.z=NZ[n]+rnd(-1.5,1.5)}z.wave=wave;z.grp=G;z.node=n;
    if(z.type===0&&Math.random()<Math.min(.22,.03*wave)){z.type=2;z.sp=rnd(2.4,3.1);z.hp=55}}}
function startWave(){
  let gs=gates();if(!gs.length){const c=[];for(const n of activeNodes){const e=(NX[n]-P.x)**2+(NZ[n]-P.z)**2;if(dist[n]<1e8&&e>70*70&&e<220*220)c.push(n)}if(c.length)gs=[{m:-1,c,a:0}]}
  if(!gs.length){waveT=8;return}
  wave++;const N=Math.min(200,100+(wave-1)*20),want=wave<3?2:wave<6?3:4,k=Math.max(1,Math.min(want,gs.length-1)),use=[gs.splice(rnd(gs.length)|0,1)[0]];
  // the cut-off takes the street you are facing, the rest whatever is furthest from those already taken
  while(use.length<k){let b=0,bs=-1;gs.forEach((q,i)=>{const s=use.length===1?Math.PI-adiff(q.a,P.yaw)+.5*adiff(q.a,use[0].a):Math.min(...use.map(u=>adiff(q.a,u.a)));if(s>bs){bs=s;b=i}});use.push(gs.splice(b,1)[0])}
  HD.free=gs.length?gs[rnd(gs.length)|0].m:-1;
  if(zombies.length+N>ZMAX+90){let need=zombies.length+N-(ZMAX+90);for(let i=zombies.length-1;i>=0&&need>0;i--){const z=zombies[i];if(!z.wave&&z.alert<=0&&(z.x-P.x)**2+(z.z-P.z)**2>110*110){zombies[i]=zombies[zombies.length-1];zombies.pop();need--}}}
  for(const z of zombies)z.grp=null;const ON=HD.g;HD.g=[];HD.K={x:P.x,z:P.z,t:0,sure:false};HD.tick=0;
  HD.wait=k<2&&gs.length?Math.round(N*.4):0;   // only two ways in: part of the horde comes by the other one, but later
  const M=N-HD.wait,front=k>1?Math.round(M*.45):M,side=Math.round((M-front)/Math.max(1,k-1));
  use.forEach((q,i)=>enter(q,i?i===k-1?M-front-side*(k-2):side:front,i===0?'front':i===1?'cut':'flank',ON[i]));
  const F=HD.g[0];waveOn=true;waveN=N;waveLeft=N;waveAge=0;waveX=F.x;waveZ=F.z;
  sfx.siren();callPolice(F.at);
}
function updHorde(dt){const K=HD.K,L=HD.g;K.t+=dt;for(const G of L){G.c=0;G.sx=G.sz=0;G.lead=999;G.see=false}
  for(const z of zombies){const G=z.grp;if(!G||z.dead)continue;G.c++;G.sx+=z.x;G.sz+=z.z;const d=Math.hypot(z.x-K.x,z.z-K.z);if(d<G.lead)G.lead=d;if(z.see&&(z.x-P.x)**2+(z.z-P.z)**2<2500)G.see=true}
  if(L.some(G=>G.see)){K.x=P.x;K.z=P.z;K.t=0;K.sure=true}
  else if(K.t>25){const a=rnd(6.283),r=rnd(8,25);K.x=P.x+Math.cos(a)*r;K.z=P.z+Math.sin(a)*r;K.t=8;K.sure=false;for(const G of L)G.s=-1}   // nobody has seen you for a while: they pick up your trail again, roughly
  const big=L.reduce((a,b)=>b.c>a.c?b:a,L[0]),front=L[0].c?L[0]:big;
  for(const G of L){if(!G.c)continue;G.x=G.sx/G.c;G.z=G.sz/G.c;
    if(G.c<8&&G!==big){for(const z of zombies)if(z.grp===G){z.grp=big;z.node=-1}G.c=0;continue}   // a handful left: they join the largest group
    if(K.t<1)G.s=-1;
    if(G===front||G.see)G.state='close';
    else if(G.state==='go'&&G.lead<45&&G.via<0){G.state='hold';G.hold=0}
    else if(G.state==='hold'){G.hold+=dt;if(front.lead<30||G.hold>25||waveAge>80)G.state='close'}
    else if(G.state==='close'&&G.lead>75)G.state='go';   // you broke through: round the side again
    if(G.via>=0&&(G.x-NX[G.via])**2+(G.z-NZ[G.via])**2<15*15)G.via=-1}
  if(HD.free>=0&&waveAge>50){const G=L.find(G=>G!==front&&G.c&&G.state!=='close')||(L.length>2?L.find(G=>G!==front&&G.c):null);if(G){G.via=HD.free;G.state='go'}HD.free=-1}   // the street left open does not stay open
  if(HD.wait&&waveAge>20){const gs=gates(),a=Math.atan2(front.x-P.x,front.z-P.z);if(gs.length){let b=gs[0];for(const q of gs)if(adiff(q.a,a)>adiff(b.a,a))b=q;enter(b,HD.wait,'flank');HD.wait=0;sfx.siren()}}
  // one group a tick looks at its route again
  const G=L[HD.tick++%L.length];if(!G.c)return;let n=-1;G.ahead=-1;
  if(G.via>=0)n=G.via;
  else if(G.role==='cut'&&K.sure&&K.t<5&&P.speed>3.5&&G.lead>25){let b=-1,bs=1e9;const ha=P.car?P.car.a:Math.atan2(Math.sin(P.by),Math.cos(P.by)),x=P.x+Math.sin(ha)*45,z=P.z+Math.cos(ha)*45;for(const m of activeNodes){if(dist[m]>110)continue;const e=(NX[m]-x)**2+(NZ[m]-z)**2;if(e<bs){bs=e;b=m}}n=G.ahead=b}
  if(n<0&&K.t>4&&(G.s>=0||G.lead<9)){G.sT-=dt*L.length;if(G.s<0||G.sT<=0||(G.x-NX[G.s])**2+(G.z-NZ[G.s])**2<40){let b=-1;for(let i=0;i<30&&b<0;i++){const m=activeNodes[rnd(activeNodes.length)|0],e=(NX[m]-K.x)**2+(NZ[m]-K.z)**2;if(e>200&&e<4200)b=m}G.s=b;G.sT=10}n=G.s}   // not here: try the streets around
  route(G,n>=0?n:nearestNode(K.x,K.z,true))}
function updWave(dt){updPolice(dt);updAmbient(dt);updFlow(dt);
  if(waveOn){waveAge+=dt;waveChk-=dt;if(waveChk>0)return;waveChk=.5;updHorde(.5);let c=0,sx=0,sz=0;for(const z of zombies)if(z.wave===wave&&!z.dead){c++;sx+=z.x;sz+=z.z}waveLeft=c+=HD.wait;if(c>HD.wait){waveX=sx/(c-HD.wait);waveZ=sz/(c-HD.wait)}
    if(c<=Math.max(2,waveN*.1)){endWave();waveT=45;sfx.drop()}
    else if(waveAge>200){endWave();waveT=25}}
  else{waveT-=dt;if(waveT<=0)startWave()}
}
function endWave(){waveOn=false;HD.wait=0;for(const z of zombies)z.grp=null}
function bite(q,z){if(P.host===q)P.host=null;q.vl=null;q.vy=0;q.ang=0;q.cor=0;q.aim=0;unseat(q);evt(q.x,q.z,26,.6,'scream');if(q.bag){q.bag=false;dropBag(q)}if(q.pole){q.pole.busy=false;q.pole=null}q.cl=0;q.pose=0;q.hidden=false;q.phone=0;q.state='dead';q.t=rnd(4.5,8);q.fall=0;{const r=Math.random();q.dk=r<.5?'DB':r<.75?'DS':'DF';q.yaw=q.dk==='DF'?Math.atan2(q.x-z.x,q.z-z.z):Math.atan2(z.x-q.x,z.z-q.z)}z.feed=2.4;z.yaw=Math.atan2(q.x-z.x,q.z-z.z);z.prey=null;burst(q.x,1.3,q.z,10,0,2,3,.8);decal(q.x,q.z,.6,0x3a0404);const d=Math.hypot(q.x-P.x,q.z-P.z);if(d<45)from(q.x,q.z,q.gy).scream(clamp(1.4-d/40,.3,1.3))}
function step(dt){const dt0=dt,sf2=Q.sf*Q.sf;
  frameN++;tday+=dt/CYCLE;screamT-=dt;
  if(tday>=1){tday-=1;day++;newDrop();sfx.drop()}
  const sy=Math.sin(P.yaw),cy=Math.cos(P.yaw),fx=sy,fz=cy,rx=-cy,rz=sy;
  let ix=input.mx,iy=input.my,il=Math.hypot(ix,iy);if(il>1){ix/=il;iy/=il;il=1}
  const aiming=input.aim&&P.rel<=0&&!(P.sit||P.cl>0||P.car||P.sc||P.dn>0);P.aimK+=((aiming?1:0)-P.aimK)*Math.min(1,dt*11);
  const busy=!!(P.sit||P.cl>0||P.car||P.vl||P.sc||P.dn>0);hornT-=dt;updBody(dt);
  if(P.sit){P.sitT+=dt;if(il>.5&&P.sitT>.4)useDone({k:'up'});else{P.hp=Math.min(Math.max(P.hp,60),P.hp+1.5*dt)}}
  if(P.cl>0){P.cl=Math.min(P.pole?P.pole.h:0,P.cl+dt*1.6);if(P.st<=0||!P.pole){toast('You lost your grip',1400);useDone({k:'down'})}}
  if(P.car)drive(dt,ix,iy);if(P.sc)ride(dt,ix,iy);updRide(dt);
  if(busy||P.act){il=0;ix=iy=0}
  if(P.act){const A=P.act,T=A.T;A.t+=dt;if(input.mx||input.my||P.hurtT>.9||(T.x-P.x)**2+(T.z-P.z)**2>(T.reach+.6)**2)P.act=null;
    else{if(T.k==='shop'&&T.o.shut&&A.t>A.n){A.n+=.9;sfx.sheet();alertNear(P.x,P.z,36,12,true);evt(P.x,P.z,14,.25,'bang')}if(A.t>=T.hold){P.act=null;useDone(T)}}}
  const free=!(aiming||input.fire||input.auto||P.cd>-.9||P.melee>0);   // hands free: turn and run the way you push the stick; weapon up: face where you aim and side-step
  if(P.st<=1)P.tired=true;else if(P.st>=50)P.tired=false;   // out of breath: walk until half the stamina is back, then the run resumes by itself if it is still held
  const run=input.run&&!P.cr&&!aiming&&!P.tired&&!P.host&&il>.5&&(free||iy>-.2);let sp=(run?5.6:3.1)*(P.rel>0?.9:1)*(iy<-.3&&!free?.7:1)*mix(1,.5,P.aimK);if(P.grab>0)sp*=.45;if(P.host)sp*=.72;if(P.cr)sp*=.5;if(P.carry)sp*=KIND[P.carry.kind].slow;
  P.st=clamp(P.st+(P.cl>0?-7:P.sit?30:run?-16:11)*dt,0,100);P.moving=il;P.speed=P.sc?Math.abs(P.sc.v):sp*il;
  const gr=grade(P.x,P.z,fx*iy+rx*ix,fz*iy+rz*ix,P.gy);sp*=slow(gr);if(run&&gr>.04)P.st=Math.max(0,P.st-gr*60*dt);   // uphill is slower, and running up tires you sooner
  P.x+=(fx*iy+rx*ix)*sp*dt;P.z+=(fz*iy+rz*ix)*sp*dt;
  if(!busy){const mv=free&&il>.15;let dy=(mv?Math.atan2(fx*iy+rx*ix,fz*iy+rz*ix):P.yaw)-P.by;dy=Math.atan2(Math.sin(dy),Math.cos(dy));P.by+=dy*Math.min(1,dt*(mv?9:free?3:16));P.turn=mv?dy:0;
    if(il>.2&&P.airK<.5){P.stepT-=dt*(run?3.2:P.cr?1.3:2.05)*il;if(P.stepT<=0){P.stepT=1;step1(run,P.cr)}}}if(!busy){relevel(P);collide(P,.4,P.y)}P.x=clamp(P.x,-HX+1.5,HX-1.5);P.z=clamp(P.z,-HZ+1.5,HZ-1.5);
  P.cd-=dt;P.mcd-=dt;if(P.rel>0){P.rel-=dt;if(P.rel<=0)finishReload()}
  // recoil settles back, spread tightens
  {const r=P.rec*Math.min(1,dt*7);P.pitch-=r;P.rec-=r;P.bloom=Math.max(0,P.bloom-dt*.07)}
  relevel(P);HK.x=P.gy;camPose(dt);updLoose(dt);updWave(dt);
  if(TOUCH&&!P.carry&&AIM.z&&P.aimK>.6&&AIM.dist<45)input.auto=true;else input.auto=false;
  if(P.carry){if(input.fire){throwIt();input.fire=input.held=false}}
  else if(input.fire||input.auto){if(P.car){honk();input.fire=false}else if(busy&&!P.sc||P.act){if(P.cl>0&&input.fire){toast('You need both hands',1200);input.fire=false}}else{fire();if(!WEAP[P.w].auto&&!TOUCH&&P.mags[P.w]>0)input.fire=false}}
  P.melee=Math.max(0,P.melee-dt);P.hurtT=Math.max(0,P.hurtT-dt*1.6);P.grab=Math.max(0,P.grab-dt);hitT=Math.max(0,hitT-dt);if(hitT<=0)hitHead=false;
  if(run&&frameN%20===0)alertNear(P.x,P.z,16,12,true);
  tileT-=dt;if(tileT<=0){tileT=.5;updateTiles()}
  if(tilesDirty){tilesDirty=false;activeNodes=[];for(const t of tiles.values())if(t.state==='ready'){const a=nodesByTile.get(t.k);if(a)for(const n of a)activeNodes.push(n)}}
  flowT-=dt;if(flowT<=0){flowT=.5;flow(P.x,P.z)}
  spawnT-=dt;if(grace>0){grace-=dt;spawnT=.3}   // the first half minute is still an ordinary evening
  if(spawnT<=0&&activeNodes.length){spawnT=.3;const target=Math.min(ZMAX,activeNodes.length*DENS*(1+.15*(day-1))*1.2);
    if(zombies.length<target)for(let t=0;t<6;t++){const n=activeNodes[rnd(activeNodes.length)|0],d2=(NX[n]-P.x)**2+(NZ[n]-P.z)**2;if(d2<75*75||(d2<150*150&&los(NX[n],NZ[n],P.x,P.z)))continue;   // never appear in plain view
      const c=1+(rnd(5)|0);for(let i=0;i<c;i++)spawnZombieAt(n,d2<200*200?20:0);break}}
  // the neighbour grids are rebuilt every other frame: queries read live positions and check distances themselves, so a grid one frame old
  // only means that somebody who has just changed cell is found a frame late
  if(frameN&1||!gridOK){gridOK=true;gX0=P.x-GN*GC/2;gZ0=P.z-GN*GC/2;gHead.fill(-1);const gx0=gX0,gz0=gZ0;
  for(let i=0;i<zombies.length&&i<gNext.length;i++){const z=zombies[i];if(z.dead)continue;const cx=Math.floor((z.x-gx0)/GC),cz=Math.floor((z.z-gz0)/GC);if(cx<0||cz<0||cx>=GN||cz>=GN)continue;const k=cz*GN+cx;gNext[i]=gHead[k];gHead[k]=i}
  zC.build(zombies,P.x,P.z,z=>!z.dead);pG.build(people,P.x,P.z,q=>q.state!=='dead'&&q.state!=='bus')}
  const gx0=gX0,gz0=gZ0;
  let near=0,losBudget=24;
  for(let i=zombies.length-1;i>=0;i--){const z=zombies[i];
    const fz=(z.x-P.x)**2+(z.z-P.z)**2>sf2;if(fz&&((i+frameN)&1))continue;const dt=fz?dt0*2:dt0;   // a long way off: every other frame with a double time step, like the crowd
    if(z.dead){relevel(z);z.fall=Math.min(1,z.fall+dt*(z.dk==='DB'?.85:1.3));z.x+=z.kx*dt;z.z+=z.kz*dt;const kd=Math.exp(-6*dt);z.kx*=kd;z.kz*=kd;
      if(z.fall>=1&&!z.pool){z.pool=1;const sg=z.dk==='DF'?.8:z.dk==='DB'?-.45:-.8;decal(z.x+Math.sin(z.yaw)*sg*z.s,z.z+Math.cos(z.yaw)*sg*z.s,rnd(.5,.85),0x2a0303)}z.gone-=dt;if(z.gone<=0){zombies[i]=zombies[zombies.length-1];zombies.pop()}continue}
    if(z.rise>0){z.rise-=dt*(z.dk==='DB'?.4:.55);if(z.rise>0)continue;   // getting up off the ground; the recorded get-up finishes a step away from where the body lay
      if(z.dk==='DB'){const e=CLIP.RB.end,c=Math.cos(z.yaw),s=Math.sin(z.yaw);z.x+=(e[0]*c+e[1]*s)*z.s;z.z+=(-e[0]*s+e[1]*c)*z.s;z.yaw+=e[2];z.ca=null;z.lr=undefined}}
    if(z.hit>0)z.hit-=dt;z.act=0;
    relevel(z);const dx=P.x-z.x,dz=P.z-z.z,gap=Math.abs(P.gy-z.gy),d2=dx*dx+dz*dz+(gap>3?gap*gap:0);if(z.wave)z.alert=Math.max(z.alert,30);
    if(d2>160*160&&z.alert<=0&&(i+frameN)%8)continue;
    const d=Math.sqrt(d2),zdt=(d>160&&z.alert<=0)?dt0*8:dt;
    if(d<22)near++;
    if(d<50){z.losT-=dt;if(z.losT<=0&&losBudget>0){losBudget--;z.losT=.45+rnd(.2);z.see=!P.hid&&!(P.cr&&((d>11&&z.alert<=0)||lowCover(P.x,P.z,z.x,z.z)))&&los(z.x,z.z,P.x,P.z,z.gy,P.gy);if(z.see&&(d<36||z.alert>0))z.alert=Math.max(z.alert,25)}}else z.see=false;
    if(d<(P.cr?2.5:7)&&!P.hid)z.alert=Math.max(z.alert,15);if(z.shv>0)z.shv-=zdt;
    // hunt the nearest living person
    if(d<130){z.pt-=zdt;if(z.pt<=0){z.pt=.5+rnd(.3);let bd=121,bp=null,bb=64,bait=null;pG.near(z.x,z.z,4,q=>{if(q.state==='held')return;const e=(q.x-z.x)**2+(q.z-z.z)**2;if(q.cl>1){if(e<bb){bb=e;bait=q}return}if(q.hidden&&e>6)return;if(e<bd){bd=e;bp=q}},z.gy);z.prey=bp;if(bp)z.alert=Math.max(z.alert,8);else if(bait){z.bx=bait.x;z.bz=bait.z;z.bt=1.6}}}
    let tx,tz,speed,prey=z.prey&&z.prey.state!=='dead'&&z.prey.state!=='held'&&!z.prey.gone&&!(z.prey.cl>1)&&sameLv(z.prey,z)?z.prey:null,e2=1e9;
    if(prey){e2=(prey.x-z.x)**2+(prey.z-z.z)**2;if(e2>196||(z.see&&d2<e2&&!(z.shv>0)))prey=null}
    if(z.feed>0){z.feed-=zdt;tx=z.x;tz=z.z;speed=0}
    else if(prey){tx=prey.x;tz=prey.z;speed=(z.type===2?z.sp:z.sp*(e2<20?2.5:1.7))*1.3;z.node=-1;if(e2<3.5){z.act=1;if(!z.at&&z.atk<=0){z.atk=rnd(.9,1.4);startAt(z,CLAWS);z.at.show=true}}if(e2<.75&&(!(prey.aim>0)||Math.random()<zdt*(prey.fight?.4:.8)))bite(prey,z)}
    else if(z.bt>0&&!z.see){z.bt-=zdt;tx=z.bx;tz=z.bz;speed=(tx-z.x)**2+(tz-z.z)**2>1.3?z.sp*1.3:0}
    else if(z.alert>0){z.alert-=zdt;speed=(z.type===2?z.sp:z.sp*1.25)*1.3;
      if(z.see&&d<50){tx=P.x;tz=P.z;z.node=-1}
      else{const H=z.grp,D=H?H.dist:dist,X=H?H.nxt:nxt;if(z.node<0)z.node=nearestNode(z.x,z.z,d<120,z.gy);
        if(H&&H.state==='hold'){tx=z.x;tz=z.z;speed=0}   // waiting round the corner
        else if(z.node>=0&&D[z.node]<1e8){if((NX[z.node]-z.x)**2+(NZ[z.node]-z.z)**2<2.2)z.node=X[z.node];tx=NX[z.node];tz=NZ[z.node];
          if(H&&z.node===H.n){const q=H.s>=0||H.via>=0||H.ahead>=0?null:HD.K,a=z.lp+z.wob*9;tx=(q?q.x:tx)+Math.cos(a)*2.5;tz=(q?q.z:tz)+Math.sin(a)*2.5}}   // the last few metres: spread out over the place itself
        else{tx=z.x;tz=z.z;speed=0}}
    }else{z.wait-=zdt;speed=0;
      if(z.wait<0){if(z.node<0)z.node=nearestNode(z.x,z.z,false,z.gy);
        if(z.node>=0){tx=NX[z.node];tz=NZ[z.node];speed=z.sp*.45;if((tx-z.x)**2+(tz-z.z)**2<4){const a=ADJ[z.node];if(Math.random()<.5&&a.length)z.node=a[rnd(a.length)|0];z.wait=rnd(4,22)}}}
      if(speed===0){tx=z.x;tz=z.z}
    }
    let vx=tx-z.x,vz=tz-z.z;const vl=Math.hypot(vx,vz);if(z.hit>0)speed*=.25;
    z.atk-=zdt;
    // the swing starts when you are in reach; it only hurts if you still are when it comes round
    const reach=.95*z.s+.3+(P.car?1.6:0),bare=z.alert>0||!P.hid;
    if(z.at){const show=z.at.show;if(tickAt(z,zdt)&&!show&&d<reach+.3&&bare){if(P.car){if(Math.abs(P.car.v)<1.5)carHit()}else if(P.cl<=1.2&&P.y<1){const h=P.host;if(h&&(z.x-P.x)*Math.sin(P.yaw)+(z.z-P.z)*Math.cos(P.yaw)>-.35*d){burst(h.x,1.3,h.z,8,0,2,3,.7);from(h.x,h.z,h.gy).scream(1.2);evt(h.x,h.z,20,.5,'scream');if(--h.hp3<=0){P.host=null;bite(h,z)}}else{hurtP(z.dmg);P.grab=.5;burst(P.x,1.3,P.z,4,0,1.5,2,.5)}}}}
    if(d<reach&&bare){z.act=1;if(z.atk<=0&&!z.at){z.atk=1.1;startAt(z,CLAWS);if(Math.random()<.6)from(z.x,z.z,z.gy).attack()}speed=0}else if(z.at)speed*=.35;
    if(vl>.05&&speed>0){vx/=vl;vz/=vl;if(!fz)speed*=slow(grade(z.x,z.z,vx,vz,z.gy));z.lp+=zdt*(1.3+z.sp*.7);if(vl>1.2){const sw=Math.sin(z.lp)*z.wob,cw=Math.cos(sw),sn=Math.sin(sw),ox=vx*cw-vz*sn;vz=vx*sn+vz*cw;vx=ox}speed*=.62+.55*Math.max(0,Math.sin(z.lp*2+1));z.roll=Math.sin(z.lp)*.1+z.lean;
      z.ck=speed>2.5?'HJ':speed>1.25?'ZM':z.limp?'ZL':'ZW';z.x+=vx*speed*zdt;z.z+=vz*speed*zdt;z.cyc=(z.cyc+zdt*speed/(CLIP[z.ck].dist*z.s))%1;z.mv=1;let dy=Math.atan2(vx,vz)-z.yaw;dy=Math.atan2(Math.sin(dy),Math.cos(dy));z.yaw+=dy*Math.min(1,zdt*5)}
    else{z.mv=0;z.roll=z.lean+Math.sin(z.cyc*6.28)*.03;z.cyc=(z.cyc+zdt*(z.act?1.5:z.feed>0?.6:.22))%1;if(z.alert>0&&d<3){let dy=Math.atan2(dx,dz)-z.yaw;dy=Math.atan2(Math.sin(dy),Math.cos(dy));z.yaw+=dy*Math.min(1,dt*5);z.mv=1}}
    if(z.kx||z.kz){z.x+=z.kx*dt;z.z+=z.kz*dt;z.kx*=Math.exp(-8*dt);z.kz*=Math.exp(-8*dt);if(Math.abs(z.kx)+Math.abs(z.kz)<.02)z.kx=z.kz=0}
    if(d<72){
      const cx=Math.floor((z.x-gx0)/GC),cz=Math.floor((z.z-gz0)/GC);
      if(cx>0&&cz>0&&cx<GN-1&&cz<GN-1)for(let oz=-1;oz<=1;oz++)for(let ox=-1;ox<=1;ox++){let j=gHead[(cz+oz)*GN+cx+ox];while(j>=0){if(j!==i&&j<zombies.length){const b=zombies[j];if(!b.dead&&sameLv(b,z)){const ex=b.x-z.x,ez=b.z-z.z,q2=ex*ex+ez*ez,R=.4*(z.s+b.s);if(q2<R*R&&q2>1e-6){const e=Math.sqrt(q2),p=(R-e)*.5;z.x-=ex/e*p;z.z-=ez/e*p}if(z.alert>4&&b.alert<=0&&q2<25&&Math.random()<.02)b.alert=z.alert*.8}}j=gNext[j]}}
      collide(z,.36*z.s);if(z.alert>0&&!((i+frameN)&31))batter(z);
      if(z.alert>0&&!z.see&&!prey){z.stuck+=dt;if(z.stuck>2){if((z.x-z.lx)**2+(z.z-z.lz)**2<.1)z.node=-1;z.lx=z.x;z.lz=z.z;z.stuck=0}}
    }
  }
  groanT-=dt;if(groanT<=0&&near>0){groanT=rnd(.6,2)/Math.min(4,1+near*.2);{let b=null;for(let i=0;i<40&&!b;i++){const z=zombies[rnd(zombies.length)|0];if(z&&!z.dead&&(z.x-P.x)**2+(z.z-P.z)**2<22*22)b=z}if(b)from(b.x,b.z,b.gy).groan(Math.min(1.8,.5+near*.08))}}
  // ---- the crowd ----
  for(let i=evts.length-1;i>=0;i--){evts[i].t-=dt;if(evts[i].t<=0)evts.splice(i,1)}
  updBuses(dt);let follow=0;const zNear=(x,z)=>{let c=0;zC.near(x,z,0,()=>{c++});return c};
  for(let i=people.length-1;i>=0;i--){const q=people[i];
    const fd=(q.x-P.x)**2+(q.z-P.z)**2>sf2;if(fd&&((i+frameN)&1))continue;relevel(q);const dt=fd?dt0*2:dt0;   // a long way off: stepped every other frame with a double time step; at that distance it cannot be told apart
    if(q.state==='dead'){q.fall=Math.min(1,q.fall+dt*(q.dk==='DB'?.85:1.25));q.t-=dt;
      if(q.t<=0){if(zombies.length<ZMAX+140){const n=nearestNode(q.x,q.z,false,q.gy);if(n>=0){const z=spawnZombieAt(n,14,q.rig);z.gy=q.gy;z.rb=q.rb;z.x=q.x;z.z=q.z;z.s=q.s;z.yaw=q.yaw;z.h1=q.h1;z.h2=q.h2;z.la=q.la;z.lf=q.lf;z.c0=q.c0;z.c1=q.c1;z.c2=q.c2;z.dk=q.dk;z.rise=1;z.ca=q.ca;z.lr=q.lr;if(q.kid||Math.random()<.12){z.type=2;z.sp=rnd(2.3,3);z.hp=q.kid?35:55}}}rmPerson(i)}
      else if(q.noTurn&&q.t<1e9-25)rmPerson(i);continue}
    if(q.state==='held'){   // the person you are holding in front of you
      if(P.host!==q||P.car||P.cl>0||P.sit||state!=='play'||(q.heldT-=dt)<=0)freeHost(q,true);
      else{const sn=Math.sin(P.yaw),cs=Math.cos(P.yaw),mv=P.moving>.2;q.x=P.x+sn*.52;q.z=P.z+cs*.52;q.yaw=P.yaw+Math.sin(performance.now()/130+q.bagH*9)*.2;q.moving=mv?1:0;q.sp=mv?1.4:0;q.v=0;q.cyc=(q.cyc+dt*(mv?1.3:.6))%1;q.aim=0}
      continue}
    if(q.state==='bus'){follow++;if(!P.car||!P.car.bus){q.state='follow';q.node=-1}continue}
    if(q.cop){copAI(q,dt);continue}
    if(q.vl){const v=q.vl;v.t+=dt;const k=Math.min(1,v.t/v.T),e=k*k*(3-2*k);q.x=mix(v.x0,v.x1,e);q.z=mix(v.z0,v.z1,e);q.vy=Math.sin(k*Math.PI)*v.h;q.yaw=Math.atan2(v.x1-v.x0,v.z1-v.z0);q.moving=1;q.sp=4.2;q.v=3;q.cyc=(q.cyc+dt*1.6)%1;if(k>=1){q.vl=null;q.vy=0;q.node=-1;q.stk=0}continue}   // over the bonnet
    if(q.ang>0){angryAI(q,dt);continue}
    if(q.cor>0){q.cor-=dt;if(q.cor>0&&fightAI(q,dt))continue;q.cor=0;q.aim=0;q.state='panic';q.fear=rnd(6,12);q.node=-1;q.seenT=0}
    if(q.fight||q.hasKid){if((q.alarm>.25||q.state==='panic'||q.state==='wary')&&fightAI(q,dt))continue;q.aim=0}
    const dx=P.x-q.x,dz=P.z-q.z,gap=Math.abs(P.gy-q.gy),d2=dx*dx+dz*dz+(gap>3?gap*gap:0);q.moving=0;q.sp=0;if(d2<.5&&!P.car&&!q.pose){const d=Math.sqrt(d2)||.01,k=(.72-d)*.5;q.x-=dx/d*k;q.z-=dz/d*k}   // you shoulder through a crowd
    if(d2>175*175){if(q.state==='follow'&&d2>260*260)rmPerson(i);continue}
    const d=Math.sqrt(d2);q.seenT+=dt;
    if(q.guard&&q.guard.state==='bus'&&P.car&&P.car.bus){q.state='bus';P.car.pax.push(q);continue}
    if(q.guard){const gq=q.guard; // a child stays glued to its adult; a couple walks side by side
      if(gq.gone)q.guard=null;
      else if(gq.state==='dead'){q.guard=null;q.pose=0;q.hidden=false;if(q.kid){q.kind='hide';q.state='calm';q.alarm=.9;q.wait=rnd(1.5,4);if(d<45)from(q.x,q.z,q.gy).scream(1.2)}else{q.thX=gq.x;q.thZ=gq.z;react(q,d)}}
      else{const ox=q.kid?Math.cos(q.bagH*6.28)*.6:-Math.cos(gq.yaw)*.72,oz=q.kid?Math.sin(q.bagH*6.28)*.6:Math.sin(gq.yaw)*.72,ex=gq.x+ox-q.x,ez=gq.z+oz-q.z,el=Math.hypot(ex,ez),gs=gq.state;
        q.state=gs==='follow'||gs==='climb'||gs==='stun'||gs==='held'?'panic':gs==='sit'?'calm':gs;q.pose=0;q.hidden=false;
        if(el>.4){const s=Math.min(5.4,el*3+gq.sp*.6);q.x+=ex/el*s*dt;q.z+=ez/el*s*dt;q.sp=s;q.moving=1;q.cyc=(q.cyc+dt*Math.max(.2,s/((s>3.4?CLIP.HR:s>1.9?CLIP.HJ:CLIP.HW).dist*q.s)))%1;turn(q,ex,ez,dt*10);collide(q,.25)}
        else{q.cyc=(q.cyc+dt*.4)%1;if(gq.pose===1||gq.cl>.5){q.pose=1;q.hidden=gq.hidden}else turn(q,Math.sin(gq.yaw),Math.cos(gq.yaw),dt*3)}
        continue}}
    if((i+frameN)%6===0&&d<130)notice(q,d);
    const st=q.state;
    if(st==='calm'){q.wait-=dt;
      if(q.wtr){if(q.wait<0){const tg=q.wtr[q.wi],l=go(q,tg[0],tg[1],1.5,dt,3);if(l<1){q.wi=(q.wi+1+(rnd(2)|0))%q.wtr.length;q.wait=rnd(2,6)}}else q.cyc=(q.cyc+dt*.4)%1}
      else if(q.chat){turn(q,q.chat[0]-q.x,q.chat[1]-q.z,dt*4);q.cyc=(q.cyc+dt*.4)%1;if(q.wait<0)q.chat=null}
      else if(q.so){const o=q.so;   // using something in the street: walk up to it, face it, do the thing for a while, move on
        if(o.T<0){const l=go(q,o.x,o.z,q.walk,dt,1.2);if(l<.6||(o.to-=dt)<0){o.T=o.dur;if(o.wall){let wd=7,ba=q.yaw;for(let k=0;k<8;k++){const cx=Math.cos(k*.7854),cz=Math.sin(k*.7854),w=rayWalls(q.x,q.z,cx,cz,7);if(w<wd){wd=w;ba=Math.atan2(cx,cz)}}o.fx=q.x+Math.sin(ba)*3;o.fz=q.z+Math.cos(ba)*3}if(o.ph)q.phone=o.ph}}
        else{turn(q,o.fx-q.x,o.fz-q.z,dt*4);q.cyc=(q.cyc+dt*.4)%1;o.T-=dt;if(o.T<=0){if(o.ph)q.phone=0;q.so=null;q.wait=0;q.node=-1}}}
      else if(q.wait<0){if(q.node<0||q.tx===undefined){const n=nearestNode(q.x,q.z,false,q.gy);if(n<0)q.wait=3;else walkTo(q,n)}
        if(q.node>=0&&q.tx!==undefined){const l=go(q,q.tx,q.tz,q.walk,dt,2.5);
          if(l<1.3){const a=ADJ[q.node],c=a.filter(v=>nodeW[v]>=1&&v!==q.prev),pv=q.node;let nn=-1;if(!q.plan&&!q.noplan)mkPlan(q);if(q.gf){nn=q.gf.nxt[q.node];if(q.gf.dist[q.node]<14||nn<0){nn=-1;arrive(q)}}
            if(nn>=0){}else if(c.length&&Math.random()<.8)nn=c[rnd(c.length)|0];else{const c2=a.filter(v=>v!==q.prev);nn=c2.length?c2[rnd(c2.length)|0]:a.length?a[0]:-1}
            q.prev=pv;if(nn>=0)walkTo(q,nn);const r=Math.random(),busy=q.kind==='obliv'||q.kind==='shop';
            if(q.state!=='calm'){}else if(!busy&&!q.guard&&!q.kid&&!q.wtr&&r<.45&&useSmart(q)){}else if(!busy&&r<.05){q.wait=rnd(3,11);let wd=7,ba=q.yaw;for(let k=0;k<8;k++){const cx=Math.cos(k*.7854),cz=Math.sin(k*.7854),w=rayWalls(q.x,q.z,cx,cz,7);if(w<wd){wd=w;ba=Math.atan2(cx,cz)}}q.face=ba}   // stop at a shop window
            else if(!busy&&r<(q.age===4?.1:.03)&&d<110)trySit(q);
            else if(r>.975&&!q.bag){q.wait=rnd(2,6);q.phone=1;q.face=undefined}}}}
      else{q.cyc=(q.cyc+dt*.4)%1;if(q.face!==undefined)turn(q,Math.sin(q.face),Math.cos(q.face),dt*3);if(q.wait<.2&&q.phone===1&&q.kind!=='obliv')q.phone=0}}
    else if(st==='sit'){const s=q.seat;
      if(!s){q.state='calm';q.pose=0;q.wait=0}
      else if(q.pose!==2){const l=go(q,s.x,s.z,q.walk,dt,2.5);q.wait-=dt;if(l<1.05){q.pose=2;q.x=s.x;q.z=s.z;q.yaw=s.yaw;q.v=0;q.moving=0;q.sp=0}else if(q.wait<0){unseat(q);q.state='calm';q.wait=0}}
      else{q.cyc=(q.cyc+dt*(q.sv?.1+q.bagH*.08:.3))%1;q.sitT-=dt;if(q.sitT<0){const yw=q.yaw;unseat(q);q.x+=Math.sin(yw)*.55;q.z+=Math.cos(yw)*.55;q.state='calm';q.wait=rnd(0,2)}}}
    else if(st==='look'){turn(q,q.thX-q.x,q.thZ-q.z,dt*5);q.cyc=(q.cyc+dt*.4)%1;if(q.kind==='cur'&&(q.thX-q.x)**2+(q.thZ-q.z)**2>170)go(q,q.thX,q.thZ,1,dt,2)}
    else if(st==='wary'||st==='panic'){const pan=st==='panic';
      if(pan){q.fear-=dt;if(q.seenT>5&&((q.x-q.thX)**2+(q.z-q.thZ)**2>1225||q.seenT>12)){q.state='wary';q.alarm=.6;q.calmT=0}   // far enough, nothing behind: slow to a walk
        if(q.tired>0){q.tired-=dt;if(q.tired<=0)q.stam=rnd(7,15)}else{q.stam-=dt;if(q.stam<=0)q.tired=rnd(3,7)}}
      if(fleeStep(q,zNear))go(q,q.tx,q.tz,pan?(q.tired>0?Math.min(q.run,2.3):q.run):Math.min(q.run*.6,q.age===4?1.5:2.3),dt,pan?7:3);else q.cyc=(q.cyc+dt*.4)%1}
    else if(st==='hide'){
      if(!q.hidden){q.fear-=dt;const l=go(q,q.sx,q.sz,q.run,dt,7);let cov=l<.6;if(!cov&&q.fear<-6){for(let k=0;k<8&&!cov;k++)cov=rayWalls(q.x,q.z,Math.cos(k*.7854),Math.sin(k*.7854),1.5)<1.3;if(!cov){q.state='panic';q.fear=rnd(7,13);q.pose=0}}
        if(cov){q.hidden=true;q.pose=1;q.fear=rnd(8,16);turn(q,q.x-q.thX,q.z-q.thZ,9);q.v=0}}
      else{q.cyc=(q.cyc+dt*.5)%1;if(q.thD>300)q.fear-=dt;
        if(q.thD<4.5){q.hidden=false;q.pose=0;q.state='panic';q.node=-1;q.fear=rnd(6,12);q.seenT=0;if(d<40)from(q.x,q.z,q.gy).scream(1)}else if(q.fear<=0){q.hidden=false;q.pose=0;q.state='wary';q.alarm=.4;q.calmT=0;q.node=-1}}}
    else if(st==='climb'){const p=q.pole;
      if(!p){q.state='panic';q.cl=0;q.up=0;q.seenT=0}
      else if(q.up===0){const l=go(q,p.x,p.z,q.run,dt,7);if(l<.8){q.up=1;const vx=p.x-q.x,vz=p.z-q.z,vl=Math.hypot(vx,vz)||1;q.sx=-vx/vl;q.sz=-vz/vl}}
      else{q.x=p.x+q.sx*.3;q.z=p.z+q.sz*.3;q.yaw=Math.atan2(-q.sx,-q.sz);q.cyc=(q.cyc+dt*.6)%1;
        if(q.up===1){q.cl=Math.min(p.h,q.cl+dt*1.5);q.hold-=dt;q.safe=q.thD>260?q.safe+dt:0;if(q.hold<=0||q.safe>8)q.up=2}
        else{q.cl-=dt*2.4;if(q.cl<=0){q.cl=0;q.up=0;p.busy=false;q.pole=null;q.kind='norm';q.node=-1;q.seenT=0;if(q.thD<300){q.state='panic';q.fear=rnd(6,12)}else{q.state='wary';q.alarm=.5;q.calmT=0}}}}}
    else if(st==='stun'){q.stun-=dt;q.x+=q.kx*dt;q.z+=q.kz*dt;const k=Math.exp(-5*dt);q.kx*=k;q.kz*=k;q.moving=1;q.sp=2;q.cyc=(q.cyc+dt*1.7)%1;if(q.stun<=0){q.thX=P.x;q.thZ=P.z;react(q,d);if(q.rage){q.rage=false;if(!(q.thD<36))provoke(q,'“¿Tú de qué vas?”')}}}
    else{follow++;if(d>2.6){let tx=P.x,tz=P.z;
        if(d>8&&!los(q.x,q.z,P.x,P.z,q.gy,P.gy)){if(q.node<0||frameN%30===0)q.node=nearestNode(q.x,q.z,true,q.gy);if(q.node>=0&&dist[q.node]<1e8){if((NX[q.node]-q.x)**2+(NZ[q.node]-q.z)**2<2.5)q.node=nxt[q.node];tx=NX[q.node];tz=NZ[q.node]}}
        go(q,tx,tz,d>7?Math.max(q.run,3.4):Math.min(q.run,3.1),dt,6)}
      else q.cyc=(q.cyc+dt*.4)%1}
    if(d<90&&!q.hidden&&q.cl<=0&&q.pose!==2){if(q.moving||d<25)pG.near(q.x,q.z,1,o=>{if(o===q||o.cl>0)return;const ex=o.x-q.x,ez=o.z-q.z,e2=ex*ex+ez*ez;if(e2<.3&&e2>1e-6){const e=Math.sqrt(e2),p=(.55-e)*.5;q.x-=ex/e*p;q.z-=ez/e*p}},q.gy);
      if(q.moving)collide(q,.34*Math.min(1,q.s))}
    if(!q.moving)q.v=0;
  }
  P.followers=follow;
  for(let i=pickups.length-1;i>=0;i--){const p=pickups[i];
    if((p.x-P.x)**2+(p.z-P.z)**2<1.8&&sameLv(p,P)){if(p.type==='ammo'){P.ammo+=6;toast('+6 rounds',900)}else{if(P.hp>=100)continue;P.hp=Math.min(100,P.hp+35);toast('+35 health',900)}
      sfx.pick();burst(p.x,.8,p.z,8,4,1.5,2.5,.6);scene.remove(p.g);pickups.splice(i,1)}}
  if(drop&&(drop.x-P.x)**2+(drop.z-P.z)**2<6){
    let saved=0;for(let i=people.length-1;i>=0;i--)if((people[i].state==='follow'||people[i].state==='bus')&&Math.hypot(people[i].x-P.x,people[i].z-P.z)<25){rmPerson(i);saved++}
    rescued+=saved;P.ammo+=24+saved*8;P.hp=Math.min(100,P.hp+45);sfx.drop();burst(drop.x,1,drop.z,30,4,3,6,1);
    let msg='Supplies';if(saved)msg+=' · '+saved+(saved>1?' people':' person')+' evacuated';
    if(P.unl<WEAP.length){P.unl++;P.w=P.unl-1;msg+=' · '+WEAP[P.w].n}supply(msg);
    scene.remove(drop.g);drop=null;setTimeout(()=>{if(state==='play'&&!drop)newDrop()},25000)}
  for(const p of props){const o=p.own;if(o&&o.kind==='car'&&o.burn>0&&p===o.parts[0]){o.burn-=dt;if(Math.random()<.6)part(o.x+rnd(-.8,.8),1.2,o.z+rnd(-.8,.8),rnd(-.4,.4),rnd(2,4),rnd(-.4,.4),rnd(.5,1.1),Math.random()<.6?2:3)}}
  let fk=0;const ftm=performance.now()/1e3;for(const t of tiles.values())if(t.state==='ready'&&t.fires)for(const f of t.fires)if((f[0]-P.x)**2+(f[1]-P.z)**2<2500){const fy=f[2]||.9;
    if(fk<flames.length){const s=flames[fk++],w=f[3]?.3:fy>.6?.75:.9,hh=f[3]?.4:fy>.6?1.25:1,fl=Math.sin(ftm*13+f[0]*7)*Math.sin(ftm*7.3+f[1]*3);s.visible=true;s.position.set(f[0]+fl*.03,fy-.12,f[1]);s.scale.set(w*(1+fl*.12),hh*(1+.22*Math.sin(ftm*9+f[1]*5)),1)}
    if(!f[3]&&Math.random()<.1)part(f[0]+rnd(-.18,.18),fy,f[1]+rnd(-.18,.18),rnd(-.2,.2),rnd(1.2,2.6),rnd(-.2,.2),rnd(.4,.9),Math.random()<.75?2:3);
    if(Math.random()<(f[3]?.1:.07))part(f[0]+rnd(-.12,.12),fy+.1,f[1]+rnd(-.12,.12),rnd(-.4,.4),rnd(.7,1.7),rnd(-.4,.4),rnd(1.4,3.2),f[3]&&Math.random()<.5?3:5)}
  for(;fk<flames.length;fk++)flames[fk].visible=false;
  if(drop&&Math.random()<.3)part(drop.x+rnd(-.3,.3),1,drop.z+rnd(-.3,.3),rnd(-.3,.3),rnd(3,5),rnd(-.3,.3),1.8,4);
  for(let i=tempLights.length-1;i>=0;i--){tempLights[i].life-=dt;if(tempLights[i].life<=0)tempLights.splice(i,1)}
}

/* ================= render ================= */
const camT=new THREE.Vector3(),v3=new THREE.Vector3(),aimDir=new THREE.Vector3(),UP=new THREE.Vector3(0,1,0);
function render(dt,time,rdt){
  relevel(P);HK.x=P.gy;skyMat.uniforms.uHill.value=HG.d?clamp((Math.hypot(P.x-420,P.z+500)-350)/300,0,1):1;   // the castle hill on the horizon is a picture: it goes when you come to the real one
  if(farolaG)farolaG.rotation.y=time*.314;
  const sy=Math.sin(P.yaw),cy=Math.cos(P.yaw),fx=sy,fz=cy,rx=-cy,rz=sy;
  if(state!=='play')camPose(dt||.016);
  // player animation
  const pl=player;if(state==='over'){pl.dieT=Math.min(1,(pl.dieT||0)+rdt*.75);P.yaw+=rdt*.2}
  const down=pl.dieT>0,held=!!(P.sit||P.cl>0||P.dn>0)||down,rid=P.sc,spd=rid?0:P.speed;pl.holder.visible=!P.car;pl.pack.visible=false;pl.gun.visible=!(held||P.car||P.carry);
  const tw=held||P.car||rid?{idle:1,walk:0,run:0}:P.speed>4?{idle:0,walk:0,run:1}:P.speed>.3?{idle:0,walk:1,run:0}:{idle:1,walk:0,run:0};
  for(const k in pl.w){pl.w[k]+=(tw[k]-pl.w[k])*Math.min(1,dt*9);pl.acts[k].setEffectiveWeight(pl.w[k])}
  pl.acts.walk.timeScale=clamp(P.speed/pl.vw,.5,2.4)*(pl.rdy>.5&&input.my<-.3?-1:1);pl.acts.run.timeScale=clamp(P.speed/pl.vr,.7,1.7);
  pl.mix.update(dt);pl.retarget();
  if(held){pl.holder.position.set(0,0,0);pl.holder.rotation.set(0,0,0);pl.holder.updateMatrixWorld(true);if(down)pl.mods.dieB(pl.dieT);else if(P.dn>0)pl.mods.dieF(dnF());else pl.mods[P.sit?'sit':'cling']()}
  else if(rid){pl.holder.position.set(0,0,0);pl.holder.rotation.set(0,0,0);pl.holder.updateMatrixWorld(true);pl.mods.ride()}
  else if(P.crK>.02||P.airK>.02){pl.holder.position.set(0,0,0);pl.holder.rotation.set(0,0,0);pl.holder.updateMatrixWorld(true);if(P.crK>.02)pl.mods.crouch(P.crK,P.gait,clamp(P.speed/1.4,0,1));if(P.airK>.02)pl.mods.air(P.airK)}
  // lean into turns and into a sprint
  pl.lz=(pl.lz||0)+((held?0:rid?clamp(rid.st*rid.v*.035,-.22,.22):clamp(-P.turn*1.1,-.2,.2)*(spd>4?1:.45))-(pl.lz||0))*Math.min(1,dt*6);pl.lx=(pl.lx||0)+((held?0:spd>4?.1:0)-(pl.lx||0))*Math.min(1,dt*5);
  const byw=down?P.by:P.sit||P.cl>0?P.byaw:P.by;pl.holder.position.set(P.x-(rid?Math.sin(byw)*.1:0),P.cl+P.y+P.yo+(rid?.17:0),P.z-(rid?Math.cos(byw)*.1:0));if(rid){SCR.position.set(P.x,P.yo,P.z);SCR.rotation.set(0,rid.a,pl.lz)}pl.holder.rotation.set(pl.lx,byw,pl.lz);
  const ready=held||P.car||P.carry?0:Math.max(P.aimK,(input.fire||input.auto||P.cd>-.9||P.melee>0||P.rel>0)?1:0);pl.rdy=(pl.rdy||0)+(ready-(pl.rdy||0))*Math.min(1,dt*14);
  const M=muzzle();aimDir.set(AIM.tx-M.x,AIM.ty-M.y,AIM.tz-M.z).normalize();
  const rl=P.rel>0?Math.sin(Math.PI*clamp(1-P.rel/WEAP[P.w].rel,0,1)):0,ay=aimDir.y+P.rec*5-rl*.75;   // recoil lifts the gun, a reload drops it to the chest
  if(!held&&!P.car&&(pl.rdy>.02||P.hurtT>.05)){pl.holder.updateMatrixWorld(true);v3.set(rx,0,rz);_q.setFromAxisAngle(v3,P.pitch*.45*pl.rdy-.28*P.hurtT);turnBoneWorld(pl.B.Spine1||pl.B.Spine,_q)}   // the trunk follows the aim up and down, and hunches when hit
  if(pl.rdy>.02){pl.holder.updateMatrixWorld(true);const B=pl.B,s=P.side;
    const q0=B.RightArm.quaternion.clone(),q1=B.RightForeArm.quaternion.clone(),q2=B.LeftArm.quaternion.clone(),q3=B.LeftForeArm.quaternion.clone();
    aimBone(B.RightArm,B.RightForeArm,v3.set(fx*.9+rx*.1,-.12+ay,fz*.9+rz*.1).normalize());aimBone(B.RightForeArm,B.RightHand,v3.set(aimDir.x,ay,aimDir.z).normalize());
    if(!rid)aimBone(B.LeftArm,B.LeftForeArm,v3.set(fx*.75-rx*.25,-.45+ay,fz*.75-rz*.25).normalize());if(!rid)aimBone(B.LeftForeArm,B.LeftHand,v3.set(fx*.8+rx*.55,.05+ay,fz*.8+rz*.55).normalize());
    const w=pl.rdy;for(const [bn,q] of[[B.RightArm,q0],[B.RightForeArm,q1],[B.LeftArm,q2],[B.LeftForeArm,q3]]){_wq.copy(bn.quaternion);bn.quaternion.copy(q).slerp(_wq,w)}}
  if(P.carry||(P.melee>0&&!held&&P.thr)){pl.holder.updateMatrixWorld(true);const s=Math.sin(byw),c=Math.cos(byw),B=pl.B,up=P.carry?-.62:.1,w=P.carry?.17:.1,A=(a,b,f,l,y)=>aimBone(a,b,v3.set(s*f+c*l,y,c*f-s*l).normalize());   // both hands under it
    A(B.LeftArm,B.LeftForeArm,.55,w,up);A(B.LeftForeArm,B.LeftHand,1,-.06,P.carry?.02:.3);A(B.RightArm,B.RightForeArm,.55,-w,up);A(B.RightForeArm,B.RightHand,1,.06,P.carry?.02:.3)}
  else if(P.melee>0&&!held&&!P.car){const t=clamp(1-P.melee/.36,0,1),a=1.3-2.5*t*t*(3-2*t),B=pl.B;pl.holder.updateMatrixWorld(true);_q.setFromAxisAngle(_up,a*.42);turnBoneWorld(B.Spine1,_q);_q.setFromAxisAngle(_up,a*.2);turnBoneWorld(B.Spine2,_q);pl.holder.updateMatrixWorld(true);   // the swing: from the shoulder, across the body
    v3.set(fx*Math.cos(a)+rx*Math.sin(a),.55-.95*t,fz*Math.cos(a)+rz*Math.sin(a)).normalize();aimBone(B.RightArm,B.RightForeArm,v3);aimBone(B.RightForeArm,B.RightHand,v3)}
  pl.holder.updateMatrixWorld(true);
  _b.setFromMatrixPosition(pl.B.Spine2.matrixWorld);pl.pack.position.set(_b.x-Math.sin(byw)*.19,_b.y-.04,_b.z-Math.cos(byw)*.19);pl.pack.rotation.set(pl.lx,byw,pl.lz);
  _a.setFromMatrixPosition(pl.B.RightHand.matrixWorld);pl.gun.position.copy(_a);
  if(pl.rdy>.5&&P.melee<=0)pl.gun.lookAt(_a.x+aimDir.x,_a.y+ay,_a.z+aimDir.z);else{_b.setFromMatrixPosition(pl.B.RightForeArm.matrixWorld);pl.gun.lookAt(_a.x*2-_b.x,_a.y*2-_b.y,_a.z*2-_b.z)}
  const gl=[1,1.9,2.1][P.w],pist=P.w===0;{const sw=P.melee>0&&!P.thr;pl.gun.userData.gMach.visible=sw;pl.gun.userData.gPistol.visible=pist&&!sw;pl.gun.userData.gLong.visible=!pist&&!sw}pl.gun.scale.set(1,1,pist?1:gl);
  pl.mf.position.copy(_a).addScaledVector(aimDir,pist?.3:.62*gl+.1);pl.mf.quaternion.copy(cam.quaternion);pl.mf.rotateZ(P.fr||0);pl.mf.scale.setScalar(P.fs||1);pl.mf.material.opacity*=Math.exp(-40*dt);
  const las=!P.carry&&P.aimK>.5&&P.rel<=0;pl.laser.visible=pl.dot.visible=las;
  if(las){_b.copy(_a).addScaledVector(aimDir,.5*gl);camT.set(AIM.tx,AIM.ty-up(AIM.tx,AIM.tz),AIM.tz);pl.laser.position.copy(_b);pl.laser.lookAt(camT);pl.laser.scale.z=_b.distanceTo(camT);pl.dot.position.copy(camT)}
  {const tb=Math.sin(time*(spd>4?11:6.5)),ts=spd>4?.55:spd>.3?.2:.035,sag=spd>4&&pl.rdy<.5?1.6:0;   // the torch is in a hand: it lags behind the turn, bobs with each step, and dips when you sprint
    v3.set(P.x+fx*12+rx*tb*ts*.7,1.45+Math.tan(P.pitch)*12-Math.abs(tb)*ts*.5-sag,P.z+fz*12+rz*tb*ts*.7);if(dt>0&&torch.target.position.lengthSq()>0)torch.target.position.lerp(v3,Math.min(1,dt*9));else torch.target.position.copy(v3);
    torch.position.set(M.x+fx*.75,M.y+.04,M.z+fz*.75);torch.intensity=P.car&&P.hid?0:130;
    if(P.car&&!P.hid){const c=P.car,sa=Math.sin(c.a),ca=Math.cos(c.a),L2=CARS[c.type].L/2;torch.position.set(c.x+sa*L2,.8,c.z+ca*L2);torch.target.position.set(c.x+sa*(L2+16),.3,c.z+ca*(L2+16));torch.intensity=300}}
  // camera
  shake*=Math.exp(-6*dt);const bob=Math.sin(performance.now()*.001*(spd>4?11:6.5))*.012*clamp(spd,0,4)*(1-P.aimK);
  cam.position.set(CAMS.x+rnd(-1,1)*shake,CAMS.y+bob+rnd(-1,1)*shake*.5,CAMS.z);camT.set(cam.position.x+CAMS.fx,cam.position.y+CAMS.fy,cam.position.z+CAMS.fz);cam.lookAt(camT);
  const fov=mix(baseFov+(P.speed>4?5:0),baseFov*.68,P.aimK);if(Math.abs(cam.fov-fov)>.05){cam.fov+=(fov-cam.fov)*Math.min(1,dt*10);cam.updateProjectionMatrix()}
  sky.position.copy(cam.position);sun.position.set(P.x+SUNV.x*160,SUNV.y*160,P.z+SUNV.z*160);sun.target.position.set(P.x,0,P.z);
  // crosshair
  const Wp=WEAP[P.w],spr=mix(Wp.hip,Wp.ads,P.aimK)+P.bloom+(P.sc?.035+Math.abs(P.sc.v)*.006:P.aimK<.5?P.moving*.02:0),gap=4+spr*(innerHeight/cam.fov)*57*.9,xh=$('xh');
  xh.style.setProperty('--g',gap.toFixed(1)+'px');xh.className='hud'+(AIM.z?' on':AIM.q?' civ':'')+(hitT>0?(hitHead?' hit head':' hit'):'');
  // crowd and horde instances: near ones in full detail, the rest low detail, same skeletal animation
  for(const r of rigs){r.hi.n=0;r.lo.n=0}
  const cx=cam.position.x,cz=cam.position.z,far=Math.min(scene.fog.far+8,Q.far),far2=far*far,hr2=(Q.hiR*hrK)**2,cfx=CAMS.fx,cfz=CAMS.fz;
  const put=(o,x,z,yaw,s,row,yo,c0,c1,c2,h1,h2,la,lf,zk,roll,row2,bw,lean,hy)=>{const F=o.F,k=o.n++*19;F[k]=x;F[k+1]=z;F[k+2]=yaw;F[k+3]=s;F[k+4]=pe2>900?Math.floor(row):row;F[k+5]=yo;F[k+6]=h1;F[k+7]=h2;F[k+8]=c0;F[k+9]=c1;F[k+10]=c2;F[k+11]=la;F[k+12]=lf;F[k+13]=zk;F[k+14]=roll;F[k+15]=row2;F[k+16]=bw;F[k+17]=lean;F[k+18]=hy};
  // whenever somebody changes what they are doing, the old pose is cross-faded into the new clip instead of snapping
  const fade=(e,c,row)=>{if(e.ca!==c){e.pr=e.lr===undefined?row:e.lr;e.bw=e.ca?1:0;e.ca=c}e.lr=row;if(e.bw>0)e.bw=Math.max(0,e.bw-dt*(c===CLIP.CF?40:ATK[c.key]?12:4.2));return e.bw*e.bw*(3-2*e.bw)};
  const hyaw=(e,want,k)=>{let a=want===null?0:want-e.yaw;a=clamp(Math.atan2(Math.sin(a),Math.cos(a)),-1.15,1.15);e.hy=(e.hy||0)+(a-(e.hy||0))*Math.min(1,dt*k);return e.hy};
  shN=0;let pe2=0;   // pe2: how far the person being placed is; beyond 30 m put() sends a whole animation row, so the shader reads one pose instead of blending two
  for(let i=0;i<zombies.length;i++){const z=zombies[i],ex=z.x-cx,ez=z.z-cz,e2=ex*ex+ez*ez;if(e2>far2||(e2>64&&ex*cfx+ez*cfz<-.15*Math.sqrt(e2)))continue;pe2=e2;
    let c,row;const down=z.dead||z.rise>0;
    if(down){if(!z.dead&&z.dk==='DB'){c=CLIP.RB;row=c.base+clamp(1-z.rise,0,.9999)*c.n}else{c=CLIP[z.dk];row=c.base+clamp(z.dead?z.fall:z.rise,0,.9999)*c.n}}else{c=z.feed>0?CLIP.ZF:z.at?CLIP[z.at.k]:z.act===1?CLIP.ZA:z.mv?CLIP[z.ck]:CLIP.ZI;row=c.base+(z.at&&c===CLIP[z.at.k]?z.at.t:z.cyc)*c.n*.9999}
    const bw=fade(z,c,row),r=rigs[z.rb],o=e2<hr2&&r.hi.n<r.hi.max?r.hi:r.lo;if(o.n>=o.max)continue;
    const hy=e2<900&&!down&&z.feed<=0?hyaw(z,z.prey?Math.atan2(z.prey.x-z.x,z.prey.z-z.z):z.alert>0&&z.see?Math.atan2(P.x-z.x,P.z-z.z):z.yaw+Math.sin(time*.6+z.lp)*.5,4):0;
    put(o,z.x,z.z,z.yaw,z.s,row,(z.dead&&z.gone<1.5?-(1.5-z.gone)*.3:0)+(z.yo||0),z.c0,z.c1,z.c2,z.h1,z.h2,z.la,z.lf,1,down?0:z.roll,z.pr||0,bw,down?0:z.hit>0?-.45*z.hit/.3:z.mv?.07:0,hy);
    if(e2<1225)shadow(z.x,z.z,e2,z.s,down?(z.dk==='DF'?1:z.dk==='DB'?-.55:-1)*clamp(z.dead?z.fall:z.rise,.05,1):0,z.yaw,z.yo)}
  let nb=0,np=0,ng=0;
  for(let i=0;i<people.length;i++){const q=people[i],ex=q.x-cx,ez=q.z-cz,e2=ex*ex+ez*ez;if(e2<.4||e2>far2||q.state==='bus'||(e2>64&&ex*cfx+ez*cfz<-.15*Math.sqrt(e2)))continue;pe2=e2;
    const dead=q.state==='dead',st=q.state;let c,row;
    if(dead){c=CLIP[q.dk];row=c.base+Math.min(.9999,q.fall)*c.n}
    else{const fg=q.aim>0&&!q.cop;c=q.cop?(q.sh>0?CLIP.CF:q.aim>0?CLIP.CA:CLIP.CG):fg?(q.at?CLIP[q.at.k]:CLIP.PG):q.cl>.05?CLIP.HL:q.pose===1?CLIP.HC:q.pose===2?CLIP[SITC[q.sv|0]]:q.sp>3.4?(q.hands&&st==='panic'?CLIP.HP:CLIP.HR):q.sp>1.9?CLIP.HJ:q.moving?(q.age===4?CLIP.HO:CLIP.HW):q.chat?CLIP.HT:q.phone===1?CLIP.HF:st==='look'&&q.alarm>.3?CLIP.HK:CLIP.HI;row=c.base+(c===CLIP.CF?1-q.sh/.26:fg&&q.at?q.at.t:q.cyc)*c.n*.9999}
    const bw=fade(q,c,row),r=rigs[q.rb],o=e2<hr2&&r.hi.n<r.hi.max?r.hi:r.lo;if(o.n>=o.max)continue;
    let want=null;   // where the head turns: at the thing they fear, back over the shoulder while fleeing, at you when you come close or raise the gun
    if(!dead&&e2<900&&q.pose!==1&&q.cl<=0){
      if(st==='look'||(st==='sit'&&q.alarm>.15))want=Math.atan2(q.thX-q.x,q.thZ-q.z);
      else if(st==='panic'||st==='wary'){if(Math.sin(time*1.7+q.bagH*40)>.5)want=Math.atan2(q.thX-q.x,q.thZ-q.z)}
      else if(st==='follow')want=Math.atan2(P.x-q.x,P.z-q.z);
      else if(st==='calm'||st==='sit'){const pd=(q.x-P.x)**2+(q.z-P.z)**2;if(pd<20&&(P.aimK>.4||pd<5)&&!P.car)want=Math.atan2(P.x-q.x,P.z-q.z);else if(q.chat)want=q.yaw+Math.sin(time*.9+q.bagH*30)*.22;else if(!q.moving&&q.phone!==1&&Math.sin(time*.11+q.bagH*70)>.55)want=q.yaw+Math.sin(time*.33+q.bagH*50)*.4}}
    put(o,q.x,q.z,q.yaw,q.s,row,(q.cl>0?q.cl:q.vy||0)+(q.yo||0),q.c0,q.c1,0,q.h1,q.h2,q.la,q.lf,dead&&!q.noTurn?clamp(1-q.t/3,0,1):0,0,q.pr||0,bw,dead?0:st==='stun'?-.3:st==='held'?-.2:clamp((q.sp-2)*.05,0,.17),dead?0:hyaw(q,want,6));
    if(e2<1225&&q.cl<=0)shadow(q.x,q.z,e2,q.s,dead?(q.dk==='DF'?1:q.dk==='DB'?-.55:-1)*clamp(q.fall,.05,1):0,q.yaw,q.yo);
    if(e2<2500&&!dead){const sn=Math.sin(q.yaw),cs=Math.cos(q.yaw);
      if(q.cop&&ng<CARRY.gun.count0&&GHAND[q.rb]){const g=GHAND[q.rb],k=Math.floor(row)*3,k2=Math.min(k+3,(c.base+c.n)*3),u=row%1,hx=mix(g[k],g[k2],u),hy=mix(g[k+1],g[k2+1],u),hz=mix(g[k+2],g[k2+2],u),kf=q.sh>0?1-q.sh/.26:1;
        _d.position.set(q.x+(hx*cs+(hz+.07)*sn)*q.s,hy*q.s+(q.yo||0),q.z+((hz+.07)*cs-hx*sn)*q.s);_d.rotation.order='YXZ';_d.rotation.set(c===CLIP.CG?.75:-.7*Math.min(1,kf*9)*(1-kf)*(1-kf),q.yaw,0);_d.scale.setScalar(1.1);_d.updateMatrix();_d.rotation.order='XYZ';CARRY.gun.setMatrixAt(ng++,_d.matrix)}
      if(q.bag&&nb<CARRY.bag.count0){_d.position.set(q.x-cs*.27*q.s,(q.yo||0)+.56*q.s+Math.sin(q.cyc*12.6)*.02*q.moving,q.z+sn*.27*q.s);_d.rotation.set(0,q.yaw,0);_d.scale.set(1,1,1);_d.updateMatrix();CARRY.bag.setMatrixAt(nb,_d.matrix);CARRY.bag.setColorAt(nb,_c.setHSL(q.bagH,.25,.78));nb++}
      if(q.phone&&np<CARRY.phone.count0){const up=q.phone===2;_d.position.set(q.x+sn*(up?.38:.3)*q.s-(up?0:cs*.16*q.s),(up?1.52:1.17)*q.s+(q.yo||0),q.z+cs*(up?.38:.3)*q.s+(up?0:sn*.16*q.s));_d.rotation.set(up?0:-.9,q.yaw,0);_d.scale.set(1,1,1);_d.updateMatrix();CARRY.phone.setMatrixAt(np,_d.matrix);np++}}}
  for(let i=0;i<flowA.length;i++){const a=flowA[i],ex=a.x-cx,ez=a.z-cz,e2=ex*ex+ez*ez;if(e2<.8||e2>far2||(e2>64&&ex*cfx+ez*cfz<-.15*Math.sqrt(e2)))continue;pe2=e2;const c=a.run?CLIP.HR:CLIP.HW,r=rigs[a.rb],o=e2<hr2&&r.hi.n<r.hi.max?r.hi:r.lo;if(o.n>=o.max)continue;
    put(o,a.x,a.z,a.yaw,a.s,c.base+a.cyc*c.n*.9999,0,a.c0,0,0,0,0,0,0,0,0,0,0,a.run?.12:0,0);if(e2<500)shadow(a.x,a.z,e2,a.s,0,a.yaw)}
  if(!P.car)shadow(P.x,P.z,0,1,0,P.yaw,P.yo);
  shadowM.count=shN;shadowM.instanceMatrix.needsUpdate=true;shadowM.instanceColor.needsUpdate=true;
  CARRY.gun.count=ng;CARRY.gun.instanceMatrix.needsUpdate=true;CARRY.bag.count=nb;CARRY.phone.count=np;CARRY.bag.instanceMatrix.needsUpdate=CARRY.phone.instanceMatrix.needsUpdate=true;if(CARRY.bag.instanceColor)CARRY.bag.instanceColor.needsUpdate=true;
  {let hiT=0;for(const r of rigs)hiT+=r.hi.n;hrK=hiT>Q.hiN?Math.max(.3,hrK*.93):hiT<Q.hiN*.8?Math.min(1,hrK*1.03):hrK}   // too many people in full detail: pull the radius in a little, and let it back out when there is room
  for(const r of rigs)for(const o of[r.hi,r.lo]){o.g.instanceCount=o.n;o.m.visible=o.n>0||!READY;if(!o.n)continue;o.I.clearUpdateRanges();o.I.addUpdateRange(0,o.n*19);o.I.needsUpdate=true}   // a rig nobody is using this frame is hidden, so the renderer does not set it up for nothing
  for(let i=0;i<pickups.length;i++)pickups[i].g.children[pickups[i].g.children.length-1].material.opacity=.18+.08*Math.sin(performance.now()/300+i);
  emT-=dt;if(emT<=0){emT=.12;updateEmissives(time)}
  updateLM(time);U.uTime.value=time;
  TX.waterN.offset.x+=dt*.012;TX.waterN.offset.y+=dt*.007;
  for(let i=0;i<windP.length;i++){const w=windP[i];w.life-=dt;   // loose papers blown down the street
    if(w.life<=0||(w.x-P.x)**2+(w.z-P.z)**2>1600||inBuilding(w.x,w.z)){const a=rnd(6.28),r=rnd(5,26);w.x=P.x+Math.cos(a)*r;w.z=P.z+Math.sin(a)*r;w.life=rnd(6,14)}
    const gust=Math.max(0,Math.sin(time*.5+w.ph))*1.6;w.x+=(.7+gust)*dt;w.z+=(.3+gust*.4)*dt;w.a+=dt*(.6+gust*3);
    _d.position.set(w.x,.13+Math.abs(Math.sin(time*2.2+w.ph))*gust*.35,w.z);_d.rotation.set(Math.sin(w.a)*gust*.7,w.a,Math.cos(w.a*.7)*gust*.5);_d.scale.set(.24,1,.34);_d.updateMatrix();windM.setMatrixAt(i,_d.matrix)}
  windM.instanceMatrix.needsUpdate=true;
  updFx(dt);
  updGunFx(dt);
  for(const b of booms)if(b.t<1){b.t+=dt*2.6;b.m.scale.setScalar(b.r*(.3+b.t*.9));b.m.material.opacity=Math.max(0,.85*(1-b.t));if(b.t>=1)b.m.visible=false}
  flashL.intensity*=Math.exp(-16*dt);fin.uniforms.uT.value=time%100;
  sayAt(rdt);
  if(Q.refl)renderRefl();else RU.k.value=0;
  if(shTick--<=0){renderer.shadowMap.needsUpdate=true;shTick=Q.se-1}
  if(POST)composer.render(dt);else renderer.render(scene,cam);
}
let hudT=0;
let magKey='',fanKey='';
const FAN=[...document.querySelectorAll('#fan button')],FKEY=['T','X','E','G'];
function drawFan(){const on=P.act,L=USE.acts.map((a,i)=>a&&(!on||on.s===i)?a:null),any=state==='play'&&L.some(a=>a),k=any?USE.name+'|'+(on?1:0)+L.map(a=>a?a.k+a.label+(a.k==='push'&&a.o?1:0):'').join('|'):'';if(k===fanKey)return;fanKey=k;
  $('fan').classList.toggle('off',!any);if(!any)return;$('fanN').textContent=USE.name;
  L.forEach((a,i)=>{const b=FAN[i];b.classList.toggle('no',!a);b.classList.toggle('run',!!on&&!!a);b.style.setProperty('--p',0);if(!a)return;
    b.children[0].innerHTML=a.k==='push'&&!a.o?(P.carry?AIC.toss:ICO.bot):AIC[a.k]||ICO.push;b.children[1].textContent=i<4?FKEY[i]:a.k==='over'?'Space':'R';b.children[2].textContent=on?'Stop':a.label;b.setAttribute('aria-label',a.label+(USE.name?': '+USE.name:''))})}
function drawMag(){const Wp=WEAP[P.w],n=P.mags[P.w],k=P.w+'|'+n+'|'+(P.rel>0?1:0)+'|'+(P.car?1:0);if(k===magKey)return;magKey=k;const m=$('mag');if(P.car){m.innerHTML='';return}
  let s='';for(let i=0;i<Wp.mag;i++)s+='<i class="'+(i<n?'':'e')+(Wp.pel>1?' sh':'')+'"></i>';m.innerHTML=s;m.className=(P.rel>0?'rel ':'')+(Wp.mag>16?'two':'')}
function hud(dt){
  if(P.act)FAN[P.act.s].style.setProperty('--p',Math.min(1,P.act.t/P.act.T.hold));
  hudT-=dt;if(hudT>0)return;hudT=.12;
  const h=(21+tday*9)%24,hh=h|0,mm2=((h-hh)*60|0);$('day').textContent=`Night ${day} · ${String(hh).padStart(2,'0')}:${String(mm2-mm2%10).padStart(2,'0')}`;
  $('hp').firstChild.style.width=P.hp+'%';$('hpt').textContent=Math.ceil(P.hp);$('st').firstChild.style.width=P.st+'%';$('st').style.opacity=P.tired?.45:1;
  const Wp=WEAP[P.w];{const wk=P.sc?'s'+Math.round(Math.abs(P.sc.v)*3.6):P.car?'c'+Math.round(Math.abs(P.car.v)*3.6):P.mags[P.w]<=0&&P.ammo<Wp.cost?'m':'w'+P.w;if(wk!==hud.wk){hud.wk=wk;$('wname').innerHTML=P.car||P.sc?wk.slice(1)+' km/h':wk==='m'?ICO.mach:P.w?ICO.long:ICO.pist}}$('ammo').textContent=P.ammo;drawMag();
  $('hurt').style.opacity=Math.max(P.hurtT*.8,P.hp<30?.35+.15*Math.sin(performance.now()/200):0);
  $('fN').textContent=P.followers||0;$('cF').style.display=P.followers?'':'none';$('bN').textContent=P.bottles||0;$('cB').style.display=P.bottles?'':'none';
  if(!P.act)USE.tgt=scanUse();drawFan();
  if(drop){const dx=drop.x-P.x,dz=drop.z-P.z;$('arrow').style.transform=`rotate(${-(Math.atan2(dx,dz)-P.yaw)}rad)`;$('obj').style.display='';$('objt').textContent=drop.name+' · '+Math.round(Math.hypot(dx,dz))+' m'}
  else $('obj').style.display='none';
  nameT-=.12;if(nameT<=0){nameT=.6;let bd=1e9,bn=-1;for(const s of roadSegs){const mx=(s[0]+s[2])/2-P.x,mz=(s[1]+s[3])/2-P.z;if(mx*mx+mz*mz>6400)continue;const ex=s[2]-s[0],ez=s[3]-s[1],l2=ex*ex+ez*ez;let t=l2?((P.x-s[0])*ex+(P.z-s[1])*ez)/l2:0;t=clamp(t,0,1);const d=(P.x-s[0]-ex*t)**2+(P.z-s[1]-ez*t)**2;if(d<bd&&W.names[s[4]]){bd=d;bn=s[4]}}
    $('street').textContent=P.un&&BORES[P.un-1].river?'Río Guadalmedina':bn>=0&&bd<900?W.names[bn]:'Málaga'}
  if(hud.car!==!!(P.car||P.sc)){hud.car=!!(P.car||P.sc);drawTips()}
  panT-=.12;if(panT<=0){panT=.7;let n=0,sx=0,sz=0;for(const q of people)if(q.state==='panic'&&(q.x-P.x)**2+(q.z-P.z)**2<1300){n++;sx+=q.thX;sz+=q.thZ}   // say where the fear is coming from, so a running crowd makes sense
    if(n>=5&&!zombies.some(z=>!z.dead&&z.see&&(z.x-P.x)**2+(z.z-P.z)**2<900)){const dx=sx/n-P.x,dz=sz/n-P.z;if(dx*dx+dz*dz>64){toast('People are running from the '+COMP[(Math.round(Math.atan2(dx,-dz)/(Math.PI/4))+8)%8],2600);panT=14}}}
  if(TOUCH){$('bAim').classList.toggle('on',input.aim);$('bCr').classList.toggle('on',P.cr);$('tj').style.display=P.car||P.sc?'none':''}
  drawMini();
}
// The governor: holds the frame rate by moving along the quality ladder. Down when frames are late for two seconds running; up one level after a
// stretch of full-rate play, waiting three times longer before retrying a level each time it turns out to be too much for the machine.
// The target is 60 a second, or whatever the machine tops out at: if two levels down buy nothing, the limit is the processor or a capped display,
// not the graphics card, so the picture goes back up and the rate it had becomes the target. Phones keep the 30 they were tuned for.
let gT=0,gN=0,gH=0,gHn=0,gWarm=0,gGood=0,gLow=0,gFrom=-1,gFromFps=0,gCap=TOUCH?30:60,READY=false;const gFail=[];
function saveCfg(){try{localStorage.setItem('malagaz_cfg',JSON.stringify(cfg))}catch(e){}}
function setAuto(n){applyLevel(n);gWarm=1;gGood=gLow=0;gT=gN=gH=gHn=0;cfg.ql=QN;saveCfg()}
function govern(dt){   // dt: real seconds since the last frame
  if(QMAN[cfg.q]!==undefined||document.hidden||state==='loading'||dt>=1){gWarm=Math.min(gWarm,1);gT=gN=gH=gHn=0;return}
  gWarm+=dt;if(gWarm<2)return;gT+=dt;gN++;if(dt>.1){gH+=dt;gHn++}if(gT<1)return;
  const fps=gH<gT*.4?(gN-gHn)/(gT-gH):gN/gT;gT=gN=gH=gHn=0;   // an isolated hitch is left out of the average; a run of them is not
  if(!TOUCH&&fps>gCap)gCap=Math.min(60,fps);const lo=gCap*.88,hi=gCap*.95;
  gLow=fps<lo?gLow+1:0;const low=gLow>=2||fps<lo*.75;   // one slow second (a new part of town loading, say) is not a reason to give up picture quality
  if(gFrom>=0&&(fps>=lo||fps>=gFromFps*1.15))gFrom=-1;   // the way down worked, or is clearly helping
  if(low&&gFrom>=0&&(gFrom-QN>=2||QN<=0)){const back=gFrom;if(!TOUCH)gCap=Math.max(20,gFromFps);gFrom=-1;setAuto(back)}   // two levels down and nothing to show for it
  else if(low&&QN>0){gFail[QN]=(gFail[QN]||0)+1;if(gFrom<0){gFrom=QN;gFromFps=fps}setAuto(QN-1)}
  else if(fps>=hi&&QN<QMAX){if(++gGood>=10*3**Math.min(gFail[QN+1]||0,6))setAuto(QN+1)}
  else gGood=0}
// MZ.bench(seconds): frame pacing and renderer load, for tuning the ladder
let BN=null;
function bench(sec=5){return new Promise(res=>{const i=renderer.info;i.autoReset=false;i.reset();BN={g:[],j:[],s:[]};setTimeout(()=>{const b=BN;BN=null;i.autoReset=true;
  const n=b.g.length||1,s=b.g.slice().sort((a,c)=>a-c),js=b.j.slice().sort((a,c)=>a-c),r1=v=>Math.round(v*10)/10,q=p=>r1(s[Math.min(n-1,Math.floor(n*p))]||0);
  res({level:QN,auto:QMAN[cfg.q]===undefined,fps:r1(n/sec),gap50:q(.5),gap95:q(.95),gapMax:q(1),over100:s.filter(x=>x>100).length,js50:r1(js[n>>1]||0),js95:r1(js[Math.floor(n*.95)]||0),sim50:r1(b.s.sort((a,c)=>a-c)[b.s.length>>1]||0),calls:Math.round(i.render.calls/n),tris:Math.round(i.render.triangles/n),programs:i.programs.length,pr:PR,state})},sec*1000)})}
let last=0,lastRaw=0;
function frame(t){
  requestAnimationFrame(frame);const raw=Math.min(1,(t-lastRaw)/1000||0),dt=Math.min(.05,(t-last)/1000||0),t0=BN?performance.now():0;last=t;lastRaw=t;
  if(state==='play'){step(dt);hud(dt)}const t1=BN?performance.now():0;
  if(READY){render(state==='play'?dt:0,t*.001,dt);govern(raw)}
  if(BN){BN.g.push(raw*1000);BN.j.push(performance.now()-t0);BN.s.push(t1-t0)}
}
function gameOver(){
  state='over';if(P.carry){const L=P.carry;P.carry=null;launch(L)}if(P.sc)getOff(true);P.dn=0;P.y=P.vy=0;P.vl=null;P.cr=false;P.crK=P.airK=0;try{const b=JSON.parse(localStorage.getItem('malagaz2')||'{}');best={d:Math.max(b.d||0,day),k:Math.max(b.k||0,kills),r:Math.max(b.r||0,rescued)};localStorage.setItem('malagaz2',JSON.stringify(best))}catch(e){best={d:day,k:kills,r:rescued}}
  if(document.pointerLockElement)document.exitPointerLock();
  quietAmb();$('stats').innerHTML=`You fell on <b>night ${day}</b>: ${kills} infected killed, ${rescued} rescued${civK?', '+civK+' bystanders killed by you':''}.<br>Best: night ${best.d} · ${best.k} kills · ${best.r} rescued`;
  $('keys').style.display='none';$('go').textContent='TRY AGAIN';setTimeout(()=>{$('ov').style.display='flex'},2400);
}
function pause(on){if(state==='play'&&on){state='pause';if(document.pointerLockElement)document.exitPointerLock();quietAmb();$('stats').textContent=`Night ${day} · ${kills} infected killed · ${rescued} rescued${civK?' · '+civK+' bystander'+(civK>1?'s':'')+' killed':''}`;$('go').textContent='RESUME';$('ov').style.display='flex'}else if(state==='pause'&&!on){state='play';$('ov').style.display='none';last=performance.now();lockPtr()}}

/* ================= input ================= */
// The keys, listed above the ammunition on a desktop. Each goes once you have used it; H brings the whole list back, or puts it away.
const TIPS=[['Run','Shift',/^Shift/],['Aim','Right click',/^Mouse2/],['Jump','Space',/^Space/],['Crouch','C',/^KeyC/],['Machete','F',/^KeyF/],['Reload','R',/^KeyR/],['Shove','G',/^KeyG/],['Map','M',/^KeyM/],['Hide or show keys','H',/^$/]],tipUsed=new Set();let tipAll=false;
function drawTips(){const L=TIPS.filter((t,i)=>tipAll||!tipUsed.has(i)),e=$('tips');if(TOUCH)return;if(L.length>1)e.innerHTML=L.map(t=>`<div>${t[0]}<kbd>${t[1]}</kbd></div>`).join('');e.classList.toggle('off',L.length<2||!!P.car||!!P.sc)}
function useTip(code){if(state!=='play'||TOUCH)return;if(code==='KeyH'){const on=!$('tips').classList.contains('off');tipAll=!on;if(on)TIPS.forEach((t,i)=>tipUsed.add(i))}else{const i=TIPS.findIndex(t=>t[2].test(code));if(i<0||P.car)return;tipUsed.add(i)}drawTips()}
const keys={};
function kb(){input.mx=(keys.KeyD?1:0)-(keys.KeyA?1:0);input.my=(keys.KeyW||keys.ArrowUp?1:0)-(keys.KeyS||keys.ArrowDown?1:0);input.run=!!(keys.ShiftLeft||keys.ShiftRight)}
addEventListener('keydown',e=>{if(e.repeat)return;keys[e.code]=1;kb();useTip(e.code);if(e.code==='KeyR')startReload();if(e.code==='KeyQ')swap();if(e.code==='KeyF')melee();if(SLOT[e.code]!==undefined)act(SLOT[e.code]);if(e.code==='Space'){if(!input.mx&&!input.my&&state==='play'&&(scanUse(),USE.acts[4])&&USE.acts[4].k==='over')act(4);else jump()}if(e.code==='KeyC')crouch();if(e.code==='KeyV')P.side=-P.side;if(e.code==='KeyM')toggleMap();if(e.code==='KeyP')pause(state==='play');
  if(/^Digit[1-3]$/.test(e.code)){const i=+e.code[5]-1;if(i<P.unl&&!P.sc){P.w=i;P.rel=0}}if(e.code.startsWith('Arrow')||e.code==='Space'||e.code==='Tab')e.preventDefault()});
addEventListener('keyup',e=>{keys[e.code]=0;kb()});
setInterval(()=>{if(state==='play'){if(keys.ArrowLeft)P.yaw+=.04;if(keys.ArrowRight)P.yaw-=.04;if(!TOUCH&&input.held)input.fire=true}},16);
function lockPtr(){if(TOUCH)return;try{const p=canvas.requestPointerLock&&canvas.requestPointerLock();if(p&&p.catch)p.catch(()=>{})}catch(e){}}
// look: slower while aiming, and slower still when the crosshair is on a target (touch), so fine aim is easy
function look(dx,dy,s){s*=cfg.sens*mix(1,.5,P.aimK)*(TOUCH&&AIM.z?.55:1);P.yaw-=dx*s;P.pitch=clamp(P.pitch-(cfg.inv?-1:1)*dy*s*.85,-.9,.75)}
canvas.addEventListener('mousemove',e=>{if(state!=='play'||TOUCH)return;const lk=document.pointerLockElement===canvas;if(lk||e.buttons)look(e.movementX||0,e.movementY||0,.0024);else look((e.movementX||0)*.6,(e.movementY||0)*.6,.0024)});
canvas.addEventListener('mousedown',e=>{if(TOUCH||state!=='play')return;if(document.pointerLockElement!==canvas)lockPtr();if(e.button===0){input.fire=true;input.held=true}else if(e.button===2){input.aim=true;useTip('Mouse2')}});
addEventListener('mouseup',e=>{if(TOUCH)return;if(e.button===0){input.fire=false;input.held=false}else if(e.button===2)input.aim=false});
canvas.addEventListener('wheel',e=>{if(state==='play'){e.preventDefault();swap()}},{passive:false});
canvas.addEventListener('contextmenu',e=>e.preventDefault());
let mv=null,fireId=null;const looks=new Map();
canvas.addEventListener('touchstart',e=>{e.preventDefault();for(const t of e.changedTouches){
  if(t.clientX<innerWidth*.42&&!mv){mv={id:t.identifier,x:t.clientX,y:t.clientY};const el=$('s1');el.style.left=t.clientX+'px';el.style.top=t.clientY+'px';el.style.display='block';el.firstChild.style.transform=''}
  else looks.set(t.identifier,[t.clientX,t.clientY])}},{passive:false});
function tmove(e){e.preventDefault();for(const t of e.changedTouches){
  if(mv&&t.identifier===mv.id){const dx=t.clientX-mv.x,dy=t.clientY-mv.y,l=Math.hypot(dx,dy),m=Math.min(l,50),nx=l?dx/l:0,ny=l?dy/l:0;$('s1').firstChild.style.transform=`translate(${nx*m}px,${ny*m}px)`;input.mx=nx*m/50;input.my=-ny*m/50;input.run=m>46}
  const L=looks.get(t.identifier);if(L){const dx=t.clientX-L[0],dy=t.clientY-L[1],acc=.75+Math.min(1.6,Math.hypot(dx,dy)*.045);look(dx*acc,dy*acc,.0048);L[0]=t.clientX;L[1]=t.clientY}}}
function tend(e){for(const t of e.changedTouches){if(mv&&t.identifier===mv.id){$('s1').style.display='none';mv=null;input.mx=input.my=0;input.run=false}
  if(looks.has(t.identifier)){looks.delete(t.identifier);if(t.identifier===fireId){fireId=null;input.fire=false}}}}
canvas.addEventListener('touchmove',tmove,{passive:false});canvas.addEventListener('touchend',tend);canvas.addEventListener('touchcancel',tend);
const bf=$('bFire');
bf.addEventListener('touchstart',e=>{e.preventDefault();const t=e.changedTouches[0];fireId=t.identifier;looks.set(t.identifier,[t.clientX,t.clientY]);input.fire=true},{passive:false});
bf.addEventListener('touchmove',tmove,{passive:false});bf.addEventListener('touchend',tend);bf.addEventListener('touchcancel',tend);
const tap=(id,fn)=>{$(id).addEventListener('touchstart',e=>{e.preventDefault();fn()},{passive:false});$(id).addEventListener('click',fn)};
tap('bMelee',melee);FAN.forEach((b,i)=>{b.addEventListener('touchstart',e=>{e.preventDefault();act(i)},{passive:false});b.addEventListener('mousedown',e=>e.preventDefault());b.addEventListener('click',()=>act(i))});tap('bJump',jump);tap('bCr',crouch);tap('bRel',startReload);tap('bSwap',swap);tap('bAim',()=>{input.aim=!input.aim});$('bPause').onclick=()=>pause(true);
if(TOUCH){$('tb').style.display='grid';document.body.classList.add('touch')}
const toggleMap=()=>{mapBig=!mapBig;$('mini').classList.toggle('big',mapBig)};$('mini').addEventListener('click',toggleMap);
const showCfg=()=>{$('sV').textContent=cfg.sens.toFixed(1)+'×';$('sI').textContent=cfg.inv?'INVERT Y: ON':'INVERT Y: OFF';$('sQ').textContent='QUALITY: '+({low:'LOW',med:'MEDIUM',high:'HIGH'}[cfg.q]||'AUTO');const v=cfg.vol===undefined?1:cfg.vol;$('sS').textContent='SOUND: '+(v?Math.round(v*100)+'%':'OFF');saveCfg()};
$('sS').onclick=()=>{const o=[1,.7,.4,0],i=o.indexOf(cfg.vol===undefined?1:cfg.vol);cfg.vol=o[(i+1)%4];setVol();showCfg()};
$('sM').onclick=()=>{cfg.sens=clamp(Math.round((cfg.sens-.1)*10)/10,.3,3);showCfg()};$('sP').onclick=()=>{cfg.sens=clamp(Math.round((cfg.sens+.1)*10)/10,.3,3);showCfg()};$('sI').onclick=()=>{cfg.inv=!cfg.inv;showCfg()};
$('sQ').onclick=()=>{const o=['auto','low','med','high'];cfg.q=o[(o.indexOf(cfg.q)+1)%4];gFail.length=0;gGood=gWarm=gLow=0;gFrom=-1;gCap=TOUCH?30:60;if(READY)applyLevel(qStart());showCfg()};showCfg();
document.addEventListener('visibilitychange',()=>{if(document.hidden)pause(true)});

/* ================= boot ================= */
let saved=null;
$('go').onclick=async()=>{initAudio();loadSounds();if(AC&&AC.state==='suspended')AC.resume();
  if(state==='pause'){pause(false);return}if(state==='loading')return;
  const sv=state==='menu'?saved:null,first=state==='menu'&&!sv;saved=null;state='loading';$('go').disabled=true;$('go').textContent='LOADING STREETS…';if(!first)lockPtr();
  await Promise.all([resetGame(sv),first?story():0]);gWarm=0;state='play';if(first)setTimeout(()=>{if(state==='play')toast('Go up to somebody or something to see what you can do',4800)},2500);$('ov').style.display='none';$('keys').style.display='';$('go').disabled=false;last=performance.now()};
// who you are and what is happening, in three short cards
const STORY=[['MÁLAGA · 23 DEC · 21:50','Something came ashore at the port. You are an ambulance technician with a dead policeman’s pistol.']];
function story(){return new Promise(res=>{const el=$('story'),h=$('stH'),p=$('stP'),n=$('stN');let i=0,done=false;
  const show=()=>{h.textContent=STORY[i][0];p.textContent=STORY[i][1];n.textContent=(i+1)+' / '+STORY.length+(TOUCH?' · tap to continue':' · click or press Space');el.classList.remove('in');void el.offsetWidth;el.classList.add('in')};
  const end=()=>{if(done)return;done=true;el.style.display='none';removeEventListener('keydown',key);lockPtr();res()},next=()=>{if(++i>=STORY.length)end();else show()},key=e=>{if(e.code==='Space'||e.code==='Enter')next();else if(e.code==='Escape')end()};
  $('ov').style.display='none';el.style.display='flex';show();el.onclick=e=>{if(e.target.id==='stS')end();else next()};addEventListener('keydown',key)})}
const J=u=>fetch(u).then(r=>r.json());
function boot(data){
  saved=data&&data.g||null;
  try{const b=JSON.parse(localStorage.getItem('malagaz2')||'{}');if(b.d)$('stats').textContent=`Best: night ${b.d} · ${b.k} kills · ${b.r||0} rescued`}catch(e){}
  Promise.all([J('world.json'),J('models/mocap.json'),J('models/cars.json'),loadPeople(),J('models/tree.json').catch(()=>null),J('models/props.json').catch(()=>null),J('port.json').catch(()=>null),J('transport.json').catch(()=>null),fetch('height.bin').then(r=>r.ok?r.arrayBuffer():null).catch(()=>null),J('river.json').catch(()=>null),J('castles.json').catch(()=>null)]).then(async([m,mo,cj,ppl,tj,pr,po,tr,hb,rv,ca])=>{if(hb&&rv)riverData(rv);if(hb&&ca)castleData(ca);if(hb)heightData(hb);TREE=tj;PROPS=pr;
    W=m;initWorld();if(po)portData(po);if(tr)transportData(tr);buildTextures();buildMaterials();loadCars(cj);buildProtos();buildStatic();buildBores();buildPort();buildBus();buildScooters();buildFx();buildLoose();buildLM();setupLandmarks();buildMini();buildCharacters(mo,ppl);
    const n=startNode();P.x=NX[n];P.z=NZ[n];await updateTiles();
    // every shader is built before the first picture: compiled in the background, then one hidden frame with all passes on, so nothing is left to compile during play
    await SKYP;await Promise.race([Promise.all(PHW),new Promise(r=>setTimeout(r,20000))]);applyLevel(QMAX);try{if(POST)renderer.setRenderTarget(composer.renderTarget1);const pc=renderer.compileAsync(scene,cam);renderer.setRenderTarget(null);await pc}catch(e){renderer.setRenderTarget(null);console.error(e)}
    render(0,performance.now()*.001,0);applyLevel(qStart());$('vig').style.display=POST?'none':'block';READY=true;
    $('go').disabled=false;$('go').textContent=saved?'CONTINUE':'PLAY';
  }).catch(e=>{$('go').textContent='FAILED TO LOAD';console.error(e&&e.stack||e)});
  requestAnimationFrame(frame);
}
const hot=window.claude&&window.claude.hot;
if(hot&&hot.snapshot)hot.snapshot(()=>({g:state==='play'||state==='pause'?{hp:P.hp,ammo:P.ammo,unl:P.unl,w:P.w,mags:P.mags,x:P.x,z:P.z,yaw:P.yaw,kills,day,t:tday,rescued}:null}));
if(hot&&hot.ready)hot.ready(boot);else boot(hot&&hot.data||{});
// handles for debugging from the console
Object.assign(window,{MZ:{notice,WALK,GATE,onWall,inCas,gateAt,get CAS(){return CAS},RAMPS,DK,inRiver,deckAt,rW,rE,rF,get RIV(){return RIV},BORES,CUTS,flow,clearPolice,polCars,inBore,boreAt,floorOf,surf,topAt,relevel,lvf,trench,solid,los,rayWalls,NY,NU,sameLv,boreOf,addSeg,spawnZombieAt,H,HK,HG,up,SCOOTS,getOn,getOff,fallOff,resetScoots,propScoot,setScoot,get SCR(){return SCR},get TR(){return TR},BUSES,FLEE,get BUST(){return BUST},get BUSG(){return BUSG},addBus,dropBus,abandon,spawnBus,pathAt,onRoute,nearStop,breakPane,busDoor,updBuses,exitCar,spawnPerson,get PORT(){return PORT},PERG,qd,qs,onWalk,get W(){return W},roadSegs:()=>roadSegs,props_:()=>props,sfx,from,snd,SND,TAKES,LOOP,VO,AMB,loadSounds,get AC(){return AC},get master(){return master},HD,gates,updHorde,hear,LOOSE,FLY,KIND,take,takeFixed,putDown,throwIt,throwBottle,mkLoose,settle,launch,rmLoose,explode,inBuilding,jump,crouch,lowCover,floorAt,addProp,lampOff,fire,castShot,mkHit,copAI,angryAI,fightAI,startAt,callPolice,provoke,unstick,useDone,freeHost,tileOf,get CARSL(){return CARS},get ao(){return ao},get flowA(){return flowA},get scene(){return scene},tp(s){for(let n=0;n<NX.length;n++)if(nodeName[n]>=0&&W.names[nodeName[n]].includes(s)){P.x=NX[n];P.z=NZ[n];return W.names[nodeName[n]]}return null},get TUN(){return TUN},get ADJ(){return ADJ},tunnelAt,onHill,grade,dests,get CARS(){return CARS},drive,useKey,act,shove,scanUse,USE,TREES,overCar,evt,react,get evts(){return evts},get P(){return P},get zombies(){return zombies},get people(){return people},get tiles(){return tiles},get state(){return state},step,nearestNode,NX,NZ,get nodeW(){return nodeW},startWave,get wave(){return wave},scare,collide,updateTiles,props,damageProp,input,melee,rigs,get kills(){return kills},renderer,scene,sun,cam,THREE,LM,AIM,U,bench,applyLevel,QL,GPU,fin,FIN,skyMat,bakeEnv,get quality(){return QN},get Q(){return Q}}});
