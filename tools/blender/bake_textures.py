# paving and plaster as Blender procedural materials, made seamless by sampling 4D noise on a torus, then baked to colour and normal maps
import bpy,math
bpy.ops.wm.read_factory_settings(use_empty=True)
sc=bpy.context.scene;sc.render.engine='CYCLES';sc.cycles.device='CPU';sc.cycles.samples=1;sc.render.bake.margin=0
bpy.ops.mesh.primitive_plane_add(size=2);ob=bpy.context.active_object
OUT='/home/claude/v3/site/models/'
def build(name,fn,res=512):
    m=bpy.data.materials.new(name);m.use_nodes=True;nt=m.node_tree;nt.nodes.clear();L=nt.links.new;ob.data.materials.clear();ob.data.materials.append(m)
    def N(t,**k):
        n=nt.nodes.new(t)
        for a,v in k.items():setattr(n,a,v)
        return n
    def M(op,a,b=None):
        n=N('ShaderNodeMath',operation=op)
        for i,x in enumerate((a,b)):
            if x is None:continue
            if isinstance(x,(int,float)):n.inputs[i].default_value=x
            else:L(x,n.inputs[i])
        return n.outputs[0]
    def S(c,f):
        n=N('ShaderNodeVectorMath',operation='SCALE');L(c,n.inputs[0]);L(f,n.inputs['Scale']);return n.outputs[0]
    tc=N('ShaderNodeTexCoord');sp=N('ShaderNodeSeparateXYZ');L(tc.outputs['UV'],sp.inputs[0])
    tr=lambda o,op:M(op,M('MULTIPLY',o,6.2831853))
    cb=N('ShaderNodeCombineXYZ');L(tr(sp.outputs[0],'COSINE'),cb.inputs[0]);L(tr(sp.outputs[0],'SINE'),cb.inputs[1]);L(tr(sp.outputs[1],'COSINE'),cb.inputs[2]);w=tr(sp.outputs[1],'SINE')
    def noise(scale,detail=6,rough=.55,dist=0.):
        n=N('ShaderNodeTexNoise',noise_dimensions='4D');L(cb.outputs[0],n.inputs['Vector']);L(w,n.inputs['W']);n.inputs['Scale'].default_value=scale;n.inputs['Detail'].default_value=detail;n.inputs['Roughness'].default_value=rough;n.inputs['Distortion'].default_value=dist;return n.outputs[0]
    def brick(wd,rh,c1,c2,ms,sm):
        b=N('ShaderNodeTexBrick',offset=.5,offset_frequency=2);L(tc.outputs['UV'],b.inputs['Vector'])
        for k,v in(('Color1',c1+(1,)),('Color2',c2+(1,)),('Mortar',(.1,.095,.09,1)),('Scale',1.),('Mortar Size',ms),('Mortar Smooth',sm),('Bias',0.),('Brick Width',wd),('Row Height',rh)):b.inputs[k].default_value=v
        return b.outputs[0],b.outputs[1]
    col,h,strength=fn(M,S,noise,brick,N,L)
    out=N('ShaderNodeOutputMaterial');tex=N('ShaderNodeTexImage');nt.nodes.active=tex
    def bake(kind,suffix,cs):
        img=bpy.data.images.new(name+suffix,res,res);img.colorspace_settings.name=cs;tex.image=img;bpy.ops.object.bake(type=kind);img.filepath_raw=OUT+'tx_'+name+suffix+'.jpg';img.file_format='JPEG';sc.render.image_settings.quality=90;img.save();print('baked',name+suffix)
    if col is not None:
        em=N('ShaderNodeEmission');L(col,em.inputs['Color']);L(em.outputs[0],out.inputs['Surface']);bake('EMIT','','sRGB')
    bs=N('ShaderNodeBsdfDiffuse');bp=N('ShaderNodeBump');bp.inputs['Strength'].default_value=strength;bp.inputs['Distance'].default_value=.02;L(h,bp.inputs['Height']);L(bp.outputs[0],bs.inputs['Normal']);L(bs.outputs[0],out.inputs['Surface']);bake('NORMAL','n','Non-Color')
def marble(M,S,noise,brick,N,L):   # the large polished slabs of Calle Larios: cream and grey stone, fine dark veins, thin joints
    c,f=brick(.5,.25,(.60,.56,.50),(.50,.48,.455),.0035,.1)
    n=N('ShaderNodeMath',operation='ABSOLUTE');L(M('SUBTRACT',noise(2.3,9,.62,1.7),.5),n.inputs[0])
    mr=N('ShaderNodeMapRange',interpolation_type='SMOOTHSTEP');L(n.outputs[0],mr.inputs['Value']);mr.inputs['From Min'].default_value=0;mr.inputs['From Max'].default_value=.028;mr.inputs['To Min'].default_value=.62;mr.inputs['To Max'].default_value=1
    tone=M('ADD',M('MULTIPLY',noise(1.4,5,.6),.34),.83);col=S(S(c,mr.outputs[0]),tone)
    h=M('ADD',M('SUBTRACT',1,f),M('MULTIPLY',noise(46,4,.6),.035));return col,h,.55
def setts(M,S,noise,brick,N,L):    # small granite setts for squares and side streets: uneven tops, wide joints, speckled grey
    c,f=brick(.25,.125,(.40,.39,.37),(.30,.295,.285),.014,.45)
    col=S(c,M('ADD',M('MULTIPLY',noise(60,3,.75),.5),.74))
    top=M('SUBTRACT',1,f);h=M('ADD',top,M('MULTIPLY',M('MULTIPLY',noise(12,5,.6),top),.55));return col,h,.9
def plaster(M,S,noise,brick,N,L):  # painted render on the house fronts: soft trowel waves with a fine grain on top
    h=M('ADD',noise(5,10,.68),M('MULTIPLY',noise(42,6,.6),.22));return None,h,.35
def stone(M,S,noise,brick,N,L):    # Roman ashlar: ochre limestone blocks, weathered, stained and worn at the edges
    c,f=brick(.25,.125,(.50,.40,.26),(.38,.31,.21),.007,.35)
    col=S(S(c,M('ADD',M('MULTIPLY',noise(3.2,8,.7,1.2),.7),.5)),M('ADD',M('MULTIPLY',noise(70,3,.8),.4),.8))
    top=M('SUBTRACT',1,f);h=M('ADD',top,M('MULTIPLY',M('ADD',noise(9,7,.7),M('MULTIPLY',noise(60,4,.7),.3)),.8));return col,h,1.
build('stone',stone)
