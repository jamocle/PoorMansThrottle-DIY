// Local, bounded ZIP reader for the PMT sound library. No uploaded bytes are executed.
const MiB = 1024 * 1024;
const MAX_ARCHIVE = 128 * MiB;
const MAX_ENTRY = 48 * MiB;
const MAX_TOTAL = 96 * MiB;
const MAX_ENTRIES = 4096;
const decoder = new TextDecoder();
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
    for (let i = 0; i < 8; i++) n = (n >>> 1) ^ ((n & 1) ? 0xedb88320 : 0);
    return n >>> 0;
});
export function crc32(bytes) {
    let crc = 0xffffffff;
    for (const b of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ b) & 255];
    return (crc ^ 0xffffffff) >>> 0;
}

export async function fetchSoundZip(url, signal) {
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error("Could not load sound ZIP (HTTP " + response.status + ").");
    if (Number(response.headers.get("content-length")) > MAX_ARCHIVE) throw new Error("Sound ZIP is too large to preview.");
    if (!response.body) {
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (bytes.length > MAX_ARCHIVE) throw new Error("Sound ZIP is too large to preview.");
        return bytes;
    }
    return readBounded(response.body, MAX_ARCHIVE);
}

async function readBounded(stream, limit) {
    const reader = stream.getReader();
    const parts = [];
    let size = 0;
    try {
        for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > limit) throw new Error("Sound ZIP exceeds its permitted size.");
            parts.push(value);
        }
    } catch (error) {
        await reader.cancel().catch(() => {});
        throw error;
    } finally {
        reader.releaseLock();
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const part of parts) { bytes.set(part, offset); offset += part.length; }
    return bytes;
}

function ignoredPath(path) {
    return path.split("/").some(part => part === "__MACOSX" || part.startsWith("."));
}

export function trackNumber(path) {
    const base = path.split("/").pop();
    const match = /^([0-9]{4})(?=\.wav$|[-_ .])/i.exec(base);
    return match ? Number(match[1]) : null;
}

export async function readSoundZip(bytes, { allFiles = false } = {}) {
    if (!(bytes instanceof Uint8Array) || bytes.length < 22 || bytes.length > MAX_ARCHIVE)
        throw new Error("Invalid or oversized sound ZIP.");
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const u16 = p => view.getUint16(p, true);
    const u32 = p => view.getUint32(p, true);
    let end = -1;
    for (let p = bytes.length - 22; p >= Math.max(0, bytes.length - 65557); p--) {
        if (u32(p) === 0x06054b50 && p + 22 + u16(p + 20) === bytes.length) { end = p; break; }
    }
    if (end < 0) throw new Error("ZIP directory is missing.");
    const count = u16(end + 10), directorySize = u32(end + 12), directory = u32(end + 16);
    if (u16(end + 4) || u16(end + 6) || u16(end + 8) !== count ||
        count > MAX_ENTRIES || directory + directorySize > end)
        throw new Error("Multivolume, ZIP64 or invalid ZIP is not supported.");
    let p = directory, total = 0, omittedSystemFiles = false;
    const records = [], names = new Set();
    for (let i = 0; i < count; i++) {
        if (p + 46 > directory + directorySize || u32(p) !== 0x02014b50) throw new Error("Invalid ZIP directory entry.");
        const unixType = (u32(p + 38) >>> 16) & 0xf000;
        const flags = u16(p + 8), method = u16(p + 10), crc = u32(p + 16);
        const compressed = u32(p + 20), size = u32(p + 24);
        const nameLength = u16(p + 28), extra = u16(p + 30), comment = u16(p + 32), local = u32(p + 42);
        const next = p + 46 + nameLength + extra + comment;
        if (next > directory + directorySize) throw new Error("Truncated ZIP directory.");
        const rawName = bytes.subarray(p + 46, p + 46 + nameLength);
        const path = decoder.decode(rawName).replace(/\\/g, "/");
        p = next;
        if (allFiles && (path.startsWith("/") || /^[a-z]:/i.test(path) || path.includes("\0") ||
            path.split("/").some((part, index, parts) => part === ".." || part === "." || (!part && index !== parts.length - 1))))
            throw new Error("Unsafe ZIP file path: " + path);
        if (allFiles) {
            if (unixType && unixType !== (path.endsWith("/") ? 0x4000 : 0x8000))
                throw new Error("Unsupported non-file ZIP entry: " + path);
            if (local + 30 > directory || u32(local) !== 0x04034b50 ||
                u16(local + 26) !== nameLength || local + 30 + nameLength > directory ||
                rawName.some((byte,i) => byte !== bytes[local + 30 + i]))
                throw new Error("ZIP local filename does not match its directory: " + path);
            if (ignoredPath(path) && !path.endsWith("/")) omittedSystemFiles = true;
        }
        if (path.endsWith("/") || ignoredPath(path) || (!allFiles && !/\.(wav|set)$/i.test(path))) continue;
        if (path.startsWith("/") || path.includes("\0") || path.split("/").includes("..") || names.has(allFiles ? path.toLowerCase() : path))
            throw new Error("Unsafe or duplicate sound file path.");
        names.add(allFiles ? path.toLowerCase() : path);
        if ((flags & 1) || ![0, 8].includes(method) || size > MAX_ENTRY || local + 30 > directory ||
            u32(local) !== 0x04034b50 || u16(local + 8) !== method || (u16(local + 6) & 1))
            throw new Error("Unsupported or damaged ZIP entry: " + path);
        const start = local + 30 + u16(local + 26) + u16(local + 28);
        if (start + compressed > directory || start > directory) throw new Error("Truncated ZIP entry.");
        total += size;
        if (total > MAX_TOTAL) throw new Error("Expanded sound ZIP is too large for preview.");
        records.push({ path, method, crc, compressed, size, start });
    }
    if (p !== directory + directorySize) throw new Error("Unexpected ZIP directory length.");
    const files = [];
    for (const record of records) {
        const { path, method, crc, compressed, size, start } = record;
        const data = bytes.subarray(start, start + compressed);
        let expanded;
        if (method === 0) expanded = data.slice();
        else {
            let inflater;
            try { inflater = new DecompressionStream("deflate-raw"); }
            catch { throw new Error("This browser cannot unpack sound ZIPs. Please use a recent browser."); }
            expanded = await readBounded(new Blob([data]).stream().pipeThrough(inflater), size);
        }
        if (expanded.length !== size || crc32(expanded) !== crc) throw new Error("ZIP integrity check failed: " + path);
        files.push({ path, bytes: expanded, track: trackNumber(path) });
    }
    if (!files.some(file => /\.wav$/i.test(file.path))) throw new Error("No WAV files were found in this ZIP.");
    if (allFiles) files.omittedSystemFiles = omittedSystemFiles;
    return files;
}

export const trackRange = (first, last) => Array.from({ length: last - first + 1 }, (_, i) => first + i);
export const CHUFF_TRACKS = [100, 120, 140].flatMap(base => trackRange(base, base + 15));
export const SOUND_TYPES = {
    horn: { label: "Horn / whistle", tracks: [211, 212, 213] },
    bell: { label: "Bell", tracks: [202] },
    chuff: { label: "Steam chuffs", tracks: CHUFF_TRACKS },
    diesel: { label: "Diesel prime mover", tracks: [90, 91, ...trackRange(100, 108)] },
    brake: { label: "Brake squeal", tracks: [80, 81, 82] },
    steam: { label: "Steam background / idle", tracks: [93, 94, 95, 190] },
    chatter: { label: "Cab chatter", tracks: trackRange(300, 399) },
    custom: { label: "Custom / individual WAV files", tracks: [] }
};
export const four = number => String(number).padStart(4, "0");
export function roleName(track, type) {
    const names = {80:"Brake intro",81:"Brake sustain",82:"Brake release",90:"Startup",91:"Shutdown",93:"Stationary event",94:"Stationary release",95:"Stationary background",190:"Moving background",202:"Bell",211:"Horn attack",212:"Horn sustain",213:"Horn release"};
    if (type === "diesel" && track >= 100 && track <= 108) return track === 100 ? "Idle" : "Notch " + (track - 100);
    if (type === "chuff") {
        const base = track >= 140 ? 140 : track >= 120 ? 120 : 100;
        return (base === 100 ? "Low" : base === 120 ? "Medium" : "High") + " set " + (Math.floor((track - base) / 4) + 1) + ", chuff " + ((track - base) % 4 + 1);
    }
    return names[track] || (track >= 300 && track <= 399 ? "Cab chatter" : "Track " + four(track));
}

export function buildCatalog(files, category, strictRoot = false) {
    const wavs = files.filter(file => /\.wav$/i.test(file.path));
    const offsets = new Map();
    const tracks = new Map();
    const duplicates = new Set();
    // Prefer the selected sound root over unrelated nested/root files.
    const parents = f => f.path.toLowerCase().split("/").slice(0, -1);
    const rank = f => parents(f).includes(category) ? 0 : 1;
    const eligible = f => !strictRoot || rank(f) === 0 || !parents(f).includes(category === "steam" ? "diesel" : "steam");
    const ordered = wavs.filter(eligible).sort((a, b) => rank(a) - rank(b) || a.path.localeCompare(b.path));
    for (const file of ordered) {
        if (file.track === null) continue;
        if (tracks.has(file.track)) {
            if (rank(tracks.get(file.track)) === rank(file)) duplicates.add(file.track);
            continue;
        }
        tracks.set(file.track, file);
    }
    for (const id of duplicates) tracks.delete(id); // never silently select an ambiguous recording
    for (const file of files.filter(f => /\.set$/i.test(f.path) && eligible(f)).sort((a,b) => rank(b)-rank(a))) {
        const key = file.path.split("/").pop().toLowerCase();
        if (file.bytes.length > 16384) continue;
        const match = /^\s*volumeOffsetPercent\s*=\s*(-?\d+)\s*$/mi.exec(decoder.decode(file.bytes));
        if (match) offsets.set(key, Math.max(-100, Math.min(100, Number(match[1]))));
    }
    return { wavs, tracks, offsets, duplicates };
}

// Individual submissions require an explicit sound type. Use numbered
// assignments when available; a single unnumbered bell is unambiguous.
export function individualTracks(type, originalTracks, usable) {
    const ids = SOUND_TYPES[type]?.tracks || [];
    const result = new Map();
    for (const id of ids) if (originalTracks.has(id)) result.set(id, originalTracks.get(id));
    if (ids.length === 1 && !result.has(ids[0]) && usable.length === 1) result.set(ids[0], usable[0]);
    return result;
}
