// Picture quality. Start a game, then paste this file into the browser console, or load it and call levelTests().
// Automatic quality moves between the levels during play, so every switch must leave a picture on the screen and no graphics error behind.
window.levelTests=async()=>{
  const out=[],w=ms=>new Promise(r=>setTimeout(r,ms)),gl=MZ.renderer.getContext(),q0=MZ.quality,c=document.createElement('canvas'),x=c.getContext('2d',{willReadFrequently:true});c.width=64;c.height=40;
  const lum=()=>new Promise(r=>requestAnimationFrame(()=>{x.drawImage(MZ.renderer.domElement,0,0,64,40);const d=x.getImageData(0,0,64,40).data;let s=0;for(let i=0;i<d.length;i+=4)s+=d[i]+d[i+1]+d[i+2];r(s/7680)}));
  for(let a=0;a<MZ.QL.length;a++)for(let b=0;b<MZ.QL.length;b++){if(a===b)continue;MZ.applyLevel(a);await w(90);while(gl.getError());MZ.applyLevel(b);await w(150);let l=0;for(let i=0;i<4;i++)l=Math.max(l,await lum());const e=gl.getError();   // the best of four: a picture read between two frames comes back empty
    out.push((l>10&&!e?'ok    ':'FAIL  ')+'level '+a+' to '+b+(l>10&&!e?'':'  brightness '+l.toFixed(1)+', graphics error '+e))}
  MZ.applyLevel(q0);return out};
