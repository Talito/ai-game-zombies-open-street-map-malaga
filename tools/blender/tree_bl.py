# a broad street tree (ficus, as on the Alameda): limbs grown as a skeleton and skinned in Blender, plus leaf cards around the limb ends
import bpy,bmesh,json,random,math
import numpy as np
from mathutils import Vector
random.seed(7);bpy.ops.wm.read_factory_settings(use_empty=True)
verts=[];edges=[];radii=[];tips=[]
def add(p,r):verts.append(tuple(p));radii.append(r);return len(verts)-1
def grow(i,p,d,length,r,depth):
    n=3 if depth<2 else 2
    for s in range(n):
        d=(d+Vector((random.uniform(-.22,.22),random.uniform(-.22,.22),random.uniform(-.02,.2)))).normalized();p=p+d*length/n;r2=r*(1-.22*(s+1)/n);j=add(p,r2);edges.append((i,j));i=j
    if depth>=3 or r<.035:tips.append(p.copy());return
    k=3 if depth==0 else 2+(random.random()<.45)
    ph=random.uniform(0,6.283)
    for b in range(k):
        a=ph+b*6.283/k+random.uniform(-.35,.35);spread=.75 if depth==0 else .6
        nd=(d*(1-spread*.55)+Vector((math.cos(a),math.sin(a),.25))*spread).normalized();grow(i,p,nd,length*random.uniform(.68,.85),r2*random.uniform(.58,.7),depth+1)
root=add(Vector((0,0,0)),.42);grow(root,Vector((0,0,0)),Vector((0,0,1)),2.6,.34,0)
me=bpy.data.meshes.new('t');me.from_pydata(verts,edges,[]);ob=bpy.data.objects.new('t',me);bpy.context.scene.collection.objects.link(ob)
sk=ob.modifiers.new('s','SKIN')
for v,r in zip(me.skin_vertices[0].data,radii):v.radius=(r,r)
me.skin_vertices[0].data[0].use_root=True
ob.modifiers.new('sub','SUBSURF').levels=1;dc=ob.modifiers.new('d','DECIMATE');dc.ratio=.05
dg=bpy.context.evaluated_depsgraph_get();ev=ob.evaluated_get(dg).to_mesh();ev.calc_loop_triangles()
T=lambda v:(round(v[0],3),round(v[2],3),round(-v[1],3))
pos=[];nor=[];ix=[]
for v in ev.vertices:pos+=T(v.co);nor+=T(v.normal)
for t in ev.loop_triangles:ix+=list(t.vertices)
# leaf cards: clustered round every limb end and filling a broad crown; normals point out from the crown so the canopy shades as one rounded mass
c=np.mean(np.array(tips),0);lp=[];ln=[];lu=[];li=[]
def card(p,size):
    n=(Vector(p)-Vector((c[0],c[1],c[2]-1.2))).normalized();ax=Vector((random.uniform(-1,1),random.uniform(-1,1),random.uniform(-.5,.9))).normalized();u=ax.cross(Vector((random.uniform(-1,1),random.uniform(-1,1),random.uniform(-1,1)))).normalized();v=ax.cross(u)
    q=[Vector(p)-u*size-v*size,Vector(p)+u*size-v*size,Vector(p)+u*size+v*size,Vector(p)-u*size+v*size];b=len(lp)//3
    for k,(uu,vv) in enumerate(((0,0),(1,0),(1,1),(0,1))):lp.extend(T(q[k]));ln.extend(T(n));lu.extend((uu,vv))
    li.extend((b,b+1,b+2,b,b+2,b+3))
for t in tips:
    for k in range(6):card(t+Vector((random.uniform(-1.1,1.1),random.uniform(-1.1,1.1),random.uniform(-.5,1.))),random.uniform(.95,1.5))
R=max(np.linalg.norm(np.array(tips)[:,:2]-c[:2],axis=1))
for k in range(44):
    a=random.uniform(0,6.283);e=random.uniform(.05,1.25);rr=R*random.uniform(.55,1.05)*math.cos(min(e,1.2)*.9);card(Vector((c[0]+math.cos(a)*rr,c[1]+math.sin(a)*rr,c[2]-.6+math.sin(e)*2.6)),random.uniform(1.,1.6))
print('trunk verts',len(pos)//3,'tris',len(ix)//3,'tips',len(tips),'cards',len(li)//6,'crown centre',[round(float(x),2) for x in c])
json.dump({'t':{'p':pos,'n':nor,'i':ix},'l':{'p':lp,'n':ln,'u':lu,'i':li}},open('/home/claude/v3/site/models/tree.json','w'),separators=(',',':'))
