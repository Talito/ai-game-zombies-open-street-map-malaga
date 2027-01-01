// Horde scenarios on the real streets. Start a game, then paste this file into the browser console, or load it and call hordeTests(). Takes about a minute.
window.hordeTests=async()=>{
  const {P,input,step,zombies,people,flowA,NX,NZ,HD}=MZ,out=[],T=1/30,info=[];const ok=(n,c,d)=>out.push((c?'ok    ':'FAIL  ')+n+(c||d===undefined?'':'  '+JSON.stringify(d)));
  const breathe=()=>new Promise(r=>setTimeout(r,0)),clear=()=>{zombies.length=people.length=flowA.length=0};
  const calm=()=>{for(const k of['fire','auto','aim','run','held'])input[k]=false;input.mx=input.my=0;Object.assign(P,{hp:100,st:100,y:0,vy:0,vl:null,cr:false,car:null,sit:null,cl:0,host:null,act:null,hid:false,carry:null,ammo:0})};
  const run=async(s,f)=>{for(let i=0;i<s/T;i++){P.hp=100;people.length=flowA.length=0;step(T);if(f&&f(i*T))return i*T;if(i%40===39)await breathe()}return-1};
  const at=async n=>{clear();calm();P.x=NX[n];P.z=NZ[n];await run(.7)};
  const near=m=>Math.min(...zombies.filter(z=>z.grp&&!z.dead).map(z=>Math.hypot(z.x-NX[m],z.z-NZ[m])));
  const s0=[P.x,P.z],n0=MZ.nearestNode(P.x,P.z,true),spots=[n0];for(let i=0;i<NX.length&&spots.length<9;i+=3){const d=Math.hypot(NX[i]-P.x,NZ[i]-P.z);if(d>20&&d<150&&spots.every(j=>Math.hypot(NX[i]-NX[j],NZ[i]-NZ[j])>45))spots.push(i)}
  // 1. how they come in
  let multi=0,open=0,runs=0,total=0,g0=0;const sizes=[];
  for(const n of spots){await at(n);const g=MZ.gates().length;MZ.startWave();const L=HD.g;runs++;g0=Math.max(g0,g);sizes.push(g+'>'+L.length);const c=zombies.filter(z=>z.grp).length;if(c===L.reduce((a,G)=>a+G.c,0)&&c+HD.wait===Math.min(200,100+(MZ.wave-1)*20))total++;
    if(L.length>1&&new Set(L.map(G=>G.gate)).size===L.length||(g<3&&HD.wait>0)||g<2)multi++;if(g<2||(HD.free>=0&&HD.free!==undefined&&!L.some(G=>G.gate===HD.free)&&near(HD.free)>35))open++;await breathe()}
  ok('each horde has its full number, split between the groups',total===runs,{total,runs});ok('two groups or more, each by a street of its own, wherever three streets lead in',multi===runs,{multi,runs,sizes});ok('one street is left open when they set off',open===runs,{open,runs,sizes});
  info.push('info  streets in > groups, per place: '+sizes.join(', '));
  // 2. they close in from more than one side; flanks wait for the front
  let fork=n0,fg=0;for(const n of spots){await at(n);const g=MZ.gates().length;if(g>fg){fg=g;fork=n}}
  for(const [n,name] of[[n0,'where the test began'],[fork,'where '+fg+' streets meet']]){await at(n);MZ.startWave();let held=false,sides=0,tF=-1;const t=await run(120,t=>{const L=HD.g.filter(G=>G.c);if(L.some(G=>G.state==='hold'))held=true;if(tF<0&&Math.min(...L.map(G=>G.lead))<12)tF=t;const g=new Set();for(const z of zombies)if(z.grp&&!z.dead&&Math.hypot(z.x-P.x,z.z-P.z)<18)g.add(z.grp);sides=Math.max(sides,g.size);return sides>1&&tF>=0});
    ok(name+': the horde reaches you',tF>0,{tF});ok(name+': at least two groups are on you at once',sides>1,{sides,held,groups:HD.g.map(G=>[G.role,G.state,G.c,Math.round(G.lead)])});info.push('info  '+name+': first group after '+tF.toFixed(0)+' s, a second by '+t.toFixed(0)+' s; one waited round the corner: '+held)}
  // 3. losing them
  await at(n0);MZ.startWave();await run(12);{let b=-1;for(let i=0;i<NX.length;i+=7){const d=Math.hypot(NX[i]-P.x,NZ[i]-P.z);if(d>70&&d<110&&near(i)>55&&MZ.nearestNode(NX[i],NZ[i],false)>=0){b=i;break}}
    if(b<0)out.push('skip  losing them: no street far enough from every group');else{const K={x:P.x,z:P.z};HD.K.x=P.x;HD.K.z=P.z;HD.K.t=0;HD.K.sure=true;P.x=NX[b];P.z=NZ[b];P.hid=true;let knew=false,tt=0;await run(18,()=>{tt+=T;if(Math.hypot(HD.K.x-P.x,HD.K.z-P.z)<25)knew=true});ok('out of sight and quiet, they keep to where you were last seen',!knew&&Math.hypot(HD.K.x-K.x,HD.K.z-K.z)<1,{knew});
      const q=zombies.find(z=>z.grp);MZ.hear(P.x,P.z,400);ok('a noise tells them where you are',HD.K.x===P.x&&HD.K.z===P.z);P.hid=false;
      HD.K.x=K.x;HD.K.z=K.z;HD.K.t=20;P.hid=true;await run(7);ok('after about 25 s they pick up your trail again, roughly',Math.hypot(HD.K.x-P.x,HD.K.z-P.z)<30,Math.hypot(HD.K.x-P.x,HD.K.z-P.z));P.hid=false}}
  {await at(n0);MZ.startWave();HD.K.t=5;const G=HD.g[0];G.lead=3;for(const z of zombies)if(z.grp===G){z.x=P.x+Math.random();z.z=P.z+Math.random();z.see=false}HD.K.x=P.x;HD.K.z=P.z;P.x+=400;let s=false;for(let i=0;i<HD.g.length*2;i++){MZ.updHorde(.5);s=s||G.s>=0}ok('arriving where you were and finding nobody, they search the streets around',s)}
  // 4. cost
  {await at(n0);MZ.startWave();const t0=performance.now();for(let i=0;i<40;i++){HD.K.x+=6;MZ.updHorde(.01)}const ms=(performance.now()-t0)/40;ok('thinking takes under 4 ms twice a second',ms<4,ms);info.push('info  '+ms.toFixed(2)+' ms per think')}
  clear();calm();P.x=s0[0];P.z=s0[1];step(T);return out.concat(info)};
