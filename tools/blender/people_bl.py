# Blender step: import each avatar, reduce the skeleton to the body joints, write hi and lo meshes as numpy arrays
import bpy,sys,os,glob,json
import numpy as np
SRC='/home/claude/mh/rb/Assets/Avatars';OUT='/home/claude/mh/npz'
side=lambda s,S:{f'Bip01 {s} Clavicle':f'{S}Shoulder',f'Bip01 {s} UpperArm':f'{S}Arm',f'Bip01 {s} Forearm':f'{S}ForeArm',f'Bip01 {s} Hand':f'{S}Hand',f'Bip01 {s} Thigh':f'{S}UpLeg',f'Bip01 {s} Calf':f'{S}Leg',f'Bip01 {s} Foot':f'{S}Foot',f'Bip01 {s} Toe0':f'{S}ToeBase'}
MAP={'Bip01 Pelvis':'Hips','Bip01 Spine':'Spine','Bip01 Spine1':'Spine1','Bip01 Spine2':'Spine2','Bip01 Neck':'Neck','Bip01 Head':'Head',**side('L','Left'),**side('R','Right')}
ORDER=[('Hips',None),('Spine','Hips'),('Spine1','Spine'),('Spine2','Spine1'),('Neck','Spine2'),('Head','Neck')]
for S in('Left','Right'):ORDER+=[(S+'Shoulder','Spine2'),(S+'Arm',S+'Shoulder'),(S+'ForeArm',S+'Arm'),(S+'Hand',S+'ForeArm')]
for S in('Left','Right'):ORDER+=[(S+'UpLeg','Hips'),(S+'Leg',S+'UpLeg'),(S+'Foot',S+'Leg'),(S+'ToeBase',S+'Foot')]
NAMES=[n for n,_ in ORDER];IDX={n:i for i,n in enumerate(NAMES)}
T=lambda v:(v[0],v[2],-v[1])   # Blender (z up, facing -y) to the game's axes (y up, facing +z)
def mesh_arrays(ob,arm,kept):
    me=ob.data;me.calc_loop_triangles();M=ob.matrix_world;R=M.to_3x3().normalized()
    uvl=me.uv_layers.active.data;gn=[g.name for g in ob.vertex_groups]
    mats=[m.name for m in me.materials]
    key={};pos=[];nor=[];uv=[];mat=[];ji=[];jw=[];ix=[]
    for lt in me.loop_triangles:
        mi=lt.material_index
        for li in lt.loops:
            vi=me.loops[li].vertex_index;u=uvl[li].uv;k=(vi,round(u[0],4),round(u[1],4),mi)
            j=key.get(k)
            if j is None:
                j=len(pos);key[k]=j;v=me.vertices[vi];pos.append(T(M@v.co));nor.append(T(R@v.normal));uv.append((u[0],u[1]));mat.append(mi)
                w={}
                for g in v.groups:
                    b=kept.get(gn[g.group],'Hips');w[b]=w.get(b,0)+g.weight
                w=sorted(w.items(),key=lambda t:-t[1])[:4];s=sum(x[1] for x in w) or 1
                if not w:w=[('Hips',1)];s=1
                ji.append([IDX[x[0]] for x in w]+[0]*(4-len(w)));jw.append([x[1]/s for x in w]+[0]*(4-len(w)))
            ix.append(j)
    return dict(pos=np.array(pos,'f4'),nor=np.array(nor,'f4'),uv=np.array(uv,'f4'),mat=np.array(mat,'u1'),ji=np.array(ji,'u1'),jw=np.array(jw,'f4'),ix=np.array(ix,'u4')),mats
def run(path):
    name=os.path.basename(path)[:-4]
    bpy.ops.wm.read_factory_settings(use_empty=True);bpy.ops.import_scene.fbx(filepath=path)
    arm=[o for o in bpy.data.objects if o.type=='ARMATURE'][0];meshes=[o for o in bpy.data.objects if o.type=='MESH'];ob=max(meshes,key=lambda o:len(o.data.vertices))
    import re
    nn=lambda s:re.sub(r'^Bip\d+','Bip01',s);kept={}
    for b in arm.data.bones:
        p=b
        while p is not None and nn(p.name) not in MAP:p=p.parent
        kept[b.name]=MAP[nn(p.name)] if p is not None else 'Hips'
    W=arm.matrix_world;jp={}
    for b in arm.data.bones:
        if nn(b.name) in MAP:jp[MAP[nn(b.name)]]=T(W@b.head_local)
    for S in('Left','Right'):
        if S+'ToeBase' not in jp:f=jp[S+'Foot'];jp[S+'ToeBase']=(f[0],.02,f[2]+.12)
    for m in list(ob.modifiers):ob.modifiers.remove(m)
    hi,mats=mesh_arrays(ob,arm,kept)
    tris=len(hi['ix'])//3;lo_ob=ob.copy();lo_ob.data=ob.data.copy();bpy.context.scene.collection.objects.link(lo_ob)
    d=lo_ob.modifiers.new('d','DECIMATE');d.ratio=min(1,1000/tris);dg=bpy.context.evaluated_depsgraph_get();ev=lo_ob.evaluated_get(dg);me2=bpy.data.meshes.new_from_object(ev,preserve_all_data_layers=True,depsgraph=dg)
    lo_ob.modifiers.clear();lo_ob.data=me2
    lo,_=mesh_arrays(lo_ob,arm,kept)
    np.savez(os.path.join(OUT,name+'.npz'),joints=np.array([jp[n] for n in NAMES],'f4'),mats=np.array(mats),**{'hi_'+k:v for k,v in hi.items()},**{'lo_'+k:v for k,v in lo.items()})
    print('OK',name,'bones',len(arm.data.bones),'hi',len(hi['pos']),tris,'lo',len(lo['pos']),len(lo['ix'])//3,mats,'hip',round(jp['Hips'][1],3),'head',round(jp['Head'][1],3))
only=sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else []
for f in sorted(glob.glob(SRC+'/*/*/Export/*.fbx')):
    if only and not any(o in f for o in only):continue
    try:run(f)
    except Exception as e:
        import traceback;traceback.print_exc();print('FAIL',f,e)
json.dump([[n,p] for n,p in ORDER],open(os.path.join(OUT,'order.json'),'w'))
