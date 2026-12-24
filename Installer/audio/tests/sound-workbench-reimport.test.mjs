import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { loadLocalSounds, prepareWorkspace, prepareSubmission, writeSoundZip,
    addLocalRecordings, replaceLocalRecording, removeLocalRecording } from "../pmt-sound-workbench.js";
import { readSoundZip } from "../pmt-sound-pack.js";
import { setSoundCategories } from "../pmt-sound-categories.js";

setSoundCategories(JSON.parse(await fs.readFile(new URL("../../../sounds/categories.json",import.meta.url),"utf8")));
const root=process.env.PMT_CONVERTED_FIXTURES;
const oldRoot=process.env.PMT_SOUND_FIXTURES;
const readZip=async file=>readSoundZip(new Uint8Array(await file.arrayBuffer()),{allFiles:true});
const readFile=async p=>new File([await fs.readFile(p)],path.basename(p));
const find=(files,p)=>files.find(f=>f.path===p);
const readme=files=>new TextDecoder().decode(find(files,"README.md").bytes);
const entry=(p,s)=>({path:p,bytes:new TextEncoder().encode(s)});
const fields=workspace=>workspace.imported;
const exportZip=(workspace,name=fields(workspace).soundName)=> {
    const {category,collection,soundType}=fields(workspace);
    return prepareSubmission(workspace,category,collection,soundType,{soundName:name,
        uploadedAtEastern:"2026-12-24T11:30:00-05:00",easternTimeZoneAbbreviation:"EST"});
};
async function clips(){
    const pack=await readFile(path.join(oldRoot,"steam","Starter_Pack_Steam.zip"));
    const files=await readZip(pack);
    return [211,212,213].map(n=>find(files,"steam/0"+n+".wav").bytes);
}

test("all 15 converted ZIPs restore metadata and tracks, export and reopen preserving all 125 WAVs", {skip:!root},async()=>{
    let archives=0, recordings=0;
    for(const category of ["steam","diesel","general"])for(const collection of ["pack","individual"]){
        const folder=path.join(root,category,...(collection==="individual"?["individual"]:[]));
        let names;
        try {names=await fs.readdir(folder);}catch(e){if(e.code==="ENOENT")continue;throw e;}
        for(const filename of names.filter(n=>n.endsWith(".zip"))){
            const p=path.join(folder,filename), original=await readFile(p);
            const originalReadme=readme(await readZip(original));
            const workspace=await loadLocalSounds([original]);
            const restored=fields(workspace);
            assert.equal(restored.category,category,filename);
            assert.equal(restored.collection,collection,filename);
            assert.equal(restored.soundName,/^soundName = (.+)$/m.exec(originalReadme)[1].trim(),filename);
            assert.equal(restored.metadataPath,"README.md",filename);
            assert.equal(workspace.rows.every(r=>r.track===r.file.track),true,filename);
            const prepared=prepareWorkspace(workspace,category,collection,restored.soundType);
            assert.deepEqual(prepared.errors,[],filename);
            const output=await exportZip(workspace);
            const files=await readZip(output);
            const manifest=readme(files);
            assert.ok(manifest.includes("soundName = "+restored.soundName+"\n"),filename);
            assert.ok(manifest.includes("uploadedAtEastern = 2026-12-24T11:30:00-05:00"),filename);
            if(collection==="individual")assert.ok(manifest.includes("soundType = "+restored.soundType+"\n"),filename);
            else assert.ok(!manifest.includes("soundType = "),filename);
            for(const f of prepared.output)assert.deepEqual(find(files,f.path).bytes,f.bytes,filename+" "+f.path);
            const reopened=await loadLocalSounds([output]);
            assert.equal(reopened.imported.category,category,filename);
            assert.equal(reopened.imported.collection,collection,filename);
            assert.equal(reopened.imported.soundName,restored.soundName,filename);
            assert.equal(reopened.imported.soundType,restored.soundType,filename);
            assert.deepEqual(reopened.rows.map(r=>r.track).sort(),workspace.rows.map(r=>r.track).sort(),filename);
            assert.deepEqual(new Uint8Array(await original.arrayBuffer()),new Uint8Array(await fs.readFile(p)),filename);
            archives++;recordings+=workspace.rows.length;
        }
    }
    assert.equal(archives,15);
    assert.equal(recordings,125);
});

test("nested legacy metadata, edited category/name, replace/add/remove and sidecar preservation", {skip:!oldRoot},async()=>{
    const [attack,sustain,release]=await clips();
    const original=await writeSoundZip([
        entry("old/README.md","CATEGORY = steam\nsubmissionType = individual\nsoundName = Old whistle\nindividualSoundType = horn\nuploadedAtEastern = 2025-01-01\n"),
        {path:"old/0211-attack.wav",bytes:attack},
        {path:"old/0212-sustain.wav",bytes:sustain},
        entry("old/0211.set","volumeOffsetPercent=-15"),
        entry("old/0212-sustain.set","volumeOffsetPercent=-20"),
        entry("notes.txt","Original contributor notes")
    ],"old.zip");
    const originalBytes=new Uint8Array(await original.arrayBuffer());
    const workspace=await loadLocalSounds([original]);
    assert.equal(fields(workspace).metadataPath,"old/README.md");
    assert.equal(fields(workspace).soundType,"horn");
    assert.equal(fields(workspace).soundName,"Old whistle");
    await replaceLocalRecording(workspace,workspace.rows[0],new File([release],"different-source.wav"));
    assert.equal(workspace.rows[0].track,211);
    assert.equal(workspace.rows[0].file.path,"old/0211-attack.wav");
    assert.equal(removeLocalRecording(workspace,workspace.rows[1]),1);
    await addLocalRecordings(workspace,[new File([sustain],"0212.wav"),new File([attack],"0213.wav"),new File(["volumeOffsetPercent=-5"],"0213.set")]);
    const count=workspace.rows.length;
    await assert.rejects(addLocalRecordings(workspace,[new File([attack],"0213.wav")]),/already exists/);
    assert.equal(workspace.rows.length,count);
    const output=await prepareSubmission(workspace,"general","individual","horn",{
        soundName:"Corrected whistle",uploadedAtEastern:"2026-12-24T11:30:00-05:00",easternTimeZoneAbbreviation:"EST"});
    assert.equal(output.name,"Corrected whistle.zip");
    const files=await readZip(output);
    assert.deepEqual(files.map(f=>f.path).sort(),["0211.set","0211.wav","0212.wav","0213.set","0213.wav","README.md","notes.txt"].sort());
    assert.deepEqual(find(files,"0211.wav").bytes,release);
    assert.deepEqual(find(files,"0212.wav").bytes,sustain);
    assert.deepEqual(find(files,"0213.wav").bytes,attack);
    assert.equal(new TextDecoder().decode(find(files,"0211.set").bytes),"volumeOffsetPercent=-15");
    assert.equal(new TextDecoder().decode(find(files,"notes.txt").bytes),"Original contributor notes");
    assert.match(readme(files),/category = general\nsubmissionType = individual\nsoundName = Corrected whistle\nsoundType = horn/);
    assert.ok(!readme(files).includes("2025-01-01"));
    assert.deepEqual(new Uint8Array(await original.arrayBuffer()),originalBytes);
    const reopened=await loadLocalSounds([output]);
    assert.equal(fields(reopened).soundName,"Corrected whistle");
    assert.equal(fields(reopened).category,"general");
    assert.deepEqual(reopened.rows.map(r=>r.track).sort(),[211,212,213]);
    for(const row of [...reopened.rows])removeLocalRecording(reopened,row);
    assert.match(prepareWorkspace(reopened,"general","individual","horn").errors.join(" "),/at least one WAV/);
});

test("unknown/ambiguous legacy metadata remains reviewable, root wins, Worker filename fallback", {skip:!oldRoot},async()=>{
    const [bytes]=await clips();
    const clip={path:"0211.wav",bytes};
    const build=async (name,entries)=>loadLocalSounds([await writeSoundZip([clip,...entries],name)]);
    const invalid=await build("fallback.zip",[entry("README.md","category = unknown\nsoundName = First\nsoundName = Second\nsubmissionType = invalid\nsoundType = invented\n")]);
    assert.equal(fields(invalid).category,"");
    assert.equal(fields(invalid).soundName,"fallback");
    assert.match(fields(invalid).warnings.join(" "),/Duplicate soundname/);
    assert.ok(prepareWorkspace(invalid,"","individual",fields(invalid).soundType).errors.length);
    const rootWins=await build("a.zip",[
        entry("README.md","category = general\nsubmissionType = individual\nsoundName = Correct\nsoundType = custom\n"),
        entry("nested/README.md","category = diesel\nsubmissionType = pack\nsoundName = Ignore\n")]);
    assert.equal(fields(rootWins).soundName,"Correct");
    assert.equal(fields(rootWins).soundType,"custom");
    assert.equal(fields(rootWins).category,"general");
    const stored=await build("20261224T152900Z-abcdef1234__general__Horn sample.zip",[]);
    assert.equal(fields(stored).category,"general");
    assert.equal(fields(stored).soundName,"Horn sample");
    assert.equal(fields(stored).collection,"individual");
    assert.equal(fields(stored).soundType,"horn");
});
