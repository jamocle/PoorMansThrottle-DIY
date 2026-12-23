// Run under Node 22+ with: node --test installer/audio/tests/audio-preview.test.mjs
// Optional: PMT_SOUND_FIXTURES=/path/to/sounds (unpacked outer archive) includes
// all published ZIPs. The mock context tests scheduling/decoding inputs, not DSP.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { readSoundZip, buildCatalog, trackNumber, CHUFF_TRACKS, individualTracks } from "../pmt-sound-pack.js";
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
        return buffer;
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
test("Managed long and short horn, re-press, brake intro, and natural bell",async()=>{
    const e=fakeAudio([211,212,213,202,80,81,82],.2);
    const horn=new ThreePart(e,"horn",211,212,213);
    horn.start(0);assert.equal(horn.state,"intro");
    e.context.currentTime=.2;horn.tick(.2);assert.equal(horn.state,"sustain");assert.equal(horn.voice.file.track,212);assert.equal(horn.voice.source.loop,true);
    horn.release(.5);horn.start(.52);horn.tick(.55);assert.equal(horn.state,"sustain");
    horn.release(.6);e.context.currentTime=.65;horn.tick(.65);assert.equal(horn.state,"outro");assert.equal(horn.voice.file.track,213);
    e.context.currentTime=.9;horn.tick(.9);assert.equal(horn.state,"off");
    horn.start(.9);horn.release(.91);e.context.currentTime=1.1;horn.tick(1.1);assert.equal(horn.state,"sustain");
    e.context.currentTime=1.2;horn.tick(1.2);assert.equal(horn.state,"outro");
    const brake=new ThreePart(e,"brake",80,81,82,{fullIntro:true});brake.start(2);brake.tick(2.1);assert.equal(brake.state,"intro");brake.tick(2.2);assert.equal(brake.state,"sustain");
    const bell=e.play(202,"bell",{loop:true,smooth:false});e.naturalStop(bell);assert.equal(bell.source.loop,false);assert.equal(e.resumeNatural("bell"),bell);assert.equal(bell.source.loop,true);
    e.stopAll();assert.equal(e.voices.size,0);await e.close();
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
                    const horn=new ThreePart(engine,"horn",211,212,213);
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
                    horn.reset();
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
