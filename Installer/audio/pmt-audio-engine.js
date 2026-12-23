// Browser playback adapter. Timing is expressed in AudioContext seconds.
// PMT FW 5.0.2 r381: RhythmicOneShot, NaturalLoop, BackgroundLoop,
// ManagedThreePart. Browser gain/limiter and splice smoothing approximate DSP.
import { four } from "./pmt-sound-pack.js";

export const clamp = (n, low, high) => Math.max(low, Math.min(high, n));
const GROUP_SETS = { horn:"horn", bell:"bell", brake:"brake", chatter:"cab", diesel:"prime", chuff:"chuff", moving:"prime", idle:"steambg", steamfx:"steamfx" };

export class AudioEngine {
    constructor(context, catalog) {
        this.context = context;
        this.catalog = catalog;
        this.buffers = new Map();
        this.loops = new Map();
        this.voices = new Set();
        this.master = context.createGain();
        this.master.gain.value = 0.55;
        this.limiter = context.createDynamicsCompressor();
        this.limiter.threshold.value = -4;
        this.limiter.knee.value = 8;
        this.limiter.ratio.value = 16;
        this.limiter.attack.value = 0.003;
        this.limiter.release.value = 0.12;
        this.master.connect(this.limiter).connect(context.destination);
        this.closed = false;
    }

    async decode(progress = () => {}, signal) {
        const errors = [];
        let decodedBytes = 0;
        for (const [i, file] of this.catalog.wavs.entries()) {
            if (this.closed || signal?.aborted) throw new DOMException("Preview closed", "AbortError");
            progress(i + 1, this.catalog.wavs.length);
            try {
                const buffer = await this.context.decodeAudioData(file.bytes.buffer.slice(file.bytes.byteOffset, file.bytes.byteOffset + file.bytes.byteLength));
                if (signal?.aborted || this.closed) throw new DOMException("Preview closed", "AbortError");
                const size = buffer.length * buffer.numberOfChannels * 4;
                if (decodedBytes + size > 160 * 1024 * 1024) throw new Error("Decoded memory limit exceeded.");
                decodedBytes += size;
                this.buffers.set(file, buffer);
            } catch (error) {
                if (signal?.aborted || this.closed) throw error;
                errors.push(file.path + ": " + (error.message || "WAV could not be decoded"));
            }
        }
        for (const [track, file] of this.catalog.tracks) if (!this.buffers.has(file)) this.catalog.tracks.delete(track);
        if (!this.buffers.size) throw new Error("None of the WAV files could be decoded.");
        return errors;
    }

    get now() { return this.context.currentTime; }
    getTrack(id) { return this.catalog.tracks.get(id); }
    has(id) { return this.buffers.has(this.getTrack(id)); }
    duration(id) { return this.buffers.get(this.getTrack(id))?.duration || 0; }
    setVolume(value) { this.master.gain.setTargetAtTime(clamp(value, 0, 1), this.now, 0.02); }

    // Blend the last 15 ms into the first 15 ms, then wrap to the end of
    // the blended head. The initial playback still begins at the authored start.
    loopBuffer(file) {
        if (this.loops.has(file)) return this.loops.get(file);
        const original = this.buffers.get(file);
        const n = Math.min(Math.round(original.sampleRate * .015), Math.floor(original.length / 5));
        if (n < 2) return { buffer: original, start: 0 };
        const buffer = this.context.createBuffer(original.numberOfChannels, original.length, original.sampleRate);
        for (let ch = 0; ch < original.numberOfChannels; ch++) {
            const source = original.getChannelData(ch);
            const target = buffer.getChannelData(ch);
            target.set(source);
            for (let i = 0; i < n; i++) {
                const x = i / (n - 1), blend = x * x * (3 - 2 * x);
                target[original.length - n + i] = source[original.length - n + i] * (1 - blend) + source[i] * blend;
            }
        }
        const result = { buffer, start: n / original.sampleRate };
        if (this.loops.size >= 16) this.loops.delete(this.loops.keys().next().value);
        this.loops.set(file, result);
        return result;
    }

    offsetGain(file, group, relative) {
        const groupName = GROUP_SETS[group];
        const key = groupName ? groupName + ".set" : file.track !== null ? four(file.track) + ".set" : "";
        return clamp(relative * 100 + (this.catalog.offsets.get(key) || 0), 0, 200) / 100;
    }

    play(idOrFile, group, options = {}) {
        const file = typeof idOrFile === "number" ? this.getTrack(idOrFile) : idOrFile;
        const original = this.buffers.get(file);
        if (this.closed || !original) return null;
        let when = Math.max(this.now, options.when ?? this.now);
        const active = [...this.voices].filter(v => !v.stopping && v.end > when);
        if (group === "chuff") {
            const chuffs = active.filter(v => v.group === group);
            if (chuffs.length >= 5) this.stop(chuffs[0], when, .025);
        }
        // Limit unrelated sustained/one-shot sounds. Preserve managed effects
        // and rhythmic events rather than letting raw samples consume all voices.
        const live = active.filter(v => !v.stopping);
        if (live.length >= 13) {
            const victim = live.find(v => v.group === "chuff") || live.find(v => v.group === "raw" || v.group === "chatter");
            if (!victim) return null;
            this.stop(victim, when, .025);
        }
        const source = this.context.createBufferSource();
        const shape = options.prepared ?? (options.loop && options.smooth !== false ? this.loopBuffer(file) : { buffer: original, start: 0 });
        source.buffer = shape.buffer;
        source.loop = !!options.loop;
        source.loopStart = shape.start;
        source.loopEnd = shape.buffer.duration;
        const envelope = this.context.createGain();
        const level = this.context.createGain();
        const relative = options.relative ?? 1;
        level.gain.value = this.offsetGain(file, group, relative);
        const fade = Math.min(options.fade ?? .005, shape.buffer.duration / 3);
        envelope.gain.setValueAtTime(fade ? 0 : 1, when);
        if (fade) envelope.gain.linearRampToValueAtTime(1, when + fade);
        source.connect(envelope).connect(level).connect(this.master);
        const voice = { source, envelope, level, file, group, when, end: options.loop ? Infinity : when + shape.buffer.duration, stopping:false };
        this.voices.add(voice);
        source.onended = () => {
            this.voices.delete(voice);
            source.disconnect(); envelope.disconnect(); level.disconnect();
        };
        source.start(when);
        return voice;
    }

    setRelative(voice, relative, ramp = .35, when = this.now) {
        if (!voice || voice.stopping) return;
        voice.level.gain.setTargetAtTime(this.offsetGain(voice.file, voice.group, relative), Math.max(when, this.now), Math.max(.001, ramp / 3));
    }

    stop(voice, when = this.now, fade = .015) {
        if (!voice || voice.stopping || !this.voices.has(voice) || voice.end <= when) return;
        voice.stopping = true;
        when = Math.max(this.now, when);
        const param = voice.envelope.gain;
        try {
            if (when <= voice.when) {
                voice.source.stop(when);
                voice.end = when;
                return;
            }
            if (typeof param.cancelAndHoldAtTime === "function") param.cancelAndHoldAtTime(when);
            else { param.cancelScheduledValues(when); param.setValueAtTime(param.value, when); }
            const end = Math.min(voice.end, when + fade);
            param.linearRampToValueAtTime(0, end);
            voice.source.stop(end);
            voice.end = end;
        } catch { /* source already ended */ }
    }

    // Managed horn/diesel PCM joins contain their own envelope; this stops the outgoing
    // source exactly at the replacement's start, including a pending stop.
    stopAt(voice, when = this.now) {
        if (!voice || !this.voices.has(voice)) return;
        const end = Math.max(this.now, when);
        if (voice.end <= end) return;
        try {
            voice.source.stop(end);
            voice.stopping = true;
            voice.end = end;
        } catch { /* source already ended */ }
    }

    naturalStop(voice) {
        if (!voice || voice.stopping) return;
        voice.source.loop = false;
        voice.naturalStopping = true;
        voice.stopping = true;
        voice.end = this.now + voice.source.buffer.duration;
    }

    resumeNatural(group) {
        const voice = [...this.voices].find(v => v.group === group && v.naturalStopping);
        if (!voice) return null;
        voice.source.loop = true;
        voice.naturalStopping = false;
        voice.stopping = false;
        voice.end = Infinity;
        return voice;
    }

    stopGroup(group, when = this.now, fade = .015) {
        for (const voice of this.voices) if (voice.group === group) this.stop(voice, when, fade);
    }

    stopAll() {
        // Hard cancellation is needed even for voices already fading or naturally stopping.
        for (const voice of this.voices) {
            try { voice.source.stop(this.now); } catch { /* already ended */ }
        }
        this.voices.clear();
    }

    async close() {
        if (this.closed) return;
        this.closed = true;
        this.stopAll();
        this.buffers.clear(); this.loops.clear();
        this.master.disconnect(); this.limiter.disconnect();
        if (this.context.state !== "closed") await this.context.close().catch(() => {});
    }
}

// Generic attack/sustain/release controller used by the brake engine.
// The firmware's exact content-derived splice and .csh DSP are not emulated;
// start/stop lifecycle and sound selection are kept, with bounded crossfades.
export class ThreePart {
    constructor(engine, group, intro, sustain, outro, options = {}) {
        Object.assign(this, { engine, group, intro, sustain, outro, options });
        this.state = "off";
        this.desired = false;
        this.releaseAt = Infinity;
        this.voice = null;
        this.transitionAt = Infinity;
    }

    get active() { return this.state !== "off"; }
    start(when = this.engine.now) {
        this.desired = true;
        this.releaseAt = Infinity;
        if (this.state === "intro" || this.state === "sustain") return;
        if (this.state === "outro") this.engine.stop(this.voice, when, .025);
        this.state = "intro";
        const duration = this.engine.duration(this.intro);
        const overlap = this.options.fullIntro ? 0 : Math.min(.035, duration / 4);
        this.voice = this.engine.play(this.intro, this.group, { when, fade:.005 });
        this.transitionAt = when + Math.max(0, duration - overlap);
        if (!duration || !this.voice) this.enterSustain(when);
    }

    enterSustain(when) {
        const previous = this.voice;
        this.state = "sustain";
        this.voice = this.engine.play(this.sustain, this.group, { when, loop:true, fade: this.options.fullIntro ? .005 : .035 });
        this.sustainAt = when;
        if (previous && !this.options.fullIntro) this.engine.stop(previous, when, .035);
        this.transitionAt = Infinity;
    }

    release(when = this.engine.now) {
        if (!this.desired) return;
        this.desired = false;
        this.releaseAt = when + (this.options.grace ?? .04);
    }

    retarget(track, when) {
        if (this.sustain === track) return;
        this.sustain = track;
        if (this.state !== "sustain") return;
        const previous = this.voice;
        this.voice = this.engine.play(track, this.group, { when, loop:true, fade:.11 });
        if (this.voice) this.engine.stop(previous, when, .11);
        else this.voice = previous;
    }

    tick(now) {
        if (this.state === "intro" && now >= this.transitionAt) this.enterSustain(Math.max(this.engine.now, this.transitionAt));
        if (this.state === "sustain" && !this.desired && now >= Math.max(this.releaseAt, this.sustainAt + .04)) {
            const when = Math.max(this.engine.now, this.releaseAt, this.sustainAt + .04);
            const previous = this.voice;
            this.voice = this.engine.play(this.outro, this.group, { when, fade:.035 });
            this.engine.stop(previous, when, .035);
            this.state = "outro";
            this.transitionAt = when + this.engine.duration(this.outro);
        }
        if (this.state === "outro" && now >= this.transitionAt) {
            this.state = "off";
            this.voice = null;
        }
    }

    reset() {
        this.engine.stopGroup(this.group);
        this.state = "off";
        this.desired = false;
        this.releaseAt = Infinity;
        this.voice = null;
    }
}
