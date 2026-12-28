// Fly each rock on a straight world-space path. Match the stereographic
// camera used by the stars and clouds, including across the 90° boundary.
const wakeRadius = 2.4;
const turn = 2 * Math.PI;
const dot = (a,b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];

// At launch the projected center along one axis is (a*t + b) /
// (1 + sqrt(t*t + c)). Solve for the trailing edge just outside the
// viewport, leaving the rock to enter with its actual orbital velocity.
function crossing(a,b,c,edge,radius) {
  const d = a*a-edge*edge;
  if (d <= 0) return Infinity;
  const h = edge+radius-Math.sign(a)*b;
  return (Math.abs(a)*h + edge*Math.sqrt(h*h+c*d))/d;
}

export class Passage {
  constructor() {
    this.bag = [];
    this.relative = [0,0,0];
    this.id = 0;
    this.restart();
  }

  restart() {
    this.pass = null;
    this.gap = 0;
  }

  strike() {
    // Keep the frame used by the collision solver. The body and its
    // detached grains continue to share the original orbital velocity.
    if (this.pass) this.pass.struck = true;
  }

  nextModel() {
    if (!this.bag.length) {
      this.bag.push(0,1,2,3,4);
      for (let i=4; i>0; --i) {
        const j = Math.floor(Math.random()*(i+1));
        [this.bag[i],this.bag[j]] = [this.bag[j],this.bag[i]];
      }
      if (this.bag[4] === this.lastModel) {
        const j = Math.floor(Math.random()*4);
        [this.bag[4],this.bag[j]] = [this.bag[j],this.bag[4]];
      }
    }
    return this.lastModel = this.bag.pop();
  }

  launch(camera, lens, aspect, scale) {
    // Plan the pass once at launch. Reserve time beyond the visible
    // crossing for the wake to leave the field.
    const short = Math.min(1,aspect);
    const duration = 24+4*Math.random();
    // Aiming holds the heading. Integrate the current thrust analytically,
    // without advancing a second camera or starting a free-flight turn.
    const drift = camera.meanVelocity(duration);
    const cruise = Math.hypot(...drift);
    const range = 810+790*Math.random()+7.5*cruise+14*Math.max(0,cruise-20);
    const size = (.48+.096*Math.random())*lens*short;
    const extent = size*scale+.01*lens;
    const clearance = extent*(wakeRadius+.28);
    const position = [], velocity = [];
    const angle = Math.random()*turn;
    // Only use paths that cross the field, including on very wide lenses.
    let a = Math.cos(angle), b = Math.sin(angle);
    if (Math.max(Math.abs(a)/aspect,Math.abs(b)) < lens/.66) {
      const axis = aspect > 1 ? Math.PI/2 : 0;
      const tilt = axis + (Math.random()<.5 ? Math.PI : 0)
                 + (2*Math.random()-1)*Math.acos(lens*short/.66);
      a = Math.cos(tilt); b = Math.sin(tilt);
    }
    const offset = (Math.random()-.5)*1.5*lens*short;
    const c = 1+offset*offset;
    const start = Math.min(crossing(-a,-b*offset,c,lens*aspect,extent),
                           crossing(-b, a*offset,c,lens,extent));
    const end = Math.min(crossing(a,-b*offset,c,lens*aspect,clearance),
                         crossing(b, a*offset,c,lens,clearance));
    for (let i=0; i<3; i++) {
      position[i] = camera.position[i]+range*(camera.forward[i]
        -camera.right[i]*(start*a+offset*b)-camera.up[i]*(start*b-offset*a));
      velocity[i] = drift[i] + range*(start+end)*(camera.right[i]*a+camera.up[i]*b)/duration;
    }
    const spin = () => (Math.random()<.5 ? -1 : 1)*(.11+.18*Math.random());
    this.pass = {
      id:++this.id, model:this.nextModel(), position, velocity, size:size*range,
      yaw:turn*Math.random(), pitch:turn*Math.random(), yawRate:spin(), pitchRate:spin()*.71,
      struck:false, seen:false, outside:0
    };
  }

  // Debris can outlive its parent. Keep projecting its original orbit
  // with the same camera while the next rock enters the field.
  project(p,dt,camera,fov,width,height,scale) {
    const lens = Math.tan(fov*Math.PI/720);
    const rel = this.relative;
    for (let i=0; i<3; i++) {
      p.position[i] += dt*p.velocity[i];
      rel[i] = p.position[i]-camera.position[i];
    }
    p.distance = Math.hypot(...rel);
    const depth = p.distance + dot(rel,camera.forward);
    const pixels = .5*height/lens;
    const pole = depth <= .00001*p.distance;
    p.x = pole ? -width : .5*width + pixels*dot(rel,camera.right)/depth;
    p.y = pole ? -height : .5*height - pixels*dot(rel,camera.up)/depth;
    // Roll off angular growth smoothly when boosting across the orbit.
    const raw = pixels*p.size*scale/Math.max(depth,.45*p.distance,.00001);
    const excess = Math.max(0,raw/height-.22);
    p.radius = excess ? height*(.22+.08*excess/(.08+excess)) : raw;
    p.pole = pole;
  }

  // Supply elapsed seconds, the camera, vertical FOV in degrees and the
  // same CSS viewport used for aiming. The returned object is reused.
  update(dt,camera,fov,width,height,pace=1,scale=1) {
    if (!(width>0 && height>0)) return null;
    if (!this.pass) {
      const lens = Math.tan(fov*Math.PI/720);
      this.gap -= dt;
      if (this.gap>0) return null;
      this.launch(camera,lens,width/height,scale);
      dt = 0;
    }
    const p = this.pass;
    if (!p.struck) {
      p.yaw += p.yawRate*dt*pace;
      p.pitch += p.pitchRate*dt*pace;
    }
    this.project(p,dt,camera,fov,width,height,scale);
    const pole = p.pole;
    const clearance = Math.hypot(Math.max(-p.x,p.x-width,0),Math.max(-p.y,p.y-height,0));
    p.visible = !pole && clearance<=p.radius;
    p.seen ||= p.visible;
    p.outside = p.visible ? 0 : p.outside+dt;

    // Never clear an onscreen body on a timer. Allow an extra wake behind
    // a strike, and tolerate short camera turns before recycling the pass.
    const margin = (p.struck ? wakeRadius : 1.15)*p.radius;
    const grace = p.struck ? 1.8 : p.seen ? .3 : 1.9;
    if ((p.outside>grace && (clearance>margin || pole)) || p.radius<.4) {
      this.pass = null;
      this.gap = p.seen ? .16+.22*Math.random() : 0;
      return null;
    }
    return p;
  }
}
