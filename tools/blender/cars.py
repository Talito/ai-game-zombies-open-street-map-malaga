# Blender: model each car body as a lofted, subdivided surface (not an extruded outline), paint its panels, glass, lights and arches by region,
# reduce it for the game, and work out how the same mesh crumples in a front and a rear impact.
import bpy,bmesh,json,math,base64,numpy as np
SPEC=[['microcar',2.7,1.5,.98,1.52,0,.2,1.25,.5,.28,.03],['city car',3.6,1.62,.95,1.47,.05,.4,1.5,.65,.3,.16],['hatchback',4.15,1.74,.95,1.45,.08,.55,1.55,.72,.32,.2],['saloon',4.55,1.78,.94,1.42,.78,.6,1.15,.72,.33,.12],
 ['estate',4.65,1.78,.94,1.46,.05,.5,2.15,.72,.33,.05],['coupé',4.3,1.78,.9,1.3,.72,.85,.75,.85,.33,.03],['crossover',4.45,1.84,1.08,1.67,.06,.45,1.9,.68,.37,.14],['big 4x4',4.95,1.95,1.16,1.8,.06,.5,2.2,.72,.4,.05],
 ['people carrier',4.5,1.8,1.04,1.68,.04,.35,2.3,.95,.33,.05],['small van',4.45,1.8,1.12,1.86,0,.1,2.75,.6,.34,.05],['big van',5.7,2.02,1.22,2.4,0,.08,3.9,.55,.36,.02],['pick-up',5.25,1.86,1.1,1.74,1.65,.12,1.35,.62,.38,.01],
 ['roadster',4.0,1.72,.88,1.22,.8,.5,.7,.8,.32,.01],['old saloon',4.2,1.66,.92,1.4,.7,.3,1.3,.45,.31,.02],['taxi',4.55,1.78,.94,1.42,.78,.6,1.15,.72,.33,.035],['police car',4.15,1.74,.95,1.45,.08,.55,1.55,.72,.32,0],['ambulance',5.7,2.02,1.22,2.4,0,.08,3.9,.55,.36,.006],['delivery van',4.45,1.8,1.12,1.86,0,.1,2.75,.6,.34,.03]]
def h3(a,b,c):
    v=math.sin(a*12.9898+b*78.233+c*37.719)*43758.5453;return v-math.floor(v)
out=[]
for ti,(name,L,W,belt,roof,a,b,c,dd,r,share) in enumerate(SPEC):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    xr,xf=-L/2,L/2;x1=xr+a;x2=x1+b;x3=x2+c;x4=x3+dd
    P=[(xr,belt*.73)]+([(xr+.32,belt*.95),(x1,belt)] if a>.2 else [(xr+.03,belt)])+[(x2,roof-.03),(x3,roof),(x4,belt+.01),(xf-.24,belt-.11),(xf,belt*.62)]
    px=[p[0] for p in P];py=[p[1] for p in P];top=lambda x:float(np.interp(x,px,py))
    xs=sorted(set([round(xr+(xf-xr)*(1-math.cos(math.pi*i/21))/2,3) for i in range(22)]+[round(v,3) for v in (x1,x2,x3,x4,xf-.24)]));st=[xs[0]]
    for x in xs[1:]:
        if x-st[-1]>.045:st.append(x)
    van=ti in(9,10,16,17);bm=bmesh.new();rings=[]
    for x in st:
        t=abs(x)/(L/2);hw=W/2*(1-.13*t**3.2);e=abs(x)-(L/2-.16)
        if e>0:hw*=math.sqrt(max(.05,1-(e/.16)**2*.4))
        y0=.24+.12*t**6;tp=top(x);gh=tp>belt+.08
        if gh:tum=.1 if van else .2;half=[(hw*.5,y0),(hw*.95,y0+.02),(hw,y0+.2),(hw,belt-.12),(hw*.97,belt),(hw*(1-tum),tp-.05),(hw*(1-tum)*.8,tp),(0,tp+.025)]
        else:half=[(hw*.5,y0),(hw*.95,y0+.02),(hw,y0+.2),(hw,max(y0+.26,tp-.2)),(hw*.96,tp-.04),(hw*.8,tp),(hw*.45,tp+.012),(0,tp+.02)]
        ring=[(-z,y) for z,y in half[:-1]]+[half[-1]]+[(z,y) for z,y in reversed(half[:-1])]
        rings.append([bm.verts.new((x,y,z)) for z,y in ring])
    kl=bm.faces.layers.int.new('k');mid=(x2+x3)/2;xa=(xr+max(.62,L*.17),xf-max(.66,L*.18));fixed=ti in(14,15,16);body=7 if(fixed or ti==17) else 0;nS=len(rings)
    for i in range(nS-1):       # paint each panel by where it sits on the body, so the edges of glass, lamps and trim follow the mesh lines exactly
        A,B=rings[i],rings[i+1];xm=(st[i]+st[i+1])/2;gh=top(st[i])>belt+.1 and top(st[i+1])>belt+.1
        for k in range(len(A)-1):
            f=bm.faces.new((A[k],A[k+1],B[k+1],B[k]));j=k if k<7 else 13-k;c=body
            if j<=1:c=2
            elif j==2 and min(abs(xm-xa[0]),abs(xm-xa[1]))<r+.1:c=2
            elif j==4 and gh and x1+.02<xm<x4-.02 and abs(xm-mid)>.09 and(not van or xm>x3-.95):c=1
            elif j>=4 and(x3+.01<xm<x4 or(x1<xm<x2-.01 and b>.15)):c=1
            elif j in(3,4) and i>=nS-3:c=3
            elif j in(3,4) and i<=1:c=4
            elif j==3 and((ti==14 and mid-.3<xm<mid+.85) or ti in(15,16)):c=6
            elif ti==17 and j==4 and xm<x3-1.0:c=0
            f[kl]=c
    f=bm.faces.new(rings[0]);f[kl]=body;f=bm.faces.new(list(reversed(rings[-1])));f[kl]=2
    bmesh.ops.recalc_face_normals(bm,faces=bm.faces);bmesh.ops.triangulate(bm,faces=bm.faces);bm.normal_update()
    pos=[];nor=[];kc=[]
    for f in bm.faces:
        for v in f.verts:pos.append(v.co[:]);nor.append((v.normal*.6+f.normal*.4).normalized()[:]);kc.append(f[kl])
    pos=np.array(pos);nor=np.array(nor);kc=np.array(kc);tri=range(len(pos)//3);me=type('M',(),{'polygons':tri})
    x,y,z=pos[:,0],pos[:,1],pos[:,2];nz=np.array([h3(*np.round(p,2))-.5 for p in pos]);nz2=np.array([h3(*np.round(p[::-1],2))-.5 for p in pos])
    kf=np.clip((x-(xf-1.25))/1.25,0,1);kr=np.clip(((xr+1.1)-x)/1.1,0,1)       # how far into the crumple zone each point sits
    dF=np.stack([-.5*kf**1.3*(1+.8*nz),.16*np.sin(np.pi*kf)*(np.abs(z)<W*.35)-.05*kf+.1*nz2*kf,-z*.12*kf+.12*nz*kf],1)
    dR=np.stack([.42*kr**1.3*(1+.8*nz),-.04*kr+.1*nz2*kr,-z*.1*kr+.1*nz*kr],1)
    g=lambda A:np.stack([A[:,2],A[:,1],A[:,0]],1)       # to the game's axes: x sideways, y up, z forward
    buf=np.concatenate([np.round(g(pos)*1000).astype('<i2').view(np.uint8).reshape(-1,6),np.round(g(nor)*127).astype(np.int8).view(np.uint8),kc.astype(np.uint8)[:,None],np.round(g(dF)*100).astype(np.int8).view(np.uint8),np.round(g(dR)*100).astype(np.int8).view(np.uint8)],1)
    out.append(dict(name=name,L=L,W=W,belt=belt,roof=roof,r=r,share=share,liv={14:'taxi',15:'pol',16:'amb',17:'del'}.get(ti,''),mid=mid,x4=x4,xa=list(xa),n=len(pos),b=base64.b64encode(buf.tobytes()).decode()))
    print(name,'faces',len(me.polygons),'-> tris',len(tri),'bytes',buf.size,flush=True)
json.dump(dict(types=out,note='Car bodies modelled and reduced with Blender; generic body styles, not replicas of any make.'),open('/home/claude/v3/site/models/cars.json','w'),separators=(',',':'))
