import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { loadLocalSounds, prepareWorkspace, prepareSubmission, writeSoundZip, inspectWav, suggestSoundType } from "../pmt-sound-workbench.js";
import { readSoundZip, buildCatalog } from "../pmt-sound-pack.js";

import { setSoundCategories } from "../pmt-sound-categories.js";
setSoundCategories(JSON.parse(await fs.readFile(new URL("../../../sounds/categories.json",import.meta.url),"utf8")));
const root = process.env.PMT_SOUND_FIXTURES;
const metadata = (category, submissionType, soundName="Local Test") => ({
    category, submissionType, soundName, uploadedAtEastern:"2026-12-23T12:00:00-05:00", easternTimeZoneAbbreviation:"EST"
});
const readFile = async file => new File([await fs.readFile(file)],path.basename(file));
const readZip = async file => readSoundZip(new Uint8Array(await file.arrayBuffer()),{allFiles:true});
const get = (files,name) => files.find(f => f.path === name);
const wav = async () => {
    const archive = await readFile(path.join(root,"steam","Starter_Pack_Steam.zip"));
    return get(await readZip(archive),"steam/0211.wav").bytes;
};
test("WAV validation rejects malformed headers",()=>{
    assert.match(inspectWav(new Uint8Array(8)).error,/Truncated/);
    assert.match(inspectWav(new Uint8Array(44)).error,/RIFF/);
});
test("ZIP writer rejects traversal and case-insensitive duplicate destinations",async()=>{
    const bytes = new Uint8Array([1,2,3]);
    await assert.rejects(writeSoundZip([{path:"../bad.wav",bytes}],"bad.zip"),/Invalid/);
    await assert.rejects(writeSoundZip([{path:"A.wav",bytes},{path:"a.wav",bytes}],"bad.zip"),/duplicate/);
});
test("mixed inputs, oversized input metadata, and non-WAV inputs rejected",async()=>{
    await assert.rejects(loadLocalSounds([new File(["x"],"a.zip"),new File(["x"],"a.wav")]),/not both/);
    await assert.rejects(loadLocalSounds([new File(["x"],"a.txt")]),/Choose WAV/);
    await assert.rejects(loadLocalSounds([{name:"big.wav",size:49*1024*1024}]),/limits/);
});
test("all supplied archives round-trip through preview paths and current README submission format without changing PCM",{skip:!root},async()=>{
    let files = 0, archives = 0;
    for (const category of ["steam","diesel"]) {
        for (const collection of ["pack","individual"]) {
            const dir = path.join(root,category,...(collection==="individual"?["individual"]:[]));
            let entries;
            try { entries = await fs.readdir(dir); } catch (e) { if(e.code==="ENOENT")continue;throw e; }
            for (const name of entries.filter(n=>n.endsWith(".zip"))) {
                const original = await readFile(path.join(dir,name));
                const workspace = await loadLocalSounds([original]);
                const soundType = collection==="individual" ? suggestSoundType(workspace.rows,category)||"custom" : "";
                const result = prepareWorkspace(workspace,category,collection,soundType);
                assert.deepEqual(result.errors,[],name);
                if (collection==="pack") assert.equal(workspace.suggestedCategory,category);
                assert.equal(result.previewFiles.filter(f=>f.path.endsWith(".wav")).length,workspace.rows.length);
                const prepared = await prepareSubmission(workspace,category,collection,soundType,metadata(category,collection));
                const preparedEntries = await readZip(prepared);
                assert.equal(preparedEntries.filter(f=>f.path.toLowerCase()==="readme.md").length,1,name);
                const readme = new TextDecoder().decode(get(preparedEntries,"README.md").bytes);
                assert.match(readme,new RegExp("category = "+category));
                assert.match(readme,new RegExp("submissionType = "+collection));
                assert.match(readme,/soundName = Local Test/);
                for(const f of result.previewFiles) assert.deepEqual(get(preparedEntries,f.path).bytes,f.bytes,name+" "+f.path);
                const catalog = buildCatalog(result.previewFiles,category,collection==="pack");
                assert.equal(catalog.duplicates.size,0,name);
                assert.deepEqual(new Uint8Array(await original.arrayBuffer()),new Uint8Array(await fs.readFile(path.join(dir,name))));
                archives++;files+=workspace.rows.length;
            }
        }
    }
    assert.equal(archives,14); assert.equal(files,121);
});
test("arbitrary WAV names, horn assignment, sidecars and duplicates",{skip:!root},async()=>{
    const bytes = await wav();
    const files = ["attack.wav","sustain.wav","release.wav"].map(name=>new File([bytes],name));
    files.push(new File(["volumeOffsetPercent=-20"],"attack.set"));
    const workspace = await loadLocalSounds(files);
    assert.equal(suggestSoundType(workspace.rows,"steam"),"");
    assert.equal(prepareWorkspace(workspace,"steam","individual","horn").errors.length,4);
    workspace.rows.forEach((row,i)=>row.track=211+i);
    const result = prepareWorkspace(workspace,"steam","individual","horn");
    assert.deepEqual(result.errors,[]);
    assert.deepEqual(result.previewFiles.map(f=>f.path),["0211.wav","0212.wav","0213.wav","0211.set"]);
    const output = await readZip(await prepareSubmission(workspace,"steam","individual","horn",metadata("steam","individual")));
    for (const file of result.previewFiles) assert.deepEqual(get(output,file.path).bytes,file.bytes);
    workspace.rows[1].track=211;
    assert.ok(prepareWorkspace(workspace,"steam","individual","horn").errors.some(x=>x.includes("more than once")));
    workspace.rows[1].track=300;
    assert.ok(prepareWorkspace(workspace,"steam","individual","horn").errors.some(x=>x.includes("not a track")));
});
test("numbered settings follow a renamed WAV; other archive files survive rebuilding",{skip:!root},async()=>{
    const bytes=await wav(), files=[
        {path:"old/0211-attack.wav",bytes},
        {path:"old/0211.set",bytes:new TextEncoder().encode("volumeOffsetPercent=-10")},
        {path:"notes.txt",bytes:new TextEncoder().encode("contributor notes")}
    ];
    const workspace=await loadLocalSounds([await writeSoundZip(files,"original.zip")]);
    workspace.rows[0].track=213;
    const result=prepareWorkspace(workspace,"steam","individual","horn");
    assert.deepEqual(result.errors,[]);
    const exported=await readZip(await prepareSubmission(workspace,"steam","individual","horn",metadata("steam","individual")));
    assert.deepEqual(get(exported,"0213.wav").bytes,bytes);
    assert.deepEqual(get(exported,"0213.set").bytes,files[1].bytes);
    assert.deepEqual(get(exported,"notes.txt").bytes,files[2].bytes);
});
test("unsupported WAV may be auditioned but cannot be submitted; custom WAV can remain unnumbered",{skip:!root},async()=>{
    const bytes=await wav();
    const invalid=bytes.slice(), v=new DataView(invalid.buffer);
    // Alter only the format field for a compatibility rejection test.
    for(let p=12;p+8<invalid.length;) {
        if(new TextDecoder().decode(invalid.subarray(p,p+4))==="fmt "){v.setUint32(p+12,48000,true);break;}
        p+=8+v.getUint32(p+4,true)+(v.getUint32(p+4,true)&1);
    }
    const workspace=await loadLocalSounds([new File([invalid],"bell.wav")]);
    workspace.rows[0].track=202;
    const result=prepareWorkspace(workspace,"steam","individual","bell");
    assert.ok(result.errors.some(x=>x.includes("PMT requires"))); assert.equal(result.previewFiles.length,1);
    await assert.rejects(prepareSubmission(workspace,"steam","individual","bell",metadata("steam","individual")),/PMT requires/);
    const custom=await loadLocalSounds([new File([bytes],"station.wav")]);
    assert.deepEqual(prepareWorkspace(custom,"steam","individual","custom").errors,[]);
    assert.ok(prepareWorkspace(custom,"steam","individual","custom").warnings.some(x=>x.includes("unnumbered")));
});

test("config-driven General and future categories export the same WAV bytes and correct category metadata",{skip:!root},async()=>{
    const original=JSON.parse(await fs.readFile(new URL("../../../sounds/categories.json",import.meta.url),"utf8"));
    const input=await wav();
    const workspace=await loadLocalSounds([new File([input],"announcement.wav")]);
    try {
        setSoundCategories([...original,{id:"electric",label:"Electric",profile:"individual",allowPacks:false},
            {id:"heritage",label:"Heritage",profile:"steam",allowPacks:true}]);
        for (const category of ["general","electric"]) {
            const result=prepareWorkspace(workspace,category,"individual","custom");
            assert.deepEqual(result.errors,[]);
            assert.equal(result.previewFiles[0].path,"announcement.wav");
            const prepared=await readZip(await prepareSubmission(workspace,category,"individual","custom",metadata(category,"individual")));
            assert.deepEqual(get(prepared,"announcement.wav").bytes,input);
            assert.match(new TextDecoder().decode(get(prepared,"README.md").bytes),new RegExp("category = "+category));
            assert.ok(prepareWorkspace(workspace,category,"pack","").errors.length);
            assert.ok(prepareWorkspace(workspace,category,"individual","diesel").errors.length);
        }
        const steam=await loadLocalSounds([await readFile(path.join(root,"steam","Starter_Pack_Steam.zip"))]);
        const heritage=prepareWorkspace(steam,"heritage","pack","");
        assert.deepEqual(heritage.errors,[]);
        assert.ok(heritage.previewFiles.every(f=>f.path.startsWith("steam/")));
        assert.ok(prepareWorkspace(workspace,"unknown","individual","custom").errors.length);
        for (const id of ["../escape","upload","con","ELECTRIC","diesel"])
            assert.throws(()=>setSoundCategories([...original,{id,label:"Bad",profile:"individual",allowPacks:false}]));
        assert.throws(()=>setSoundCategories([{id:"other",label:"Other",profile:"individual",allowPacks:true}]));
    } finally {setSoundCategories(original);}
});
