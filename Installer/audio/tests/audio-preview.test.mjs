// Run under Node 22+ with: node --test installer/audio/tests/audio-preview.test.mjs
// Optional: PMT_SOUND_FIXTURES=/path/to/sounds (unpacked outer archive) includes
// all published ZIPs. The mock context tests scheduling/decoding inputs, not DSP.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { readSoundZip, buildCatalog, trackNumber, CHUFF_TRACKS, individualTracks } from "../pmt-sound-pack.js";
import { DieselThreePart, pitchSummary, planPitch, glideWindow, TAKEOVER_SECONDS, GLIDE_SECONDS, HANDOFF_MIN, HANDOFF_MAX } from "../pmt-diesel-audio.js";
import { HornThreePart, GRADE_STARTS, GRADE_HOLDS } from "../pmt-horn-audio.js";
import { AudioEngine, ThreePart } from "../pmt-audio-engine.js";
import { SteamCadence, chuffBand, chuffTrack, mappedRate, chuffInterval, bedVolume, primeBand, primeStepDelay, LocomotiveAudio } from "../pmt-locomotive.js";

class Param {
    constructor() { this.value=1; this.events=[]; }
    setValueAtTime(v,t) { this.value=v; this.events.push(["set",v,t]); }
    linearRampToValueAtTime(v,t) { this.value=v; this.events.push(["ramp",v,t]); }
    setTargetAtTime(v,t,k) { this.value=v; this.events.push(["target",v,t,k]); }
    cancelScheduledValues(t) { this.events.push(["cancel",t]); }
    cancelAndHoldAtTime(t) { this.events.push(["hold",t]); }
}
class FakeNode {
    constructor() { this.gain=new Param(); }
    connect(node) { return node; }
    disconnect() {}
}
class FakeBuffer {
    constructor(channels,length,rate) {
        this.numberOfChannels=channels;this.length=length;this.sampleRate=rate;this.duration=length/rate;
        this.channels=Array.from({length:channels},()=>new Float32Array(length));
    }
    getChannelData(i) { return this.channels[i]; }
}
class FakeContext {
    constructor() { this.currentTime=0;this.state="running";this.destination=new FakeNode();this.starts=[];this.stops=[]; }
    createGain() { return new FakeNode(); }
    createDynamicsCompressor() {
        const node=new FakeNode();
        for (const name of ["threshold","knee","ratio","attack","release"])node[name]=new Param();
        return node;
    }
    createBuffer(c,l,r){return new FakeBuffer(c,l,r);}
    createBufferSource() {
        const source=new FakeNode();
        source.start=t=>{this.starts.push({source,t});};
        source.stop=t=>{this.stops.push({source,t});};
        return source;
    }
    async close(){this.state="closed";}
    // Decode the PCM WAV fixtures in the mock and verify data boundaries.
    async decodeAudioData(arrayBuffer) {
        const v=new DataView(arrayBuffer), text=(p,n)=>String.fromCharCode(...new Uint8Array(arrayBuffer,p,n));
        assert.equal(text(0,4),"RIFF");assert.equal(text(8,4),"WAVE");
        let channels,rate,bits,format,data,bytes;
        for(let p=12;p+8<=v.byteLength;){
            const length=v.getUint32(p+4,true),id=text(p,4);
            assert.ok(p+8+length<=v.byteLength);
            if(id==="fmt "){format=v.getUint16(p+8,true);channels=v.getUint16(p+10,true);rate=v.getUint32(p+12,true);bits=v.getUint16(p+22,true);}
            if(id==="data"){data=p+8;bytes=length;}
            p+=8+length+(length%2);
        }
        assert.equal(format,1);assert.equal(bits,16);assert.ok(channels>0&&rate>0&&bytes>0);
        const buffer=new FakeBuffer(channels,bytes/(channels*2),rate);
        for(let ch=0;ch<channels;ch++)for(let i=0;i<buffer.length;i++)buffer.channels[ch][i]=v.getInt16(data+(i*channels+ch)*2,true)/32768;
        const outputRate=Number(process.env.PMT_TEST_SAMPLE_RATE)||rate;
        if(outputRate===rate)return buffer;
        this.sampleRate=outputRate;
        const output=new FakeBuffer(channels,Math.round(buffer.duration*outputRate),outputRate);
        for(let ch=0;ch<channels;ch++)for(let i=0;i<output.length;i++){
            const pos=i*rate/outputRate,lo=Math.min(buffer.length-1,Math.floor(pos)),hi=Math.min(buffer.length-1,lo+1);
            output.channels[ch][i]=buffer.channels[ch][lo]+(buffer.channels[ch][hi]-buffer.channels[ch][lo])*(pos-Math.floor(pos));
        }
        return output;
    }
}
function fakeAudio(ids,duration=.3) {
    const context=new FakeContext();
    const files=ids.map(track=>({track,path:String(track).padStart(4,"0")+".wav"}));
    const catalog={wavs:files,tracks:new Map(files.map(f=>[f.track,f])),offsets:new Map()};
    const engine=new AudioEngine(context,catalog);
    for(const f of files)engine.buffers.set(f,new FakeBuffer(1,Math.round(22050*duration),22050));
    return engine;
}
function advance(loco,from,to,step=.05) {
    for(let t=from;t<=to+1e-8;t+=step){loco.engine.context.currentTime=t;loco.tick(t,step);}
}
test("Firmware cadence, band boundaries, track sequence, default curve, moving bed",()=>{
    assert.deepEqual([0,1,18,19,70,71,100].map(chuffBand),[0,1,1,2,2,3,3]);
    assert.deepEqual([5,10,25,50,100].map(v=>chuffInterval(mappedRate(v))),[1,.5,.2,.1,.05]);
    for(const speed of [5,10,25,50,100]){
        const cadence=new SteamCadence(), events=[];
        for(let i=0;i<400;i++)cadence.advance(speed,i*.05,.05,(track,time)=>events.push({track,time}));
        const steady=events.filter(e=>e.time>=10);
        assert.ok(steady.length>=speed*2-1&&steady.length<=speed*2+1);
        for(let i=1;i<steady.length;i++)assert.ok(Math.abs(steady[i].time-steady[i-1].time-5/speed)<1e-6);
    }
    const cadence=new SteamCadence(), ids=[];
    for(let i=0;i<1000;i++)cadence.advance(10,i*.05,.05,id=>ids.push(id));
    assert.deepEqual(ids.slice(0,20),[...Array.from({length:16},(_,i)=>100+i),100,101,102,103]);
    assert.equal(chuffTrack(3,3,3),155);
    assert.deepEqual([1,5,10,15,25,35,45,100,0].map(bedVolume),[1,.8,.58,.42,.25,.1,.04,.04,0]);
});
test("Cadence smoothing and 2.5 sec band dwell; no chuffs after zero",()=>{
    const cadence=new SteamCadence(), events=[];
    for(let i=0;i<151;i++){
        cadence.advance(100,i*.05,.05,(track,time,band)=>events.push({track,time,band}));
        if(i<50)assert.equal(cadence.band,1);
    }
    assert.equal(cadence.band,3);
    assert.ok(events.some(e=>e.band===3));
    const before=events.length;
    cadence.advance(0,8,.05,()=>events.push("unexpected"));
    assert.equal(events.length,before);assert.equal(cadence.phase,0);assert.equal(cadence.speed,0);
});
test("Horn audio-clock handoffs, short release, grace, re-press, and cleanup",()=>{
    const e=fakeAudio([211,212,213],.3);
    const horn=new HornThreePart(e);
    horn.start(0);
    const held=horn.voice;
    assert.equal(horn.state,"intro");
    assert.equal(held.source.loop,true);
    assert.ok(held.source.loopStart>=.3);
    // No JS callback is needed to enter or wrap sustain.
    e.context.currentTime=5;horn.tick(5);
    assert.equal(horn.state,"sustain");assert.equal(horn.voice,held);
    assert.equal(e.context.starts.length,1);
    horn.release(5);horn.tick(5.06);assert.equal(horn.voice,held);horn.start(5.02);horn.tick(5.06);
    assert.equal(horn.voice,held);assert.equal(horn.desired,true);
    horn.release(5.1);e.context.currentTime=5.15;horn.tick(5.15);
    assert.equal(horn.state,"outro");
    assert.equal(horn.voice.file.track,213);
    assert.equal(held.end,horn.voice.when);
    assert.ok(Math.abs(horn.voice.end-horn.voice.when-.3)<1e-8);
});
test("Short horn bypasses sustain, repeated press cancels pending voices, reset",()=>{
    const e=fakeAudio([211,212,213],.3),horn=new HornThreePart(e);
    horn.start(0);const held=horn.voice;horn.release(.03);
    e.context.currentTime=.08;horn.tick(.08);
    assert.equal(horn.state,"outro");assert.ok(horn.voice.when<horn.sustainAt);
    assert.equal(held.end,horn.voice.when);
    const outro=horn.voice;
    horn.start(.085);assert.equal(horn.state,"intro");assert.notEqual(horn.voice,held);
    assert.ok(outro.end<=horn.voice.when+.015+1e-8);
    horn.reset();
    assert.equal(horn.state,"off");
    for(const v of e.voices)assert.ok(v.end<=e.now);
    e.stopAll();assert.equal(e.voices.size,0);
});
test("Brake intro and natural bell unchanged",async()=>{
    const e=fakeAudio([202,80,81,82],.2);
    const brake=new ThreePart(e,"brake",80,81,82,{fullIntro:true});
    brake.start(2);brake.tick(2.1);assert.equal(brake.state,"intro");brake.tick(2.2);assert.equal(brake.state,"sustain");
    const bell=e.play(202,"bell",{loop:true,smooth:false});e.naturalStop(bell);assert.equal(bell.source.loop,false);assert.equal(e.resumeNatural("bell"),bell);assert.equal(bell.source.loop,true);
    e.stopAll();assert.equal(e.voices.size,0);await e.close();
});
test("Grade crossing is one audio-clock phrase, four blasts and cancellation",()=>{
    const e=fakeAudio([211,212,213,202],1),l=new LocomotiveAudio(e,"steam");
    l.startGrade();const origin=l.horn.voice.when,voice=l.horn.voice;
    assert.equal(voice.source.loop,false);
    const grade=l.horn.gradeCache.grade;
    assert.deepEqual(grade.bursts.map(b=>b.start),GRADE_STARTS.map(t=>Math.round(t*grade.rate)));
    // Deliberately skip every control tick during the phrase: Web Audio has
    // already received all four blasts in the correct order and spacing.
    e.context.currentTime=origin+10;
    l.tick(e.now,.05);
    assert.equal(e.context.starts.filter(s=>s.source===voice.source).length,1);
    assert.equal(l.grade.hornDone,true);
    advance(l,origin+11,origin+13.1,.02);assert.equal(l.grade,null);
    l.startGrade();const gradeVoice=l.horn.voice;
    e.context.currentTime=gradeVoice.when+1;
    l.setHorn(true);assert.equal(l.grade,null);
    assert.equal(l.horn.state,"intro");assert.equal(gradeVoice.end,l.horn.voice.when);
    l.startGrade();const restarted=l.horn.voice;
    e.context.currentTime=restarted.when+.2;
    l.setBell(false);assert.equal(l.grade,null);assert.ok(restarted.end<=e.now+.035+1e-8);
    l.stop();const count=e.context.starts.length;
    advance(l,e.now+.05,e.now+10,.05);
    assert.equal(e.voices.size,0);assert.equal(e.context.starts.length,count);
});
test("Audio adapter limits rhythmic active voices and applies .set gain",()=>{
    const e=fakeAudio([100,202]);
    e.catalog.offsets.set("chuff.set",-20);
    for(let i=0;i<10;i++){
        const v=e.play(100,"chuff",{when:i*.05});
        assert.ok(v);assert.equal(v.level.gain.value,.8);
    }
    assert.ok([...e.voices].filter(v=>!v.stopping).length<=5);
    assert.ok(e.context.stops.length>=5);
    e.stopAll();assert.equal(e.voices.size,0);
});
test("Diesel startup, sequential notch timing, neutral, shutdown",()=>{
    assert.deepEqual([0,1,13,14,26,27,100].map(primeBand),[0,1,1,2,2,3,8]);
    assert.deepEqual([primeStepDelay(0,1),primeStepDelay(1,2),primeStepDelay(2,1),primeStepDelay(1,0)],[1.4,1.1,1.4,1.8]);
    const e=fakeAudio([90,91,100,101,102,103,104,105,106,107,108,80,81,82],.4);
    const l=new LocomotiveAudio(e,"diesel");l.setPower(true);l.setNeutral(true);l.setThrottle(100);
    assert.equal(l.applied,0);advance(l,0,.6);assert.equal(l.notch,0);assert.equal(l.diesel.state,"sustain");
    advance(l,.65,1);assert.equal(l.notch,1);advance(l,1.05,2.25);assert.equal(l.notch,1);advance(l,2.3,2.5);assert.equal(l.notch,2);
    advance(l,2.55,11);assert.equal(l.notch,8);
    l.setPower(false);advance(l,11.05,12.5);assert.equal(l.diesel.state,"off");assert.equal(l.power,false);
});
function sine(engine,track,hz,seconds=2){
    const rate=engine.context.sampleRate||22050,b=new FakeBuffer(1,Math.round(seconds*rate),rate);
    for(let i=0;i<b.length;i++)b.channels[0][i]=.3*Math.sin(i*2*Math.PI*hz/rate);
    engine.buffers.set(engine.getTrack(track),b);return b;
}
test("PMT pitch estimator and family median correction, including low confidence",()=>{
    const e=fakeAudio([100,101,102,103,104]);
    const a=pitchSummary(sine(e,100,58)),b=pitchSummary(sine(e,101,62));
    assert.ok(Math.abs(a.hz-58)<1);assert.ok(a.confidence>.9);
    assert.ok(Math.abs(b.hz-62)<1);
    assert.equal(pitchSummary(e.buffers.get(e.getTrack(104))),null);
    const table=new Map([[100,{hz:55,confidence:.8}],[101,{hz:60,confidence:.8}],[102,{hz:65,confidence:.8}],[103,{hz:48,confidence:.8}]]);
    assert.equal(planPitch(100,101,table).source,"measured");
    const up=planPitch(102,103,table),down=planPitch(103,102,table);
    assert.equal(up.source,"family-median");assert.ok(up.ratio>1&&down.ratio<1);
    assert.equal(up.cents,-down.cents);
    assert.equal(planPitch(103,104,table).source,"standard");
});
test("Diesel one-second linear varispeed, preserved 120ms takeover and native target loop",()=>{
    const e=fakeAudio([100,101]);sine(e,100,55);sine(e,101,60);
    const d=new DieselThreePart(e);d.start();
    const previous=d.voice;
    e.context.currentTime=.3;
    assert.equal(d.retarget(101,e.now+.04),true);
    const m=d.lastTransition,v=d.voice,rate=m.rate;
    assert.equal(m.hold,Math.round(TAKEOVER_SECONDS*rate));
    assert.equal(m.ramp,Math.round(GLIDE_SECONDS*rate));
    assert.ok(m.fade/rate>=HANDOFF_MIN-1/rate&&m.fade/rate<=HANDOFF_MAX+1/rate);
    assert.equal(previous.end,v.when);
    const samples=v.source.buffer.getChannelData(0);
    const unchanged=readVoice(previous,v.when,m.hold);
    for(let i=0;i<unchanged.length;i++)assert.ok(Math.abs(samples[i]-unchanged[i])<1e-6);
    const crossings=(start,n)=>{
        const points=[];
        for(let i=start+1;i<start+n;i++)if(samples[i-1]<=0&&samples[i]>0)
            points.push(i-1-samples[i-1]/(samples[i]-samples[i-1]));
        return (points.length-1)*rate/(points.at(-1)-points[0]);
    };
    assert.ok(crossings(m.hold,Math.round(rate*.25))<crossings(m.hold+Math.round(rate*.75),Math.round(rate*.25)));
    assert.equal(Math.round(v.source.loopStart*rate),m.bridgeFrames);
    assert.equal(d.retarget(100,v.when+.2),false,"do not interrupt a glide");
    e.context.currentTime=d.busyUntil+.01;
    assert.equal(d.retarget(100,e.now+.04),true);
    assert.ok(d.lastTransition.plan.ratio<1);
    d.reset();e.stopAll();assert.equal(e.voices.size,0);
});
test("Diesel latest throttle demand, missing tracks, shutdown during startup/glide",()=>{
    const e=fakeAudio([90,91,...Array.from({length:9},(_,i)=>100+i)],.3);
    for(let i=0;i<9;i++)sine(e,100+i,55+i*2);
    const l=new LocomotiveAudio(e,"diesel");l.setPower(true);l.setThrottle(100);
    advance(l,0,1.1);assert.equal(l.notch,1);
    const first=l.diesel.voice;l.setThrottle(0);advance(l,1.15,2.15);
    assert.equal(l.notch,1);assert.equal(l.diesel.voice,first);
    advance(l,2.2,4.5);assert.equal(l.notch,0);
    l.setThrottle(100);advance(l,4.55,5.0);
    l.setPower(false);advance(l,5.05,11);assert.equal(l.diesel.state,"off");
    const partial=fakeAudio([101]);sine(partial,101,55);
    const solo=new LocomotiveAudio(partial,"diesel",true);solo.mode="diesel";
    solo.setPower(true);solo.setNeutral(true);solo.setThrottle(100);
    advance(solo,0,15);assert.equal(solo.notch,8);assert.equal(partial.context.starts.length,1);
    solo.setPower(false);advance(solo,15.05,16);assert.equal(solo.diesel.state,"off");
    const u=fakeAudio([90,91,100,80,81,82],1),startup=new LocomotiveAudio(u,"diesel");
    startup.setPower(true);startup.setThrottle(25);startup.setPower(false);
    advance(startup,0,.8);assert.equal(startup.diesel.state,"intro");assert.equal(startup.brake.active,false);
    advance(startup,.85,1.3);assert.equal(startup.brake.active,true);
    advance(startup,1.35,5.5);assert.equal(startup.diesel.state,"off");
});
test("Steam idle/bed, brake arrival, single sound partial chuff",()=>{
    const e=fakeAudio([...CHUFF_TRACKS,93,94,95,190,80,81,82]);
    const l=new LocomotiveAudio(e,"steam");l.setPower(true);advance(l,0,.15);assert.equal(l.idle.file.track,95);assert.equal(l.idleState,"wait");
    l.setThrottle(25);advance(l,.2,1);assert.ok(l.moving);assert.equal(l.moving.file.track,190);assert.ok(l.cadence.speed>0);
    l.setBrake(true);advance(l,1.05,3);assert.equal(l.applied,0);assert.equal(l.cadence.speed,0);assert.ok(l.idle);
    const partial=fakeAudio([140]);const solo=new LocomotiveAudio(partial,"steam",true);solo.mode="chuff";solo.setPower(true);solo.setThrottle(20);advance(solo,0,5);
    assert.ok([...partial.voices].some(v=>v.file.track===140));
});
test("Track recognition, manual type mapping and malformed ZIP",async()=>{
    assert.equal(trackNumber("folder/0211-TimmySmallLoco.wav"),211);assert.equal(trackNumber("folder/stationsounds.wav"),null);
    const file={path:"Bell.wav",track:null};
    assert.equal(individualTracks("bell",new Map(),[file]).get(202),file);
    assert.equal(individualTracks("horn",new Map(),[file]).size,0);
    await assert.rejects(readSoundZip(new Uint8Array(100)),/missing/);
    const map=buildCatalog([{path:"a/0211.wav",track:211},{path:"b/0211.wav",track:211}],"steam");
    assert.equal(map.tracks.has(211),false);
    const wrongRoot=buildCatalog([{path:"diesel/0211.wav",track:211}],"steam",true);
    assert.equal(wrongRoot.tracks.has(211),false);
    assert.equal(wrongRoot.wavs.length,1);
});
function rms(data, start, length) {
    let sum=0;
    for(let i=0;i<length;i++)sum+=data[start+i]**2;
    return Math.sqrt(sum/length);
}
function worstDip(mixed, a, ai, b, bi, n, rate) {
    const window=Math.max(1,Math.round(rate*.008));
    let min=0;
    for(let i=0;i+window<=n;i+=Math.max(1,Math.floor(window/4))) {
        const baseline=Math.min(rms(a,ai+i,window),rms(b,bi+i,window));
        if(baseline>1e-4)min=Math.min(min,20*Math.log10(Math.max(1e-9,rms(mixed,i,window))/baseline));
    }
    return min;
}
function verifyHornPCM(prepared,attack,sustain,name) {
    const {held,attackOverlap:n,rate,introFrames:al}=prepared;
    const a=attack.getChannelData(0),s=sustain.getChannelData(0),data=held.buffer.getChannelData(0);
    const loopStart=Math.round(held.start*rate),loop=data.subarray(loopStart);
    const oldN=Math.min(Math.round(.035*rate),Math.floor(a.length/4));
    const old=Float32Array.from({length:oldN},(_,i)=>a[a.length-oldN+i]*(1-i/(oldN-1))+s[i]*i/(oldN-1));
    const before=worstDip(old,a,a.length-oldN,s,0,oldN,rate);
    const after=worstDip(data.subarray(al-n,al),a,al-n,loop,0,n,rate);
    // A true contiguous seam: end of initial (rotated) cycle and native
    // loop have exactly the same adjacent samples as the cycle's wrap.
    assert.equal(data[loopStart-1],data[data.length-1],name);
    assert.equal(data[al-n],a[al-n],name);
    assert.equal(data[al-1],loop[n-1],name);
    assert.ok(after>=-1.5, name+" transition dip "+after.toFixed(2)+" dB");
    const {seam,cycleStart,ingress}=prepared;
    const unrotated=new Float32Array(loop.length);
    unrotated.set(loop.subarray(loop.length-ingress));
    unrotated.set(loop.subarray(0,loop.length-ingress),ingress);
    const loopDip=worstDip(unrotated.subarray(unrotated.length-seam),s,s.length-seam,s,cycleStart-seam,seam,rate);
    assert.ok(loopDip>=-3.1,name+" sustain seam dip "+loopDip.toFixed(2));
    assert.equal(unrotated.at(-1),s[cycleStart-1],name);
    assert.equal(unrotated[0],s[cycleStart],name);
    console.log(name+": fixed 35ms attack dip "+before.toFixed(2)+" dB -> "+after.toFixed(2)+" dB; ingress "+((ingress+cycleStart)/rate*1000).toFixed(0)+" ms; loop head "+(cycleStart/rate*1000).toFixed(0)+" ms; sustain seam "+loopDip.toFixed(2)+" dB (8 ms RMS)");
}
function readVoice(voice, time, n) {
    const buffer=voice.source.buffer,data=buffer.getChannelData(0),rate=buffer.sampleRate;
    const base=Math.round((time-voice.when)*rate);
    const loopStart=Math.round(voice.source.loopStart*rate),loopEnd=Math.round(voice.source.loopEnd*rate);
    return Float32Array.from({length:n},(_,i)=>{
        let p=base+i;
        if(voice.source.loop&&p>=loopEnd)p=loopStart+(p-loopStart)%(loopEnd-loopStart);
        return data[p]??0;
    });
}
function verifyReleasePCM(engine,name) {
    const rate=engine.buffers.get(engine.getTrack(211)).sampleRate;
    const end=engine.buffers.get(engine.getTrack(213)).getChannelData(0);
    let worst=0;
    // Include direct attack->release, initial sustain, and native loop wraps.
    for(const hold of [.06,.13,.26,.4,.71,1.19,2.13,4.37]) {
        const horn=new HornThreePart(engine);
        const start=engine.now;horn.start(start);
        const previous=horn.voice;
        engine.context.currentTime=previous.when+hold;
        horn.release(engine.now);
        engine.context.currentTime+=.05;
        horn.tick(engine.now);
        assert.equal(horn.state,"outro",name);
        const voice=horn.voice, output=voice.source.buffer.getChannelData(0);
        const n=Math.min(Math.round(rate*.045),Math.floor(end.length/3),Math.floor(horn.prepared.introFrames/3));
        const outgoing=readVoice(previous,voice.when,n);
        assert.equal(previous.end,voice.when,name);
        assert.ok(Math.abs(output[0]-outgoing[0])<1e-6,name+" outgoing sample continuity");
        if(n>=2)assert.equal(output[n-1],end[n-1],name+" release join endpoint");
        assert.equal(output.at(-1),end.at(-1),name+" authored release tail");
        worst=Math.min(worst,worstDip(output,outgoing,0,end,0,n,rate));
        // Re-press during the release. It must stop that release at the new
        // sample-accurate attack, and there is no orphaned sustain.
        engine.context.currentTime=voice.when+.04;
        horn.start(engine.now);
        assert.equal(horn.state,"intro");
        assert.equal(voice.end,horn.voice.when);
        assert.ok(Math.abs(horn.voice.source.buffer.getChannelData(0)[0]-readVoice(voice,horn.voice.when,1)[0])<1e-6);
        horn.reset();engine.stopAll();
        engine.context.currentTime+=.1;
    }
    console.log(name+": worst tested release overlap dip "+worst.toFixed(2)+" dB");
    assert.ok(worst>=-3.5,name+" release dip "+worst.toFixed(2));
}
function verifyGrade(engine,name) {
    engine.stopAll();
    const loco=new LocomotiveAudio(engine,"steam");
    const initial=engine.context.starts.length;
    loco.startGrade();
    const voice=loco.horn.voice,origin=voice.when,grade=loco.horn.gradeCache.grade;
    const {bursts,rate}=grade, data=voice.source.buffer.getChannelData(0);
    assert.equal(voice.source.loop,false,name);
    assert.equal(voice.source.buffer,grade.shape.buffer,name);
    assert.equal(bursts.length,4,name);
    const held=loco.horn.cached.prepared.held;
    // Validate the actual PCM, not just command timestamps.
    for(let i=0;i<4;i++){
        const b=bursts[i],on=Math.round(GRADE_STARTS[i]*rate),off=on+Math.round(GRADE_HOLDS[i]*rate);
        assert.equal(b.start,on,name);
        assert.ok(b.release>=off+Math.round(.04*rate)-1 && b.release<=off+Math.round(.065*rate)+2,name+" release timing");
        const before=readVoice({source:{buffer:held.buffer,loop:true,loopStart:held.start,loopEnd:held.buffer.duration},when:0},(b.release-b.start)/rate,1)[0];
        assert.ok(Math.abs(before-data[b.release])<1e-6,name+" grade release continuity");
        assert.ok(rms(data,on+Math.round(.06*rate),Math.round(.05*rate))>1e-4,name+" audible attack");
        if(i<3){
            const next=bursts[i+1].start;
            assert.ok(b.end<=next-Math.round(.06*rate)+1,name+" crossing gap");
            assert.equal(rms(data,b.end,next-b.end),0,name+" intentional quiet");
        }
    }
    assert.equal(data.at(-1),engine.buffers.get(engine.getTrack(213)).getChannelData(0).at(-1),name+" final authored release");
    // Long main-thread stall across the first two commands.
    engine.context.currentTime=origin+5;
    loco.tick(engine.now,.05);
    assert.equal(engine.context.starts.slice(initial).filter(s=>s.source===voice.source).length,1);
    let now=origin+5,i=0;
    while(now<origin+13.25){
        engine.context.currentTime=now;loco.tick(now,.05);
        now+=[.007,.023,.018,.037][i++%4];
    }
    assert.equal(loco.grade,null,name);
    loco.stop();assert.equal(engine.voices.size,0);
}
test("Mixed sample rates/channels, native loop and individual reassignment",()=>{
    const engine=fakeAudio([211,212,213],.4);
    engine.context.sampleRate=48000;
    const stereo=new FakeBuffer(2,44100,44100);
    for(let i=0;i<stereo.length;i++){
        stereo.channels[0][i]=.3*Math.sin(i*2*Math.PI*420/44100);
        stereo.channels[1][i]=.3*Math.sin(i*2*Math.PI*440/44100);
    }
    engine.buffers.set(engine.getTrack(212),stereo);
    const horn=new HornThreePart(engine);
    horn.start();let prepared=horn.prepared;
    assert.equal(horn.voice.source.buffer.sampleRate,48000);
    assert.equal(horn.voice.source.buffer.numberOfChannels,2);
    const start=Math.round(prepared.held.start*prepared.rate),data=prepared.held.buffer.getChannelData(1);
    assert.equal(data[start-1],data.at(-1));
    horn.reset();
    engine.buffers.set(engine.getTrack(212),new FakeBuffer(1,22050,22050));
    horn.start();assert.notEqual(horn.prepared,prepared);
    horn.reset();
});
function verifyDieselPCM(engine,name) {
    engine.stopAll();
    const diesel=new DieselThreePart(engine);diesel.start();
    const startup=diesel.voice,rate=diesel.rate,intro=engine.buffers.get(engine.getTrack(90));
    assert.ok(Math.abs(diesel.sustainAt-startup.when-intro.duration)<1/rate+1e-8,name);
    assert.ok(Math.abs(startup.source.loopStart-(startup.source.buffer.length/rate-diesel.cycle(100)[0].length/rate))<1e-8);
    for(const p of diesel.summaries.values())assert.ok(p&&p.confidence>=.25,name+" pitch summary");
    console.log("Diesel pitch summaries: "+[...diesel.summaries].map(([id,p])=>id+"="+p.hz.toFixed(2)+"Hz").join(" "));
    engine.context.currentTime=diesel.sustainAt+.1;diesel.tick(engine.now);
    let worst=0,corrected=0;
    for(const target of [101,102,103,104,105,106,107,108,107,106,105,104,103,102,101,100]){
        const old=diesel.voice,from=diesel.sustain;
        engine.context.currentTime=Math.max(engine.now,diesel.busyUntil+.04);
        const at=engine.now+.065;
        assert.ok(diesel.retarget(target,at),name+" notch "+target);
        const m=diesel.lastTransition,voice=diesel.voice,cycle=diesel.cycle(target)[0];
        assert.ok(Math.sign(m.plan.cents)===Math.sign(target-from),name+" pitch direction "+from+"->"+target);
        if(m.plan.source==="family-median")corrected++;
        const data=voice.source.buffer.getChannelData(0),prefix=m.hold+m.ramp;
        assert.equal(old.end,voice.when,name+" clock-contiguous handoff");
        assert.equal(data[0],readVoice(old,voice.when,1)[0],name+" phase-contiguous start");
        assert.equal(data[m.bridgeFrames-1],cycle[(m.ingress+m.fade-1)%cycle.length],name+" target handoff final sample");
        assert.equal(data[m.bridgeFrames],cycle[(m.ingress+m.fade)%cycle.length],name+" target continuation");
        assert.equal(data.at(-1),data[m.bridgeFrames-1],name+" native loop continuation");
        const a=glideWindow(old,Math.round((voice.when-old.when)*rate),m.bridgeFrames,m.hold,m.ramp,m.plan.ratio)[0];
        const b=Float32Array.from({length:m.fade},(_,i)=>cycle[(m.ingress+i)%cycle.length]);
        const dip=worstDip(data.subarray(prefix,m.bridgeFrames),a,prefix,b,0,m.fade,rate);
        worst=Math.min(worst,dip);
        console.log("Diesel "+from+"->"+target+": "+m.plan.cents+" cents ("+m.plan.source+"), "+(m.fade*1000/rate).toFixed(0)+"ms handoff, "+dip.toFixed(2)+"dB dip");
    }
    assert.ok(corrected>=2,name+" pitch-family correction");
    console.log("Diesel worst tested handoff dip "+worst.toFixed(2)+" dB");
    assert.ok(worst>=-5,name+" excessive notch blend dip "+worst.toFixed(2));
    diesel.release(engine.now);
    engine.context.currentTime+=.05;diesel.tick(engine.now);
    assert.equal(diesel.state,"outro");assert.equal(diesel.voice.file.track,91);
    assert.equal(diesel.voice.source.buffer.getChannelData(0).at(-1),engine.buffers.get(engine.getTrack(91)).getChannelData(0).at(-1));
    engine.context.currentTime=diesel.voice.end+.05;diesel.tick(engine.now);assert.equal(diesel.state,"off");
    diesel.reset();engine.stopAll();
}
function verifyConcurrentDieselGrade(engine,name) {
    const loco=new LocomotiveAudio(engine,"diesel");
    loco.setPower(true);loco.setNeutral(true);loco.setThrottle(100);
    const origin=loco.diesel.sustainAt;
    engine.context.currentTime=origin+.1;loco.tick(engine.now,.05);
    loco.startGrade();const grade=loco.grade.voice;
    let t=grade.when+.02;
    advance(loco,t,t+13.5,.05);
    assert.equal(loco.notch,8,name);
    assert.equal(loco.diesel.state,"sustain",name);
    assert.equal(loco.grade,null,name);
    assert.ok(loco.diesel.voice.source.loop,name);
    assert.equal(grade.source.loop,false,name);
    assert.ok(loco.diesel.lastTransition.plan.ratio>1,name);
    loco.stop();assert.equal(engine.voices.size,0);
}
const root=process.env.PMT_SOUND_FIXTURES;
test("All supplied published ZIPs: bounded extraction, CRC, mapped tracks, decode and raw audition", {skip:!root}, async()=>{
    let packs=0,total=0;
    for(const category of ["steam","diesel"]){
        for(const directory of [path.join(root,category),path.join(root,category,"individual")]){
            if(!fs.existsSync(directory))continue;
            for(const name of fs.readdirSync(directory).filter(n=>n.endsWith(".zip"))){
                const bytes=fs.readFileSync(path.join(directory,name));
                const files=await readSoundZip(bytes);
                const catalog=buildCatalog(files,category),context=new FakeContext(),engine=new AudioEngine(context,catalog);
                assert.equal((await engine.decode()).length,0,name);
                for(const file of catalog.wavs){
                    assert.ok(engine.buffers.get(file).duration>0);
                    const voice=engine.play(file,"raw");
                    assert.ok(voice,name+" "+file.path);
                    engine.stopAll();
                }
                if(name==="Starter_Pack_Steam.zip" || name==="Starter_Pack_Diesel.zip"){
                    assert.equal(catalog.tracks.size,category==="steam"?69:28);
                    const loco=new LocomotiveAudio(engine,category);
                    loco.setPower(true);
                    loco.setThrottle(75);
                    loco.setHorn(true);
                    loco.setBell(true);
                    loco.setChatter(true);
                    advance(loco,0,4);
                    assert.ok(engine.context.starts.length>catalog.wavs.length);
                    assert.ok(loco.horn.active);
                    loco.setHorn(false);
                    loco.setBell(false);
                    loco.setBrake(true);
                    advance(loco,4.05,10);
                    loco.stop();
                    assert.equal(engine.voices.size,0);
                }
                if(name==="Starter_Pack_Diesel.zip"){verifyDieselPCM(engine,name);verifyConcurrentDieselGrade(engine,name);}
                if ([211,212,213].every(id=>catalog.tracks.has(id))) {
                    const horn=new HornThreePart(engine);
                    const t=engine.now;
                    horn.start(t);
                    engine.context.currentTime=t+engine.duration(211)+.05;
                    horn.tick(engine.now);
                    assert.equal(horn.state,"sustain");
                    const sustain=horn.voice;
                    assert.equal(sustain.source.loop,true);
                    horn.release(engine.now);
                    engine.context.currentTime+=.1;
                    horn.tick(engine.now);
                    assert.equal(horn.state,"outro");
                    assert.equal(horn.voice.file.track,213);
                    verifyHornPCM(horn.cached.prepared, engine.buffers.get(engine.getTrack(211)), engine.buffers.get(engine.getTrack(212)), name);
                    horn.reset();
                    engine.stopAll();
                    verifyReleasePCM(engine,name);
                    verifyGrade(engine,name);
                }
                if(name.includes("TimmySmallLoco"))assert.deepEqual([...catalog.tracks.keys()].sort(),[211,212,213]);
                if(name==="All aboard.zip")assert.equal(catalog.wavs.length,1);
                if(name==="Timmy Bell.zip")assert.ok(catalog.tracks.has(202));
                if(name.includes("stationsounds")||name.includes("train_station"))assert.equal(catalog.tracks.size,0);
                console.log(name+": "+catalog.wavs.length+" WAVs");
                packs++;total+=catalog.wavs.length;await engine.close();
            }
        }
    }
    assert.equal(packs,14);assert.equal(total,121);
});
