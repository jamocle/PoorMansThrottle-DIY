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
    constructor(tag="",id=""){super();this.tagName=tag.toUpperCase();this.id=id;this.children=[];this.value="";this.files=[];this.disabled=false;this.hidden=false;this.open=false;this.className="";this.textContent="";this.isConnected=true;this.attributes={};this.classList={add(){},remove(){},toggle(){}};}
    append(...children){for(const child of children){this.children.push(child);if(typeof child==="object")child.parent=this;}}
    appendChild(child){this.append(child);return child;}
    replaceChildren(...children){this.children=[];this.textContent="";this.append(...children);}
    remove(){if(this.parent)this.parent.children=this.parent.children.filter(x=>x!==this);this.isConnected=false;}
    setAttribute(key,value){this.attributes[key]=value;}
    matches(selector){return selector==="input:not([type=button]):not([type=submit])"&&this.tagName==="INPUT";}
    querySelectorAll(selector){const tags=selector.split(",").map(t=>t.trim().toUpperCase());return this.children.flatMap(child=>typeof child==="object" ? [...(tags.includes(child.tagName)?[child]:[]),...child.querySelectorAll(selector)] : []);}
    querySelector(selector){if(selector.startsWith("#"))return this.find(n=>n.id===selector.slice(1));return this.querySelectorAll(selector)[0]||null;}
    find(predicate){if(predicate(this))return this;for(const c of this.children)if(typeof c==="object"){const hit=c.find(predicate);if(hit)return hit;}return null;}
    focus(){}
    showModal(){this.open=true;}
    close(){this.open=false;this.dispatchEvent(new Event("close"));}
    click(){if(!this.disabled)this.dispatchEvent(new Event("click",{cancelable:true}));}
    reset(){for(const c of this.querySelectorAll("input,select")){c.value=c.id==="soundPackCategory"?"diesel":"";if(c.id==="soundPackFile")c.files=[];}}
}
const until=async predicate=>{for(let i=0;i<500;i++){if(predicate())return;await new Promise(r=>setTimeout(r,10));}throw Error("UI state did not settle");};
const allText=e=>[e.textContent,...e.children.map(c=>typeof c==="string"?c:allText(c))].join(" ");
function setup(configured){
    const body=new Element("body"), form=new Element("form","soundPackUploadForm"), section=new Element("details","soundPacksSection");
    const ids={soundPackCategory:"select",soundUploadType:"select",soundUploadName:"input",soundUploadNameLabel:"label",
        soundPackFile:"input",soundWorkbenchDrop:"div",soundWorkbenchTypeField:"div",soundWorkbenchType:"select",
        soundWorkbenchAssignments:"div",soundWorkbenchStatus:"div",soundWorkbenchPreview:"button",
        soundWorkbenchDownload:"button",soundWorkbenchClear:"button",soundPackSubmitButton:"button",
        soundPackTurnstile:"div",soundPackUploadStatus:"div"};
    const elements=Object.fromEntries(Object.entries(ids).map(([id,tag])=>[id,new Element(tag,id)]));
    form.append(...Object.values(elements)); section.append(form); body.append(section);section.open=true;elements.soundPackCategory.value="diesel";
    const document=new EventTarget();Object.assign(document,{body,readyState:"loading",createElement:tag=>new Element(tag),createTextNode:text=>{const e=new Element("span");e.textContent=text;return e;},getElementById:id=>body.find(e=>e.id===id),querySelector:()=>null});
    const window=new EventTarget();window.PMT_SOUND_UPLOAD_CONFIG=configured?{apiUrl:"https://test.invalid",turnstileSiteKey:"site"}:{};
    window.turnstile={render(_target,options){options.callback("mock-verification");return "mock-id";},reset(){}};
    globalThis.document=document;globalThis.window=window;
    return {body,form,section,...elements};
}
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
        ui.soundPackFile.files=[zip];ui.soundPackFile.dispatchEvent(new Event("change"));
        await until(()=>!ui.soundWorkbenchPreview.disabled);
        assert.equal(ui.soundPackCategory.value,"steam");assert.equal(ui.soundUploadType.value,"pack");assert.ok(ui.soundPackSubmitButton.disabled);
        ui.soundWorkbenchPreview.click();
        await until(()=>ui.body.find(n=>n.className==="pmt-preview-status")?.textContent==="69 WAV files found.");
        assert.equal(requests.length,0);
        ui.body.find(n=>n.tagName==="DIALOG").close();
        ui.soundWorkbenchDownload.click();await until(()=>downloads.length===1&&!ui.soundWorkbenchDownload.disabled);
        assert.equal(requests.length,0);
        const output=await readSoundZip(new Uint8Array(await downloads[0].arrayBuffer()),{allFiles:true});
        assert.ok(output.some(f=>f.path==="steam/0211.wav"));
        assert.ok(output.some(f=>f.path==="README.md"));
        ui.soundWorkbenchClear.click();assert.ok(ui.soundWorkbenchPreview.disabled);
        const ui2=setup(true), app2=await importApp(2); app2.initializeSoundPackCrowdsourcing();
        const entries=await readSoundZip(new Uint8Array(await zip.arrayBuffer()));
        const clip=entries.find(f=>f.path==="steam/0211.wav");
        ui2.soundPackCategory.value="steam";ui2.soundUploadType.value="individual";
        ui2.soundWorkbenchType.value="horn";
        const selection=["attack","hold","release"].map(name=>new File([clip.bytes],name+".wav"));
        // Exercise drag/drop as well as the picker.
        const drop=new Event("drop",{cancelable:true});
        Object.defineProperty(drop,"dataTransfer",{value:{files:selection}});
        ui2.soundWorkbenchDrop.dispatchEvent(drop);
        await until(()=>ui2.soundWorkbenchAssignments.querySelectorAll("select").length===3);
        const pickers=ui2.soundWorkbenchAssignments.querySelectorAll("select");
        for(let i=0;i<3;i++){pickers[i].value=String(211+i);pickers[i].dispatchEvent(new Event("change"));}
        ui2.soundUploadName.value="Browser test horn";ui2.soundUploadName.dispatchEvent(new Event("input"));
        await until(()=>!ui2.soundPackSubmitButton.disabled);
        ui2.soundWorkbenchPreview.click();await until(()=>ui2.body.find(n=>n.className==="pmt-preview-status")?.textContent==="3 WAV files found.");
        ui2.body.find(n=>n.tagName==="DIALOG").close();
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

            app3.initializeSoundPackCrowdsourcing();
            assert.ok(ui3.soundPackCategory.children.some(n=>n.value==="electric"));
            ui3.soundPackCategory.value="electric";ui3.soundPackCategory.dispatchEvent(new Event("change"));
            assert.equal(ui3.soundUploadType.value,"individual");
            assert.ok(!ui3.soundWorkbenchType.children.some(n=>n.value==="diesel"));
            ui3.soundWorkbenchType.value="custom";
            ui3.soundPackFile.files=[new File([clip.bytes],"announcement.wav")];
            ui3.soundPackFile.dispatchEvent(new Event("change"));
            await until(()=>!ui3.soundWorkbenchPreview.disabled);
            ui3.soundUploadName.value="Electric announcement";ui3.soundUploadName.dispatchEvent(new Event("input"));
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
