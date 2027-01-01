// Jumping and crouching scenarios. Start a game, then paste this file into the browser console, or load it and call moveTests().
// It empties the street, puts a bench, a car and an infected at known places, and moves the player by stepping the game itself.
window.moveTests=()=>{
  const {P,AIM,input,step,zombies,people,flowA,addProp,NX,NZ}=MZ,out=[],T=1/60;
  const keep={z:zombies.slice(),q:people.slice(),f:flowA.slice(),P:{...P}};
  if(!keep.z.length)return['needs at least one zombie in the loaded area'];
  const ok=(n,c,d)=>out.push((c?'ok    ':'FAIL  ')+n+(c||d===undefined?'':'  '+JSON.stringify(d)));
  const wipe=()=>{zombies.length=people.length=flowA.length=0;for(const k of['fire','auto','aim','run'])input[k]=false;input.mx=input.my=0};
  let sx=P.x,sz=P.z,syaw=0,bd=0;wipe();P.car=P.sit=null;P.cl=0;
  // the most open 20 m nearby: nothing may be in the way but what the test puts there
  const near=[...NX.keys()].sort((a,b)=>(NX[a]-keep.P.x)**2+(NZ[a]-keep.P.z)**2-(NX[b]-keep.P.x)**2-(NZ[b]-keep.P.z)**2).slice(0,60);
  const free=(x,z)=>{const e={x,z};MZ.collide(e,.6);return Math.hypot(e.x-x,e.z-z)<.001};
  for(const n of near){for(let a=0;a<6.28;a+=.13){let d=0;while(d<20&&free(NX[n]+Math.sin(a)*d,NZ[n]+Math.cos(a)*d))d+=.4;if(d>bd){bd=d;sx=NX[n];sz=NZ[n];syaw=a}}if(bd>=20)break}
  const at=d=>[sx+Math.sin(syaw)*d,sz+Math.cos(syaw)*d],along=()=>(P.x-sx)*Math.sin(syaw)+(P.z-sz)*Math.cos(syaw);
  const reset=()=>{wipe();Object.assign(P,{x:sx,z:sz,yaw:syaw,by:syaw,pitch:0,hp:100,st:100,tired:false,y:0,vy:0,vl:null,cr:false,crK:0,airK:0,car:null,sit:null,cl:0,host:null,act:null,hid:false,grab:0,rel:0,cd:0,aimK:0})};
  const go=(s,f)=>{for(let i=0;i<s/T;i++){step(T);if(f&&f(i))return true}return false};
  const Z=d=>{const [x,z]=at(d),e={...keep.z[0],x,z,s:1,hp:500,type:0,sp:0,dead:false,rise:0,feed:0,alert:0,atk:9,act:0,kx:0,kz:0,hit:0,prey:null,wait:99,node:-1,at:null,wave:0,see:false,losT:0,bt:0};zombies.length=0;zombies.push(e);return e};
  const bench=(d,o)=>{const [x,z]=at(d),p={x,z,r:.6,top:.48,gone:false,tile:null,static:true,...o};addProp(p);return p};
  // 1. height
  {reset();let hi=0,t=0;MZ.jump();go(1.5,i=>{hi=Math.max(hi,P.y);if(P.y>0)t=i*T});ok('a jump goes about a metre up and comes back down',hi>.9&&hi<1.2&&P.y===0&&t<1,{hi,t,y:P.y})}
  // 2. a bench stops you walking, and is cleared running
  {const p=bench(5);reset();input.my=1;go(3);const w=along();reset();input.my=1;input.run=true;go(3,()=>{if(along()>3.1&&along()<3.3)MZ.jump()});const j=along();p.gone=true;ok('a bench stops a walker',w<4.3,w);ok('a running jump clears the bench',j>7,j)}
  // 3. standing on it
  {const p=bench(0);reset();P.y=.7;P.vy=-.5;go(.6);const y=P.y;input.my=1;go(1);p.gone=true;ok('you can land on a bench',Math.abs(y-.48)<.02,y);ok('and walk off it',P.y===0&&along()>1,{y:P.y,d:along()})}
  // 4. tall things and walls
  {const p=bench(5,{top:undefined,r:.3});reset();input.my=1;input.run=true;go(2.5,()=>{if(along()>3.4&&along()<3.6)MZ.jump()});const d=Math.abs(along());p.gone=true;ok('a jump does not go over something tall',d<5,d)}
  {reset();let a=syaw,n=0;do{a+=.1;P.yaw=a;step(T)}while((AIM.dist>25||AIM.dist<4)&&n++<63);input.my=1;input.run=true;let inside=false,near=99;go(5,i=>{P.st=100;if(i%50===0)MZ.jump();near=Math.min(near,AIM.dist);if(MZ.inBuilding(P.x,P.z))inside=true});ok('a jump does not go through a wall',!inside)}
  // 5. crouching
  {reset();MZ.crouch();input.my=1;go(2);const c=along();reset();input.my=1;go(2);ok('crouching is slower',c<along()*.65,{c,w:along()})}
  {reset();let z=Z(18);go(.8);const s=z.see;reset();P.cr=true;z=Z(18);go(.8);ok('an idle infected sees you at 18 m standing, not crouching',s&&!z.see,{standing:s,crouching:z.see})}
  {const p=bench(1.4,{r:.9,top:undefined});reset();let z=Z(8);z.alert=9;go(.8);const s=z.see;reset();P.cr=true;z=Z(8);z.alert=9;go(.8);const c=z.see;p.gone=true;ok('a car in between hides you only when you crouch',s&&!c,{standing:s,crouching:c})}
  {reset();P.cr=true;const z=Z(8);z.alert=9;go(.8);ok('crouching in the open hides nothing from one already hunting you',z.see)}
  // 6. over a real car
  {let done=false,why='no car with room on both sides nearby';for(const t of MZ.tiles.values()){if(done||t.state!=='ready'||!t.cars)continue;for(const c of t.cars){if(c.mesh||c.dead)continue;const W=MZ.CARS[c.type].W,ca=Math.cos(c.a),sa=Math.sin(c.a),o=W/2+.62,A=[c.x+ca*o,c.z-sa*o],B=[c.x-ca*(W/2+.9),c.z+sa*(W/2+.9)];
      if(!free(...B))continue;reset();P.x=A[0];P.z=A[1];P.yaw=Math.atan2(B[0]-A[0],B[1]-A[1]);input.my=1;MZ.jump();if(!P.vl)continue;let hi=0;go(1,()=>{hi=Math.max(hi,P.y);return!P.vl});const d=(P.x-c.x)*-ca+(P.z-c.z)*sa;why={d,hi};if(d>W/2&&hi>.9)done=true;break}if(done)break}ok('you go over a parked car from the side',done,why)}
  wipe();zombies.push(...keep.z);people.push(...keep.q);flowA.push(...keep.f);Object.assign(P,keep.P);return out};
