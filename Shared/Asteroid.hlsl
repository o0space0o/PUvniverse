// One deterministic catalogue per specimen. The native compute pass and
// browser transform feedback use 48-byte records. No imported meshes, photos
// or view-dependent seed. The last 131,066 samples fill the interior.
#ifdef GL_ES
#define float2 vec2
#define float3 vec3
#define float4 vec4
#define uint3 uvec3
#define int3 ivec3
#define lerp mix
#define saturate(v) clamp(v,0.0,1.0)
#define atan2(y,x) atan(y,x)
#endif

struct RockSite { float4 stone; float4 face; float4 ore; };
struct RockVertex { float4 position; float4 tint; float2 local; float diameter; float3 material; float3 normal; float3 viewDir; float dust;
#ifdef GL_ES
    float4 sphere;
    float4 rotation;
    float3 lightNormal;
#endif
};

uint RockHash(uint h)
{
    h ^= h >> 16u;
    h *= 0x7feb352du;
    h ^= h >> 15u;
    h *= 0x846ca68bu;
    return h ^ (h >> 16u);
}

float RockRandom(uint h) { return float(RockHash(h) >> 8u) * (1.0 / 16777216.0); }
uint RockKey(float3 cell)
{
    uint3 v = uint3(int3(cell));
    return v.x * 0x9e3779b9u + v.y * 0x85ebca6bu + v.z * 0xc2b2ae35u;
}

// Tetrahedral interpolation retains planar facets in the coarse relief.
float RockNoise(float3 p)
{
    float3 cell = floor(p);
    float3 f = p - cell;
    float3 order = step(f.yzx, f.xyz);
    float3 low = 1.0 - order.zxy;
    float3 a = min(order, low), b = max(order, low);
    float hi = max(f.x,max(f.y,f.z)), lo = min(f.x,min(f.y,f.z));
    float mid = f.x+f.y+f.z-hi-lo;
    float4 values = float4(RockRandom(RockKey(cell)), RockRandom(RockKey(cell+a)),
                       RockRandom(RockKey(cell+b)), RockRandom(RockKey(cell+1.0)));
    return 2.0 * dot(values,float4(1.0-hi,hi-mid,mid-lo,lo)) - 1.0;
}

float3 RockTurn(float3 p)
{
    return float3(dot(p,float3(.36,.48,-.80)), dot(p,float3(-.80,.60,0.0)),
                  dot(p,float3(.48,.64,.60)));
}

// Intersect a direction with split faces, then erode the exposed planes.
// The same radial field defines the boundary and the mass below it.
float3 RockRelief(float3 d, int kind, float3 axis, out float4 details)
{
    float3 q = RockTurn(d) + float(kind) * float3(1.82,-3.38,4.27);
    float body = RockNoise(q*2.35);
    float fault = RockNoise(RockTurn(q)*4.65+2.1);
    // Warp the fine-scale coordinates in three dimensions. There is no
    // preferred bedding direction and no repeated cuts through the body.
    q += .076*float3(fault,-body,.51*(body+fault));
    float split = RockNoise(q*10.4-3.7);
    float scree = RockNoise(RockTurn(q)*24.1);
    float grain = RockNoise(q*63.3);
    // Local mineral patches and scuffs interrupt the larger planes.
    float strata = RockNoise(RockTurn(q)*8.3 + float(kind)*.91);
    float seam = RockNoise(q*16.4 + .7*float3(fault,body,-split));
    // Broad cleavage planes intersect at asymmetric chamfers. Varying
    // this frame by specimen keeps even the rear faces distinct.
    float3 chisel = RockTurn(float3(d.z,d.x,d.y));
    float plane = max(max(.88*abs(d.x),.9*abs(d.y)),.91*abs(d.z));
    plane = max(plane, max(1.02*abs(chisel.x),.90*abs(chisel.y)));
    plane = max(plane, max(.92*abs(chisel.z), -.52*d.x-.44*d.y-.79*d.z));
    float form = 0.0, basin = 0.0;
    if (kind == 0)
    {
        // Basalt ridge. One uplifted shoulder and a long broken talus slope.
        plane = max(plane, max(.63*d.x+1.12*d.y+.21*d.z, -.33*d.x-1.39*d.y+.09*d.z));
        plane = max(plane, max(-1.18*d.x+.41*d.y+.25*d.z, .34*d.x+.16*d.y+1.09*d.z));
        plane = max(plane, abs(.24*d.x+.34*d.y-.91*d.z)*1.04);
        form = -.07*d.x - .053*abs(fault) - .056*smoothstep(-.38,.29,d.y+.48*d.x+.37*body)
             - .028*smoothstep(.05,.58,strata)*abs(d.x*d.y);
    }
    else if (kind == 1)
    {
        // Iron shard. Jagged chisel ends, long inclined cleavage faces.
        plane = max(plane, max(abs(.53*d.x-1.23*d.y), abs(.42*d.x+.47*d.y+1.10*d.z)));
        plane = max(plane,1.18*d.z-.31*d.x-.43*d.y);
        plane = max(plane, max(1.39*d.y-.23*d.z, -.91*d.x-.76*d.z));
        plane = max(plane, abs(.70*d.x-.18*d.y-.69*d.z)*1.08);
        form = .085*d.x - .10*smoothstep(.22,.80,-fault) + .03*strata*abs(d.y);
    }
    else if (kind == 2)
    {
        // Cinder shelf. A broad, excavated impact basin with a raised lip.
        plane = max(plane, max(-1.49*d.y,1.10*d.y-.37*d.x));
        plane = max(plane, abs(.58*d.x+.24*d.y+.78*d.z)*1.03);
        float pit = length(d - float3(-.14,.28,.95)) + .07*split;
        basin = 1.0 - smoothstep(.20,.53,pit);
        form = .105 * (1.0 - smoothstep(.0,.11,abs(pit-.50))) - .34*basin
             - .085*smoothstep(.20,.75,-split) - .025*smoothstep(.1,.6,strata)*abs(d.z);
    }
    else if (kind == 3)
    {
        // Split crown. A narrow ravine separating two unequal buttresses.
        plane = max(plane,max(-1.12*d.y+.27*d.z,abs(.45*d.x+1.20*d.z)));
        plane = max(plane,abs(.80*d.x+.12*d.y-.58*d.z)*1.02);
        float cleft = d.x-.27*d.y+.13*d.z+.09*fault;
        form = -.40*(1.0-smoothstep(.015,.30,abs(cleft)))*smoothstep(-.67,.54,d.y)
               +.075*d.y-.085*d.x +.07*abs(fault) - .024*smoothstep(.1,.62,strata)*abs(d.z);
    }
    else
    {
        // Frost vein. Blocky tilted shoulders on a sheared, pale breccia.
        plane = max(plane,max(abs(1.20*d.x+.46*d.y),abs(.27*d.x-.79*d.y+.88*d.z)));
        plane = max(plane,1.32*d.y-.19*d.z);
        plane = max(plane,abs(.91*d.x-.21*d.y+.35*d.z)*1.03);
        form = .08*abs(body)-.085*d.z - .022*smoothstep(.08,.6,strata)*abs(d.x);
    }
    // A fracture is local to a pocket of weak material. Its length
    // and depth depend on independent fields, so it ends within a face.
    float clast = RockNoise(q*14.8+.28*split);
    float exposed = smoothstep(-.37,.49,body+.35*clast+.47*fault);
    float pocket = smoothstep(-.06,.51,.68*split-.37*body+.48*clast);
    float splitEdge = abs(fault+.24*split+.093*scree);
    float notch = (1.0-smoothstep(.0,.104,splitEdge))*pocket;
    float chip = smoothstep(.12,.48,clast+.27*scree)*(.026+.017*clast);
    float facets = .023*min(.92,abs(split+.10*grain)*2.65);
    float cavity = smoothstep(.32,.68,-clast-.23*scree-.19*grain);
    float grit = .014*scree+.005*grain;
    // Thin raised fins and shallow weathered ledges, tied to the fracture
    // field so they stop where a face ends.
    float fin = smoothstep(-.18,.34,seam)*smoothstep(.12,.58,strata+.35*split);
    float ledge = (1.0-smoothstep(.0,.075,abs(strata+.22*split+.11*fault)))*pocket;
    details = float4(body,notch,cavity,basin);
    float base = clamp(.845/lerp(1.0,plane,.9)+form+.119*body+.056*fault,.32,1.17);
    // Displace a chip along the local face, independent of how elongated
    // the specimen is. Pure radial displacement stretches the ends into fans.
    float3 facing = normalize(d/axis + .12*float3(fault,body,-body));
    float relief = .016*split + .65*grit + .65*facets + .86*exposed*chip
                 - .033*notch - .021*cavity + .017*fin*exposed - .008*ledge;
    return base*d*axis + relief*facing;
}

float3 RockAxes(int kind)
{
    if (kind == 0) return float3(1.03,.79,.78);
    if (kind == 1) return float3(1.06,.61,.665);
    if (kind == 2) return float3(.98,.70,.97);
    if (kind == 3) return float3(.93,.88,.68);
    return float3(.84,.93,.91);
}

float3 RockSurface(float3 d, int kind, float3 axis)
{
    float4 unused;
    return RockRelief(d,kind,axis,unused);
}

#ifdef GL_ES
// Equal-area sampling with a golden-angle step, calculated in integer
// turns so the final samples retain the same precision as the first.
// Small isotropic offsets break up rows without opening a pole seam.
float3 RockDirection(uint id)
{
    float y = 1.0-(float(id)+.5)*(2.0/396294.0);
    float angle = float((id*0x61c88647u)>>8u)*(6.28318530718/16777216.0);
    float latitude = sqrt(max(0.0,1.0-y*y));
    float3 jitter = float3(RockRandom(id+937u),RockRandom(id+2017u),RockRandom(id+413u))-.5;
    return normalize(float3(cos(angle)*latitude,y,sin(angle)*latitude)+.00092*jitter);
}
#else
// The native skin is a connected field of surface particles. Shared edge
// coordinates match exactly on all six patches, even at their corners.
// 257 samples per patch leave a finer silhouette and fracture line than the
// former 209 grid while keeping one readback face at 3 MiB.
float3 RockDirection(uint id)
{
    uint side = id / 66049u;
    uint at = id % 66049u;
    float2 uv = (float2(float(at % 257u),float(at / 257u))-128.0)/128.0;
    float3 v = float3(uv, (side&1u)==0u ? 1.0 : -1.0);
    if (side >= 4u) v = v.yzx;
    else if (side >= 2u) v = v.zxy;
    float3 a = v*v;
    return v*sqrt(1.0-.5*(a.yzx+a.zxy)+(a.yzx*a.zxy)/3.0);
}

#endif

#ifndef GL_ES
// The current Windows build still groups particles by native fracture site.
float3 RockCenter(float3 cell, uint salt)
{
    uint key = RockKey(cell) + salt;
    return cell + .55 * (float3(RockRandom(key),RockRandom(key+17u),RockRandom(key+43u))-.5);
}

float RockFracture(inout float3 p, int kind, inout float3 normal, bool core, float margin, float grain)
{
    uint salt = uint(kind)*0x65d200bdu;
    // Local variations in the fault surface leave chips along a break.
    float3 q = p*3.12;
    q += .11*float3(RockNoise(p*6.4),RockNoise(p.yzx*7.7+1.5),RockNoise(p.zxy*5.7-2.6));
    float3 base = floor(q+.5);
    float3 cell = base, closest = base, neighbor = base;
    float first = 100.0, second = 100.0;
    for (uint i=0u; i<27u; ++i)
    {
        float3 c = base + float3(float(i%3u),float((i/3u)%3u),float(i/9u))-1.0;
        float3 center = RockCenter(c,salt);
        float dist = dot(q-center,q-center);
        if (dist < first)
        {
            second = first;
            neighbor = closest;
            first = dist;
            closest = center;
            cell = c;
        }
        else if (dist < second)
        {
            second = dist;
            neighbor = center;
        }
    }
    // Fresh fracture faces use the bisector of adjacent pieces.
    float code = dot(cell+8.0,float3(1,16,256));
    float3 plane = normalize(neighbor-closest);
    if (core) normal = normalize(plane+.12*normal);
    return code;
}

float3 RockCell(float code)
{
    float3 c = floor(code*float3(1.0,.0625,.00390625));
    return c-16.0*floor(c/16.0)-8.0;
}

#endif

#ifdef GL_ES
// The same folds carry both minerals and local mechanical resistance.
vec2 CoreStructure(vec3 q)
{
    return vec2(RockNoise(q*4.6),RockNoise(RockTurn(q)*7.3+1.6));
}
vec3 CorePoint(vec3 p,int kind)
{
    return RockTurn(p)+float(kind)*vec3(3.42,-1.47,2.38);
}
float CoreResistance(vec2 folds)
{
    return 1.-.145*folds.x+.11*folds.y;
}
// A single solid field sampled both when the catalogue is made and at the
// exact intersection of each newly exposed face. The coordinates never
// depend on the camera, current shot, or distance to the artificial cut.
// Phases are angular inclusions, healed mineral seams and porous matrix.
vec3 CoreDeposit(vec3 p,int kind,out vec3 phases)
{
    vec3 q=CorePoint(p,kind);
    vec2 folds=CoreStructure(q);
    float rock=folds.x, fault=folds.y;
    float blocks=RockNoise(q*13.7+.51*vec3(fault,-rock,fault-rock));
    float grit=RockNoise(q.zxy*34.7+2.7);
    float clast=smoothstep(.12,.33,blocks+.52*rock+.09*grit);
    float seam=abs(fault+.34*rock+.14*blocks+.035*grit);
    float vein=(1.-smoothstep(.012,kind==4 ? .123 : .062,seam))
               *smoothstep(-.46,.24,rock+.63*blocks);
    float pores=smoothstep(.32,.68,-blocks-.37*rock-.31*grit);
    phases=vec3(clast,vein,pores);
    // Basalt with pale feldspar, iron-rich metal and oxide, dark cinder
    // with glassy pockets, crushed breccia and a frost-bearing matrix.
    vec3 base=vec3(.39,.405,.46), chip=vec3(.59,.59,.63), fill=vec3(.81,.75,.66);
    if(kind==1){base=vec3(.47,.415,.36); chip=vec3(.65,.62,.56); fill=vec3(.91,.53,.26);}
    if(kind==2){base=vec3(.32,.265,.245); chip=vec3(.47,.345,.27); fill=vec3(.68,.57,.45);}
    if(kind==3){base=vec3(.43,.36,.33); chip=vec3(.68,.54,.42); fill=vec3(.88,.81,.72);}
    if(kind==4){base=vec3(.34,.45,.53); chip=vec3(.48,.62,.75); fill=vec3(.90,.97,1.);}
    vec3 albedo=mix(mix(base,chip,clast),fill,vein);
    return albedo*(.97+.19*rock+.19*grit- (kind==2 ? .59 : .38)*pores);
}
#endif

RockSite RockSeed(uint id)
{
    int kind = int(rockView.w + .5);
    bool core = id >= 396294u;
    uint seed = (core ? id - 396294u : id) + uint(kind) * 0x19858bdu;
    float3 d;
#ifdef GL_ES
    float volumeCoordinate=0.;
#endif
    if (core)
    {
#ifdef GL_ES
        // A scrambled 3D additive sequence distributes equal-solid-angle
        // rays and enclosed volume together. The odd increments are 2^32
        // times successive inverse powers of the root of g^4 = g + 1.
        // Small independent offsets break up regularity without clumping.
        uvec3 lattice=seed*uvec3(3518319155u,2882110345u,2360945575u);
        vec3 jitter=vec3(RockRandom(seed+194u),RockRandom(seed+95u),RockRandom(seed+41u));
        vec3 sample3=fract(vec3(lattice)*(1./4294967296.)+.006*(jitter-.5));
        float y=2.*sample3.x-1.;
        float angle=6.28318530718*sample3.y;
        volumeCoordinate=sample3.z;
#else
        float y = 2.0*RockRandom(seed+194u)-1.0;
        float angle = 6.28318530718*RockRandom(seed+95u);
#endif
        float latitude = sqrt(max(0.0,1.0-y*y));
        d = float3(cos(angle)*latitude, y, sin(angle)*latitude);
    }
    else
    {
        d = RockDirection(id);
        seed = RockKey(round(d*4096.0)) + uint(kind);
    }
    float3 axis = RockAxes(kind);
    float4 details;
    float3 p = RockRelief(d,kind,axis,details);
    float3 radial = normalize(d / axis);
    float grain = RockRandom(seed+4711u);
    float3 normal = radial;
    float size = .009;
    float outer = length(p);
    if (core)
    {
        // Cube-root radial sampling fills each solid angle all the way
        // from the center to the fractured surface along that direction.
#ifdef GL_ES
        p *= pow(max(.000001,volumeCoordinate),1.0/3.0);
        vec3 phases;
        vec3 mineral=CoreDeposit(p,kind,phases);
        // Keep the material on the grain when it leaves the wall. Strong
        // inclusions resist the pulse while pores and weak joints yield.
        float strength=1.0+.16*phases.x+(kind==4 ? -.16 : .09)*phases.y
                       -(kind==2 ? .30 : .21)*phases.z+.21*(grain-.5);
        float resistance=clamp(strength,.55,1.52);
        float mass=(4.188790205/131066.0)*outer*outer*outer*resistance;
        return RockSite(vec4(p,mass),vec4(normal,grain),vec4(mineral,resistance));
#else
        p *= pow(max(.000001,RockRandom(seed+41u)),1.0/3.0);
        size *= .68 + .61*grain;
#endif
    }
    else
    {
        float3 u = normalize(cross(d,abs(d.y)<.88 ? float3(0,1,0) : float3(0,0,1)));
        float3 v = cross(d,u);
        float3 east = RockSurface(normalize(d+.0065*u),kind,axis);
        float3 west = RockSurface(normalize(d-.0065*u),kind,axis);
        float3 north = RockSurface(normalize(d+.0065*v),kind,axis);
        float3 south = RockSurface(normalize(d-.0065*v),kind,axis);
        normal = normalize(cross(east-west,north-south)+radial*.000012);
        float hollow = dot(east+west+north+south-4.0*p,radial);
        details.y = max(details.y,.85*smoothstep(.002,.029,hollow));
#ifdef GL_ES
        // The particle grows only where local relief spreads its neighbors
        // apart. The same physical radius is used for picking and drawing.
        float span = max(length(east-west),length(north-south));
        size = clamp(.00245+.235*span,.0045,.0125);
#else
        size = (.0041+.0015*grain)*max(.78,length(p));
#endif
    }
    float3 matrixColor = float3(.40,.405,.43);
    float3 deposit = float3(.78,.70,.61);
    if (kind == 1) { matrixColor=float3(.36,.345,.325); deposit=float3(.94,.59,.30); }
    if (kind == 2) { matrixColor=float3(.29,.27,.27); deposit=float3(.66,.49,.36); }
    if (kind == 3) { matrixColor=float3(.42,.36,.33); deposit=float3(.90,.68,.52); }
    if (kind == 4) { matrixColor=float3(.32,.43,.50); deposit=float3(.80,.92,.98); }
    // Fixed specimen-scale mineralogy. Breccia clasts are angular; veins cut
    // across them, and a thin oxidised rind settles into protected hollows.
    float mica = RockNoise(p*16.1+4.0);
    float clastPattern = RockNoise(p*9.3+float3(mica,-mica,.4*mica));
    float veinWidth = kind==4 ? .125 : (kind==3 ? .062 : .046);
    float vein = (1.0-smoothstep(.008,veinWidth,abs(.47*mica+details.x+.15)))
               * (kind==4 ? 1.0 : smoothstep(-.35,.35,clastPattern));
    float oxide = smoothstep(-.45,.64,details.x+.41*mica);
    float rind = smoothstep(.20,.85,details.z+details.y*.6+.25*clastPattern) * (kind==1 ? .45 : .78);
    float albedo = (.86+.15*grain+.21*mica) * (1.0-.52*details.y) * (1.0-.36*details.w);
    albedo *= 1.0-.4*details.z;
    float3 stone = lerp(matrixColor,deposit,oxide*.68+vein*.32) * albedo;
#ifdef GL_ES
    // Fine inclusions and sheltered dust lie in material space. The mineral
    // runs remain recognizable as the rock turns or loses material.
    float intrusion = RockNoise(RockTurn(p)*42.0+.45*clastPattern);
    float exposure = smoothstep(.13,.78,intrusion+.42*mica-.35*details.y);
    float patina = smoothstep(.3,.84,details.y+.31*details.z-.38*intrusion);
    stone *= 1.0-.17*patina+.11*exposure;
    stone += deposit*exposure*(kind==1 || kind==4 ? .092 : .039);
#endif
    stone += vein * (kind==4 ? .22 : .085) * deposit;
    stone = lerp(stone, stone*.72 + deposit*.12, rind);
    RockSite s;
#ifdef GL_ES
    float hardness = clamp(1.0+.21*intrusion+.11*mica+.16*vein-.19*details.y
                           +.38*(RockRandom(id+8419u)-.5),.55,1.52);
    s.ore = float4(stone,hardness);
#else
    float cell = RockFracture(p,kind,normal,core,outer-length(p),grain);
    s.ore = float4(stone,cell);
#endif
    s.stone = float4(p,size);
    s.face = float4(normal,grain);
    return s;
}

float3 RockRotate(float3 p)
{
    float a=cos(rockSpin.x), b=sin(rockSpin.x);
    float c=cos(rockSpin.y), e=sin(rockSpin.y);
    float z = a*p.z - b*p.x;
    return float3(a*p.x+b*p.z,c*p.y-e*z,e*p.y+c*z);
}

#ifdef GL_ES
float3 RockApply(float4 q, float3 v)
{
    return v+2.0*cross(q.xyz,cross(q.xyz,v)+q.w*v);
}
float3 RockMineral(float3 tint, float3 material, float3 normal, float3 viewDir, float4 rotation)
#else
float3 RockMineral(float3 tint, float3 material, float3 normal, float3 viewDir)
#endif
{
    float3 p = RockTurn(material);
    float fine = RockNoise(p*73.0);
    float grit = RockNoise(p*212.0);
    float broad = RockNoise(p*17.0+1.6);
    float clast = RockNoise(p*9.5+2.4);
    float flake = abs(RockNoise(p*29.0)+.16*fine);
    float joint = 1.0-smoothstep(.0,.085,flake);
    float chips = smoothstep(.28,.65,fine+.48*grit-.27*broad);
    float fleck = smoothstep(.22,.72,broad+.45*grit+.18*fine);
    float seam = abs(broad+.13*fine+.06*clast);
    float vein = (1.0-smoothstep(.0,rockView.w>3.5 ? .09 : .05,seam))*saturate(.4+fleck);
    int kind = int(rockView.w+.5);
    float albedo = 1.0+.16*fine+.31*grit-.19*joint+.12*broad-.22*chips+.12*clast;
    albedo += (kind==4 ? .55 : (kind==3 ? .3 : .12))*vein + (kind==1 ? .34 : .18)*fleck;

    // Differentiate the mineral field in its original 3D coordinates.
    // The projected gradient rotates with the specimen through both poles.
    float3 N = normalize(normal);
    float3 V = normalize(viewDir);
    float3 q = material*63.0;
    float h0 = RockNoise(q);
    float3 grad = float3(RockNoise(q+float3(.26,0,0)),RockNoise(q+float3(0,.26,0)),
                         RockNoise(q+float3(0,0,.26))) - h0;
    grad = RockRotate(grad);
#ifdef GL_ES
    grad = RockApply(rotation,grad);
#endif
    float3 bumpN = normalize(N-(grad-N*dot(grad,N))*.71);

    float3 L = normalize(float3(-.73,.67,.40));
    float3 H = normalize(L+V);
    float ndh = saturate(dot(bumpN,H));
    float ndv = saturate(dot(bumpN,V));
    float exponent = kind==1 ? 86.0 : (kind==4 ? 64.0 : 26.0);
    float mask = kind==1 ? .34+.66*fleck : (kind==4 ? .30+.70*vein : .12+.34*fleck);
    float3 facing = RockRotate(material);
#ifdef GL_ES
    facing = RockApply(rotation,facing);
#endif
    float spec = smoothstep(-.25,.45,dot(facing,L))*pow(ndh,exponent)*mask*(kind==1 ? 1.75 : (kind==4 ? .82 : .56));
    float3 specColor = kind==1 ? float3(1.0,.86,.70) : (kind==4 ? float3(.82,.94,1.0) : float3(.95,.92,.86));
    float shade = .92+.12*h0+.46*(saturate(dot(L,bumpN))-saturate(dot(L,N)));
    float fresnel = pow(1.0-ndv,3.0);
    float3 color = tint*albedo*shade + specColor*spec + float3(.16,.25,.40)*fresnel*.31;
    return color;
}

#ifndef GL_ES
float3 RockSpinAbout(float3 v, float3 axis, float cs, float sn)
{
    return v*cs + cross(axis,v)*sn + axis*dot(axis,v)*(1.0-cs);
}

#endif
#ifdef GL_ES
// One row per depth interval along the actual impact. X is arrival time,
// Y is speed at the interval entrance, Z the loss of squared speed per
// unit distance and W the local density. Both clocks use the same integral.
uniform float4 rockSteps[128];
uniform float3 rockSpacing;
#ifdef ROCK_DRAW
uniform float4 inspectionOrbit;
layout(location=3) in float4 rockLaunch; // Velocity and release time (inspection) or heat (flight)
layout(location=4) in float3 rockPulse;  // Release and wall exposure or previous surface pulse
layout(location=5) in float4 rockBirth;  // Departure point and heating time
#endif
#if defined(ROCK_DRAW) || defined(ROCK_SEQUENCE)
uniform float4 rockPivot;
uniform float3 rockOmega;
uniform float rockEpoch, rockContact;
uniform float4 restTurn;
uniform float3 restShift, restVelocity, restSpin;
float4 RockCompose(float4 a,float4 b)
{
    return float4(a.w*b.xyz+b.w*a.xyz+cross(a.xyz,b.xyz),a.w*b.w-dot(a.xyz,b.xyz));
}
// Current recoil is shared by the bonded body. A released particle
// inherits the transfer reached exactly at its own departure time.
uniform vec4 rockKick; // Inverse speed loss, center time, current fraction and integral
uniform vec3 rockPush;
vec2 RockImpulse(float t)
{
    float first=rockSteps[0].x;
    if (t<=first || rockKick.x<=0.) return vec2(0.);
    if (t>=rockTravel.y) return vec2(1.,t-rockKick.y);
    int lo=0, hi=int(rockSpacing.y);
    for(int k=0;k<7;++k) {
        int mid=(lo+hi+1)/2;
        if(rockSteps[mid].x<=t) lo=mid;
        else hi=mid-1;
    }
    vec4 stepData=rockSteps[lo];
    float dt=t-stepData.x;
    float speed=stepData.y-.5*dt*stepData.z;
    float distance=float(lo)*rockSpacing.x+.5*dt*(stepData.y+speed);
    float v0=rockSteps[0].y;
    return vec2(clamp((v0-speed)*rockKick.x,0.,1.),
                max(0.,(v0*(t-first)-distance)*rockKick.x));
}
void RockCarry(float t,float3 start,out float3 position,out float4 turn,out float3 velocity)
{
#ifdef ROCK_DRAW
    vec2 transfer=rockKick.zw;
#else
    vec2 transfer=RockImpulse(t);
#endif
    float ramp=transfer.x, travel=transfer.y;
    float3 angular = restSpin*t+rockOmega*travel;
    float rate = length(angular);
    float scale = rate<.000001 ? .5 : sin(.5*rate)/rate;
    turn = float4(angular*scale,cos(.5*rate));
    float3 spun = RockApply(turn,start-rockPivot.xyz);
    float3 kick = rockPivot.w*rockPush;
    position = rockPivot.xyz + spun + restVelocity*t + kick*travel;
    velocity = restVelocity+kick*ramp+cross(restSpin+rockOmega*ramp,spun);
}
#endif

// Only the coarse tail of DebrisRadius can form a resolved mineral chip.
// Preserve its projected scale until very close to the lens. The bound
// keeps a near miss from filling the viewport with a single sprite.
bool RockChip(float radius) { return radius>.006; }
float GrainDiameter(float projected, float radius)
{
    if (RockChip(radius)) {
        float nearLens=max(0.,projected-20.);
        return min(projected,20.)+nearLens/(1.+nearLens/36.);
    }
    float excess=max(0.,projected-1.1);
    return min(projected,1.1)+excess/(1.+excess/1.3);
}

#if defined(ROCK_DRAW) || defined(ROCK_COAST)
void RockTumble(float3 velocity, float speed, float grain, float size, float age,
                float variant, inout float3 normal, out float3 edge)
{
    // An eccentric impulse produces spin about the transverse axis.
    // The small axial component prevents degeneracy on a straight hit.
    float3 ref = abs(normal.y)<.85 ? float3(0,1,0) : float3(1,0,0);
    float3 tangent = normalize(cross(ref,normal));
    float turn = 6.2831853*variant;
    float3 arm = tangent*cos(turn)+cross(normal,tangent)*sin(turn);
    float3 impulse = cross(arm,velocity);
    float3 axis = normalize(impulse+arm*(.04+.17*speed));
    float rate = (.75+2.6*grain+7.0*length(impulse))/(.68+48.0*size);
    float halfAngle = .5*age*min(13.0,rate);
    float4 spin = float4(axis*sin(halfAngle),cos(halfAngle));
    normal = RockApply(spin,normal);
    edge = RockApply(spin,arm);
}
#endif

// The response pass and the renderer use the same local fracture sample.
// Drive is the original, unattenuated pressure / heat proxy at release.
// Negative radius denotes crushed mineral powder. Neither the camera nor
// elapsed time can turn an ejected grain into a different material.
float DebrisRadius(RockSite site, uint id, float drive)
{
    float grain = site.face.w;
    float hardness = site.ore.w;
    float crush = smoothstep(.042,.42,drive/hardness);
    bool core = id>=396294u;
    float fine = lerp(core ? .41 : .57,core ? .86 : .94,crush);
    if (grain<fine) return -(.0024+.0040*grain)*(1.0-.49*crush);

    // Low-pressure peeling can preserve larger, tougher chips. Even the
    // same mineral breaks finer near the hot center of a penetrating shot.
    uint key = id + uint(rockView.w)*0x6a09e667u;
    float tail = max(0.0,1.0-148.0*RockRandom(key+143u));
    float rare = tail*tail;
    float coarse = (.051+.020*hardness)*rare*rare*rare*tail;
    return (.0016+.0017*grain*grain+coarse)*(1.0-.62*crush);
}

#ifdef ROCK_DRAW
// The fractional seed is exactly representable in the compact drift record.
// It preserves the same spin axis for the whole flight.
float GrainSpin(uint id)
{
    uint key = id + uint(rockView.w)*0x6a09e667u;
    return floor(RockRandom(key+811u)*2048.0)/2048.0;
}

void RockFragment(RockSite site, uint id, float3 velocity, float age,
                  inout float3 normal, out float3 edge, out float size,
                  out float dust, out float alpha)
{
    float drive = rockEpoch>=0.0 ? rockLaunch.w : rockPulse.y;
    float radius = DebrisRadius(site,id,drive);
    size = abs(radius);
    dust = radius<0.0 ? 1.0 : 0.0;
    alpha = radius<0.0 ? .34 : 1.0;
    edge = float3(0.);
    if (radius>0.) RockTumble(velocity,length(velocity),site.face.w,size,age,GrainSpin(id),normal,edge);
}

// The elastic front is independent of the failure threshold. Compressed
// material bunches up, rebounds and settles. Bring the displacement back
// to zero as a grain leaves so its stored launch point stays continuous.
float3 RockPressure(float age, float energy, float cohesion, float untilRelease)
{
    if (age<=0.0 || age>=.21 || energy<=0.0) return float3(0.0);
    float strength = min(1.0,2.1*sqrt(energy))/(.70+.30*cohesion);
    float rise = smoothstep(0.0,.019,age);
    float crest = rise*(1.0-smoothstep(.021,.065,age));
    float rebound = smoothstep(.034,.079,age)*(1.0-smoothstep(.080,.185,age));
    float attached = smoothstep(.0,.025,untilRelease);
    return strength*float3((-.009*crest+.005*rebound)*attached,crest,rebound);
}
#endif

// The pulse stores a physical pick and draw radius, computed once per hit.
// Back the exposed face with several sample layers. Only the width of
// the damaged region depends on the shot, never the surviving grain size.
float RockWallRadius(float outer, float burial, float grain, float radial, float bore,
                     float width, float unloading)
{
    float beyond=radial-max(1.12*bore,width);
    float spacing=outer*.0317345873; // cube root of the local sample volume
    if (unloading<=.02 && beyond>.029+3.6*spacing) return 0.;
    return min(.0018+.72*burial,spacing*(.94+.06*grain));
}

struct GrainMotion
{
    float arrival;
    float release;
    float heat;
    float wall;
    float3 velocity;
};

GrainMotion RockResponse(RockSite site, uint id, float3 p, float3 normal, float priorRadius)
{
    float first = rockCanvas.z, last = rockCanvas.w;
    float3 ray = StrikeDirection();
    float3 delta = p-StrikeOrigin()-first*ray;
    float depth = last-first;
    float projection = dot(delta,ray);
    float along = clamp(projection,0.0,depth);
    float3 offset = delta-along*ray;
    float radial = length(offset);
    float path = along/max(.000001,depth);
    float entry = length(delta);
    float exitGap = length(delta-depth*ray);
    // Resolve contact on the near face of an actual point sphere.
    // The first touched surface grain starts at precisely the entry time.
    float radius = id < 396294u ? site.stone.w : (priorRadius>0.0 ? priorRadius : .006);
    float3 sideGap = delta-projection*ray;
    float halfChord = sqrt(max(.0,radius*radius-dot(sideGap,sideGap)));
    float contact = clamp(projection-halfChord,.0,depth);
    int bin = int(min(floor(contact/rockSpacing.x),rockSpacing.y));
    float4 segment = rockSteps[bin];
    float ds = max(0.0,contact-float(bin)*rockSpacing.x);
    float speed = sqrt(max(0.0,segment.y*segment.y-segment.z*ds));
    float hit = min(rockTravel.y,segment.x+2.0*ds/max(.000001,segment.y+speed));
    if (contact >= depth) hit = rockTravel.y;

    // Neighboring points share a continuous pressure field but no rigid
    // transform. A grain's own mass, cohesion and normal determine failure.
    uint seed = id*0x9e3779b9u+uint(rockView.w)*0x65d200bdu;
    float grain = site.face.w;
    float cohesion = site.ore.w;
    float inertia = (.52+.95*grain)*cohesion;
    float power = StrikePower();
    float launch = rockTravel.w;
    // A tangent skim transfers almost no work. Smoothly unload the back
    // of the body over the last part of the track, including near-stops.
    float coupling = smoothstep(.0,.105,power);
    float bore = (.038+.059*sqrt(launch))*lerp(.075,1.0,sqrt(coupling));
    float range = bore+1.34*pow(power,1.72);
    float backRelief = smoothstep(.72,1.0,rockSpacing.z);
    range = lerp(min(range,bore+.45*depth),range,backRelief);
    float pressure = saturate(speed/5.4);
    // Limit grain-scale variation on the connected fracture front to
    // about one spacing. Larger changes follow the same folds as the ore.
    int kind=int(rockView.w+.5);
    float mean=range*(.94+.20*pressure);
    float individual=range*(.88+.20*pressure+.12*grain)/sqrt(cohesion);
    float width=mean*CoreResistance(CoreStructure(CorePoint(site.stone.xyz,kind)))
               +clamp(.24*(individual-mean),-.018,.018);
    float channel = 1.0-smoothstep(.22*bore,1.12*bore,radial);
    float load = 1.0-smoothstep(.14*width,width,radial);
    float damage = max(channel,smoothstep(.015,.33,load));
    // Invert the solid-angle sample volume in RockSeed. Keep the extra
    // support inside the original rind, even on a shallow grazing hit.
    bool core=id>=396294u;
    float radiusFromCenter=length(site.stone.xyz);
    float outer=core ? pow(site.stone.w/site.ore.w*(131066./4.188790205),1./3.) : radiusFromCenter;
    float burial=max(0.,outer-radiusFromCenter);
    // Spall a thin overhang if the pulse has excavated its backing.
    // Probe two depths along the radial column, in the shot frame. The chip
    // still has its own mass, release time and ejection velocity.
    float spall=0.;
    if (burial<.107 && radial>.68*width && radial<1.28*mean+.14) {
        float reach=min(.14,.34*mean);
        vec3 column=p;
#ifdef ROCK_SEQUENCE
        if(rockEpoch>0.) column-=restShift;
#endif
        for(int i=1;i<=2;++i) {
            float probe=.5*float(i)*reach-.52*burial;
            float fraction=clamp(probe/max(.001,radiusFromCenter),0.,.21);
            vec3 under=delta-fraction*column;
            float behind=length(under-ray*clamp(dot(under,ray),0.,depth));
            vec3 base=site.stone.xyz*(1.-fraction);
            float support=mean*CoreResistance(CoreStructure(CorePoint(base,kind)));
            spall=max(spall,1.-smoothstep(.75*support,.89*support,behind));
        }
        spall*=.32*(1.-smoothstep(.028,.107,burial));
        damage=max(damage,spall);
    }
    // Once a deep, energetic pass disperses the surrounding material,
    // the outermost grains also drift away. Their response still waits
    // for the wave and depends on individual cohesion and distance.
    float unloading = backRelief*smoothstep(.72,.97,power)*exp(-.82*radial);
    damage = coupling*max(damage,unloading/(.75+.48*cohesion));
    // The local contact travels first. Off-axis grains respond later,
    // with an additional dwell before weaker portions of the wave release.
    float gap = max(.0,radial-radius);
    // Earliest pressure arrival from the entry and the decelerating
    // channel. Use the actual travel clock along the chord. Grain-scale
    // variation is local, so adjacent facets keep a coherent wavefront.
    float slowness = .425+.020*RockNoise(p*3.1);
    float wave = min(hit+gap*slowness,rockSteps[0].x+max(.0,entry-radius)*slowness);
    for (int i=1;i<=3;++i) {
        int nearBin = (bin*i)/4;
        float3 spread = delta-ray*(float(nearBin)*rockSpacing.x);
        wave = min(wave,rockSteps[nearBin].x+max(.0,length(spread)-radius)*slowness);
    }
    float arrival = wave+.008*(cohesion-.5)*smoothstep(.0,.06,gap);
    float release = max(hit,arrival)+(.018+.13*(1.0-load)+.047*inertia)
                        *smoothstep(.0,.105,gap);
    release += .15*spall*(1.-load);
    float spray = 1.0-smoothstep(.0,bore+.21,min(entry,exitGap));
    float heat = sqrt(coupling)*(.022*load+.57*channel+.42*spray)*(.44+.56*pressure);
    GrainMotion motion;
    motion.arrival = arrival;
    motion.release = release;
    // A real contact triggers one continuous burst. The channel opens
    // first. The same wave releases the rest as it reaches each site,
    // including the buried volume and the far side of a grazing strike.
    float burst = sqrt(launch);
    float dwell = (.016+.045*inertia+.018*grain)/(1.+.45*burst);
    motion.release=min(release,arrival+dwell);
    float stress = sqrt(power*coupling)/((1.0+.85*entry+.48*gap)*sqrt(cohesion));
    motion.heat = heat+.135*stress;
    motion.wall = core ? RockWallRadius(outer,burial,grain,radial,bore,width,unloading) : .0;

    // An isotropic perturbation per original point, stable through every
    // frame. The direction varies continuously across the excavated wall.
    float azimuth = 6.28318530718*RockRandom(seed+73u);
    float z = 2.0*RockRandom(seed+113u)-1.0;
    float3 scatter = float3(cos(azimuth)*sqrt(max(.0,1.0-z*z)),
                            sin(azimuth)*sqrt(max(.0,1.0-z*z)),z);
    float3 side = normalize(offset+(.012+.060*radial)*scatter+float3(.000001,0,0));
    float3 tangent = cross(ray,side);
    // Continuous changes in mineral structure focus and spread the
    // curtain. The finer streamers are present even at grazing incidence.
    float3 local = RockTurn(site.stone.xyz);
    float flow = RockNoise(local*5.4+1.5);
    float vein = RockNoise(local*3.1+float3(2.4,.4,3.8));
    float sprayAngle = RockNoise(local*10.0+side*.4);
    float back = 1.0-smoothstep(.0,.16+.20*depth,entry);
    float outflow = (1.0-smoothstep(.0,.19+.21*depth,exitGap))*sqrt(rockTravel.z);
    float drive = .12+.46*path+1.02*outflow-1.11*back;
    drive -= .57*(1.0-backRelief)*smoothstep(.32,1.0,path);
    float3 direction = normalize(side*(.72+.41*load)+ray*(drive+.27*flow)
                        +(.57*vein+.28*sprayAngle)*tangent+(.05+.22*grain*grain)*scatter
                        +normal*(.08+.17*spray));
    // Fine, early ejecta outrun the slower mineral grains. Once free
    // every point follows its own straight trajectory in the vacuum.
    float impulse = (.22+.46*load+.36*channel+.39*spray)
                  *(.67+.48*sqrt(launch))*(.89+.22*RockRandom(seed+977u));
    float focus = max(.18,.96+.53*flow+.21*vein+.13*sprayAngle);
    // The local work reaches the chip through its exposed area. A larger
    // volume behind that face takes longer to tear loose and accelerates
    // less. Apply this only to the kick, never to inherited orbital motion.
    float chip = DebrisRadius(site,id,motion.heat);
    float thickness = max(0.0,abs(chip)-.003);
    motion.release += .68*thickness*(1.0-channel);
    float burden = (chip<0.0 ? .91 : 1.0)+12.0*thickness;
    // Spread the outer wave away from the contact path, with a bias
    // away from the specimen origin. Give the weakly loaded side a broad
    // fan rather than letting it translate together as a rigid silhouette.
    float eject = sqrt(damage)*impulse*focus;
    float waveSpeed = (.38+.51*burst+.22*sqrt(power))*(.75+.48*RockRandom(seed+119u))
                     *(.79+.24*focus)/(1.+.35*gap);
    float broad = waveSpeed/(waveSpeed+eject);
    vec3 outward=RockRotate(site.stone.xyz);
#ifdef ROCK_SEQUENCE
    outward=RockApply(restTurn,outward);
#endif
    direction=normalize(direction+broad*(1.12*outward+.48*scatter));
    motion.velocity = direction*sqrt((eject*eject+waveSpeed*waveSpeed)/(inertia*burden));
    return motion;
}
#endif

void RockProject(RockSite site, uint id, float2 corner, out RockVertex o)
{
    float3 rest = site.stone.xyz;
    float3 p = RockRotate(rest);
    float3 normal = RockRotate(site.face.xyz);
    float size = site.stone.w;
    float t = rockSpin.w;
    int kind = int(rockView.w + .5);
    float heat = 0.0, alpha = 1.0, dust = 0.0;
    bool core = id >= 396294u;
    float grain = site.face.w;
    // Unused points are outside the clip volume, including on the native
    // instanced quad path. No zero-sized points or fragment overdraw.
    o.position = float4(3,3,0,1);
    o.diameter = 1.0;
    o.tint = float4(0,0,0,0);
    o.local = corner;
    o.material = rest;
    o.normal = normal;
    o.viewDir = float3(0,0,1);
    o.dust = 0.0;
#ifdef GL_ES
    o.lightNormal = normal;
    o.sphere = float4(0,0,0,0);
    o.rotation = float4(0,0,0,1);
    bool airborne = false;
    float3 powderLight = normal;
    bool ejecta = rockCanvas.y > 1.5;
    float age = 0.0;
    float3 strain = float3(0.0);
#ifdef ROCK_DRAW
    if (rockEpoch >= 0.0 && t >= 0.0)
    {
        float now = rockEpoch+t;
        float release = rockPulse.x;
        age = now-release;
        airborne = age>=0.0;
        if (airborne!=ejecta) return;
        float front = now-rockBirth.w;
        heat = rockLaunch.w*exp(-7.3*max(0.0,front))*smoothstep(0.0,.015,front)*(1.55+.53*grain);
        if (airborne) {
            // Previous hits never change the trajectory of a free grain.
            float3 v = rockLaunch.xyz;
            p = rockBirth.xyz+age*v;
            o.rotation = float4(v,0.0);
        } else {
            if (core) {
                if (rockPulse.y<=0.0 || now<rockPulse.z) return;
                size = rockPulse.y;
            }
            float4 turn;
            float3 ignored;
            float3 reference = RockApply(restTurn,p)+restShift;
            RockCarry(t,reference,p,turn,ignored);
            o.rotation = RockCompose(turn,restTurn);
            normal = RockApply(o.rotation,normal);
            strain = RockPressure(front,rockLaunch.w,site.ore.w,-age);
            if (rockEpoch>0.0 && !core)
                strain += RockPressure(now-rockPulse.y,rockPulse.z,site.ore.w,-age);
            p += normal*strain.x;
        }
    }
    else if (t >= .30)
    {
        float front = t-rockPulse.x;
        float release = rockLaunch.w;
        age = t-release;
        airborne = age >= 0.0;
        // The transfer pass also admits bonded material so each grain
        // can cross from the solid projection to its own portal path.
        if (ejecta != airborne && rockCanvas.y < 2.5) return;
        float flash = exp(-7.3*max(.0,front))*smoothstep(.0,.015,front);
        heat = rockPulse.y*flash*(1.55+.53*grain);
        if (!airborne && core)
        {
            // Exposed grains line the channel until the wave frees them.
            // An interior particle cannot cover intact skin before contact.
            if (front < 0.0 || rockPulse.z <= 0.0) return;
            float3 ray = StrikeDirection();
            float3 delta = p-StrikeOrigin();
            float3 towards = ray*clamp(dot(delta,ray),rockCanvas.z,rockCanvas.w)-delta;
            normal = normalize(towards+.035*normal);
            size = rockPulse.z;
        }
        // Integrate momentum loss along the star's penetration path.
        // At detachment inherit its instantaneous velocity once, then coast.
        float3 ray = StrikeDirection();
        float3 linear = rockPivot.w*ray;
        float3 omega = rockOmega;
        float rate = length(omega);
        vec2 transfer=airborne ? RockImpulse(release) : rockKick.zw;
        float ramp=transfer.x, travel=transfer.y;
        float angle = .5*rate*travel;
        float4 rotation = float4(omega*(sin(angle)/max(rate,.000001)),cos(angle));
        float3 spun = RockApply(rotation,p-rockPivot.xyz);
        p = rockPivot.xyz + spun + linear*travel;
        normal = RockApply(rotation,normal);
        o.rotation = rotation;
        if (airborne)
        {
            float3 inherited = (linear+cross(omega,spun))*ramp;
            float3 v = RockApply(rotation,rockLaunch.xyz)+inherited;
            p += age*v;
            o.rotation = float4(v,0.0);
        }
        else {
            strain = RockPressure(front,rockPulse.y,site.ore.w,-age);
            p += normal*strain.x;
        }
    }
    else if (core || (ejecta && rockCanvas.y < 2.5)) return;
    // Project in the observer's frame, but evaluate the tumbling axes in
    // the original impact frame. Looking around never changes a trajectory.
    bool inspecting = rockEpoch<0.0 && t>=0.0;
    if (inspecting) p = RockApply(inspectionOrbit,p);
    if (p.z >= 4.77) return;
    powderLight = normal;
    if (airborne) {
        float3 v = o.rotation.xyz;
        RockFragment(site,id,v,age,normal,o.material,size,dust,alpha);
        if (dust>.5) {
            powderLight = normalize(powderLight+.62*smoothstep(.0,.11,age)*v/max(.00001,length(v)));
            if (inspecting) powderLight = RockApply(inspectionOrbit,powderLight);
        }
        o.sphere = float4(p,size);
    }
    if (inspecting) {
        normal = RockApply(inspectionOrbit,normal);
        if (airborne) o.material = RockApply(inspectionOrbit,o.material);
        if (!airborne) o.rotation = RockCompose(inspectionOrbit,o.rotation);
    }
#endif
    bool loose = airborne;
    if (!airborne)
    {
        // Bonded crater walls use the same sphere depth and mineral
        // lighting as the rest of the rock, including during live fire.
        dust = core ? -2.0 : -1.0;
        o.sphere = float4(p,size);
    }
#else
    bool loose = rockCanvas.y > .5;
    if (t > 2.78) alpha = smoothstep(2.80,3.54,t);
    if (t >= .30 && (t <= 2.78 || StrikeAimed()))
    {
        float3 origin = StrikeOrigin();
        float3 ray = StrikeDirection();
        float power = StrikePower();
        float3 relative = p-origin;
        float first = rockCanvas.z, last = rockCanvas.w;
        float chord = max(.01,last-first);
        float along = clamp(dot(relative,ray),first,last);
        float3 offset = relative-ray*along;
        float radial = length(offset);
        float path = (along-first)/chord;
        float scale = .31+.69*sqrt(power);
        float channel = 1.0-smoothstep(.04*scale,(.137+.075*path)*scale,radial);
        float arrival = StrikeArrival(along-first);
        float front = t-arrival-radial*.22;
        float dEntry = length(relative-ray*first);
        float dExit = length(relative-ray*last);
        float vent = max(1.0-smoothstep(.06*scale,.32*scale,dEntry),1.0-smoothstep(.06*scale,.37*scale,dExit));
        // A narrow bore opens ahead of the large-scale fracture. Direct
        // excavation can release individual grains, never an entire cell.
        uint seed = RockKey(round(rest*8192.0)) + uint(kind);
        float sampleId = RockRandom(seed+73u);
        bool spall = sampleId < max(channel,vent*.72);
        bool fine = grain < (spall ? .72 : (core ? .22 : .071));
        if (loose && (fine != (rockCanvas.y > 1.5))) return;
        float3 cell = RockCell(site.ore.w);
        uint salt = uint(kind)*0x65d200bdu;
        uint key = RockKey(cell) + salt;
        float3 center = RockRotate(RockCenter(cell,salt)/3.12);
        float mass = RockRandom(key+23u);
        float strength = 1.0;
        float axial = clamp(dot(center-origin,ray),first,last);
        float3 lateral = center-origin-ray*axial;
        float reach = length(lateral);
        // The pressure wave spreads from the closest point on the chord.
        // Every bonded particle gets the same release time and rigid motion.
        float split = StrikeArrival(axial-first)+.14+.32*reach+.12*mass;
        // Hold the far cap until breakout, even when its center is inside.
        if (length(center-origin-ray*last) < .44) split = max(split, StrikeExitTime(first,last)+.04);
        float eject = arrival+.19*radial+.047*sampleId;
        if (dExit < .37*scale && dExit < dEntry) eject = max(eject,StrikeExitTime(first,last)+.07*dExit);
        float release = spall ? eject : min(1.61,split);
        // Local failure follows cell boundaries. Thin paths chip the rim.
        // Through-shots crossing dense central material can split the body.
        float radius = .045 + 1.65*power*power/strength;
        bool bonded = !spall && power < 1.0 && reach > radius*(1.16-.24*mass);
        float age = t-release;
        float damage = 1.0-smoothstep(radius*.55,radius+.22,radial);
        if (loose)
        {
            bool buried = core && !fine && age < 0.0 && radial < .38 && StrikeAimed();
            if (age < 0.0 && !buried) return;
            if (t >= 2.73 && !bonded) return;
            float3 scatter = float3(RockRandom(seed+7u),RockRandom(seed+97u),RockRandom(seed+113u))-.5;
            if (bonded || buried)
            {
                // Leave the surviving fracture faces behind the excavated
                // lip. They cover cavities while the split surface is open.
                if (!core || fine || radial > radius+.49) return;
                normal = normalize(.33*normal-offset-.03*ray);
                size = .010;
                alpha = 1.0-smoothstep(2.92,3.54,t);
            }
            else if (spall)
            {
                // Reflected chips fan back from the entry lip. The expanding
                // exit cone receives more forward impulse from the star.
                float forward = smoothstep(.07,.54,path);
                float3 side = normalize(offset+.046*scatter+float3(.0001,0,0));
                float3 cone = normalize(ray*lerp(-.92,1.27,forward) + side*(.32+.67*sampleId)
                                        + scatter*.52 + .13*normal);
                float speed = (.6+.4*power)*(.91+1.18*RockRandom(seed+13u)+.49*channel);
                p += cone*age*speed;
                size = .001+.0035*sampleId;
            }
            else
            {
                float3 bias = float3(RockRandom(key+811u),RockRandom(key+91u),RockRandom(key+6u))-.5;
                float3 outwards = normalize(lateral+.065*bias+.003*ray);
                float drive = 1.0-smoothstep(.0,.67,reach);
                float forward = (axial-first)/chord;
                float3 impulse = outwards*(.41+.34*reach+.34*drive) + bias*.30
                               + ray*(.13+.53*drive+1.07*(forward-.45));
                float3 velocity = impulse*(.58+.42*power)/(.79+.52*mass);
                // Torque about a fixed material pivot. All particles on a
                // shard keep their separation, including its buried faces.
                float3 torque = cross(.18*bias-lateral*.41,impulse);
                float3 axis = normalize(torque+.015*bias+float3(.0001,0,0));
                float angle = age*(.53+min(2.5,12.0*length(torque)))/(.81+.67*mass);
                // Detached dust inherits the surface velocity at release,
                // then travels freely instead of orbiting the parent piece.
                float cs = cos(angle), sn = sin(angle);
                {
                    p = center + RockSpinAbout(p-center,axis,cs,sn) + velocity*age;
                    normal = RockSpinAbout(normal,axis,cs,sn);
                }
                size = core ? .0068+.0046*grain : .0037+.0016*grain;
                if (fine) p += age*(scatter*.64+.21*outwards);
            }
            if (fine)
            {
                // No atmospheric drag. The thin curtain spreads ballistically
                // and loses opacity as its projected area grows.
                dust = 1.0;
                size = (.0028+.008*sampleId)*(1.0+.77*age);
                alpha = (spall ? .39 : .21)/(1.0+2.7*age*age);
            }
            if (!bonded && !buried) alpha *= 1.0-smoothstep(1.91,2.73,t);
        }
        else
        {
            // Detached sites stop contributing to the original surface.
            alpha = !bonded && age >= 0.0 ? smoothstep(2.80,3.54,t) : 1.0;
        }
        float wave = 1.0-smoothstep(.0,.083,abs(front-.037));
        heat = (wave*(.052+.25*channel)+(.05+channel*.64+vent*.33)*exp(-5.4*max(0.0,front)))
               * smoothstep(.0,.018,front);
        heat *= damage;
        if (loose && !bonded && age >= 0.0) heat += damage* (.07+.12*dust+.30*vent)*exp(-6.0*age)*(.36+.81*sampleId);
    }

#endif
    float extent = StrikeExtent(t);
#ifdef GL_ES
    float perspective = 4.8/(4.8-p.z);
#else
    float perspective = 4.8/max(3.0,4.8-p.z);
#endif
    float2 center = p.xy*perspective;
#ifndef GL_ES
    if (loose)
    {
        alpha *= 1.0-smoothstep(.76,.985,length(center)/extent);
        if (alpha < .004) return;
    }
    if (t > 2.78) heat = 0.0;
#endif
    float3 keyLight = normalize(float3(-.73,.67,.40));
    float3 fill = normalize(float3(.79,.32,-.59));
    float3 group = normalize(p+float3(.001,.002,.003));
    float exposure = loose ? (.52+.44*smoothstep(-.68,.64,dot(group,keyLight))) : smoothstep(-.39,.45,dot(group,keyLight));
#ifdef GL_ES
    if (airborne) exposure = lerp(smoothstep(-.39,.45,dot(group,keyLight)),exposure,
                                  smoothstep(.0,.11,age));
#endif
#ifdef GL_ES
    // Powder scatters light along its path. Denser grains retain their spin.
    o.normal = normal;
    if (dust>.5) normal = powderLight;
    o.lightNormal = normal;
#endif
    float diffuse = saturate(dot(normal,keyLight));
    float rim = pow(saturate(dot(normal,fill)),1.6)*saturate(.5+dot(group,fill));
    float3 light = float3(.116,.139,.184) + float3(1.55,1.47,1.37)*diffuse*exposure
                 + float3(.46,.60,.89)*rim;
#ifdef GL_ES
    float diameter = size*perspective*rockCanvas.x/extent;
    if (loose) {
        diameter = GrainDiameter(diameter,size);
        alpha *= min(1.0,diameter*diameter);
    }
#endif
    float3 color = site.ore.rgb*light;
#ifdef GL_ES
    // The attached cut uses per-pixel mineral color and facet light below.
    // Carry only the ambient response, pressure and incident star lighting.
    if (core && !loose) color = float3(.073,.086,.111);
#endif
    float3 ember = lerp(float3(1.0,.22,.035),float3(1.0,.70,.31),saturate(heat));
    color += ember*heat*(1.3+.64*heat) + float3(.26,.42,.68)*heat*heat*.24;
#ifdef GL_ES
    float footprint = max(1.0,diameter)/rockCanvas.x;
#else
    float footprint = (size*perspective+1.1/rockCanvas.x)/extent;
#endif
    o.diameter = footprint*rockCanvas.x;
    o.position = float4(center/extent+corner*footprint,
                        clamp(.5-.11*p.z,.001,.999),1.0);
#ifdef GL_ES
    o.position.z = 1.0-.03*perspective/4.8;
#endif
    o.tint = float4(color,alpha);
#ifndef GL_ES
    o.normal = normal;
#endif
    o.viewDir = normalize(float3(0.0,0.0,4.8)-p);
#ifdef GL_ES
    if (!loose && !core) o.tint.rgb = RockMineral(color,rest,normal,o.viewDir,o.rotation);
    // Warm pressure crest followed by a narrow shadow. The high-frequency
    // variation comes from the same mineral grains, including crater walls.
    o.tint.rgb *= 1.0-.28*min(1.0,strain.z);
    o.tint.rgb += strain.y*(.46+.54*grain)*(site.ore.rgb*.58+float3(.26,.17,.095));
#endif
    o.dust = dust;
}

#if defined(GL_ES) && defined(ROCK_PIXEL)
uniform bool chipPass;

// Use the full 16-bit field depth range near the plume, independently
// of the much tighter near plane of the inspector's collision surface.
float GrainDepth(float z) { return .5-.5*z/(1.+abs(z)); }

// Intersect the view ray with four pairs of opposing cleavage planes.
// The motor that turns the mineral normal also rotates both shorter
// axes. No time, random number or camera angle enters the shape itself.
vec4 ChipPlanes(vec3 p)
{
    return p.x+vec4(p.y,-p.y,p.y,-p.y)+vec4(p.z,p.z,-p.z,-p.z);
}

float ChipSurface(vec4 tint,vec2 local,vec3 normal,vec3 edge,float diameter,out vec4 color)
{
    mat3 frame=mat3(edge,cross(normal,edge),normal);
    vec3 axes=vec3(1.06,1.56,1.27);
    vec4 offset=ChipPlanes((vec3(local,0.)*frame)*axes);
    vec4 ray=ChipPlanes((vec3(0.,0.,1.)*frame)*axes);
    vec4 side=mix(vec4(-1.),vec4(1.),step(vec4(0.),ray));
    vec4 span=1./max(abs(ray),vec4(.0001));
    vec4 upper=(1.-offset*side)*span, lower=(-1.-offset*side)*span;
    float front=min(min(upper.x,upper.y),min(upper.z,upper.w));
    float back=max(max(lower.x,lower.y),max(lower.z,lower.w));
    vec4 face=step(upper,vec4(front));
    float width=dot(face+step(vec4(back),lower),span);
    float cover=smoothstep(-1.,1.,(front-back)*diameter/(1.8*width));
    if (cover<=0.) discard;
    face*=side;
    vec3 slope=vec3(dot(face,vec4(1.)),dot(face,vec4(1.,-1.,1.,-1.)),
                    dot(face,vec4(1.,1.,-1.,-1.)));
    vec3 n=normalize(frame*(axes*slope));
    vec3 key=normalize(vec3(-.73,.67,.40));
    float diffuse=max(0.,dot(n,key));
    float glint=pow(max(0.,dot(n,normalize(key+vec3(0.,0.,1.)))),28.);
    float a=cover*tint.a;
    color=vec4((tint.rgb*(.54+.92*diffuse)+.28*glint)*a,a);
    return clamp(front,-1.,1.);
}

// Mineral value and its local gradient from one tetrahedral interpolation.
// The same four samples give a mottled cut and the slope that catches light.
vec4 GrainRelief(vec3 p)
{
    vec3 cell=floor(p), f=p-cell;
    vec3 order=step(f.yzx,f), low=1.-order.zxy;
    vec3 a=min(order,low), b=max(order,low);
    vec4 h=vec4(RockRandom(RockKey(cell)),RockRandom(RockKey(cell+a)),
                RockRandom(RockKey(cell+b)),RockRandom(RockKey(cell+1.)));
    vec3 slope=mat3(a,b-a,1.-b)*(h.yzw-h.xyz);
    return vec4(slope,2.*(h.x+dot(slope,f))-1.);
}

// Sample cleavage and smaller chips at the true material-space hit. The
// gradients are local, so rotate them with the cut before lighting it.
vec3 CoreFace(vec3 light,vec3 p,vec3 point,vec3 normal,vec4 rotation,out vec4 facet)
{
    int kind=int(rockView.w+.5);
    vec3 phases;
    vec3 stone=CoreDeposit(p,kind,phases);
    // Misalign the two cleavage lattices so their diagonals cannot stack.
    vec4 facets=GrainRelief(RockTurn(p)*20.3+3.1);
    vec4 chips=GrainRelief(p.zxy*63.3-2.7);
    vec3 planes=facets.x*vec3(.36,.48,-.80)+facets.y*vec3(-.80,.60,0.)
               +facets.z*vec3(.48,.64,.60);
    float dust=RockNoise(RockTurn(p)*211.0);
    float breakLine=abs(facets.w+.19*chips.w+.046*dust);
    float joint=(1.-smoothstep(.006,.078,breakLine))*smoothstep(-.21,.38,chips.w+.39*phases.z);
    float pits=smoothstep(.22,.74,-chips.w+.32*dust+.31*phases.z);
    vec3 slope=planes*(.75+.39*phases.x)+.69*chips.yzx;
    slope=RockApply(rotation,RockRotate(slope));
    vec3 N=normalize(normal-(slope-normal*dot(slope,normal)));
    vec3 V=normalize(vec3(0.,0.,4.8)-point);
    vec3 L=normalize(vec3(-.73,.67,.40));
    vec3 fill=normalize(vec3(.79,.32,-.59));
    float exposure=smoothstep(-.49,.34,dot(normal,L)+.34*dot(point,L));
    float diffuse=max(0.,dot(N,L))*exposure;
    float rim=max(0.,dot(N,fill))*smoothstep(-.42,.51,dot(point,fill));
    float metal=kind==1 ? .54 : (kind==4 ? .33 : .10);
    float glint=pow(max(0.,dot(N,normalize(L+V))),kind==1 ? 64. : 35.);
    vec3 key=vec3(1.42,1.34,1.24)*diffuse+vec3(.27,.36,.53)*rim*rim;
    float rough=.98+.25*facets.w+.19*chips.w+.35*dust-.51*joint-.29*pits;
    facet=vec4(.5+.5*N,dot(stone,vec3(.2126,.7152,.0722))*max(.18,rough));
    vec3 color=stone*(2.*light+key)*max(.18,rough);
    color+=metal*(.18+phases.x+phases.y)*glint*exposure;
    // Preserve the color of small bright facets in the inspector.
    float peak=max(color.r,max(color.g,color.b));
    return color/(1.+.69*max(.0,peak-.72));
}

#endif

#if !defined(GL_ES) || defined(ROCK_PIXEL)
void RockPixel(float4 tint, float2 local, float3 material, float3 normal, float3 viewDir, float dust, out float4 col)
{
    col = float4(0,0,0,0);
    if (tint.a < .004) discard;
#ifdef GL_ES
    if (dust >= 0.0)
#else
    if (rockCanvas.y > 0.0 && dust >= 0.0)
#endif
    {
        float r2 = dot(local,local);
        if (r2 > 1.0) discard;
#ifdef GL_ES
        // Powder and unresolved mineral grains remain tiny and soft-edged.
        float coverage=dust>.5 ? (1.-r2)*(1.-r2) : 1.-smoothstep(.34,1.,r2);
        float glint=dust>.5 ? 1. : .94+.16*max(0.,dot(normal,normalize(vec3(-.73,.67,.40))));
        float a=tint.a*coverage;
        col=vec4(tint.rgb*(a*glint),a);
        return;
#else
        if (dust > .5)
        {
            float a = tint.a*(1.0-r2)*(1.0-r2);
            col = float4(tint.rgb*a,a); return;
        }
        // Closely spaced angular splats close gaps between freshly exposed
        // particles. The solid pass writes the nearest depth.
        float2 edge = abs(local);
        if (max(edge.x,edge.y)+.38*min(edge.x,edge.y) > .94) discard;
        // Break up the particle footprints on freshly exposed facets. The
        // seed follows the same material through the entire flight.
        float3 v = RockTurn(material)*132.0;
        float detail = RockNoise(v+float3(local*.83,0.0));
        float facet = .93+.40*detail+.13*RockNoise(v*.25);
        col = float4(tint.rgb*(tint.a*facet),tint.a); return;
#endif
    }
#ifndef GL_ES
    if (rockCanvas.y < .5 && tint.a < .999 && rockSpin.w <= 2.78) discard;
#endif
#ifdef GL_ES
    // Resolve sub-grain texture only where a projected particle covers
    // a pixel. Coordinates remain locked to its moving material.
    float3 color = tint.rgb*(1.0+.29*RockNoise(RockTurn(material)*247.0));
#else
    float3 color = RockMineral(tint.rgb,material,normal,viewDir);
#endif
    col = float4(color*tint.a,tint.a);
}
#endif

#ifdef GL_ES
#undef float2
#undef float3
#undef float4
#undef uint3
#undef int3
#undef lerp
#undef saturate
#undef atan2
#endif
