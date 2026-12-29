const p=require('puppeteer-core');const http=require('http');const fs=require('fs');const path=require('path');
const dir='/home/claude/test3';
const srv=http.createServer((q,r)=>{const f=path.join(dir,q.url==='/'?'index.html':q.url.split('?')[0]);fs.readFile(f,(e,d)=>{if(e){r.writeHead(404);r.end();return}r.writeHead(200,{'content-type':f.endsWith('.html')?'text/html':f.endsWith('.json')?'application/json':f.endsWith('.jpg')?'image/jpeg':f.endsWith('.png')?'image/png':'text/javascript'});r.end(d)})}).listen(8125,async()=>{
 const mobile=process.argv[2]==='m';const tag=process.argv[5]||'';
 const b=await p.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']});
 const pg=await b.newPage();await pg.setViewport(mobile?{width:390,height:780,hasTouch:true,isMobile:true}:{width:1280,height:720});
 pg.on('console',m=>{const t=m.text();if(!/GL Driver|404/.test(t))console.log('LOG',t.slice(0,600))});pg.on('pageerror',e=>console.log('ERR',e.message));
 await pg.goto('http://localhost:8125/');await pg.waitForFunction('!document.getElementById("go").disabled',{timeout:90000});
 await pg.click('#go');await new Promise(r=>setTimeout(r,900));if(process.env.STORY)await pg.screenshot({path:'/home/claude/t/story.jpg',type:'jpeg',quality:80});await pg.evaluate(()=>{const s=document.getElementById('stS');if(s&&s.offsetParent)s.click()});await pg.waitForFunction('MZ.state==="play"',{timeout:120000});await new Promise(r=>setTimeout(r,6000));
 await pg.screenshot({path:`/home/claude/t/p3${mobile?'m':''}${tag}.jpg`,type:'jpeg',quality:78});
 const scr=process.argv[3];if(scr){const out=await pg.evaluate(scr);console.log('EVAL',JSON.stringify(out));await new Promise(r=>setTimeout(r,+process.argv[4]||3000));await pg.screenshot({path:`/home/claude/t/a3${mobile?'m':''}${tag}.jpg`,type:'jpeg',quality:78})}
 console.log('STATE',JSON.stringify(await pg.evaluate('({state:MZ.state,z:MZ.zombies.length,ppl:MZ.people.length,hp:MZ.P.hp,kills:MZ.kills,rigs:MZ.rigs.map(r=>[r.hi.n,r.lo.n]),q:MZ.quality})')));
 await b.close();srv.close();});
