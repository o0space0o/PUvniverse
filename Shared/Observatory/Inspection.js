// Compose the observer's Rx(pitch) Ry(yaw) with the inverse of the
// frozen launch orientation. The same transform moves the rock, the
// released grains and the light. The collision itself stays untouched.
export function orbit(yaw,pitch,viewYaw,viewPitch) {
  const x = .5*(viewPitch-pitch), y = .5*(viewYaw-yaw), sum = .5*(viewPitch+pitch);
  return [Math.sin(x)*Math.cos(y),Math.cos(sum)*Math.sin(y),
          Math.sin(sum)*Math.sin(y),Math.cos(x)*Math.cos(y)];
}

// Measure the moving particles in the inspector. Live flight never rewinds.
export const coverageVertex = `#version 300 es
void main(){
    vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
    gl_Position=vec4(2.*p-1.,0.,1.);
}`;
export const coverageFragment = `#version 300 es
precision highp float;
uniform highp sampler2D grains;
uniform vec3 projection; // Origin and displayed rock radius, in physical pixels
out vec4 color;
void main() {
    // Stratified golden-angle samples across the visible burst. Ignore
    // isolated glints and weight the bright, dense part of the plume.
    vec2 size=vec2(textureSize(grains,0));
    vec2 ray=vec2(1.,0.);
    float inner=0., outer=0., samples=0.;
    for(int i=0;i<640;i++) {
        float r2=(float(i)+.5)*(9./640.);
        ray=mat2(-.737369,.67549,-.67549,-.737369)*ray;
        vec2 uv=(projection.xy+ray*sqrt(r2)*projection.z)/size;
        if(any(lessThan(uv,vec2(0.))) || any(greaterThanEqual(uv,vec2(1.)))) continue;
        vec4 c=textureLod(grains,uv,0.);
        float weight=smoothstep(.008,.11,max(dot(c.rgb,vec3(.27,.58,.15)),.24*c.a));
        if (r2<1.96) { inner+=weight; samples+=1.; }
        else outer+=weight;
    }
    // A narrow plume can disperse without reaching the outer ring.
    // For a large burst, wait until the main mass has passed that ring.
    if (inner<.035*samples || outer>2.65*inner) discard;
    color=vec4(0.);
}`;

// At most one asynchronous visibility query is in flight. Two consecutive
// dispersed samples are required, and camera and layout changes cancel them.
export class Coverage {
  reset(gl) {
    if (this.query) gl.deleteQuery(this.query);
    this.query=null;
    this.empty=false;
    this.next=0;
  }

  check(gl,empty,program,field,time,pose,scale) {
    if (this.query) {
      if (!gl.getQueryParameter(this.query,gl.QUERY_RESULT_AVAILABLE)) return false;
      const visible=gl.getQueryParameter(this.query,gl.QUERY_RESULT);
      gl.deleteQuery(this.query);
      this.query=null;
      if (!visible && this.empty) {
        this.empty=false;
        return true;
      }
      this.empty=!visible;
    }
    if (time<this.next) return false;
    this.next=time+.18;
    const {width,height,texture}=field;
    if (!width || !height) return false;
    const {object,uniform}=program;
    this.query=gl.createQuery();
    if (!this.query) throw Error("Inspection visibility check unavailable.");
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    gl.viewport(0,0,1,1);
    gl.useProgram(object);
    gl.bindVertexArray(empty);
    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(gl.TEXTURE_2D,texture);
    gl.uniform1i(uniform.grains,5);
    gl.uniform3f(uniform.projection,pose[0]*scale,height-pose[1]*scale,pose[2]*scale);
    gl.colorMask(false,false,false,false);
    gl.beginQuery(gl.ANY_SAMPLES_PASSED,this.query);
    gl.drawArrays(gl.TRIANGLES,0,3);
    gl.endQuery(gl.ANY_SAMPLES_PASSED);
    gl.colorMask(true,true,true,true);
    return false;
  }
}
