// Puts the triangles and vertices of people/*.bin in the order a graphics card likes, so that it works out fewer vertices twice.
// The meshes stay the same: same triangles, same vertices, same file layout. Run it after tools/blender/people_pack.py.
//   cd tools/people && npm install --ignore-scripts && node reorder.mjs
// A file is written only if its triangles are proved equal to the ones it had.
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {MeshoptEncoder as E} from 'meshoptimizer/encoder';
await E.ready;
const DIR=fileURLToPath(new URL('../../people/',import.meta.url)),index=JSON.parse(fs.readFileSync(DIR+'index.json'));
// one block per level of detail: position 3×i16, uv 2×u16, then indices u16, then normal 3, part 1, joints 4, weights 4, colour 3 (bytes), padded to even
const HEAD=[6,4],TAIL=[3,1,4,4,3];
function read(b,o,{nV,nI}){const take=n=>{const s=b.subarray(o,o+n);o+=n;return s},head=HEAD.map(z=>take(nV*z)),raw=take(nI*2),tail=TAIL.map(z=>take(nV*z));if(o%2)o++;
  return{nV,ix:Uint32Array.from({length:nI},(_,i)=>raw.readUInt16LE(i*2)),s:[...head,...tail],end:o}}
function write(m){const ix=Buffer.alloc(m.ix.length*2);m.ix.forEach((v,i)=>ix.writeUInt16LE(v,i*2));const b=Buffer.concat([...m.s.slice(0,2),ix,...m.s.slice(2)]);return b.length%2?Buffer.concat([b,Buffer.alloc(1)]):b}
const SIZE=[...HEAD,...TAIL];
// every vertex as all its bytes, and every triangle as its three vertices, turned so that the smallest comes first (the winding stays)
const verts=m=>Array.from({length:m.nV},(_,v)=>m.s.map((s,k)=>s.toString('hex',v*SIZE[k],(v+1)*SIZE[k])).join(''));
function tris(m){const V=verts(m),T=[];for(let i=0;i<m.ix.length;i+=3){const t=[V[m.ix[i]],V[m.ix[i+1]],V[m.ix[i+2]]],k=t.indexOf([...t].sort()[0]);T.push(t[k]+t[(k+1)%3]+t[(k+2)%3])}return T.sort()}
const sum=a=>createHash('sha256').update(a.join('\n')).digest('hex');
// how many times a vertex is worked out per triangle, with room for 16 of them
function perTri(ix){const at=new Map();let n=0;for(const v of ix)if(!(n-at.get(v)<16))at.set(v,n++);return n/(ix.length/3)}
const tot={hi:[0,0,0],lo:[0,0,0]};let wrote=0;
for(const p of index.list){const f=DIR+p.id+'.bin',b=fs.readFileSync(f),out=[];let o=0;
  for(const l of['hi','lo']){if(!p[l])continue;const m=read(b,o,p[l]);o=m.end;const ix=m.ix.slice(),[to,used]=E.reorderMesh(ix,true,false);
    let next=used;for(let v=0;v<m.nV;v++)if(to[v]===0xffffffff)to[v]=next++;   // vertices no triangle uses go last: the game averages colours over all of them
    const r={nV:m.nV,ix,s:m.s.map((s,k)=>{const z=SIZE[k],d=Buffer.alloc(s.length);for(let v=0;v<m.nV;v++)s.copy(d,to[v]*z,v*z,(v+1)*z);return d})};
    if(next!==m.nV||sum(tris(m))!==sum(tris(r))||sum(verts(m).sort())!==sum(verts(r).sort()))throw new Error(`${p.id} ${l}: the mesh changed, nothing written`);
    const n=ix.length/3,a=perTri(m.ix),c=perTri(ix);tot[l][0]+=n;tot[l][1]+=a*n;const better=c<a*.99;tot[l][2]+=(better?c:a)*n;out.push(write(better?r:m))}   // leave a mesh alone that is in order already, so that a second run changes nothing
  const d=Buffer.concat(out);if(o!==b.length||d.length!==b.length)throw new Error(`${p.id}: the size changed, nothing written`);
  if(!d.equals(b)){fs.writeFileSync(f,d);wrote++}}
for(const l in tot){const [n,a,c]=tot[l];console.log(l,'vertices worked out per triangle:',(a/n).toFixed(3),'->',(c/n).toFixed(3))}
console.log('files written:',wrote,'of',index.list.length);
