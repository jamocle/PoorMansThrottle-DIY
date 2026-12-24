// The workbench prepares and previews existing recordings locally.
// No fetch, upload, or audio processing occurs here.
import { readSoundZip, crc32, trackNumber, SOUND_TYPES, four, roleName } from "./pmt-sound-pack.js";
import { getSoundCategory, allowsCollection } from "./pmt-sound-categories.js";
import { openSoundPreview } from "./pmt-audio-simulator.js";
import { addOrReplaceRootReadme } from "../zip-readme.js";

const MiB = 1024 * 1024;
const MAX_FILE = 48 * MiB;
const MAX_TOTAL = 96 * MiB;
const MAX_ARCHIVE = 128 * MiB;
const MAX_UPLOAD = 20 * MiB;
const MAX_ENTRIES = 4096;
const MAX_README = 64 * 1024;
const text = new TextEncoder();
const base = path => path.split("/").pop();
const parent = path => path.slice(0, path.lastIndexOf("/") + 1);
const isWav = path => /\.wav$/i.test(path);
const isSet = path => /\.set$/i.test(path);
const isReadme = path => /^readme\.md$/i.test(path);
const validTrack = n => Number.isInteger(n) && n >= 1 && n <= 9999;
const safePath = path => !!path && !/^[a-z]:|[\\\0]/i.test(path) && !path.split("/").some(p => !p || p === "." || p === "..");
const makeFile = (file, path) => ({ path, bytes: file.bytes, track: trackNumber(path) });

export function inspectWav(bytes) {
    const fail = message => ({ error: message });
    if (bytes.length < 12) return fail("Truncated WAV");
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const id = p => String.fromCharCode(...bytes.subarray(p, p + 4));
    if (id(0) !== "RIFF" || id(8) !== "WAVE") return fail("Not a RIFF/WAVE file");
    const end = v.getUint32(4, true) + 8;
    if (end > bytes.length || end < 12) return fail("Truncated WAV container");
    let format, channels, rate, bits, align, dataSize;
    for (let p = 12; p + 8 <= end;) {
        const size = v.getUint32(p + 4, true), start = p + 8;
        if (start + size > end) return fail("Truncated WAV chunk");
        if (id(p) === "fmt ") {
            if (size < 16) return fail("Invalid WAV format chunk");
            format = v.getUint16(start, true);
            channels = v.getUint16(start + 2, true);
            rate = v.getUint32(start + 4, true);
            align = v.getUint16(start + 12, true);
            bits = v.getUint16(start + 14, true);
        } else if (id(p) === "data") dataSize = size;
        p = start + size + (size & 1);
    }
    if (!format || !dataSize || !align || dataSize % align) return fail("Missing or invalid WAV audio data");
    const description = [rate + " Hz", channels === 1 ? "mono" : channels + " channels", bits + "-bit"].join(" · ");
    if (format !== 1 || channels !== 1 || bits !== 16 || align !== 2 || ![22050, 44100].includes(rate))
        return { description, error: "PMT requires mono signed 16-bit PCM at 22,050 or 44,100 Hz" };
    return { description, warning: rate === 44100 ? "44,100 Hz requires PMT's matching sample-rate setting." : "" };
}

// Read only the editable PMT metadata fields, not historical submission
// identifiers or timestamps. README contents are data, never executable HTML.
function parseImportReadme(file) {
    const fields = {}, seen = new Set(), warnings = [];
    if (file.bytes.length > MAX_README) return {fields,warnings:["README is too large to import; review the fields manually."],recognized:false};
    let content;
    try { content = new TextDecoder("utf-8",{fatal:true}).decode(file.bytes); }
    catch { return {fields,warnings:["README is not valid UTF-8; review the fields manually."],recognized:false}; }
    for (const line of content.split(/\r?\n/)) {
        const match = /^\s*(category|submissionType|soundName|soundType|individualSoundType)\s*=\s*(.*?)\s*$/i.exec(line);
        if (!match) continue;
        const key = match[1].toLowerCase().replace("individualsoundtype","soundtype");
        if (seen.has(key)) {
            delete fields[key];
            if (!warnings.includes("Duplicate "+key+" metadata; review the field manually."))
                warnings.push("Duplicate "+key+" metadata; review the field manually.");
        } else {
            fields[key] = match[2].trim();
            seen.add(key);
        }
    }
    return {fields,warnings,recognized:seen.size > 0};
}

const isSoundTypeAllowed = (category, type) =>
    Object.hasOwn(SOUND_TYPES,type) &&
    !(getSoundCategory(category)?.profile === "individual" && ["chuff","diesel","steam"].includes(type));

// A root PMT README is authoritative. A single nested PMT README is
// accepted for older archives; unrelated contributor notes stay intact.
export function importedFields(workspace) {
    if (!workspace.original) return null;
    const readmes = workspace.files.filter(f => /^readme\.md$/i.test(base(f.path))).map(file=>({file,...parseImportReadme(file)}));
    const root = readmes.find(r=>isReadme(r.file.path));
    const nested = readmes.filter(r=>!isReadme(r.file.path) && r.recognized);
    const selected = root?.recognized ? root : nested.length === 1 ? nested[0] : null;
    const warnings = [...(selected?.warnings || root?.warnings || [])];
    if (!selected && nested.length > 1) warnings.push("Multiple nested PMT READMEs were found; review the fields manually.");
    const fields = selected?.fields || {};
    const stored = /^(\d{8}T\d{6}Z-[a-f0-9]{10})__([a-z][a-z0-9-]{0,39})__(.+)\.zip$/i.exec(workspace.original.name);
    const suppliedCategory = (fields.category || "").toLowerCase();
    const category = getSoundCategory(suppliedCategory) ? suppliedCategory :
        workspace.suggestedCategory || (getSoundCategory(stored?.[2]?.toLowerCase()) ? stored[2].toLowerCase() : "");
    if (fields.category && !getSoundCategory(suppliedCategory)) warnings.push("The recorded category is not configured; review the category.");
    if (!category) warnings.push("No sound category could be determined. Choose the appropriate category.");
    const suppliedCollection = (fields.submissiontype || "").toLowerCase();
    const supported = suppliedCollection === "pack" || suppliedCollection === "individual";
    let collection = supported ? suppliedCollection :
        getSoundCategory(workspace.suggestedCategory)?.allowPacks ? "pack" : "individual";
    if (category && !allowsCollection(category,collection)) {
        warnings.push("The recorded upload type is not supported by this category; individual sounds selected.");
        collection = "individual";
    } else if (!supported) warnings.push("Upload type inferred from the archive; review before submitting.");
    const safeName = (fields.soundname || "").replace(/[\x00-\x1f\x7f]/g," ").trim();
    const soundName = safeName || (stored?.[3] || workspace.original.name.replace(/\.zip$/i,"")).replace(/[\x00-\x1f\x7f]/g," ").trim();
    const recordedType = (fields.soundtype || "").toLowerCase();
    let soundType = "";
    if (collection === "individual") {
        if (isSoundTypeAllowed(category,recordedType)) soundType=recordedType;
        else {
            soundType=suggestSoundType(workspace.rows,category) || "custom";
            if (recordedType) warnings.push("The recorded individual sound type is unsupported; review the inferred type.");
            else if (soundType === "custom") warnings.push("No specific playback type could be determined; custom WAV playback selected.");
        }
    }
    return {category,collection,soundName,soundType,warnings,metadataPath:selected?.file.path || null};
}

export async function loadLocalSounds(selection) {
    const chosen = [...selection];
    if (!chosen.length) throw new Error("Choose a ZIP or one or more WAV files.");
    if (chosen.length > MAX_ENTRIES) throw new Error("Too many selected files.");
    const zip = chosen.filter(f => /\.zip$/i.test(f.name));
    if (zip.length && chosen.length !== 1) throw new Error("Choose one ZIP, or WAV and optional .set files, not both.");
    let files, original = null;
    if (zip.length) {
        original = zip[0];
        if (original.size > MAX_ARCHIVE) throw new Error("ZIP exceeds the 128 MiB preview limit.");
        files = await readSoundZip(new Uint8Array(await original.arrayBuffer()), { allFiles: true });
    } else {
        if (chosen.some(f => !/\.(wav|set)$/i.test(f.name) || !safePath(f.name) || f.size > MAX_FILE) ||
            chosen.reduce((sum, f) => sum + f.size, 0) > MAX_TOTAL)
            throw new Error("Choose WAV and optional .set files within the 48 MiB per-file / 96 MiB total preview limits.");
        const names = chosen.map(f => f.name.toLowerCase());
        if (new Set(names).size !== names.length) throw new Error("Selected files have duplicate names.");
        files = await Promise.all(chosen.map(async f => ({ path:f.name, bytes:new Uint8Array(await f.arrayBuffer()), track:trackNumber(f.name) })));
    }
    const rows = files.filter(f => isWav(f.path)).map(file => ({
        file, track: validTrack(file.track) ? file.track : null, info: inspectWav(file.bytes)
    }));
    if (!rows.length) throw new Error("No WAV files were found.");
    const roots = new Set(rows.map(({file}) => file.path.split("/").slice(0,-1).find(p => getSoundCategory(p.toLowerCase()))?.toLowerCase()));
    const suggestedCategory = roots.size === 1 ? [...roots][0] : undefined;
    const workspace = { original, files, rows, suggestedCategory, edited:false };
    workspace.imported = importedFields(workspace);
    return workspace;
}

function validateEditedFiles(files) {
    if (files.length > MAX_ENTRIES || files.some(f=>!safePath(f.path) || f.bytes.length > MAX_FILE) ||
        files.reduce((sum,f)=>sum+f.bytes.length,0) > MAX_TOTAL)
        throw new Error("The edited selection exceeds the local file or ZIP size limits.");
    if (new Set(files.map(f=>f.path.toLowerCase())).size !== files.length)
        throw new Error("A file with that name already exists. Use Replace WAV to change an existing recording.");
}

export async function addLocalRecordings(workspace, selection) {
    const chosen = [...selection];
    if (!chosen.length || chosen.some(f=>!/\.(wav|set)$/i.test(f.name)))
        throw new Error("Choose WAV and optional .set files to add.");
    const addition = await loadLocalSounds(chosen);
    const files = [...workspace.files,...addition.files];
    validateEditedFiles(files);
    workspace.files=files;
    workspace.rows=[...workspace.rows,...addition.rows];
    workspace.edited=true;
}

export async function replaceLocalRecording(workspace, row, file) {
    if (!workspace.rows.includes(row) || !file || !/\.wav$/i.test(file.name) || file.size > MAX_FILE)
        throw new Error("Choose one WAV recording within the 48 MiB file limit.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    // Preserve the original path and assigned track, so associated .set
    // files move with this recording and a new filename cannot change its role.
    const replacement={...row.file,bytes};
    const files=workspace.files.map(f=>f===row.file?replacement:f);
    validateEditedFiles(files);
    workspace.files=files;
    row.file=replacement;
    row.info=inspectWav(bytes);
    row.replacementName=file.name;
    workspace.edited=true;
}

export function removeLocalRecording(workspace, row) {
    if (!workspace.rows.includes(row)) return;
    const stem = row.file.path.toLowerCase().replace(/\.wav$/i,"");
    const numberedStem = validTrack(row.file.track) ? parent(row.file.path).toLowerCase()+four(row.file.track) : null;
    const numberUnique = numberedStem && workspace.rows.filter(r=>validTrack(r.file.track) &&
        parent(r.file.path).toLowerCase()+four(r.file.track)===numberedStem).length===1;
    const sidecars=workspace.files.filter(f=>isSet(f.path) && (
        f.path.toLowerCase().replace(/\.set$/i,"")===stem ||
        (numberUnique && f.path.toLowerCase().replace(/\.set$/i,"")===numberedStem)));
    workspace.files=workspace.files.filter(f=>f!==row.file && !sidecars.includes(f));
    workspace.rows=workspace.rows.filter(r=>r!==row);
    workspace.edited=true;
    return sidecars.length;
}

export function trackOptions(category, collection, soundType) {
    const profile = getSoundCategory(category)?.profile;
    const allowed = collection === "individual" ? [soundType] :
        ["horn", "bell", ...(profile === "steam" ? ["chuff","steam"] : profile === "diesel" ? ["diesel"] : []), "brake", "chatter"];
    const plainRoles = {211:"Horn / whistle start (attack)",212:"Horn / whistle loop (sustain)",213:"Horn / whistle ending (release)",
        80:"Brake start (intro)",81:"Brake loop (sustain)",82:"Brake ending (release)"};
    return allowed.flatMap(type => (SOUND_TYPES[type]?.tracks || []).map(id => ({
        id, label: (plainRoles[id] || roleName(id,type)) + " · " + four(id)
    })));
}

export function suggestSoundType(rows, category) {
    const profile = getSoundCategory(category)?.profile;
    const tracks = rows.map(r => r.track);
    if (tracks.some(n => n === null)) return "";
    const matches = Object.entries(SOUND_TYPES).filter(([type, info]) =>
        !(type === "chuff" && profile !== "steam") && !(type === "diesel" && profile !== "diesel") && !(type === "steam" && profile === "individual") &&
        info.tracks.length && tracks.every(n => info.tracks.includes(n)));
    return matches.length === 1 ? matches[0][0] : "";
}

// One normalized set of paths is used for both local preview and exported ZIP.
// Other safe archive entries are preserved; explicitly numbered .set sidecars
// are moved/renamed with their original same-directory recording.
export function prepareWorkspace(workspace, category, collection, soundType) {
    const errors = [], warnings = [], previewFiles = [], output = [];
    const selectedType = Object.hasOwn(SOUND_TYPES,soundType) ? SOUND_TYPES[soundType] : null;
    const profile = getSoundCategory(category)?.profile;
    if (!allowsCollection(category,collection))
        errors.push("Choose a configured sound category and supported upload type.");
    if (profile === "individual" && ["chuff","diesel","steam"].includes(soundType))
        errors.push("Choose a non-engine-specific sound type for this category.");
    if (collection === "individual" && !selectedType) errors.push("Choose the individual sound type.");
    if (!workspace.rows.length) errors.push("Add at least one WAV recording.");
    const prefix = collection === "pack" ? profile + "/" : "";
    const paths = new Set(), assigned = new Map(), sourceRows = new Map(), sourceNumberRows = new Map();
    const custom = collection === "pack" || soundType === "custom";
    const add = (file, path) => {
        if (!safePath(path) || paths.has(path.toLowerCase())) {
            errors.push("Conflicting or unsafe output path: " + path);
            return;
        }
        paths.add(path.toLowerCase());
        output.push(makeFile(file,path));
    };
    for (const row of workspace.rows) {
        const { file, track, info } = row;
        if (info.error) errors.push(base(file.path) + ": " + info.error);
        if (info.warning) warnings.push(base(file.path) + ": " + info.warning);
        if (track !== null && !validTrack(track)) errors.push("Invalid number for " + base(file.path));
        if (track === null && (collection === "pack" || (collection === "individual" && soundType !== "custom")))
            errors.push("Assign a PMT track to " + base(file.path) + ".");
        if (validTrack(track)) {
            if (!custom && selectedType && !selectedType.tracks.includes(track))
                errors.push(four(track) + " is not a track for " + selectedType.label + ".");
            if (assigned.has(track)) errors.push("Track " + four(track) + " is assigned more than once.");
            assigned.set(track,row);
        } else if (soundType === "custom") warnings.push(base(file.path) + " is unnumbered; assign a custom PMT track before installing on hardware.");
        const unassignedName = trackNumber(file.path) !== null ? "unassigned-" + base(file.path) : base(file.path);
        const path = prefix + (validTrack(track) ? four(track) + ".wav" : unassignedName);
        sourceRows.set(file.path.toLowerCase().replace(/\.wav$/i,""), row);
        if (validTrack(file.track)) {
            const key = parent(file.path).toLowerCase() + four(file.track);
            sourceNumberRows.set(key, sourceNumberRows.has(key) ? null : row);
        }
        previewFiles.push({...makeFile(file,path),track:validTrack(track) ? track : null});
        add(file,path);
    }
    for (const file of workspace.files) {
        if (isWav(file.path) || isReadme(file.path) || file.path === workspace.imported?.metadataPath) continue;
        let path = file.path;
        if (isSet(path)) {
            const stem = path.toLowerCase().replace(/\.set$/i,"");
            const row = sourceRows.get(stem) || sourceNumberRows.get(stem);
            if (row && !validTrack(row.track)) {
                errors.push("Assign a numbered track to the recording associated with " + base(path) + ".");
            }
            path = prefix + (row && validTrack(row.track) ? four(row.track) + ".set" : base(path));
            previewFiles.push(makeFile(file,path));
        }
        add(file,path);
    }
    const need = (ids, description) => {
        if (ids.some(id => assigned.has(id)) && !ids.every(id => assigned.has(id)))
            warnings.push(description + " is incomplete: missing " + ids.filter(id => !assigned.has(id)).map(four).join(", ") + ".");
    };
    if (collection === "pack" || soundType === "horn") need([211,212,213],"Horn attack/sustain/release");
    if (collection === "pack" || soundType === "brake") need([80,81,82],"Brake sequence");
    if ((collection === "pack" && profile === "diesel") || soundType === "diesel") {
        need(SOUND_TYPES.diesel.tracks,"Diesel startup/idle/notches/shutdown");
        if (!assigned.has(100)) warnings.push("Diesel idle (0100) is missing; prime mover preview may be unavailable.");
    }
    if ((collection === "pack" && profile === "steam") || soundType === "chuff") {
        if (!SOUND_TYPES.chuff.tracks.some(id => assigned.has(id))) warnings.push("No steam chuff tracks are assigned.");
        for (const id of [100,120,140]) for (let n = id; n < id + 16; n += 4)
            need([n,n+1,n+2,n+3],"Chuff set " + four(n));
    }
    // Preserve the original compressed ZIP byte stream when no entry needs
    // renaming or relocation. Otherwise rebuild using unchanged recording bytes.
    const originals = workspace.files.filter(f => !isReadme(f.path));
    // Imported README data must not survive as orphaned local ZIP records.
    const unchanged = !!workspace.original && !workspace.edited && !workspace.imported?.metadataPath &&
        !workspace.files.some(f=>isReadme(f.path)) && !workspace.files.omittedSystemFiles && originals.length === output.length &&
        output.every(f => originals.some(g => g.path === f.path && g.bytes === f.bytes));
    return { errors, warnings, previewFiles, output, unchanged };
}

async function compress(bytes) {
    if (typeof CompressionStream !== "undefined") {
        try {
            const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"));
            const compressed = new Uint8Array(await new Response(stream).arrayBuffer());
            if (compressed.length < bytes.length) return { method:8, payload:compressed };
        } catch { /* Stored entries work in all supported ZIP readers. */ }
    }
    return { method:0, payload:bytes };
}

// Standard UTF-8 ZIP32, no data descriptors or ZIP64. CRCs cover original bytes.
export async function writeSoundZip(files, name) {
    if (!files.length || files.length > MAX_ENTRIES) throw new Error("Invalid number of ZIP entries.");
    const parts = [], directory = [], names = new Set();
    let offset = 0, centralSize = 0, total = 0;
    for (const file of files) {
        const path = text.encode(file.path), bytes = file.bytes;
        if (!safePath(file.path) || names.has(file.path.toLowerCase()) || path.length > 65535 || bytes.length > MAX_FILE)
            throw new Error("Invalid or duplicate ZIP entry: " + file.path);
        names.add(file.path.toLowerCase());
        total += bytes.length;
        if (total > MAX_TOTAL) throw new Error("Expanded ZIP exceeds the local size limit.");
        const { method, payload } = await compress(bytes);
        const crc = crc32(bytes);
        const local = new Uint8Array(30 + path.length), central = new Uint8Array(46 + path.length);
        const l = new DataView(local.buffer), c = new DataView(central.buffer);
        l.setUint32(0,0x04034b50,true); l.setUint16(4,20,true); l.setUint16(6,0x800,true);
        l.setUint16(8,method,true); l.setUint16(12,33,true); l.setUint32(14,crc,true);
        l.setUint32(18,payload.length,true); l.setUint32(22,bytes.length,true); l.setUint16(26,path.length,true);
        local.set(path,30);
        c.setUint32(0,0x02014b50,true); c.setUint16(4,20,true); c.setUint16(6,20,true); c.setUint16(8,0x800,true);
        c.setUint16(10,method,true); c.setUint16(14,33,true); c.setUint32(16,crc,true);
        c.setUint32(20,payload.length,true); c.setUint32(24,bytes.length,true); c.setUint16(28,path.length,true);
        c.setUint32(42,offset,true); central.set(path,46);
        parts.push(local,payload); directory.push(central); offset += local.length + payload.length; centralSize += central.length;
    }
    const end = new Uint8Array(22), e = new DataView(end.buffer);
    e.setUint32(0,0x06054b50,true); e.setUint16(8,files.length,true); e.setUint16(10,files.length,true);
    e.setUint32(12,centralSize,true); e.setUint32(16,offset,true);
    return new File([...parts,...directory,end],name,{type:"application/zip"});
}
export function zipName(name) {
    return (name.trim().replace(/[<>:"/\\|?*\x00-\x1f]/g,"_").replace(/[. ]+$/,"").slice(0,120) || "PMT-sounds") + ".zip";
}
export async function prepareSubmission(workspace, category, collection, soundType, metadata) {
    const result = prepareWorkspace(workspace,category,collection,soundType);
    if (result.errors.length) throw new Error(result.errors[0]);
    const soundName = metadata.soundName.replace(/[\r\n]/g," ");
    const targetName = zipName(soundName);
    const file = result.unchanged ? new File([workspace.original],targetName,{type:"application/zip"}) : await writeSoundZip(result.output,targetName);
    return addOrReplaceRootReadme(file,{...metadata,category,submissionType:collection,soundName,
        soundType:collection==="individual"?soundType:"",originalFileName:(workspace.original?.name || file.name).replace(/[\r\n]/g," ")});
}

const node = (tag, textContent, className) => {
    const element = document.createElement(tag);
    if (textContent !== undefined) element.textContent = textContent;
    if (className) element.className = className;
    return element;
};
const option = (value,label) => {
    const element = node("option",label); element.value = value; return element;
};

export function mountSoundWorkbench(form, getMetadata) {
    const find = id => form.querySelector("#" + id);
    const fileInput = find("soundPackFile"), drop = find("soundWorkbenchDrop");
    const category = find("soundPackCategory"), collection = find("soundUploadType"), name = find("soundUploadName");
    const typeField = find("soundWorkbenchTypeField"), type = find("soundWorkbenchType");
    const list = find("soundWorkbenchAssignments"), summary = find("soundWorkbenchStatus");
    const preview = find("soundWorkbenchPreview"), download = find("soundWorkbenchDownload");
    const clear = find("soundWorkbenchClear"), submit = find("soundPackSubmitButton");
    const back = find("soundWorkbenchBack"), next = find("soundWorkbenchNext"), close = find("soundWorkbenchClose");
    const scrollBody = find("soundWorkbenchBody"), review = find("soundWorkbenchReview");
    const steps = [1,2,3].map(n => ({
        panel:find("soundWorkbenchStep"+n), heading:find("soundWorkbenchStep"+n+"Heading"), label:find("soundWorkbenchStep"+n+"Label")
    }));
    let step = 1;
    let workspace = null, revision = 0, busy = false, loading = false, available = false, message = "", messageError = false;
    const configureCategory = () => {
        const definition = getSoundCategory(category.value);
        const previous = type.value;
        type.replaceChildren(option("","Choose how PMT should play this sound"));
        for (const [key,info] of Object.entries(SOUND_TYPES)) {
            if (definition?.profile === "individual" && ["chuff","diesel","steam"].includes(key)) continue;
            type.append(option(key,info.label));
        }
        type.value = definition?.profile === "individual" && ["chuff","diesel","steam"].includes(previous) ? "" : previous;
        const packOption = Array.from(collection.options || []).find(o=>o.value==="pack");
        if (packOption) packOption.disabled = !definition?.allowPacks;
        if (definition && !definition.allowPacks) collection.value="individual";
    };
    configureCategory();

    const selection = () => [category.value,collection.value,type.value];
    const result = () => workspace ? prepareWorkspace(workspace,...selection()) : null;
    const defaultName = () => workspace?.original?.name.replace(/\.zip$/i,"") ||
        (workspace?.rows.length === 1 ? base(workspace.rows[0].file.path).replace(/\.wav$/i,"") : "PMT-sounds");
    const metadata = () => getMetadata(name.value.trim() || defaultName());
    const show = () => {
        const current = result(), locked = busy || loading;
        const configured = !!workspace?.rows.length && allowsCollection(category.value,collection.value) && (collection.value !== "individual" || !!type.value);
        typeField.hidden = collection.value !== "individual";
        type.disabled = busy || typeField.hidden;
        preview.hidden = step !== 2;
        preview.disabled = locked || step !== 2 || !configured;
        download.disabled = locked || step !== 3 || !current || !!current.errors.length;
        clear.disabled = busy || (!workspace && !loading && !fileInput.value);
        submit.disabled = locked || step !== 3 || !available || !current || !!current.errors.length || !name.value.trim();
        form.setAttribute("data-step",String(step));
        for (let i=0;i<steps.length;i++) {
            const active=i+1===step;
            steps[i].panel.hidden=!active;
            if (active) steps[i].label.setAttribute("aria-current","step");
            else steps[i].label.removeAttribute("aria-current");
            steps[i].label.classList.toggle("is-complete",i+1<step);
        }
        back.hidden=step===1; back.disabled=locked;
        next.hidden=step===3;
        next.disabled=locked || (step===1 ? !workspace?.rows.length : !current || !!current.errors.length);
        next.textContent=step===1?"Next: Configure & preview":"Next: Download or share";
        close.disabled=busy;
        review.replaceChildren();
        if (step===3 && workspace) {
            const categoryLabel=getSoundCategory(category.value)?.label || category.value;
            const typeLabel=collection.value==="pack"?"Full Sound Pack":SOUND_TYPES[type.value]?.label || "Individual Sounds";
            review.append(node("strong",name.value.trim() || defaultName()));
            review.append(node("p",categoryLabel+" · "+typeLabel+" · "+workspace.rows.length+" WAV recording"+(workspace.rows.length===1?"":"s")));
            if (!name.value.trim()) review.append(node("p","To share with the community, go Back and enter a descriptive name.","field-help"));
        }
        fileInput.disabled = busy;
        category.disabled = busy; collection.disabled = busy; name.disabled = busy;
        drop.classList.toggle("is-busy",busy);
        for (const control of list.querySelectorAll("input,select,button")) control.disabled = locked;
        summary.replaceChildren();
        if (message) summary.append(node("p",message,messageError ? "workbench-error" : ""));
        if (!workspace) return;
        summary.append(node("p",workspace.rows.length + " WAV recording" + (workspace.rows.length === 1 ? "" : "s") +
            " loaded locally" + (workspace.original ? " from " + workspace.original.name : "") + "."));
        if (workspace.imported) {
            summary.append(node("p",workspace.imported.metadataPath
                ? "Existing PMT metadata loaded from " + workspace.imported.metadataPath + ". Review or edit the fields before submitting a new copy."
                : "Existing ZIP loaded. Review the inferred fields before submitting a new copy."));
            for (const warning of workspace.imported.warnings) summary.append(node("p",warning,"field-help"));
        }
        if (step===1) return;
        if (step===2 && !configured) {
            summary.append(node("p",workspace.rows.length ?
                "Choose the sound category and what you are preparing. For individual sounds, choose how PMT should play them." :
                "Add at least one WAV recording to continue.","field-help"));
            return;
        }
        if (current.errors.length || current.warnings.length) {
            const details = node("details");
            details.open = !!current.errors.length;
            details.append(node("summary",current.errors.length + " issue(s) to resolve before ZIP creation · " + current.warnings.length + " warning(s)"));
            const ul = node("ul");
            for (const error of current.errors) ul.append(node("li",error,"workbench-error"));
            for (const warning of current.warnings) ul.append(node("li",warning));
            details.append(ul); summary.append(details);
            if (current.errors.length && configured) summary.append(node("p","You can still audition the recordings in the simulator."));
        } else summary.append(node("p","Track assignments and PMT WAV format validated."));
        if (step===3 && workspace.original && !current.unchanged)
            summary.append(node("p","The new ZIP will contain your current recordings and updated information. The original ZIP is untouched."));
        if (workspace.original?.size > MAX_UPLOAD)
            summary.append(node("p","The original ZIP exceeds the 20 MB submission limit. Preview and local download remain available."));
    };
    const setStep = (value, focus = true) => {
        step=value; show();
        scrollBody.scrollTop=0;
        if (focus) steps[step-1].heading.focus({preventScroll:true});
        form.dispatchEvent(new Event("pmt-workbench-step"));
    };
    back.addEventListener("click",()=>{if (!back.disabled && step>1) setStep(step-1);});
    next.addEventListener("click",()=>{if (!next.disabled && step<3) setStep(step+1);});
    const runEdit = async (operation, success) => {
        if (busy || loading || !workspace) return;
        const target=workspace, version=++revision;
        loading=true; message="Preparing recording changes…"; messageError=false; show();
        try {
            const value=await operation(target);
            if (version !== revision) return;
            message=typeof success === "function" ? success(value) : success;
        } catch (error) {
            if (version !== revision) return;
            message=error.message || String(error); messageError=true;
        } finally {
            if (version === revision) { loading=false; renderRows(); }
        }
    };
    const actionButton = (label, callback, aria) => {
        const button=node("button",label,"app-link");
        button.type="button";
        if (aria) button.setAttribute("aria-label",aria);
        button.addEventListener("click",callback);
        return button;
    };
    const editFileInput = (accept, multiple, label, callback) => {
        const input=node("input");
        input.type="file"; input.accept=accept; input.multiple=multiple; input.hidden=true;
        input.setAttribute("aria-label",label);
        input.addEventListener("change",()=>{
            const files=[...input.files];input.value="";
            if (files.length) callback(files);
        });
        return input;
    };
    const renderRows = () => {
        list.replaceChildren();
        list.hidden = !workspace;
        if (!workspace) { show(); return; }
        const custom = collection.value === "pack" || type.value === "custom";
        const choices = trackOptions(...selection());
        const choiceIds = new Set(choices.map(o => o.id));
        const heading = node("h4","Review your recordings");
        list.append(heading,node("p","Choose what each recording does when PMT plays it. Numbered WAVs are assigned automatically; you can correct their roles or replace files below.","field-help"));
        const addInput=editFileInput(".wav,.set,audio/wav,audio/x-wav",true,"Add recordings to current ZIP",files=>
            void runEdit(target=>addLocalRecordings(target,files),"Recordings added locally."));
        list.append(actionButton("Add recordings",()=>addInput.click()),addInput);
        for (const row of workspace.rows) {
            const wrapper = node("div",undefined,"workbench-track");
            const label = node("label");
            const filename = node("span",row.file.path + (row.replacementName ? " (replacement: " + row.replacementName + ")" : ""),"workbench-filename");
            const description = node("small",row.info.description || row.info.error,"field-help");
            label.append(filename,description);
            const picker = node("select");
            picker.setAttribute("aria-label","PMT track for " + row.file.path);
            picker.append(option("","Unassigned"));
            for (const choice of choices) picker.append(option(String(choice.id),choice.label));
            if (custom) picker.append(option("custom","Other numbered track (0001–9999)"));
            if (validTrack(row.track) && !choiceIds.has(row.track) && !custom)
                picker.append(option(String(row.track),four(row.track) + " · Not in selected sound type"));
            const manual = node("input");
            manual.type="number"; manual.min="1"; manual.max="9999"; manual.step="1";
            manual.placeholder="Track number";
            manual.setAttribute("aria-label","Custom PMT track for "+row.file.path);
            const isCustom = validTrack(row.track) && !choiceIds.has(row.track) && custom;
            picker.value = isCustom ? "custom" : row.track === null ? "" : String(row.track);
            manual.hidden = !isCustom;
            manual.value = isCustom ? String(row.track) : "";
            picker.addEventListener("change",() => {
                manual.hidden = picker.value !== "custom";
                if (picker.value === "custom") {
                    manual.value = validTrack(row.track) ? String(row.track) : "";
                    row.track = manual.value ? Number(manual.value) : null;
                    manual.focus();
                } else row.track = picker.value ? Number(picker.value) : null;
                message = ""; show();
            });
            manual.addEventListener("input",() => {
                row.track = manual.value === "" ? null : Number(manual.value);
                message = ""; show();
            });
            label.append(picker);
            const actions=node("div",undefined,"action-buttons workbench-recording-actions");
            const replace=editFileInput(".wav,audio/wav,audio/x-wav",false,"Replacement WAV for "+row.file.path,files=>
                void runEdit(target=>replaceLocalRecording(target,row,files[0]),"WAV replaced locally; track assignment retained."));
            actions.append(actionButton("Replace WAV",()=>replace.click(),"Replace WAV "+row.file.path),
                actionButton("Remove",()=>void runEdit(target=>removeLocalRecording(target,row),count=>
                    "Recording removed locally."+(count?" "+count+" associated .set file(s) also removed.":"")),"Remove WAV "+row.file.path),replace);
            wrapper.append(label,manual,actions);
            list.append(wrapper);
        }
        show();
    };
    const chooseType = () => {
        if (workspace && collection.value === "individual" && !type.value) type.value = suggestSoundType(workspace.rows,category.value);
        if (workspace && collection.value === "individual" && type.value === "bell" && workspace.rows.length === 1 && workspace.rows[0].track === null)
            workspace.rows[0].track = 202;
    };
    const load = async files => {
        if (busy || !files.length) return;
        form.dispatchEvent(new Event("pmt-workbench-loading"));
        step=1;
        const version = ++revision;
        workspace = null; loading = true; message = "Reading local sound files…"; messageError = false; renderRows();
        try {
            const loaded = await loadLocalSounds(files);
            if (version !== revision) return;
            workspace = loaded;
            if (loaded.imported) {
                // Always restore ZIP fields, even over previously selected
                // settings. An unknown category is left unselected rather
                // than silently using the last/default locomotive.
                const imported=loaded.imported;
                category.value=imported.category;
                collection.value=imported.collection;
                type.value="";
                configureCategory();
                type.value=imported.soundType;
                name.value=imported.soundName;
                category.dispatchEvent(new Event("change"));
                collection.dispatchEvent(new Event("change"));
            } else if (loaded.suggestedCategory && !collection.value) {
                category.value = loaded.suggestedCategory;
                collection.value = "pack";
                category.dispatchEvent(new Event("change"));
                collection.dispatchEvent(new Event("change"));
            }
            chooseType();
            message = "";
        } catch (error) {
            if (version !== revision) return;
            message = error.message || String(error); messageError = true;
        } finally {
            if (version === revision) { loading = false; renderRows(); }
        }
    };
    const reset = () => {
        revision++; workspace = null; loading = false; message = ""; messageError = false;
        step=1;
        fileInput.value = ""; type.value = ""; configureCategory(); renderRows();
        scrollBody.scrollTop=0;
        steps[0].heading.focus({preventScroll:true});
    };
    fileInput.addEventListener("change",() => { if (fileInput.files.length) void load(fileInput.files); });
    drop.addEventListener("dragover",event => {
        event.preventDefault(); event.dataTransfer.dropEffect = busy ? "none" : "copy";
        if (!busy) drop.classList.add("is-dragging");
    });
    drop.addEventListener("dragleave",() => drop.classList.remove("is-dragging"));
    drop.addEventListener("drop",event => {
        event.preventDefault(); drop.classList.remove("is-dragging");
        if (!busy && event.dataTransfer.files.length) {
            fileInput.value = ""; void load(event.dataTransfer.files);
        }
    });
    category.addEventListener("change",() => { configureCategory(); chooseType(); message = ""; renderRows(); });
    for (const field of [collection,type]) field.addEventListener("change",() => { chooseType(); message = ""; renderRows(); });
    name.addEventListener("input",show);
    clear.addEventListener("click",reset);
    // A text-field Enter must never implicitly send local audio.
    form.addEventListener("keydown",event => {
        if (event.key === "Enter" && event.target.matches("input:not([type=button]):not([type=submit])")) event.preventDefault();
    });
    preview.addEventListener("click",() => {
        if (preview.disabled) return;
        const current = result();
        void openSoundPreview({localFiles:current.previewFiles,category:category.value,profile:getSoundCategory(category.value)?.profile,collection:collection.value,
            soundType:type.value,displayName:name.value.trim() || defaultName(),trigger:preview});
    });
    const prepare = (meta = metadata()) => {
        if (!workspace || loading) throw new Error("Choose local sound files before preparing a ZIP.");
        return prepareSubmission(workspace,...selection(),meta);
    };
    download.addEventListener("click",async () => {
        if (download.disabled) return;
        busy = true; message = "Preparing ZIP in your browser…"; messageError = false; show();
        try {
            const file = await prepare();
            const url = URL.createObjectURL(file), link = node("a");
            link.href=url; link.download=zipName(name.value.trim() || defaultName());
            document.body.append(link); link.click(); link.remove();
            setTimeout(() => URL.revokeObjectURL(url),30000);
            message = "ZIP prepared for local download (" + (file.size / MiB).toFixed(2) + " MiB). No files were submitted." +
                (file.size > MAX_UPLOAD ? " This ZIP exceeds the 20 MB submission limit." : "");
        } catch (error) { message = error.message || String(error); messageError = true; }
        finally { busy = false; show(); }
    });
    show();
    return {
        prepare, reset,
        setBusy(value) { busy = value; show(); },
        setSubmissionAvailable(value) { available = value; show(); },
        hasValidSubmission() { return step===3 && !!workspace && !loading && !busy && !result().errors.length && !!name.value.trim(); }
    };
}
