# Blender step 1: read each motion-capture take, run the skeleton forward, and sample every joint's world rotation and position at 30 fps
import bpy, sys, glob, os, numpy as np
try: bpy.ops.preferences.addon_enable(module='io_anim_bvh')
except Exception as e: print('addon', e)
J=['Hips','LowerBack','Spine','Spine1','Neck','Neck1','Head','LeftShoulder','LeftArm','LeftForeArm','LeftHand','RightShoulder','RightArm','RightForeArm','RightHand','LeftUpLeg','LeftLeg','LeftFoot','LeftToeBase','RightUpLeg','RightLeg','RightFoot','RightToeBase']
for path in sorted(glob.glob('bvh/*.bvh')):
    name=os.path.basename(path)[:-4]
    bpy.ops.wm.read_factory_settings(use_empty=True)
    try: bpy.ops.preferences.addon_enable(module='io_anim_bvh')
    except Exception: pass
    bpy.ops.import_anim.bvh(filepath=path,global_scale=0.056444,frame_start=1,use_fps_scale=False,update_scene_fps=False,update_scene_duration=True,rotate_mode='NATIVE',axis_forward='-Z',axis_up='Y')
    arm=[o for o in bpy.data.objects if o.type=='ARMATURE'][0];sc=bpy.context.scene;n=int(sc.frame_end)
    frames=[1]+list(range(2,n+1,4));Q=np.zeros((len(frames),len(J),4),np.float32);Pp=np.zeros((len(frames),len(J),3),np.float32)
    for i,f in enumerate(frames):
        sc.frame_set(f);bpy.context.view_layer.update()
        for k,jn in enumerate(J):
            pb=arm.pose.bones[jn];m=arm.matrix_world@pb.matrix;q=m.to_quaternion();Q[i,k]=(q.w,q.x,q.y,q.z);h=m.translation;Pp[i,k]=(h.x,h.y,h.z)
    np.savez_compressed('npz/'+name+'.npz',q=Q,p=Pp)
    print(name,len(frames),'hipz T',round(float(Pp[0,0,2]),3),'head',np.round(Pp[0,6],2),'Lhand',np.round(Pp[0,10],2),'Ltoe',np.round(Pp[0,18],2),flush=True)
