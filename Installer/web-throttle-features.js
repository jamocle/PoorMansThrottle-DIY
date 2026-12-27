/* PMT output controls and firmware script playback.
 * Protocol: app CvConfigurationService, ThrottleViewModel, FirmwareFunctionAppFlagsCodec,
 * ThrottleConfigurationService, FloatingFirmwareScriptView and PmtScriptService.
 * Live output states belong to the current connection. Verified configurations
 * may be reused in memory for the same firmware device and NVS revision.
 */
(() => {
"use strict";

const FX_COUNT = 12; // Firmware FUNCTION_COUNT and CV layout, not a UI button count.
const SCRIPT_NAME = /^[a-z0-9_-]{1,16}$/;
const PLAY_STATES = new Set(["PLAY", "REPEAT", "PLAY:PROMPT", "REPEAT:PROMPT"]);
const SCRIPT_STATES = new Set(["IDLE", "REC", "SAVE", "FTP", ...PLAY_STATES]);
const INT = /^-?\d+$/;
const code = value => INT.test(String(value)) && Number.isSafeInteger(Number(value)) ? Number(value) : null;
const bounded = (value, min, max) => { const n = code(value); return n !== null && n >= min && n <= max ? n : null; };
const starts = (line, prefix) => line.toUpperCase().startsWith(prefix.toUpperCase());

function parseOutput(number, fields) {
    const [name, data, rawPattern, direction, rawFlags] = fields.map(value => String(value).trim());
    // Firmware returns numeric patterns. Ranges and special cases mirror FirmwareFunctionPattern.
    const pattern = bounded(rawPattern, 1, 299);
    const flags = bounded(rawFlags, 0, 2147483647);
    if (!name || !direction || pattern === null || flags === null) return null;
    if (pattern < 100 && bounded(data, 1, 2147483647) === null) return null;
    if ((pattern === 103 || pattern === 104) && bounded(data, 1, 9999) === null) return null;
    if (pattern >= 200 && (pattern !== 200 || !/^[^,]+,[^,]+$/.test(data) || !data.split(",").every(x => x.trim()))) return null;
    const link = flags & 31;
    const soundSet = ({100: 0x2A03, 101: 0x2A02, 102: 0x2A04})[pattern] ??
        (pattern === 103 || pattern === 104 ? Number(data) : null);
    return { number, name, pattern, direction, linked: link >= 1 && link <= FX_COUNT && link !== number ? link : null,
        momentary: Boolean(flags & 32) || pattern === 105 || pattern === 106, soundSet };
}

function visibleOutputs(outputs) {
    const valid = new Set(outputs.map(x => x.number));
    const hidden = new Set(outputs.map(x => x.linked).filter(x => valid.has(x)));
    return outputs.filter(x => !hidden.has(x.number)).map(x => ({ ...x, linked: valid.has(x.linked) ? x.linked : null }));
}

function parseScriptPage(line, offset) {
    const m = /^A:SL=(-1|\d+):(.*)$/.exec(line);
    if (!m) throw new Error("Invalid firmware script list reply.");
    const names = m[2] ? m[2].split(",") : [];
    if (names.some(x => !SCRIPT_NAME.test(x))) throw new Error("Invalid script name returned by firmware.");
    const next = Number(m[1]);
    if (next !== -1 && (!Number.isSafeInteger(next) || next > 2147483647 || next !== offset + names.length || !names.length))
        throw new Error("Invalid firmware script list offset.");
    return { names, next };
}

function parsePrompt(line, known) {
    if (line === "A:PQ=NONE") return null;
    if (known && line === "A:PQ=SAME," + known.id) return known;
    const m = /^A:PQ=([A-Za-z0-9_-]{16}),([a-z0-9_-]{1,16}),([a-fA-F0-9]{0,320})$/.exec(line);
    if (!m || m[3].length % 2) throw new Error("Invalid script prompt.");
    const bytes = new Uint8Array(m[3].match(/../g)?.map(hex => parseInt(hex, 16)) || []);
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (/[\x00-\x08\x0a-\x1f\x7f]/.test(text)) throw new Error("Invalid script prompt text.");
    return { id: m[1], name: m[2], text };
}

class FeatureRuntime {
    constructor(session, changed = () => {}) {
        this.session = session;
        this.changed = changed;
        this.current = null;
        this.outputCache = new Map();
    }

    live(c) { return this.current === c && this.session.featureReady(c.link); }
    emit(c) { if (this.live(c)) this.changed(c); }
    error(c, area, error) {
        if (!this.live(c)) return;
        c[area + "Error"] = error instanceof Error ? error.message : String(error);
        this.emit(c);
    }
    update(state, controlOpen = false, scriptsOpen = false) {
        if (state.phase !== "ready") {
            if (this.current) this.reset();
            return;
        }
        if (this.current?.link === this.session.link) return;
        this.reset();
        const c = this.current = {
            link: this.session.link, queue: [], working: false, held: new Map(), fx: new Map(),
            outputs: [], outputsLoading: false, outputsChecking: false, outputsValid: false,
            outputIdentity: undefined, outputRevision: null, outputsError: "", audioEnabled: false,
            audioLoading: false, audioBusy: false, volume: null, prime: null, volumeEdit: null,
            scripts: [], scriptsLoading: false, scriptsError: "", scriptStatus: null,
            scriptNames: new Map(), scriptGeneration: 0, scriptBusy: false, prompt: null, promptBusy: false,
            pollBusy: false, scriptPollingUnavailable: false, scanBusy: false, lastScan: -Infinity, lastAudio: -Infinity, interval: null,
            controlOpen, scriptsOpen
        };
        this.emit(c);
        void this.pollScripts(c);
        if (c.controlOpen) { void this.loadOutputs(c); void this.refreshAudio(c); }
        if (c.scriptsOpen) void this.loadScripts(c);
        c.interval = this.session.timers.setInterval(() => {
            if (!this.live(c)) return;
            void this.pollScripts(c);
            if (c.controlOpen && this.session.now() - c.lastAudio >= 4000) void this.refreshAudio(c);
        }, 1000);
    }
    reset() {
        const c = this.current;
        this.current = null;
        if (c) {
            if (c.interval != null) this.session.timers.clearInterval(c.interval);
            for (const job of c.queue.splice(0)) job.reject(new Error("PMT connection changed."));
            for (const entry of c.fx.values()) if (entry.timer != null) this.session.timers.clearTimeout(entry.timer);
        }
        this.changed(null);
    }
    beforeClose(link) {
        const c = this.current;
        if (c?.link !== link) return;
        this.releaseAll();
        // Cancel queued work before the primary connection's Stop request.
        this.reset();
    }
    ask(c, command, match, background = true, urgent = false) {
        if (!this.live(c)) return Promise.reject(new Error("PMT connection changed."));
        return new Promise((resolve, reject) => {
            const job = { command, match, background, resolve, reject };
            if (urgent) c.queue.unshift(job); else c.queue.push(job);
            void this.pump(c);
        });
    }
    async pump(c) {
        if (c.working || !this.live(c)) return;
        c.working = true;
        try {
            while (this.live(c) && c.queue.length) {
                const job = c.queue.shift();
                try {
                    const line = await this.session.featureRequest(c.link, job.command, job.match, job.background);
                    if (!this.live(c)) throw new Error("PMT connection changed.");
                    if (starts(line, "ERR:")) throw new Error("PMT rejected " + job.command + " (" + line + ").");
                    job.resolve(line);
                } catch (error) { job.reject(error); }
            }
        } finally { c.working = false; }
    }
    async cv(c, number, value = null) {
        const command = "CV" + number + (value === null ? "?" : "=" + value);
        const prefix = "A:CV" + number + "=";
        const reply = await this.ask(c, command, line => starts(line, prefix) ||
            new RegExp("^ERR:CV" + number + "(?:[?=]|$)", "i").test(line), value === null, value !== null);
        return reply.slice(prefix.length);
    }
    async outputRevision(c) {
        try {
            const line = await this.ask(c, "NVS?", line => /^A:NVS=\d+$|^ERR:NVS\?$/i.test(line));
            const revision = Number(line.slice(6));
            return Number.isSafeInteger(revision) && revision >= 0 && revision <= 4294967295 ? revision : null;
        } catch (error) {
            if (!this.live(c)) throw error;
            return null; // Older/unavailable revision: read fresh, never reuse a cache.
        }
    }
    async outputDevice(c) {
        if (c.outputIdentity !== undefined) return c.outputIdentity;
        try {
            const line = await this.ask(c, "MAC?", line => /^A:MAC=[0-9A-Z]{10}$|^ERR:MAC\?$/i.test(line));
            c.outputIdentity = line.slice(6).toUpperCase();
        } catch (error) {
            if (!this.live(c)) throw error;
            c.outputIdentity = null;
        }
        return c.outputIdentity;
    }
    clearOutputState(c) {
        for (const entry of c.fx.values()) if (entry.timer != null) this.session.timers.clearTimeout(entry.timer);
        c.fx.clear();
        c.volumeEdit = null;
    }
    async readOutputRows(c) {
        const outputs = [];
        for (let n = 1; n <= FX_COUNT; n++) {
            const base = 150 + (n - 1) * 7;
            const name = await this.cv(c, base);
            if (!name.trim()) continue;
            const pattern = await this.cv(c, base + 2);
            if (bounded(pattern, 1, 299) === null) continue;
            const data = await this.cv(c, base + 1);
            const direction = await this.cv(c, base + 3);
            const flags = await this.cv(c, base + 4);
            const output = parseOutput(n, [name, data, pattern, direction, flags]);
            if (output) outputs.push(output);
        }
        return visibleOutputs(outputs);
    }
    async loadOutputs(c = this.current, force = false) {
        if (!c || !this.live(c) || c.loadingOutputs || c.held.size) return;
        c.loadingOutputs = c.outputsChecking = true; c.outputsError = ""; this.emit(c);
        try {
            const identity = await this.outputDevice(c);
            const firmware = this.session.state.firmware;
            const key = identity && firmware ? identity + ":" + firmware : null;
            let revision = await this.outputRevision(c);
            if (!this.live(c)) return;
            if (!force && revision !== null) {
                if (c.outputsValid && c.outputRevision === revision) return;
                const cached = key ? this.outputCache.get(key) : null;
                if (cached?.revision === revision) {
                    this.clearOutputState(c);
                    c.outputs = cached.outputs.map(output => ({ ...output }));
                    c.outputRevision = revision; c.outputsValid = true;
                    return;
                }
            }
            // No cache hit: disable controls until a fresh coherent snapshot is read.
            c.outputsValid = false; c.outputsChecking = false; c.outputsLoading = true;
            if (key) this.outputCache.delete(key);
            this.emit(c);
            for (let attempt = 0; attempt < 2; attempt++) {
                const outputs = await this.readOutputRows(c);
                const end = revision === null ? null : await this.outputRevision(c);
                if (!this.live(c)) return;
                if (revision !== null && end !== null && revision !== end) {
                    revision = end;
                    continue; // Configuration changed during the sweep. Never cache a mixed snapshot.
                }
                if (JSON.stringify(c.outputs) !== JSON.stringify(outputs)) this.clearOutputState(c);
                c.outputs = outputs;
                c.outputsValid = true;
                c.outputRevision = end;
                if (key && end !== null && end === revision) {
                    this.outputCache.set(key, { revision: end, outputs: outputs.map(output => ({ ...output })) });
                    if (this.outputCache.size > 32) this.outputCache.delete(this.outputCache.keys().next().value);
                }
                return;
            }
            throw new Error("Output configuration changed during the read. Press Refresh to try again.");
        } catch (error) {
            c.outputsValid = false; c.outputRevision = null;
            this.error(c, "outputs", error);
        } finally { c.loadingOutputs = c.outputsChecking = c.outputsLoading = false; this.emit(c); }
    }
    async refreshAudio(c = this.current) {
        if (!c || !this.live(c) || c.audioBusy) return;
        c.audioBusy = true; c.lastAudio = this.session.now();
        try {
            const enabled = await this.cv(c, 400);
            if (!["0", "1"].includes(enabled)) throw new Error("Invalid Audio Enabled value.");
            c.audioEnabled = enabled === "1";
            if (c.audioEnabled) {
                c.volume = bounded(await this.cv(c, 402), 0, 30);
                c.prime = bounded(await this.cv(c, 43), 0, 1);
                if (c.volume === null || c.prime === null) throw new Error("Invalid audio control values.");
            } else { c.volume = c.prime = null; c.volumeEdit = null; }
            c.audioError = "";
        } catch (error) {
            c.audioEnabled = false; c.volume = c.prime = null; c.volumeEdit = null;
            this.error(c, "audio", error);
        } finally { c.audioBusy = c.audioLoading = false; this.emit(c); }
    }
    async audioWrite(number, value) {
        const c = this.current;
        if (!c || !this.live(c) || !c.audioEnabled || c.audioBusy) return;
        c.audioBusy = true; this.emit(c);
        try {
            const saved = bounded(await this.cv(c, number, value), 0, number === 43 ? 1 : 30);
            if (saved === null) throw new Error("Invalid audio control reply.");
            if (number === 43) c.prime = saved; else c.volume = saved;
            c.audioError = "";
        } catch (error) { this.error(c, "audio", error); }
        finally { c.audioBusy = false; this.emit(c); }
    }
    outputState(c, number) {
        if (!c.fx.has(number)) c.fx.set(number, { on: null, pending: null, timer: null });
        return c.fx.get(number);
    }
    sendOutput(c, numbers, on) {
        if (!this.live(c)) return;
        for (const number of numbers) {
            const entry = this.outputState(c, number);
            if (entry.timer != null) this.session.timers.clearTimeout(entry.timer);
            entry.pending = on;
            entry.timer = this.session.timers.setTimeout(() => {
                entry.on = null; entry.pending = null; entry.timer = null;
                this.error(c, "outputs", new Error("FX" + number + " was not acknowledged. Check the locomotive."));
            }, 2500);
            try { this.session.featureSend(c.link, "FX" + number + "=" + (on ? 1 : 0)); }
            catch (error) {
                this.session.timers.clearTimeout(entry.timer);
                entry.timer = null; entry.pending = null; entry.on = null;
                this.error(c, "outputs", error);
            }
        }
        this.emit(c);
    }
    toggle(output, forcedOff = false) {
        const c = this.current;
        if (!c || !this.live(c) || !c.outputsValid || c.loadingOutputs || output.momentary || !c.outputs.includes(output)) return;
        const state = this.outputState(c, output.number);
        const linked = output.linked ? this.outputState(c, output.linked) : state;
        if ((state.pending !== null || linked.pending !== null) && !forcedOff) return;
        c.outputsError = "";
        this.sendOutput(c, [output.number, ...(output.linked ? [output.linked] : [])], forcedOff ? false : !(state.on === true && linked.on === true));
    }
    press(output) {
        const c = this.current;
        if (!c || !this.live(c) || !c.outputsValid || c.loadingOutputs || !output.momentary || !c.outputs.includes(output) || c.held.has(output.number)) return;
        const numbers = [output.number, ...(output.linked ? [output.linked] : [])];
        c.held.set(output.number, numbers);
        c.outputsError = ""; this.sendOutput(c, numbers, true);
    }
    release(number) {
        const c = this.current;
        if (!c || !c.held.has(number)) return;
        const numbers = c.held.get(number);
        c.held.delete(number);
        // Release is sent immediately, not queued behind volume/script reads.
        this.sendOutput(c, numbers, false);
    }
    releaseAll() {
        const c = this.current;
        if (c) for (const n of Array.from(c.held.keys())) this.release(n);
    }
    observe(link, line) {
        const c = this.current;
        if (!c || c.link !== link || !this.live(c)) return;
        const m = /^(ACK|ERR):FX(\d{1,2})\s*=\s*([01])$/i.exec(line);
        if (m && Number(m[2]) >= 1 && Number(m[2]) <= FX_COUNT) {
            const entry = this.outputState(c, Number(m[2]));
            const on = m[3] === "1";
            // A late ON reply must not override a newer momentary OFF request.
            if (entry.pending !== null && entry.pending !== on) return;
            if (entry.timer != null) this.session.timers.clearTimeout(entry.timer);
            entry.timer = null; entry.pending = null;
            entry.on = m[1].toUpperCase() === "ACK" ? on : null;
            if (entry.on === null) this.error(c, "outputs", new Error("PMT rejected FX" + m[2] + "."));
            else this.emit(c);
        }
    }
    async soundVolume(output) {
        const c = this.current;
        if (!c || !this.live(c) || !c.outputsValid || c.loadingOutputs || !c.audioEnabled || output.soundSet === null) return;
        const edit = c.volumeEdit = { output, value: null, busy: true, error: "" };
        this.emit(c);
        const key = "ST" + output.soundSet.toString(16).toUpperCase() + ".1";
        try {
            const reply = await this.ask(c, key + "?", line => starts(line, "ACK:" + key + "=") || starts(line, "ERR:" + key), false, true);
            edit.value = bounded(reply.slice(("ACK:" + key + "=").length), -100, 100);
            if (edit.value === null) throw new Error("Invalid sound volume reply.");
        } catch (error) { edit.error = error.message; }
        finally { edit.busy = false; this.emit(c); }
    }
    closeVolume() {
        const c = this.current;
        if (c) { c.volumeEdit = null; this.emit(c); }
    }
    async saveVolume(value) {
        const c = this.current, edit = c?.volumeEdit;
        if (!c || !this.live(c) || !c.audioEnabled || !edit || edit.busy || edit.value === null) return;
        value = bounded(String(value), -100, 100);
        if (value === null) return;
        const command = "ST" + edit.output.soundSet.toString(16).toUpperCase() + ".1=" + value;
        const expected = "ACK:" + command;
        edit.busy = true; edit.pending = value; edit.error = ""; this.emit(c);
        try {
            await this.ask(c, command, line => line.toUpperCase() === expected || starts(line, "ERR:ST" + edit.output.soundSet.toString(16)), false, true);
            edit.value = value;
        } catch (error) { edit.error = error.message; }
        finally { edit.busy = false; edit.pending = null; this.emit(c); }
    }
    async loadScripts(c = this.current) {
        if (!c || !this.live(c) || c.loadingScripts) return;
        c.loadingScripts = c.scriptsLoading = true; c.scriptsError = ""; this.emit(c);
        try {
            let offset = 0;
            const names = new Set();
            do {
                const page = parseScriptPage(await this.ask(c, offset ? "SL?=" + offset : "SL?",
                    line => starts(line, "A:SL=") || (starts(line, "ERR:SL=") || starts(line, "ERR:SL?"))), offset);
                for (const name of page.names) names.add(name);
                offset = page.next;
                if (offset > 100000) throw new Error("Firmware script list exceeds the browser safety limit.");
            } while (offset !== -1);
            if (!this.live(c)) return;
            c.scripts = Array.from(names);
            c.lastScan = -Infinity;
        } catch (error) { this.error(c, "scripts", error); }
        finally { c.loadingScripts = c.scriptsLoading = false; this.emit(c); }
    }
    async pollScripts(c = this.current) {
        if (!c || !this.live(c) || c.pollBusy || c.scriptBusy || c.scriptPollingUnavailable) return;
        c.pollBusy = true;
        const generation = c.scriptGeneration;
        try {
            const line = await this.ask(c, "SS?", line => starts(line, "A:SS=") || /^ERR:(?:SS\?|STATE|BUSY)$/i.test(line), true, true);
            if (!this.live(c) || generation !== c.scriptGeneration) return;
            const status = line.slice(5);
            if (!SCRIPT_STATES.has(status)) throw new Error("Unknown firmware script status.");
            const changed = c.scriptStatus !== status;
            c.scriptStatus = status;
            c.statusError = "";
            if (!PLAY_STATES.has(status)) { c.scriptNames.clear(); c.lastScan = -Infinity; }
            if (status.endsWith(":PROMPT")) {
                const query = c.prompt ? "PQ?=" + c.prompt.id : "PQ?";
                const prompt = await this.ask(c, query, line => starts(line, "A:PQ=") || starts(line, "ERR:PQ="), true, true);
                if (!this.live(c) || generation !== c.scriptGeneration) return;
                c.prompt = parsePrompt(prompt, c.prompt);
            } else c.prompt = null;
            this.emit(c);
            if (c.scriptsOpen && PLAY_STATES.has(status) && (changed || this.session.now() - c.lastScan >= 4000)) {
                void this.scanRunning(c);
            }
        } catch (error) {
            if (!this.live(c) || generation !== c.scriptGeneration) return;
            c.scriptStatus = null; c.scriptNames.clear(); c.prompt = null;
            if (/\(ERR:SS\?\)/i.test(error.message)) c.scriptPollingUnavailable = true;
            this.error(c, "status", error);
        } finally { c.pollBusy = false; this.emit(c); }
    }
    async scanRunning(c) {
        if (!this.live(c) || !c.scriptsOpen || c.scanBusy || c.loadingScripts || !PLAY_STATES.has(c.scriptStatus)) return;
        c.scanBusy = true; c.lastScan = this.session.now();
        const generation = c.scriptGeneration;
        try {
            const names = new Map();
            for (const name of c.scripts) {
                if (!this.live(c) || generation !== c.scriptGeneration || !c.scriptsOpen || !PLAY_STATES.has(c.scriptStatus) || c.scriptBusy) return;
                const prefix = "A:SS:" + name + "=";
                const line = await this.ask(c, "SS?=" + name, line => starts(line, prefix) || line === "ERR:NAME");
                if (!this.live(c) || generation !== c.scriptGeneration) return;
                const status = line.slice(prefix.length);
                if (PLAY_STATES.has(status)) names.set(name, status);
            }
            if (this.live(c) && generation === c.scriptGeneration && PLAY_STATES.has(c.scriptStatus)) c.scriptNames = names;
        } catch (error) { if (generation === c.scriptGeneration) this.error(c, "status", error); }
        finally { c.scanBusy = false; this.emit(c); }
    }
    runningScriptState(c, name) {
        if (!c || !PLAY_STATES.has(c.scriptStatus)) return null;
        return c.scriptNames.get(name) || (c.prompt?.name === name ? c.scriptStatus : null);
    }
    async scriptAction(command, name = null) {
        const c = this.current;
        if (!c || !this.live(c) || c.scriptBusy || !["SP1", "SPR", "SP0"].includes(command)) return;
        if (name !== null && (typeof name !== "string" || !SCRIPT_NAME.test(name) || !c.scripts.includes(name))) return;
        if (command === "SP0") {
            if (!PLAY_STATES.has(c.scriptStatus) || (name !== null && !this.runningScriptState(c, name))) return;
        } else if (name === null || this.runningScriptState(c, name) ||
            !(c.scriptStatus === "IDLE" || PLAY_STATES.has(c.scriptStatus))) return;
        // Invalidate any status/name query started before this command. A late
        // response must not restore a stopped script or clear other running rows.
        c.scriptGeneration++;
        c.lastScan = -Infinity;
        c.scriptBusy = true; c.scriptsError = ""; this.emit(c);
        try {
            await this.ask(c, command + (name ? "=" + name : ""), line => line === "ACK:" + command ||
                /^ERR:(?:STATE|BUSY|NAME|SD|READ|SCRIPT|NOTFOUND|NOFILE|COMMAND|MEM|SIZE|EMPTY|INVALID|NO SCRIPT)(?:[:=].*)?$/i.test(line) ||
                starts(line, "ERR:" + command), false, true);
            if (!this.live(c)) return;
            if (command === "SP0") {
                if (name === null) {
                    c.scriptNames.clear();
                    c.prompt = null;
                } else {
                    c.scriptNames.delete(name);
                    if (c.prompt?.name === name) c.prompt = null;
                }
            } else {
                // An accepted start is authoritative until the next status scan.
                // Hide duplicate start actions immediately after the ACK.
                const started = command === "SPR" ? "REPEAT" : "PLAY";
                c.scriptNames.set(name, started);
                if (c.scriptStatus === "IDLE") c.scriptStatus = started;
            }
            c.lastScan = -Infinity;
        } catch (error) { this.error(c, "scripts", error); }
        finally { c.scriptBusy = false; this.emit(c); void this.pollScripts(c); }
    }
    async acknowledgePrompt() {
        const c = this.current, prompt = c?.prompt;
        if (!c || !this.live(c) || !prompt || c.promptBusy) return;
        c.promptBusy = true; this.emit(c);
        try {
            const command = "PQK=" + prompt.id;
            await this.ask(c, command, line => line === "ACK:" + command || starts(line, "ERR:PQK="), false, true);
            if (c.prompt?.id === prompt.id) c.prompt = null;
        } catch (error) { this.error(c, "status", error); }
        finally { c.promptBusy = false; this.emit(c); void this.pollScripts(c); }
    }
}

function attach(session) {
    const byId = id => document.getElementById(id);
    const control = byId("throttleOutputControls"), scripts = byId("throttleScripts");
    const outputList = byId("outputList"), scriptList = byId("scriptList");
    const notice = (id, message, error = false) => {
        const el = byId(id); el.textContent = message || ""; el.dataset.error = String(error);
    };
    const iconPath = on => "web-throttle-assets/" + (on === true ? "lighton.png" : "lightoff.png");
    const button = (text, label, css = "standard-button") => {
        const el = document.createElement("button");
        el.type = "button"; el.className = css; el.textContent = text;
        if (label) el.setAttribute("aria-label", label);
        return el;
    };
    const runtime = new FeatureRuntime(session, render);
    const outputRows = new Map(), scriptRows = new Map();
    let lastOutputs = null, lastScripts = null, lastEdit = null, lastPromptId = null;

    function makeOutput(output) {
        const row = document.createElement("div"); row.className = "pmt-output-row";
        const action = button(output.name, output.name + (output.momentary ? " (hold)" : ""), "pmt-output-button");
        const status = document.createElement("span"); status.className = "pmt-output-state";
        const image = document.createElement("img"); image.alt = ""; image.className = "pmt-indicator";
        const stateText = document.createElement("small");
        status.append(image, stateText);
        const volume = button("🔊", output.name + " sound volume", "pmt-volume-button");
        volume.title = output.name + " sound volume";
        volume.addEventListener("click", () => {
            void runtime.soundVolume(output);
            if (!byId("soundVolumeEditor").hidden) byId("soundVolumeEditor").scrollIntoView({ block: "nearest" });
        });
        const off = button("Off", "Turn off " + output.name, "pmt-volume-button");
        off.addEventListener("click", () => runtime.toggle(output, true));
        if (output.momentary) {
            action.classList.add("pmt-momentary");
            const hint = document.createElement("small"); hint.className = "pmt-hold-hint"; hint.textContent = "Hold"; action.append(hint);
            action.addEventListener("pointerdown", event => {
                if (event.button !== 0 || !event.isPrimary || action.disabled) return;
                event.preventDefault();
                try { action.setPointerCapture(event.pointerId); } catch { /* Window release also handles this. */ }
                runtime.press(output);
            });
            for (const event of ["pointerup", "pointercancel", "lostpointercapture", "blur"])
                action.addEventListener(event, () => runtime.release(output.number));
            action.addEventListener("keydown", event => {
                if (event.key === " " || event.key === "Enter") {
                    event.preventDefault(); if (!event.repeat && !action.disabled) runtime.press(output);
                }
            });
            action.addEventListener("keyup", event => {
                if (event.key === " " || event.key === "Enter") { event.preventDefault(); runtime.release(output.number); }
            });
            action.addEventListener("contextmenu", event => event.preventDefault());
            // Assistive technology can activate a button without pointer/keyboard events.
            action.addEventListener("click", event => {
                if (event.detail === 0 && !runtime.current?.held.has(output.number)) {
                    // A deliberately short pulse, with release also covered by blur/disconnect.
                    const c = runtime.current;
                    runtime.press(output);
                    session.timers.setTimeout(() => { if (runtime.current === c) runtime.release(output.number); }, 180);
                }
            });
        } else action.addEventListener("click", () => runtime.toggle(output));
        row.append(action, volume, off, status);
        outputList.append(row);
        outputRows.set(output.number, { output, action, volume, off, status, image, stateText });
    }

    function makeScript(name) {
        const row = document.createElement("div"); row.className = "pmt-script-row";
        const caption = document.createElement("div"); caption.className = "pmt-script-name";
        const title = document.createElement("strong"); title.textContent = name;
        const state = document.createElement("small");
        caption.append(title, state);
        const play = button("▶ Play", "Play " + name);
        const repeat = button("↻ Repeat", "Repeat " + name);
        const stop = button("■ Stop", "Stop " + name, "standard-button pmt-script-stop");
        stop.hidden = true;
        play.addEventListener("click", () => void runtime.scriptAction("SP1", name));
        repeat.addEventListener("click", () => void runtime.scriptAction("SPR", name));
        stop.addEventListener("click", () => void runtime.scriptAction("SP0", name));
        row.append(caption, play, repeat, stop); scriptList.append(row);
        scriptRows.set(name, { row, play, repeat, stop, state });
    }

    function render(c) {
        const connected = Boolean(c);
        const outputs = c?.outputs || null, names = c?.scripts || null;
        if (outputs !== lastOutputs) {
            lastOutputs = outputs;
            outputList.replaceChildren(); outputRows.clear();
            if (outputs) for (const output of outputs) makeOutput(output);
        }
        if (names !== lastScripts) {
            lastScripts = names;
            scriptList.replaceChildren(); scriptRows.clear();
            if (names) for (const name of names) makeScript(name);
        }
        byId("outputRefresh").disabled = !connected || c.loadingOutputs || c.held.size > 0;
        notice("outputMessage", !connected ? "Connect to load the locomotive's output controls." :
            c.outputsError || (c.outputsChecking ? "Checking output configuration…" : c.outputsLoading ? "Reading output configuration…" :
                outputs.length ? "" : "No configured outputs found."), Boolean(c?.outputsError));
        byId("outputStateHelp").hidden = !connected || !outputs.length;
        byId("outputAudio").hidden = !c?.audioEnabled;
        notice("audioMessage", connected ? c.audioError || "" : "", Boolean(c?.audioError));
        byId("masterVolume").textContent = c?.volume ?? "—";
        byId("volumeDown").disabled = !c?.audioEnabled || c.audioBusy || c.volume === null || c.volume <= 0;
        byId("volumeUp").disabled = !c?.audioEnabled || c.audioBusy || c.volume === null || c.volume >= 30;
        const prime = byId("primeMover");
        prime.disabled = !c?.audioEnabled || c.audioBusy || c.prime === null;
        prime.setAttribute("aria-pressed", String(c?.prime === 1));
        byId("primeMoverImage").src = iconPath(c?.prime === 1);
        byId("primeMoverState").textContent = c?.prime === 1 ? "On" : c?.prime === 0 ? "Off" : "—";
        for (const { output, action, volume, off, status, image, stateText } of outputRows.values()) {
            const primary = runtime.outputState(c, output.number), held = c.held.has(output.number);
            const linked = output.linked ? runtime.outputState(c, output.linked) : primary;
            const entry = { on: primary.on === linked.on ? primary.on : null,
                pending: primary.pending !== null ? primary.pending : linked.pending };
            // Do not disable an actively held control: it still owns pointer capture.
            action.disabled = !connected || !c.outputsValid || c.loadingOutputs || (!output.momentary && entry.pending !== null);
            action.dataset.on = String(entry.on === true || held);
            if (!output.momentary) action.setAttribute("aria-pressed", entry.on === null ? "mixed" : String(entry.on));
            volume.hidden = output.soundSet === null || !c.audioEnabled;
            volume.disabled = !connected || !c.outputsValid || c.loadingOutputs;
            off.hidden = output.momentary || entry.on !== null;
            off.disabled = !connected || !c.outputsValid || c.loadingOutputs;
            image.src = iconPath(entry.on === true || held);
            status.dataset.unknown = String(entry.on === null && !held);
            stateText.textContent = held ? "Held" : entry.pending !== null ? "Sending…" : entry.on === null ? "Unknown" : entry.on ? "On" : "Off";
        }
        const edit = c?.volumeEdit || null;
        byId("soundVolumeEditor").hidden = !edit;
        const range = byId("soundVolumeRange");
        if (edit) {
            byId("soundVolumeTitle").textContent = edit.output.name + " volume";
            range.disabled = edit.busy || edit.value === null || !c.audioEnabled;
            // Preserve thumb position while the user drags it. Apply confirmed values
            // after load/write; unrelated status polls must not reset an active drag.
            const displayed = edit.pending ?? edit.value;
            const editKey = { edit, value: displayed, busy: edit.busy };
            if (!lastEdit || lastEdit.edit !== edit || lastEdit.value !== displayed || lastEdit.busy !== edit.busy) {
                range.value = String(displayed ?? 0);
                byId("soundVolumeValue").textContent = (displayed ?? 0) + "%";
                lastEdit = editKey;
            }
            notice("soundVolumeMessage", edit.error || (edit.busy ? "Communicating with PMT…" : ""), Boolean(edit.error));
        } else lastEdit = null;

        byId("scriptsRefresh").disabled = !connected || c.scriptsLoading;
        const status = c?.scriptStatus;
        byId("scriptStatus").textContent = status ? ({IDLE:"Idle",PLAY:"Playing",REPEAT:"Repeating",
            "PLAY:PROMPT":"Waiting for prompt", "REPEAT:PROMPT":"Repeating · waiting for prompt",
            REC:"Recording on another controller",SAVE:"Recording awaiting save",FTP:"FTP maintenance"})[status] :
            connected ? "Checking status…" : "Not connected";
        byId("scriptsStop").disabled = !connected || !PLAY_STATES.has(status) || c.scriptBusy;
        notice("scriptMessage", !connected ? "Connect to load firmware scripts." :
            c.scriptsError || c.statusError || (c.scriptsLoading ? "Reading scripts from firmware…" :
                names.length ? "" : "No scripts found."), Boolean(c?.scriptsError || c?.statusError));
        const activeNames = c ? Array.from(c.scriptNames.keys()) : [];
        byId("scriptRunning").textContent = PLAY_STATES.has(status) ?
            (activeNames.length ? "Running: " + activeNames.join(", ") : c.prompt ? "Running: " + c.prompt.name : (c.scanBusy || c.scriptsLoading ? "Running (checking script name…)" : "Running (name not available)")) : "";
        for (const [name, row] of scriptRows) {
            const enabled = connected && !c.scriptBusy && !c.scriptsLoading && (status === "IDLE" || PLAY_STATES.has(status));
            const running = runtime.runningScriptState(c, name);
            row.play.hidden = row.repeat.hidden = Boolean(running);
            row.play.disabled = row.repeat.disabled = !enabled || Boolean(running);
            row.stop.hidden = !running;
            row.stop.disabled = !running || !enabled;
            row.row.dataset.running = String(Boolean(running));
            row.state.textContent = running ? (running.endsWith(":PROMPT") ? "Waiting for prompt" :
                running.startsWith("REPEAT") ? "Repeating" : "Playing") : "";
        }
        const prompt = c?.prompt;
        byId("scriptPrompt").hidden = !prompt;
        byId("scriptPromptText").textContent = prompt?.text || "";
        byId("scriptPromptName").textContent = prompt ? prompt.name + " needs your attention" : "";
        byId("scriptPromptOk").disabled = !prompt || c.promptBusy;
        if (prompt && prompt.id !== lastPromptId) scripts.open = true;
        lastPromptId = prompt?.id || null;
    }

    byId("outputRefresh").addEventListener("click", () => {
        void runtime.loadOutputs(runtime.current, true); void runtime.refreshAudio();
    });
    control.addEventListener("toggle", () => {
        const c = runtime.current;
        if (c) {
            c.controlOpen = control.open;
            if (control.open) { void runtime.loadOutputs(c); void runtime.refreshAudio(c); }
            else { runtime.releaseAll(); runtime.closeVolume(); }
        }
    });
    scripts.addEventListener("toggle", () => {
        const c = runtime.current;
        if (c) {
            c.scriptsOpen = scripts.open;
            if (scripts.open) void runtime.loadScripts(c);
        }
    });
    byId("volumeDown").addEventListener("click", () => { const c = runtime.current; if (c?.volume > 0) void runtime.audioWrite(402, c.volume - 1); });
    byId("volumeUp").addEventListener("click", () => { const c = runtime.current; if (c?.volume < 30 && c.volume !== null) void runtime.audioWrite(402, c.volume + 1); });
    byId("primeMover").addEventListener("click", () => { const c = runtime.current; if (c?.prime != null) void runtime.audioWrite(43, c.prime === 1 ? 0 : 1); });
    byId("soundVolumeRange").addEventListener("input", event => { byId("soundVolumeValue").textContent = event.target.value + "%"; });
    byId("soundVolumeRange").addEventListener("change", event => void runtime.saveVolume(event.target.value));
    byId("soundVolumeClose").addEventListener("click", () => runtime.closeVolume());
    byId("scriptsRefresh").addEventListener("click", () => {
        if (runtime.current) runtime.current.scriptPollingUnavailable = false;
        void runtime.loadScripts(); void runtime.pollScripts();
    });
    byId("scriptsStop").addEventListener("click", () => void runtime.scriptAction("SP0"));
    byId("scriptPromptOk").addEventListener("click", () => void runtime.acknowledgePrompt());
    window.addEventListener("blur", () => runtime.releaseAll());
    window.addEventListener("pointerup", () => runtime.releaseAll());
    window.addEventListener("pointercancel", () => runtime.releaseAll());
    document.addEventListener("visibilitychange", () => { if (document.hidden) runtime.releaseAll(); });
    render(null);
    return {
        update(state) {
            runtime.update(state, control.open, scripts.open);
        },
        observe: (link, line) => runtime.observe(link, line),
        beforeClose: link => runtime.beforeClose(link)
    };
}

const api = { FeatureRuntime, parseOutput, visibleOutputs, parseScriptPage, parsePrompt, attach };
if (typeof module !== "undefined" && module.exports) module.exports = api;
if (typeof window !== "undefined") window.PmtWebThrottleFeatures = api;
})();
