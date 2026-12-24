import { buildCatalog, fetchSoundZip, readSoundZip, SOUND_TYPES, four, roleName, individualTracks } from "./pmt-sound-pack.js";
import { AudioEngine } from "./pmt-audio-engine.js";
import { LocomotiveAudio, mappedRate, chuffInterval } from "./pmt-locomotive.js";

let activeDialog = null;
const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
};
function button(text, fn, primary = false) {
    const node = el("button", "app-link" + (primary ? " app-link-primary" : ""), text);
    node.type = "button";
    node.addEventListener("click", fn);
    return node;
}
function labeled(text, node) {
    const label = el("label", "pmt-preview-field");
    label.append(el("span", "", text), node);
    return label;
}
function select(options, placeholder = null) {
    const node = el("select");
    if (placeholder) {
        const option = el("option", "", placeholder);
        option.value = "";
        node.append(option);
    }
    for (const [value, text] of options) {
        const option = el("option", "", text);
        option.value = value;
        node.append(option);
    }
    return node;
}
function toggle(node, active, text) {
    node.setAttribute("aria-pressed", String(active));
    if (text) node.textContent = text;
}

// Momentary touch/mouse/keyboard gesture, plus pointer cancellation and lost focus.
function momentary(text, invoke) {
    const node = el("button", "app-link", text);
    node.type = "button";
    node.setAttribute("aria-pressed", "false");
    let held = false;
    let keyboardGesture = false;
    const set = value => {
        if (value === held) return;
        held = value;
        toggle(node, value);
        invoke(value);
    };
    node.addEventListener("pointerdown", event => {
        if (event.button !== 0 || node.disabled) return;
        event.preventDefault();
        node.focus();
        node.setPointerCapture?.(event.pointerId);
        set(true);
    });
    for (const name of ["pointerup", "pointercancel", "lostpointercapture", "blur"]) node.addEventListener(name, () => set(false));
    node.addEventListener("keydown", event => {
        if (event.key === " " || event.key === "Enter") { event.preventDefault(); keyboardGesture = true; if (!event.repeat) set(true); }
    });
    node.addEventListener("keyup", event => {
        if (event.key === " " || event.key === "Enter") { event.preventDefault(); set(false); setTimeout(() => { keyboardGesture = false; }, 0); }
    });
    // Assistive technologies may dispatch a click without a preceding pointer
    // or keyboard gesture. Give them an accessible short pulse.
    node.addEventListener("click", event => {
        if (event.detail === 0 && !held && !keyboardGesture) {
            set(true);
            setTimeout(() => { if (node.isConnected) set(false); }, 300);
        }
    });
    return node;
}

export async function openSoundPreview({ url, category, profile = category, collection, displayName, fileName, trigger, localFiles, soundType }) {
    if (activeDialog) activeDialog.close();
    const dialog = el("dialog", "pmt-audio-preview");
    dialog.setAttribute("aria-label", "PMT Audio Simulator");
    const shell = el("div", "pmt-preview-shell");
    const header = el("header", "pmt-preview-header");
    const titles = el("div");
    titles.append(el("p", "pmt-preview-kicker", "PMT Audio Simulator"), el("h2", "", displayName));
    const close = button("Close", () => dialog.close());
    header.append(titles, close);
    const status = el("p", "pmt-preview-status", "Loading sound archive…");
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    const body = el("div", "pmt-preview-body");
    const footer = el("footer", "pmt-preview-footer");
    const download = el("a", "app-link app-link-primary", "Download ZIP");
    footer.append(el("small", "", "Browser audio preview — actual locomotive speakers and firmware DSP may sound different."));
    if (localFiles) footer.append(button("Return to workbench", () => dialog.close()));
    else {
        download.href = url;
        download.download = fileName;
        footer.append(download);
    }
    shell.append(header, status, body, footer);
    dialog.append(shell);
    document.body.append(dialog);
    const abort = new AbortController();
    let engine = null, loco = null, refreshTimer = null;
    let disposed = false;
    const cleanup = () => {
        if (disposed) return;
        disposed = true;
        abort.abort();
        if (refreshTimer !== null) clearInterval(refreshTimer);
        loco?.dispose();
        void engine?.close();
        document.removeEventListener("visibilitychange", visibility);
        window.removeEventListener("pagehide", cleanup);
        if (activeDialog === dialog) activeDialog = null;
        dialog.remove();
        if (trigger?.isConnected) trigger.focus();
    };
    const visibility = () => {
        if (document.hidden && loco) {
            loco.stop();
            status.textContent = "Playback stopped because the page was hidden.";
        }
    };
    dialog.addEventListener("close", cleanup, { once:true });
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", cleanup, { once:true });
    activeDialog = dialog;
    dialog.showModal();
    close.focus();

    try {
        let files = localFiles;
        if (!files) {
            const bytes = await fetchSoundZip(url, abort.signal);
            if (disposed) return;
            status.textContent = "Reading WAV files…";
            files = await readSoundZip(bytes);
        }
        if (disposed) return;
        const catalog = buildCatalog(files, profile, collection === "pack");
        status.textContent = catalog.wavs.length + " WAV file" + (catalog.wavs.length === 1 ? "" : "s") + " found.";
        const enable = button("Enable audio preview", async () => {
            enable.disabled = true;
            const Context = window.AudioContext || window.webkitAudioContext;
            if (!Context) {
                status.textContent = "Web Audio is unavailable in this browser.";
                return;
            }
            try {
                engine = new AudioEngine(new Context(), catalog);
                await engine.context.resume();
                if (disposed) return;
                const errors = await engine.decode((i, count) => {
                    status.textContent = "Preparing audio " + i + " of " + count + "…";
                }, abort.signal);
                if (disposed) return;
                loco = new LocomotiveAudio(engine, profile, collection === "individual");
                loco.run();
                const originalTracks = new Map(catalog.tracks);
                body.replaceChildren();
                status.textContent = engine.buffers.size + " WAV file" + (engine.buffers.size === 1 ? "" : "s") + " ready.";
                if (errors.length) {
                    const details = el("details", "pmt-preview-panel");
                    details.append(el("summary", "", errors.length + " WAV file(s) could not be decoded"));
                    for (const error of errors) details.append(el("p", "", error));
                    body.append(details);
                }
                if (catalog.duplicates.size) body.append(el("p", "pmt-preview-note", "Ambiguous numbered tracks: " + [...catalog.duplicates].map(four).join(", ") + ". Use individual file playback to audition them."));
                const volume = el("input");
                volume.type = "range"; volume.min = "0"; volume.max = "100"; volume.value = "55";
                volume.addEventListener("input", () => engine.setVolume(Number(volume.value)/100));
                const stop = button("Stop all audio", () => { loco.stop(); renderState?.(); }, true);
                const main = el("div", "pmt-preview-master");
                main.append(labeled("Master volume", volume), stop);
                body.append(main);

                const controls = el("div", "pmt-preview-controls");
                let renderState = null;
                const renderControls = () => {
                    controls.replaceChildren();
                    const pack = loco.mode === "pack";
                    const steam = loco.steamMode && loco.hasSteam;
                    const diesel = loco.dieselMode && loco.hasDiesel;
                    const drive = steam || diesel;
                    const enabled = type => pack || loco.mode === type;
                    const panel = el("div", "pmt-preview-panel");
                    const buttons = el("div", "pmt-preview-buttons");
                    const note = el("p", "pmt-preview-note");
                    let power, throttle, speedValue, neutral, brake, bell, chatter, state;
                    if (drive) {
                        panel.append(el("h3", "", steam ? "Steam sound preview" : "Diesel sound preview"));
                        state = el("p", "pmt-preview-readout", "Audio off");
                        const top = el("div", "pmt-preview-throttle");
                        throttle = el("input"); throttle.type = "range"; throttle.min = "0"; throttle.max = "100"; throttle.step = "1"; throttle.value = "0";
                        speedValue = el("output", "", "0%");
                        throttle.addEventListener("input", () => { loco.setThrottle(throttle.value); renderState(); });
                        const field = labeled("Throttle", throttle);
                        top.append(field, speedValue);
                        power = button("Start engine audio", () => { loco.setPower(!loco.power); renderState(); }, true);
                        buttons.append(power);
                        if (diesel) {
                            neutral = button("Neutral", () => { loco.setNeutral(!loco.neutral); renderState(); });
                            buttons.append(neutral);
                        }
                        panel.append(top,state);
                    }
                    if (enabled("horn") && loco.hasHorn) {
                        buttons.append(momentary(profile==="steam" ? "Hold whistle" : "Hold horn", value => loco.setHorn(value)),
                            button("Short horn", () => loco.pulseHorn(.3)),
                            button("Long horn", () => loco.pulseHorn(2)));
                    }
                    if (enabled("bell") && loco.has(202)) {
                        bell = button("Bell", () => { loco.setBell(!loco.bellWanted); renderState(); });
                        buttons.append(bell);
                    }
                    if (enabled("brake") && loco.hasBrake) {
                        brake = momentary("Hold brake", value => { loco.setBrake(value); renderState(); });
                        buttons.append(brake);
                    }
                    if (enabled("chatter") && loco.hasChatter) {
                        chatter = button("Cab chatter", () => { loco.setChatter(!loco.chatter); renderState(); });
                        buttons.append(chatter);
                    }
                    if (buttons.childElementCount) panel.append(buttons);
                    if (steam && loco.hasChuffs && !loco.hasAll(SOUND_TYPES.chuff.tracks)) {
                        note.textContent = pack ? "This pack has incomplete chuff tracks; absent recordings are skipped." : "Partial chuff set: available recordings are reused at PMT cadence.";
                    } else if (loco.mode === "horn" && !loco.hasHorn) {
                        note.textContent = "A three-part horn needs attack (0211), sustain (0212) and release (0213). Assign all three below or audition WAV files individually.";
                    } else if (loco.mode === "brake" && !loco.hasBrake) {
                        note.textContent = "Assign the three brake clips (0080–0082), or audition the WAV files individually.";
                    } else if (loco.mode !== "custom" && !buttons.childElementCount) {
                        note.textContent = "No complete sound of the selected type was identified. Assign tracks or play the original WAV files.";
                    }
                    if (note.textContent) panel.append(note);
                    if (!pack && !buttons.childElementCount && loco.mode !== "custom") {
                        const available = catalog.wavs.filter(file=>engine.buffers.has(file));
                        const direct = select(available.map((file,index)=>[String(index),file.path]));
                        const directButtons = el("div","pmt-preview-buttons");
                        directButtons.append(button("Play once",()=>loco.previewRaw(available[Number(direct.value)],false)),
                            button("Repeat",()=>loco.previewRaw(available[Number(direct.value)],true)),
                            button("Stop WAV",()=>engine.stopGroup("raw")));
                        panel.append(labeled("Recording",direct),directButtons);
                    }
                    if (pack) {
                        const missing = [];
                        if (!loco.hasHorn) missing.push("horn");
                        if (!loco.has(202)) missing.push("bell");
                        if (!loco.hasBrake) missing.push("brake");
                        if (!loco.hasChatter) missing.push("cab chatter");
                        if (!drive) missing.push(category + " engine");
                        if (missing.length) panel.append(el("p","pmt-preview-note","Unavailable: "+missing.join(", ")+"."));
                    }
                    if (panel.childElementCount) controls.append(panel);
                    renderState = () => {
                        if (power) {
                            power.textContent = loco.shuttingDown ? "Shutting down…" : loco.power ? "Stop engine audio" : "Start engine audio";
                            power.disabled = loco.shuttingDown;
                            toggle(power,loco.power);
                        }
                        if (throttle) {
                            if (loco.braking || loco.shuttingDown || Number(throttle.value)!==loco.throttle) throttle.value=String(loco.braking ? Math.round(loco.applied) : loco.throttle);
                            throttle.disabled=loco.shuttingDown || loco.braking;
                            speedValue.textContent=Math.round(loco.applied)+"%";
                            state.textContent=!loco.power ? (loco.shuttingDown?"Shutting down…":"Audio off") : steam
                                ? (loco.cadence.speed>0 ? (1/chuffInterval(mappedRate(loco.cadence.speed))).toFixed(1)+" chuffs/sec" : "Stationary")
                                : (loco.diesel.state==="intro"?"Starting engine":loco.notch===0?"Idle":"Notch "+loco.notch);
                        }
                        if (neutral) toggle(neutral,loco.neutral);
                        if (bell) toggle(bell,loco.bellWanted,loco.bellWanted?"Bell on":"Bell");
                        if (chatter) toggle(chatter,loco.chatter,loco.chatter?"Cab chatter on":"Cab chatter");
                        if (brake && pack && !loco.braking) toggle(brake,false);
                    };
                    renderState();
                };

                if (collection === "individual") {
                    const type = select(Object.entries(SOUND_TYPES).filter(([key])=>profile!=="individual"||!["chuff","steam","diesel"].includes(key)).map(([key,info])=>[key,info.label]),"Choose sound type…");
                    const typeField = labeled(localFiles ? "Sound type (change in workbench)" : "What type of sound would you like to preview?",type);
                    type.disabled=!!localFiles;
                    body.append(typeField);
                    const assignments = el("details", "pmt-preview-panel pmt-preview-assignments");
                    body.append(assignments);
                    assignments.hidden=true;
                    const apply = () => {
                        loco.stop();
                        loco.mode=type.value || "custom";
                        catalog.tracks.clear();
                        assignments.replaceChildren();
                        assignments.hidden=true;
                        if (type.value && type.value!=="custom") {
                            const ids=SOUND_TYPES[type.value].tracks;
                            const usable=catalog.wavs.filter(file=>engine.buffers.has(file));
                            for (const [id,file] of individualTracks(type.value,originalTracks,localFiles ? [] : usable)) catalog.tracks.set(id,file);
                            if (localFiles) { renderControls(); return; }
                            assignments.hidden=false;
                            assignments.append(el("summary","","Track assignments (optional)"));
                            assignments.append(el("p","pmt-preview-note","Numbered files are matched automatically. Select a WAV to change or fill an assignment; blank tracks remain unavailable."));
                            const list=el("div","pmt-preview-assignment-list");
                            const choices=usable.map((file,index)=>[String(index),file.path]);
                            for (const id of ids) {
                                const picker=select(choices,"Not assigned");
                                const current=catalog.tracks.get(id);
                                picker.value=current?String(usable.indexOf(current)):"";
                                picker.addEventListener("change",()=>{
                                    loco.stop();
                                    if (picker.value==="") catalog.tracks.delete(id);
                                    else catalog.tracks.set(id,usable[Number(picker.value)]);
                                    renderControls();
                                });
                                list.append(labeled(four(id)+" · "+roleName(id,type.value),picker));
                            }
                            assignments.append(list);
                        }
                        renderControls();
                    };
                    type.addEventListener("change",apply);
                    // Raw audition is available without choosing a structured mode.
                    type.value=soundType && SOUND_TYPES[soundType] ? soundType : "";
                    apply();
                } else renderControls();
                body.append(controls);
                const raw = el("details","pmt-preview-panel");
                raw.append(el("summary","","Audition individual WAV files"));
                const usable=catalog.wavs.filter(file=>engine.buffers.has(file));
                const picker=select(usable.map((file,i)=>[String(i),file.path]));
                const rawButtons=el("div","pmt-preview-buttons");
                rawButtons.append(button("Play once",()=>loco.previewRaw(usable[Number(picker.value)],false)),
                    button("Repeat",()=>loco.previewRaw(usable[Number(picker.value)],true)),
                    button("Stop WAV",()=>engine.stopGroup("raw")));
                raw.append(labeled("Recording",picker),rawButtons);
                body.append(raw);
                // Resuming from a browser/OS interruption requires a fresh user gesture.
                const resume=button("Resume audio",async()=>{
                    try { await engine.context.resume(); status.textContent="Audio ready."; }
                    catch { status.textContent="Audio could not resume. Close and reopen the preview."; }
                });
                resume.hidden=true;
                body.append(resume);
                refreshTimer=setInterval(()=>{
                    if (disposed) return;
                    resume.hidden=engine.context.state==="running";
                    renderState?.();
                },100);
            } catch (error) {
                if (!disposed) {
                    await engine?.close();
                    engine=null;
                    status.textContent="Audio preview could not start: "+(error.message||error);
                    enable.disabled=false;
                }
            }
        },true);
        body.append(el("p","pmt-preview-note",collection==="individual"
            ? "Enable audio, then choose how to audition this collection."
            : "Enable audio to try the available locomotive sounds together."),enable);
    } catch (error) {
        if (!disposed) status.textContent = "Preview unavailable: " + (error.message || error) + (localFiles ? " Return to the workbench to check your files." : " You can still download the original ZIP.");
    }
}
