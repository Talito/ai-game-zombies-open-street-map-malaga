# Blender: grow eight blood splats as fused metaballs (a pool, satellite drops, cast-off streaks), polygonise them, and rasterise each outline into an atlas
import bpy,math,random,numpy as np
random.seed(7);S=128;atlas=np.zeros((2*S,4*S,4),np.float32);atlas[...,:3]=1
for n in range(8):
    bpy.ops.wm.read_factory_settings(use_empty=True);mb=bpy.data.metaballs.new('b');mb.resolution=.035;mb.threshold=.6;ob=bpy.data.objects.new('b',mb);bpy.context.scene.collection.objects.link(ob)
    def ball(x,y,r):e=mb.elements.new();e.co=(x,y,0);e.radius=r
    pool=n<4;ball(0,0,.42 if pool else .26)
    for k in range(random.randint(5,9) if pool else 3):a=random.uniform(0,6.283);d=random.uniform(.15,.42);ball(math.cos(a)*d,math.sin(a)*d,random.uniform(.14,.26))
    for k in range(random.randint(3,6) if pool else random.randint(6,10)):      # streaks thrown outwards, drops shrinking with distance
        a=random.uniform(0,6.283) if pool else random.gauss(.6,.5);L=random.uniform(.35,.85);m=random.randint(3,6)
        for j in range(m):t=(j+1)/m;ball(math.cos(a)*(.25+L*t),math.sin(a)*(.25+L*t),.13*(1-t*.6))
    for k in range(random.randint(4,10)):a=random.uniform(0,6.283);d=random.uniform(.6,1.0);ball(math.cos(a)*d,math.sin(a)*d,random.uniform(.05,.09))
    dg=bpy.context.evaluated_depsgraph_get();me=ob.evaluated_get(dg).to_mesh();me.calc_loop_triangles()
    V=np.array([v.co[:2] for v in me.vertices]);T=np.array([t.vertices[:] for t in me.loop_triangles]);img=np.zeros((S,S),np.float32);P=(V/1.15*.5+.5)*(S-1)
    for a,b,c in P[T]:
        x0,x1=int(max(0,min(a[0],b[0],c[0]))),int(min(S-1,max(a[0],b[0],c[0])))+1;y0,y1=int(max(0,min(a[1],b[1],c[1]))),int(min(S-1,max(a[1],b[1],c[1])))+1
        if x1<=x0 or y1<=y0:continue
        X,Y=np.meshgrid(np.arange(x0,x1)+.5,np.arange(y0,y1)+.5);d=(b[1]-c[1])*(a[0]-c[0])+(c[0]-b[0])*(a[1]-c[1])
        if abs(d)<1e-9:continue
        w0=((b[1]-c[1])*(X-c[0])+(c[0]-b[0])*(Y-c[1]))/d;w1=((c[1]-a[1])*(X-c[0])+(a[0]-c[0])*(Y-c[1]))/d
        img[y0:y1,x0:x1][(w0>=0)&(w1>=0)&(w0+w1<=1)]=1
    k=np.ones(3)/3;img=np.apply_along_axis(lambda r:np.convolve(r,k,'same'),0,np.apply_along_axis(lambda r:np.convolve(r,k,'same'),1,img))
    atlas[(n//4)*S:(n//4+1)*S,(n%4)*S:(n%4+1)*S,3]=img;print(n,len(T),round(float(img.mean()),3),flush=True)
o=bpy.data.images.new('s',4*S,2*S,alpha=True);o.alpha_mode='STRAIGHT';o.pixels[:]=atlas.ravel();o.file_format='PNG';o.filepath_raw='/home/claude/v3/site/models/splat.png';o.save()
