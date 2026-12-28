import { ImpactClock } from "./Impact timing.js";
import { approachTime } from "./Fracture.js";
import { Passage } from "./Passage.js";

// One passing body, one collision clock. The inspector owns a separate
// snapshot, so leaving a game never destroys a paused experiment.
export class Play {
  constructor(main, deck, invalidate, end) {
    this.deck = deck;
    this.main = main;
    this.invalidate = invalidate;
    this.hud = main.querySelector("#game-flight");
    this.score = main.querySelector("#game-score");
    this.hint = main.querySelector("#game-hint");
    this.hold = main.querySelector("#game-pause");
    this.hold.onclick = () => this.pause();
    main.querySelector("#game-end").onclick = end;
    this.pass = new Passage();
    this.clock = new ImpactClock();
    this.pose = new Float32Array(19);
    this.pose[6] = 1;
    this.pose[11] = -1; // Free flight. No inspection frame or contrast veil.
    this.pose[16] = deck.starPower;
    this.aim = new Float32Array([.5,.5,1,0]);
    this.traces = new Float32Array(12);
    this.origins = new Float32Array(12);
    this.hue = Math.random();
    this.prepareStar();
    this.clouds = [];
    this.hits = this.shots = this.slot = 0;
    this.cooldown = this.confirm = 0;
    this.paused = false;
    this.hud.hidden = this.hint.hidden = false;
    this.hint.textContent = "Edge pulse shows launch side · Click to shoot · Drag to look";
    this.hold.title = "Pause game (P)";
    this.hold.firstElementChild.textContent = "Pause";
    this.scoreboard();
    this.reset();
  }

  close() {
    this.hold.onclick = null;
    this.hud.hidden = true;
    this.clouds.length = 0;
  }

  scoreboard() {
    this.score.textContent = "Hits " + this.hits + "  ·  Shots " + this.shots;
    this.invalidate();
  }

  reset() {
    this.pass.restart();
    this.departing = null;
    this.clouds.length = 0;
    this.traces.fill(0);
    this.pending = null;
    this.id = undefined;
    this.contact = this.destroyed = false;
    this.contactEnd = this.arrival = 0;
    this.pickRadius = 1;
    this.hint.hidden = this.shots>0;
    this.pose[2] = 0;
    this.pose[7] = -1;
    this.aim[3] = 0;
    this.cooldown = this.confirm = 0;
  }

  pause() {
    this.paused = !this.paused;
    this.hud.hidden = false;
    const label = this.paused ? "Resume" : "Pause";
    this.hold.firstElementChild.textContent = label;
    this.hold.title = label + " game (P)";
    this.focus();
    this.invalidate();
  }

  focus() {
    this.main.focus({preventScroll:true});
  }

  point(x,y) {
    this.aim[0] = Math.max(0,Math.min(1,x));
    this.aim[1] = Math.max(0,Math.min(1,y));
    this.aim[2] = this.confirm>0 ? 2 : 1;
  }

  prepareStar() {
    // Roll once, before the cue is drawn. The shot keeps the same material,
    // power and launch coordinates through pointer motion and pause.
    this.hue = (this.hue+.32+.15*Math.random()) % 1;
    const spread = .66+.56*Math.random()+(Math.random()<.14 ? .29 : 0);
    const power = Math.max(.18,Math.min(1.75,this.deck.starPower*spread));
    const inset = Math.min(.055,26/Math.max(1,this.main.clientWidth));
    this.source = new Float32Array([Math.random()<.5 ? inset : 1-inset,
      .20+.60*Math.random(),this.hue,power]);
  }

  get ready() {
    return !this.pending && !this.contact && !this.cooldown &&
      (this.pose[7]<0 || this.pose[7]>=Math.max(this.contactEnd+.04,this.arrival+.24));
  }

  fire() {
    if (this.paused || !this.ready || !this.aim[2]) return;
    const s = this.pose;
    const x = this.aim[0], y = this.aim[1];
    const source = this.source;
    const shot = {x,y,source,power:source[3]};
    this.shots++;
    this.prepareStar();
    this.scoreboard();
    this.hint.hidden = true;
    this.cooldown = this.interval = Math.max(.38,approachTime(shot.power)+.04);
    // Keep the displayed pose intact until the ray test succeeds. A
    // miss through a crater must not rewind the previous shock wave.
    if (s[2]>0 && this.pass.pass && !this.destroyed) {
      const dx = (x*s[14]-s[0])/s[2], dy = (s[1]-y*s[15])/s[2];
      if (Math.max(Math.abs(dx),Math.abs(dy)) <= this.pickRadius) {
        // World angular velocity of Rx(pitch) * Ry(yaw) at this instant.
        // Transfer it once to the solver, whose clock follows Impact speed.
        const {pitchRate,yawRate} = this.pass.pass;
        const pace = this.deck.rotating ? this.deck.rotationSpeed/this.deck.impactSpeed : 0;
        const spin = [pitchRate*pace,Math.cos(s[5])*yawRate*pace,Math.sin(s[5])*yawRate*pace];
        this.pending = {...shot,dx,dy,spin};
        return;
      }
    }
    this.miss(shot);
  }

  miss({x,y,source,power}) {
    const i = this.slot*4;
    this.slot = (this.slot+1)%3;
    this.origins.set([source[0],source[1],power,approachTime(power)],i);
    this.traces.set([x,y,.001,source[2]],i);
  }

  resolve(rock) {
    if (!this.pending || !rock) return;
    if (rock.missed) {
      this.miss(this.pending);
    } else if (rock.path && rock.time >= 0) {
      this.pass.strike();
      this.contact = true;
      this.result = rock.path.through ? "Breakthrough" : "Surface hit";
      this.clock.start(rock.path.contact);
      this.arrival = Math.fround(rock.path.contact);
      this.contactEnd = Math.fround(rock.path.endTime);
    } else return;
    this.pending = null;
  }

  update(dt,camera,fov,width,height) {
    if (this.paused) dt = 0;
    const step = dt*this.deck.impactSpeed;
    this.departing = null;
    for (const packet of this.clouds) {
      this.pass.project(packet.orbit,dt,camera,fov,width,height,this.deck.zoom);
      packet.age += step;
    }
    this.cooldown = Math.max(0,this.cooldown-step);
    this.confirm = Math.max(0,this.confirm-dt);
    this.aim[3] = this.confirm>0 ? this.confirm/.36 : this.cooldown ? -this.cooldown/this.interval : 0;
    for (let i=2;i<this.traces.length;i+=4) if (this.traces[i]) {
      this.traces[i]+=step;
      if (this.traces[i]>.83) this.traces[i]=0;
    }

    const s = this.pose;
    if (this.pending) return s;
    const previous = this.pass.pass;
    let specimen = this.pass.update(dt,camera,fov,width,height,
      this.deck.rotating ? this.deck.rotationSpeed : 0,this.deck.zoom);
    if (!specimen && previous?.struck && s[7]>=this.arrival) {
      // Draw the last crossing exactly once, recording the grains still
      // on camera, before the next body reuses the collision buffers.
      this.departing = specimen = previous;
    }
    if (!specimen || specimen.id !== this.id) {
      if (s[7]>=0) this.hint.hidden = true;
      this.contact = this.destroyed = false;
      this.contactEnd = 0;
      this.pickRadius = 1;
      this.id = specimen?.id;
      s[7] = -1;
      s[8] = s[9] = s[10] = s[18] = 0;
    }
    if (!specimen) {
      if (this.aim[2]) this.aim[2] = 1;
      s[2] = 0;
      return s;
    }
    if (s[7]>=0 && step>0) {
      s[18] = s[7];
      s[7] = this.clock.advance(step);
      if (this.contact && s[7]>=this.arrival) {
        this.contact = false;
        this.hits++;
        this.confirm = .36;
        this.aim[3] = 1;
        this.scoreboard();
      }
      if (s[18]<this.contactEnd && s[7]>=this.contactEnd) {
        this.hint.textContent = this.result;
        this.hint.hidden = false;
        this.invalidate();
      } else if (!this.hint.hidden && s[7]>this.contactEnd+.8) {
        this.hint.hidden = true;
        this.invalidate();
      }
    }
    if (this.aim[2]) this.aim[2] = this.confirm>0 ? 2 : 1;
    s[0] = specimen.x;
    s[1] = specimen.y;
    s[2] = specimen.visible || specimen.struck ? specimen.radius : 0;
    s[3] = specimen.model;
    s[4] = specimen.yaw;
    s[5] = specimen.pitch;
    s[14] = width;
    s[15] = height;
    return s;
  }
}
