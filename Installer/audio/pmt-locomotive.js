// Audio-only scheduler port from PoorMansThrottle.ino, FW 5.0.2 r381.
// The four-phase counter is only a recording selector, not a wheel simulation.
import { clamp, ThreePart } from "./pmt-audio-engine.js";
import { DieselThreePart } from "./pmt-diesel-audio.js";
import { HornThreePart } from "./pmt-horn-audio.js";
import { CHUFF_TRACKS, trackRange } from "./pmt-sound-pack.js";

export const STEAM_ANCHORS = [1,5,10,15,20,25,35,50,65,80,90,100];
export const chuffBand = speed => speed <= 0 ? 0 : speed <= 18 ? 1 : speed <= 70 ? 2 : 3;
export const chuffTrack = (band, set, phase) => [100,120,140][band - 1] + (set % 4) * 4 + phase % 4;
export const primeBand = speed => speed <= 0 ? 0 : clamp(Math.ceil(speed / 13), 1, 8);
export const primeStepDelay = (from, to) => to > from ? (from === 0 ? 1.4 : 1.1) : (to === 0 ? 1.8 : 1.4);
export function mappedRate(speed, curve = STEAM_ANCHORS) {
    if (speed <= 0) return 0;
    speed = clamp(speed, 1, 100);
    if (speed <= 1) return curve[0];
    for (let i = 1; i < STEAM_ANCHORS.length; i++) {
        if (speed <= STEAM_ANCHORS[i]) {
            const left = STEAM_ANCHORS[i - 1], right = STEAM_ANCHORS[i];
            return clamp(Math.round((curve[i - 1] + (speed - left) * (curve[i] - curve[i - 1]) / (right - left)) * 256) / 256, 1, 100);
        }
    }
    return clamp(curve[curve.length - 1], 1, 100);
}
export const chuffInterval = rate => rate > 0 ? clamp(5 / rate, .05, 5) : Infinity;
export function bedVolume(speed) {
    const points = [[1,100],[5,80],[10,58],[15,42],[25,25],[35,10],[45,4]];
    if (speed <= 0) return 0;
    for (let i = 1; i < points.length; i++) {
        if (speed <= points[i][0]) {
            const [x0,y0] = points[i - 1], [x1,y1] = points[i];
            return Math.round(y0 + (clamp(speed, 1, 100) - x0) * (y1-y0)/(x1-x0)) / 100;
        }
    }
    return .04;
}

export class SteamCadence {
    constructor() { this.reset(); }
    reset() { this.speed=0; this.band=0; this.bandAt=0; this.phase=0; this.set=0; this.accumulator=0; }
    advance(target, start, dt, emit) {
        if (target <= 0) { this.reset(); return; }
        const before = this.speed;
        // Evaluate the firmware rise/fall limits at our fixed 50 ms control step.
        this.speed = before ? before + clamp(target - before, -80 * dt, 20 * dt) : 1;
        const desired = chuffBand(this.speed);
        if (!this.band || (this.band !== desired && start - this.bandAt >= 2.5)) {
            this.band = desired; this.bandAt = start;
        }
        const trigger = when => {
            emit(chuffTrack(this.band, this.set, this.phase), when, this.band);
            this.phase = (this.phase + 1) % 4;
            if (!this.phase) this.set = (this.set + 1) % 4;
        };
        if (!before) { trigger(start); return; }
        const rate = mappedRate(this.speed);
        const frequency = 1 / chuffInterval(rate);
        let fraction = this.accumulator + dt * frequency;
        if (fraction >= 1 - 1e-9) {
            // Preserve fractional phase across speed changes; clock events are
            // scheduled against Web Audio time, never against WAV duration.
            const offset = Math.max(0, (1 - this.accumulator) / frequency);
            trigger(start + Math.min(dt, offset));
            fraction -= 1;
        }
        this.accumulator = Math.max(0, Math.min(fraction, .999999999));
    }
}

const STEAM_STEP = .05;
const randomInt = (min, max) => min + Math.floor(Math.random() * (max - min + 1));

export class LocomotiveAudio {
    constructor(engine, category, individual = false) {
        this.engine = engine;
        this.category = category;
        this.individual = individual;
        this.cadence = new SteamCadence();
        this.horn = new HornThreePart(engine);
        this.brake = new ThreePart(engine, "brake", 80, 81, 82, { fullIntro:true });
        this.diesel = new DieselThreePart(engine);
        this.mode = individual ? "custom" : "pack";
        this.throttle = 0;
        this.applied = 0;
        this.power = false;
        this.neutral = false;
        this.braking = false;
        this.shuttingDown = false;
        this.bell = null;
        this.bellWanted = false;
        this.chatter = false;
        this.nextChatter = Infinity;
        this.chatterBag = [];
        this.idle = null;
        this.moving = null;
        this.idleState = "off";
        this.idleDue = Infinity;
        this.arrival = false;
        this.notch = 0;
        this.notchDue = 0;
        this.grade = null;
        this.hornPulseDue = Infinity;
        this.raw = null;
        this.clock = engine.now + .03;
        this.timer = null;
    }

    has(id) { return this.engine.has(id); }
    hasAll(ids) { return ids.every(id => this.has(id)); }
    get steamMode() { return this.mode === "chuff" || this.mode === "steam" || (this.mode === "pack" && this.category === "steam"); }
    get dieselMode() { return this.mode === "diesel" || (this.mode === "pack" && this.category === "diesel"); }
    get hasChuffs() { return CHUFF_TRACKS.some(id => this.has(id)); }
    get hasSteam() { return this.hasChuffs || [93,94,95,190].some(id => this.has(id)); }
    get hasDiesel() { return trackRange(100,108).some(id => this.has(id)); }
    get hasHorn() { return this.hasAll([211,212,213]); }
    get hasBrake() { return this.hasAll([80,81,82]); }
    get hasChatter() { return this.individual ? trackRange(300,399).some(id => this.has(id)) : this.has(300); }

    run() {
        if (this.timer !== null) return;
        this.timer = setInterval(() => this.pump(), 20);
        this.pump();
    }
    pump() {
        if (this.engine.context.state !== "running") return;
        const now = this.engine.now;
        // No catch-up barrage after latency, suspension or a hidden tab.
        if (this.clock < now - .1) this.clock = now + .01;
        while (this.clock <= now + .07) {
            this.tick(this.clock, STEAM_STEP);
            this.clock += STEAM_STEP;
        }
    }

    setThrottle(value) {
        this.throttle = clamp(Number(value), 0, 100);
        if (!this.braking && !this.shuttingDown) this.applied = this.neutral ? 0 : this.throttle;
    }

    setNeutral(value) {
        this.neutral = !!value;
        if (!this.braking && !this.shuttingDown) this.applied = this.neutral ? 0 : this.throttle;
    }

    setPower(value) {
        if (value) {
            if (this.shuttingDown || (this.dieselMode && this.diesel.state === "outro")) return;
            this.power = true;
            if (this.dieselMode && this.hasDiesel && !this.diesel.active) {
                this.notch = 0;
                this.diesel.sustain = this.dieselTrack(0);
                if(!this.diesel.start()){this.power=false;return;}
                this.notchDue = this.diesel.voice.when + .9;
            }
        } else if (this.dieselMode && this.power) {
            this.shuttingDown = true;
            this.throttle = 0;
            this.neutral = false;
            // PMT completes 0090 before initiating shutdown braking.
            if(this.diesel.state!=="intro"){
                if(this.applied>0)this.setBrake(true);
                else if(!this.brake.active){this.power=false;this.diesel.release();}
            }
        } else {
            this.power = false;
            this.setThrottle(0);
            this.resetSteam();
        }
    }

    setBrake(value) {
        this.braking = !!value;
        if (value && this.hasBrake) this.brake.start();
        if (!value) { this.brake.release(); this.throttle = Math.round(this.applied); }
    }
    setHorn(value, manual = true, when = this.engine.now) {
        const overriding = manual && !!this.grade && value;
        if (manual) { this.cancelGrade(overriding); this.hornPulseDue = Infinity; }
        if (!this.hasHorn) return;
        if (value) {
            if(!this.horn.start(when,overriding) && overriding)this.horn.cancelGrade();
        } else this.horn.release(when);
    }
    setBell(value, manual = true) {
        if (manual) this.cancelGrade();
        if (!this.has(202)) return;
        this.bellWanted = value;
        if (value && !this.bell) this.bell = this.engine.resumeNatural("bell") || this.engine.play(202,"bell",{loop:true,smooth:false});
        if (!value && this.bell) { this.engine.naturalStop(this.bell); this.bell = null; }
    }

    pulseHorn(seconds) {
        this.setHorn(true);
        this.hornPulseDue = Math.max(this.engine.now,this.horn.voice?.when ?? 0) + seconds;
    }

    startGrade() {
        if (!this.hasHorn) return;
        // Retain a sounding horn until the new sample-matched phrase starts.
        // If admission fails, preserve the existing phrase and bell state.
        const voice=this.horn.startGrade();
        if(!voice)return;
        this.hornPulseDue = Infinity;
        this.grade={voice,bellUntil:voice.when+13,hornDone:false};
        this.setBell(true,false);
    }

    cancelGrade(replaceHorn = false) {
        if (!this.grade) return;
        this.grade = null;
        if(!replaceHorn)this.horn.cancelGrade();
        this.setBell(false,false);
    }
    updateGrade(now) {
        if(!this.grade)return;
        const g=this.grade;
        g.hornDone=this.engine.now>=g.voice.end;
        if(this.engine.now>=g.bellUntil) {
            this.setBell(false,false);
            if(g.hornDone)this.grade=null;
        }
    }

    setChatter(value) {
        this.chatter = !!value;
        this.nextChatter = value ? this.engine.now : Infinity;
        if (!value) this.engine.stopGroup("chatter");
    }
    chatterTick(now) {
        if (!this.chatter || now < this.nextChatter) return;
        if (!this.chatterBag.length) {
            // Firmware scans consecutive 0300+ tracks until the first missing.
            const ids = [];
            for (let i=300; i<400 && this.has(i); i++) ids.push(i);
            if (!ids.length && this.individual) ids.push(...trackRange(300,399).filter(i=>this.has(i)));
            for (let i=ids.length-1; i>0; i--) {
                const j=randomInt(0,i); [ids[i],ids[j]]=[ids[j],ids[i]];
            }
            this.chatterBag=ids;
        }
        if (this.chatterBag.length) this.engine.play(this.chatterBag.pop(),"chatter",{when:now});
        this.nextChatter=now+randomInt(3,9)*10;
    }

    dieselTrack(band) {
        const requested=100+band;
        return this.has(requested) ? requested : this.has(101) ? 101 : this.individual ? trackRange(100,108).find(id=>this.has(id)) : 101;
    }
    dieselTick(now) {
        this.diesel.tick(now);
        if (this.shuttingDown) {
            if(this.diesel.state==="intro")return;
            if(this.power && this.applied>0 && !this.braking)this.setBrake(true);
            if (this.applied <= 0 && !this.brake.active && this.power) {
                this.power=false;
                this.diesel.release(now);
            }
            if (!this.diesel.active && !this.power) this.shuttingDown=false;
        }
        // The firmware keeps the prime mover following motion demand during
        // shutdown braking, then plays 0091 once 0082 has finished.
        if (!this.power || this.diesel.state !== "sustain" || now < this.notchDue || now < this.diesel.busyUntil) return;
        const target=primeBand(this.neutral ? this.throttle : this.applied);
        if (target === this.notch) return;
        const previous=this.notch,next=previous+Math.sign(target-previous);
        if(!this.diesel.retarget(this.dieselTrack(next),now)){
            this.notchDue=now+.25;return;
        }
        this.notch=next;
        // Do not truncate the 1.0s glide + handoff when the next 1.1s
        // upward command arrives. Latest demand is re-evaluated after
        // the audible transition; firmware delays remain minimums.
        this.notchDue=Math.max(now+primeStepDelay(previous,next),
            this.diesel.voice.when+primeStepDelay(previous,next),this.diesel.busyUntil);
    }

    resetSteam() {
        this.engine.stopGroup("chuff");
        this.engine.stopGroup("moving");
        this.engine.stopGroup("idle");
        this.engine.stopGroup("steamfx");
        this.cadence.reset();
        this.idle=null; this.moving=null;
        this.idleState="off"; this.idleDue=Infinity; this.arrival=false;
    }

    steamTick(now, dt) {
        if (!this.power) return;
        const speed=this.applied;
        if (speed > 0) {
            if (this.idle) { this.engine.stop(this.idle,now,.08); this.idle=null; }
            if (this.idleState !== "off") {
                this.engine.stopGroup("steamfx",now,.03);
                this.idleState="off";
            }
            if (this.brake.active) this.arrival=true;
            this.cadence.advance(speed,now,dt,(id,when,band)=>{
                if (!this.has(id)) {
                    // Partial individual collections may contain only a subset;
                    // audition them at the requested cadence rather than silence.
                    if (!this.individual) return;
                    const base=[100,120,140][band-1];
                    const candidates=CHUFF_TRACKS.filter(x=>this.has(x));
                    const local=candidates.filter(x=>x>=base&&x<base+16);
                    const available=local.length?local:candidates;
                    if (!available.length) return;
                    id=available[(id-base)%available.length];
                }
                this.engine.play(id,"chuff",{when,fade:.005});
            });
            if (!this.moving && this.has(190)) this.moving=this.engine.play(190,"moving",{when:now,loop:true,relative:bedVolume(this.cadence.speed),fade:.1});
            this.engine.setRelative(this.moving,bedVolume(this.cadence.speed),.35,now);
            return;
        }
        if (this.cadence.speed) {
            this.engine.stopGroup("chuff",now,.025);
            this.cadence.reset();
        }
        if (this.moving) { this.engine.stop(this.moving,now,.1); this.moving=null; }
        if (!this.idle && this.has(95)) this.idle=this.engine.play(95,"idle",{when:now,loop:true,fade:.1});
        if (!this.hasAll([93,94])) return;
        if (this.idleState === "off") {
            if (this.arrival && this.brake.active) return;
            if (this.arrival) {
                this.arrival=false;
                this.engine.play(94,"steamfx",{when:now});
                this.idleState="release"; this.idleDue=now+this.engine.duration(94);
            } else {
                this.idleState="wait"; this.idleDue=now+5;
            }
        } else if (now>=this.idleDue) {
            if (this.idleState==="wait") {
                const duration=this.engine.duration(93);
                const segment=duration<=2 ? duration : 2+randomInt(0,Math.floor((duration-2)/.25))*.25;
                this.engine.play(93,"steamfx",{when:now});
                this.idleState="event"; this.idleDue=now+segment;
            } else if (this.idleState==="event") {
                this.engine.stopGroup("steamfx",now,.03);
                this.engine.play(94,"steamfx",{when:now,fade:.015});
                this.idleState="release"; this.idleDue=now+this.engine.duration(94);
            } else {
                this.idleState="wait"; this.idleDue=now+randomInt(20,60);
            }
        }
    }

    tick(now, dt) {
        this.updateGrade(now);
        if (now >= this.hornPulseDue) {
            const due = this.hornPulseDue;
            this.hornPulseDue = Infinity;
            this.setHorn(false,false,due);
        }
        this.horn.tick(now);
        this.brake.tick(now);
        if (this.braking) {
            // Preview-only deceleration, not PMT's motor/brake model.
            if (this.applied > 0) {
                if (this.steamMode) this.arrival=true;
                this.applied=Math.max(0,this.applied-25*dt);
            }
            if (this.applied<=0 && (this.mode==="pack" || this.dieselMode || this.steamMode)) this.setBrake(false);
        }
        if (this.dieselMode) this.dieselTick(now);
        if (this.steamMode) this.steamTick(now,dt);
        this.chatterTick(now);
    }

    previewRaw(file, loop) {
        this.engine.stopGroup("raw");
        this.raw=this.engine.play(file,"raw",{loop,smooth:loop});
    }

    stop() {
        this.cancelGrade();
        this.hornPulseDue=Infinity;
        this.horn.reset(); this.brake.reset(); this.diesel.reset();
        this.resetSteam();
        this.engine.stopAll();
        this.power=false; this.shuttingDown=false; this.braking=false;
        this.throttle=0; this.applied=0; this.neutral=false;
        this.bell=null; this.bellWanted=false; this.chatter=false; this.nextChatter=Infinity;
        this.chatterBag=[]; this.raw=null; this.notch=0;
    }

    dispose() {
        if (this.timer!==null) clearInterval(this.timer);
        this.timer=null;
        this.stop();
    }
}
