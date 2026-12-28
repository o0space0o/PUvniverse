// Game distances and energy are dimensionless. Integrate the flight once
// per shot. Both the star and each grain then evaluate that same clock,
// independently of frame rate, playback speed and the order of the draws.
export const intervals = 128;
const resistance = [1, 1.42, .78, .93, 1.11];
// The inspection shot has a reference travel time. Live stars vary
// around it without ever changing the clock of previously released dust.
export const approachTime = power => Math.min(.435,Math.max(.235,.30/Math.pow(power,.31)));

// Integrate only the volume samples. The visible skin is already part
// of that mass. Cache the symmetric inertia tensor in specimen space.
export function massProperties(volume, shell=false) {
  let mass=0, x=0, y=0, z=0, self=0;
  let xx=0, yy=0, zz=0, xy=0, xz=0, yz=0;
  for (let j=0; j<volume.length; j+=4) {
    const a=volume[j], b=volume[j+1], c=volume[j+2], w=volume[j+3];
    const m=shell ? (4*Math.PI/3)*w*w*w : w;
    // The last few sites have finite radii. Point masses alone would
    // give a single chip a singular inertia tensor about its centroid.
    if (shell || volume.length<=16) {
      const r=shell ? w : Math.cbrt(m*3/(4*Math.PI));
      self+=.4*m*r*r;
    }
    mass+=m;
    x+=m*a; y+=m*b; z+=m*c;
    xx+=m*a*a; yy+=m*b*b; zz+=m*c*c;
    xy+=m*a*b; xz+=m*a*c; yz+=m*b*c;
  }
  x/=mass; y/=mass; z/=mass;
  // Translate second moments to the centroid before forming I.
  xx-=mass*x*x; yy-=mass*y*y; zz-=mass*z*z;
  const a=yy+zz+self, b=xx+zz+self, c=xx+yy+self;
  const d=mass*x*y-xy, e=mass*x*z-xz, f=mass*y*z-yz;
  const det=a*(b*c-f*f)+d*(f*e-c*d)+e*(d*f-b*e);
  if (!(mass>0 && det>0)) throw Error("Invalid asteroid mass distribution.");
  return {mass, center:[x,y,z], inverse:[
    b*c-f*f, a*c-e*e, a*b-d*d, e*f-c*d, d*f-b*e, d*e-a*f
  ].map(v=>v/det)};
}

// Use the star's loss of momentum along its chord, in game units.
// Torque is independent of which point on the line supplies the arm.
export function recoil(body, origin, ray, path) {
  // Projectile mass in the same game units as the integrated rock.
  const impulse=.028*(path.initial-path.remaining);
  const [x,y,z]=origin.map((v,i)=>v-body.center[i]);
  const [u,v,w]=ray;
  const lx=impulse*(y*w-z*v), ly=impulse*(z*u-x*w), lz=impulse*(x*v-y*u);
  const [a,b,c,d,e,f]=body.inverse;
  return {speed:impulse/body.mass, spin:[
    a*lx+d*ly+e*lz, d*lx+b*ly+f*lz, e*lx+f*ly+c*lz
  ]};
}

export function resolveImpact(hit, volume, inverse, model, strength, point=inverse) {
  const { entry, exit:far, ray, origin, contact=.30 } = hit;
  const length = far - entry;
  const [dx,dy,dz] = inverse(ray);
  const [ox,oy,oz] = point(origin);
  const step = length / intervals;
  const radius = .084, width = Math.min(.062, length*.33);
  const density = new Float64Array(intervals);

  // The compact radial and longitudinal kernels each integrate to one.
  // W is the volume represented by this grain, weighted by mineral density.
  // Only sites in the small neighborhood of the flight line contribute.
  const norm = 3 / (Math.PI*radius*radius) * (15/16) / width;
  for (let j=0; j<volume.length; j+=4) {
    const x=volume[j]-ox, y=volume[j+1]-oy, z=volume[j+2]-oz;
    const s=x*dx+y*dy+z*dz;
    const side=1-(x*x+y*y+z*z-s*s)/(radius*radius);
    const depth=s-entry;
    if (side<=0 || depth < -width || depth > length+width) continue;
    const weight=norm*volume[j+3]*side*side;
    const last=Math.min(intervals-1,Math.floor((depth+width)/step-.5));
    for (let i=Math.max(0,Math.ceil((depth-width)/step-.5)); i<=last; ++i) {
      const q=((i+.5)*step-depth)/width;
      density[i] += weight*(1-q*q)*(1-q*q);
    }
  }

  // Store arrival time, speed, loss of squared speed per unit distance
  // and local density. Integrate partial final intervals exactly. In an
  // empty stretch between two ridges the star coasts without losing energy.
  const clock = new Float32Array(4*intervals);
  const initial = 5.4 * Math.sqrt(strength);
  const cost = .545 * resistance[model];
  let energy=strength, speed=initial, time=contact, depth=0, stop=intervals;
  for (let i=0; i<intervals; ++i) {
    // A thin surviving surface can lie between the volume samples.
    // Count its two contact skins without filling an excavated cavity.
    const skin = hit.remnant && Math.min(i+.5,intervals-i-.5)*step<.018;
    const rho = Math.min(1.7,Math.max(density[i],skin ? 1 : 0));
    const loss = cost*rho;
    const j = i*4;
    clock[j]=time; clock[j+1]=speed; clock[j+2]=5.4*5.4*loss; clock[j+3]=rho;
    const spent = Math.min(energy,step*loss);
    const distance = spent===energy ? energy/loss : step;
    energy -= spent;
    const next = 5.4*Math.sqrt(energy);
    time += 2*distance/(speed+next);
    speed = next;
    depth = i*step+distance;
    if (!energy) { stop=i; break; }
  }
  const through = stop===intervals;
  const exit = through ? far : entry+depth;
  // Coupling is weaker on a skim, even at full launch power. The body
  // absorbs only the energy actually spent up to the stopping point.
  const deposited=strength-energy;
  const coupling = (.80+.20*strength)/Math.sqrt(resistance[model]);
  const power = Math.min(1.35, Math.max(hit.remnant ? .022 : 0,
    coupling*(deposited*1.22+.12*Math.min(strength,depth))));
  const loss=initial-speed;
  const kickCenter=contact+(loss>1e-6 ? Math.max(0,Math.min(time-contact,
    (depth-speed*(time-contact))/loss)) : 0);
  return {...hit, contact, strength, far, exit, power, through, stop, step, clock, kickCenter,
          initial, remaining:speed, endTime:time};
}

export function starPosition(path, t) {
  const {entry,exit,initial,remaining,endTime,clock,step,contact} = path;
  if (t<=contact) return entry+(t-contact)*initial;
  if (t>=endTime) return exit+(t-endTime)*remaining;
  const j=intervalAt(path,t), dt=t-clock[j];
  return Math.min(exit, entry+(j/4)*step+dt*(clock[j+1]-.25*clock[j+2]*dt));
}

function intervalAt({stop,clock},t) {
  let lo=0,hi=Math.min(intervals-1,stop);
  while (lo<hi) {
    const k=(lo+hi+1)>>1;
    if (clock[k*4] <= t) lo=k;
    else hi=k-1;
  }
  return lo*4;
}

// The normalized impulse is the fraction of the final speed loss so far.
// Integrating it gives (initial speed * elapsed - distance traveled) / loss.
// After exit the body coasts. An empty gap adds no spin or acceleration.
export function impulseAt(path,t) {
  const {contact,endTime,initial,remaining,clock,step,kickCenter}=path;
  const lost=initial-remaining;
  if(t<=contact || lost<=1e-6) return [0,0];
  if(t>=endTime) return [1,t-kickCenter];
  const j=intervalAt(path,t), dt=t-clock[j];
  const speed=clock[j+1]-.5*clock[j+2]*dt;
  const distance=(j/4)*step+.5*dt*(clock[j+1]+speed);
  return [Math.max(0,Math.min(1,(initial-speed)/lost)),
          Math.max(0,(initial*(t-contact)-distance)/lost)];
}
