import { reach } from "./Rock light.js";

export const previewEnd = 4.7; // Simulation seconds on the reversible inspection timeline.

// Integrate a smooth velocity curve, in seconds at the selected Impact
// speed. The approach remains at 1x up to the last 46 ms before contact.
// The brief 1/8-speed exposure resolves individual particle releases.
const minimum = .125;
const braking = .082;
const hold = .48;
const recovery = .98;
const curve = t => t*t*t*(1-.5*t); // Integral of smoothstep(0,1,t).

export class ImpactClock {
  start(contact) {
    this.contact = contact;
    this.elapsed = 0;
    this.reached = false;
  }

  advance(step) {
    this.elapsed += step;
    const start = this.contact - braking*(1+minimum)*.5;
    const approach = this.elapsed-start;
    if (approach <= 0) return this.elapsed;
    if (approach < braking)
      return start + approach - (1-minimum)*braking*curve(approach/braking);
    // Anchor the slow exposure to the frame that actually shows contact.
    // Carrying fractional frames forward can skip the crest at low FPS.
    if (!this.reached) {
      this.reached = true;
      this.elapsed = start+braking;
      return this.contact;
    }
    const age = approach-braking;
    const ramp = Math.max(0,age-hold);
    const accelerated = recovery*curve(Math.min(1,ramp/recovery))+Math.max(0,ramp-recovery);
    return this.contact + age*minimum + (1-minimum)*accelerated;
  }
}

// Only the optical sample moves. Neither mouse rays nor the flight camera
// inherit the impulse. Re-evaluating the same frame keeps pause deterministic.
export function impactLens(gl,u,path,time,pose,scale) {
  const age = path ? time-Math.fround(path.contact) : -1;
  if (age<=0 || !(path.power>0) || (age>=.54 && (!path.through || time<path.endTime || time>path.endTime+.14))) {
    gl.uniform4f(u.impactLens,0,0,0,0);
    return;
  }
  const {origin,ray} = path.emissionFrame;
  const depth = 4.8-origin[2];
  const unit = pose[2]*scale/reach[pose[3]]*4.8/Math.max(.1,depth-ray[2]*path.entry);
  const x = pose[0]*scale+unit*(origin[0]+ray[0]*path.entry);
  const y = pose[1]*scale-unit*(origin[1]+ray[1]*path.entry);
  const dx = ray[0]*depth+origin[0]*ray[2], dy = -ray[1]*depth-origin[1]*ray[2];
  const angle = Math.atan2(dy,dx);
  const c = Math.cos(angle), s = Math.sin(angle);
  const energy = Math.min(1,Math.sqrt(path.power*1.35));
  const strength = scale*energy*(pose[11]<0 ? 1 : .55);
  const kick = Math.exp(-32*age);
  const exit = path.through ? Math.max(0,time-path.endTime) : 0;
  const split = Math.exp(-36*exit)*Math.sin(94*exit);
  const along = 4.1*kick*Math.sin(202*age)+1.4*split;
  const across = 1.65*kick*Math.sin(137*age);
  const focal = energy*.009*kick*(1-Math.cos(128*age));
  const radius = unit*age*5.2;
  const ripple = 7.5*strength*Math.min(1,age*62)*Math.exp(-5.4*age)*Math.max(0,Math.min(1,(.54-age)*12));
  gl.uniform4f(u.impactLens,strength*(along*c-across*s),strength*(along*s+across*c),focal,ripple);
  gl.uniform4f(u.shockCenter,x,y,radius,1/Math.max(3*scale,.087*unit+.047*radius));
}
