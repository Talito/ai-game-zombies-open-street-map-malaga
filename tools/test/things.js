// Carrying and throwing scenarios. Start a game, then paste this file into the browser console, or load it and call thingTests().
window.thingTests=async()=>{
  const {P,input,step,zombies,people,flowA,NX,NZ,LOOSE,FLY,KIND}=MZ,out=[],T=1/60,w=ms=>new Promise(r=>setTimeout(r,ms));
  const keep={z:zombies.slice(),q:people.slice(),f:flowA.slice(),P:{...P}};if(!keep.z.length||!keep.q.length)return['needs at least one zombie and one person in the loaded area'];
  const ok=(n,c,d)=>out.push((c?'ok    ':'FAIL  ')+n+(c||d===undefined?'':'  '+JSON.stringify(d)));
  let sx=P.x,sz=P.z,syaw=0,bd=0;const free=(x,z)=>{const e={x,z};MZ.collide(e,.6);return Math.hypot(e.x-x,e.z-z)<.001};
  for(const n of [...NX.keys()].sort((a,b)=>(NX[a]-P.x)**2+(NZ[a]-P.z)**2-(NX[b]-P.x)**2-(NZ[b]-P.z)**2).slice(0,60)){for(let a=0;a<6.28;a+=.13){let d=0;while(d<20&&free(NX[n]+Math.sin(a)*d,NZ[n]+Math.cos(a)*d))d+=.4;if(d>bd){bd=d;sx=NX[n];sz=NZ[n];syaw=a}}if(bd>=20)break}
  const at=d=>[sx+Math.sin(syaw)*d,sz+Math.cos(syaw)*d],mine=[];
  const reset=()=>{zombies.length=people.length=flowA.length=0;for(const k of['fire','auto','aim','run','held'])input[k]=false;input.mx=input.my=0;if(P.carry){const L=P.carry;P.carry=null;MZ.rmLoose(L)}while(mine.length)MZ.rmLoose(mine.pop());for(const L of LOOSE.slice())if(!L.tile)MZ.rmLoose(L);
    Object.assign(P,{x:sx,z:sz,yaw:syaw,by:syaw,pitch:0,hp:100,st:100,tired:false,y:0,vy:0,vl:null,cr:false,crK:0,airK:0,car:null,sit:null,cl:0,host:null,act:null,hid:false,grab:0,rel:0,cd:0,mcd:0,aimK:0,bottles:0});step(T)};
  const go=s=>{for(let i=0;i<s/T;i++)step(T)};
  const mk=(k,d,y=0)=>{const [x,z]=at(d),L=MZ.mkLoose(k,x,y,z,syaw);MZ.settle(L);mine.push(L);return L};
  const Z=(d,o)=>{const [x,z]=at(d),e={...keep.z[0],x,z,gy:undefined,dy:0,_x:undefined,s:1,hp:500,type:0,sp:0,dead:false,rise:0,feed:0,alert:0,atk:9,act:0,kx:0,kz:0,hit:0,prey:null,wait:99,node:-1,at:null,wave:0,see:false,losT:9,bt:0,...o};zombies.push(e);return e};
  const far=L=>Math.hypot(L.x-sx,L.z-sz);
  for(const k of['gas','crate','fruit','card','chair','bin']){reset();const L=mk(k,1);const T0=MZ.scanUse();MZ.useKey();const got=P.carry===L;const m=P.mags[0];input.fire=true;step(T);const thrown=!P.carry;go(/gas|bin/.test(k)?7:3.5);
    ok(k+': picked up, thrown, lands 3-14 m away and comes to rest without firing the gun',got&&thrown&&P.mags[0]===m&&!L.gone&&!FLY.includes(L)&&far(L)>3&&far(L)<14&&L.y===0,{label:T0&&T0.label,got,thrown,gone:L.gone,fly:FLY.includes(L),d:far(L),y:L.y})}
  {reset();const L=mk('crate',1);MZ.take(L);MZ.fire&&input.my===0;MZ.melee();MZ.putDown();go(.6);ok('a crate put down stays where you put it',far(L)<1.3&&L.y===0&&L.prop&&!FLY.length,{d:far(L),y:L.y})
   const M=mk('crate',0);MZ.take(M);MZ.putDown();go(.6);ok('a second one goes on top',Math.abs(M.y-KIND.crate.h)<.02,M.y);MZ.take(M);MZ.putDown();go(.4);P.yaw=syaw;const s=MZ.scanUse();ok('the top one is offered first',s&&s.o===M,s&&s.o&&s.o.y);MZ.damageProp(L,999);go(.8);ok('with the bottom one broken, the top one falls to the street',L.gone&&M.y===0,M.y)}
  {reset();const L=mk('gas',1),z=Z(9);MZ.take(L);P.pitch=.1;step(T);MZ.throwIt();go(3);const calm=!L.gone;const hp=z.hp;L.hp=20;MZ.damageProp(L,42);ok('a thrown gas bottle does not explode on landing, and does when shot',calm&&L.gone,{calm,gone:L.gone});await w(50)}
  {reset();const z=Z(4,{hp:200});const L=mk('crate',1);MZ.take(L);step(T);MZ.throwIt();let down=false;for(let i=0;i<60;i++){step(T);down=down||z.rise>.5}ok('a crate hurts an infected and knocks it down',z.hp<200&&down,{hp:z.hp,down})}
  {reset();P.bottles=1;MZ.throwBottle();const L=LOOSE[LOOSE.length-1],z=Z(14,{x:at(9)[0]+4,z:at(9)[1]});go(2.5);ok('a glass bottle breaks where it lands and draws them',L.gone&&P.bottles===0&&z.bt>0,{gone:L.gone,bt:z.bt})}
  {reset();const L=mk('crate',5,0),N=mk('crate',5,KIND.crate.h);const z=Z(7,{alert:60,sp:1,yaw:syaw+Math.PI});let t=0;const [wx,wz]=at(5);for(;t<60&&!L.gone;t+=T){z.x=at(5.75)[0];z.z=at(5.75)[1];z.alert=60;z.yaw=syaw+Math.PI;step(T);P.hp=100}ok('the infected break a crate that bars the way, in seconds not at once',L.gone&&t>1.5&&t<20,{gone:L.gone,t})}
  {reset();let m=null;for(const t of MZ.tiles.values())if(t.state==='ready'&&t.mv)for(const q of t.mv)if(!q.gone&&q.kind==='bin'){m=q;break}if(m){const y=m.mesh.geometry.attributes.position.array[m.v0*3+1];MZ.takeFixed(m);const L=P.carry;ok('a street bin comes out of the street and into your hands',L&&L.kind==='bin'&&m.vn>0&&y>-1&&m.mesh.geometry.attributes.position.array[m.v0*3+1]===-90&&m.prop.gone,{vn:m.vn})}else out.push('skip  no bin nearby')}
  {let bad=0,n=0;for(const L of LOOSE)if(L.tile){n++;if(MZ.inBuilding(L.x,L.z))bad++}ok('no box or gas bottle stands inside a building',bad===0&&n>0,{bad,n});out.push('info  '+n+' things standing in the street: '+Object.keys(KIND).map(k=>k+' '+KIND[k].L.length).join(', '))}
  reset();zombies.push(...keep.z);people.push(...keep.q);flowA.push(...keep.f);Object.assign(P,keep.P,{carry:null});return out};
