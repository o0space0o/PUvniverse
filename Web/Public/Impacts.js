import { impulseAt, massProperties } from "./Fracture.js";

// Each grain retains its first physical detachment. The clock is shared
// by every shot on this pass. It never rewinds on a subsequent hit.
export const sequence = `
layout(location=0) in vec4 stone;
layout(location=1) in vec4 face;
layout(location=2) in vec4 ore;
layout(location=3) in vec4 oldLaunch;
layout(location=4) in vec3 oldPulse;
layout(location=5) in vec4 oldBirth;
out vec4 launch;
out vec3 pulse;
out vec4 birth;
void main(){
    gl_Position=vec4(0.);
    gl_PointSize=1.;
    if(rockEpoch>0. && oldPulse.x<=rockEpoch+rockContact) {
        launch=oldLaunch; pulse=oldPulse; birth=oldBirth;
        return;
    }
    vec3 p=RockApply(restTurn,RockRotate(stone.xyz))+restShift;
    vec3 n=RockApply(restTurn,RockRotate(face.xyz));
    bool core=gl_VertexID>=396294;
    float prior=core && rockEpoch>0. ? oldPulse.y : 0.;
    float contactRadius=prior>0. && oldPulse.z<=rockEpoch+rockContact ? prior : 0.;
    GrainMotion m=RockResponse(RockSite(stone,face,ore),uint(gl_VertexID),p,n,contactRadius);
    float release=rockEpoch+m.release;
    // A wave still crossing the far side must finish even if another
    // shot arrives. The earlier detachment owns the particle.
    if(rockEpoch>0. && oldPulse.x<=release){
        launch=oldLaunch; pulse=oldPulse; birth=oldBirth;
        return;
    }
    float arrival=rockEpoch+m.arrival;
    // A later shot can expose more backing material. Keep the earliest
    // real exposure, including a wave still traveling from another hit.
    bool exposed=prior>0. && (m.wall<=0. || oldPulse.z<=arrival);
    pulse=vec3(release,max(prior,m.wall),exposed ? oldPulse.z : arrival);
    // Keep an earlier surface pulse alive while the wave crosses the body.
    if(!core) pulse.yz=rockEpoch>0. ? vec2(oldBirth.w,oldLaunch.w) : vec2(0.);
    vec4 turn;
    vec3 inherited;
    RockCarry(m.release,p,birth.xyz,turn,inherited);
    birth.w=arrival;
    launch=vec4(RockApply(turn,m.velocity)+inherited,m.heat);
}`;

const zero=[0,0,0];
const identity=[0,0,0,1];
const cross=([x,y,z],[u,v,w])=>[y*w-z*v,z*u-x*w,x*v-y*u];
const add=(a,b,k=1)=>a.map((v,i)=>v+k*b[i]);
export function turn(q,v) {
  const d=cross(q,v);
  return add(v,cross(q,add(d,v,q[3])),2);
}
function compose(q,r) {
  const xyz=cross(q,r).map((v,i)=>v+q[i]*r[3]+q[3]*r[i]);
  return [...xyz,q[3]*r[3]-q[0]*r[0]-q[1]*r[1]-q[2]*r[2]];
}

// Both the embedded star and the material it crosses use RockCarry's
// moving pivot. In the inspector the initial body is at rest.
function transport(path,t) {
  const base=path.base ?? frameAt(null,0);
  const [ramp,travel]=impulseAt(path,t);
  const direction=path.arrivalFrame?.ray ?? path.ray;
  const angular=add(base.spin.map(x=>x*t),path.spin,travel);
  const a=Math.hypot(...angular);
  const scale=a<.000001 ? .5 : Math.sin(a*.5)/a;
  const q=[...angular.map(x=>x*scale),Math.cos(a*.5)];
  const pivot=path.pivot.slice(0,3);
  const center=add(add(pivot,base.velocity,t),direction,path.pivot[3]*travel);
  return {base,q,pivot,center,direction,ramp};
}

// The inverse of the last displayed frame drives the next pick and density ray.
export function frameAt(path,t) {
  if(!path) return {rotation:identity,shift:zero,velocity:zero,spin:zero,center:zero,epoch:0};
  const {base,q,pivot,center,direction,ramp}=transport(path,t);
  const shift=add(center,turn(q,add(base.shift,pivot,-1)));
  const velocity=add(base.velocity,direction,path.pivot[3]*ramp);
  return {rotation:compose(q,base.rotation),shift,velocity,spin:add(base.spin,path.spin,ramp),
          center,epoch:base.epoch+t};
}

// Aim at the predicted contact. Carry the luminous trajectory with the
// bore during recoil, then let an escaping star coast on its exit tangent.
// Never write the moving direction back into the impulse calculation.
export function emissionFrame(path,t,view) {
  const {q,pivot,center,ramp}=transport(path,Math.max(path.contact,Math.min(t,path.endTime)));
  const origin=add(center,turn(q,add(path.origin,pivot,-1)));
  const ray=turn(q,path.ray);
  const speed=1-ramp*(1-path.remaining/path.initial);
  return {origin:view ? turn(view,origin) : origin,ray:view ? turn(view,ray) : ray,speed};
}

export function startFrame(path,base) {
  // If the centroid moved, its inherited velocity includes the old spin.
  base.velocity=add(base.velocity,cross(base.spin,add(path.pivot.slice(0,3),base.center,-1)));
  path.base=base;
  if (base.epoch>0 || base.spin.some(v=>v!==0)) {
    // The chosen grain retains the previous hit's spin while the next
    // star is on its way. Aim the light at its position on arrival.
    const {q}=transport(path,path.contact);
    path.spin=turn(q,path.spin);
    path.arrivalFrame=emissionFrame(path,path.contact);
  }
}

export function frameUniforms(gl,u,path) {
  const base=path?.base;
  gl.uniform1f(u.rockEpoch,base ? base.epoch : -1);
  if(!base) return;
  gl.uniform1f(u.rockContact,path.contact);
  gl.uniform4fv(u.rockPivot,path.pivot);
  gl.uniform3fv(u.rockOmega,path.spin);
  gl.uniform4fv(u.restTurn,base.rotation);
  gl.uniform3fv(u.restShift,base.shift);
  gl.uniform3fv(u.restVelocity,base.velocity);
  gl.uniform3fv(u.restSpin,base.spin);
}

// Use two fixed banks irrespective of shot count. Only the small timing
// stream is read by the CPU, once per successful impact.
function bank(gl, count) {
  const buffers = [];
  try {
    for (const width of [4,3,4]) {
      const buffer = gl.createBuffer();
      if (!buffer) throw Error("Impact history unavailable.");
      buffers.push(buffer);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      const bytes = count * width * 4;
      gl.bufferData(gl.ARRAY_BUFFER, bytes, gl.DYNAMIC_COPY);
      if (gl.getBufferParameter(gl.ARRAY_BUFFER, gl.BUFFER_SIZE) !== bytes)
        throw Error("Impact history storage unavailable.");
    }
    return {buffers, array:null};
  } catch (error) {
    for (const buffer of buffers) gl.deleteBuffer(buffer);
    throw error;
  } finally { gl.bindBuffer(gl.ARRAY_BUFFER, null); }
}

// A different model needs new input bindings, but all models have the same
// number of grains. Keep the two sets of output buffers independent of the model.
function bindBody(gl, entry, streams) {
  entry.array = gl.createVertexArray();
  if (!entry.array) throw Error("Impact history unavailable.");
  gl.bindVertexArray(entry.array);
  const widths = [4,4,4,4,3,4];
  for (const [i,buffer] of [...streams,...entry.buffers].entries()) {
    gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
    gl.vertexAttribPointer(i,widths[i],gl.FLOAT,false,0,0);
    gl.enableVertexAttribArray(i);
  }
  gl.bindBuffer(gl.ARRAY_BUFFER,null);
  gl.bindVertexArray(null);
}

export class Impacts {
  constructor(count,skin) {
    this.count=count;
    this.skin=skin;
    this.banks=[];
    this.timing=new Float32Array(count*3);
  }

  reserve(gl) {
    for (let i=0;i<2;++i) this.banks[i] ??= bank(gl,this.count);
  }

  capture(gl,streams,array,feedback,first) {
    const index=first ? 0 : 1-this.index;
    const dest=this.banks[index]??=bank(gl,this.count);
    if (!dest.array) bindBody(gl,dest,streams);
    gl.bindVertexArray(first ? array : this.banks[this.index].array);
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK,feedback);
    dest.buffers.forEach((b,i)=>gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER,i,b));
    gl.enable(gl.RASTERIZER_DISCARD);
    gl.beginTransformFeedback(gl.POINTS);
    gl.drawArrays(gl.POINTS,0,this.count);
    gl.endTransformFeedback();
    gl.disable(gl.RASTERIZER_DISCARD);
    dest.buffers.forEach((_,i)=>gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER,i,null));
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK,null);
    this.index=index;
    this.array=dest.array;
    if(this.fence) gl.deleteSync(this.fence);
    this.fence=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
    this.fresh=true;
    this.destroyedAt=Infinity;
  }

  read(gl,block=false) {
    if(!this.fresh) return;
    if(this.fence) {
      if(!block && gl.clientWaitSync(this.fence,0,0)===gl.TIMEOUT_EXPIRED) return;
      gl.deleteSync(this.fence);
      this.fence=null;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER,this.banks[this.index].buffers[1]);
    gl.getBufferSubData(gl.ARRAY_BUFFER,0,this.timing);
    gl.bindBuffer(gl.ARRAY_BUFFER,null);
    this.fresh=false;
    let last=0;
    for(let i=0;i<this.timing.length;i+=3) {
      const t=this.timing[i];
      last=Math.max(last,t);
    }
    this.destroyedAt=last;
  }

  // Rebuild only the pickable portion, in material coordinates. Detached
  // sites cease contributing to mass and to the next star's deceleration.
  survivors(gl,samples,now,flight) {
    this.read(gl,true);
    if(now+flight>=this.destroyedAt) return null;
    const {balls,volume}=samples, {timing,skin,count}=this;
    const filtered=this.surface??=new Float32Array(4*count);
    // Forecast against the arrival time without writing into the original
    // catalogue. A later, faster shot may arrive before these sites release.
    const retained=this.remaining??=new Float32Array(volume.length);
    let used=0,stored=0;
    for(let j=0;j<count;++j) {
      const release=timing[j*3];
      const core=j>=skin;
      const i=4*(core ? j-skin : j);
      if(release>0 && release<=now+flight) continue;
      const src=core ? volume : balls;
      if(core) {
        retained[stored++]=src[i];
        retained[stored++]=src[i+1];
        retained[stored++]=src[i+2];
        retained[stored++]=src[i+3];
        if(timing[3*j+1]<=0 || timing[3*j+2]>now+flight) continue;
      }
      filtered[used++]=src[i];
      filtered[used++]=src[i+1];
      filtered[used++]=src[i+2];
      filtered[used++]=core ? timing[3*j+1] : src[i+3];
    }
    if(!used) return null;
    const surface=filtered.subarray(0,used), remaining=retained.subarray(0,stored);
    // A surviving sliver of skin can be smaller than the interior sampling
    // interval. Only its remaining grains can supply inertia at that point.
    const body=stored ? massProperties(remaining) : massProperties(surface,true);
    return {balls:surface,volume:remaining,body};
  }

  reset(gl) {
    if (this.fence) gl.deleteSync(this.fence);
    this.fence = this.array = null;
    this.fresh = false;
    for (const entry of this.banks) {
      if (entry.array) gl.deleteVertexArray(entry.array);
      entry.array = null;
    }
  }

  release(gl) {
    this.reset(gl);
    for (const entry of this.banks)
      for (const b of entry.buffers) gl.deleteBuffer(b);
    this.banks.length = 0;
  }
}
