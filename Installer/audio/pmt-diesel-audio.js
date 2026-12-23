// PMT 5.0.2 r381 diesel PitchManagedLoop port for the installer preview.
// Firmware reference: analyzePitchSummary, shouldUseManagedOutgoingPitchRamp,
// armManagedOutgoingPitchRamp, deriveManagedNotchPitchHandoffMs, and
// advanceManagedPitchRateRatioQ16 in PmtPlayerAudioBackend.cpp.
// Browser adaptation: render the sample-aligned old/glide/target composite
// into one immutable PCM buffer, then native-loop the unshifted target.
// No timer is responsible for the actual RPM slope or handoff.
import { clamp } from "./pmt-audio-engine.js";
import { align, frames, pcm, makeBuffer, stats, match, blend, voiceWindow } from "./pmt-audio-pcm.js";

export const TAKEOVER_SECONDS = .120;
export const GLIDE_SECONDS = 1;
export const HANDOFF_MIN = .120;
export const HANDOFF_MAX = .300;
const CLOCK_LEAD = .035;
const ANALYSIS_RATE = 22050;
const NOTCHES = Array.from({length:9},(_,i)=>100+i);

// PMT uses normalized autocorrelation, 40–240 Hz, 2048-sample windows,
// 250 ms trimmed edges, five windows and median pitch. Analyze at the
// supplied PMT pack's 22.05 kHz rate even if the browser decoded at 48 kHz.
export function pitchSummary(buffer) {
    const [samples]=pcm(buffer,ANALYSIS_RATE,1);
    const rate=ANALYSIS_RATE, threshold=96/32768, n=2048;
    let first=0,last=samples.length-1;
    while(first<=last && Math.abs(samples[first])<threshold)first++;
    while(last>=first && Math.abs(samples[last])<threshold)last--;
    const trim=Math.floor(rate/4);
    if(last-first>trim*2+n){first+=trim;last-=trim;}
    const available=last-first+1;
    if(available<n)return null;
    const windows=available>=n*4?5:3, accepted=[];
    const minLag=Math.max(8,Math.floor(rate/240));
    const maxLag=Math.min(Math.floor(rate/40),n/2-1);
    for(let w=0;w<windows;w++){
        const base=first+Math.floor((available-n)*w/(windows-1));
        const x=new Float64Array(n),energy=new Float64Array(n+1);
        let mean=0;
        for(let i=0;i<n;i++)mean+=samples[base+i];
        mean/=n;
        for(let i=0;i<n;i++){x[i]=samples[base+i]-mean;energy[i+1]=energy[i]+x[i]*x[i];}
        if(energy[n]<=1e-12)continue;
        let best=0,bestLag=0;
        for(let lag=minLag;lag<=maxLag;lag++){
            const count=n-lag,e0=energy[count],e1=energy[n]-energy[lag];
            if(count<256||e0<=1e-12||e1<=1e-12)continue;
            let dot=0;
            for(let i=0;i<count;i++)dot+=x[i]*x[i+lag];
            const q15=Math.round(clamp(dot/Math.sqrt(e0*e1),0,1)*32768);
            if(q15>best){best=q15;bestLag=lag;}
        }
        const hz=bestLag?Math.round(rate*256/bestLag)/256:0;
        if(best>=8192 && hz>=40 && hz<=240)accepted.push({hz,confidence:best/32768});
    }
    if(!accepted.length)return null;
    accepted.sort((a,b)=>a.hz-b.hz);
    return {hz:accepted[Math.floor(accepted.length/2)].hz,confidence:Math.max(...accepted.map(a=>a.confidence))};
}

const centsBetween=(a,b)=>Math.round(1200*Math.log2(b.hz/a.hz));
const usable=value=>value && value.confidence>=.25 && value.hz>=40 && value.hz<=240;

// Same PMT pitch validation and positive-family-step median fallback. A
// harmonic/octave error in an individual summary must not reverse the glide.
export function planPitch(from,to,summaries) {
    const a=summaries.get(from),b=summaries.get(to);
    if(from===to||!usable(a)||!usable(b))return {ratio:1,cents:0,source:"standard"};
    const direction=Math.sign(to-from),delta=Math.abs(to-from);
    const max=Math.min(720,360*delta);
    const measured=centsBetween(a,b);
    if(Math.sign(measured)===direction && Math.abs(measured)>=6 && Math.abs(measured)<=max)
        return {ratio:b.hz/a.hz,cents:measured,source:"measured"};
    const steps=[];
    for(let i=100;i<108;i++){
        const left=summaries.get(i),right=summaries.get(i+1);
        if(!usable(left)||!usable(right))continue;
        const c=centsBetween(left,right);
        if(c>=6&&c<=360)steps.push(c);
    }
    if(steps.length<2)return {ratio:1,cents:0,source:"standard"};
    steps.sort((x,y)=>x-y);
    const cents=direction*clamp(steps[Math.floor(steps.length/2)]*delta,6,max);
    return {ratio:2**(cents/1200),cents,source:"family-median"};
}

// Matched cyclic PCM. Native repeat begins exactly after the blended head.
export function dieselCycle(buffer,rate,channels) {
    const data=pcm(buffer,rate,channels),length=data[0].length;
    const n=Math.min(frames(.045,rate),Math.floor(length/3));
    if(n<2)return data.map(a=>a.slice());
    const head=match(data,length-n,data,0,n,Math.max(0,Math.min(frames(.12,rate),Math.floor(length/3)-n)),rate);
    const cycle=data.map(a=>a.slice(head+n));
    blend(cycle,cycle[0].length-n,data,length-n,data,head,n);
    return cycle;
}

function repeat(cycle,start,length) {
    const n=cycle[0].length;
    return cycle.map(c=>{
        const result=new Float32Array(length);
        let offset=((start%n)+n)%n,at=0;
        while(at<length){
            const take=Math.min(n-offset,length-at);
            result.set(c.subarray(offset,offset+take),at);
            at+=take;offset=0;
        }
        return result;
    });
}

// Reproduce PMT's linear source-rate ramp: same phase for the first 120 ms,
// then vary source-sample advancement for 1 s, then hold the measured rate
// through the handoff. The target itself always plays at its recorded rate.
export function glideWindow(voice,base,length,hold,ramp,ratio) {
    const source=voice.source,buffer=source.buffer,rate=buffer.sampleRate;
    const loopStart=frames(source.loopStart,rate),loopEnd=frames(source.loopEnd,rate);
    const inputs=Array.from({length:buffer.numberOfChannels},(_,ch)=>buffer.getChannelData(ch));
    const output=inputs.map(()=>new Float32Array(length));
    const index=p=>source.loop&&p>=loopEnd ? loopStart+(p-loopStart)%(loopEnd-loopStart) : p;
    let p=base;
    for(let i=0;i<length;i++){
        const lo=Math.floor(p),frac=p-lo,a=index(lo),b=index(lo+1);
        for(let ch=0;ch<inputs.length;ch++){
            const x=inputs[ch][a]??0,y=inputs[ch][b]??0;
            output[ch][i]=x+(y-x)*frac;
        }
        const t=i<hold?0:ramp?clamp((i-hold)/ramp,0,1):1;
        p+=1+(ratio-1)*t;
    }
    return output;
}

// Put the target's full cycle after the bridge, rotated to its exact next
// sample. No replay of the pitch bridge on subsequent loop wraps.
function appendCycle(context,head,cycle,next,rate) {
    const prefix=head[0].length,length=cycle[0].length;
    const tail=repeat(cycle,next,length);
    const data=head.map((c,ch)=>{
        const result=new Float32Array(prefix+length);
        result.set(c);result.set(tail[ch],prefix);return result;
    });
    return {buffer:makeBuffer(context,data,rate),start:prefix/rate};
}

// Startup is exactly 0090's authored duration before steady idle. Only the
// final short splice is blended, with no early notch requests or timer gap.
export function startupShape(context,intro,cycle,rate,channels) {
    if(!intro)return {shape:{buffer:makeBuffer(context,cycle,rate),start:0},introFrames:0};
    const a=pcm(intro,rate,channels).map(c=>c.slice()),length=a[0].length;
    const n=Math.min(frames(.045,rate),Math.floor(length/3));
    let next=0;
    if(n>=2){
        const search=Math.min(frames(.45,rate),cycle[0].length-1);
        const incoming=repeat(cycle,0,search+n);
        const ingress=match(a,length-n,incoming,0,n,search,rate);
        blend(a,length-n,a,length-n,incoming,ingress,n);
        next=ingress+n;
    }
    return {shape:appendCycle(context,a,cycle,next,rate),introFrames:length};
}

// A long diesel blend can have a short destructive interference pocket
// even if the overall PCM correlation is good. Score actual mixed energy
// over 8 ms windows as well as full-window mismatch. Search the bounded
// firmware ingress region, then refine the best offset to individual frames.
function matchHandoff(a,ai,b,n,search,rate) {
    const stride=Math.max(1,Math.floor(rate/6000));
    const window=Math.max(1,frames(.008,rate));
    const step=Math.max(1,frames(.001,rate));
    let best=0,bestScore=Infinity;
    const evaluate=offset=>{
        const {correlation,error}=stats(a,ai,b,offset,n,stride);
        const rho=Math.max(0,correlation);
        let aa=0,bb=0,mm=0,worst=1,loss=0,windows=0;
        let next=window;
        for(let i=0;i<n;i+=stride){
            const x=i/Math.max(1,n-1),t=x*x*(3-2*x);
            const g=1/Math.sqrt((1-t)**2+t*t+2*rho*t*(1-t));
            for(let ch=0;ch<a.length;ch++){
                const l=a[ch][ai+i],r=b[ch][offset+i],mixed=g*((1-t)*l+t*r);
                aa+=l*l;bb+=r*r;mm+=mixed*mixed;
            }
            if(i+stride>=next||i+stride>=n){
                const baseline=Math.min(aa,bb);
                if(baseline>1e-8){
                    const relative=Math.min(1,mm/baseline);
                    worst=Math.min(worst,relative);
                    loss+=1-relative;windows++;
                }
                aa=bb=mm=0;next+=window;
            }
        }
        const score=.45*error+1.25*(1-worst)+.5*loss/Math.max(1,windows)+.08*offset/Math.max(1,search);
        if(score<bestScore){bestScore=score;best=offset;}
    };
    for(let offset=0;offset<=search;offset+=step)evaluate(offset);
    evaluate(search);
    const coarse=best;
    for(let offset=Math.max(0,coarse-step);offset<=Math.min(search,coarse+step);offset++)evaluate(offset);
    return best;
}

// The firmware uses boundary mismatch & pitch size to choose 120–300 ms.
// Browser uses the actual current PCM phase instead of CSH sidecars. Preview
// the candidate target head, choose overlap, then refine ingress for it.
export function prepareNotch(context,previous,at,cycle,plan) {
    const rate=previous.source.buffer.sampleRate;
    const hold=plan.ratio!==1?frames(TAKEOVER_SECONDS,rate):0;
    const ramp=plan.ratio!==1?frames(GLIDE_SECONDS,rate):0;
    const prefix=hold+ramp;
    const maxFade=frames(plan.ratio!==1?HANDOFF_MAX:.120,rate);
    const base=frames(at-previous.when,rate);
    const outgoing=glideWindow(previous,base,prefix+maxFade,hold,ramp,plan.ratio);
    const search=Math.min(frames(.45,rate),cycle[0].length-1);
    const incoming=repeat(cycle,0,search+maxFade);
    const minimum=frames(plan.ratio!==1?HANDOFF_MIN:.110,rate);
    let ingress=match(outgoing,prefix,incoming,0,minimum,search,rate);
    const mismatch=stats(outgoing,prefix,incoming,ingress,minimum);
    const seconds=plan.ratio!==1
        ? clamp(HANDOFF_MIN+.12*clamp(mismatch.error/1.5,0,1)+.04*Math.abs(plan.cents)/360,HANDOFF_MIN,HANDOFF_MAX)
        : .110+.010*clamp(mismatch.error,0,1);
    const fade=Math.min(maxFade,Math.max(2,frames(seconds,rate)));
    ingress=matchHandoff(outgoing,prefix,incoming,fade,search,rate);
    const bridge=outgoing.map(c=>c.slice(0,prefix+fade));
    blend(bridge,prefix,outgoing,prefix,incoming,ingress,fade);
    const shape=appendCycle(context,bridge,cycle,ingress+fade,rate);
    return {shape,hold,ramp,fade,ingress,plan,rate,bridgeFrames:prefix+fade};
}

function shutdownShape(context,previous,at,end,rate,channels) {
    const data=pcm(end,rate,channels).map(c=>c.slice());
    const n=Math.min(frames(.12,rate),Math.floor(data[0].length/3));
    if(n>=2){
        const outgoing=voiceWindow(previous,frames(at-previous.when,rate),n);
        blend(data,0,outgoing,0,data,0,n);
    }
    return {buffer:makeBuffer(context,data,rate),start:0};
}

export class DieselThreePart {
    constructor(engine) {
        this.engine=engine;this.sustain=100;this.voice=null;
        this.state="off";this.desired=false;this.sustainAt=Infinity;
        this.busyUntil=0;this.releaseAt=Infinity;this.lead=CLOCK_LEAD;
        this.pitchCache=new WeakMap();this.cycles=new Map();
    }
    get active(){return this.state!=="off";}
    input(track){return this.engine.buffers.get(this.engine.getTrack(track));}
    setup(){
        const tracks=[90,91,...NOTCHES].map(id=>this.input(id)).filter(Boolean);
        const rate=this.engine.context.sampleRate||tracks[0]?.sampleRate||ANALYSIS_RATE;
        const channels=Math.max(1,...tracks.map(b=>b.numberOfChannels));
        if(rate!==this.rate||channels!==this.channels)this.cycles.clear();
        this.rate=rate;this.channels=channels;
        this.summaries=new Map();
        for(const id of NOTCHES){
            const buffer=this.input(id);if(!buffer)continue;
            if(!this.pitchCache.has(buffer))this.pitchCache.set(buffer,pitchSummary(buffer));
            this.summaries.set(id,this.pitchCache.get(buffer));
        }
    }
    cycle(track){
        const buffer=this.input(track);if(!buffer)return null;
        if(this.cycles.has(buffer))return this.cycles.get(buffer);
        const data=dieselCycle(buffer,this.rate,this.channels);
        // Bound additional PCM cache; current scheduled sources own their
        // buffers independently. Raw files and other sound groups untouched.
        if(this.cycles.size>=3)this.cycles.delete(this.cycles.keys().next().value);
        this.cycles.set(buffer,data);return data;
    }
    start(when=this.engine.now){
        if(this.active)return false;
        this.setup();
        const cycle=this.cycle(this.sustain);if(!cycle)return false;
        const intro=this.input(90);
        const startup=startupShape(this.engine.context,intro,cycle,this.rate,this.channels);
        const at=align(Math.max(when,this.engine.now+CLOCK_LEAD),this.rate);
        const voice=this.engine.play(intro?90:this.sustain,"diesel",{when:at,loop:true,prepared:startup.shape,fade:.005});
        if(!voice)return false;
        this.voice=voice;this.sustainAt=voice.when+startup.introFrames/this.rate;
        this.busyUntil=this.sustainAt;this.state=startup.introFrames?"intro":"sustain";
        this.desired=true;this.releaseAt=Infinity;this.lastTransition=null;return true;
    }
    // Preparation may be slow on a phone. Never splice from a stale cursor:
    // retry with more audio-clock lead, and if still late leave the old audio
    // running. The scheduler retries without advancing the logical notch.
    prepareAt(when,build){
        let at=align(Math.max(when,this.engine.now+this.lead),this.rate);
        let shape=build(at);
        if(at<=this.engine.now+.003){
            this.lead=clamp(Math.max(this.lead*2,(this.engine.now-at)*2+.035),CLOCK_LEAD,.35);
            at=align(Math.max(when,this.engine.now+this.lead),this.rate);
            shape=build(at);
        }
        return at>this.engine.now+.003?{at,shape}:null;
    }
    retarget(track,when){
        if(this.state!=="sustain"||when+1e-7<this.busyUntil||!this.desired)return false;
        if(this.sustain===track)return true;
        if(this.input(track)===this.input(this.sustain)){this.sustain=track;return true;}
        const cycle=this.cycle(track);if(!cycle)return false;
        const previous=this.voice,plan=planPitch(this.sustain,track,this.summaries);
        const prepared=this.prepareAt(Math.max(when,this.busyUntil),at=>prepareNotch(this.engine.context,previous,at,cycle,plan));
        if(!prepared)return false;
        const voice=this.engine.play(track,"diesel",{when:prepared.at,loop:true,prepared:prepared.shape.shape,fade:0});
        if(!voice)return false;
        this.engine.stopAt(previous,voice.when);
        this.voice=voice;this.sustain=track;
        this.busyUntil=voice.when+prepared.shape.bridgeFrames/this.rate;
        this.lastTransition={...prepared.shape,when:voice.when};
        return true;
    }
    release(when=this.engine.now){
        if(!this.desired)return;
        this.desired=false;this.releaseAt=when;
    }
    tick(now){
        if(this.state==="intro"&&now>=this.sustainAt)this.state="sustain";
        if(this.state==="sustain"&&!this.desired&&now>=this.releaseAt){
            const end=this.input(91),previous=this.voice;
            if(!end){
                this.engine.stop(previous,Math.max(this.engine.now,this.sustainAt),.10);
                this.state="outro";return;
            }
            // Finish 0090; if stopping during a glide, splice from the
            // actual composite cursor instead of restarting a steady notch.
            const prepared=this.prepareAt(Math.max(this.releaseAt,this.sustainAt),at=>shutdownShape(this.engine.context,previous,at,end,this.rate,this.channels));
            if(!prepared)return;
            const voice=this.engine.play(91,"diesel",{when:prepared.at,prepared:prepared.shape,fade:0});
            if(!voice)return;
            this.engine.stopAt(previous,voice.when);
            this.voice=voice;this.state="outro";this.releaseAt=Infinity;
        }
        if(this.state==="outro"&&this.engine.now>=this.voice.end){
            this.state="off";this.voice=null;this.busyUntil=0;
        }
    }
    reset(){
        for(const voice of this.engine.voices)if(voice.group==="diesel")this.engine.stopAt(voice);
        this.state="off";this.voice=null;this.desired=false;this.sustainAt=Infinity;
        this.busyUntil=0;this.releaseAt=Infinity;this.lastTransition=null;
        this.cycles.clear();
    }
}
