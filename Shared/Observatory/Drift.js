import rock from "./Shared/Asteroid.js";

// Capture just the last frame of each live pass. Each visible free grain
// keeps its trajectory, mineral color and original spin frame in 24 bytes.
const stride=6;
const bytes=stride*Uint32Array.BYTES_PER_ELEMENT;
const header=`#version 300 es
precision highp float;
precision highp int;
uniform vec4 rockView, rockSpin, rockCanvas;
`;
export const coastVertex = header + "#define ROCK_COAST\n" + rock + `
layout(location=0) in uvec4 sampleData;
layout(location=1) in uvec2 spinFrame;
uniform vec4 orbit;
uniform vec2 viewport;
uniform bool chipPass;
out vec4 tint;
flat out vec3 shape, normal, edge;
void main(){
    gl_Position=vec4(3,3,0,1);
    gl_PointSize=1.;
    if(sampleData.y==0u) return;
    vec2 zp=unpackHalf2x16(sampleData.y);
    if (chipPass && !RockChip(zp.y)) return;
    vec3 pos=vec3(unpackHalf2x16(sampleData.x),zp.x);
    vec3 speed=vec3(unpackHalf2x16(sampleData.z),unpackHalf2x16(sampleData.w&65535u).x);
    pos+=speed*orbit.w;
    if(pos.z>=4.77) return;
    float scale=orbit.z*4.8/(4.8-pos.z);
    vec2 pixel=orbit.xy+scale*pos.xy;
    gl_Position=vec4(2.*pixel/viewport-1.,0.,1.);
    float diameter=GrainDiameter(2.*scale*abs(zp.y),zp.y);
    shape=vec3(pos.z,zp.y,diameter);
    normal=vec3(0,0,1);
    edge=vec3(0.);
    if(zp.y>0.) {
        vec4 basis=vec4((spinFrame.xxxx>>uvec4(0,8,16,24))&255u)/255.;
        normal=normalize(basis.xyz*2.-1.);
        vec2 spin=unpackHalf2x16(spinFrame.y);
        RockTumble(speed,length(speed),basis.w,abs(zp.y),spin.y+orbit.w,spin.x,normal,edge);
    }
    gl_PointSize=max(1.7,diameter);
    float coverage=diameter/gl_PointSize;
    uvec3 c=(sampleData.www>>uvec3(16,21,26))&31u;
    tint=vec4(vec3(c)/31.,coverage*coverage*(zp.y<0. ? .34 : 1.));
}`;

export const coastFragment = header + "#define ROCK_PIXEL\n" + rock + `
in vec4 tint;
flat in vec3 shape, normal, edge;
layout(location=0) out vec4 color;
layout(location=1) out vec4 nearGrain;
void main(){
    vec2 local=vec2(gl_PointCoord.x,1.-gl_PointCoord.y)*2.-1.;
    float z=shape.x;
    if (RockChip(shape.y) && shape.z>2.) {
        z+=shape.y*ChipSurface(tint,local,normal,edge,shape.z,color);
        if (chipPass && color.a<.999) discard;
    } else {
        if (chipPass) discard;
        RockPixel(tint,local,vec3(0.),normal,vec3(0.,0.,1.),shape.y<0. ? 1. : 0.,color);
    }
    if(color.a<.004) discard;
    gl_FragDepth=GrainDepth(z);
    nearGrain=vec4(color.a*smoothstep(.35,1.2,z),0.,0.,color.a);
}`;

export class Drift {
  constructor(gl,count) {
    this.count=count;
    this.staging=gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER,this.staging);
    gl.bufferData(gl.ARRAY_BUFFER,count*bytes,gl.STREAM_READ);
    if(gl.getBufferParameter(gl.ARRAY_BUFFER,gl.BUFFER_SIZE)!==count*bytes)
      throw Error("Particle wake storage unavailable.");
    gl.bindBuffer(gl.ARRAY_BUFFER,null);
    this.packets=[];
  }

  begin(gl,feedback) {
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK,feedback);
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER,0,this.staging);
    gl.beginTransformFeedback(gl.POINTS);
  }

  finish(gl,play,orbit) {
    gl.endTransformFeedback();
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER,0,null);
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK,null);
    const packet={orbit,age:0,buffer:this.staging,count:this.count,
      fence:gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0)};
    this.packets.push(packet);
    play.clouds.push(packet);
  }

  // Read once, after the GPU signals completion. Keep only the points
  // actually seen by the camera. Most of a retiring cloud is offscreen.
  compact(gl,packet) {
    if(gl.clientWaitSync(packet.fence,0,0)===gl.TIMEOUT_EXPIRED) return;
    gl.deleteSync(packet.fence);
    packet.fence=null;
    const data=this.records??=new Uint32Array(stride*this.count);
    gl.bindBuffer(gl.ARRAY_BUFFER,this.staging);
    gl.getBufferSubData(gl.ARRAY_BUFFER,0,data);
    let next=0;
    for(let i=0;i<data.length;i+=stride) if(data[i+1]) {
      for(let j=0;j<stride;j++) data[next++]=data[i+j];
    }
    packet.count=next/stride;
    if(!next) return;
    packet.buffer=gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER,packet.buffer);
    gl.bufferData(gl.ARRAY_BUFFER,data,gl.STATIC_DRAW,0,next);
  }

  draw(gl,play,program,reach,width,height) {
    const {object,uniform}=program;
    gl.useProgram(object);
    gl.uniform2f(uniform.viewport,width,height);
    this.vao??=gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    gl.enableVertexAttribArray(0);
    gl.enableVertexAttribArray(1);
    for(let i=this.packets.length-1;i>=0;i--) {
      const packet=this.packets[i], orbit=packet.orbit;
      const active=play.clouds.indexOf(packet);
      if(packet.fence) this.compact(gl,packet);
      if(packet.query && gl.getQueryParameter(packet.query,gl.QUERY_RESULT_AVAILABLE)) {
        if(!gl.getQueryParameter(packet.query,gl.QUERY_RESULT)) packet.count=0;
        gl.deleteQuery(packet.query);
        packet.query=null;
      }
      if(!packet.count || active===-1) {
        this.drop(gl,packet);
        this.packets.splice(i,1);
        if(active>=0) play.clouds.splice(active,1);
        continue;
      }
      gl.bindBuffer(gl.ARRAY_BUFFER,packet.buffer);
      gl.vertexAttribIPointer(0,4,gl.UNSIGNED_INT,bytes,0);
      gl.vertexAttribIPointer(1,2,gl.UNSIGNED_INT,bytes,16);
      gl.uniform4f(uniform.orbit,orbit.x*width/play.main.clientWidth,
        height-orbit.y*height/play.main.clientHeight,
        orbit.radius*width/(reach[orbit.model]*play.main.clientWidth),packet.age);
      const check=!packet.query && packet.age>=(packet.check??0);
      if(check) {
        packet.query=gl.createQuery();
        gl.beginQuery(gl.ANY_SAMPLES_PASSED,packet.query);
        packet.check=packet.age+.6;
      }
      gl.depthMask(true);
      gl.uniform1i(uniform.chipPass,1);
      gl.drawArrays(gl.POINTS,0,packet.count);
      gl.depthMask(false);
      gl.uniform1i(uniform.chipPass,0);
      gl.drawArrays(gl.POINTS,0,packet.count);
      if(check) gl.endQuery(gl.ANY_SAMPLES_PASSED);
    }
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER,null);
  }

  drop(gl,packet) {
    if(packet.fence) gl.deleteSync(packet.fence);
    if(packet.query) gl.deleteQuery(packet.query);
    if(packet.buffer!==this.staging) gl.deleteBuffer(packet.buffer);
  }

  release(gl) {
    for(const packet of this.packets) this.drop(gl,packet);
    if(this.vao) gl.deleteVertexArray(this.vao);
    gl.deleteBuffer(this.staging);
  }
}
