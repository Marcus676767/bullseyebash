// LOCOMOTION: walking + snap turning
AFRAME.registerComponent('locomotion', { // defines a new component called locomotion
  schema: { // the settings you can change from the HTML attribute
    speed: { default: 2.5 },       // walking speed in metres per second
    turnAngle: { default: 30 },    // degrees rotated per snap turn
    deadzone: { default: 0.15 },   // ignore stick values smaller than this
    limit: { default: 19 }         // max distance from centre so you stay on the 40x40 floor
  }, // end of schema
  init: function () { // runs once when the component starts
    this.camEl = this.el.querySelector('[camera]'); // finds the camera entity inside the rig
    this.snapReady = true; // true when the right stick has returned to centre, so another turn is allowed
    this.quat = new THREE.Quaternion(); // reusable object to hold the head's rotation (avoids creating garbage every frame)
    this.euler = new THREE.Euler(); // reusable object to convert that rotation into yaw/pitch/roll angles
    this.head = new THREE.Vector3(); // reusable object to hold the head's world position
    this.offset = new THREE.Vector3(); // reusable object used while rotating around the head
    this.up = new THREE.Vector3(0, 1, 0); // the vertical axis, used as the turning axis
  }, // end of init
  // Pico/Quest "xr-standard" pads put the thumbstick on axes 2/3; some map it to 0/1
  stick: function (gp) { // helper: takes a gamepad, returns the thumbstick x/y
    let x = gp.axes[2] || 0, y = gp.axes[3] || 0; // read the standard thumbstick axes (0 if missing)
    if (x === 0 && y === 0) { x = gp.axes[0] || 0; y = gp.axes[1] || 0; } // if those are idle, try the alternate axes 0/1
    const dz = this.data.deadzone; // shorthand for the deadzone setting
    return { x: Math.abs(x) > dz ? x : 0, y: Math.abs(y) > dz ? y : 0 }; // zero out tiny values, keep real input
  }, // end of stick
  tick: function (time, delta) { // runs every frame; delta = ms since last frame
        const xr = this.el.sceneEl.renderer && this.el.sceneEl.renderer.xr; // the VR system (missing on iPhones)
    const session = xr && typeof xr.getSession === 'function' ? xr.getSession() : null; // the active VR session, or null if not in VR / not supported
    if (!session || !this.camEl) return; // do nothing outside VR or if no camera was found
    const dt = Math.min(delta / 1000, 0.05); // frame time in seconds, capped so lag spikes don't cause big jumps
    const rig = this.el.object3D; // the rig's 3D object; moving it moves camera and controllers together

    for (const src of session.inputSources) { // loop over each connected controller
      if (!src.gamepad) continue; // skip inputs without buttons/sticks
      const s = this.stick(src.gamepad); // read this controller's thumbstick

      if (src.handedness === 'left' && (s.x || s.y)) { // left controller with the stick pushed = walk
        // heading of the headset (yaw only)
        this.camEl.object3D.getWorldQuaternion(this.quat); // get the head's rotation in world space
        const yaw = this.euler.setFromQuaternion(this.quat, 'YXZ').y; // extract just the left/right facing angle
        const sin = Math.sin(yaw), cos = Math.cos(yaw); // precompute the trig for rotating the input
        const d = this.data.speed * dt; // distance to move this frame
        rig.position.x += (s.x * cos + s.y * sin) * d; // move sideways/forward on X, relative to where you look
        rig.position.z += (s.y * cos - s.x * sin) * d; // move sideways/forward on Z, relative to where you look
        const L = this.data.limit; // shorthand for the boundary
        rig.position.x = Math.max(-L, Math.min(L, rig.position.x)); // clamp X to stay on the floor
        rig.position.z = Math.max(-L, Math.min(L, rig.position.z)); // clamp Z to stay on the floor
      } // end of walking

      if (src.handedness === 'right') { // right controller = turning
        if (Math.abs(s.x) > 0.6 && this.snapReady) { // stick pushed firmly left/right and ready for a new turn
          this.snapReady = false; // block further turns until the stick recentres
          const angle = -Math.sign(s.x) * THREE.MathUtils.degToRad(this.data.turnAngle); // turn amount in radians; right = clockwise
          // rotate around the player's head so you turn on the spot
          this.camEl.object3D.getWorldPosition(this.head); // where the head currently is
          this.offset.copy(rig.position).sub(this.head).applyAxisAngle(this.up, angle); // swing the rig's position around the head
          rig.position.copy(this.head).add(this.offset); // apply the swung position so you stay in place
          rig.rotation.y += angle; // also rotate the rig itself so you face the new direction
        } else if (Math.abs(s.x) < 0.3) { // stick is back near centre
          this.snapReady = true; // allow the next snap turn
        } // end of turn check
      } // end of right-hand block
    } // end of controller loop
  } // end of tick
}); // end of locomotion component

// GRABBER: goes on the controllers 
// Put on the controllers: grab the pointed-at object with the trigger, release to throw.
AFRAME.registerComponent('grabber', { // defines the "grabber" component
  init: function () { // runs once at start
    this.held = null; // nothing is being held yet
       this.origin = new THREE.Vector3(); // reusable: where the laser starts
    this.dir = new THREE.Vector3(); // reusable: which way the laser points
    this.q = new THREE.Quaternion(); // reusable: the controller's rotation
    const start = () => { // function called when trigger/grip is pressed
    const game = document.querySelector('a-scene').components.game; // the game component on the scene
    const first = this.el.components.raycaster.intersectedEls[0]; // the nearest thing the laser points at
      if (first && first.classList.contains('button')) { // pointing at a reset button
        const action = first.getAttribute('data-action'); // which button it is
        if (game && action === 'balls') game.resetBalls(); // put the balls back on the counter
        if (game && action === 'game') game.resetGame(); // restart the whole game
        if (game && action === 'mode') game.toggleHard(); // switch between easy and hard mode
       if (first.parentNode) first.parentNode.emit('buttonpress'); // tell the button to play its press animation
        return; // the press is used up
      } // end of button check
            if (game && game.over) return; // time is up, nothing can be picked up until the game is reset
    if (game && game.won && !game.chosen) { // the prizes are showing, so the trigger picks one
        const best = this.aimedPrize(); // the prize the controller is pointing toward
        if (best) game.choose(best); // pick it
        return; // while prizes are showing, the trigger only picks prizes
      } // end of prize picking
      const hits = this.el.components.raycaster.intersectedEls; // list of objects the laser is currently pointing at
            const target = hits.find(e => e.components.throwable && !(e.classList.contains('ball') && e.object3D.position.z < -3.0)); // grabbable, but balls past the counter are out of reach
            if (target) { // only if we found something grabbable
        this.held = target; // remember what we're holding
        target.components.throwable.grab(this.el); // tell the object to follow this controller
             if (game && target.classList.contains('ball')) game.startTimer(); // the first ball picked up starts the clock
           } else if (game && game.takable.length) { // nothing found, so try the prizes the player can take
        this.grabChosenPrize(game.takable); // grab the nearest one if the laser points near it
      } // end of if  
    }; // end of start
    const end = () => { // function called when trigger/grip is released
      if (this.held) { // only if we're actually holding something
        this.held.components.throwable.release(); // tell the object to let go and fly
        this.held = null; // no longer holding anything
      } // end of if
    }; // end of end
    this.el.addEventListener('triggerdown', start); // trigger pressed -> grab
    this.el.addEventListener('gripdown', start); // grip pressed -> grab
    this.el.addEventListener('triggerup', end); // trigger released -> throw
    this.el.addEventListener('gripup', end); // grip released -> throw
  }, // end of init
    grabChosenPrize: function (prizes) { // grabs the nearest takeable prize if the laser points close to it
    const rc = this.el.components.raycaster; // the raycaster component that draws the laser
    if (rc && rc.raycaster) { // use exactly the same ray as the visible laser
      this.origin.copy(rc.raycaster.ray.origin); // where the laser starts
      this.dir.copy(rc.raycaster.ray.direction); // which way the laser points
    } else { // fallback if the raycaster is not ready
      this.el.object3D.getWorldPosition(this.origin); // where the controller is
      this.el.object3D.getWorldQuaternion(this.q); // which way the controller points
      this.dir.set(0, 0, -1).applyQuaternion(this.q); // the controller's forward direction
    } // end of ray setup
    let best = null, bestDist = 0.6; // the laser must pass within 0.6m of a prize
    const pp = new THREE.Vector3(); // a scratch vector for the prize's position
    prizes.forEach(prize => { // check each prize
      const t = prize.components.throwable; // the prize's throwable component
      if (!t || t.hand) return; // not ready, or already held by the other hand
      prize.object3D.getWorldPosition(pp); // where the prize is now
      const along = Math.max(0, pp.clone().sub(this.origin).dot(this.dir)); // how far along the laser the prize is
      const closest = this.origin.clone().addScaledVector(this.dir, along); // the nearest point on the laser to the prize
      const d = pp.distanceTo(closest); // how far the laser passes from the prize
      if (d < bestDist) { best = prize; bestDist = d; } // the closest one so far
    }); // end of prize loop
    if (best) { // found one close enough
      this.held = best; // remember what we're holding
      best.components.throwable.grab(this.el); // tell the prize to follow this controller
    } // end of found
  }, // end of grabChosenPrize
  aimedPrize: function () { // returns the prize the controller is pointing toward, or null
        const rc = this.el.components.raycaster; // the raycaster component that draws the laser
    if (rc && rc.raycaster) { // use exactly the same ray as the visible laser
      this.origin.copy(rc.raycaster.ray.origin); // where the laser starts
      this.dir.copy(rc.raycaster.ray.direction); // which way the laser points
    } else { // fallback if the raycaster is not ready
      this.el.object3D.getWorldPosition(this.origin); // where the controller is
      this.el.object3D.getWorldQuaternion(this.q); // which way the controller points
      this.dir.set(0, 0, -1).applyQuaternion(this.q); // the controller's forward direction
    } // end of ray setup
    if (this.dir.z > -0.01) return null; // pointing away from the back of the stall
    let best = null, bestGap = 1.5; // accept anything within 1.5m sideways of a prize
    document.querySelectorAll('.prize').forEach(p => { // check each prize
      const pp = new THREE.Vector3(); // a scratch vector for the prize's position
      p.object3D.getWorldPosition(pp); // where the prize is in the world
      const t = (pp.z - this.origin.z) / this.dir.z; // how far along the laser to reach the prize row
      if (t <= 0) return; // the prize row is behind you, skip
      const xHit = this.origin.x + this.dir.x * t; // sideways position where the laser crosses the row
      const yHit = this.origin.y + this.dir.y * t; // height where the laser crosses the row
      const gap = Math.abs(xHit - pp.x); // how far sideways from this prize
      if (gap < bestGap && yHit > 0.3 && yHit < 4) { best = p; bestGap = gap; } // the closest prize, with a generous height range
    }); // end of prize loop
    return best; // the closest prize, or null if none
  } // end of aimedPrize
}); // end of grabber component

// THROWABLE: goes on the objects 
// Put on objects: follows the hand while held, then flies, falls and bounces when released.
AFRAME.registerComponent('throwable', { // defines the "throwable" component
  schema: { halfHeight: { default: 0.1 }, bounce: { default: 0.5 }, boost: { default: 1.5 } }, // halfHeight: resting height above floor; bounce: energy kept per bounce; boost: throw speed multiplier
  init: function () { // runs once at start
    this.hand = null; // which controller is holding it (null = free)
    this.vel = new THREE.Vector3(); // current velocity of the object
    this.local = new THREE.Vector3(); // object's position relative to the hand when grabbed
    this.samples = []; // recent positions with timestamps, used to work out throw speed
    this.tmp = new THREE.Vector3(); // reusable scratch vector
    this.boxes = null; // list of solid boxes, filled on the first tick
    this.box = new THREE.Box3(); // reusable box for the collision test
  }, // end of init
  grab: function (hand) { // called when a controller grabs this object
    this.hand = hand; // remember which hand holds it
    this.vel.set(0, 0, 0); // stop any motion
    this.samples = []; // clear old movement history
    // remember where the object sits relative to the hand
    this.local.copy(this.el.object3D.position); // start from the object's current position
    hand.object3D.worldToLocal(this.local); // convert it into the hand's own coordinate space
  }, // end of grab
  release: function () { // called when the controller lets go
    const s = this.samples; // shorthand for the recorded movement
    if (s.length > 1) { // need at least two samples to measure speed
      const a = s[0], b = s[s.length - 1]; // oldest and newest sample
      const dt = (b.t - a.t) / 1000; // time between them in seconds
      if (dt > 0) { // avoid dividing by zero
        this.vel.copy(b.p).sub(a.p).multiplyScalar(this.data.boost / dt); // velocity = distance / time, times the boost
      } // end of if
    } // end of if
    this.hand = null; // no longer held, so physics takes over
  }, // end of release
    collide: function (pos, sdt) { // pushes the object out of the floor and the solid stall parts
    const r = this.data.halfHeight; // treat this object as a ball of this radius
    const slow = Math.pow(0.9, sdt * 60); // friction factor that does not depend on frame rate

    if (pos.y < r) { // below the ground
      pos.y = r; // put it back on the ground
      if (this.vel.y < -0.4) this.vel.y *= -this.data.bounce; // hit hard enough to bounce
      else this.vel.y = 0; // gentle landing, just stop falling
      this.vel.x *= slow; // ground friction slows sideways movement
      this.vel.z *= slow; // ground friction slows forward/back movement
    } // end of ground check

    if (!this.boxes) { // first time: measure every solid part once (they never move)
      this.boxes = Array.from(document.querySelectorAll('.solid')).map(el => { // loop over all .solid elements
        el.object3D.updateWorldMatrix(true, true); // make sure its world position is up to date
        return new THREE.Box3().setFromObject(el.object3D); // its bounding box in world space
      }); // end of map
      if (this.boxes.some(b => b.isEmpty())) this.boxes = null; // some part is not ready yet, try again next frame
    } // end of first-time setup
    if (!this.boxes) return; // nothing to collide with yet

    for (const b of this.boxes) { // check each solid box
      this.box.copy(b).expandByScalar(r); // grow the box by the ball's radius
      if (!this.box.containsPoint(pos)) continue; // not touching this one, skip it
      const gaps = [ // distance to each of the six faces: [axis, direction, distance]
        ['x', -1, pos.x - this.box.min.x], ['x', 1, this.box.max.x - pos.x],
        ['y', -1, pos.y - this.box.min.y], ['y', 1, this.box.max.y - pos.y],
        ['z', -1, pos.z - this.box.min.z], ['z', 1, this.box.max.z - pos.z]
      ]; // end of gaps
      gaps.sort((p, q) => p[2] - q[2]); // closest face first
      const axis = gaps[0][0], dir = gaps[0][1], dist = gaps[0][2]; // the face we hit
      pos[axis] += dir * (dist + 0.001); // push the ball out through that face
      if (this.vel[axis] * dir < 0) { // only bounce if it was moving into the face
        this.vel[axis] = Math.abs(this.vel[axis]) < 0.4 ? 0 : -this.vel[axis] * this.data.bounce; // reverse and reduce, or stop if very slow
      } // end of bounce
      if (axis === 'y' && dir === 1) { // resting on top of something
        this.vel.x *= slow; // surface friction slows sideways movement
        this.vel.z *= slow; // surface friction slows forward/back movement
      } // end of surface friction
    } // end of solid loop
  }, // end of collide
  tick: function (time, delta) { // runs every frame
    const dt = Math.min(delta / 1000, 0.05); // frame time in seconds, capped against lag spikes
    const pos = this.el.object3D.position; // shorthand for the object's position

    if (this.hand) { // if it's being held
      this.tmp.copy(this.local); // start with the saved hand-relative offset
      this.hand.object3D.localToWorld(this.tmp); // convert to world position based on where the hand is now
      pos.copy(this.tmp); // move the object there
      // keep the last ~100ms of movement to work out throw speed
      this.samples.push({ t: time, p: pos.clone() }); // record the current time and position
      while (this.samples.length > 1 && time - this.samples[0].t > 100) this.samples.shift(); // drop samples older than 100ms
      return; // skip physics while held
    } // end of held block

        this.vel.y -= 9.8 * dt; // gravity pulls velocity downward
    const steps = Math.max(1, Math.ceil(this.vel.length() * dt / 0.05)); // at most 5cm per step, so fast throws can't skip walls
    const sdt = dt / steps; // time covered by each step
    for (let i = 0; i < steps; i++) { // repeat the move + collision for every step
      pos.addScaledVector(this.vel, sdt); // move the object by velocity * time
      this.collide(pos, sdt); // push it out of the floor and out of solid parts
    } // end of step loop
  } // end of tick
}); // end of throwable component

// TARGET-HIT: goes on the targets 
// Put on targets: when a flying ball gets close enough, the target is hit and disappears.
AFRAME.registerComponent('target-hit', { // defines the "target-hit" component
  schema: { radius: { default: 0.3 } }, // how close (in metres) a ball must get to count as a hit
  init: function () { // runs once at start
    this.hit = false; // not hit yet
    this.balls = null; // list of balls, filled on the first tick
    this.tPos = new THREE.Vector3(); // reusable scratch vector for the target's position
    this.bPos = new THREE.Vector3(); // reusable scratch vector for a ball's position
  }, // end of init
  tick: function () { // runs every frame
    if (this.hit) return; // already hit, nothing more to do
        const game = this.el.sceneEl.components.game; // the game component on the scene
    if (game && (game.over || game.counting)) return; // time is up or the countdown is running, targets can't be hit
    if (!this.balls) this.balls = Array.from(document.querySelectorAll('.ball')); // find all balls once
    this.el.object3D.getWorldPosition(this.tPos); // the target's position in the world (works even inside the stall)
    for (const ball of this.balls) { // check every ball
      if (ball.components.throwable.hand) continue; // ignore balls still being held
      ball.object3D.getWorldPosition(this.bPos); // the ball's position in the world
      if (this.tPos.distanceTo(this.bPos) < this.data.radius) { // close enough = a hit
        this.hit = true; // remember it was hit
        this.el.setAttribute('visible', false); // hide the target for now
        this.el.sceneEl.emit('targethit'); // tell the scene, so we can count points later
        break; // stop checking balls
      } // end of hit check
    } // end of ball loop
  } // end of tick
}); // end of target-hit component

//  GAME: goes on the scene 
// Counts target hits, updates the score sign, and reveals a random prize when enough targets are down.
AFRAME.registerComponent('game', { // defines the "game" component
        schema: { total: { default: 3 }, time: { default: 30 }, hardTotal: { default: 6 }, hardTime: { default: 20 } }, // easy: total targets in time seconds; hard: hardTotal targets in hardTime seconds
  init: function () { // runs once at start
    this.score = 0; // targets hit so far
    this.won = false; // true once the prize has been shown
     this.chosen = false; // true once the player has picked a prize
            this.hard = false; // false = easy mode, true = hard mode
    this.takable = []; // the prizes the player is allowed to pick up
        this.poofs = []; // prizes that are currently flying to the player
    this.puffs = null; // the smoke balls, created the first time they're needed
    this.cam = null; // the player's head, found the first time it's needed
    this.tmpA = new THREE.Vector3(); // reusable scratch vector
    this.tmpB = new THREE.Vector3(); // reusable scratch vector
    this.tmpQ = new THREE.Quaternion(); // reusable scratch rotation
    this.timeLeft = this.data.time; // seconds left on the clock
        this.running = false; // true while the clock is counting down
    this.counting = false; // true during the READY / 3 / 2 / 1 countdown
    this.countLeft = 0; // seconds left in the countdown
    this.countShown = -1; // the whole number currently shown on screen
    this.banner = null; // the big floating text, created the first time it's needed
        this.hud = null; // the small timer in the player's view, created the first time it's needed
    this.bannerLeft = 0; // seconds until the "GO!" text disappears
        this.ac = null; // the browser's sound engine, created the first time it's needed
    window.addEventListener('pointerdown', () => this.getAudio()); // the "Enter VR" click unlocks sound
    this.over = false; // true once time has run out
    this.shown = -1; // the whole number of seconds currently shown on the sign
    this.home = []; // starting positions of the balls and prizes, filled once the scene has loaded
    if (this.el.hasLoaded) this.captureHome(); // scene already loaded: remember the starting positions now
    else this.el.addEventListener('loaded', () => this.captureHome()); // otherwise wait until it has loaded
    window.addEventListener('keydown', e => { // keyboard shortcuts, handy for testing on a computer
      if (e.key === 'b') this.resetBalls(); // B = put the balls back
      if (e.key === 'r') this.resetGame(); // R = restart the game
      if (e.key === 'h') this.toggleHard(); // H = switch easy/hard mode
    }); // end of key listener
    this.el.addEventListener('targethit', () => { // runs every time a target is hit
      this.score++; // add one point
      this.refresh(); // update the sign
      this.hitSound(); // thud when a target goes down
      if (this.score >= this.need() && !this.won) this.win(); // enough hits = win
    }); // end of listener
  }, // end of init
  startTimer: function () { // the first ball picked up starts the countdown
    if (this.running || this.counting || this.over || this.won) return; // already started, or the round is finished
    this.counting = true; // start READY / 3 / 2 / 1
    this.countLeft = 4; // 1 second of READY? plus 3 seconds of numbers
    this.countShown = -1; // force the first message to appear
  }, // end of startTimer
  showBanner: function (text, color) { // shows big text floating in front of the player's eyes
    if (!this.banner) { // first time: create it
      const cam = document.querySelector('[camera]'); // the player's head
      if (!cam) return; // no camera found
      this.banner = document.createElement('a-text'); // make a text entity
      this.banner.setAttribute('align', 'center'); // centre the text
      this.banner.setAttribute('position', '0 0.15 -1'); // 2.5 m in front of the eyes, slightly up
      cam.appendChild(this.banner); // attach to the head so it follows where you look
    } // end of creating
    this.banner.setAttribute('width', Math.max(2, text.length * 0.7)); // longer words get a wider box
    this.banner.setAttribute('value', text); // the message
    this.banner.setAttribute('color', color); // its colour
    this.banner.setAttribute('visible', true); // show it
  }, // end of showBanner
  hideBanner: function () { // hides the big text
    if (this.banner) this.banner.setAttribute('visible', false); // hide it if it exists
  }, // end of hideBanner
    roundTime: function () { // how many seconds a round lasts in the current mode
    return this.hard ? this.data.hardTime : this.data.time; // hard mode gives less time
  }, // end of roundTime
  need: function () { // how many targets must be hit to win in the current mode
    return this.hard ? this.data.hardTotal : this.data.total; // hard mode needs all of them
  }, // end of need
  toggleHard: function () { // switches between easy and hard mode and restarts the round
    this.hard = !this.hard; // flip the mode
    this.resetGame(); // restart so the new settings apply
    const l = document.querySelector('#modelabel'); // the label on the mode button
    if (l) l.setAttribute('value', this.hard ? 'EASY' : 'HARD'); // the button now offers the other mode
    this.showBanner(this.hard ? 'HARD: ALL 6!' : 'EASY MODE', this.hard ? '#e67e22' : '#2ecc71'); // big message
    this.bannerLeft = 1.2; // keep it on screen for 1.2 seconds
  }, // end of toggleHard
  makeTakable: function (prize) { // makes a prize pick-up-able and throwable
    const box = new THREE.Box3().setFromObject(prize.object3D); // the prize's real size
    const h = Math.min(0.25, Math.max(0.05, prize.object3D.position.y - box.min.y)); // distance from its centre point to its bottom, kept sensible
    prize.setAttribute('throwable', { halfHeight: h }); // from now on it can be picked up and thrown
    prize.classList.add('throwable'); // so the lasers can find it
  }, // end of makeTakable
    makePuffs: function () { // creates a pool of soft grey smoke balls, once
    if (this.puffs) return; // already made
    this.puffs = []; // the pool
    const geo = new THREE.SphereGeometry(1, 10, 8); // one ball shape shared by all of them
    for (let i = 0; i < 90; i++) { // 90 smoke balls, reused over and over
      const mat = new THREE.MeshBasicMaterial({ color: 0xd9d9d9, transparent: true, opacity: 0, depthWrite: false }); // see-through grey, its own material so it can fade alone
      const mesh = new THREE.Mesh(geo, mat); // the ball
      mesh.visible = false; // hidden until used
      this.el.object3D.add(mesh); // put it into the scene
      this.puffs.push({ mesh: mesh, life: 0, max: 1, size: 0.3, vel: new THREE.Vector3() }); // its state: life 0 = unused
    } // end of pool loop
  }, // end of makePuffs
  puff: function (pos, spread, size) { // releases one smoke ball near pos
    this.makePuffs(); // make the pool if it doesn't exist yet
    const p = this.puffs.find(q => q.life <= 0); // find an unused ball
    if (!p) return; // all in use, skip this one
    p.mesh.position.set(pos.x + (Math.random() - 0.5) * spread, pos.y + (Math.random() - 0.5) * spread, pos.z + (Math.random() - 0.5) * spread); // start near pos, scattered a little
    p.vel.set((Math.random() - 0.5) * spread * 2, 0.3 + Math.random() * 0.5, (Math.random() - 0.5) * spread * 2); // drift upward and sideways
    p.size = size * (0.7 + Math.random() * 0.6); // how big it grows
    p.max = 0.7 + Math.random() * 0.5; // how many seconds it lasts
    p.life = p.max; // start its clock
    p.mesh.visible = true; // show it
  }, // end of puff
  burst: function (pos, count, spread, size) { // a quick cloud of smoke
    for (let i = 0; i < count; i++) this.puff(pos, spread, size); // release many balls at once
  }, // end of burst
  poofSound: function () { // a soft "poof" made of fading noise
    const ac = this.getAudio(); // the sound engine
    if (!ac) return; // no sound available
    const len = Math.floor(ac.sampleRate * 0.35); // 0.35 seconds of noise
    const buf = ac.createBuffer(1, len, ac.sampleRate); // an empty sound clip
    const d = buf.getChannelData(0); // its samples
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len); // random noise that fades out
    const src = ac.createBufferSource(); // plays the clip
    src.buffer = buf; // give it the noise
    const f = ac.createBiquadFilter(); // a filter that softens the noise
    f.type = 'lowpass'; // only let low sounds through
    f.frequency.value = 1200; // cut-off pitch
    const g = ac.createGain(); // volume
    g.gain.value = 0.5; // half volume
    src.connect(f); f.connect(g); g.connect(ac.destination); // noise -> filter -> volume -> speakers
    src.start(); // play
  }, // end of poofSound
   poofTo: function (prize, x) { // sends a prize flying to the counter with smoke; x = where along the counter it lands
    const o = prize.object3D; // the prize's 3D object
    this.burst(o.position, 16, 0.4, 0.5); // smoke where it leaves
    this.poofSound(); // poof!
    this.poofs.push({ prize: prize, t: 0, dur: 0.9, from: o.position.clone(), rotY: o.rotation.y, scale: o.scale.clone(), tx: x, tz: -2.5, ty: 1.5, acc: 0 }); // remember where it started and where on the counter it lands
  }, // end of poofTo
  updatePoofs: function (dt) { // moves the flying prizes and the smoke; called every frame
    if (this.puffs) { // smoke exists
      for (const p of this.puffs) { // update each smoke ball
        if (p.life <= 0) continue; // unused, skip
        p.life -= dt; // age it
        if (p.life <= 0) { p.mesh.visible = false; continue; } // finished: hide it
        const k = 1 - p.life / p.max; // 0 when new, 1 when about to vanish
        p.mesh.position.addScaledVector(p.vel, dt); // drift
        p.mesh.scale.setScalar(0.05 + p.size * Math.min(1, k * 3)); // puff up quickly
        p.mesh.material.opacity = 0.55 * (1 - k); // fade out
      } // end of smoke loop
    } // end of smoke
    for (let i = this.poofs.length - 1; i >= 0; i--) { // each prize that is flying
      const f = this.poofs[i]; // its flight info
      f.t += dt; // time passes
      const p = Math.min(1, f.t / f.dur); // progress 0 to 1
      const e = 1 - Math.pow(1 - p, 3); // eased progress: fast start, soft landing
           const tx = f.tx, tz = f.tz, ty = f.ty; // where it lands: on the counter
      const o = f.prize.object3D; // the prize's 3D object
      o.position.set(f.from.x + (tx - f.from.x) * e, f.from.y + (ty - f.from.y) * e + Math.sin(Math.PI * p) * 0.5, f.from.z + (tz - f.from.z) * e); // fly in an arc
      o.rotation.y = f.rotY + Math.PI * 2 * e; // spin once on the way
      o.scale.copy(f.scale).multiplyScalar(1 - 0.4 * Math.sin(Math.PI * p)); // shrink a little mid-flight, back to full size at the end
      f.acc += dt; // time since the last smoke trail puff
      while (f.acc > 0.035) { f.acc -= 0.035; this.puff(o.position, 0.1, 0.16); } // leave a thin smoke trail
      if (p >= 1) { // it has arrived
        o.rotation.y = f.rotY; // original facing
        o.scale.copy(f.scale); // original size
        this.burst(o.position, 6, 0.2, 0.22); // a small puff where it arrives, not enough to hide it
        this.poofSound(); // poof!
        this.makeTakable(f.prize); // now it can be grabbed and thrown (and it drops)
        this.poofs.splice(i, 1); // flight finished
      } // end of arrival
    } // end of flight loop
  }, // end of updatePoofs
    getAudio: function () { // creates the sound engine on first use and wakes it up if it is asleep
    if (!this.ac) { // not created yet
      const AC = window.AudioContext || window.webkitAudioContext; // the browser's sound engine
      if (!AC) return null; // no sound support
      this.ac = new AC(); // create it
    } // end of creating
    if (this.ac.state === 'suspended') this.ac.resume(); // browsers start it asleep until the player clicks
    return this.ac; // hand it back
  }, // end of getAudio
  beep: function (freq, dur, vol, type) { // plays one short tone: pitch in Hz, length in seconds, volume 0-1, wave shape
    const ac = this.getAudio(); // the sound engine
    if (!ac) return; // no sound available
    const o = ac.createOscillator(); // makes the tone
    const g = ac.createGain(); // controls its volume
    o.type = type || 'sine'; // the wave shape
    o.frequency.value = freq; // the pitch
    const t = ac.currentTime; // right now
    g.gain.setValueAtTime(vol, t); // start at full volume
    g.gain.exponentialRampToValueAtTime(0.001, t + dur); // fade out so it doesn't click
    o.connect(g); // tone -> volume
    g.connect(ac.destination); // volume -> speakers
    o.start(t); // play now
    o.stop(t + dur); // stop when finished
  }, // end of beep
  timeUpSound: function () { // the buzzer when time runs out
    this.beep(160, 0.5, 0.5, 'sawtooth'); // first low buzz
    setTimeout(() => this.beep(110, 0.9, 0.5, 'sawtooth'), 350); // second, lower and longer buzz
  }, // end of timeUpSound
  hitSound: function () { // a quick thud when a target is knocked down
    this.beep(260, 0.12, 0.5, 'triangle'); // sharp knock
    setTimeout(() => this.beep(130, 0.2, 0.5, 'sine'), 60); // deeper thump right after
  }, // end of hitSound
  winSound: function () { // plays your downloaded win sound
    const a = document.querySelector('#winAudio'); // the audio tag from index.html
    if (!a) return; // not in the page, so no sound
    a.currentTime = 0; // start from the beginning
    a.volume = 0.8; // volume from 0 to 1
    a.play().catch(() => {}); // play it, and ignore the error if the browser blocks it
  }, // end of winSound
    refreshTimer: function () { // updates the big timer sign and the small timer in the player's view
    const label = document.querySelector('#timer'); // find the timer sign
    const secs = Math.ceil(this.timeLeft); // whole seconds left
    const col = secs <= 5 ? '#ff3b30' : secs <= 10 ? '#f1c40f' : '#2ecc71'; // green, then yellow, then red
    if (label) { // the sign exists
      if (this.over) { label.setAttribute('value', 'TIME UP!'); label.setAttribute('width', 6); label.setAttribute('color', '#ff3b30'); } // out of time: this text is longer, so it needs a smaller width
      else { label.setAttribute('value', String(secs)); label.setAttribute('width', 12); label.setAttribute('color', col); } // just the number, big
      label.object3D.scale.setScalar(1); // back to normal size (the pulse changes it between updates)
    } // end of sign
    this.setHud(this.running && !this.over ? String(secs) : '', col); // small number in the player's view, only while the clock runs
  }, // end of refreshTimer
  setHud: function (text, color) { // shows or hides the small timer at the top of the player's view
    if (!text) { if (this.hud) this.hud.setAttribute('visible', false); return; } // nothing to show: hide it
    if (!this.hud) { // first time: create it
      const cam = document.querySelector('[camera]'); // the player's head
      if (!cam) return; // no camera found
      this.hud = document.createElement('a-text'); // make a text entity
      this.hud.setAttribute('align', 'center'); // centre it
      this.hud.setAttribute('width', 4); // size
      this.hud.setAttribute('position', '0 0.33 -1'); // 1 m ahead, near the top of the view
      cam.appendChild(this.hud); // attach to the head so it follows where you look
    } // end of creating
    this.hud.setAttribute('value', text); // the seconds left
    this.hud.setAttribute('color', color); // its colour
    this.hud.setAttribute('visible', true); // show it
  }, // end of setHud
  refresh: function () { // updates the text on the sign
    const label = document.querySelector('#score'); // find the score sign
        if (label) label.setAttribute('value', 'Targets: ' + this.score + ' / ' + this.need()); // show e.g. "Targets: 2 / 6"
  }, // end of refresh
       win: function () { // shows the prizes: pick one in easy mode, take all three in hard mode
    this.won = true; // only win once
    this.winSound(); // play the win sound
    this.running = false; // stop the clock
        this.refreshTimer(); // show the time you won with and hide the small timer
    const label = document.querySelector('#score'); // find the score sign
    const prizes = document.querySelectorAll('.prize'); // all prize entities
    if (prizes.length === 0) { console.warn('No .prize entities found'); return; } // nothing to show, warn in the Console
    prizes.forEach(p => p.setAttribute('visible', true)); // show every prize
    if (this.hard) { // hard mode: every prize is yours
      this.chosen = true; // no choosing needed
      if (label) label.setAttribute('value', 'PERFECT! Take all 3 prizes'); // tell the player
              prizes.forEach((p, i) => this.poofTo(p, -1.15 + i * 0.35) ); // all three poof onto the counter, side by side
      this.takable = Array.from(prizes); // remember which prizes can be taken
    } else { // easy mode: pick one
      if (label) label.setAttribute('value', 'YOU WIN! Pick a prize'); // tell the player what to do
    } // end of mode check
  }, // end of win
  captureHome: function () { // remembers where the balls and prizes start, so a reset can put them back.
     this.home = []; // start with an empty list
    document.querySelectorAll('.ball, .prize').forEach(el => { // every ball and every prize
      this.home.push({ el: el, pos: el.object3D.position.clone(), rot: el.object3D.rotation.clone(), scale: el.object3D.scale.clone() }); // save its start
    }); // end of loop
  }, // end of captureHome
  dropHeld: function () { // makes both controllers let go of anything they are holding
    document.querySelectorAll('[grabber]').forEach(c => { // check both controllers
      const g = c.components.grabber; // the grabber on this controller
      if (g && g.held) { // it is holding something
        const t = g.held.components.throwable; // the held object's throwable component
        if (t) t.hand = null; // let go of it
        g.held = null; // the controller is empty again
      } // end of held check
    }); // end of controller loop
  }, // end of dropHeld
  resetBalls: function () { // puts every ball back where it started
    this.dropHeld(); // let go of anything held first
    document.querySelectorAll('.ball').forEach(b => { // every ball
      const h = this.home.find(x => x.el === b); // its starting position
      if (h) b.object3D.position.copy(h.pos); // put it back
      const t = b.components.throwable; // its throwable component
      if (t) t.vel.set(0, 0, 0); // stop it moving
    }); // end of ball loop
  }, // end of resetBalls
  resetGame: function () { // restarts everything: balls, targets, prizes and score
    this.resetBalls(); // balls back first (this also drops anything held)
    document.querySelectorAll('[target-hit]').forEach(t => { // every target
      const c = t.components['target-hit']; // its target-hit component
      if (c) c.hit = false; // it can be hit again
      t.setAttribute('visible', true); // show it again
    }); // end of target loop
    document.querySelectorAll('.prize').forEach(p => { // every prize
      p.removeAttribute('throwable'); // it is no longer throwable
      p.classList.remove('throwable'); // the lasers ignore it again
      const h = this.home.find(x => x.el === p); // its starting position
      if (h) { p.object3D.position.copy(h.pos); p.object3D.rotation.copy(h.rot); p.object3D.scale.copy(h.scale); } // put it back
      p.baseScale = null; // forget the stored size, it is measured again next time
      p.setAttribute('visible', false); // hide it until the next win
    }); // end of prize loop
    this.score = 0; // back to zero points
    this.won = false; // not won yet
    this.chosen = false; // no prize chosen yet
        this.chosenPrize = null; // no chosen prize
            this.takable = []; // no prizes can be taken any more
                this.poofs = []; // cancel any prizes still flying
        this.timeLeft = this.roundTime(); // clock back to the start of this mode
    this.running = false; // the clock waits for the first ball
        this.counting = false; // cancel any countdown
    this.hideBanner(); // remove the big text
    this.over = false; // the round is on again
    this.shown = -1; // force the timer sign to update
    this.refreshTimer(); // show the full time again
    this.refresh(); // update the sign
  }, // end of resetGame
    choose: function (prize) { // called when the player points at a prize and presses the trigger
    if (!this.won || this.chosen) return; // only after winning, and only once
    this.chosen = true; // remember the choice
    document.querySelectorAll('.prize').forEach(p => { if (p !== prize) p.setAttribute('visible', false); }); // hide the other prizes
    const label = document.querySelector('#score'); // find the score sign
        if (label) label.setAttribute('value', 'Enjoy your prize!'); // congratulate the player
        document.querySelectorAll('.prize').forEach(p => { if (p.baseScale) p.object3D.scale.copy(p.baseScale); }); // remove the highlight
        this.poofTo(prize, -0.9); // the prize poofs onto the counter, on the left side
    this.chosenPrize = prize; // remember which prize the player chose
        this.takable = [prize]; // the only prize that can be taken
  }, // end of choose
   tick: function (time, delta) { // runs every frame: runs the clock and highlights the aimed-at prize
           this.updatePoofs(delta / 1000); // move the flying prizes and the smoke
    if (this.counting) { // the READY / 3 / 2 / 1 countdown is running
      this.countLeft -= delta / 1000; // take off the time since the last frame
      const n = Math.ceil(this.countLeft); // 4 = READY?, then 3, 2, 1
      if (n !== this.countShown) { // only update when the number changes
        this.countShown = n; // remember it
        if (n >= 4) this.showBanner('READY?', '#f1c40f'); // first second
        else if (n > 0) this.showBanner(String(n), '#f1c40f'); // 3, 2, 1
      } // end of number change
      if (this.countLeft <= 0) { // countdown finished
        this.counting = false; // stop counting down
        this.running = true; // NOW the 30-second clock starts
        this.showBanner('GO!', '#2ecc71'); // big green GO!
        this.bannerLeft = 0.8; // keep it on screen for 0.8 seconds
      } // end of finish
    } // end of countdown
    if (this.bannerLeft > 0) { // a banner is waiting to disappear
      this.bannerLeft -= delta / 1000; // count down
      if (this.bannerLeft <= 0) this.hideBanner(); // hide it
    } // end of banner timer
    if (this.running) { // the clock is counting down
      this.timeLeft = Math.max(0, this.timeLeft - delta / 1000); // take off the time since the last frame
      const secs = Math.ceil(this.timeLeft); // whole seconds left
            if (secs !== this.shown) { // the whole number of seconds just changed
        this.shown = secs; // remember it
        this.refreshTimer(); // update the sign
        if (secs <= 5 && secs > 0) this.beep(900, 0.08, 0.35, 'square'); // a tick every second for the last 5 seconds
      } // end of second change
                   if (secs <= 5) { const lab = document.querySelector('#timer'); if (lab) lab.object3D.scale.setScalar(1 + 0.3 * (this.timeLeft % 1)); } // last 5 seconds: the number pops bigger each second, then shrinks back
      if (this.timeLeft <= 0) { // out of time
        this.running = false; // stop the clock
        this.over = true; // the round is over
        this.dropHeld(); // let go of anything held
        this.refreshTimer(); // show TIME UP!
         this.showBanner('TIME UP!', '#e74c3c'); // big red message too
         this.timeUpSound(); // play the buzzer
      } // end of time-up check
    } // end of clock
    if (!this.won || this.chosen) return; // only highlight while the player is choosing
    const aimed = new Set(); // prizes being pointed at right now
    document.querySelectorAll('[grabber]').forEach(c => { // check both controllers
      const g = c.components.grabber; // the grabber on this controller
      const p = g ? g.aimedPrize() : null; // the prize it points toward
      if (p) aimed.add(p); // remember it
    }); // end of controller loop
    document.querySelectorAll('.prize').forEach(p => { // update each prize
      if (!p.baseScale) p.baseScale = p.object3D.scale.clone(); // remember its normal size
      p.object3D.scale.copy(p.baseScale).multiplyScalar(aimed.has(p) ? 1.25 : 1); // 25% bigger when aimed at
    }); // end of prize loop
  } // end of tick
}); // end of game component
// PUSH-BUTTON: builds a chunky arcade button; the cap sinks when pressed with the laser or pushed down by a controller
AFRAME.registerComponent('push-button', { // defines the "push-button" component
  schema: { action: { default: 'balls' }, color: { default: '#c0392b' }, label: { default: '' }, labelId: { default: '' } }, // action: balls / game / mode; color: cap colour; label: text on the counter; labelId: optional id for the label
  init: function () { // runs once at start
    this.restY = 0.075; // height of the cap's centre when it is not pressed
    this.restTop = 0.105; // height of the top of the cap when it is not pressed
    this.travel = 0.03; // how far the cap can sink, in metres
    this.anim = 0; // seconds left of the laser press animation
    this.fired = false; // true while the button is held down, so one push = one press
    this.cool = 0; // seconds before the button can fire again
    this.above = {}; // for each controller: has it come from above the button?
    this.v = new THREE.Vector3(); // reusable scratch vector
    this.ctrls = null; // the controllers, found on the first tick
    const make = (tag, attrs) => { // helper: makes one part of the button
      const e = document.createElement(tag); // create the element
      for (const k in attrs) e.setAttribute(k, attrs[k]); // give it its settings
      e.classList.add('button'); // the lasers can hit it
      e.setAttribute('data-action', this.data.action); // pressing any part does this action
      this.el.appendChild(e); // put it inside the button
      return e; // hand it back
    }; // end of make
    make('a-cylinder', { radius: 0.13, height: 0.03, position: '0 0.015 0', color: '#aeb6bf', metalness: 0.4, roughness: 0.3 }); // wide silver base
    make('a-cylinder', { radius: 0.115, height: 0.03, position: '0 0.045 0', color: '#d5d8dc', metalness: 0.4, roughness: 0.25 }); // smaller silver rim on top
    this.cap = make('a-cylinder', { radius: 0.095, height: 0.06, position: '0 ' + this.restY + ' 0', color: this.data.color, metalness: 0.1, roughness: 0.3 }); // the coloured cap that sinks
    if (this.data.label) { // optional text lying on the counter in front of the button
      const t = document.createElement('a-text'); // create the label
      if (this.data.labelId) t.setAttribute('id', this.data.labelId); // so the game can change its text
      t.setAttribute('value', this.data.label); // the words
      t.setAttribute('position', '0 0.004 0.2'); // just above the counter, toward the player
      t.setAttribute('rotation', '-90 0 0'); // lying flat so it reads from above
      t.setAttribute('align', 'center'); // centre it
      t.setAttribute('color', '#ffffff'); // white
      t.setAttribute('width', 0.7); // size
      this.el.appendChild(t); // put it inside the button
    } // end of label
    this.el.addEventListener('buttonpress', () => { // the laser pressed it (the grabber already ran the action)
      this.anim = 0.25; // play the press animation
      const game = this.el.sceneEl.components.game; // the game component
      if (game) game.beep(500, 0.06, 0.3, 'square'); // click sound
    }); // end of listener
  }, // end of init
  fire: function () { // a controller pushed the cap all the way down
    const game = this.el.sceneEl.components.game; // the game component
    if (!game) return; // no game found
    const a = this.data.action; // which button this is
    if (a === 'balls') game.resetBalls(); // put the balls back
    if (a === 'game') game.resetGame(); // restart the whole game
    if (a === 'mode') game.toggleHard(); // switch easy/hard mode
    game.beep(500, 0.06, 0.3, 'square'); // click sound
    this.cool = 0.6; // block a second press for a moment
  }, // end of fire
  tick: function (time, delta) { // runs every frame
    const dt = delta / 1000; // seconds since the last frame
    if (!this.ctrls) this.ctrls = Array.from(document.querySelectorAll('[grabber]')); // find the controllers once
    this.cool = Math.max(0, this.cool - dt); // count the cooldown down
    let push = 0; // how far the controllers push the cap down
    for (const c of this.ctrls) { // check each controller
      this.v.set(0, 0, -0.05); // a point 5 cm in front of the controller
      c.object3D.localToWorld(this.v); // ...in world space
      this.el.object3D.worldToLocal(this.v); // ...relative to this button
      const id = c.object3D.id; // a unique number for this controller
      const r = Math.hypot(this.v.x, this.v.z); // sideways distance from the button's centre
      if (r > 0.1 || this.v.y > this.restTop + 0.02) { this.above[id] = true; continue; } // outside, or above the cap: ready to push down
      if (this.v.y < -0.05) { this.above[id] = false; continue; } // far below the counter: ignore
      if (!this.above[id]) continue; // came in from the side: not a press
      push = Math.max(push, Math.min(this.travel, Math.max(0, this.restTop - this.v.y))); // how far down the tip has pushed the cap
    } // end of controller loop
    if (push >= this.travel * 0.9 && !this.fired && this.cool <= 0) { this.fired = true; this.fire(); } // pushed all the way down: press
    if (push < this.travel * 0.4) this.fired = false; // let go enough: ready for the next press
    let show = push; // how deep the cap looks
    if (this.anim > 0) { // the laser animation is playing
      this.anim = Math.max(0, this.anim - dt); // count it down
      const p = 1 - Math.abs(this.anim / 0.125 - 1); // 0 -> 1 -> 0 over a quarter of a second
      show = Math.max(show, this.travel * p); // sink and pop back up
    } // end of animation
    this.cap.object3D.position.y = this.restY - show; // move the cap
  } // end of tick
}); // end of push-button component
// GRASS-TEXTURE: goes on the floor. Paints a grass texture and tiles it across the plane.
AFRAME.registerComponent('grass-texture', { // defines the "grass-texture" component
  schema: { repeat: { default: 20 } }, // how many times the texture tiles across the floor
  init: function () { // runs once at start
    const S = 512; // size of the grass picture in pixels
    const cv = document.createElement('canvas'); // a blank picture we paint on
    cv.width = S; cv.height = S; // set its size
    const g = cv.getContext('2d'); // the paintbrush
    g.fillStyle = '#5c9e45'; // base grass green
    g.fillRect(0, 0, S, S); // fill the whole picture
    let seed = 3; // fixed starting number, so the grass looks the same every time
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }; // small random number maker (0 to 1)
    const offs = [-S, 0, S]; // draw things again across the edges so the tiles join with no seam
    for (let i = 0; i < 50; i++) { // soft lighter and darker patches
      const x = rnd() * S, y = rnd() * S, r = 20 + rnd() * 60; // patch position and size
      const col = rnd() < 0.5 ? '120,180,80' : '60,110,40'; // light or dark green
      for (const ox of offs) for (const oy of offs) { // repeat across the edges
        const rg = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r); // soft round patch
        rg.addColorStop(0, 'rgba(' + col + ',0.35)'); // visible in the middle
        rg.addColorStop(1, 'rgba(' + col + ',0)'); // fades to nothing at the edge
        g.fillStyle = rg; // paint with it
        g.fillRect(x + ox - r, y + oy - r, r * 2, r * 2); // draw the patch
      } // end of edge loop
    } // end of patch loop
    const blades = ['#4a8a36', '#6db252', '#7fc25e', '#3f7a2e', '#8fcf6a']; // greens for single blades
    g.lineWidth = 1; // thin blades
    for (let i = 0; i < 9000; i++) { // draw lots of short blades
      const x = rnd() * S, y = rnd() * S; // where the blade starts
      const len = 3 + rnd() * 7; // how long it is
      const lean = (rnd() - 0.5) * 4; // how much it leans sideways
      g.strokeStyle = blades[Math.floor(rnd() * blades.length)]; // pick a green
      const nearEdge = x < 12 || y < 12 || x > S - 12 || y > S - 12; // close to the edge of the picture?
      for (const ox of (nearEdge ? offs : [0])) for (const oy of (nearEdge ? offs : [0])) { // repeat across edges only when needed
        g.beginPath(); // start a line
        g.moveTo(x + ox, y + oy); // bottom of the blade
        g.lineTo(x + ox + lean, y + oy - len); // tip of the blade
        g.stroke(); // draw it
      } // end of edge loop
    } // end of blade loop
    const tex = new THREE.CanvasTexture(cv); // turn the picture into a texture
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping; // allow it to tile
    tex.repeat.set(this.data.repeat, this.data.repeat); // tile it across the floor
    tex.anisotropy = 8; // keeps the grass sharp when you look across it at a low angle
    const apply = () => { // puts the texture on the floor
      const mesh = this.el.getObject3D('mesh'); // the floor's 3D shape
      if (!mesh) return; // not ready yet
      mesh.material.map = tex; // use the grass picture
      mesh.material.color.set('#ffffff'); // no tint
      mesh.material.needsUpdate = true; // tell the graphics card
    }; // end of apply
    if (this.el.getObject3D('mesh')) apply(); // floor already exists: apply now
    else this.el.addEventListener('object3dset', apply); // otherwise wait until it exists
  } // end of init
}); // end of grass-texture component
// SKY-SCENE: goes on one empty entity. Paints a sky with clouds and adds flying birds.
AFRAME.registerComponent('sky-scene', { // defines the "sky-scene" component
  schema: { birds: { default: 9 }, clouds: { default: 24 } }, // birds: how many birds; clouds: how many clouds painted on the sky
  init: function () { // runs once at start
    const W = 2048, H = 1024; // size of the sky picture in pixels
    const cv = document.createElement('canvas'); // a blank picture we paint on
    cv.width = W; cv.height = H; // set its size
    const g = cv.getContext('2d'); // the paintbrush
    const grad = g.createLinearGradient(0, 0, 0, H); // a colour fade from top to bottom
    grad.addColorStop(0, '#2a73d1'); // deep blue straight up
    grad.addColorStop(0.35, '#5fa8ec'); // lighter blue
    grad.addColorStop(0.49, '#d6ecf8'); // pale haze at the horizon
    grad.addColorStop(0.52, '#8de4bb'); // green that matches how the lit floor looks, below the horizon
    grad.addColorStop(1, '#8de4bb'); // green all the way down
    g.fillStyle = grad; // paint with the fade
    g.fillRect(0, 0, W, H); // fill the whole picture
    let seed = 7; // fixed starting number, so the clouds look the same every time
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }; // small random number maker (0 to 1)
    for (let i = 0; i < this.data.clouds; i++) { // paint each cloud
      const cx = rnd() * W; // where it sits across the sky
      const cy = H * (0.1 + rnd() * 0.33); // how high up it is
      const sc = 0.6 + rnd() * 0.9; // how big it is
      const puffs = 6 + Math.floor(rnd() * 6); // how many soft blobs it is made of
      for (let j = 0; j < puffs; j++) { // paint each blob
        const px = cx + (rnd() - 0.5) * 160 * sc; // blob position, spread sideways
        const py = cy + (rnd() - 0.5) * 24 * sc; // blob position, spread only a little up and down
        const pr = (22 + rnd() * 28) * sc; // blob radius
        for (const off of [-W, 0, W]) { // draw again at both edges so there is no seam
          const rg = g.createRadialGradient(px + off, py, 0, px + off, py, pr); // soft round blob
          rg.addColorStop(0, 'rgba(255,255,255,0.9)'); // white in the middle
          rg.addColorStop(1, 'rgba(255,255,255,0)'); // fades to nothing at the edge
          g.fillStyle = rg; // paint with it
          g.beginPath(); g.arc(px + off, py, pr, 0, Math.PI * 2); g.fill(); // draw the blob
        } // end of seam loop
      } // end of blob loop
    } // end of cloud loop
    this.sky = document.createElement('a-sky'); // the big sphere around the scene
    this.sky.setAttribute('color', '#ffffff'); // white, so the picture's colours are not tinted
    this.sky.addEventListener('loaded', () => { // wait until the sphere exists
      const mesh = this.sky.getObject3D('mesh'); // its 3D shape
      mesh.material.map = new THREE.CanvasTexture(cv); // wrap the painted picture around the sphere
      mesh.material.needsUpdate = true; // tell the graphics card
    }); // end of loaded listener
    this.el.appendChild(this.sky); // put the sky into the scene
    this.birds = []; // all the birds
    const part = (parent, w, h, d, x, y, z, color) => { // helper: one box-shaped part of a bird
      const b = document.createElement('a-box'); // create the box
      b.setAttribute('width', w); b.setAttribute('height', h); b.setAttribute('depth', d); // size
      b.setAttribute('position', x + ' ' + y + ' ' + z); // position inside the bird
      b.setAttribute('color', color); // colour
      parent.appendChild(b); // attach
      return b; // hand it back
    }; // end of part
    for (let i = 0; i < this.data.birds; i++) { // build each bird
      const bird = document.createElement('a-entity'); // the whole bird
      bird.setAttribute('scale', '2.5 2.5 2.5'); // big enough to see from far away
      part(bird, 0.12, 0.1, 0.45, 0, 0, 0, '#1c1c1c'); // body
      part(bird, 0.07, 0.07, 0.12, 0, 0.02, -0.27, '#1c1c1c'); // head
      const lp = document.createElement('a-entity'); // pivot for the left wing, so it flaps from the shoulder
      lp.setAttribute('position', '-0.05 0.02 0'); // shoulder position
      part(lp, 0.5, 0.02, 0.22, -0.25, 0, 0, '#2b2b2b'); // left wing, hanging out from the pivot
      const rp = document.createElement('a-entity'); // pivot for the right wing
      rp.setAttribute('position', '0.05 0.02 0'); // shoulder position
      part(rp, 0.5, 0.02, 0.22, 0.25, 0, 0, '#2b2b2b'); // right wing
      bird.appendChild(lp); bird.appendChild(rp); // attach the wings
      this.el.appendChild(bird); // put the bird into the scene
      const R = 10 + rnd() * 22; // radius of its circle in metres
      this.birds.push({ el: bird, lp: lp, rp: rp, R: R, h: 10 + rnd() * 12, // its flight path and height
        w: (3 + rnd() * 2) / R * (rnd() < 0.5 ? 1 : -1), // turning speed (radians per second), either direction
        a: rnd() * Math.PI * 2, flap: 2 + rnd() * 1.5, ph: rnd() * 6.28 }); // starting angle, flap speed, bobbing offset
    } // end of bird loop
  }, // end of init
  tick: function (time, delta) { // runs every frame
    const t = time / 1000; // seconds since start
    const dt = delta / 1000; // seconds since the last frame
    if (this.sky) this.sky.object3D.rotation.y += dt * 0.01; // turn the sky very slowly so the clouds drift
    for (const b of this.birds) { // move each bird
      b.a += b.w * dt; // go further round its circle
      const sgn = b.w > 0 ? 1 : -1; // which way round it flies
      const dx = -Math.sin(b.a) * sgn, dz = Math.cos(b.a) * sgn; // the direction it is flying in
      b.el.object3D.position.set(Math.cos(b.a) * b.R, b.h + Math.sin(t * 0.5 + b.ph) * 0.8, -6 + Math.sin(b.a) * b.R); // position on the circle, bobbing gently
      b.el.object3D.rotation.y = Math.atan2(-dx, -dz); // face the way it is flying
      const f = Math.sin(t * b.flap * Math.PI * 2 + b.ph) * 0.6; // how far the wings are raised or lowered
      b.lp.object3D.rotation.z = -f; // left wing up/down
      b.rp.object3D.rotation.z = f; // right wing up/down
    } // end of bird loop
  } // end of tick
}); // end of sky-scene component
// FERRIS-WHEEL: goes on the spinning part of the wheel
// Rotates slowly, and turns the cabins the opposite way so they stay upright.
AFRAME.registerComponent('ferris-wheel', { // defines the "ferris-wheel" component
  schema: { speed: { default: 8 } }, // degrees per second
  init: function () { // runs once at start
    this.cabins = null; // list of cabins, filled on the first tick
  }, // end of init
  tick: function (time, delta) { // runs every frame
    if (!this.cabins) this.cabins = Array.from(this.el.querySelectorAll('.cabin')); // find the cabins once
    const rot = this.el.object3D.rotation; // the wheel's rotation
    rot.z -= THREE.MathUtils.degToRad(this.data.speed) * delta / 1000; // turn the wheel a little
    for (const c of this.cabins) c.object3D.rotation.z = -rot.z; // cancel the turn so the cabin hangs level
  } // end of tick
}); // end of ferris-wheel component
// DECOR-STALL: goes on background stalls
// Builds a simple stall (counter, two posts, roof, stripe) so each one is just one line of HTML.
AFRAME.registerComponent('decor-stall', { // defines the "decor-stall" component
  schema: { color: { default: '#2e86c1' } }, // main colour of the counter and roof
  init: function () { // runs once at start
    const add = (w, h, d, x, y, z, c) => { // helper: makes one box and adds it to the stall
      const b = document.createElement('a-box'); // create a box element
      b.setAttribute('width', w); // set its size
      b.setAttribute('height', h);
      b.setAttribute('depth', d);
      b.setAttribute('position', x + ' ' + y + ' ' + z); // set its position inside the stall
      b.setAttribute('color', c); // set its colour
      this.el.appendChild(b); // put it inside this stall
    }; // end of add
    const c = this.data.color; // shorthand for the stall colour
    add(3, 1, 0.8, 0, 0.5, 0, c); // counter
    add(0.12, 2.5, 0.12, -1.4, 1.25, -0.4, '#8B5A2B'); // left post
    add(0.12, 2.5, 0.12, 1.4, 1.25, -0.4, '#8B5A2B'); // right post
    add(3.4, 0.1, 1.4, 0, 2.55, 0, c); // roof
    add(3.4, 0.12, 0.1, 0, 2.45, 0.72, '#ffffff'); // white stripe on the front edge of the roof
  } // end of init
}); // end of decor-stall component
const carnivalMusic = document.querySelector('#carnivalMusic');

if (carnivalMusic) {
  carnivalMusic.volume = 0.25;

  function startCarnivalMusic() {
    carnivalMusic.play()
      .then(() => {
        console.log('Carnival music is playing!');
        document.removeEventListener('pointerdown', startCarnivalMusic);
      })
      .catch(error => {
        console.error('Could not play carnival music:', error);
      });
  }

  document.addEventListener('pointerdown', startCarnivalMusic);
}