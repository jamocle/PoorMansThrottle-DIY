// Horn/whistle 0211/0212/0213, independent of the diesel and brake engines.
// PMT FW 5.0.2 r381 reference: managed three-part ingress search (450 ms),
// content-based crossfade, release grace (40 ms) and direct intro-to-outro.
// This is browser PCM preparation, not a byte-for-byte ESP32 DSP port.
import { align, frames, pcm, makeBuffer, match, blend, voiceWindow } from "./pmt-audio-pcm.js";

const INGRESS_SECONDS = .45;
const RELEASE_GRACE = .04;
const CLOCK_LEAD = .015;
function overlap(rate, a, b) {
    return Math.max(0, Math.min(frames(.045, rate), Math.floor(a / 3), Math.floor(b / 3)));
}

// Build one cyclic sustain: tail overlaps a phase-compatible early head,
// then the loop resumes immediately after that head. Its duration is based
// on the original recording (minus just the matched ingress and overlap).
export function prepareHorn(context, attack, sustain, release) {
    const rate = context.sampleRate || sustain.sampleRate;
    const channels = Math.max(attack.numberOfChannels, sustain.numberOfChannels, release.numberOfChannels);
    const a = pcm(attack, rate, channels), s = pcm(sustain, rate, channels), r = pcm(release, rate, channels);
    const al = a[0].length, sl = s[0].length;
    const seam = overlap(rate, sl, sl);
    const head = seam >= 2 ? match(s, sl-seam, s, 0, seam,
        Math.max(0, Math.min(frames(.12, rate), Math.floor(sl/3)-seam)), rate) : 0;
    const cycleStart = seam >= 2 ? head+seam : 0;
    const cycle = s.map(c => c.slice(cycleStart));
    if (seam >= 2) blend(cycle, cycle[0].length-seam, s, sl-seam, s, head, seam);
    const cl = cycle[0].length;
    const n = overlap(rate, al, cl);
    const ingress = n >= 2 ? match(a, al-n, cycle, 0, n,
        Math.max(0, Math.min(frames(INGRESS_SECONDS, rate)-cycleStart, cl-n)), rate) : 0;
    // Rotate the already seamless cycle to begin at the selected ingress.
    // The first copy receives the attack overlap; the second is unmodified
    // and becomes the native repeating region. No JS timer controls either
    // handoff or loop wrap.
    const used = n >= 2 ? n : 0;
    const introFrames = al;
    const loopStart = al-used+cl;
    const rotated = cycle.map(c => {
        const data = new Float32Array(cl);
        data.set(c.subarray(ingress));
        data.set(c.subarray(0, ingress), cl-ingress);
        return data;
    });
    const result = rotated.map((c, ch) => {
        const data = new Float32Array(loopStart+cl);
        data.set(a[ch]);
        data.set(c, al-used);
        data.set(c, loopStart);
        return data;
    });
    if (used) blend(result, al-used, a, al-used, rotated, 0, used);
    return {
        rate, introFrames, attackOverlap:used, ingress, seam, cycleStart,
        release:r, held:{ buffer:makeBuffer(context,result,rate), start:loopStart/rate }
    };
}

// A release buffer begins with the actual outgoing audio at the handoff
// clock, then blends into 0213. It ends with the complete authored tail,
// unless a scheduled crossing blast needs to leave a deliberate quiet gap.
function prepareRelease(context, prepared, voice, earliest, endBy, taperSeconds = .06) {
    const { rate, release } = prepared;
    const n = overlap(rate, release[0].length, prepared.introFrames);
    const search = frames(.025, rate);
    const base = frames(earliest-voice.when, rate);
    const outgoing = voiceWindow(voice, base, n+search);
    const delay = n >= 2 ? match(outgoing, 0, release, 0, n, search, rate, true) : 0;
    const when = earliest+delay/rate;
    const available = Number.isFinite(endBy) ? Math.max(1, Math.floor((endBy-when)*rate)) : release[0].length;
    const length = Math.min(release[0].length, available);
    const result = release.map(c => c.slice(0,length));
    if (n >= 2) blend(result,0,outgoing,delay,release,0,Math.min(n,length));
    if (length < release[0].length) {
        const fade = Math.min(length,frames(taperSeconds,rate));
        for (const c of result) for (let i=0;i<fade;i++) {
            const x = fade > 1 ? i/(fade-1) : 1;
            c[length-fade+i] *= taperSeconds > .06 ? 1-x*x*(3-2*x) : 1-x;
        }
    }
    return { when, shape:{ buffer:makeBuffer(context,result,rate), start:0 } };
}

// PMT crossing: 2.0, 2.0, 0.6, 2.5 s requests with 0.4 s off
// intervals. Render every attack/loop/release on one PCM clock so browser
// scheduler jitter cannot insert a break, skip a blast or shift a gap.
export const GRADE_STARTS = [0,2.4,4.8,5.8];
export const GRADE_HOLDS = [2,2,.6,2.5];

export function prepareGrade(context, prepared) {
    const { rate, held } = prepared;
    const virtual = {when:0,source:{buffer:held.buffer,loop:true,loopStart:held.start,loopEnd:held.buffer.duration}};
    const bursts = GRADE_STARTS.map((time,i)=>{
        const start = frames(time,rate);
        const hold = GRADE_HOLDS[i];
        // Keep PMT manual release grace; for the first three blasts fit a
        // naturally tapered release into the command gap, leaving 60 ms
        // quiet before re-attack. Final 0213 plays to its authored end.
        const cutoff = i<3 ? GRADE_STARTS[i+1]-time-.06 : Infinity;
        const release = prepareRelease(context,prepared,virtual,align(hold+RELEASE_GRACE,rate),cutoff,.18);
        const releaseFrame = frames(release.when,rate);
        const body = voiceWindow(virtual,0,releaseFrame);
        const tail = release.shape.buffer;
        return {start,releaseFrame,body,tail,end:start+releaseFrame+tail.length};
    });
    const length = bursts.at(-1).end;
    const data = Array.from({length:held.buffer.numberOfChannels},()=>new Float32Array(length));
    for (const burst of bursts) {
        const fade = Math.min(frames(.005,rate),burst.body[0].length);
        for (let ch=0;ch<data.length;ch++) {
            const body=burst.body[ch];
            for(let i=0;i<fade;i++)body[i]*=i/Math.max(1,fade-1);
            data[ch].set(body,burst.start);
            data[ch].set(burst.tail.getChannelData(ch),burst.start+burst.releaseFrame);
        }
    }
    return { shape:{buffer:makeBuffer(context,data,rate),start:0},
        bursts:bursts.map(b=>({start:b.start,release:b.start+b.releaseFrame,end:b.end})),rate };
}

// If the user re-presses while a release is still audible, start a fresh
// attack but join its head from the currently playing sample, not silence.
function prepareRestart(context, prepared, outgoing, at, held = prepared.held) {
    const { rate } = prepared;
    const n = Math.min(frames(.025,rate), Math.floor(prepared.introFrames/3));
    if (n < 2) return held;
    const base = frames(at-outgoing.when,rate);
    const previous = voiceWindow(outgoing,base,n);
    const data = Array.from({length:held.buffer.numberOfChannels},(_,ch)=>held.buffer.getChannelData(ch).slice());
    // Blend to a separate head view: it is read as the unmodified target.
    const head = data.map(c=>c.slice(0,n));
    blend(data,0,previous,0,head,0,n);
    return {buffer:makeBuffer(context,data,rate),start:held.start};
}

export class HornThreePart {
    constructor(engine) {
        this.engine = engine;
        this.state = "off";
        this.voice = null;
        this.previous = null;
        this.desired = false;
        this.releaseAt = Infinity;
        this.endBy = Infinity;
        this.cached = null;
        this.gradeCache = null;
    }
    get active() { return this.state !== "off"; }

    prepare() {
        const inputs = [211,212,213].map(id => this.engine.buffers.get(this.engine.getTrack(id)));
        if (inputs.some(b => !b)) return null;
        if (!this.cached || inputs.some((b,i) => b !== this.cached.inputs[i]))
            this.cached = { inputs, prepared:prepareHorn(this.engine.context,...inputs) };
        return this.cached.prepared;
    }

    start(when = this.engine.now, retrigger = false) {
        if (!retrigger && (this.state === "intro" || this.state === "sustain")) {
            this.desired = true;
            this.releaseAt = Infinity;
            this.endBy = Infinity;
            return true;
        }
        const prepared = this.prepare();
        if (!prepared) return false;
        let at = align(Math.max(when,this.engine.now+CLOCK_LEAD),prepared.rate);
        const old = [this.voice,this.previous].filter(Boolean);
        const outgoing = old.find(v=>v.when<=at && v.end>at);
        let shape = outgoing ? prepareRestart(this.engine.context,prepared,outgoing,at) : prepared.held;
        let matched = !!outgoing;
        if (at <= this.engine.now) {
            // Very slow device: use the safe fade path rather than splice
            // bytes from an expired clock cursor.
            at = align(this.engine.now+CLOCK_LEAD,prepared.rate);
            shape = prepared.held;
            matched = false;
        }
        const voice = this.engine.play(211,"horn",{ when:at, loop:true, prepared:shape, fade:matched?0:.005 });
        if (!voice) return false;
        // Cancel pending and playing horn sources, even if a release had
        // already scheduled their stop time. Keep other audio untouched.
        for (const v of old) {
            if (!matched && v.when<voice.when && !v.stopping) this.engine.stop(v,voice.when,.015);
            else this.engine.stopAt(v,voice.when);
        }
        this.previous = null;
        this.voice = voice;
        this.prepared = prepared;
        this.state = "intro";
        this.desired = true;
        this.releaseAt = Infinity;
        this.endBy = Infinity;
        this.sustainAt = voice.when+prepared.introFrames/prepared.rate;
        return true;
    }

    startGrade(when = this.engine.now) {
        const prepared = this.prepare();
        if (!prepared) return null;
        if (this.gradeCache?.prepared !== prepared)
            this.gradeCache = {prepared,grade:prepareGrade(this.engine.context,prepared)};
        const grade = this.gradeCache.grade;
        const old = [this.voice,this.previous].filter(Boolean);
        let at = align(Math.max(when,this.engine.now+CLOCK_LEAD),prepared.rate);
        const outgoing = old.find(v=>v.when<=at && v.end>at);
        let shape = outgoing ? prepareRestart(this.engine.context,prepared,outgoing,at,grade.shape) : grade.shape;
        let matched = !!outgoing;
        if (at<=this.engine.now) {
            at=align(this.engine.now+CLOCK_LEAD,prepared.rate);
            shape=grade.shape; matched=false;
        }
        const voice=this.engine.play(211,"horn",{when:at,prepared:shape,fade:matched?0:.005});
        if(!voice)return null;
        for(const v of old) {
            if(!matched && v.when<voice.when && !v.stopping)this.engine.stop(v,voice.when,.015);
            else this.engine.stopAt(v,voice.when);
        }
        this.voice=voice; this.previous=null; this.prepared=prepared;
        this.state="crossing"; this.desired=false;
        this.releaseAt=Infinity; this.endBy=Infinity;
        return voice;
    }

    cancelGrade() {
        if(this.state!=="crossing")return;
        this.engine.stop(this.voice,this.engine.now,.035);
        this.state="outro";
    }

    release(when = this.engine.now, endBy = Infinity) {
        if (!this.desired) return;
        this.desired = false;
        this.releaseAt = when+RELEASE_GRACE;
        this.endBy = endBy;
    }

    tick(now) {
        if (this.state === "intro" && now >= this.sustainAt) this.state = "sustain";
        const releaseClock = Number.isFinite(this.endBy) ? now : this.engine.now;
        if ((this.state === "intro" || this.state === "sustain") && !this.desired && releaseClock >= this.releaseAt) {
            const previous = this.voice;
            const { rate } = this.prepared;
            // Keep enough lead to prepare/schedule samples. A short burst
            // may leave the attack directly; there is no mandatory sustain.
            const earliest = align(Math.max(this.releaseAt,this.engine.now+CLOCK_LEAD,previous.when+.01),rate);
            const release = prepareRelease(this.engine.context,this.prepared,previous,earliest,this.endBy);
            // If preparation ran past our deadline, do not join at a stale
            // PCM cursor; retry with more scheduling lead.
            if (release.when <= this.engine.now) {
                // Retry with extra lead if generation was unexpectedly slow
                // (rather than leaving a held horn sounding indefinitely).
                const lead = Math.max(CLOCK_LEAD*2, (this.engine.now-earliest)*2+.015);
                const retry = align(this.engine.now+lead,rate);
                const next = prepareRelease(this.engine.context,this.prepared,previous,retry,this.endBy);
                release.when = next.when; release.shape = next.shape;
            }
            const matched = release.when > this.engine.now;
            const when = matched ? release.when : this.engine.now+CLOCK_LEAD;
            const voice = this.engine.play(213,"horn",{when,prepared:matched?release.shape:undefined,fade:matched?0:.025});
            if (!voice) { this.engine.stop(previous,this.engine.now,.025); this.state="off"; this.voice=null; return; }
            if (matched) this.engine.stopAt(previous,voice.when);
            else this.engine.stop(previous,voice.when,.025);
            if (!matched && Number.isFinite(this.endBy))
                this.engine.stop(voice,Math.max(voice.when,this.endBy-.06),.06);
            this.previous = previous;
            this.voice = voice;
            this.state = "outro";
            this.releaseAt = Infinity;
        }
        if ((this.state === "outro" || this.state === "crossing") && this.engine.now >= this.voice.end) {
            this.state = "off"; this.voice = null; this.previous = null;
        }
    }

    reset() {
        for (const voice of this.engine.voices)
            if (voice.group === "horn") this.engine.stopAt(voice);
        this.state = "off"; this.voice = null; this.previous = null;
        this.desired = false; this.releaseAt = Infinity; this.endBy = Infinity;
    }
}
