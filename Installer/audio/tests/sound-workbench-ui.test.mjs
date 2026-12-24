// Dependency-free controller integration. The real app.js upload handler and
// real workbench are imported; browser-only DOM/Turnstile/POST are mocked.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { readSoundZip } from "../pmt-sound-pack.js";
import { setSoundCategories } from "../pmt-sound-categories.js";
setSoundCategories(JSON.parse(await fs.readFile(new URL("../../../sounds/categories.json",import.meta.url),"utf8")));
const root=process.env.PMT_SOUND_FIXTURES;

class Element extends EventTarget {
    constructor(tag="",id=""){super();this.tagName=tag.toUpperCase();this.id=id;this.children=[];this.value="";this.files=[];this.disabled=false;this.hidden=false;this.open=false;this.className="";this.textContent="";this.isConnected=true;this.attributes={};const classes=new Set();this.classList={add(...keys){keys.forEach(k=>classes.add(k));},remove(...keys){keys.forEach(k=>classes.delete(k));},contains(k){return classes.has(k);},toggle(k,force){const next=force===undefined?!classes.has(k):force;if(next)classes.add(k);else classes.delete(k);return next;}};}
    append(...children){for(const child of children){this.children.push(child);if(typeof child==="object")child.parent=this;}}
    appendChild(child){this.append(child);return child;}
    replaceChildren(...children){this.children=[];this.textContent="";this.append(...children);}
    remove(){if(this.parent)this.parent.children=this.parent.children.filter(x=>x!==this);this.isConnected=false;}
    setAttribute(key,value){this.attributes[key]=value;}
    removeAttribute(key){delete this.attributes[key];}
    getAttribute(key){return this.attributes[key]??null;}
    matches(selector){return selector==="input:not([type=button]):not([type=submit])"&&this.tagName==="INPUT";}
    querySelectorAll(selector){const tags=selector.split(",").map(t=>t.trim().toUpperCase());return this.children.flatMap(child=>typeof child==="object" ? [...(tags.includes(child.tagName)?[child]:[]),...child.querySelectorAll(selector)] : []);}
    querySelector(selector){if(selector.startsWith("#"))return this.find(n=>n.id===selector.slice(1));return this.querySelectorAll(selector)[0]||null;}
    find(predicate){if(predicate(this))return this;for(const c of this.children)if(typeof c==="object"){const hit=c.find(predicate);if(hit)return hit;}return null;}
    focus(){this.focused=true;}
    showModal(){this.open=true;}
    close(){this.open=false;this.dispatchEvent(new Event("close"));}
    click(){if(!this.disabled)this.dispatchEvent(new Event("click",{cancelable:true}));}
    reset(){for(const c of this.querySelectorAll("input,select")){c.value="";if(c.id==="soundPackFile")c.files=[];}}
}
const until=async predicate=>{for(let i=0;i<500;i++){if(predicate())return;await new Promise(r=>setTimeout(r,10));}throw Error("UI state did not settle");};
const allText=e=>[e.textContent,...e.children.map(c=>typeof c==="string"?c:allText(c))].join(" ");
function setup(configured){
    const body=new Element("body"), form=new Element("form","soundPackUploadForm"), section=new Element("details","soundPacksSection");
    const ids={soundPackCategory:"select",soundUploadType:"select",soundUploadName:"input",soundUploadNameLabel:"label",
        soundPackFile:"input",soundWorkbenchDrop:"div",soundWorkbenchTypeField:"div",soundWorkbenchType:"select",
        soundWorkbenchAssignments:"div",soundWorkbenchStatus:"div",soundWorkbenchPreview:"button",
        soundWorkbenchDownload:"button",soundWorkbenchClear:"button",soundPackSubmitButton:"button",
        soundPackTurnstile:"div",soundPackUploadStatus:"div",
        soundWorkbenchDialog:"dialog",soundWorkbenchOpen:"button",soundWorkbenchClose:"button",
        soundWorkbenchBack:"button",soundWorkbenchNext:"button",soundWorkbenchBody:"div",soundWorkbenchReview:"div",
        soundWorkbenchStep1:"section",soundWorkbenchStep2:"section",soundWorkbenchStep3:"section",
        soundWorkbenchStep1Heading:"h3",soundWorkbenchStep2Heading:"h3",soundWorkbenchStep3Heading:"h3",
        soundWorkbenchStep1Label:"li",soundWorkbenchStep2Label:"li",soundWorkbenchStep3Label:"li"};
    const elements=Object.fromEntries(Object.entries(ids).map(([id,tag])=>[id,new Element(tag,id)]));
    const {soundWorkbenchDialog:dialog,soundWorkbenchOpen:opener,soundWorkbenchBody:scroll,
        soundWorkbenchStep1:step1,soundWorkbenchStep2:step2,soundWorkbenchStep3:step3}=elements;
    const appendIds=(target,...ids)=>target.append(...ids.map(id=>elements[id]));
    appendIds(step1,"soundWorkbenchStep1Heading","soundPackFile","soundWorkbenchDrop");
    appendIds(step2,"soundWorkbenchStep2Heading","soundPackCategory","soundUploadType","soundUploadName",
        "soundUploadNameLabel","soundWorkbenchTypeField","soundWorkbenchType","soundWorkbenchAssignments");
    appendIds(step3,"soundWorkbenchStep3Heading","soundWorkbenchReview","soundWorkbenchDownload","soundPackTurnstile","soundPackSubmitButton");
    appendIds(scroll,"soundPackUploadStatus","soundWorkbenchStatus");scroll.append(step1,step2,step3);
    appendIds(form,"soundWorkbenchClose","soundWorkbenchStep1Label","soundWorkbenchStep2Label","soundWorkbenchStep3Label");
    form.append(scroll);appendIds(form,"soundWorkbenchBack","soundWorkbenchClear","soundWorkbenchPreview","soundWorkbenchNext");
    dialog.append(form);section.append(opener,dialog);body.append(section);section.open=true;
    const document=new EventTarget();Object.assign(document,{body,readyState:"loading",createElement:tag=>new Element(tag),createTextNode:text=>{const e=new Element("span");e.textContent=text;return e;},getElementById:id=>body.find(e=>e.id===id),querySelector:()=>null});
    const window=new EventTarget();window.PMT_SOUND_UPLOAD_CONFIG=configured?{apiUrl:"https://test.invalid",turnstileSiteKey:"site"}:{};
    window.turnstile={renderCount:0,render(_target,options){this.renderCount++;this.lastOptions=options;options.callback("mock-verification");return "mock-id";},reset(){}};
    globalThis.document=document;globalThis.window=window;
    return {body,form,section,...elements};
}
const stepOf=ui=>Number(ui.form.attributes["data-step"]);
const nextStep=async (ui,expected)=>{await until(()=>!ui.soundWorkbenchNext.disabled);ui.soundWorkbenchNext.click();assert.equal(stepOf(ui),expected);};
const previewDialog=ui=>ui.body.find(n=>n.tagName==="DIALOG"&&n.className==="pmt-audio-preview");
async function importApp(n){
    let source=await fs.readFile(new URL("../../app.js",import.meta.url),"utf8");
    source=source.replace(/^import \{ marked \} from "[^"]+";/m,"const marked={};")
        .replace('"./audio/pmt-sound-workbench.js"',JSON.stringify(new URL("../pmt-sound-workbench.js",import.meta.url).href));
    source=source.replace('"./audio/pmt-sound-categories.js"',JSON.stringify(new URL("../pmt-sound-categories.js",import.meta.url).href));
    source+="\nexport {initializeSoundPackCrowdsourcing,submitSoundPack,renderSoundCategoryGroups,loadSoundPacks};\n// test "+n;
    return import("data:text/javascript;base64,"+Buffer.from(source).toString("base64"));
}
test("real form controller: local preview and download with no upload config; explicit secure submit only",{skip:!root},async()=>{
    const originalFetch=globalThis.fetch, originalDocument=globalThis.document,originalWindow=globalThis.window;
    const originalURL=URL.createObjectURL, originalRevoke=URL.revokeObjectURL,originalTimer=globalThis.setTimeout;
    const requests=[], downloads=[];
    let fail=false;
    globalThis.fetch=async (url,options)=>{
        requests.push({url,options});
        assert.equal(url,"https://test.invalid/submit");assert.equal(options.method,"POST");
        return {ok:!fail,json:async()=>fail?{message:"Mock rejection"}:{success:true}};
    };
    URL.createObjectURL=file=>{downloads.push(file);return "blob:local";};URL.revokeObjectURL=()=>{};
    globalThis.setTimeout=(fn,ms,...args)=>{const t=originalTimer(fn,ms,...args);if(ms===30000)t.unref();return t;};
    try {
        const zip=new File([await fs.readFile(path.join(root,"steam","Starter_Pack_Steam.zip"))],"Starter_Pack_Steam.zip");
        const ui=setup(false), app=await importApp(1);
        app.initializeSoundPackCrowdsourcing();
        assert.equal(ui.soundWorkbenchDialog.open,false);
        ui.soundWorkbenchOpen.click();
        assert.equal(ui.soundWorkbenchDialog.open,true);
        assert.equal(stepOf(ui),1);
        assert.equal(ui.soundWorkbenchNext.disabled,true);
        ui.soundPackFile.files=[zip];ui.soundPackFile.dispatchEvent(new Event("change"));
        await nextStep(ui,2);
        assert.equal(ui.soundWorkbenchStep1.hidden,true);
        assert.equal(ui.soundWorkbenchStep2.hidden,false);
        assert.equal(ui.soundWorkbenchStep2Label.attributes["aria-current"],"step");
        assert.equal(ui.soundWorkbenchStep2Heading.focused,true);
        assert.equal(ui.soundPackCategory.value,"steam");assert.equal(ui.soundUploadType.value,"pack");assert.ok(ui.soundPackSubmitButton.disabled);
        ui.soundWorkbenchPreview.click();
        await until(()=>ui.body.find(n=>n.className==="pmt-preview-status")?.textContent==="69 WAV files found.");
        assert.equal(requests.length,0);
        previewDialog(ui).close();
        assert.equal(ui.soundWorkbenchDialog.open,true);
        assert.equal(stepOf(ui),2);
        assert.equal(ui.soundWorkbenchPreview.focused,true);
        ui.soundWorkbenchClose.click();
        assert.equal(ui.soundWorkbenchDialog.open,false);
        assert.equal(ui.soundWorkbenchOpen.focused,true);
        ui.soundWorkbenchOpen.click();
        assert.equal(stepOf(ui),2);
        assert.equal(ui.soundPackCategory.value,"steam");
        assert.equal(ui.soundWorkbenchAssignments.querySelectorAll("select").length,69);
        ui.soundWorkbenchBack.click();assert.equal(stepOf(ui),1);
        await nextStep(ui,2);
        await nextStep(ui,3);
        ui.soundWorkbenchDownload.click();await until(()=>downloads.length===1&&!ui.soundWorkbenchDownload.disabled);
        assert.equal(requests.length,0);
        const output=await readSoundZip(new Uint8Array(await downloads[0].arrayBuffer()),{allFiles:true});
        assert.ok(output.some(f=>f.path==="steam/0211.wav"));
        assert.ok(output.some(f=>f.path==="README.md"));
        ui.soundWorkbenchClear.click();assert.ok(ui.soundWorkbenchPreview.disabled);assert.equal(stepOf(ui),1);
        const ui2=setup(true), app2=await importApp(2); app2.initializeSoundPackCrowdsourcing();
        assert.equal(window.turnstile.renderCount,0);
        ui2.soundWorkbenchOpen.click();assert.equal(window.turnstile.renderCount,0);
        ui2.soundPackTurnstile.clientWidth=250;
        const entries=await readSoundZip(new Uint8Array(await zip.arrayBuffer()));
        const clip=entries.find(f=>f.path==="steam/0211.wav");
        ui2.soundPackCategory.value="steam";ui2.soundUploadType.value="individual";
        ui2.soundWorkbenchType.value="horn";
        const selection=["attack","hold","release"].map(name=>new File([clip.bytes],name+".wav"));
        // Exercise drag/drop as well as the picker.
        const drop=new Event("drop",{cancelable:true});
        Object.defineProperty(drop,"dataTransfer",{value:{files:selection}});
        ui2.soundWorkbenchDrop.dispatchEvent(drop);
        await nextStep(ui2,2);
        assert.equal(ui2.soundWorkbenchNext.disabled,true);
        await until(()=>ui2.soundWorkbenchAssignments.querySelectorAll("select").length===3);
        const pickers=ui2.soundWorkbenchAssignments.querySelectorAll("select");
        assert.ok(pickers[0].children.some(n=>n.value==="211"&&n.textContent.includes("start (attack)")&&n.textContent.includes("0211")));
        for(let i=0;i<3;i++){pickers[i].value=String(211+i);pickers[i].dispatchEvent(new Event("change"));}
        ui2.soundUploadName.value="Browser test horn";ui2.soundUploadName.dispatchEvent(new Event("input"));
        assert.equal(ui2.soundPackSubmitButton.disabled,true);
        await app2.submitSoundPack(new Event("submit",{cancelable:true}));
        assert.equal(requests.length,0);
        await until(()=>!ui2.soundWorkbenchNext.disabled);
        ui2.soundWorkbenchPreview.click();await until(()=>ui2.body.find(n=>n.className==="pmt-preview-status")?.textContent==="3 WAV files found.");
        previewDialog(ui2).close();
        assert.equal(window.turnstile.renderCount,0);
        await nextStep(ui2,3);
        await until(()=>window.turnstile.renderCount===1);
        assert.equal(window.turnstile.lastOptions.size,"compact");
        ui2.soundWorkbenchDownload.click();await until(()=>downloads.length===2&&!ui2.soundWorkbenchDownload.disabled);
        assert.equal(requests.length,0);
        const edited=await readSoundZip(new Uint8Array(await downloads[1].arrayBuffer()),{allFiles:true});
        for(const track of ["0211","0212","0213"])assert.deepEqual(edited.find(f=>f.path===track+".wav").bytes,clip.bytes);
        assert.equal(ui2.soundPackSubmitButton.disabled,false);
        // Only the existing explicit submit handler is allowed to POST.
        await app2.submitSoundPack(new Event("submit",{cancelable:true}));
        assert.equal(requests.length,1);
        const data=requests[0].options.body;
        assert.equal(data.get("category"),"steam");assert.equal(data.get("submissionType"),"individual");
        assert.equal(data.get("soundName"),"Browser test horn");assert.equal(data.get("turnstileToken"),"mock-verification");
        const sent=await readSoundZip(new Uint8Array(await data.get("file").arrayBuffer()),{allFiles:true});
        for(const track of ["0211","0212","0213"])assert.deepEqual(sent.find(f=>f.path===track+".wav").bytes,clip.bytes);
        assert.match(allText(ui2.soundPackUploadStatus),/submitted successfully/);
        assert.ok(ui2.soundWorkbenchPreview.disabled);
        assert.equal(stepOf(ui2),1);
        assert.equal(ui2.soundWorkbenchStep1Heading.focused,true);
        const original=JSON.parse(await fs.readFile(new URL("../../../sounds/categories.json",import.meta.url),"utf8"));
        setSoundCategories([...original,{id:"electric",label:"Electric",profile:"individual",allowPacks:false}]);
        try {
            const ui3=setup(true), app3=await importApp(3);
            const groups=new Element("div","soundPackCategoryGroups");ui3.section.append(groups);
            app3.renderSoundCategoryGroups();
            assert.ok(groups.find(n=>n.id==="electricIndividualSoundList"));
            assert.ok(!groups.find(n=>n.id==="electricSoundPackList"));
            const submitFetch=globalThis.fetch, requestsForLibrary=[];
            try {
                globalThis.fetch=async url=>{
                    requestsForLibrary.push(url);
                    return Response.json(url.includes("/sounds/electric/individual?") ? [{type:"file",name:"Announcement.zip",sha:"test"}] : []);
                };
                await app3.loadSoundPacks();
                assert.ok(requestsForLibrary.some(url=>url.includes("/sounds/electric/individual?")));
                assert.ok(!requestsForLibrary.some(url=>url.includes("/sounds/electric?")));
                assert.ok(groups.find(n=>n.href?.includes("../sounds/electric/individual/Announcement.zip")));
            } finally {globalThis.fetch=submitFetch;}

            app3.initializeSoundPackCrowdsourcing();ui3.soundWorkbenchOpen.click();
            assert.ok(groups.find(n=>n.src==="general-sounds.png"));
            assert.ok(groups.find(n=>n.src==="steam-engine.png"));
            assert.ok(groups.find(n=>n.src==="diesel-engine.png"));
            assert.ok(ui3.soundPackCategory.children.some(n=>n.value==="electric"));
            ui3.soundPackCategory.value="electric";ui3.soundPackCategory.dispatchEvent(new Event("change"));
            assert.equal(ui3.soundUploadType.value,"individual");
            assert.ok(!ui3.soundWorkbenchType.children.some(n=>n.value==="diesel"));
            ui3.soundWorkbenchType.value="custom";
            ui3.soundPackFile.files=[new File([clip.bytes],"announcement.wav")];
            ui3.soundPackFile.dispatchEvent(new Event("change"));
            await nextStep(ui3,2);
            ui3.soundUploadName.value="Electric announcement";ui3.soundUploadName.dispatchEvent(new Event("input"));
            await nextStep(ui3,3);
            await until(()=>!ui3.soundPackSubmitButton.disabled);
            await app3.submitSoundPack(new Event("submit",{cancelable:true}));
            assert.equal(requests.length,2);
            assert.equal(requests[1].options.body.get("category"),"electric");
            const sentElectric=await readSoundZip(new Uint8Array(await requests[1].options.body.get("file").arrayBuffer()),{allFiles:true});
            assert.deepEqual(sentElectric.find(f=>f.path==="announcement.wav").bytes,clip.bytes);
        } finally {setSoundCategories(original);}

    } finally {
        globalThis.fetch=originalFetch;globalThis.document=originalDocument;globalThis.window=originalWindow;
        URL.createObjectURL=originalURL;URL.revokeObjectURL=originalRevoke;globalThis.setTimeout=originalTimer;
    }
});

test("Choose Files re-imports a downloaded ZIP, enables local edits and submits a new copy explicitly",{skip:!root},async()=>{
    const originalFetch=globalThis.fetch, originalDocument=globalThis.document, originalWindow=globalThis.window;
    const originalURL=URL.createObjectURL, originalRevoke=URL.revokeObjectURL, originalTimer=globalThis.setTimeout;
    const requests=[], downloads=[];
    globalThis.fetch=async (url,options)=>{
        requests.push({url,options});
        assert.equal(url,"https://test.invalid/submit");
        assert.equal(options.method,"POST");
        return {ok:true,json:async()=>({success:true})};
    };
    URL.createObjectURL=file=>{downloads.push(file);return "blob:local";}; URL.revokeObjectURL=()=>{};
    globalThis.setTimeout=(fn,ms,...args)=>{const t=originalTimer(fn,ms,...args);if(ms===30000)t.unref();return t;};
    try {
        const originalPath=path.join(root,"steam","individual","PMT_train_station_sounds_loop.zip");
        const originalBytes=await fs.readFile(originalPath);
        const source=new File([originalBytes],"PMT_train_station_sounds_loop.zip");
        const entries=await readSoundZip(new Uint8Array(await source.arrayBuffer()),{allFiles:true});
        const oldTrack=entries.find(f=>f.path.endsWith(".wav"));
        const ui=setup(true), app=await importApp(4);
        app.initializeSoundPackCrowdsourcing();ui.soundWorkbenchOpen.click();
        ui.soundUploadName.value="Stale name";
        ui.soundUploadType.value="pack";
        ui.soundPackFile.files=[source]; ui.soundPackFile.dispatchEvent(new Event("change"));
        await nextStep(ui,2);
        assert.equal(ui.soundPackCategory.value,"steam");
        assert.equal(ui.soundUploadType.value,"individual");
        assert.equal(ui.soundWorkbenchType.value,"custom");
        assert.equal(ui.soundUploadName.value,"Train station background sounds. Can be used for Steam and Diesel");
        assert.match(allText(ui.soundWorkbenchStatus),/Existing PMT metadata loaded/);
        assert.equal(ui.soundWorkbenchAssignments.querySelectorAll("select")[0].value,"");

        // Correct classification and name; exercise all recording edit controls.
        ui.soundPackCategory.value="general";ui.soundPackCategory.dispatchEvent(new Event("change"));
        ui.soundUploadName.value="Corrected station ambience";ui.soundUploadName.dispatchEvent(new Event("input"));
        const packBytes=await fs.readFile(path.join(root,"steam","Starter_Pack_Steam.zip"));
        const pack=await readSoundZip(new Uint8Array(packBytes));
        const otherClip=pack.find(f=>f.path==="steam/0211.wav");
        const replacement=ui.body.find(n=>n.attributes["aria-label"]==="Replacement WAV for "+oldTrack.path);
        assert.ok(replacement);
        replacement.files=[new File([otherClip.bytes],"replacement.wav")];replacement.dispatchEvent(new Event("change"));
        await until(()=>allText(ui.soundWorkbenchStatus).includes("WAV replaced locally"));
        const add=ui.body.find(n=>n.attributes["aria-label"]==="Add recordings to current ZIP");
        add.files=[new File([oldTrack.bytes],"ambience-extra.wav")];add.dispatchEvent(new Event("change"));
        await until(()=>ui.soundWorkbenchAssignments.querySelectorAll("select").length===2&&!ui.soundWorkbenchNext.disabled);
        const remove=ui.body.find(n=>n.attributes["aria-label"]==="Remove WAV ambience-extra.wav");
        remove.click();
        await until(()=>ui.soundWorkbenchAssignments.querySelectorAll("select").length===1&&!ui.soundWorkbenchNext.disabled);
        assert.equal(requests.length,0);

        ui.soundWorkbenchPreview.click();
        await until(()=>ui.body.find(n=>n.className==="pmt-preview-status")?.textContent==="1 WAV file found." ||
            ui.body.find(n=>n.className==="pmt-preview-status")?.textContent==="1 WAV files found.");
        previewDialog(ui).close();
        await nextStep(ui,3);
        ui.soundWorkbenchDownload.click();
        await until(()=>downloads.length===1&&!ui.soundWorkbenchDownload.disabled);
        assert.equal(requests.length,0);
        const downloaded=downloads[0];
        assert.equal(downloaded.name,"Corrected station ambience.zip");
        const prepared=await readSoundZip(new Uint8Array(await downloaded.arrayBuffer()),{allFiles:true});
        assert.deepEqual(prepared.find(f=>f.path==="stationsounds.wav").bytes,otherClip.bytes);
        assert.match(new TextDecoder().decode(prepared.find(f=>f.path==="README.md").bytes),/category = general\nsubmissionType = individual\nsoundName = Corrected station ambience\nsoundType = custom/);
        await until(()=>!ui.soundPackSubmitButton.disabled);
        await app.submitSoundPack(new Event("submit",{cancelable:true}));
        assert.equal(requests.length,1);
        const first=requests[0].options.body;
        assert.deepEqual([...first.keys()].sort(),["category","file","soundName","submissionType","turnstileToken"].sort());
        assert.equal(first.get("category"),"general");assert.equal(first.get("soundName"),"Corrected station ambience");
        const uploaded=first.get("file");
        assert.equal(uploaded.name,"Corrected station ambience.zip");

        // Start a fresh form session using the submitted archive, then explicitly
        // send a new copy, not an edit/update to the first request.
        const ui2=setup(true),app2=await importApp(5);
        app2.initializeSoundPackCrowdsourcing();ui2.soundWorkbenchOpen.click();
        ui2.soundPackFile.files=[uploaded];ui2.soundPackFile.dispatchEvent(new Event("change"));
        await nextStep(ui2,2);
        assert.equal(ui2.soundPackCategory.value,"general");
        assert.equal(ui2.soundUploadType.value,"individual");
        assert.equal(ui2.soundWorkbenchType.value,"custom");
        assert.equal(ui2.soundUploadName.value,"Corrected station ambience");
        ui2.soundUploadName.value="Station ambience revised again";ui2.soundUploadName.dispatchEvent(new Event("input"));
        assert.equal(requests.length,1);
        await nextStep(ui2,3);
        await until(()=>!ui2.soundPackSubmitButton.disabled);
        await app2.submitSoundPack(new Event("submit",{cancelable:true}));
        assert.equal(requests.length,2);
        const second=requests[1].options.body;
        assert.deepEqual([...second.keys()].sort(),[...first.keys()].sort());
        assert.equal(second.get("soundName"),"Station ambience revised again");
        assert.equal(second.get("file").name,"Station ambience revised again.zip");
        const secondZip=await readSoundZip(new Uint8Array(await second.get("file").arrayBuffer()),{allFiles:true});
        assert.deepEqual(secondZip.find(f=>f.path==="stationsounds.wav").bytes,otherClip.bytes);
        assert.equal(secondZip.filter(f=>f.path==="README.md").length,1);
        assert.match(new TextDecoder().decode(secondZip.find(f=>f.path==="README.md").bytes),/soundName = Station ambience revised again/);
        assert.deepEqual(Buffer.from(await source.arrayBuffer()),originalBytes);
    } finally {
        globalThis.fetch=originalFetch;globalThis.document=originalDocument;globalThis.window=originalWindow;
        URL.createObjectURL=originalURL;URL.revokeObjectURL=originalRevoke;globalThis.setTimeout=originalTimer;
    }
});
