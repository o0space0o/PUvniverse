import { ImpactClock, previewEnd } from "./Impact timing.js";
import { bounds } from "./Layout.js";
import { action, ink } from "./Portals.js";
import { asteroidTiers, defaultAsteroidLevel } from "./Quality.js";

const rocks = ["Basalt ridge", "Iron shard", "Cinder shelf", "Split crown", "Frost vein"];
const ease = t => t * t * (3 - 2 * t);
const turn = 2 * Math.PI;
const dragThreshold = 4;
const previewLimit = 7; // Seconds of unpaused playback, independent of flight frame pacing.

// This deck owns its session controls. None of them enter the environment profile.
export class Games {
  constructor(scene, motion, close, invalidate, makeSlider, clear) {
    this.scene = scene;
    this.motion = motion;
    this.clear = clear;
    this.invalidate = invalidate;
    this.button = scene.title.querySelector('[data-action="games"]');
    this.root = scene.main.querySelector("#games");
    this.stage = scene.main.querySelector("#asteroid-stage");
    this.stageHint = this.stage.getAttribute("aria-label");
    this.nav = this.root.querySelector("nav");
    this.search = this.root.querySelector("input");
    this.body = this.root.querySelector(".game-page");
    [this.library, this.inspect, this.settings, this.results] = this.body.children;
    this.help = this.inspect.querySelector("#asteroid-help");
    this.helpHint = this.help.textContent;
    this.readout = this.root.querySelector("#impact-readout");
    this.heading = this.root.querySelector("#asteroid-title");
    this.timer = this.root.querySelector("#impact-time");
    this.name = this.inspect.querySelector("#asteroid-model");
    this.index = this.inspect.querySelector("#asteroid-index");
    this.buttons = Object.fromEntries([...this.root.querySelectorAll("[data-asteroid]")].map(b => [b.dataset.asteroid, b]));
    this.model = this.target = 0;
    this.visibility = 1;
    this.impact = -1;
    this.clock = new ImpactClock();
    this.paused = false;
    this.nextHue = Math.random();
    // The impact has its own fixed frame. Slots 19 and 20 carry only
    // the observer's orientation, so a drag never fires a new ray.
    // The final four values carry the actual portal center, signed phase
    // and entrance side. They never alter zoom, orientation or impact time.
    this.state = new Float32Array(26);
    this.state[11] = 0; // Inspector. Negative values select live flight.
    this.pose();
    this.spin(!motion.matches);
    motion.addEventListener("change", () => {
      if (!motion.matches) return;
      if (this.impact >= 0) this.paused = true;
      this.spin(false);
    });
    const sliders = this.settings.querySelector(".sliders");
    const factor = value => value.toFixed(2) + "×";
    const slider = (key, name, min, max, format, warm = false) => {
      this[key] = 1;
      return makeSlider(sliders, key, name, min, max, format, warm, undefined, this);
    };
    this.syncRotation = slider("rotationSpeed", "Rotation speed", .25, 2, factor);
    this.syncZoom = slider("zoom", "Zoom", .65, 1.2, value => Math.round(value * 100) + "%");
    this.syncImpact = slider("impactSpeed", "Impact speed", .5, 1.5, factor);
    this.syncPower = slider("starPower", "Star power", .25, 1.5, factor, true);
    const grid = this.settings.querySelector("#asteroid-qualities");
    this.qualityButtons = asteroidTiers.map(({name}, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = name;
      button.onclick = () => this.setQuality(index);
      grid.append(button);
      return button;
    });
    this.setQuality(defaultAsteroidLevel);
    grid.onkeydown = event => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const key = event.key;
      if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(key)) return;
      event.preventDefault();
      if (event.repeat) return;
      const index = this.qualityButtons.indexOf(event.target);
      const count = this.qualityButtons.length;
      let next;
      if (key === "Home") next = 0;
      else if (key === "End") next = count - 1;
      else if (this.qualityButtons[0].offsetTop === this.qualityButtons[2].offsetTop) {
        const step = key === "ArrowLeft" || key === "ArrowUp" ? -1 : 1;
        next = (index + step + count) % count;
      } else next = index ^ (key === "ArrowLeft" || key === "ArrowRight" ? 1 : 2);
      this.qualityButtons[next].focus({preventScroll:true});
      this.setQuality(next);
    };
    this.buttons.reset.onclick = () => {
      this.release();
      this.clear();
      this.spin(!motion.matches);
      this.rotationSpeed = this.zoom = this.impactSpeed = this.starPower = 1;
      this.setQuality(defaultAsteroidLevel);
      this.syncRotation();
      this.syncZoom();
      this.syncImpact();
      this.syncPower();
    };
    this.buttons.open.onclick = () => this.go(this.inspect, this.buttons.previous);
    this.buttons.library.onclick = () => this.go(this.library, this.buttons.launch);
    this.buttons.previous.onclick = () => this.change(-1);
    this.buttons.next.onclick = () => this.change(1);
    this.buttons.return.onclick = close;
    this.buttons.auto.onclick = () => this.spin(!this.rotating);
    this.buttons.rotate.onclick = () => {
      if (this.impact < 0) return this.spin(!this.rotating);
      this.paused = !this.paused;
      this.syncActions();
    };
    this.buttons.impact.onclick = () => {
      if (this.model !== this.target || this.visibility < 1 && this.impact < 0) {
        this.queuedPower = this.queuedPower ? null : this.starPower;
        this.syncActions();
      } else this.setImpact(this.impact < 0 ? 0 : -1);
    };
    this.buttons.restore.onclick = () => {
      this.setImpact(-1);
      this.buttons.reset.focus({preventScroll:true});
    };
    // A held Enter must never alternate between impact and restoration.
    this.root.addEventListener("keydown", event => {
      if (event.key === "Enter" && event.repeat && event.target.matches("button"))
        event.preventDefault();
    });
    const pages = this.pages = [this.library, this.inspect, this.settings];
    for (const [i, button] of [...this.nav.children].entries()) {
      button.onclick = () => this.go(pages[i], button);
      button.onkeydown = event => {
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        if (event.repeat) return;
        const j = event.key === "Home" ? 0 : event.key === "End" ? 2 : (i + (event.key === "ArrowRight" ? 1 : 2)) % 3;
        this.nav.children[j].click();
      };
    }
    const links = query => [
      ["Launch game", this.library, this.buttons.launch, "Play Shoot the asteroid"],
      ["Library", this.library, this.buttons.launch],
      ["Inspect rock", this.inspect, this.stage, "Preview"],
      ["Previous asteroid", this.inspect, this.buttons.previous],
      ["Next asteroid", this.inspect, this.buttons.next],
      [this.buttons.rotate.textContent, this.inspect, this.buttons.rotate, this.impact >= 0 ? "Pause Resume" : "Pause Rotate"],
      [this.buttons.impact.textContent, this.inspect, this.buttons.impact, "Test impact"],
      ["Auto rotation", this.settings, this.buttons.auto, "Settings"],
      ["Asteroid quality", this.settings,
        this.qualityButtons.find(button => button.textContent.toLowerCase().includes(query)) ?? this.qualityButtons[this.quality],
        asteroidTiers.map(tier => tier.name).join(" ")],
      ...[...sliders.children].map(el => [el.querySelector("label").textContent, this.settings, el.querySelector("input")]),
      ["Reset controls", this.settings, this.buttons.reset]
    ];
    this.search.oninput = () => {
      if (this.afterSwap(()=>this.search.oninput())) return;
      const query = this.search.value.trim().toLowerCase();
      if (!query) return this.show(this.page);
      this.results.replaceChildren();
      for (const [title, page, target, alias = ""] of links(query))
        if (title.toLowerCase().includes(query) || alias.toLowerCase().includes(query))
          action(this.results, title, () => this.go(page, target));
      if (!this.results.childElementCount) this.results.append(ink("No matching controls"));
      this.show(this.results);
    };
    this.search.onkeydown = event => {
      if (event.key !== "Enter" || event.isComposing || this.body.firstChild !== this.results) return;
      event.preventDefault();
      this.results.querySelector("button")?.click();
    };
    this.show(this.library);
    this.root.addEventListener("click", invalidate);
    this.bindStage();
  }

  get active() { return !this.root.hidden; }
  get preview() { return this.active && !this.scene.chrome.hidden && !this.stage.hidden; }

  setQuality(value) {
    this.quality = Number.isInteger(value) && value >= 0 && value < this.qualityButtons.length ? value : defaultAsteroidLevel;
    this.qualityButtons.forEach((button, index) =>
      button.setAttribute("aria-pressed", String(this.quality === index)));
    this.invalidate();
  }

  bindStage() {
    const stage = this.stage;
    const blocked = () => !this.preview || this.scene.transition || this.trip;
    // Ignore presses between a pose/layout change and its first visible frame.
    const canOrbit = () => {
      if (blocked() || !this.ready || this.model !== this.target ||
          this.visibility !== 1 || this.queuedPower) return false;
      const s = this.state, box = bounds(stage);
      return s[6] === 1 && s[3] === this.model &&
        s[2] === Math.fround(this.radius * this.zoom) &&
        Math.abs(box.left - s[12]) <= .25 && Math.abs(box.top - s[13]) <= .25 &&
        Math.abs(box.width - s[14]) <= .25 && Math.abs(box.height - s[15]) <= .25;
    };
    const canAim = () => this.impact < 0 && this.state[7] < 0 && canOrbit() &&
      this.state[4] === Math.fround(this.yaw) && this.state[5] === Math.fround(this.pitch);
    // Scrolling can move the preview under a stationary captured pointer.
    document.body.addEventListener("scroll", () => this.release(), {passive:true});
    window.addEventListener("resize", () => this.release());
    stage.onclick = event => {
      // Pointer releases already carry an exact aim. Keyboard and assistive
      // activation use the same centered shot as the Test impact control.
      if (!event.detail && !event.pointerType && canAim()) this.setImpact(0);
    };
    stage.onpointerdown = event => {
      if (event.button || !event.isPrimary || !canOrbit() || this.drag) return;
      this.scene.main.focus({ preventScroll:true });
      stage.setPointerCapture(event.pointerId);
      this.drag = { id:event.pointerId, x:event.clientX, y:event.clientY, moved:false,
        aim:canAim(), box:stage.getBoundingClientRect() };
    };
    stage.onpointermove = event => {
      const drag = this.drag;
      if (drag?.id !== event.pointerId) return;
      if (event.pointerType === "mouse" && !(event.buttons & 1)) return this.release();
      const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < dragThreshold) return;
      // Crossing the threshold latches rotation even if the pointer returns to its origin.
      drag.moved = true;
      this.yaw = (this.yaw + dx * .008) % turn;
      this.pitch = (this.pitch + dy * .008) % turn;
      drag.x = event.clientX;
      drag.y = event.clientY;
      this.invalidate();
    };
    stage.onpointerup = event => {
      const drag = this.drag;
      if (drag?.id !== event.pointerId) return;
      this.release();
      const {clientX:x, clientY:y} = event;
      if (event.button || !event.isPrimary || !drag.aim || drag.moved || !canAim() ||
          Math.hypot(x - drag.x, y - drag.y) >= dragThreshold) return;
      // Both the pointer and the visible stage are in viewport pixels, even after scrolling.
      const box = stage.getBoundingClientRect();
      if (Math.abs(box.left-drag.box.left) > .25 || Math.abs(box.top-drag.box.top) > .25 ||
          Math.abs(box.width-drag.box.width) > .25 || Math.abs(box.height-drag.box.height) > .25) return;
      const radius = this.state[2];
      const dx = x - box.left - box.width / 2, dy = box.top + box.height / 2 - y;
      if (!radius || Math.hypot(dx,dy)>radius) return;
      this.setImpact(0, dx / radius, dy / radius);
    };
    stage.onpointercancel = stage.onlostpointercapture = event => {
      if (this.drag?.id === event.pointerId) this.release();
    };
    stage.addEventListener("wheel", event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || !event.deltaY || blocked()) return;
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 3 : event.deltaMode === 2 ? 1 : 100;
      this.magnify(-event.deltaY / unit);
    }, { passive:false });
  }

  release() {
    const drag = this.drag;
    this.drag = null;
    if (drag && this.stage.hasPointerCapture(drag.id)) this.stage.releasePointerCapture(drag.id);
  }

  pose() {
    this.setAim();
    this.yaw = .32;
    this.pitch = -.16;
    this.model = this.target;
    this.name.textContent = rocks[this.model];
    this.index.textContent = (this.model + 1) + " / " + rocks.length;
  }

  spin(enabled) {
    this.rotating = enabled;
    this.buttons.auto.setAttribute("aria-checked", String(enabled));
    this.syncActions();
  }

  syncActions() {
    const active = this.impact >= 0;
    const buttons = this.buttons;
    buttons.rotate.firstElementChild.textContent = active ?
      this.paused ? "Resume" : "Pause" : this.rotating ? "Pause" : "Rotate";
    buttons.rotate.dataset.glyph = active ? (this.paused ? "resume" : "pause") : (this.rotating ? "pause" : "rotate");
    buttons.impact.dataset.glyph = this.queuedPower ? "cancel" : active && this.model===this.target ? "restore" : "impact";
    buttons.rotate.title = buttons.rotate.textContent + (active ? " impact" : " asteroid");
    buttons.impact.firstElementChild.textContent = this.queuedPower ? "Cancel shot" :
      active && this.model === this.target ? "Restore rock" : "Test impact";
    buttons.restore.hidden = !active || this.model !== this.target;
    buttons.auto.title = active ? "Auto rotation after restore" : "Auto rotation";
    this.stage.classList.toggle("impact", active);
    this.stage.setAttribute("aria-label", active ?
      "Impact preview. Drag to orbit, even while paused. Scroll to zoom. Restore rock to shoot again." : this.stageHint);
    this.heading.hidden = active;
    this.timer.hidden = !active;
    const phase = this.paused ? "Paused" : this.rewinding ? "Rewinding" : "Impact";
    this.help.textContent = active ? "Drag to orbit · Scroll to zoom" : this.helpHint;
    this.timer.setAttribute("aria-label",phase+" time");
    this.invalidate();
  }

  setAim(x, y) {
    this.aimX = x ?? 0;
    this.aimY = y ?? 0;
    this.targeted = x !== undefined;
  }

  setImpact(value, x, y, power = this.starPower) {
    this.release();
    this.setAim(x, y);
    this.paused = value >= 0 && this.motion.matches;
    this.played = 0;
    this.impact = this.paused ? 1.12 : value;
    this.firstFrame = value === 0;
    this.rewinding = false;
    this.state[18] = this.paused ? this.impact : 0;
    if (value === 0) {
      // Keep the original material frame until restoration, including
      // when the inspector has to be reconstructed after leaving a page.
      this.clock.start(.30);
      this.shotYaw = this.yaw;
      this.shotPitch = this.pitch;
      this.queuedPower = null;
      this.state[16] = power;
      this.state[17] = Math.fround(this.nextHue) % 1;
      this.nextHue = (this.nextHue + .381966) % 1;
    }
    this.syncActions();
  }

  rewind() {
    if (this.impact < 0 || this.rewinding || this.paused || this.trip ||
        !this.preview || this.scene.transition || this.model !== this.target) return;
    if (this.motion.matches) return this.setImpact(-1);
    this.rewinding = true;
    // Keep even short shots legible. Compress long periods of coasting
    // and slow the playhead again as the grains settle into their sites.
    this.reverseSpan = Math.log1p(this.impact/.82);
    this.reverseDuration = 2.25;
    this.reverseElapsed = 0;
    this.syncActions();
  }

  get exchanging() { return this.model!==this.target || this.visibility<1; }

  afterSwap(action) {
    if (!this.preview || !this.exchanging) return false;
    this.followUp=action;
    return true;
  }

  change(step) {
    this.release();
    // Keep an in-progress path continuous when rapidly paging or undoing
    // a selection. The destination model can change up until the crossing.
    if (!this.exchanging) {
      this.side=Math.sign(step);
      this.emerging=false;
    }
    this.queuedPower = null;
    this.target = (this.target + step + rocks.length) % rocks.length;
    this.syncActions();
  }

  magnify(steps) {
    if (this.drag) this.drag.moved = true;
    this.zoom = Math.max(.65, Math.min(1.2, this.zoom * 1.1 ** steps));
    this.syncZoom();
  }

  show(page) {
    this.release();
    this.clear();
    if (page !== this.results) {
      this.page = page;
      this.search.value = "";
    }
    this.body.replaceChildren(page);
    this.stage.hidden = page === this.results;
    for (let i = 0; i < this.pages.length; ++i)
      this.nav.children[i].setAttribute("aria-pressed", String(this.pages[i] === page));
    this.invalidate();
  }

  go(page, focus) {
    if (this.afterSwap(()=>this.go(page,focus))) return;
    if (this.trip || this.scene.transition) return;
    if (this.body.firstChild === page) {
      focus.focus();
      return;
    }
    const from = this.pages.indexOf(this.page);
    this.trip = { page, focus, elapsed:0, keepPreview:this.preview, reverse:this.pages.indexOf(page) < from };
    this.release();
    this.clear();
    this.root.inert = true;
    this.invalidate();
  }

  leave() {
    this.followUp = null;
    this.trip = null;
    this.target = this.model;
    this.visibility = 1;
    this.queuedPower = null;
    this.syncActions();
    delete this.root.dataset.passage;
    this.show(this.library);
  }

  // Use the ordinary menu transfer for page navigation. The search and grip stay in place.
  update(dt, pace, ready = true, playback = dt) {
    this.ready = ready;
    if (this.motion.matches || this.scene.chrome.hidden || this.scene.transition) pace = 0;
    // Portal time is independent of the flight simulation step and rock detail.
    const trip = this.trip;
    if (trip) {
      trip.elapsed = pace ? Math.min(1, trip.elapsed + Math.min(1/24, playback * pace / .70)) : 1;
      if (trip.elapsed >= .5 && this.body.firstChild !== trip.page) this.show(trip.page);
      if (trip.elapsed === 1) {
        this.trip = null;
        delete this.root.dataset.passage;
        if (!this.scene.transition) {
          this.root.inert = false;
          // A search result may be below the fold in a short window.
          if (!this.scene.chrome.hidden) trip.focus.focus();
        }
      } else {
        // All three pages share the rock. Only search hides the viewport.
        trip.dock = trip.keepPreview ?
          bounds(this.readout).bottom - bounds(this.root).top + 5 : 119;
        this.root.dataset.dock = trip.dock;
        this.root.dataset.passage = Math.min(1,5*Math.min(trip.elapsed,1-trip.elapsed));
      }
    }
    if (!this.preview || this.scene.transition) return;
    const step = pace ? Math.min(1/12, playback * Math.min(1.6,Math.max(.5,pace)) / .56) : 1;
    if (this.model !== this.target) {
      // Freeze the shot, including its already released grains, until the
      // last particle has crossed the portal and the next seed can take over.
      this.visibility = Math.max(0, this.visibility - step);
      if (this.visibility) return;
      this.side=-this.side;
      this.emerging=true;
      this.pose();
      this.setImpact(-1);
      if (!pace) this.visibility = 1;
    } else this.visibility = Math.min(1, this.visibility + step);
    if (!ready || this.visibility < 1) return;
    if (this.followUp) {
      queueMicrotask(this.followUp);
      this.followUp=null;
    }
    if (this.queuedPower) this.setImpact(0, undefined, undefined, this.queuedPower);
    if (this.impact >= 0) {
      // Render the initial frame before advancing. Paused frames retain
      // both ends of the last exposure, including across resizes.
      if (this.firstFrame) {
        this.firstFrame = false;
        return;
      }
      if (!this.paused) {
        this.state[18] = this.impact;
        // Flight clamps long frames to protect camera integration. The
        // inspector evaluates trajectories analytically and has its own clock.
        const elapsed = playback * this.impactSpeed;
        if (this.rewinding) {
          this.reverseElapsed = Math.min(this.reverseDuration,this.reverseElapsed+elapsed);
          const fraction = this.reverseElapsed/this.reverseDuration;
          this.impact = .82*Math.expm1(this.reverseSpan*(1-ease(fraction)));
          if (fraction >= 1) {
            // Let an existing pointer capture finish on the restored pose.
            this.impact = 0;
            if (!this.drag) this.setImpact(-1);
          }
        } else {
          this.played += playback;
          // Preserve the short slow-motion exposure even after a stalled frame.
          const step = this.impact<1.1 ? Math.min(.18,elapsed) : elapsed;
          this.impact = Math.min(previewEnd,this.impact>=1.1 ? this.impact+step : this.clock.advance(step));
          // Coverage normally turns the burst around earlier. A grazing hit
          // or continuous camera orbit should never prevent the return.
          if (this.impact>=previewEnd || this.played+1e-6>=previewLimit) this.rewind();
        }
      }
    } else if (this.rotating && !this.drag) this.yaw = (this.yaw + .15 * dt * this.rotationSpeed) % turn;
  }

  layout() {
    const box = bounds(this.stage);
    const {left, top, width, height} = box;
    const state = this.state;
    if (this.drag && (Math.abs(state[12] - left) > .25 || Math.abs(state[13] - top) > .25 ||
        Math.abs(state[14] - width) > .25 || Math.abs(state[15] - height) > .25)) this.release();
    state[0] = left + width / 2;
    state[1] = top + height / 2;
    state[12] = left;
    state[13] = top;
    state[14] = width;
    state[15] = height;
    this.radius = .415 * Math.min(width, height);
    return box;
  }

  asteroid(rows) {
    if (!this.preview || !this.radius) return null;
    const state = this.state;
    const trip = this.scene.travel || (this.trip?.dock===119 && rows[1]);
    state[24]=0;
    if (trip) {
      state[22]=trip.xEnd;
      state[23]=trip.yEnd;
      state[24]=trip.progress;
      state[25]=trip.zone;
    } else if (this.visibility<1) {
      const pair=rows[2]?.row;
      // Arrow keys also work in Settings, where only the Inspect portal
      // is visible. The model selectors have their own measured centers.
      const rail=pair || rows[1]?.row;
      if (rail) {
        const slot=pair && this.side<0 ? 0 : 1;
        state[22]=rail[0]+(slot+.5)*rail[2];
        state[23]=rail[1];
        state[24]=(this.emerging ? -1 : 1)*(1-this.visibility);
        state[25]=this.side;
        rail[3]=(pair ? 0 : 10)+slot+1;
      }
    }
    state[2] = this.radius * this.zoom;
    state[3] = this.model;
    state[4] = this.impact >= 0 ? this.shotYaw : this.yaw;
    state[5] = this.impact >= 0 ? this.shotPitch : this.pitch;
    state[19] = this.yaw;
    state[20] = this.pitch;
    state[21] = Number(this.impact >= 1.65 && !this.rewinding && !this.paused && !this.drag &&
      !this.trip && !this.scene.transition && this.model === this.target && this.visibility === 1);
    state[6] = 1;
    state[7] = this.impact;
    state[8] = this.aimX;
    state[9] = this.aimY;
    state[10] = Number(this.targeted);
    if (this.impact < 0) state[16] = this.starPower;
    return state;
  }

  portals(rows) {
    const rail = bounds(this.nav);
    const b = bounds(this.root);
    const slot = this.pages.indexOf(this.trip?.page ?? this.page);
    const stride = rail.width / this.pages.length;
    const hot = [...this.nav.children].findIndex(button => button.matches(":hover,:focus-visible"));
    const row = [rail.left,b.y+31,stride,10+1+(this.trip || hot < 0 ? slot : hot)];
    rows[1] = {row};
    if (this.trip) {
      const {elapsed:t, dock} = this.trip;
      Object.assign(rows[1], {x:b.x-1,y:b.y+dock,width:b.width+2,height:b.height-dock,
        xEnd:rail.left+(slot+.5)*stride,yEnd:b.y+31,
        progress:t<.5 ? 2*t : 2*t-2,zone:this.trip.reverse ? -2 : 2});
    } else if (this.body.firstChild === this.inspect) {
      const pair = [this.buttons.previous,this.buttons.next];
      const first = bounds(pair[0]), step = bounds(pair[1]).x - first.x;
      const over = pair.findIndex(button => button.matches(":hover,:focus-visible"));
      rows[2] = {row:[first.x+(first.width-step)/2,first.y+25,step,over+1]};
    }
  }
}
