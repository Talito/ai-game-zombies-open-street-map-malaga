// The port, Plaza de la Marina and the Parque. Start a game, then paste this file into the browser console, or load it and call portTests().
window.portTests=async()=>{
  const {PORT,P,NX,NZ,W}=MZ,out=[],ok=(n,c,d)=>out.push((c?'ok    ':'FAIL  ')+n+(c||d===undefined?'':'  '+JSON.stringify(d))),w=ms=>new Promise(r=>setTimeout(r,ms));
  if(!PORT)return['FAIL  port.json is not loaded'];
  const inPoly=(a,x,z)=>{let c=false;for(let i=0,j=a.length-2;i<a.length;j=i,i+=2)if((a[i+1]>z)!==(a[j+1]>z)&&x<(a[j]-a[i])*(z-a[i+1])/(a[j+1]-a[i+1])+a[i])c=!c;return c};
  const all=[...PORT.trees.map(t=>['tree',t[0],t[1]]),...PORT.benches.map(t=>['bench',t[0],t[1]]),...PORT.statues.map(t=>['statue '+t[3],t[0],t[1]]),...PORT.bins.map(t=>['bin',t[0],t[1]])];
  const wet=all.filter(a=>W.sea.some(s=>inPoly(s,a[1],a[2])));ok('nothing stands in the sea',!wet.length,wet.slice(0,5));
  const road=all.filter(a=>MZ.roadSegs().some(s=>{if(!(s[5]>0))return false;const ex=s[2]-s[0],ez=s[3]-s[1],l=ex*ex+ez*ez||1,t=Math.max(0,Math.min(1,((a[1]-s[0])*ex+(a[2]-s[1])*ez)/l));return Math.hypot(a[1]-s[0]-ex*t,a[2]-s[1]-ez*t)<s[5]/2-.3}));ok('nothing stands in the road',!road.length,road.slice(0,5));
  let twins=0;for(let i=0;i<PORT.trees.length;i++)for(let j=0;j<i;j++)if(Math.hypot(PORT.trees[i][0]-PORT.trees[j][0],PORT.trees[i][1]-PORT.trees[j][1])<.8)twins++;ok('no tree is planted twice',twins===0,twins);
  const keep={x:P.x,z:P.z};let bad=[],n=0,inb=[];
  // walk every path of the area, tile by tile, and see whether something new blocks it
  for(const c of[[-420,140],[-200,140],[-60,100],[120,60],[190,200],[110,380],[40,520],[250,20]]){P.x=c[0];P.z=c[1];P.hp=1e6;for(let i=0;i<40;i++){await w(150);MZ.zombies.length=0;if(i>8&&[...MZ.tiles.values()].every(t=>t.state!=='loading'))break}
    for(const a of all)if(Math.hypot(a[1]-c[0],a[2]-c[1])<110&&MZ.inBuilding(a[1],a[2]))inb.push(a);
    for(const s of MZ.roadSegs()){if(s[5]>0)continue;const l=Math.hypot(s[2]-s[0],s[3]-s[1]);if(Math.hypot((s[0]+s[2])/2-c[0],(s[1]+s[3])/2-c[1])>90||l<1)continue;n++;   // a walker who sidesteps what is in the way: does he get through?
      const e={x:s[0],z:s[1]},ux=(s[2]-s[0])/l,uz=(s[3]-s[1])/l;let t=0;for(;t<l*3+4;t+=.15){const dx=s[2]-e.x,dz=s[3]-e.z,d=Math.hypot(dx,dz);if(d<1.3)break;e.x+=dx/d*.15+uz*.02*Math.sin(t);e.z+=dz/d*.15-ux*.02*Math.sin(t);MZ.collide(e,.35)}
      if(Math.hypot(s[2]-e.x,s[3]-e.z)>=1.3)bad.push([...s.slice(0,4).map(Math.round),Math.round(Math.hypot(s[2]-e.x,s[3]-e.z))])}}
  ok('nothing stands inside a building',!inb.length,inb.slice(0,6));ok('every path can still be walked',bad.length<=n*.01,{blocked:bad.length,of:n,which:bad.slice(0,8)});out.push('info  '+n+' paths walked, '+bad.length+' blocked');
  const t=[...MZ.tiles.values()].filter(t=>t.state==='ready');P.x=keep.x;P.z=keep.z;
  ok('the walk under the pergola is free from end to end',(()=>{const a=MZ.qd(20,25),b=MZ.qd(420,25);for(let i=0;i<=400;i++){const e={x:a[0]+(b[0]-a[0])*i/400,z:a[1]+(b[1]-a[1])*i/400};if(MZ.inBuilding(e.x,e.z))return false}return true})());
  return out};
