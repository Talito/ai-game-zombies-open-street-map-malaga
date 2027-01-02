// Gets people/*.bin ready for the game. Run it after tools/blender/people_pack.py; files it has packed before are fine too.
//   cd tools/people && npm install --ignore-scripts && node pack.mjs
// 1. Triangles and vertices go in the order a graphics card likes, so that it works out fewer vertices twice.
// 2. The result is compressed with meshoptimizer. The sizes of the pieces go in people/index.json (z); unpackPerson in game.js puts them back.
// Nothing is lost: a file is written only if its triangles, unpacked again, are proved equal to the ones it had.
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {MeshoptEncoder as E} from 'meshoptimizer/encoder';
import {MeshoptDecoder as D} from 'meshoptimizer/decoder';
await E.ready;await D.ready;
const DIR=fileURLToPath(new URL('../../people/',import.meta.url)),index=JSON.parse(fs.readFileSync(DIR+'index.json'));
// one block per level of detail: position 3×i16, uv 2×u16, then indices u16, then normal 3, part 1, joints 4, weights 4, colour 3 (bytes), padded to even
const HEAD=[6,4],TAIL=[3,1,4,4,3];
function read(b,o,{nV,nI}){const take=n=>{const s=b.subarray(o,o+n);o+=n;return s},head=HEAD.map(z=>take(nV*z)),raw=take(nI*2),tail=TAIL.map(z=>take(nV*z));if(o%2)o++;
  return{nV,ix:Uint32Array.from({length:nI},(_,i)=>raw.readUInt16LE(i*2)),s:[...head,...tail],end:o}}
const SIZE=[...HEAD,...TAIL];
// the compressed pieces: which blocks travel together, and the bytes each vertex takes in them
const SETS=[[[0,3],8],[[1,2],8],[[4,5],8],[[6],4]];
function squeeze(m){const z=SETS.map(([ks,w])=>{const a=new Uint8Array(m.nV*w);let c=0;for(const k of ks){for(let v=0;v<m.nV;v++)for(let i=0;i<SIZE[k];i++)a[v*w+c+i]=m.s[k][v*SIZE[k]+i];c+=SIZE[k]}return Buffer.from(E.encodeVertexBuffer(a,m.nV,w))});
  z.push(Buffer.from(E.encodeIndexBuffer(new Uint8Array(Uint16Array.from(m.ix).buffer),m.ix.length,2)));return z}
function unsqueeze(b,o,{nV,nI,z}){const s=SIZE.map(w=>Buffer.alloc(nV*w)),next=n=>b.subarray(o,o+=n);
  SETS.forEach(([ks,w],j)=>{const a=new Uint8Array(nV*w);D.decodeVertexBuffer(a,nV,w,next(z[j]));let c=0;for(const k of ks){for(let v=0;v<nV;v++)for(let i=0;i<SIZE[k];i++)s[k][v*SIZE[k]+i]=a[v*w+c+i];c+=SIZE[k]}});
  const ix=new Uint16Array(nI);D.decodeIndexBuffer(new Uint8Array(ix.buffer),nI,2,next(z[4]));return{nV,ix:Uint32Array.from(ix),s,end:o}}
// every vertex as all its bytes, and every triangle as its three vertices, turned so that the smallest comes first (the winding stays)
const verts=m=>Array.from({length:m.nV},(_,v)=>m.s.map((s,k)=>s.toString('hex',v*SIZE[k],(v+1)*SIZE[k])).join(''));
function tris(m){const V=verts(m),T=[];for(let i=0;i<m.ix.length;i+=3){const t=[V[m.ix[i]],V[m.ix[i+1]],V[m.ix[i+2]]],k=t.indexOf([...t].sort()[0]);T.push(t[k]+t[(k+1)%3]+t[(k+2)%3])}return T.sort()}
const sum=a=>createHash('sha256').update(a.join('\n')).digest('hex');
// how many times a vertex is worked out per triangle, with room for 16 of them
function perTri(ix){const at=new Map();let n=0;for(const v of ix)if(!(n-at.get(v)<16))at.set(v,n++);return n/(ix.length/3)}
const tot={hi:[0,0,0],lo:[0,0,0]};let wrote=0,raw=0,packed=0;
for(const p of index.list){const f=DIR+p.id+'.bin',b=fs.readFileSync(f),out=[];let o=0;
  for(const l of['hi','lo']){if(!p[l])continue;const m=p[l].z?unsqueeze(b,o,p[l]):read(b,o,p[l]);o=m.end;const ix=m.ix.slice(),[to,used]=E.reorderMesh(ix,true,false);
    let next=used;for(let v=0;v<m.nV;v++)if(to[v]===0xffffffff)to[v]=next++;   // vertices no triangle uses go last: the game averages colours over all of them
    const r={nV:m.nV,ix,s:m.s.map((s,k)=>{const z=SIZE[k],d=Buffer.alloc(s.length);for(let v=0;v<m.nV;v++)s.copy(d,to[v]*z,v*z,(v+1)*z);return d})};
    const n=ix.length/3,a=perTri(m.ix),c=perTri(ix);tot[l][0]+=n;tot[l][1]+=a*n;const better=!p[l].z&&c<a*.99;tot[l][2]+=(better?c:a)*n;const g=better?r:m,z=squeeze(g),e={nV:m.nV,nI:m.ix.length,z:z.map(x=>x.length)},t=unsqueeze(Buffer.concat(z),0,e);
    if(next!==m.nV||sum(tris(m))!==sum(tris(t))||sum(verts(m).sort())!==sum(verts(t).sort()))throw new Error(`${p.id} ${l}: the mesh changed, file not written`);
    raw+=m.nV*25+m.ix.length*2;p[l]=e;out.push(...z)}   // a mesh that is packed or in order already keeps its order, so that a second run changes nothing
  const d=Buffer.concat(out);packed+=d.length;if(o!==b.length)throw new Error(`${p.id}: bytes left over, file not written`);
  if(!d.equals(b)){fs.writeFileSync(f,d);wrote++}}
for(const l in tot){const [n,a,c]=tot[l];console.log(l,'vertices worked out per triangle:',(a/n).toFixed(3),'->',(c/n).toFixed(3))}
fs.writeFileSync(DIR+'index.json',JSON.stringify(index));
console.log('bytes:',raw,'->',packed);
console.log('files written:',wrote,'of',index.list.length);
