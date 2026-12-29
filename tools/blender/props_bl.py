# street furniture modelled in Blender: bench, terrace chair and table, parasol, litter bin, lamp post
import bpy,bmesh,json,math
from mathutils import Vector,Matrix,Euler
OUT={}
T=lambda v:(round(v[0],4),round(v[2],4),round(-v[1],4))   # Blender (z up, front -y) to the game (y up, front +z)
def lathe(bm,prof,segs,rot=0.):
    n=len(prof);rings=[]
    for s in range(segs):
        a=s/segs*2*math.pi+rot;rings.append([bm.verts.new((r*math.cos(a),r*math.sin(a),z)) for r,z in prof])
    for s in range(segs):
        A=rings[s];B=rings[(s+1)%segs]
        for i in range(n-1):
            if prof[i][0]<1e-6:bm.faces.new((A[i],B[i+1],A[i+1]))
            elif prof[i+1][0]<1e-6:bm.faces.new((A[i],B[i],A[i+1]))
            else:bm.faces.new((A[i],B[i],B[i+1],A[i+1]))
def box(bm,size,loc,rot=(0,0,0)):
    vs=bmesh.ops.create_cube(bm,size=1)['verts'];bmesh.ops.transform(bm,matrix=Matrix.Translation(loc)@Euler(rot).to_matrix().to_4x4()@Matrix.Diagonal((size[0],size[1],size[2],1)),verts=vs)
def tube(bm,pts,r,sides=4):
    pts=[Vector(p) for p in pts];rings=[]
    for i,p in enumerate(pts):
        d=(pts[min(i+1,len(pts)-1)]-pts[max(i-1,0)]).normalized();u=d.cross(Vector((1,0,0)));u=(u if u.length>.1 else d.cross(Vector((0,1,0)))).normalized();v=d.cross(u)
        rings.append([bm.verts.new(p+(u*math.cos(k/sides*6.2832+.785)+v*math.sin(k/sides*6.2832+.785))*r) for k in range(sides)])
    for i in range(len(pts)-1):
        for k in range(sides):bm.faces.new((rings[i][k],rings[i][(k+1)%sides],rings[i+1][(k+1)%sides],rings[i+1][k]))
    bm.faces.new(rings[0]);bm.faces.new(rings[-1])
def part(build,col,flip=False,sharp=40):
    bm=bmesh.new();build(bm);bmesh.ops.remove_doubles(bm,verts=bm.verts,dist=1e-5);bmesh.ops.recalc_face_normals(bm,faces=bm.faces)
    if flip:bmesh.ops.reverse_faces(bm,faces=bm.faces)
    me=bpy.data.meshes.new('p');bm.to_mesh(me);bm.free()
    for p in me.polygons:p.use_smooth=True
    me.set_sharp_from_angle(angle=math.radians(sharp));me.calc_loop_triangles();P=[];N=[]
    for lt in me.loop_triangles:
        for li in lt.loops:P.extend(T(me.vertices[me.loops[li].vertex_index].co));N.extend(T(me.corner_normals[li].vector))
    return {'p':P,'n':N,'c':col}
wood=[.36,.23,.12];iron=[.05,.055,.06];alu=[.55,.56,.58];wick=[.3,.22,.14]
# bench: slatted hardwood on cast-iron ends with scrolled arms
def seat(bm):
    for i,z in enumerate([.435,.448,.455,.45,.44]):box(bm,(1.66,.085,.03),(0,-.2+i*.1,z),(.12*(i-2)/2,0,0))
    for k in range(4):box(bm,(1.66,.028,.085),(0,.255+k*.035,.555+k*.105),(-.3,0,0))
def ends(bm):
    for x in(-.74,.74):
        tube(bm,[(x,-.27,0),(x,-.25,.42),(x,-.3,.6),(x,-.2,.68),(x,.08,.66),(x,.24,.6)],.024)
        tube(bm,[(x,.3,0),(x,.2,.42),(x,.27,.62),(x,.4,.96)],.024);tube(bm,[(x,-.25,.42),(x,.2,.42)],.02)
    tube(bm,[(-.74,.02,.2),(.74,.02,.2)],.014)
OUT['bench']=[part(seat,wood),part(ends,iron)]
# terrace chair: aluminium frame, slatted seat and back
def cs(bm):
    for i in range(5):box(bm,(.38,.062,.012),(0,-.16+i*.08,.45))
    for k,z in enumerate((.62,.72,.82)):box(bm,(.36,.012,.055),(0,.2+k*.022,z),(-.18,0,0))
def cf(bm):
    for x in(-.19,.19):
        tube(bm,[(x*1.08,-.21,0),(x,-.19,.45)],.012,3);tube(bm,[(x*1.08,.24,0),(x,.19,.45),(x,.25,.88)],.012,3);tube(bm,[(x,-.19,.44),(x,.19,.44)],.01,3)
    tube(bm,[(-.19,.25,.88),(.19,.25,.88)],.012,3)
OUT['chair']=[part(cs,wick),part(cf,alu)]
# terrace table: round top with a rim, pedestal, three feet
OUT['table']=[part(lambda bm:lathe(bm,[(0,.745),(.34,.745),(.36,.735),(.36,.72),(.33,.714),(0,.714)],14),[.78,.76,.72]),
  part(lambda bm:(lathe(bm,[(.05,.03),(.028,.07),(.028,.714)],6),[box(bm,(.52,.05,.022),(0,0,.014),(0,0,a)) for a in(0,1.047,2.094)]),alu)]
# parasol: eight panels with a valance, seen from above and from below
can=[(0,2.64),(.75,2.44),(1.5,2.2),(1.5,2.08)]
OUT['parasol']=[part(lambda bm:lathe(bm,[(.022,.1),(.022,2.6),(0,2.66)],6),alu),part(lambda bm:lathe(bm,can,8),[1,1,1],sharp=10),part(lambda bm:lathe(bm,[(0,2.62),(.75,2.42),(1.49,2.18)],8),[1,1,1],flip=True,sharp=10),
  part(lambda bm:lathe(bm,[(0,0),(.3,0),(.3,.07),(.07,.1),(0,.1)],10),[.18,.18,.19])]
# litter bin on a short post, with a domed hood
OUT['bin']=[part(lambda bm:lathe(bm,[(0,.12),(.2,.12),(.228,.16),(.24,.5),(.25,.505),(.25,.56),(.24,.565),(.24,.82),(.254,.83),(.254,.87),(.24,.88)],10),[.08,.15,.11]),
  part(lambda bm:lathe(bm,[(.24,.88),(.225,1.0),(.15,1.08),(0,1.1)],10),[.05,.06,.06]),part(lambda bm:lathe(bm,[(.045,0),(.045,.13)],6),iron)]
# lamp post: plinth, fluted foot, tapered column with collars, four-sided lantern with a finial
def post(bm):
    lathe(bm,[(.17,0),(.17,.1),(.13,.17),(.115,.55),(.135,.6),(.135,.64),(.09,.7),(.07,.92),(.082,.96),(.058,1.02),(.044,3.7),(.07,3.76),(.07,3.81),(.048,3.85),(.048,3.97)],8)
    lathe(bm,[(0,3.96),(.21,3.97),(.21,4.0),(0,4.0)],4,.7854);lathe(bm,[(0,4.42),(.3,4.44),(.28,4.49),(.11,4.63),(.035,4.67),(.045,4.72),(0,4.8)],4,.7854)
    for sx in(-1,1):
        for sy in(-1,1):tube(bm,[(sx*.145,sy*.145,4.0),(sx*.2,sy*.2,4.44)],.011,3)
OUT['post']=[part(post,[1,1,1],sharp=35)]
for k,v in OUT.items():print(k,sum(len(p['p']) for p in v)//9,'tris')
json.dump(OUT,open('/home/claude/v3/site/models/props.json','w'),separators=(',',':'))
