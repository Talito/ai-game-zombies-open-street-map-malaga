# Step 2: cut loops and one-shot moves out of the sampled takes, make them loop cleanly, take out the travel, and write them for the game
import numpy as np, json, sys
J=['Hips','LowerBack','Spine','Spine1','Neck','Neck1','Head','LeftShoulder','LeftArm','LeftForeArm','LeftHand','RightShoulder','RightArm','RightForeArm','RightHand','LeftUpLeg','LeftLeg','LeftFoot','LeftToeBase','RightUpLeg','RightLeg','RightFoot','RightToeBase']
ix={n:i for i,n in enumerate(J)}
OUT=[('Hips','Hips'),('Spine','LowerBack'),('Spine1','Spine'),('Spine2','Spine1'),('Neck','Neck1'),('Head','Head'),('LeftShoulder','LeftShoulder'),('LeftArm','LeftArm'),('LeftForeArm','LeftForeArm'),('LeftHand','LeftHand'),
     ('RightShoulder','RightShoulder'),('RightArm','RightArm'),('RightForeArm','RightForeArm'),('RightHand','RightHand'),('LeftUpLeg','LeftUpLeg'),('LeftLeg','LeftLeg'),('LeftFoot','LeftFoot'),('LeftToeBase','LeftToeBase'),
     ('RightUpLeg','RightUpLeg'),('RightLeg','RightLeg'),('RightFoot','RightFoot'),('RightToeBase','RightToeBase')]
def qmul(a,b):
    w1,x1,y1,z1=np.moveaxis(a,-1,0);w2,x2,y2,z2=np.moveaxis(b,-1,0)
    return np.stack([w1*w2-x1*x2-y1*y2-z1*z2,w1*x2+x1*w2+y1*z2-z1*y2,w1*y2-x1*z2+y1*w2+z1*x2,w1*z2+x1*y2-y1*x2+z1*w2],-1)
def qinv(a): return a*np.array([1,-1,-1,-1],np.float64)
def qrot(q,v): return qmul(qmul(q,np.concatenate([np.zeros(v.shape[:-1]+(1,)),v],-1)),qinv(q))[...,1:]
def qyaw(a): return np.stack([np.cos(a/2),0*a,np.sin(a/2),0*a],-1)      # about three.js Y
def slerp(a,b,t):
    d=np.sum(a*b,-1,keepdims=True);b=np.where(d<0,-b,b);d=np.abs(d).clip(0,1);th=np.arccos(d);s=np.sin(th);t=np.asarray(t)[...,None] if np.ndim(t) else t
    w1=np.where(s<1e-5,1-t,np.sin((1-t)*th)/np.where(s<1e-5,1,s));w2=np.where(s<1e-5,t,np.sin(t*th)/np.where(s<1e-5,1,s));o=a*w1+b*w2;return o/np.linalg.norm(o,axis=-1,keepdims=True)
class Take:
    def __init__(s,name):
        d=np.load('npz/'+name+'.npz');q=d['q'].astype(np.float64);p=d['p'].astype(np.float64)
        q=np.stack([q[...,0],q[...,1],q[...,3],-q[...,2]],-1);p=np.stack([p[...,0],p[...,2],-p[...,1]],-1)        # Blender axes -> three.js axes (y up, facing +z)
        s.D=qmul(q[1:],qinv(q[:1]));s.P=p[1:];s.n=len(s.P)                                                           # each joint's world rotation away from the T-pose
        toes=np.minimum(s.P[:,ix['LeftToeBase'],1],s.P[:,ix['RightToeBase'],1]);s.floor=np.percentile(toes,2)
        s.hT=p[0,0,1]-min(p[0,ix['LeftToeBase'],1],p[0,ix['RightToeBase'],1]);s.name=name
        f=qrot(s.D[:,0],np.array([0,0,1.]));s.yaw=np.unwrap(np.arctan2(f[:,0],f[:,2]))
        s.hz=(s.P[:,0,1]-s.floor)/s.hT;s.up=(s.P[:,ix['Neck'],1]-s.P[:,0,1])/np.linalg.norm(s.P[:,ix['Neck']]-s.P[:,0],axis=1)
        s.face=qrot(s.D[:,ix['Spine1']],np.array([0,0,1.]))[:,1]      # +1 chest to the sky, -1 chest to the ground
    def feat(s,i):   # pose signature in the body's own heading frame
        R=qyaw(-s.yaw[i]);k=[ix[n] for n in('LeftFoot','RightFoot','LeftHand','RightHand','LeftLeg','RightLeg','Head')];return qrot(R[None],s.P[i,k]-s.P[i,0]).ravel()/s.hT
    def frame(s,a,b,N):   # resample [a,b] to N+1 samples
        t=np.linspace(a,b,N+1);i0=np.floor(t).astype(int).clip(0,s.n-2);fr=t-i0;return slerp(s.D[i0],s.D[i0+1],fr[:,None]),s.P[i0,0]*(1-fr[:,None])+s.P[i0+1,0]*fr[:,None]
def emit(D,hp,T,yaw0,org):
    R=qyaw(np.array(-yaw0));Dn=qmul(R[None,None],D);pn=qrot(R[None],(hp-org))
    pn[:,1]=hp[:,1]-T.floor;return Dn,pn/T.hT
def pack(D,p,**kw):
    q=D[:,[ix[b] for a,b in OUT]];q=np.stack([q[...,1],q[...,2],q[...,3],q[...,0]],-1)      # x y z w for three.js
    for i in range(1,len(q)):q[i]=np.where(np.sum(q[i]*q[i-1],-1,keepdims=True)<0,-q[i],q[i])
    o=dict(n=len(q)-1,q=[round(float(v),4) for v in q.ravel()],p=[round(float(v),4) for v in p.ravel()]);o.update(kw);return o
def loop(name,N,lo,hi,win=None,move=True,tmin=.6,tmax=2.4,label=''):
    T=Take(name);a0,a1=(int(win[0]*30),int(win[1]*30)) if win else (0,T.n-1);best=None
    F=np.array([T.feat(i) for i in range(T.n)]);V=np.gradient(F,axis=0)
    for s in range(a0,a1-int(tmin*30)):
        e0,e1=s+int(tmin*30),min(a1,s+int(tmax*30))
        if e1<=e0:continue
        c=np.linalg.norm(F[e0:e1]-F[s],axis=1)+6*np.linalg.norm(V[e0:e1]-V[s],axis=1)+(0.6*np.abs(T.yaw[e0:e1]-T.yaw[s]))
        k=int(np.argmin(c));e=e0+k;d=np.linalg.norm(T.P[e,0,[0,2]]-T.P[s,0,[0,2]])/T.hT;spd=d*30/(e-s)
        if move and not(lo<=spd<=hi):continue
        if best is None or c[k]<best[0]:best=(c[k],s,e,d)
    c,s,e,d=best;D,hp=T.frame(s,e,N)
    trav=hp[-1]-hp[0];trav[1]=0;yaw0=np.arctan2(trav[0],trav[2]) if move else float(np.mean(T.yaw[s:e+1]))
    t=np.linspace(0,1,N+1)
    hp=hp-(t[:,None]*trav if move else 0)                                   # walk on the spot
    hp=hp+t[:,None]*(hp[0]-hp[-1]);corr=qmul(D[0],qinv(D[-1]));I=np.zeros_like(corr);I[...,0]=1;D=qmul(slerp(np.broadcast_to(I,(N+1,)+I.shape),np.broadcast_to(corr,(N+1,)+corr.shape),t[:,None]),D)   # close the loop: spread the seam error over the cycle
    org=hp.mean(0);Dn,pn=emit(D,hp,T,yaw0,org)
    print('%-8s %-7s cycle %.2f-%.2fs (%.2fs) cost %.3f dist %.2f h  speed %.2f h/s  yawdrift %.2f'%(label,name,s/30,e/30,(e-s)/30,c,d,d*30/(e-s),T.yaw[e]-T.yaw[s]))
    return pack(Dn,pn,dur=round((e-s)/30,3),dist=round(float(d),4),loop=1)
def shot(name,N,a,b,label='',align=None):
    T=Take(name);s,e=int(a*30),int(b*30);D,hp=T.frame(s,e,N);yaw0=T.yaw[s];org=hp[0].copy()
    Dn,pn=emit(D,hp,T,yaw0,org)
    ax=lambda Dq,pp,i:np.arctan2(*((qrot(Dq[i,0],np.array([0,1.,0]))[[0,2]])))      # which way the trunk lies on the ground
    print('%-8s %-7s %.2f-%.2fs  hz %.2f>%.2f  face %.2f>%.2f  end off (%.2f,%.2f) h'%(label,name,a,b,T.hz[s],T.hz[e],T.face[s],T.face[e],pn[-1,0],pn[-1,2]))
    return Dn,pn,T
C={}
C['walk']=loop('91_04',32,.7,1.6,label='walk');C['slow']=loop('104_35',36,.3,1.0,tmax=3.2,label='slow');C['run']=loop('09_01',24,2.5,6,tmin=.4,tmax=1.2,label='run');C['jog']=loop('35_17',24,2.2,6,tmin=.4,tmax=1.2,label='jog')
C['wary']=loop('91_32',32,.25,1.4,tmax=3,label='wary');C['zombie']=loop('104_41',40,.2,1.0,tmax=4,label='zombie');C['limp']=loop('77_19',40,.3,1.4,tmin=1.0,tmax=3,win=(2,8.2),label='limp');C['mummy']=loop('91_05',40,.3,1.2,tmax=3.5,label='mummy');C['sway']=loop('91_09',44,0,0,win=(6,20),move=False,tmin=2.4,tmax=5,label='sway')
C['idle']=loop('82_08',30,0,0,win=(.5,7.5),move=False,tmin=2.2,tmax=4.5,label='idle');C['talk']=loop('18_08',48,0,0,win=(2,16),move=False,tmin=3.2,tmax=6,label='talk');C['phone']=loop('79_37',30,0,0,win=(1.2,4.6),move=False,tmin=1.8,tmax=3.2,label='phone');C['scared']=loop('79_73',30,0,0,win=(1,7),move=False,tmin=1.6,tmax=3.5,label='scared')

# ---- one-shot moves: a fall onto the back, and getting up again from that exact spot ----
Df,pf,Tf=shot('90_18',30,.55,1.8,label='fallB')
neck=lambda T,i:np.arctan2(T.P[i,ix['Neck'],0]-T.P[i,0,0],T.P[i,ix['Neck'],2]-T.P[i,0,2])
aF=neck(Tf,int(1.8*30))-Tf.yaw[int(.55*30)]                      # direction the body lies in, in the clip's own frame
C['fallB']=pack(Df,pf,dur=1.25,loop=0,end=[round(float(pf[-1,0]),3),round(float(pf[-1,2]),3),0])
T=Take('111_06');A=T.frame(int(1.3*30),int(2.9*30),14);B=T.frame(int(6.3*30),int(10.5*30),30)
dy=T.yaw[int(2.9*30)]-T.yaw[int(6.3*30)];R=qyaw(np.array(dy));Bd=qmul(R[None,None],B[0]);Bp=qrot(R[None],B[1]-B[1][0])+A[1][-1];Bp[:,1]=B[1][:,1]      # carry on from where the first half stopped, skipping the long sit
k=6;w=((np.arange(k)+1)/(k+1));Bd[:k]=slerp(np.broadcast_to(A[0][-1],Bd[:k].shape),Bd[:k],w[:,None]);Bp[:k]=A[1][-1]*(1-w[:,None])+Bp[:k]*w[:,None]
D=np.concatenate([A[0],Bd[1:]]);hp=np.concatenate([A[1],Bp[1:]])
i0=int(1.3*30);aR=np.arctan2(T.P[i0,ix['Neck'],0]-T.P[i0,0,0],T.P[i0,ix['Neck'],2]-T.P[i0,0,2])
rot=aF-aR;Rr=qyaw(np.array(rot));Dn=qmul(Rr[None,None],D);pn=qrot(Rr[None],hp-hp[0])/T.hT;pn[:,1]=(hp[:,1]-T.floor)/T.hT;pn[:,0]+=pf[-1,0];pn[:,2]+=pf[-1,2]
fw=qrot(Dn[-1,0],np.array([0,0,1.]));endyaw=float(np.arctan2(fw[0],fw[2]))
print('riseB: start face %.2f hz %.2f -> end hz %.2f, end offset (%.2f,%.2f) h, end yaw %.2f; fall end (%.2f,%.2f) lies at %.2f rad'%(T.face[i0],T.hz[i0],(hp[-1,1]-T.floor)/T.hT,pn[-1,0],pn[-1,2],endyaw,pf[-1,0],pf[-1,2],aF))
C['riseB']=pack(Dn,pn,dur=2.6,loop=0,end=[round(float(pn[-1,0]),3),round(float(pn[-1,2]),3),round(endyaw,3)])
json.dump(dict(j=[a for a,b in OUT],c=C,note='Motion data derived from the CMU Graphics Lab Motion Capture Database (mocap.cs.cmu.edu), BVH conversion by B. Hahne; retimed, looped and re-rooted with Blender and numpy.'),open('/home/claude/v3/site/models/mocap.json','w'),separators=(',',':'))
import os;print('bytes',os.path.getsize('/home/claude/v3/site/models/mocap.json'),{k:(v['n'],v.get('dist')) for k,v in C.items()})
