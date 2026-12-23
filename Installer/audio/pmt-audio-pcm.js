// Shared decoded-PCM helpers for managed horn and diesel playback.
import { clamp } from "./pmt-audio-engine.js";

export const frames = (seconds, rate) => Math.round(seconds * rate);
export const align = (seconds, rate) => Math.ceil(seconds * rate - 1e-7) / rate;

// decodeAudioData normally already uses the context sample rate. Normalize
// mixed-rate/channel individual assignments as well, without altering files.
export function pcm(buffer, rate, channels) {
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

export function makeBuffer(context, data, rate) {
    const buffer = context.createBuffer(data.length, data[0].length, rate);
    data.forEach((channel, ch) => buffer.getChannelData(ch).set(channel));
    return buffer;
}

// Compare corresponding PCM, including phase and relative signal level.
// Sparse coarse search plus sample-granular refinement bounds CPU work even
// at 48 kHz. All channels contribute; no frequency/pitch alteration.
export function stats(a, ai, b, bi, n, stride = 1) {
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
export function match(a, ai, b, bi, n, search, rate, moveOutgoing = false) {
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
export function blend(target, ti, a, ai, b, bi, n) {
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

export function voiceWindow(voice, frame, count) {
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

