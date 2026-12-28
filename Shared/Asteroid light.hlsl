// Both compositors receive physical pixels measured from the top left.
// The private rock layer stores premultiplied colour, so dust,
// clasts and the intact surface blend in the same order as a camera plate.
#ifdef GL_ES
#define float2 vec2
#define float3 vec3
#define float4 vec4
#define lerp mix
uniform vec4 rockBounds;
uniform sampler2D FieldGrains;
uniform sampler2D FrontGrains;
uniform bool inTransit, hasGrains;
uniform highp sampler2D inspectionDepth;
uniform sampler2D rockFacets;

// Restore the working range of the mineral palette, add optical emission
// and expose once. Keep the sky untouched under a translucent silhouette.
vec3 RockDisplay(vec3 stone,vec3 emission)
{
    vec3 light=stone*(.16+.31*stone)+emission;
    return LinearToSrgb(ToneMap(light*(exp2(postParams.x)/.6)));
}

vec3 RockComposite(vec3 scene,vec3 field,float coverage,vec3 emission)
{
    vec3 lit=scene;
    if (coverage<1. && any(greaterThan(emission,vec3(0.))))
        lit+=RockDisplay(vec3(0.),emission);
    if (coverage>0.)
        lit=mix(lit,RockDisplay(field/coverage,emission),coverage);
    return mix(scene,lit,rockSpin.z);
}

// Reconstruct the nearest attached grain in the inspector's current view.
// This keeps the entry flash behind opaque stone when viewed from the exit.
float InspectionVisible(float2 q,float extent,float z,float px)
{
    float2 uv = .5+float2(q.x,-q.y)/(2.0*extent);
    if (any(lessThan(uv,float2(0.0))) || any(greaterThan(uv,float2(1.0)))) return 1.0;
    float depth = textureLod(inspectionDepth,uv,0.0).r;
    float front = 4.8-.03/max(1.0-depth,.000001);
    return smoothstep(-1.5*px,-.12*px,z-front);
}
// Fit a local surface through neighboring opaque particles. Weight by
// camera-space depth so holes, silhouettes and opposite walls stay apart.
// The raw depth used by projectile tests and free grains is never changed.
vec3 RockSurfaceLight(vec2 uv, float extent, float px, vec3 color)
{
    float center=textureLod(inspectionDepth,uv,0.).r;
    if (center>=1.) return color;
    float distanceZ=.03/(1.-center);
    float span=clamp(1.15*px,.016,.034);
    vec2 axis=vec2(.92388,.38268);
    vec2 a=axis*(span/(2.*extent)), b=vec2(-a.y,a.x);
    vec4 depth=vec4(textureLod(inspectionDepth,uv+a,0.).r,textureLod(inspectionDepth,uv-a,0.).r,
                    textureLod(inspectionDepth,uv+b,0.).r,textureLod(inspectionDepth,uv-b,0.).r);
    vec4 dz=(distanceZ-.03/max(1.-depth,vec4(.000001)))*(4.8/(span*distanceZ));
    vec4 weights=1.-smoothstep(.75,2.1,abs(dz));
    vec4 slopes=dz*weights;
    vec2 gradient=(slopes.xz-slopes.yw)/max(vec2(1.),weights.xz+weights.yw);
    vec2 plane=axis*gradient.x+vec2(-axis.y,axis.x)*gradient.y;
    float hollow=dot(slopes,vec4(.25));
    vec3 neighborhood=textureLod(RockPreview,uv+a,0.).rgb*weights.x
                     +textureLod(RockPreview,uv-a,0.).rgb*weights.y
                     +textureLod(RockPreview,uv+b,0.).rgb*weights.z
                     +textureLod(RockPreview,uv-b,0.).rgb*weights.w;
    // Carry a little neighboring light across a shared face, preserving
    // the fine veins in the center sample. Darken sheltered depressions.
    vec3 joined=(color+.075*neighborhood)/(1.+.075*dot(weights,vec4(1.)));
    // Sample the current sky at the stored facet normal, even on a frame
    // where the asteroid has not moved. Recover its position from depth.
    vec4 facet=textureLod(rockFacets,uv,0.);
    vec3 n=facet.xyz*2.-1.;
    n*=inversesqrt(max(.001,dot(n,n)));
    vec2 p=(uv-.5)*(2.*extent*distanceZ/4.8);
    vec3 v=normalize(vec3(-p,distanceZ));
    vec2 centerPx=vec2(rockView.x,target.y-rockView.y);
    vec2 sampleAt=(centerPx+(.47*p+1.32*n.xy)*rockView.z)*target.zw;
    vec3 ambient=max(textureLod(MenuLight,clamp(sampleAt,.0,1.),0.).rgb,vec3(0.));
    float rim=1.-clamp(dot(n,v),0.,1.);
    vec3 gain=(.17+.84*rim*rim)*ambient/(ambient+.012);
    vec3 bounced=(.065+facet.w)*gain;
    joined+=bounced/(1.+.87*bounced);
    return joined*(1.+.14*dot(plane,vec2(.73,-.67))-.22*hollow);
}
uniform float rockCorner;
uniform vec4 impactLens; // Sensor recoil, focal impulse, optical wave amplitude.
uniform vec4 shockCenter; // Projected point of entry, radius and inverse width.

vec2 ImpactOffset(vec2 pixel)
{
    if (impactLens.w<=0.0) return vec2(0.0);
    vec2 inset = min(pixel-rockBounds.xy,rockBounds.xy+rockBounds.zw-pixel);
    float edge = min(inset.x,inset.y);
    if (edge<=0.0) return vec2(0.0);
    vec2 delta = pixel-shockCenter.xy;
    float d = length(delta);
    float crest = (d-shockCenter.z)*shockCenter.w;
    // Refraction separates the two sides of the passing wave. Only the
    // existing grains and starlight supply its colour.
    float pulse = abs(crest)<4.0 ? impactLens.w*crest*exp(-.5*crest*crest) : 0.0;
    float weight = rockCorner<0.0 ? smoothstep(0.0,32.0,edge) :
        1.0-smoothstep(.55,1.0,length((pixel-rockView.xy)*2.0/rockBounds.zw));
    return weight*(impactLens.xy-delta*(impactLens.z+pulse/max(1.0,d)));
}
uniform float3 rockSource; // Normalized launch point and contact time.
uniform float3 rockEmission; // Material, previous time and current speed fraction.
float3 InspectRock(float3 scene, float2 pixel, float2 offsetLens)
#else
float3 InspectRock(float3 scene, float2 pixel)
#endif
{
    if (rockView.z <= 0.0 || rockSpin.z <= 0.0) return scene;
#ifdef GL_ES
    // The inspector is anchored to its control, but shares the whole
    // field with the incoming light and every free grain.
    pixel += offsetLens;
    bool playing = rockCorner<0.0;
#endif
    // Conservative projected radii over every pose, at focal length 4.8.
    float reach = rockView.w < .5 ? 1.12 : (rockView.w < 1.5 ? 1.29 :
                  (rockView.w > 2.5 && rockView.w < 3.5 ? 1.18 : 1.20));
    float px = reach/rockView.z;
    float2 q = (pixel-rockView.xy)*px;
    float distanceToCenter = length(q);
    float extent = StrikeExtent(rockSpin.w);
#ifdef GL_ES
    float3 field = vec3(0.);
    float3 emission = vec3(0.);
    if (!inTransit && rockSpin.w<0.0 && distanceToCenter>1.45) return scene;
#else
    if (distanceToCenter >= max(2.05,extent)) return scene;
    // Let the live field through. The contrast veil has zero slope at its edge.
    float3 field = scene*(.32+.68*smoothstep(.72,1.76,distanceToCenter));
#endif
    float coverage = 0.0;
    if (max(abs(q.x),abs(q.y)) < extent)
    {
#ifdef GL_ES
        // Integrate the fine particles over the panel pixel footprint.
        // This arrests sparkle in the mineral seams during a slow turn.
        float2 uv = float2(q.x,-q.y)/(2.0*extent)+.5;
        float2 a = float2(.33,.145)*(px/(2.0*extent));
        float2 b = float2(-a.y,a.x);
        float4 rock = textureLod(RockPreview,uv,0.0)*.24;
        rock += .19*(textureLod(RockPreview,uv+a,0.0)+textureLod(RockPreview,uv-a,0.0)
                    +textureLod(RockPreview,uv+b,0.0)+textureLod(RockPreview,uv-b,0.0));
        if (rock.a>.995) rock.rgb=RockSurfaceLight(uv,extent,px,rock.rgb);
#else
        float4 rock = RockPreview.SampleLevel(LinearClamp,q/(2.0*extent)+.5,0);
#endif
        field = rock.rgb+field*(1.0-rock.a);
        coverage = rock.a;
    }
    float t = rockSpin.w;
#ifdef GL_ES
    if (inTransit || t>=(playing ? 0.0 : rockSource.z)) {
        float2 uv = pixel/float2(textureSize(FieldGrains,0));
        float4 loose = textureLod(FieldGrains,float2(uv.x,1.0-uv.y),0.0);
        field = loose.rgb + field*(1.0-loose.a);
        coverage += (1.0-coverage)*loose.a;
    }
#ifdef GAME_OVERLAY
    // Coverage comes from the same five surface taps and free grains as
    // the colour. A shaded face still occludes the native environment.
    Cover(rockSpin.z * coverage);
#endif
    if (t >= 0.0 && !inTransit)
#else
    if (t >= 0.0 && t < 3.6)
#endif
    {
        float3 ray = StrikeDirection();
        float first = rockCanvas.z, last = rockCanvas.w;
        float exitTime = StrikeExitTime(first,last);
        float pos = StrikePosition(t,first,last);
        float3 origin = StrikeOrigin();
        float3 head = origin + ray*pos;
        float2 orientation = float2(1.0,-1.0);
        float2 heading = (ray.xy*(4.8-origin.z) + origin.xy*ray.z)*orientation;
        float2 tangent = length(heading) > .0001 ? normalize(heading) : float2(.86,-.51);
        float2 normal = float2(-tangent.y,tangent.x);
        float2 offset = q-head.xy*orientation*(4.8/max(.1,4.8-head.z));
        float behind = -dot(offset,tangent);
        float side = abs(dot(offset,normal));
#ifdef GL_ES
        // Evaluate the same narrow, pixel-integrated emission profile as a
        // deep-field flyby. The mix is latched at launch, including on pause.
        float material = rockEmission.x;
        float3 hue = playing ? MeteorMaterial(material) : lerp(MeteorMaterial(material),MeteorMaterial(fract(material+.42)),.055);
        float speed = rockEmission.z;
        float distanceZ = max(.1,4.8-head.z);
        float perspective = 4.8/distanceZ;
        float projected = length(heading)*perspective/distanceZ;
        float width = max(.0048,.53*px)*perspective;
        float span = max(.002,.49*min(1.0,projected)*speed);
        bool incoming = t < rockSource.z;
        if (playing && incoming) {
            // The marker, the incoming head and the collision share one
            // launch point. The body drifts under the aim during approach.
            float2 start = (rockSource.xy*rockBounds.zw-rockView.xy)*px;
            float2 targetPoint = origin.xy*orientation*(4.8/max(.1,4.8-origin.z));
            float chord = length(targetPoint-start);
            float2 dir = chord>.0001 ? (targetPoint-start)/chord : tangent;
            float travel = chord*t/rockSource.z;
            offset = q-start-dir*travel;
            behind = -dot(offset,dir);
            side = abs(dot(offset,float2(-dir.y,dir.x)));
            span = max(3.0*px,min(.13*length(rockBounds.zw)*px,travel));
            width = max(width,px*(.75+.23*smoothstep(.20,1.55,rockTravel.w)));
        }
        // A short wake follows the head down the opening. The actual
        // bonded-grain depth occludes it wherever stone remains.
        bool penetrating = !incoming && t < exitTime;
        if (penetrating) span = min(span,max(2.0*px,.075*perspective));
        if ((incoming || penetrating || StrikeThrough()) && head.z<4.77 && side < width*5.0+px && abs(behind) < span+width*5.0+px)
        {
            float strength = 1.58*sqrt(speed)*(.8+.20*rockTravel.w);
            float3 color = MeteorSample(float2(behind,side)/px,hue,
                float3(strength,width/px,span/px),float4(.62,t,.058,.33),
                float2(1.0,1.0),-2.0);
            float dim = playing && incoming ? 1.0 : InspectionVisible(q,extent,head.z,px);
            float halo = exp(-dot(offset,offset)/max(.000001,12.0*width*width));
            emission += (color+.16*strength*halo*hue)*dim;
        }
#else
        float fade = 1.0-smoothstep(1.58,2.05,distanceToCenter);
        // A narrow, tapered flyby trail. The head slows as it crosses the
        // actual chord. Neither the core nor its trail shines through stone.
        // A straight-on shot has almost no screen-space tangent. Its tail
        // shortens along the line of sight and the receding head dims.
        float foreshortening = smoothstep(.0,1.9,length(heading));
        float span = .012+(.488-.18*smoothstep(first,last,pos))*foreshortening;
        float wake = smoothstep(-.012,.003,behind)*(1.0-smoothstep(.0,span,behind));
        float thread = 1.0-smoothstep(.0,px+.009*wake,side);
        float core = exp(-dot(offset,offset)/max(px*px,.00024));
        float glare = exp(-dot(offset,offset)/.0025);
        // A shot at the visible face approaches from the camera side.
        // Only its incoming segment can pass in front of opaque material.
        float curtain = StrikeAimed() ? smoothstep(.29,.305,t) : 1.0;
        float light = (wake*thread*1.35*foreshortening+core*2.7+.23*glare)*(1.0-coverage*curtain);
        if (StrikeAimed()) light *= 1.0-smoothstep(.35,1.16,t-exitTime);
        field += float3(.59,.83,1.0)*light*fade*smoothstep(.0,.055,t);

#endif
        // Flash at the entry and, only on breakthrough, the exit.
#ifdef GL_ES
        if (t>.65+exitTime && rockEmission.y>.65+exitTime) return RockComposite(scene,field,coverage,emission);
#endif
        for (int i=0;i<2;++i)
        {
#ifdef GL_ES
            if (i==1 && !StrikeThrough()) break;
#endif
            float s = i==0 ? first : last;
#ifdef GL_ES
            float age = t-(i==0 ? rockSource.z : exitTime);
#else
            float age = t-(i==0 ? .30 : exitTime);
#endif
            float3 hit = origin + ray*s;
            float2 d = q-hit.xy*orientation*(4.8/max(.1,4.8-hit.z));
            float r2 = dot(d,d);
#ifdef GL_ES
            // A short exposure catches the peak even when contact falls
            // between frames. Suppress the second flash on a glancing nick.
            float previous = age+rockEmission.y-t;
            float sampleAge = clamp(.012,min(previous,age),max(previous,age));
            float flash = smoothstep(.0,.012,sampleAge)*exp(-max(.0,sampleAge)*16.0);
            flash *= (.52+.44*StrikePower())*sqrt(smoothstep(.0,.115,StrikePower()));
            if (i==1) flash *= sqrt(rockTravel.z)*smoothstep(.0,.18,last-first);
#else
            float flash = smoothstep(.0,.012,age)*exp(-max(.0,age)*16.0)*(.62+.38*StrikePower());
#endif
            float beam = exp(-abs(dot(d,normal))/.011-abs(dot(d,tangent))/.135);
            float bloom = exp(-r2/.032);
            float spark = exp(-r2/.0018);
            float visibility = i==0 ? 1.0 : 1.0-.85*coverage;
#ifdef GL_ES
            visibility = InspectionVisible(q,extent,hit.z,px);
            float3 ion = lerp(hue,float3(1.0,.52,.24),.32);
            emission += (ion*bloom*.65+lerp(hue,float3(1.0,.98,.92),.69)*(spark*2.8+beam))
                   * flash*visibility;
#else
            field += (float3(1.0,.41,.13)*bloom*.62 + float3(1.0,.86,.63)*(spark*3.1+beam))
                   * flash*visibility*fade;
#endif
        }
    }
#ifdef GL_ES
    return RockComposite(scene,field,coverage,emission);
#else
    return lerp(scene,field,rockSpin.z);
#endif
}

#ifdef GL_ES
#undef float2
#undef float3
#undef float4
#undef lerp
#endif
