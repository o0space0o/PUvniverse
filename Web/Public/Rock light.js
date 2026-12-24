import encounters from "./Shared/Encounters.js";

// Use the environment's actual meteor emission palette for the light
// falling on the rock. Only the point-draw program needs this illumination.
export const illumination = `
#define TRANSIT_FRAGMENT
#define saturate(v) clamp(v,0.0,1.0)
${encounters}
#undef saturate
#undef TRANSIT_FRAGMENT
uniform highp sampler2D incidentField;
uniform vec4 lightFootprint;
uniform vec4 headLight;
uniform vec4 glintLight;
uniform vec4 lightGrade;

vec3 reflectedStar(vec4 lamp, float material, vec3 point, vec3 n, vec3 v, float detached, float embedded) {
    vec3 delta = lamp.xyz-point;
    float r2 = dot(delta,delta);
    if (r2>6.25 || lamp.w<=0.) return vec3(0.);
    vec3 L = delta*inversesqrt(max(r2,.00001));
    float diffuse = max(dot(n,L),0.);
    // The local horizon shields the opposite hemisphere. Suspended dust
    // also scatters incident light into the camera on its unlit side.
    float limb = smoothstep(-.40,.08,dot(L,point));
    // Inside the channel illuminate the freshly exposed mineral and the
    // nearby spray, without backlighting the far side of the asteroid.
    float visibility = mix(limb*diffuse,.25+.75*diffuse,detached);
    float local = 1.-smoothstep(.0064,.0529,r2);
    visibility = mix(visibility,local*(.16+.84*diffuse),embedded);
    float specular = pow(max(0.,dot(reflect(-L,n),v)),18.);
    float flux = lamp.w*(1.-smoothstep(3.,6.25,r2))/(.056+r2);
    vec3 line = MeteorMaterial(material);
    return flux*visibility*(line+vec3(.11)+.53*specular*mix(line,vec3(1.),.36));
}

vec3 illuminate(RockVertex grain,vec3 mineral) {
    vec3 n=grain.lightNormal, v=grain.viewDir;
    vec3 p=grain.sphere.xyz;
    vec3 color=grain.tint.rgb;
    // The prefiltered light field already contains the current stars,
    // clouds and optics. Sample it in the direction of each facet, so
    // highlights track the environment as the asteroid turns or drifts.
    vec2 sampleAt=lightFootprint.xy+lightFootprint.zw*(.47*p.xy+1.32*n.xy);
    vec3 ambient=max(textureLod(incidentField,clamp(sampleAt,.0,1.),0.).rgb,vec3(0.));
    float rim=1.-clamp(dot(n,v),0.,1.);
    vec3 reflected=ambient/(ambient+.012);
    vec3 gain=(.17+.84*rim*rim)*reflected;
    float freeGrain=rockCanvas.y>1.5 ? 1. : 0.;
    if(headLight.w>0.) gain+=reflectedStar(headLight,lightGrade.x,p,n,v,freeGrain,lightGrade.w);
    if(glintLight.w>0.) gain+=reflectedStar(glintLight,lightGrade.y,p,n,v,freeGrain,0.);
    vec3 light=(.065+mineral)*gain;
    // Soft shoulder retains the fine mineral seams during the flash.
    return (color+light/(1.+.87*light))*lightGrade.z;
}
`;

export const reach = [1.12,1.29,1.20,1.18,1.20];

// Follow the exact on-screen travel segment in the local perspective lens.
// A broad source radius softens the inverse square law at the point of contact.
function direct(path,t,pose,scale) {
  if (!path || t<0) return null;
  const {contact,endTime,strength,through} = path;
  const {origin,ray,speed} = path.emissionFrame;
  const dt=t-contact;
  let power=.25*Math.sqrt(strength);
  if (dt<0 && path.source) {
    const ratio=-dt/contact;
    const dx=(path.source[0]*pose[14]-pose[0])*scale;
    const dy=(pose[1]-path.source[1]*pose[15])*scale;
    const z=origin[2]+Math.min(2.5,-dt*path.initial);
    const shrink=(4.8-z)/4.8, adjust=(4.8-z)/(4.8-origin[2]);
    return [dx*ratio*shrink+origin[0]*(1-ratio)*adjust,
            dy*ratio*shrink+origin[1]*(1-ratio)*adjust,z,power];
  }
  const distance=path.position;
  if (t>=endTime && (!through || distance-path.exit>3)) return null;
  power*=speed;
  return [...origin.map((v,i)=>v+distance*ray[i]),power];
}

// A near miss sweeps light over the facing ridges without depositing
// impact energy. Mirror the miss flight in GameLight, including its exit.
function nearby(play,pose,scale) {
  const width=pose[14],height=pose[15];
  let nearest=6.25, lamp=null;
  for(let i=0;i<play.traces.length;i+=4) {
    const t=play.traces[i+2];
    if(!t) continue;
    const startX=play.origins[i]*width,startY=play.origins[i+1]*height;
    const dx=play.traces[i]*width-startX,dy=play.traces[i+1]*height-startY;
    const duration=play.origins[i+3];
    const chord=Math.hypot(dx,dy), speed=chord/duration;
    const coast=Math.max(0,t-duration)/(.82-duration);
    const travel=speed*t+coast*coast*Math.max(0,1.16*Math.hypot(width,height)-.82*speed);
    const along=chord>.0001 ? dx/chord : (startX<width*.5 ? 1 : -1);
    const across=chord>.0001 ? dy/chord : 0;
    const x=(startX+along*travel-pose[0])*scale*.75;
    const y=(pose[1]-startY-across*travel)*scale*.75;
    const d=x*x+y*y;
    if(d<nearest) {
      nearest=d;
      lamp=[x,y,1.2,.22*Math.sqrt(play.origins[i+2]),play.traces[i+3]];
    }
  }
  return lamp;
}

export function lights(gl,u,pose,path,time,play,targets,exposure,pixelRatio) {
  const scale=reach[pose[3]]/pose[2];
  const lamp=direct(path,time,pose,scale);
  const pass=play && nearby(play,pose,scale);
  gl.activeTexture(gl.TEXTURE7);
  gl.bindTexture(gl.TEXTURE_2D,targets.up[3].texture);
  gl.uniform1i(u.incidentField,7);
  const width=targets.width/pixelRatio;
  const height=targets.height/pixelRatio;
  gl.uniform4f(u.lightFootprint,pose[0]/width,1-pose[1]/height,pose[2]/width,pose[2]/height);
  gl.uniform4f(u.headLight,...(lamp ?? [0,0,0,0]));
  if (pass) gl.uniform4f(u.glintLight,pass[0],pass[1],pass[2],pass[3]);
  else gl.uniform4f(u.glintLight,0,0,0,0);
  gl.uniform4f(u.lightGrade,pose[17]??.63,pass?.[4]??0,Math.pow(2,.39*(exposure-.65)),
    path && time>=path.contact && time<path.endTime ? 1 : 0);
}
