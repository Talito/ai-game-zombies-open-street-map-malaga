# pack step: one texture atlas, one alpha mask and one binary mesh file per person, plus an index
# afterwards run tools/people/pack.mjs, which puts the triangles in the order graphics cards draw fastest and compresses the files
import numpy as np,json,glob,os,sys,colorsys
from PIL import Image,ImageFilter
NPZ='/home/claude/mh/npz';SRC='/home/claude/mh/rb/Assets/Avatars';OUT='/home/claude/v3/site/people';os.makedirs(OUT,exist_ok=True)
#        folder               id    sex ages      weight tintTop
META=[('Female_Adult_01','f01',1,[1,2],1,0),('Female_Adult_02','f02',1,[2,3],1,0),('Female_Adult_04','f04',1,[2,3],1,0),('Female_Adult_07','f07',1,[1,2,3],1,0),
 ('Female_Adult_08','f08',1,[1,2],1,0),('Female_Adult_09','f09',1,[2,3,4],1,0),('Female_Adult_13','f13',1,[3,4],1,0),('Female_Adult_14','f14',1,[3,4],1,0),('Female_Adult_06','f06',1,[2,3],.25,0),
 ('Male_Adult_01','m01',2,[1,2],.6,0),('Male_Adult_02','m02',2,[2,3,4],1,0),('Male_Adult_03','m03',2,[3,4],1,0),('Male_Adult_06','m06',2,[1,2],1,0),('Male_Adult_07','m07',2,[2,3],1,0),
 ('Male_Adult_08','m08',2,[2,3],1,0),('Male_Adult_12','m12',2,[1,2],.5,0),('Male_Adult_14','m14',2,[3,4],1,0),('Male_Adult_17','m17',2,[1,2],1,0),('Male_Adult_20','m20',2,[2,3,4],1,0),
 ('Medical_Male_02','hero',2,[],0,0),('Police_Male_01','pol1',2,[],0,0),('Female_Adult_03', 'fa03', 1, [1, 2], 1, 0),('Female_Adult_05', 'fa05', 1, [1, 2, 3], 1, 0),('Female_Adult_10', 'fa10', 1, [3, 4], 0.15, 0),('Female_Adult_11', 'fa11', 1, [2, 3], 1, 0),('Female_Adult_12', 'fa12', 1, [1], 1, 0),('Female_Adult_15', 'fa15', 1, [2, 3], 1, 0),('Female_Adult_17', 'fa17', 1, [1, 2], 1, 0),('Female_Party_01', 'fp1', 1, [1], 0.5, 0),('Female_Party_02', 'fp2', 1, [1], 0.5, 0),('Male_Adult_04', 'ma04', 2, [1, 2], 1, 0),('Male_Adult_05', 'ma05', 2, [2, 3], 1, 0),('Male_Adult_09', 'ma09', 2, [1, 2], 1, 0),('Male_Adult_10', 'ma10', 2, [1, 2], 1, 0),('Male_Adult_11', 'ma11', 2, [2, 3], 1, 0),('Male_Adult_13', 'ma13', 2, [2, 3, 4], 1, 0),('Male_Adult_15', 'ma15', 2, [2, 3], 0.15, 0),('Male_Adult_16', 'ma16', 2, [1, 2], 1, 0),('Male_Adult_18', 'ma18', 2, [1], 1, 0),('Business_Female_01', 'bf1', 1, [2, 3], 0.6, 0),('Business_Female_02', 'bf2', 1, [2, 3], 0.6, 0),('Business_Female_03', 'bf3', 1, [2, 3], 0.6, 0),('Business_Female_04', 'bf4', 1, [2, 3], 0.6, 0),('Business_Male_01', 'bm1', 2, [2, 3, 4], 0.5, 0),('Business_Male_02', 'bm2', 2, [2, 3, 4], 0.5, 0),('Business_Male_03', 'bm3', 2, [2, 3, 4], 0.5, 0),('Business_Male_04', 'bm4', 2, [2, 3, 4], 0.5, 0),('Business_Male_05', 'bm5', 2, [2, 3, 4], 0.5, 0),('Business_Male_06', 'bm6', 2, [2, 3, 4], 0.5, 0),('Business_Male_07', 'bm7', 2, [2, 3, 4], 0.5, 0),('Sports_Female_01', 'sf1', 1, [1, 2], 0.4, 0),('Sports_Female_02', 'sf2', 1, [1, 2], 0.4, 0),('Sports_Male_01', 'sm1', 2, [1, 2], 0.4, 0),('Sports_Male_02', 'sm2', 2, [1, 2], 0.4, 0),('Sports_Male_03', 'sm3', 2, [1, 2], 0.4, 0),('Sports_Male_04', 'sm4', 2, [1, 2], 0.4, 0),('Chef_Female_01', 'chf', 1, [2, 3], 0.3, 0),('Delivery_Male_01', 'del', 2, [1, 2], 0.3, 0),('Gardener_Male_01', 'gar', 2, [3, 4], 0.3, 0),('Construction_Male_01', 'con', 2, [2, 3], 0.2, 0),('Construction_Female_01', 'cof', 1, [2], 0.15, 0),('Medical_Male_01', 'mdm', 2, [3, 4], 0.2, 0),('Medical_Female_01', 'mdf', 1, [2, 3], 0.2, 0),('Female_Child_01','cf1',1,[0],1,0),('Female_Child_02','cf2',1,[0],.2,0),('Male_Child_01','cm1',2,[0],1,0),('Male_Child_02','cm2',2,[0],.6,0)]
AW,AH=768,512;CELL0={'body':(0,0,512,512),'head':(512,0,256,256),'opacity':(512,256,256,256)}
order=json.load(open(NPZ+'/order.json'));index={'order':order,'list':[]};ONLY=len(sys.argv)>1;OLD={e['id']:e for e in json.load(open(OUT+'/index.json'))['list']} if ONLY else {}
def tex(folder,kind):
    f=glob.glob(f'{SRC}/*/{folder}/Textures/*_{kind}_color*.tga');return Image.open(f[0]) if f else None
NEW={'fa03','fa05','fa10','fa11','fa12','fa15','fa17','fp1','fp2','ma04','ma05','ma09','ma10','ma11','ma13','ma15','ma16','ma18','bf1','bf2','bf3','bf4','bm1','bm2','bm3','bm4','bm5','bm6','bm7','sf1','sf2','sm1','sm2','sm3','sm4','chf','del','gar','con','cof','mdm','mdf'}
for folder,pid,sex,ages,w,tt in META:
    if not os.path.exists(f'{NPZ}/{folder}.npz'):print('  missing',folder);continue
    if ONLY and pid not in NEW:
        index['list'].append(OLD[pid]);continue
    d=np.load(f'{NPZ}/{folder}.npz');mats=[str(m) for m in d['mats']];kinds=[m.split('_')[-1] for m in mats]
    S=2 if pid=='hero' else 1;CELL=dict(CELL0,equipment=(512,256,192,256),pistol=(704,256,64,64)) if pid=='pol1' else CELL0
    atlas=Image.new('RGB',(AW*S,AH*S),(128,128,128));alpha=Image.new('L',(AW*S,AH*S),255);hasA=0;nrm=Image.new('RGB',(AW*S,AH*S),(128,128,255))
    for k in set(kinds):
        im=tex(folder,k);cx,cy,cw,ch=[v*S for v in CELL.get(k,(704,448,64,64))]
        if nrm is not None and k!='opacity':
            nf=glob.glob(f'{SRC}/*/{folder}/Textures/*_{k}_normal.tga')
            if nf:nrm.paste(Image.open(nf[0]).convert('RGB').resize((cw,ch),Image.LANCZOS),(cx,cy))
        if im is None:print('  no texture',folder,k);continue
        if k=='opacity':
            im=im.convert('RGBA').resize((cw,ch),Image.LANCZOS);a=np.asarray(im)[...,3].astype('f4')/255;rgb=np.asarray(im)[...,:3].astype('f4')
            pm=Image.fromarray((rgb*a[...,None]).astype('u1')).filter(ImageFilter.GaussianBlur(5));ab=Image.fromarray((a*255).astype('u1')).filter(ImageFilter.GaussianBlur(5))
            fill=np.asarray(pm).astype('f4')/np.maximum(np.asarray(ab).astype('f4')[...,None]/255,.02);out=np.where(a[...,None]>.5,rgb,np.clip(fill,0,255))   # hair colour bled outwards so the cut edge has no dark fringe
            atlas.paste(Image.fromarray(out.astype('u1')),(cx,cy));alpha.paste(Image.fromarray((a*255).astype('u1')),(cx,cy));hasA=1
        else:atlas.paste(im.convert('RGB').resize((cw,ch),Image.LANCZOS),(cx,cy))
    if pid=='hero':   # the ambulance crew's uniform as worn in Spain: high-visibility yellow jacket with reflective bands over navy trousers
        from PIL import ImageDraw
        hip=d['joints'][0,1];pos=d['hi_pos'];uv=d['hi_uv'];mat=d['hi_mat'];bi=kinds.index('body');mask=Image.new('L',(512*S,512*S),0);dr=ImageDraw.Draw(mask)
        for t in d['hi_ix'].reshape(-1,3):
            if mat[t[0]]==bi and pos[t,1].min()>hip*1.0:dr.polygon([(float(uv[i,0]%1)*511*S,float(1-uv[i,1]%1)*511*S) for i in t],fill=255)
        mask=mask.filter(ImageFilter.MaxFilter(5));a=np.asarray(atlas).astype('f4')/255;b=a[:512*S,:512*S];mx=b.max(2);mn=b.min(2)
        blue=(b[...,2]>b[...,0]*1.25)&(b[...,2]>b[...,1]*1.05)&((mx-mn)>.1);up=np.asarray(mask)>0;v=np.clip(mx*1.75+.1,0,1)
        b[blue&up]=np.stack([v*.97,v*.84,v*.08],-1)[blue&up];b[blue&~up]=b[blue&~up]*np.array([.4,.43,.6]);atlas=Image.fromarray((a*255).astype('u1'))
        from PIL import ImageFont
        lab=Image.new('RGB',(100*S,19*S),(212,212,208));ImageDraw.Draw(lab).text((50*S,9*S),'EMERGENCIAS',fill=(18,22,58),font=ImageFont.load_default(size=13*S),anchor='mm');atlas.paste(lab.transpose(Image.ROTATE_180),(203*S,148*S))
    if pid=='pol1':   # the uniform goes from pale blue to the dark navy worn by Spanish police
        a=np.asarray(atlas).astype('f4')/255;mx=a.max(2);mn=a.min(2);blue=(a[...,2]>a[...,0]*1.12)&(a[...,2]>=a[...,1]*.98)&((mx-mn)>.06);a[blue]=a[blue]*np.array([.3,.34,.52]);atlas=Image.fromarray((a*255).astype('u1'))
        from PIL import ImageDraw
        dd=ImageDraw.Draw(atlas);dd.rectangle((54,254,94,280),fill=(150,18,22));dd.rectangle((54,261,94,273),fill=(214,170,30))   # shoulder patch: the Spanish flag
    atlas.save(f'{OUT}/{pid}.jpg',quality=84 if pid!='hero' else 88);nrm.save(f'{OUT}/{pid}n.jpg',quality=88 if pid=='hero' else 78) if pid not in NEW else None
    if hasA or pid in NEW:alpha.save(f'{OUT}/{pid}a.png')
    A=np.asarray(atlas.resize((AW,AH)) if S>1 else atlas).astype('f4')/255;J=d['joints'].copy();k=1.0
    if 0 in ages:k=.91/J[0,1];J*=k
    H=J[5,1];hipY=J[0,1];ent={'id':pid,'sex':sex,'ages':ages,'w':w,'tt':tt,'sc':round(float(1/k),4),'a':hasA,'n':0 if pid in NEW else 1,'j':[round(float(x),4) for x in J.flatten()]};blob=b''
    for lod in('hi','lo'):
        pos=d[lod+'_pos']*k;nor=d[lod+'_nor'];uv=d[lod+'_uv'];mat=d[lod+'_mat'];ji=d[lod+'_ji'];jw=d[lod+'_jw'];ix=d[lod+'_ix'];nV=len(pos)
        U=np.zeros((nV,2),'f4');pt=np.zeros(nV,'u1')
        for mi,kd in enumerate(kinds):
            m=mat==mi;cx,cy,cw,ch=CELL.get(kd,(704,448,64,64));u=uv[m,0]-np.floor(uv[m,0]);v=uv[m,1]-np.floor(uv[m,1])
            U[m,0]=(cx+.5+u*(cw-1))/AW;U[m,1]=(cy+.5+(1-v)*(ch-1))/AH
        px=np.clip((U[:,0]*AW).astype(int),0,AW-1);py=np.clip((U[:,1]*AH).astype(int),0,AH-1);col=A[py,px]
        mx=col.max(1);mn=col.min(1);sat=(mx-mn)/np.maximum(mx,1e-3);r,g,b=col[:,0],col[:,1],col[:,2]
        skin=(r>=g)&(g>=b*.95)&(sat>.14)&(sat<.72)&(mx>.16)&((r-g)<(r-b)*.75+.02)
        for mi,kd in enumerate(kinds):
            m=mat==mi
            if kd=='opacity':pt[m]=1
            elif kd=='head':pt[m]=np.where(skin[m],0,1)
            else:y=pos[m,1];pt[m]=np.where(skin[m]&((y>hipY*1.02)|(y<hipY*.5)),0,np.where(y<.075,4,np.where(y<hipY*1.04,3,2)))
        w4=np.round(jw*255).astype(int);w4[:,0]+=255-w4.sum(1);ix16=ix.astype('<u2')
        parts=[np.round(pos*8192).astype('<i2').tobytes(),np.round(U*65535).astype('<u2').tobytes(),ix16.tobytes()]
        b8=np.round(np.clip(nor,-1,1)*127).astype('i1').tobytes()+pt.tobytes()+ji.astype('u1').tobytes()+w4.astype('u1').tobytes()+np.round(col*255).astype('u1').tobytes()
        if len(b8)%2:b8+=b'\0'
        if len(ix16)%1:pass
        blob+=b''.join(parts)+b8;ent[lod]={'nV':int(nV),'nI':int(len(ix))}
        if lod=='hi':print(pid,'hi',nV,len(ix)//3,'parts',np.bincount(pt,minlength=5).tolist(),'scale',round(k,3))
    open(f'{OUT}/{pid}.bin','wb').write(blob);index['list'].append(ent)
json.dump(index,open(f'{OUT}/index.json','w'),separators=(',',':'))
print('total',sum(os.path.getsize(f) for f in glob.glob(OUT+'/*'))//1024,'KB in',len(glob.glob(OUT+'/*')),'files')
