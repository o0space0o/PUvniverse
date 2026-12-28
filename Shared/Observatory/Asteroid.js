import { Drift, coastVertex, coastFragment } from "./Drift.js";
import { approachTime, impulseAt, intervals, massProperties, recoil, resolveImpact, starPosition } from "./Fracture.js";
import { Impacts, emissionFrame, frameAt, startFrame, frameUniforms, sequence, turn } from "./Impacts.js";
import { illumination, lights, reach } from "./Rock light.js";
import { Coverage, coverageFragment, coverageVertex, orbit } from "./Inspection.js";
import { asteroidTiers, defaultAsteroidLevel } from "./Quality.js";
import { rockTravelVertex } from "./Rock travel.js";
import rock from "./Shared/Asteroid.js";

const count = 527360, skin = 396294;

const unit = v => { const length = Math.hypot(...v); return v.map(x => x/length); };
const diagonal = unit([.80,.48,-.36]);
const zero = [0,0,0];

// Each immutable catalogue uses the very same XYZR stream that writes
// the visible surface. Hit histories never modify these samples.
function catalogue(gl, buffer) {
  const samples = new Float32Array(count*4);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  try {
    gl.getBufferSubData(gl.ARRAY_BUFFER, 0, samples);
  } finally { gl.bindBuffer(gl.ARRAY_BUFFER,null); }
  const volume = samples.subarray(skin*4);
  return {balls:samples.subarray(0,skin*4),volume,body:massProperties(volume)};
}

// Ray/sphere intersections in material space. Test distance to the line
// directly to preserve precision at grazing angles. A shot can clip several
// separated ridges. Its last contact is the far side of the final grain.
function trace(balls, unrotate, origin, ray, point=unrotate) {
  const [ox,oy,oz] = point(origin), [dx,dy,dz] = unrotate(ray);
  let first = Infinity, last = -Infinity;
  for (let i=0; i<balls.length; i+=4) {
    const x = balls[i]-ox, y = balls[i+1]-oy, z = balls[i+2]-oz;
    const r = balls[i+3], t = dx*x+dy*y+dz*z;
    const a = x-t*dx, b = y-t*dy, c = z-t*dz;
    const d = r*r-a*a-b*b-c*c;
    if (d < 0) continue;
    const h = Math.sqrt(d);
    first = Math.min(first,t-h);
    last = Math.max(last,t+h);
  }
  return {first,last};
}

function strike({balls,volume,body}, pose, strength, base=null, source=null) {
  const [, , , model, yaw, pitch, , , aimX, aimY, aimed] = pose;
  const a = Math.cos(yaw), b = Math.sin(yaw), c = Math.cos(pitch), d = Math.sin(pitch);
  const unspin = ([x,y,z]) => [a*x-b*(c*z-d*y),c*y+d*z,b*x+a*(c*z-d*y)];
  const spinToView = ([x,y,z]) => [a*x+b*z,c*y-d*(a*z-b*x),d*y+c*(a*z-b*x)];
  const inverse = base?.rotation.map((v,i)=>i===3 ? v : -v);
  const unrotate = base ? v=>unspin(turn(inverse,v)) : unspin;
  const point = base ? v=>unrotate(v.map((x,i)=>x-base.shift[i])) : unrotate;
  const rotate = base ? v=>turn(base.rotation,spinToView(v)) : spinToView;
  const impact = hit => {
    hit.remnant = base?.epoch>0;
    if (source) hit.contact = approachTime(strength);
    const path = resolveImpact(hit,volume,unrotate,model,strength,point);
    const {speed,spin} = recoil(body,point(hit.origin),unrotate(hit.ray),path);
    // Keep an almost massless fragment from producing an unbounded kick.
    const limit = hit.remnant ? Math.max(1,Math.hypot(...spin)/.7,speed/.115) : 1;
    path.pivot = [...rotate(body.center).map((v,i)=>v+(base?.shift[i]??0)),speed/limit];
    path.spin = rotate(spin).map(v=>v/limit);
    path.source = source;
    if(base) startFrame(path,base);
    return path;
  };
  if (!aimed) {
    const {first:entry,last:exit} = trace(balls,unrotate,zero,diagonal);
    if (!(entry < 0 && exit > 0)) throw Error("No through-path in the asteroid.");
    return impact({entry,exit,origin:zero,ray:diagonal,aimed:false});
  }
  // Reconstruct the camera ray, then take the frontmost grain.
  const x = aimX*reach[model], y = aimY*reach[model];
  const sight = unit([x,y,-4.8]);
  const {first} = trace(balls,unrotate,[0,0,4.8],sight,point);
  if (!Number.isFinite(first)) return null;
  const origin = [first*sight[0], first*sight[1], 4.8+first*sight[2]];
  // Sweep across the selected face. Near the limb a tangential approach
  // skims the rock. In a ravine narrow the angle until the incoming path
  // is clear of any nearer ridge, without changing the chosen hit point.
  const r = Math.hypot(x,y);
  const sign = x*.48-y*.8 < 0 ? -1 : 1;
  const from = source && [pose[0]+aimX*pose[2]-source[0]*pose[14],
                          source[1]*pose[15]-pose[1]+aimY*pose[2],0];
  const [tx,ty] = from && Math.hypot(...from)>.001 ? unit(from) :
    r < .18 ? [.86,.51] : [-y*sign/r,x*sign/r];
  for (const slope of source ? [.49,.32,.16,.07,0] : [.49,-.40,.17,-.12,0]) {
    const ray = unit([sight[0]+tx*slope,sight[1]+ty*slope,sight[2]]);
    const contact = trace(balls,unrotate,origin,ray,point);
    if (contact.first < -.00001 || !(contact.last > .00001)) continue;
    const exit = contact.last;
    return impact({entry:0,exit,origin,ray,aimed:true,aimX,aimY});
  }
  return null;
}

export function strikeUniforms(gl, uniform, path, light=false) {
  const view = light ? path?.emissionFrame : path;
  gl.uniform4f(uniform.rockOrigin, ...(view?.origin ?? zero), path?.aimed ? 1 : 0);
  gl.uniform4f(uniform.rockRay, ...(view?.ray ?? diagonal), path?.power ?? 0);
  gl.uniform4f(uniform.rockTravel, path?.position ?? 0, path?.endTime ?? 0,
    path?.through ? path.remaining/path.initial : 0, path?.strength ?? 1);
}

const header = `#version 300 es
precision highp float;
precision highp int;
uniform vec4 rockView, rockSpin, rockCanvas;
`;
const seedVertex = header + rock + `
out vec4 stone, face, ore;
void main() {
    RockSite s = RockSeed(uint(gl_VertexID));
    stone = s.stone;
    face = s.face;
    ore = s.ore;
    gl_Position = vec4(0.0);
    gl_PointSize = 1.0;
}`;

function transferUniforms(gl,u,path,t) {
  gl.uniform4fv(u.rockSteps,path.clock);
  gl.uniform3f(u.rockSpacing,path.step,Math.min(intervals-1,path.stop),
               (path.exit-path.entry)/(path.far-path.entry));
  const loss=path.initial-path.remaining;
  const [fraction,travel]=impulseAt(path,t);
  gl.uniform4f(u.rockKick,loss>1e-6 ? 1/loss : 0,path.kickCenter,fraction,travel);
  gl.uniform3fv(u.rockPush,path.base ? (path.arrivalFrame?.ray ?? path.ray) : path.ray);
}

// Capture the original position's response just once per hit. The view
// subsequently reads immutable motion, even while the body recoils.
const responseVertex = header + rock + `
layout(location=0) in vec4 stone;
layout(location=1) in vec4 face;
layout(location=2) in vec4 ore;
out vec4 launch;
out vec3 pulse;
void main() {
    GrainMotion m = RockResponse(RockSite(stone,face,ore),uint(gl_VertexID),
                                 RockRotate(stone.xyz),RockRotate(face.xyz),0.0);
    launch = vec4(m.velocity,m.release);
    pulse = vec3(m.arrival,m.heat,m.wall);
    gl_Position = vec4(0.0);
    gl_PointSize = 1.0;
}`;

// During play only the solid body uses the magnified inspection layer.
// Its depth is sampled while the ejecta draw directly at field resolution.
const flight = `
uniform vec4 fieldView; // Center in bottom-left pixels, pixels per unit, extent
uniform vec2 fieldSize;
`;
const drawVertex = header + "#define ROCK_DRAW\n" + rock + flight + illumination + rockTravelVertex + `
layout(location=0) in vec4 stone;
layout(location=1) in vec4 face;
layout(location=2) in vec4 ore;
flat out vec4 sphere, rotation;
flat out uvec4 coast;
flat out uvec2 coastFrame;
uniform bool departing;
out vec4 tint;
out vec3 material;
out vec3 normal;
out vec3 viewDir;
out float dust;
flat out float albedo, diameter;
void main() {
    RockVertex v;
    RockProject(RockSite(stone,face,ore),uint(gl_VertexID),vec2(0.0),v);
    gl_Position = v.position;
    gl_Position.z = v.position.z * 2.0 - 1.0;
    sphere = v.sphere;
    diameter = v.diameter;
    rotation = v.rotation;
    // Conservative sprite bounds. The pixel shader resolves the exact
    // projected sphere, including subpixel edges and nearby overlaps.
    gl_PointSize = v.dust < 0.0
      ? 1.0+1.07*sphere.w*rockCanvas.x*4.8/((4.8-sphere.z)*StrikeExtent(rockSpin.w))
      : v.diameter;
    tint = v.tint;
    vec3 mineral=v.dust < -1.5 ? vec3(.5) : ore.rgb;
    albedo=dot(mineral,vec3(.2126,.7152,.0722));
    if (tint.a>0.) tint.rgb=illuminate(v,mineral);
    if (passage.z!=0. && tint.a>0. && moveGrain(tint,v.position,v.dust>=0.)) {
        dust=2.;
        return;
    }
    if (fieldView.z>0.0 && tint.a>0.0) {
        vec2 pixel = fieldView.xy + v.position.xy*fieldView.w*fieldView.z;
        gl_Position.xy = 2.0*pixel/fieldSize-1.0;
        // A slightly wider footprint resolves subpixel dust between
        // samples. Preserve the area already integrated by RockProject.
        gl_PointSize = max(1.7,v.diameter);
        tint.a *= (v.diameter*v.diameter)/(gl_PointSize*gl_PointSize);
    }
    if (departing) {
        coast = uvec4(0);
        coastFrame = uvec2(0);
        if (tint.a>=.004 && all(lessThan(abs(gl_Position.xy),vec2(1.02)))) {
            uvec3 c=uvec3(clamp(tint.rgb,0.,1.)*31.+.5);
            coast = uvec4(packHalf2x16(v.sphere.xy),
                packHalf2x16(vec2(v.sphere.z,v.dust>.5 ? -v.sphere.w : v.sphere.w)),
                packHalf2x16(v.rotation.xy),
                packHalf2x16(vec2(v.rotation.z,0.)) | (c.r<<16) | (c.g<<21) | (c.b<<26));
            // Even a distant dust grain can approach after this pass ends.
            vec4 basis=vec4(.5+.5*RockRotate(face.xyz),face.w);
            uvec4 b=uvec4(clamp(basis,0.,1.)*255.+.5);
            coastFrame.x=b.x | (b.y<<8) | (b.z<<16) | (b.w<<24);
            coastFrame.y=packHalf2x16(vec2(GrainSpin(uint(gl_VertexID)),rockEpoch+rockSpin.w-rockPulse.x));
        }
    }
    material = v.material;
    normal = v.normal;
    viewDir = v.viewDir;
    dust = v.dust;
}`;
const drawFragment = header + "#define ROCK_PIXEL\n" + rock + flight + `
uniform highp sampler2D rockDepth;
flat in vec4 sphere, rotation;
flat in float albedo, diameter;
in vec4 tint;
in vec3 material;
in vec3 normal;
in vec3 viewDir;
in float dust;
layout(location=0) out vec4 color;
layout(location=1) out vec4 nearGrain;
void main() {
    gl_FragDepth = gl_FragCoord.z;
    bool chip=dust==0. && RockChip(sphere.w) && diameter>2.;
    if (chipPass && !chip) discard;
    if (dust>1.5) {
        color=vec4(tint.rgb*tint.a,tint.a);
        nearGrain=vec4(tint.a);
        return;
    }
    vec2 local=vec2(gl_PointCoord.x,1.0-gl_PointCoord.y)*2.0-1.0;
    float z=sphere.z;
    if (chip) {
        z+=sphere.w*ChipSurface(tint,local,normal,material,diameter,color);
        if (chipPass && color.a<.999) discard;
    }
    if (fieldView.z>0.0) {
        vec2 uv = .5+(gl_FragCoord.xy-fieldView.xy)/(2.0*fieldView.z*fieldView.w);
        if (all(greaterThanEqual(uv,vec2(0))) && all(lessThan(uv,vec2(1))) &&
            1.-.03/max(.03,4.8-z)>=textureLod(rockDepth,uv,0.0).r) discard;
        gl_FragDepth=GrainDepth(z);
    }
    vec3 surface = material;
    if (dust < 0.0) {
        vec2 screen = (2.0*gl_FragCoord.xy/rockCanvas.x-1.0)*StrikeExtent(rockSpin.w);
        vec3 ray = normalize(vec3(screen,-4.8));
        vec3 relative = vec3(0,0,4.8)-sphere.xyz;
        vec3 perpendicular = relative-dot(relative,ray)*ray;
        float h2 = sphere.w*sphere.w-dot(perpendicular,perpendicular);
        if (h2 < 0.0) discard;
        vec3 offset = perpendicular-ray*sqrt(h2);
        vec3 hit = sphere.xyz+offset;
        gl_FragDepth = 1.0-.03/(4.8-hit.z);
        offset += 2.0*cross(rotation.xyz,cross(rotation.xyz,offset)-rotation.w*offset);
        vec2 c = cos(rockSpin.xy), s = sin(rockSpin.xy);
        float z = c.y*offset.z-s.y*offset.y;
        surface += vec3(c.x*offset.x-s.x*z,c.y*offset.y+s.y*offset.z,s.x*offset.x+c.x*z);
        if (dust < -1.5) {
            color=vec4(CoreFace(tint.rgb,surface,hit,normal,rotation,nearGrain),1.);
            return;
        }
    }
    if (!chip) RockPixel(tint,local,surface,normal,viewDir,dust,color);
    // The second attachment is a facet cache for bonded stone and an
    // independent foreground coverage mask for airborne particles.
    nearGrain=dust<0. ? vec4(.5+.5*normal,albedo)
                      : vec4(color.a*smoothstep(.35,1.2,z),0.,0.,color.a);
}`;

function disposeModel(gl,model) {
  if (model.array) gl.deleteVertexArray(model.array);
  if (model.chips) gl.deleteBuffer(model.chips);
  for (const stream of model.streams) if (stream) gl.deleteBuffer(stream);
}

// Match the exact coarse-tail gate in DebrisRadius. Only these sites
// (under 1% of the catalogue) can require a second, depth-writing draw.
function opaqueChips(gl, model, index) {
  if (!model.chips) {
    const ids=[];
    const seed=Math.imul(index,0x6a09e667)+143;
    for (let i=0;i<count;i++) {
      let h=seed+i;
      h=Math.imul(h^(h>>>16),0x7feb352d);
      h=Math.imul(h^(h>>>15),0x846ca68b);
      if (((h^(h>>>16))>>>8)*148<16777216) ids.push(i);
    }
    const buffer=gl.createBuffer();
    if (!buffer) throw Error("Fragment index unavailable.");
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,buffer);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint32Array(ids),gl.STATIC_DRAW);
    model.chips=buffer;
    model.chipCount=ids.length;
  } else gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,model.chips);
  gl.drawElements(gl.POINTS,model.chipCount,gl.UNSIGNED_INT,0);
}

// Only the immutable rock data is cached per model. The depth surface,
// coverage checks and impact histories belong to one active body at a time.
export class Asteroid {
  constructor(gl, link, finish) {
    this.ceiling = asteroidTiers.length-1;
    this.models = new Map();
    this.capacity = 1;
    this.index = -1;
    // Submit all six programs as a batch. Poll for completion at startup.
    this.parallel = gl.getExtension("KHR_parallel_shader_compile");
    this.finish = finish;
    this.coverage = new Coverage();
    this.pending = [
      link(gl, "Asteroid formation", seedVertex, header + "out vec4 color; void main(){color=vec4(0);}",
        ["stone", "face", "ore"], gl.SEPARATE_ATTRIBS),
      link(gl, "Asteroid particles", drawVertex, drawFragment, ["coast","coastFrame"]),
      link(gl, "Drifting particles", coastVertex, coastFragment),
      link(gl, "Grain response", responseVertex, header + "out vec4 color; void main(){color=vec4(0);}",
        ["launch","pulse"], gl.INTERLEAVED_ATTRIBS),
      link(gl, "Cumulative impacts", header + "#define ROCK_SEQUENCE\n" + rock + sequence,
        header + "out vec4 color; void main(){color=vec4(0);}",
        ["launch","pulse","birth"], gl.SEPARATE_ATTRIBS),
      link(gl, "Inspection visibility", coverageVertex, coverageFragment)
    ];
  }

  ready(gl) {
    if (!this.pending) return true;
    if (this.parallel && this.pending.some(p =>
      !gl.getProgramParameter(p.object, this.parallel.COMPLETION_STATUS_KHR))) return false;
    const programs = this.pending;
    this.pending = null;
    const complete = [];
    try {
      while (programs.length) complete.push(this.finish(gl,programs.shift()));
      [this.seed,this.draw,this.coast,this.response,this.sequence,this.visibility] = complete;
    } catch (error) {
      for (const p of programs) {
        gl.deleteShader(p.vs);
        gl.deleteShader(p.fs);
        gl.deleteProgram(p.object);
      }
      for (const p of complete) gl.deleteProgram(p.object);
      throw error;
    }
    return true;
  }

  // Only the two raster surfaces change with detail. Keep the mass sample,
  // launch records and visibility history of detached grains independent.
  surface(gl,target,level) {
    for (let tier=Math.min(level,this.ceiling); tier>=0; --tier) {
      const side = asteroidTiers[tier].size;
      if (this.layer?.width===side) return false;
      let layer, depth, facets;
      try {
        layer = target(gl,side,side,false);
        depth = gl.createTexture();
        if (!depth) throw Error("Asteroid depth texture unavailable.");
        gl.bindFramebuffer(gl.FRAMEBUFFER,layer.buffer);
        gl.bindTexture(gl.TEXTURE_2D,depth);
        gl.texStorage2D(gl.TEXTURE_2D,1,gl.DEPTH_COMPONENT24,side,side);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
        gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.TEXTURE_2D,depth,0);
        facets = gl.createTexture();
        if (!facets) throw Error("Asteroid facet texture unavailable.");
        gl.bindTexture(gl.TEXTURE_2D,facets);
        gl.texStorage2D(gl.TEXTURE_2D,1,gl.RGBA8,side,side);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
        gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT1,gl.TEXTURE_2D,facets,0);
        gl.drawBuffers([gl.COLOR_ATTACHMENT0,gl.COLOR_ATTACHMENT1]);
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)
          throw Error("Asteroid depth buffer unavailable.");
      } catch (error) {
        if (facets) gl.deleteTexture(facets);
        if (depth) gl.deleteTexture(depth);
        if (layer) {
          gl.deleteFramebuffer(layer.buffer);
          gl.deleteTexture(layer.texture);
        }
        if (gl.isContextLost() || (!tier && !this.layer)) throw error;
        // Don't keep retrying a failed upgrade on every frame.
        this.ceiling = Math.max(0,tier-1);
        continue;
      } finally {
        gl.bindTexture(gl.TEXTURE_2D,null);
        gl.bindFramebuffer(gl.FRAMEBUFFER,null);
      }
      this.disposeSurface(gl);
      this.layer = layer;
      this.depth = depth;
      this.facets = facets;
      return true;
    }
    return false;
  }

  disposeSurface(gl) {
    if (!this.layer) return;
    gl.deleteTexture(this.depth);
    gl.deleteTexture(this.facets);
    gl.deleteFramebuffer(this.layer.buffer);
    gl.deleteTexture(this.layer.texture);
    this.layer = this.depth = this.facets = null;
  }

  // Map order is least to most recently selected. Protect the current
  // body, then prefer keeping the opening model if another slot exists.
  evict(gl,limit) {
    while (this.models.size>limit) {
      let victim;
      for (const index of this.models.keys()) {
        if (index===this.index) continue;
        victim=index;
        if (index!==0) break;
      }
      if (victim===undefined) break;
      disposeModel(gl,this.models.get(victim));
      this.models.delete(victim);
    }
  }

  trim(gl,capacity) {
    this.capacity=Math.max(1,Math.min(reach.length,capacity));
    this.evict(gl,this.capacity);
    if (this.index<0) {
      this.disposeSurface(gl);
      this.freeMotion(gl);
    }
    if (!this.path) this.freeMotion(gl);
    if (!this.drift?.packets.length) {
      this.drift?.release(gl);
      this.drift=null;
      if (!this.pulling && !this.path) this.freeField(gl);
    }
  }

  model(gl,empty,feedback,index) {
    const cached=this.models.get(index);
    if (cached) {
      this.models.delete(index);
      this.models.set(index,cached);
      return cached;
    }
    // Make space before allocating, so a change never needs an extra slot.
    this.evict(gl,this.capacity-1);
    const model={array:gl.createVertexArray(),streams:[],samples:null};
    try {
      if (!model.array) throw Error("Asteroid array unavailable.");
      gl.bindVertexArray(model.array);
      for (let i=0;i<3;i++) {
        const stream=gl.createBuffer();
        if (!stream) throw Error("Asteroid memory unavailable.");
        model.streams.push(stream);
        gl.bindBuffer(gl.ARRAY_BUFFER,stream);
        gl.bufferData(gl.ARRAY_BUFFER,count*16,gl.STATIC_COPY);
        if (gl.getBufferParameter(gl.ARRAY_BUFFER,gl.BUFFER_SIZE)!==count*16)
          throw Error("Asteroid particles unavailable.");
        gl.vertexAttribPointer(i,4,gl.FLOAT,false,0,0);
        gl.enableVertexAttribArray(i);
      }
      gl.bindBuffer(gl.ARRAY_BUFFER,null);
      gl.useProgram(this.seed.object);
      gl.uniform4f(this.seed.uniform.rockView,0,0,0,index);
      gl.bindVertexArray(empty);
      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK,feedback);
      model.streams.forEach((stream,i)=>gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER,i,stream));
      gl.enable(gl.RASTERIZER_DISCARD);
      gl.beginTransformFeedback(gl.POINTS);
      try { gl.drawArrays(gl.POINTS,0,count); }
      finally { gl.endTransformFeedback(); }
      this.models.set(index,model);
      return model;
    } catch (error) {
      disposeModel(gl,model);
      throw error;
    } finally {
      gl.disable(gl.RASTERIZER_DISCARD);
      model.streams.forEach((_,i)=>gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER,i,null));
      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK,null);
      gl.bindBuffer(gl.ARRAY_BUFFER,null);
      gl.bindVertexArray(null);
    }
  }

  async preload(renderer,target,capacity,waitGPU) {
    const {gl,empty,feedback,targets}=renderer;
    if (this.index>=0) throw Error("Cannot preload during an active inspection.");
    this.trim(gl,capacity);
    try {
      for (let index=0;index<this.capacity;index++) {
        const model=this.model(gl,empty,feedback,index);
        if (index===0) {
          // Warm both the private colour/depth draw and the transfer into
          // the shared HDR field. The latter uses a different set of render
          // targets and blending, which drivers can compile on first draw.
          const {width,height}=targets;
          const pose=new Float32Array(26);
          pose.set([width/2,height/2,.2*Math.min(width,height),0,.32,-.16,1,-1]);
          pose.set([.32,-.16,0,width*.8,30,0,2],19);
          try {
            this.render(renderer,pose,target,null,false);
            pose[24]=-.35;
            this.render(renderer,pose,target,null,false);
          } finally {
            gl.bindFramebuffer(gl.FRAMEBUFFER,null);
            gl.bindVertexArray(null);
            gl.activeTexture(gl.TEXTURE7);
            gl.bindTexture(gl.TEXTURE_2D,null);
            gl.activeTexture(gl.TEXTURE0);
          }
        }
        // Yield for each GPU batch before reading XYZR. A pressure trim
        // during the wait may already have retired the queued model.
        await waitGPU();
        if (this.models.get(index)===model) model.samples ??= catalogue(gl,model.streams[0]);
      }
      // Exercise both transform-feedback paths off screen. The first shot
      // overwrites every record, so no simulated damage enters live play.
      if (this.capacity === reach.length) {
        const pose = [0,0,1,0,.32,-.16,1,-1];
        const model = this.models.get(0);
        this.series = new Impacts(count,skin);
        this.series.reserve(gl);
        for (const base of [null, frameAt(null,0)]) {
          this.path = strike(model.samples, pose, 1, base);
          this.capture(gl,feedback,pose,model);
        }
        gl.bindVertexArray(null);
        await waitGPU();
      }
      this.release(gl);
    } catch (error) {
      if (renderer.retired) throw error;
      this.release(gl);
      this.freeField(gl);
      this.freeMotion(gl);
      this.evict(gl,0);
      this.disposeSurface(gl);
      throw error;
    }
  }

  capture(gl,feedback,pose,{streams,array}) {
    // Keep an independent input array so no output is simultaneously
    // bound as a vertex source and a transform-feedback destination.
    const series = this.path.base;
    if (!series && !this.mobile) {
      // Rebind the new model without synchronously querying the same
      // verified motion storage each time a visitor switches rocks.
      const mobile = gl.createVertexArray();
      const motion = this.motion ?? gl.createBuffer();
      try {
        if (!mobile || !motion) throw Error("Particle motion storage unavailable.");
        gl.bindVertexArray(mobile);
        streams.forEach((buffer,i) => {
          gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
          gl.vertexAttribPointer(i,4,gl.FLOAT,false,0,0);
          gl.enableVertexAttribArray(i);
        });
        gl.bindBuffer(gl.ARRAY_BUFFER,motion);
        if (!this.motion) {
          gl.bufferData(gl.ARRAY_BUFFER,count*28,gl.DYNAMIC_COPY);
          if (gl.getBufferParameter(gl.ARRAY_BUFFER,gl.BUFFER_SIZE)!==count*28)
            throw Error("Particle motion storage unavailable.");
        }
        gl.vertexAttribPointer(3,4,gl.FLOAT,false,28,0);
        gl.vertexAttribPointer(4,3,gl.FLOAT,false,28,16);
        gl.enableVertexAttribArray(3);
        gl.enableVertexAttribArray(4);
        this.mobile = mobile;
        this.motion = motion;
      } catch (error) {
        if (mobile) gl.deleteVertexArray(mobile);
        if (motion && !this.motion) gl.deleteBuffer(motion);
        throw error;
      } finally {
        gl.bindVertexArray(null);
        gl.bindBuffer(gl.ARRAY_BUFFER,null);
      }
    }
    const { object,uniform } = series ? this.sequence : this.response;
    const shot = this.path;
    gl.useProgram(object);
    gl.uniform4f(uniform.rockView,0,0,0,pose[3]);
    gl.uniform4f(uniform.rockSpin,pose[4],pose[5],1,0);
    gl.uniform4f(uniform.rockCanvas,this.layer.width,2,shot.entry,shot.exit);
    strikeUniforms(gl,uniform,shot);
    transferUniforms(gl,uniform,shot,0);
    if (series) {
      frameUniforms(gl,uniform,shot);
      this.series ??= new Impacts(count,skin);
      this.series.capture(gl,streams,array,feedback,series.epoch===0);
      return;
    }
    gl.bindVertexArray(array);
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK,feedback);
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER,0,this.motion);
    gl.enable(gl.RASTERIZER_DISCARD);
    gl.beginTransformFeedback(gl.POINTS);
    gl.drawArrays(gl.POINTS,0,count);
    gl.endTransformFeedback();
    gl.disable(gl.RASTERIZER_DISCARD);
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER,0,null);
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK,null);
  }

  // Both the inspector VAO and the live impact banks point into the
  // selected model. Retire them before any of its streams can be evicted.
  freeMotion(gl) {
    this.series?.release(gl);
    this.series = null;
    if (this.mobile) gl.deleteVertexArray(this.mobile);
    if (this.motion) gl.deleteBuffer(this.motion);
    this.mobile = this.motion = null;
  }

  endPass(gl) {
    if (this.capacity === reach.length) {
      // Unbind model-specific arrays. The next impact can reuse the storage.
      this.series?.reset(gl);
      if (this.mobile) gl.deleteVertexArray(this.mobile);
      this.mobile = null;
    } else this.freeMotion(gl);
    this.path = null;
    this.index = -1;
    this.passId = undefined;
    this.play = this.pulling = false;
    this.coverage.reset(gl);
  }

  // Front coverage needs one byte per display pixel. The colour attachment
  // is the existing star texture, whose environment pass is already complete.
  field(gl,stars,clear) {
    if (this.fieldColor!==stars.texture) {
      this.freeField(gl);
      this.fieldBuffer=gl.createFramebuffer();
      this.front=gl.createTexture();
      this.fieldDepth=gl.createRenderbuffer();
      if (!this.fieldBuffer || !this.front || !this.fieldDepth) {
        this.freeField(gl);
        throw Error("Particle depth unavailable.");
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER,this.fieldBuffer);
      gl.bindRenderbuffer(gl.RENDERBUFFER,this.fieldDepth);
      gl.renderbufferStorage(gl.RENDERBUFFER,gl.DEPTH_COMPONENT16,stars.width,stars.height);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,this.fieldDepth);
      gl.bindRenderbuffer(gl.RENDERBUFFER,null);
      gl.activeTexture(gl.TEXTURE8);
      gl.bindTexture(gl.TEXTURE_2D,this.front);
      gl.texStorage2D(gl.TEXTURE_2D,1,gl.R8,stars.width,stars.height);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
      gl.bindTexture(gl.TEXTURE_2D,null);
      gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,stars.texture,0);
      gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT1,gl.TEXTURE_2D,this.front,0);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0,gl.COLOR_ATTACHMENT1]);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE) {
        this.freeField(gl);
        throw Error("Particle depth target unavailable.");
      }
      this.fieldColor=stars.texture;
    } else gl.bindFramebuffer(gl.FRAMEBUFFER,this.fieldBuffer);
    gl.viewport(0,0,stars.width,stars.height);
    // Distinct flybys have independent local depth frames. Preserve
    // outgoing color when a new pass arrives, but reset its depth.
    gl.depthMask(true);
    gl.depthFunc(gl.LESS);
    gl.enable(gl.DEPTH_TEST);
    gl.clearColor(0,0,0,0);
    gl.clear(gl.DEPTH_BUFFER_BIT | (clear ? gl.COLOR_BUFFER_BIT : 0));
  }

  freeField(gl) {
    if (this.fieldBuffer) gl.deleteFramebuffer(this.fieldBuffer);
    if (this.fieldDepth) gl.deleteRenderbuffer(this.fieldDepth);
    if (this.front) gl.deleteTexture(this.front);
    this.front=this.fieldBuffer=this.fieldColor=this.fieldDepth=null;
  }

  // The HDR star layer is available after grading. Draw older ejecta
  // underneath the next rock and use the same surface for new debris.
  background({gl,targets},play) {
    // A gap between flybys can last several seconds with no body draw.
    // Retire outgoing impact history as soon as the pass ends.
    if (this.play && this.passId!==play?.id) this.endPass(gl);
    if (!play) {
      this.drift?.release(gl);
      this.drift=null;
      return false;
    }
    if (!this.drift?.packets.length) return false;
    const {width,height,stars} = targets;
    this.field(gl,stars,true);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
    this.drift.draw(gl,play,this.coast,reach,width,height);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    gl.disable(gl.DEPTH_TEST);
    return true;
  }

  release(gl) {
    // Keep coverage and fragment depth paired with the current HDR target.
    // Rebuilding its framebuffer on every visit forces a driver round trip.
    // Resize, pressure trim and failed setup all retire the pair.
    if (this.index<0 && !this.drift) return;
    this.endPass(gl);
    this.drift?.release(gl);
    this.drift = null;
    this.cleared = this.missed = false;
  }

  get samples() { return this.models.get(this.index)?.samples ?? null; }

  render({ gl, empty, feedback, targets, asteroidLevel=defaultAsteroidLevel }, pose, target, play, trailing, scale=1) {
    this.cleared = false;
    if (!this.ready(gl)) return null;
    const resized = this.surface(gl,target,asteroidLevel);
    const side = this.layer.width;
    const index = pose[3], yaw = pose[4], pitch = pose[5];
    let time = pose[7];
    const viewYaw = pose[19] ?? yaw, viewPitch = pose[20] ?? pitch;
    const probe = !play && Boolean(pose[21]) && time>=1;
    const pulling = !play && !!pose[24];
    const changed = resized || pulling || this.pulling || this.viewYaw!==viewYaw || this.viewPitch!==viewPitch ||
      this.x!==pose[0] || this.y!==pose[1] || this.width!==targets.width || this.height!==targets.height ||
      this.scale!==scale || this.radius!==pose[2];
    // A new pass owns a different collision history. Older ejecta are
    // independent of these streams and keep coasting across live passes.
    const switching=this.index!==index || this.play!==Boolean(play) || this.passId!==play?.id;
    if (switching) {
      this.endPass(gl);
      this.model(gl,empty,feedback,index);
      this.index = index;
      this.passId = play?.id;
    } else if (!probe || changed || this.play || time<this.time) this.coverage.reset(gl);
    const model=this.models.get(index);
    let extent = 1.42;
    this.missed = false;
    const aimed = Boolean(pose[10]);
    const strength = pose[16] ?? 1;
    const newRay = !play && this.path && (this.path.strength !== strength || this.path.aimed !== aimed ||
      (aimed && (this.path.aimX !== pose[8] || this.path.aimY !== pose[9])));
    if (!switching && !play && time<.30 && !changed && !newRay && this.yaw === yaw &&
        this.pitch === pitch && this.time === time && this.extent === extent) return this.layer.texture;
    if (newRay || time<0 || this.yaw !== yaw || this.pitch !== pitch) this.path = null;
    if (play?.pending) {
      // Work from the last displayed pose. Do not rewind a previous
      // collision on a miss, including a shot through an existing bore.
      const {dx,dy,power,source} = play.pending;
      model.samples ??= catalogue(gl,model.streams[0]);
      const base = frameAt(this.path,time);
      if (!this.path && play.pending.spin) base.spin = play.pending.spin;
      const samples = this.path ? this.series.survivors(gl,this.samples,base.epoch,approachTime(power)) : this.samples;
      const shotPose = pose.slice();
      shotPose.set([dx,dy,1],8);
      shotPose.set([power,source[2]],16);
      const shot = samples && strike(samples,shotPose,power,base,source);
      if (shot) {
        this.path = shot;
        pose.set(shotPose);
        time = pose[7] = pose[18] = 0;
        this.capture(gl,feedback,pose,model);
      } else this.missed = true;
    }
    if (time >= 0 && !this.path) {
      // The per-model bounds include all poses, perspective and grain radii.
      if (!aimed || Math.hypot(pose[8],pose[9]) <= 1) {
        model.samples ??= catalogue(gl,model.streams[0]);
        this.path = strike(this.samples, pose, strength, play ? frameAt(null,0) : null);
        if (this.path) this.capture(gl,feedback,pose,model);
      }
      if (!this.path) {
        this.missed = true;
        time = -1;
      }
    }
    const view = play ? null : orbit(yaw,pitch,viewYaw,viewPitch);
    if (this.path) this.path.emissionFrame = emissionFrame(this.path,time,view);
    if (view && this.path) {
      // Let the surviving body coast across the sensor. Only enlarge its
      // private depth buffer's field as needed for recoil, never for dust.
      const distance = this.path.pivot[3]*impulseAt(this.path,time)[1];
      const [x,y,z] = turn(view,this.path.ray);
      const edge = Math.max(pose[0],targets.width/scale-pose[0],
        pose[1],targets.height/scale-pose[1])*reach[index]/pose[2];
      const projected = (1.42+distance*Math.max(Math.abs(x),Math.abs(y)))*
        4.8/Math.max(.1,4.8-distance*Math.max(0,z));
      extent = Math.min(projected,Math.max(1.42,edge+.1));
    }
    if (play && this.path) {
      this.series.read(gl);
      const age = this.path.base.epoch + time;
      play.destroyed = age >= this.series.destroyedAt;
      const center = frameAt(this.path,time).shift;
      extent = Math.max(1.42,1.3+Math.hypot(center[0],center[1])+.35*Math.max(0,center[2]));
      play.pickRadius = extent/reach[index];
    }
    const entry = this.path?.entry ?? 0, exit = this.path?.exit ?? 0;
    this.play = Boolean(play);
    this.pulling = pulling;
    this.yaw = yaw;
    this.pitch = pitch;
    this.time = time;
    this.extent = extent;
    this.viewYaw = viewYaw;
    this.viewPitch = viewPitch;
    this.x = pose[0];
    this.y = pose[1];
    this.width = targets.width;
    this.height = targets.height;
    this.scale = scale;
    this.radius = pose[2];
    const { object, uniform } = this.draw;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.layer.buffer);
    gl.viewport(0, 0, side, side);
    gl.useProgram(object);
    if (view) gl.uniform4fv(uniform.inspectionOrbit,view);
    if (this.path) this.path.position = starPosition(this.path, time);
    lights(gl,uniform,pose,this.path,time,play,targets,scale);
    gl.activeTexture(gl.TEXTURE6);
    gl.bindTexture(gl.TEXTURE_2D,null);
    gl.uniform1i(uniform.rockDepth,6);
    gl.uniform1i(uniform.departing,0);
    gl.uniform4f(uniform.fieldView,0,0,0,0);
    if (pulling) {
      gl.uniform4fv(uniform.passage,pose.subarray(22,26));
      gl.uniform4f(uniform.specimen,pose[0],pose[1],pose[2]/reach[index],scale);
      gl.uniform2f(uniform.fieldSize,targets.width,targets.height);
    } else gl.uniform4f(uniform.passage,0,0,0,0);
    gl.uniform1f(uniform.rockExtent,extent);
    gl.uniform4f(uniform.rockView, 0, 0, 0, index);
    gl.uniform4f(uniform.rockSpin, yaw, pitch, 1, time);
    strikeUniforms(gl, uniform, this.path);
    gl.uniform4f(uniform.rockCanvas, side, 0, entry, exit);
    frameUniforms(gl,uniform,this.path);
    const disturbed = play ? Boolean(this.path) : time >= .30;
    if (disturbed) {
      transferUniforms(gl,uniform,this.path,time);
      gl.uniform4fv(uniform.rockPivot,this.path.pivot);
      gl.uniform3fv(uniform.rockOmega,this.path.spin);
    }
    gl.bindVertexArray(disturbed ? (play ? this.series.array : this.mobile) : model.array);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    // Surviving grains and the crater wall write their nearest depth.
    // Free particles blend against it without punching holes in it.
    // Once the last bonded grain has departed, moveGrain clips the entire
    // private pass. Keep the clear and the field draw for those frames.
    const inTransit = pulling && Math.abs(pose[24]) > (Math.abs(pose[25]) < 1.5 ? .62 : .47);
    if (disturbed || !inTransit) gl.drawArrays(gl.POINTS, 0, disturbed ? count : skin);
    if (disturbed || pulling) {
      // Both modes project free grains into the full field before grading.
      // Repaint even when paused, since flight reuses this target each frame.
      const {width,height,stars} = targets;
      const x = play ? width/pose[14] : scale, y = play ? height/pose[15] : scale;
      const unit = x*pose[2]/reach[index];
      this.field(gl,stars,!trailing);
      gl.activeTexture(gl.TEXTURE6);
      gl.bindTexture(gl.TEXTURE_2D,this.depth);
      gl.uniform4f(uniform.fieldView,pose[0]*x,height-pose[1]*y,unit,extent);
      gl.uniform2f(uniform.fieldSize,width,height);
      gl.uniform4f(uniform.rockCanvas, 2*extent*unit, pulling ? 3 : 2, entry, exit);
      if (disturbed) {
        gl.uniform1i(uniform.chipPass,1);
        opaqueChips(gl,model,index);
        gl.uniform1i(uniform.chipPass,0);
      }
      // LESS rejects the already-resolved centers. Blend the remaining
      // edges and powder without letting translucent grains write depth.
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      if (play?.departing) {
        this.drift ??= new Drift(gl,count);
        gl.uniform1i(uniform.departing,1);
        this.drift.begin(gl,feedback);
      }
      gl.drawArrays(gl.POINTS, 0, disturbed ? count : skin);
      if (play?.departing) this.drift.finish(gl,play,play.departing);
      gl.disable(gl.BLEND);
      gl.bindTexture(gl.TEXTURE_2D,null);
      gl.depthMask(true);
    }
    gl.disable(gl.DEPTH_TEST);
    if (probe && this.path && time>this.path.endTime+.65)
      this.cleared = this.coverage.check(gl,empty,this.visibility,targets.stars,time,pose,scale);
    return this.layer.texture;
  }
}
