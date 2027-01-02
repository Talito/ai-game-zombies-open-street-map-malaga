// Sound. Start a game, then paste this file into the browser console, or load it and call soundTests(). It measures what reaches the output; it cannot judge how it sounds.
window.soundTests=async()=>{
  const {P,TAKES,SND,LOOP,VO,AC,master,snd,sfx,from,AMB}=MZ,out=[],w=ms=>new Promise(r=>setTimeout(r,ms)),ok=(n,c,d)=>out.push((c?'ok    ':'FAIL  ')+n+(c||d===undefined?'':'  '+JSON.stringify(d)));
  if(!AC||AC.state!=='running')return['needs sound switched on (state: '+(AC&&AC.state)+')'];for(let i=0;i<60&&Object.keys(TAKES).some(k=>!SND[k]||SND[k].length<TAKES[k]);i++)await w(200);
  const short=Object.keys(TAKES).filter(k=>SND[k].length!==TAKES[k]);ok('every recording loads',!short.length,short);
  ok('sounds start at once',Object.keys(SND).every(k=>/wave/.test(k)||SND[k].every(b=>(b.off||0)<.12)),Object.keys(SND).map(k=>[k,Math.max(...SND[k].map(b=>b.off||0))]).filter(a=>a[1]>=.12));
  // everything else is silenced while one sound is measured on the left and the right ear
  const sp=AC.createChannelSplitter(2),A=[0,1].map(i=>{const a=AC.createAnalyser();a.fftSize=2048;sp.connect(a,i);return a}),buf=new Float32Array(2048);
  const g=AC.createGain();g.gain.value=1;const real=master.connect;master.disconnect();master.connect(g);g.connect(sp);const peak=async ms=>{const p=[0,0],t=performance.now();while(performance.now()-t<ms){A.forEach((a,i)=>{a.getFloatTimeDomainData(buf);for(const v of buf)p[i]=Math.max(p[i],Math.abs(v))});await w(20)}return p.map(v=>+v.toFixed(3))};
  document.getElementById('bPause').click();await w(700);const floor=Math.max(...await peak(400)),lev={};
  for(const k in TAKES){if(/engine|crowd/.test(k))continue;snd(k,{v:1,r:[1,1]});lev[k]=Math.max(...await peak(/gull|wave|siren|rumble/.test(k)?900:260));await w(60)}
  const quiet=Object.keys(lev).filter(k=>lev[k]<floor*1.5+.03);ok('every sound is heard',!quiet.length,{quiet,floor,lev});
  const s=Math.sin(P.yaw),c=Math.cos(P.yaw),R=[-c,s];for(let i=0;i<60&&VO.n>0;i++)await w(100);await w(200);snd('pistol',{v:1,x:P.x+R[0]*5,z:P.z+R[1]*5,far:30});const r=await peak(300);await w(900);snd('pistol',{v:1,x:P.x-R[0]*5,z:P.z-R[1]*5,far:30});const l=await peak(300);ok('a shot on the right is louder in the right ear, and the other way round',r[1]>r[0]*1.3&&l[0]>l[1]*1.3,{right:r,left:l});
  await w(900);snd('pistol',{v:1,x:P.x+s*6,z:P.z+c*6,far:30});const n=Math.max(...await peak(300));await w(900);snd('pistol',{v:1,x:P.x+s*120,z:P.z+c*120,far:30});const f=Math.max(...await peak(300));ok('far away is quieter',f<n*.5,{near:n,far:f});
  for(let i=0;i<200;i++)snd('groan',{v:.3,x:P.x+i%9,z:P.z});ok('a crowd of infected does not pile up voices',VO.by.groan<=4,VO.by);await w(2500);ok('voices are given back when they end',VO.n<=2,VO.n);
  master.disconnect();{const k=AC.createDynamicsCompressor();k.threshold.value=-10;k.ratio.value=8;k.attack.value=.003;k.release.value=.16;master.connect(k);k.connect(AC.destination)}document.getElementById('go').click();await w(600);
  out.push('info  loudest sample per sound: '+Object.entries(lev).map(e=>e.join(' ')).join(', '));return out};
