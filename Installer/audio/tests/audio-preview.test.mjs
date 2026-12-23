// Run under Node 22+ with: node --test installer/audio/tests/audio-preview.test.mjs
// Optional: PMT_SOUND_FIXTURES=/path/to/sounds (unpacked outer archive) includes
// all published ZIPs. The mock context tests scheduling/decoding inputs, not DSP.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { readSoundZip, buildCatalog, trackNumber, CHUFF_TRACKS, individualTracks } from "../pmt-sound-pack.js";
import { HornThreePart } from "../pmt-horn-audio.js";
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
test("Grade crossing schedules four bursts at PMT times, preserves gaps, and can stop",()=>{
    const e=fakeAudio([211,212,213,202],1),l=new LocomotiveAudio(e,"steam");
    l.startGrade();const origin=l.horn.voice.when;
    advance(l,0,10,.02);
    const attacks=e.context.starts.filter(({source})=>source.loop&&source.buffer===l.horn.cached.prepared.held.buffer);
    assert.equal(attacks.length,4);
    [0,2.4,4.8,5.8].forEach((offset,i)=>assert.ok(Math.abs(attacks[i].t-origin-offset)<.04));
    const releases=[...e.voices].filter(v=>v.file.track===213);
    assert.equal(releases.length,4);
    for(let i=0;i<3;i++)assert.ok(releases[i].end<=attacks[i+1].t-.05);
    assert.equal(l.grade.hornDone,true);
    advance(l,10.02,13.1,.02);assert.equal(l.grade,null);
    l.startGrade();advance(l,13.12,14,.02);l.stop();
    const count=e.context.starts.length;advance(l,14.02,20,.02);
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
    const origin=loco.horn.voice.when;
    // Equivalent to the production 50 ms control step with a 70 ms horizon,
    // but vary main-thread polling intervals and let Web Audio own the joins.
    let next=origin,now=engine.now,i=0;
    while(now<origin+13.25) {
        engine.context.currentTime=now;
        while(next<=now+.07){loco.tick(next,.05);next+=.05;}
        now+=[.007,.023,.018,.037][i++%4];
    }
    const held=loco.horn.cached.prepared.held.buffer;
    const attacks=engine.context.starts.slice(initial).filter(({source})=>source.loop&&source.buffer===held);
    assert.equal(attacks.length,4,name);
    const releases=[...engine.voices].filter(v=>v.file.track===213);
    assert.equal(releases.length,4,name);
    [0,2.4,4.8,5.8].forEach((offset,i)=>assert.ok(Math.abs(attacks[i].t-origin-offset)<.035,name+" grade timing"));
    for(let i=0;i<3;i++)assert.ok(releases[i].end<=attacks[i+1].t-.05,name+" grade gap");
    assert.equal(loco.grade,null,name);
    loco.stop();
    assert.equal(engine.voices.size,0);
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
