// Shooting and fighting scenarios. Start a game, then paste this file into the browser console, or load it and call shotTests().
// It empties the street around the player, puts bodies at known places, fires without spread, and reports who was hit.
window.shotTests=()=>{
  const {P,AIM,input,step,zombies,people,flowA,props,NX,NZ}=MZ,out=[],rand=Math.random;Math.random=()=>.5;
  const keep={z:zombies.slice(),q:people.slice(),f:flowA.slice(),p:props.slice(),P:{...P}},T=1e-5;
  if(!keep.z.length||!keep.q.length){Math.random=rand;return['needs at least one zombie and one person in the loaded area']}
  const wipe=()=>{zombies.length=people.length=flowA.length=props.length=0;for(const k of['fire','auto','aim','run'])input[k]=false;input.mx=input.my=0;MZ.USE.push=null};
  const Z=(x,z,o)=>{const e={...keep.z[0],x,z,gy:undefined,dy:0,_x:undefined,s:1,hp:500,type:0,dead:false,rise:0,feed:0,alert:0,atk:9,act:0,kx:0,kz:0,hit:0,prey:null,wait:9,at:null,...o};zombies.push(e);return e};
  const C=(x,z,o)=>{const e={...keep.q[0],x,z,gy:undefined,dy:0,_x:undefined,s:1,state:'calm',wait:9,pose:0,hidden:false,cl:0,vy:0,vl:null,pole:null,seat:null,guard:null,chat:null,so:null,wtr:null,plan:null,bag:false,kid:false,fight:false,hasKid:false,cop:false,ang:0,cor:0,aim:0,alarm:0,at:null,...o};people.push(e);return e};
  const look=(tx,ty,tz)=>{for(let i=0;i<14;i++){step(T);const cp=Math.cos(P.pitch),cx=AIM.tx-Math.sin(P.yaw)*cp*AIM.dist,cy=AIM.ty-Math.sin(P.pitch)*AIM.dist,cz=AIM.tz-Math.cos(P.yaw)*cp*AIM.dist;P.yaw=Math.atan2(tx-cx,tz-cz);P.pitch=Math.atan2(ty-cy,Math.hypot(tx-cx,tz-cz))}step(T)};
  const reset=(w,k)=>{Object.assign(P,{x:sx,z:sz,yaw:syaw,pitch:0,hp:100,cd:0,rel:0,bloom:0,moving:0,aimK:k||0,w:w||0,car:null,sit:null,cl:0,host:null,act:null,melee:0,grab:0,hurtT:0});P.mags[0]=P.mags[1]=P.mags[2]=9;wipe()};
  const ok=(n,c,d)=>out.push((c?'ok    ':'FAIL  ')+n+(c||d===undefined?'':'  '+JSON.stringify(d)));
  // a spot with 45 m of open street ahead
  let sx=P.x,sz=P.z,syaw=0,bd=0;wipe();P.car=P.sit=null;P.cl=0;
  const near=[...NX.keys()].sort((a,b)=>(NX[a]-keep.P.x)**2+(NZ[a]-keep.P.z)**2-(NX[b]-keep.P.x)**2-(NZ[b]-keep.P.z)**2).slice(0,60);
  for(const n of near){for(let a=0;a<6.28;a+=.13){P.x=NX[n];P.z=NZ[n];P.yaw=a;P.pitch=.02;P.aimK=0;step(T);if(AIM.dist>bd){bd=AIM.dist;sx=P.x;sz=P.z;syaw=a}}if(bd>60)break}
  const at=(d,l=0)=>[sx+Math.sin(syaw)*d-Math.cos(syaw)*l,sz+Math.cos(syaw)*d+Math.sin(syaw)*l];
  // 1. somebody under the crosshair with a zombie behind them
  for(const k of[0,1])for(const d of[1.5,2,4,8,15]){reset(0,k);const [x,z]=at(d),q=C(x,z);look(x,1.2,z);const f=AIM.dist*0+30,z2=Z(x+Math.sin(P.yaw)*(f-d),z+Math.cos(P.yaw)*(f-d));P.aimK=k;step(T);MZ.fire();
    ok((k?'aimed':'hip')+', person at '+d+' m, zombie behind: the person is hit, not the zombie',q.state==='dead'&&z2.hp===500,{person:q.state,zombie:z2.hp})}
  // 2. one bullet, one body
  for(const w of[0,1,2]){reset(w,1);const [x,z]=at(5),a=Z(x,z);look(x,1.2,z);const b=Z(x+Math.sin(P.yaw)*1.5,z+Math.cos(P.yaw)*1.5);P.aimK=1;step(T);MZ.fire();ok('weapon '+w+' stops in the first of two zombies',a.hp<500&&b.hp===500,{first:a.hp,second:b.hp})}
  // 3. a zombie with its hands on you
  {reset();const [x,z]=at(.45,.2),a=Z(x,z);look(...[at(8)[0],1.4,at(8)[1]]);MZ.fire();ok('zombie touching the player is hit',a.hp<500,{hp:a.hp})}
  // 4. postures
  {reset(0,1);const [x,z]=at(6),q=C(x,z,{pose:1,hidden:true,state:'hide',fear:99});look(x,.6,z);MZ.fire();ok('crouching person is hit',q.state==='dead',q.state)}
  {reset(0,1);const [x,z]=at(6),q=C(x,z,{pose:1,hidden:true,state:'hide',fear:99});look(x,1.6,z);MZ.fire();ok('shot over a crouching person misses them',q.state!=='dead',q.state)}
  {reset(0,1);const [x,z]=at(9),q=C(x,z,{cl:2,state:'stun',stun:9,kx:0,kz:0});look(x,2.9,z);MZ.fire();ok('person up a lamp post is hit where they are',q.state==='dead',q.state)}
  {reset(0,1);const [x,z]=at(9);flowA.push({...(keep.f[0]||{}),x,z,s:1,yaw:0,t:-1e9,still:true});const uf=flowA[0];look(x,1.2,z);uf.x=x;uf.z=z;if(keep.f.length){MZ.fire();ok('background walker is hit',!flowA.includes(uf))}else out.push('skip  background walker (none loaded)')}
  // 5. walls
  {reset(0,1);P.pitch=0;let a=syaw,n=0;do{a+=.1;P.yaw=a;step(T)}while((AIM.dist>25||AIM.dist<4)&&n++<63);const wx=AIM.tx+Math.sin(P.yaw)*1.2,wz=AIM.tz+Math.cos(P.yaw)*1.2,zz=Z(wx,wz);MZ.fire();ok('zombie behind a wall is not hit',zz.hp===500,{hp:zz.hp})}
  // 6. police
  if(MZ.copAI)for(const blocked of[false,true]){reset();P.x+=200;const [x,z]=at(2),q=C(x,z,{cop:true,state:'cop',ct:0,aim:0}),[tx,tz]=at(12),zz=Z(tx,tz);let by=null;if(blocked){const m=at(7);by=C(m[0],m[1])}
    for(let i=0;i<60;i++)MZ.copAI(q,.05);ok(blocked?'police hold fire with a bystander in the way':'police shoot a zombie in the open',blocked?zz.hp===500&&by.state!=='dead':zz.hp<500,{zombie:zz.hp})}
  else out.push('FAIL  police: copAI not exposed');
  // 7. blows land on contact, and only if you are still there
  if(MZ.angryAI)for(const dodge of[false,true]){reset();const [x,z]=at(.9),q=C(x,z,{ang:9,state:'wary',hitT:0});let n=0;while(!q.at&&n++<40)MZ.angryAI(q,.02);const before=P.hp;if(dodge){P.x-=Math.sin(syaw)*3;P.z-=Math.cos(syaw)*3}for(let i=0;i<20&&(q.at||i<1);i++)MZ.angryAI(q,.02);ok(dodge?'stepping back dodges a punch':'a punch lands',dodge?P.hp===before:P.hp<before,{before,after:P.hp})}
  else out.push('FAIL  fights: angryAI not exposed');
  wipe();zombies.push(...keep.z);people.push(...keep.q);flowA.push(...keep.f);props.push(...keep.p);Object.assign(P,keep.P);Math.random=rand;return out};
