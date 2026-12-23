// Horn/whistle 0211/0212/0213, independent of the diesel and brake engines.
// PMT FW 5.0.2 r381 reference: managed three-part ingress search (450 ms),
// content-based crossfade, release grace (40 ms) and direct intro-to-outro.
// This is browser PCM preparation, not a byte-for-byte ESP32 DSP port.
import { clamp } from "./pmt-audio-engine.js";

const INGRESS_SECONDS = .45;
const RELEASE_GRACE = .04;
const CLOCK_LEAD = .015;
const frames = (seconds, rate) => Math.round(seconds * rate);
const align = (seconds, rate) => Math.ceil(seconds * rate - 1e-7) / rate;

// decodeAudioData normally already uses the context sample rate. Normalize
// mixed-rate/channel individual assignments as well, without altering files.
function pcm(buffer, rate, channels) {
    const length = Math.max(1, Math.round(buffer.duration * rate));
    return Array.from({ length: channels }, (_, ch) => {
        const source = buffer.getChannelData(Math.min(ch, buffer.numberOfChannels - 1));
        if (buffer.sampleRate === rate) return source;
        const data = new Float32Array(length);
        for (let i = 0; i < length; i++) {
            const p = i * buffer.sampleRate / rate;
            const lo = Math.min(source.length - 1, Math.floor(p));
            const hi = Math.min(source.length - 1, lo + 1);
            data[i] = source[lo] + (source[hi] - source[lo]) * (p - Math.floor(p));
        }
        return data;
    });
}

function makeBuffer(context, data, rate) {
    const buffer = context.createBuffer(data.length, data[0].length, rate);
    data.forEach((channel, ch) => buffer.getChannelData(ch).set(channel));
    return buffer;
}

// Compare corresponding PCM, including phase and relative signal level.
// Sparse coarse search plus sample-granular refinement bounds CPU work even
// at 48 kHz. All channels contribute; no frequency/pitch alteration.
function stats(a, ai, b, bi, n, stride = 1) {
    let aa = 0, bb = 0, ab = 0, diff = 0;
    for (let ch = 0; ch < a.length; ch++) {
        const x = a[ch], y = b[ch];
        for (let i = 0; i < n; i += stride) {
            const l = x[ai + i], r = y[bi + i];
            aa += l*l; bb += r*r; ab += l*r;
            diff += (l-r)*(l-r);
        }
    }
    const correlation = aa > 1e-12 && bb > 1e-12 ? clamp(ab / Math.sqrt(aa*bb), -1, 1) : 0;
    return { correlation, error: diff / Math.max(aa + bb, 1e-12) };
}

// Search either the incoming head (attack/loop seams), or the outgoing time
// (release). Keep the authored release head, and prefer earlier good joins.
function match(a, ai, b, bi, n, search, rate, moveOutgoing = false) {
    let best = 0, bestScore = Infinity;
    const stride = Math.max(1, Math.floor(n / 256));
    const step = Math.max(1, frames(.001, rate));
    const evaluate = offset => {
        const x = ai + (moveOutgoing ? offset : 0), y = bi + (moveOutgoing ? 0 : offset);
        const { error } = stats(a,x,b,y,n,stride);
        // A strong overall match can still hide a momentary phase reversal
        // near the middle of the blend. Penalize local mismatch there.
        const window = Math.max(1,Math.floor(n/5));
        let local = 0;
        for (let i=window;i+window<=n-window;i+=window)
            local = Math.max(local,stats(a,x+i,b,y+i,window,stride).error);
        const score = .65*error + .35*local + .12 * offset / Math.max(1, search);
        if (score < bestScore) { bestScore = score; best = offset; }
    };
    for (let offset = 0; offset <= search; offset += step) evaluate(offset);
    evaluate(search);
    const coarse = best;
    for (let offset = Math.max(0, coarse-step); offset <= Math.min(search, coarse+step); offset++) evaluate(offset);
    return best;
}

// A smoothed linear mix for correlated waves; near equal-power for unrelated
// waves. Limit compensation to sqrt(2), never boost an anti-phase cancellation
// without bound. Endpoints are exactly the original samples at their times.
function blend(target, ti, a, ai, b, bi, n) {
    if (n < 2) return;
    // Use the correlation of this overlap across all channels.
    const rho = Math.max(0, stats(a, ai, b, bi, n).correlation);
    for (let i = 0; i < n; i++) {
        const x = i / (n - 1), t = x*x*(3-2*x);
        const g = 1 / Math.sqrt((1-t)**2 + t*t + 2*rho*t*(1-t));
        for (let ch = 0; ch < target.length; ch++)
            target[ch][ti+i] = g * ((1-t)*a[ch][ai+i] + t*b[ch][bi+i]);
    }
}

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

function voiceWindow(voice, frame, count) {
    const source = voice.source, buffer = source.buffer;
    const rate = buffer.sampleRate;
    const start = frames(source.loopStart, rate);
    const end = frames(source.loopEnd, rate);
    return Array.from({ length:buffer.numberOfChannels }, (_, ch) => {
        const data = buffer.getChannelData(ch), values = new Float32Array(count);
        for (let i=0; i<count; i++) {
            let p = frame+i;
            if (source.loop && p >= end) p = start + (p-start) % (end-start);
            if (p >= 0 && p < data.length) values[i] = data[p];
        }
        return values;
    });
}

// A release buffer begins with the actual outgoing audio at the handoff
// clock, then blends into 0213. It ends with the complete authored tail,
// unless a scheduled crossing blast needs to leave a deliberate quiet gap.
function prepareRelease(context, prepared, voice, earliest, endBy) {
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
        const fade = Math.min(length,frames(.06,rate));
        for (const c of result) for (let i=0;i<fade;i++)
            c[length-fade+i] *= fade > 1 ? 1-i/(fade-1) : 0;
    }
    return { when, shape:{ buffer:makeBuffer(context,result,rate), start:0 } };
}

// If the user re-presses while a release is still audible, start a fresh
// attack but join its head from the currently playing sample, not silence.
function prepareRestart(context, prepared, outgoing, at) {
    const { rate, held } = prepared;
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
            return;
        }
        const prepared = this.prepare();
        if (!prepared) return;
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
        if (!voice) return;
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
        if (this.state === "outro" && this.engine.now >= this.voice.end) {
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
