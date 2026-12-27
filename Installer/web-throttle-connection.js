/* PMT Web Throttle: direct, authenticated WebSocket control.
 * Protocol source: PmtShared/PmtProtocolHelpers.cpp and PoorMansThrottle.ino.
 * Reuses existing firmware authentication through a normal handshake.
 * No locomotive messages or credentials are persisted.
 */
(() => {
"use strict";

const REQUEST_MS = 5000;
const OPEN_MS = 12000;
const POLL_MS = 1000;
const STALE_MS = 4000;
// CV48 permits up to 60 seconds for a full-scale quick stop.
const STOP_WAIT_MS = 65000;
const COMMAND_MS = 120;
const FEATURE_GAP_MS = 120;
const TERMINAL_MAX_LINES = 1000;
const TERMINAL_MAX_COMMAND = 2048;

// Apply the same sensitive command families as the app's diagnostic sanitizer,
// including echoed replies and occurrences embedded in diagnostic lines.
function sanitizeTerminalText(value) {
    const text = String(value);
    const secret = /(?:PIN\s*:|\bI(?:B)?\s*,|RY=[0-9A-Z]{10}I(?:B)?\s*,|CV(?:12|17)\s*[:=]|CV18\s*=\s*[01]\s*:|(?:WIFI[_ ]?)?PASSWORD\s*[:=])/i.exec(text);
    if (secret) return text.slice(0, secret.index + secret[0].length) + "[REDACTED]";
    return text.replace(/\bI:[0-9a-f]{12}\b/gi, "I:[REDACTED]");
}

function terminalCommand(raw) {
    if (typeof raw !== "string" || /[\x00-\x1f\x7f]/.test(raw)) {
        throw new Error("Enter one PMT text command without line breaks or control characters.");
    }
    const command = raw.trim();
    if (!command || command.length > TERMINAL_MAX_COMMAND) {
        throw new Error("Enter a PMT command of 1 to 2048 characters.");
    }
    const upper = command.toUpperCase();
    // These routes use PX binary transfers or establish a different session.
    // The browser terminal is a single-line text client, not a PX file client.
    if ((upper.endsWith("*") && !upper.includes("=")) || upper === "WIFI?" || upper === "D00") {
        throw new Error("This command transfers data beyond the text terminal. Use the PMT app to keep the complete file or diagnostic result.");
    }
    if (/^I(?:B)?,/.test(upper)) {
        throw new Error("Manual handshake commands are disabled. Use the PMT app for initial authentication.");
    }
    const motion = /^([FR])(Q?)\s*(\d+)$/.exec(upper);
    const variableBrake = /^B\s*(\d+)$/.exec(upper);
    if ((motion && Number(motion[3]) > 100) || (variableBrake && Number(variableBrake[1]) > 100)) {
        throw new Error("Throttle and variable brake values must be from 0 to 100.");
    }
    return { command, upper, motion, variableBrake: Boolean(variableBrake) };
}

function queryKind(command) {
    return command === "?" ? "motor" : command.toUpperCase() === "C?" ? "connection" : null;
}

function isBackgroundTelemetry(line) {
    return /^A:HW-(?:STOPPED|FWD|REV) M\d+ HW\d+$/i.test(line) ||
        /^(?:TV|TVH|TI|TP|TF):/i.test(line);
}

function parseMotor(line) {
    const match = /^(A:)?HW-(STOPPED|FWD|REV) M(\d{1,3}) HW(\d{1,3})$/i.exec(line);
    if (!match) return null;
    const mapped = Number(match[3]), hardware = Number(match[4]);
    const direction = match[2].toUpperCase();
    if (mapped > 100 || hardware > 100 || (direction === "STOPPED" && mapped !== 0)) return null;
    return { direction, mapped, hardware, asynchronous: Boolean(match[1]) };
}

function motionCommand(direction, switcher, value) {
    if (!["FWD", "REV"].includes(direction) || !Number.isInteger(value) || value < 0 || value > 100) {
        throw new Error("Invalid throttle command.");
    }
    return (direction === "REV" ? "R" : "F") + (switcher ? "Q" : "") + value;
}

function supportsWebThrottleVersion(version) {
    if (!/^\d+\.\d+\.\d+(?:\.\d+)*$/.test(version)) return false;
    const [major, minor, patch] = version.split(".").map(Number);
    return [major, minor, patch].every(Number.isSafeInteger) &&
        (major > 5 || (major === 5 && (minor > 0 || (minor === 0 && patch >= 5))));
}

function endpoint(train) {
    const ip = typeof train?.ip === "string" ? train.ip.split(".") : [];
    if (ip.length !== 4 || ip.some(s => !/^(0|[1-9][0-9]{0,2})$/.test(s) || Number(s) > 255) ||
        !Number.isInteger(train.port) || train.port < 1 || train.port > 65535) {
        throw new Error("Select a valid train address and port.");
    }
    return "ws://" + train.ip + ":" + train.port + "/";
}

class PmtConnection {
    constructor({ socketFactory = url => new WebSocket(url),
                  onChange = () => {}, onNotice = () => {}, onTraffic = () => {},
                  onFeatureLine = () => {}, beforeClose = () => {}, now = () => Date.now(),
                  timers = globalThis } = {}) {
        Object.assign(this, { socketFactory, onChange, onNotice, onTraffic, onFeatureLine, beforeClose, now, timers });
        this.link = null;
        this.state = this.empty();
    }

    empty() {
        return { phase: "idle", train: null, mode: null, motor: null, stale: true,
            command: 0, direction: "FWD", switcher: false, stopUnconfirmed: false, flags: null,
            voltage: null, current: null, power: null, firmware: null, wifi: false };
    }

    emit() { this.onChange({ ...this.state }); }
    notice(message, error = false) { this.onNotice(message, error); }
    active(link) { return this.link === link; }
    isOpen(link) { return this.active(link) && link.socket?.readyState === 1; }
    check(link) { if (!this.isOpen(link)) throw new Error("PMT connection closed."); }

    traffic(direction, value, background = false) {
        // The diagnostic view must never interfere with locomotive controls.
        try {
            const text = sanitizeTerminalText(value);
            this.onTraffic({ direction, text: text.length <= 4096 ? text : text.slice(0, 4096) + "…", background });
        } catch { /* Ignore display-only failures. */ }
    }

    send(link, command, background = false) {
        this.check(link);
        link.socket.send(command);
        link.lastWireSend = this.now();
        if (queryKind(command) === "connection") link.lastConnectionProbe = link.lastWireSend;
        if (!["ready", "stopping"].includes(this.state.phase)) return;
        const kind = queryKind(command);
        if (kind) {
            link.queries = link.queries.filter(q => this.now() - q.sentAt < 10000);
            link.queries.push({ kind, background, sentAt: this.now() });
            if (link.queries.length > 32) link.queries.shift();
        }
        this.traffic("tx", command, background);
    }

    receivedTraffic(link, line) {
        if (!["ready", "stopping"].includes(this.state.phase)) return;
        let background = isBackgroundTelemetry(line) || Boolean(link.waiter?.background && link.waiter.match(line));
        const motor = parseMotor(line);
        const kind = motor && !motor.asynchronous ? "motor" :
            /^CONN B[01] S[01] W[01]$/i.test(line) ? "connection" : null;
        let solicited = false;
        if (kind) {
            link.queries = link.queries.filter(q => this.now() - q.sentAt < 10000);
            const index = link.queries.findIndex(q => q.kind === kind);
            const explicit = link.queries.some(q => q.kind === kind && !q.background);
            if (index >= 0) {
                solicited = true;
                background = link.queries.splice(index, 1)[0].background && !explicit;
            }
        }
        this.traffic(/^ERR:/i.test(line) ? "error" : "rx", line, background);
        return solicited;
    }

    request(link, command, match, timeout = REQUEST_MS, acceptErrors = true, auxiliary = false, background = false) {
        if (link.waiter) return Promise.reject(new Error("Another PMT request is in progress."));
        return new Promise((resolve, reject) => {
            const done = (error, line) => {
                if (link.waiter?.done !== done) return;
                this.timers.clearTimeout(link.waiter.timer);
                link.waiter = null;
                if (error) reject(error); else resolve(line);
            };
            link.waiter = { done, match, acceptErrors, auxiliary, background,
                timer: this.timers.setTimeout(() => done(new Error("PMT did not reply in time.")), timeout) };
            try {
                this.send(link, command, background || (this.state.phase === "stopping" && queryKind(command) !== null));
            } catch (error) { done(error); }
        });
    }

    featureReady(link) {
        return this.isOpen(link) && link.authenticated && this.state.phase === "ready";
    }

    featureRequest(link, command, match, background = false) {
        if (!this.featureReady(link)) return Promise.reject(new Error("PMT connection changed."));
        // One feature request at a time, paced behind traction and heartbeat traffic.
        // Heartbeats and emergency commands never wait for a feature reply.
        return new Promise((resolve, reject) => {
            const dispatch = () => {
                link.featureDelay = null;
                if (!this.featureReady(link)) { reject(new Error("PMT connection changed.")); return; }
                if (this.now() >= link.nextHeartbeat) this.poll(link);
                if (!this.featureReady(link)) { reject(new Error("PMT connection changed.")); return; }
                const gap = FEATURE_GAP_MS - (this.now() - link.lastWireSend);
                if (link.pendingMotion != null || link.socket.bufferedAmount > 0 || gap > 0) {
                    link.featureDelay = {
                        timer: this.timers.setTimeout(dispatch, Math.max(1, gap, 20)),
                        reject
                    };
                    return;
                }
                this.request(link, command, match, 2500, false, true, background).then(resolve, reject);
            };
            dispatch();
        });
    }

    cancelFeatureDelay(link) {
        const pending = link.featureDelay;
        if (!pending) return;
        link.featureDelay = null;
        this.timers.clearTimeout(pending.timer);
        pending.reject(new Error("PMT connection changed."));
    }

    featureSend(link, command) {
        if (!this.featureReady(link)) throw new Error("PMT connection changed.");
        this.send(link, command);
    }

    prepareFeatureClose(link) {
        try { this.beforeClose(link); } catch { /* Continue the existing stop procedure. */ }
        this.cancelFeatureDelay(link);
        if (link.waiter?.auxiliary) link.waiter.done(new Error("PMT disconnecting."));
    }

    read(link, event) {
        if (!this.active(link) || typeof event.data !== "string") return;
        // Firmware sends each text reply as a complete WebSocket message plus LF.
        for (const raw of event.data.split(/\r?\n/)) {
            const line = raw.trim();
            if (!line) continue;
            const solicited = this.receivedTraffic(link, line);
            const waiter = link.waiter;
            const matched = waiter && (waiter.match(line) || (waiter.acceptErrors && /^ERR:/i.test(line)));
            // Only a solicited reply or a matching successful feature response
            // proves the command path is alive. Async telemetry and errors do not.
            if (link.authenticated && (solicited || (matched && !/^ERR:/i.test(line)))) {
                link.lastResponse = this.now();
            }
            if (matched) {
                waiter.done(null, line);
                // Motor data still updates the instrument when a query completes.
            }
            if (!this.active(link)) return;
            if (link.authenticated && this.state.phase === "ready") {
                try { this.onFeatureLine(link, line); } catch { /* Feature rendering must not interrupt traction. */ }
            }
            const motor = parseMotor(line);
            if (motor && link.authenticated && this.state.mode !== 2) {
                this.state.motor = motor;
                link.lastMotor = this.now();
                if (!motor.asynchronous) {
                    this.state.stale = false;
                    link.lastDirectMotor = this.now();
                }
                this.emit();
            } else if (link.authenticated) {
                const flags = /^TF:([01]{5})$/i.exec(line);
                const measurement = /^(TV|TI|TP):(\d{1,10})$/i.exec(line);
                const conn = /^CONN B([01]) S([01]) W([01])$/i.exec(line);
                if (flags) {
                    this.state.flags = flags[1];
                    link.lastBattery = this.now();
                    this.emit();
                } else if (measurement) {
                    const key = { TV: "voltage", TI: "current", TP: "power" }[measurement[1].toUpperCase()];
                    this.state[key] = Number(measurement[2]);
                    link.lastBattery = this.now();
                    this.emit();
                } else if (conn) {
                    this.state.wifi = conn[3] === "1";
                    link.lastConnection = this.now();
                    this.emit();
                } else if (this.state.phase === "ready" && /^ERR:/i.test(line)) {
                    // A diagnostic or configuration error must not reset the
                    // main throttle demand unless PMT rejected a motion command.
                    if (/^ERR:(?:[FR]Q?\s*\d+|S|B(?:\s*\d+)?|N)$/i.test(line)) {
                        this.cancelMotion(link);
                        this.state.command = 0;
                    }
                    if (/^ERR:(?:InvalidCMD|CMD:FTP_MAINT_ACTIVE|OTA)$/i.test(line)) {
                        this.end(link, "PMT control is no longer available. Stop is not confirmed; check the locomotive.", true);
                        return;
                    }
                    this.emit();
                    // Do not expose echoed credentials or arbitrary firmware text.
                    if (!(matched && waiter.auxiliary)) this.notice("PMT rejected a command. Check the locomotive's status and other connected controllers.", true);
                } else if (this.state.phase === "ready" && /^ACK:(?:[FR]Q?\d{1,3}|S|B)$/i.test(line)) {
                    this.notice("Command acknowledged: " + line.slice(4).toUpperCase());
                }
            }
        }
    }

    end(link, message, error = false) {
        if (!this.active(link)) return;
        this.link = null; // Ignore late events from the previous train/session.
        this.cancelMotion(link);
        this.cancelFeatureDelay(link);
        if (link.poll != null) this.timers.clearInterval(link.poll);
        if (link.openTimer != null) this.timers.clearTimeout(link.openTimer);
        link.openReject?.(new Error("Connection cancelled."));
        link.waiter?.done(new Error("PMT connection closed."));
        try { link.socket?.close(); } catch { /* Already closed. */ }
        this.state = this.empty();
        this.emit();
        this.traffic(error ? "error" : "info", message);
        this.notice(message, error);
    }

    async connect(train) {
        if (this.link) return;
        const url = endpoint(train);
        const link = { socket: null, waiter: null, authenticated: false, poll: null,
            motionTimer: null, pendingMotion: null, lastSend: -Infinity,
            lastMotor: -Infinity, lastDirectMotor: -Infinity,
            lastConnection: -Infinity, lastResponse: -Infinity, lastBattery: -Infinity,
            lastWireSend: -Infinity, lastConnectionProbe: -Infinity, nextHeartbeat: Infinity, featureDelay: null, queries: [] };
        this.link = link;
        this.state = { ...this.empty(), phase: "connecting", train: { ...train } };
        this.emit();
        this.notice("Opening local WebSocket…");
        try {
            await new Promise((resolve, reject) => {
                link.openReject = reject;
                link.openTimer = this.timers.setTimeout(() => reject(new Error("Connection timed out.")), OPEN_MS);
                let socket;
                try { socket = link.socket = this.socketFactory(url); }
                catch { reject(new Error("Browser could not open the PMT WebSocket. Check local network permission and browser support.")); return; }
                socket.addEventListener("open", () => {
                    if (!this.active(link)) return;
                    this.timers.clearTimeout(link.openTimer);
                    link.openReject = null;
                    resolve();
                });
                socket.addEventListener("message", evt => this.read(link, evt));
                socket.addEventListener("error", () => this.end(link,
                    (link.authenticated ? "PMT connection lost. Stop is not confirmed. Check the locomotive. " :
                        "Cannot open PMT WebSocket. ") +
                    "Check power, Wi-Fi, IP/port, and browser local-network permission.", true));
                socket.addEventListener("close", () => this.end(link,
                    link.authenticated ? "Connection lost. Stop is not confirmed; check the locomotive." :
                        "PMT closed the connection before authentication.", true));
            });
            this.check(link);
            this.notice("Checking existing PMT authentication…");
            const conn = await this.request(link, "C?", line => /^CONN B[01] S[01] W[01]$/i.test(line));
            if (!/^CONN B[01] S[01] W1$/i.test(conn)) {
                throw new Error("PMT did not confirm Wi-Fi connectivity.");
            }
            let version;
            try {
                version = await this.request(link, "V", line => /^ACK:V\d+(?:\.\d+)+$/i.test(line));
            } catch {
                throw new Error("Could not verify PMT firmware version. Web Throttle requires firmware 5.0.5 or later.");
            }
            if (!/^ACK:V\d+(?:\.\d+)+$/i.test(version)) throw new Error("Could not verify PMT firmware version. Web Throttle requires firmware 5.0.5 or later.");
            this.state.firmware = version.slice(5);
            if (!supportsWebThrottleVersion(this.state.firmware)) {
                throw new Error("PMT firmware " + this.state.firmware + " is not supported. Web Throttle requires firmware 5.0.5 or later.");
            }
            const authentication = await this.request(link, "I?", line => /^ACK:Connected$/i.test(line));
            if (!/^ACK:Connected$/i.test(authentication)) {
                throw new Error(/^ERR:ConnFailed$/i.test(authentication) ?
                    "PMT has not been authenticated. Connect with the PMT app first, then retry Web Throttle." :
                    "PMT did not confirm an existing authenticated session. Authenticate using the PMT app first.");
            }
            this.traffic("info", "PMT reports an existing authenticated session (ACK:Connected).");

            this.notice("Registering WebSocket with existing PMT authentication…");
            const registration = await this.request(link, "I,WEB", line => /^I:CONNECTED$/i.test(line));
            if (!/^I:CONNECTED$/i.test(registration)) {
                throw new Error("PMT rejected WebSocket registration (" + registration + "). Check that the firmware includes the normal WebSocket authorization update and PIN requirements.");
            }
            this.traffic("info", "PMT acknowledged WebSocket registration (I:CONNECTED).");

            // I? checks the firmware's global handshake state, not necessarily
            // this WebSocket's authorization. Verify with a protected, read-only
            // CV query before enabling any control or sending motion commands.
            const access = await this.request(link, "CV4?", line => /^A:CV4=/i.test(line));
            if (!/^A:CV4=/i.test(access)) {
                throw new Error(/^ERR:InvalidCMD$/i.test(access) ?
                    "PMT reports an existing handshake, but this WebSocket is not authorized (ERR:InvalidCMD)." :
                    "PMT reports an existing handshake, but did not confirm control access for this WebSocket.");
            }
            link.authenticated = true;
            this.notice("Reading PMT configuration…");
            const mode = await this.request(link, "CV19?", line => /^A:CV19=[012]$/i.test(line));
            if (!/^A:CV19=[012]$/i.test(mode)) throw new Error("Could not verify PMT operating mode.");
            this.state.mode = Number(mode.slice(-1)) === 2 ? 2 : 1;
            const asyncReply = await this.request(link, "A1", line => /^ACK:A1$/i.test(line));
            if (!/^ACK:A1$/i.test(asyncReply)) throw new Error("PMT could not enable telemetry.");
            if (this.state.mode === 1) {
                const initial = await this.request(link, "?", line => {
                    const m = parseMotor(line); return m && !m.asynchronous;
                });
                const motor = parseMotor(initial);
                if (!motor) throw new Error("PMT did not report its motor state.");
                if (motor.direction !== "STOPPED") this.state.direction = motor.direction;
            }
            this.check(link);
            this.state.phase = "ready";
            this.state.wifi = true;
            link.lastConnection = link.lastResponse = this.now();
            link.nextHeartbeat = this.now() + POLL_MS;
            this.emit();
            this.traffic("info", "Connected to " + train.name + " (" + train.ip + ":" + train.port + ").");
            this.notice(this.state.mode === 2 ?
                "Connected in Controller mode. Locomotive controls are unavailable." :
                "Connected. Throttle command is zero until you move it.");
            link.poll = this.timers.setInterval(() => this.poll(link), POLL_MS);
        } catch (error) {
            if (this.active(link)) this.end(link, error?.message || "Could not connect to PMT.", true);
        }
    }

    poll(link) {
        if (!this.active(link) || this.state.phase !== "ready") return;
        const now = this.now();
        if (this.state.mode === 1 && now - link.lastDirectMotor >= STALE_MS && !this.state.stale) {
            this.cancelMotion(link);
            this.state.stale = true;
            this.state.command = 0;
            this.emit();
            this.notice("Motor telemetry is stale. Throttle disabled; Stop and Brake remain available.", true);
        }
        if (now - link.lastResponse >= STALE_MS * 2) {
            this.end(link, "PMT is not responding. Stop is not confirmed; check the locomotive.", true);
            return;
        }
        // Missing C? replies affect only the Wi-Fi status indicator, not liveness.
        if (now - link.lastConnection >= STALE_MS && this.state.wifi) {
            this.state.wifi = false;
            this.emit();
        }
        if (now - link.lastBattery >= 15000 && [this.state.flags, this.state.voltage,
            this.state.current, this.state.power].some(value => value !== null)) {
            this.state.flags = this.state.voltage = this.state.current = this.state.power = null;
            this.emit();
        }
        try {
            // Direct queries work even when firmware async notifications are delayed.
            if (now < link.nextHeartbeat || link.socket.bufferedAmount > 0) return;
            link.nextHeartbeat = now + POLL_MS;
            if (this.state.mode === 1) this.send(link, "?", true);
            if (now - link.lastConnection >= 2000) this.send(link, "C?", true);
        } catch { this.end(link, "PMT connection lost. Stop is not confirmed; check the locomotive.", true); }
    }

    canMove() {
        return this.link?.authenticated && this.state.phase === "ready" &&
            this.state.mode === 1 && !this.state.stale && !this.state.stopUnconfirmed &&
            this.now() - this.link.lastDirectMotor < STALE_MS && this.isOpen(this.link);
    }

    cancelMotion(link) {
        if (link.motionTimer != null) this.timers.clearTimeout(link.motionTimer);
        link.motionTimer = null;
        link.pendingMotion = null;
    }

    flushMotion(link) {
        link.motionTimer = null;
        if (!this.active(link) || !this.canMove()) { this.cancelMotion(link); return; }
        if (link.pendingMotion == null) return;
        if (link.socket.bufferedAmount > 0) {
            // Do not build a queue of obsolete traction commands.
            link.motionTimer = this.timers.setTimeout(() => this.flushMotion(link), COMMAND_MS);
            return;
        }
        const command = link.pendingMotion;
        link.pendingMotion = null;
        try {
            this.send(link, command);
            link.lastSend = this.now();
        } catch { this.end(link, "Throttle send failed. Check the locomotive.", true); }
    }

    queueMotion(value, direction = this.state.direction) {
        if (!this.canMove()) return false;
        const link = this.link;
        const command = motionCommand(direction, this.state.switcher, value);
        this.state.command = value;
        this.state.direction = direction;
        link.pendingMotion = command;
        this.emit();
        if (link.motionTimer == null) {
            const delay = Math.max(0, COMMAND_MS - (this.now() - link.lastSend));
            if (!delay) this.flushMotion(link);
            else link.motionTimer = this.timers.setTimeout(() => this.flushMotion(link), delay);
        }
        return true;
    }

    setSwitcher(enabled) {
        if (!this.canMove()) return;
        this.state.switcher = Boolean(enabled);
        // Switcher selects the ramp on the next user throttle/direction command.
        // Do not send a new motion command simply because this toggle changed.
        this.emit();
    }

    sendTerminal(raw) {
        const link = this.link;
        if (!link?.authenticated || this.state.phase !== "ready" || !this.isOpen(link)) {
            throw new Error("Connect to a PMT before sending commands.");
        }
        const { command, upper, motion, variableBrake } = terminalCommand(raw);
        if (upper === "S" || upper === "B") {
            if (this.state.mode !== 1) throw new Error("Locomotive Stop and Brake are unavailable in Controller mode.");
            return this.stop(upper);
        }
        if (link.socket.bufferedAmount > 0 || (link.waiter?.auxiliary && !motion && !variableBrake && upper !== "N" && upper !== "FL1")) throw new Error("The PMT connection is busy. Try again.");
        if (motion || variableBrake || upper === "N" || upper === "FL1") {
            if (!this.canMove()) throw new Error("Locomotive motion is unavailable until throttle telemetry and control are ready.");
            // Explicit Terminal traction commands supersede a queued slider command.
            this.cancelMotion(link);
        }
        try {
            this.send(link, command);
            if (motion) {
                this.state.direction = motion[1] === "R" ? "REV" : "FWD";
                this.state.switcher = motion[2] === "Q";
                this.state.command = Number(motion[3]);
                link.lastSend = this.now();
                this.emit();
            }
            return true;
        } catch {
            this.end(link, "Terminal send failed. Check the PMT connection.", true);
            return false;
        }
    }

    stop(command = "S") {
        const link = this.link;
        if (!link?.authenticated || this.state.phase !== "ready" ||
            this.state.mode !== 1 || !["S", "B"].includes(command)) return false;
        this.cancelMotion(link);
        this.state.command = 0;
        this.emit();
        try {
            this.send(link, command);
            link.lastSend = this.now();
            this.notice(command === "S" ? "Stop requested…" : "Brake requested…");
            return true;
        } catch {
            this.end(link, "Stop or brake could not be sent. Check the locomotive.", true);
            return false;
        }
    }

    async disconnect() {
        const link = this.link;
        if (!link) return;
        if (this.state.phase === "stopping") return;
        this.prepareFeatureClose(link);
        if (this.state.phase !== "ready" || this.state.mode === 2) {
            this.end(link, this.state.phase === "ready" ? "Disconnected." : "Connection cancelled.");
            return;
        }
        this.cancelMotion(link);
        this.state.phase = "stopping";
        this.state.command = 0;
        this.emit();
        this.notice("Stopping locomotive before disconnecting…");
        try {
            const ack = await this.request(link, "S", line => /^ACK:S$/i.test(line));
            if (!/^ACK:S$/i.test(ack)) throw new Error("PMT rejected Stop.");
            const until = this.now() + STOP_WAIT_MS;
            // Wait for direct query AFTER the Stop ACK, not a previous async sample.
            while (this.active(link) && this.now() < until) {
                // A long CV48 stop still needs connection monitoring.
                if (this.now() - link.lastConnection >= 2000 &&
                    this.now() - link.lastConnectionProbe >= POLL_MS) {
                    // A missing optional status reply must not prevent confirming Stop.
                    this.send(link, "C?", true);
                }
                const line = await this.request(link, "?", line => {
                    const m = parseMotor(line); return m && !m.asynchronous;
                }, Math.min(REQUEST_MS, Math.max(1, until - this.now())));
                const motor = parseMotor(line);
                if (!motor) throw new Error("PMT did not report motor state.");
                if (motor.direction === "STOPPED" && motor.mapped === 0) {
                    this.end(link, "Locomotive stopped; disconnected.");
                    return;
                }
                await new Promise(resolve => this.timers.setTimeout(resolve, 300));
            }
            throw new Error("Stopping has not been confirmed.");
        } catch (error) {
            if (!this.active(link)) return;
            this.state.phase = "ready";
            this.state.stopUnconfirmed = true;
            this.state.stale = true;
            // Resume polling without treating a failed request as a valid response.
            link.nextHeartbeat = this.now();
            this.emit();
            this.notice("Disconnect not completed: " + error.message +
                " Check the locomotive, then press Disconnect to retry.", true);
        }
    }

    pageExit() {
        const link = this.link;
        if (!link) return;
        this.prepareFeatureClose(link);
        this.cancelMotion(link);
        // Navigation cannot wait for an acknowledgement. Best effort only.
        if (link.authenticated && this.state.mode === 1 && this.isOpen(link)) {
            try { this.send(link, "S"); } catch { /* Firmware control-loss policy applies. */ }
        }
        this.end(link, "Disconnected. Stop was not confirmed.");
    }
}

function attachTerminal(sendCommand) {
    const byId = id => document.getElementById(id);
    const expander = byId("throttleTerminal");
    const output = byId("terminalOutput");
    const form = byId("terminalForm");
    const input = byId("terminalCommand");
    const send = byId("terminalSend");
    const telemetry = byId("terminalTelemetry");
    const copy = byId("terminalCopy");
    const clear = byId("terminalClear");
    const status = byId("terminalStatus");
    const connection = byId("terminalConnection");
    let entries = [];

    const notice = (message = "", error = false) => {
        status.textContent = message;
        status.dataset.error = String(error);
    };
    const visible = entry => telemetry.checked || !entry.background;
    const lineText = entry => ({
        tx: "TX › ", rx: "RX ‹ ", error: "ERR ‹ ", info: "• "
    }[entry.direction] || "") + entry.text;
    const scrollBottom = () => { output.scrollTop = output.scrollHeight; };
    function refreshActions() {
        clear.disabled = entries.length === 0;
        copy.disabled = !entries.some(visible);
    }
    function appendNode(entry) {
        if (!visible(entry)) return;
        const row = document.createElement("div");
        row.className = "terminal-line";
        row.dataset.direction = entry.direction;
        row.textContent = lineText(entry);
        output.append(row);
        entry.node = row;
    }
    function append(entry) {
        const follow = output.scrollHeight - output.scrollTop - output.clientHeight < 24;
        const line = { ...entry, node: null };
        entries.push(line);
        if (entries.length > TERMINAL_MAX_LINES) {
            const oldest = entries.shift();
            oldest.node?.remove();
        }
        appendNode(line);
        refreshActions();
        if (follow) scrollBottom();
    }
    function redraw() {
        output.replaceChildren();
        for (const entry of entries) {
            entry.node = null;
            appendNode(entry);
        }
        refreshActions();
        scrollBottom();
    }

    function updateState(state) {
        const ready = state.phase === "ready";
        input.disabled = send.disabled = !ready;
        connection.textContent = ready ? "Connected to " + state.train.name :
            state.phase === "stopping" ? "Stopping before disconnect…" :
            state.phase === "idle" ? "Not connected" : "Connecting…";
    }

    form.addEventListener("submit", event => {
        event.preventDefault();
        notice();
        try {
            if (sendCommand(input.value)) {
                input.value = "";
                scrollBottom();
                input.focus();
            } else {
                notice("Command was not sent. Check the PMT connection.", true);
            }
        } catch (error) {
            notice(error?.message || "Unable to send the command.", true);
        }
    });
    telemetry.addEventListener("change", redraw);
    expander.addEventListener("toggle", () => { if (expander.open) scrollBottom(); });
    clear.addEventListener("click", () => {
        entries = [];
        redraw();
        notice("Terminal cleared.");
    });
    copy.addEventListener("click", async () => {
        const text = entries.filter(visible).map(lineText).join("\n");
        if (!text) return;
        try {
            if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
            await navigator.clipboard.writeText(text);
            notice("Copied terminal output.");
        } catch {
            // Some browsers restrict clipboard access, particularly on file://.
            // Select the output so normal keyboard/browser copy remains possible.
            try {
                const range = document.createRange();
                range.selectNodeContents(output);
                const selection = window.getSelection();
                selection.removeAllRanges();
                selection.addRange(range);
                notice("Terminal selected. Use your browser’s Copy command.");
            } catch {
                notice("Clipboard unavailable. Select the terminal text and copy it manually.", true);
            }
        }
    });
    refreshActions();
    return { append, updateState };
}

function attachThrottle({ getSelected, lockSelection }) {
    const byId = id => document.getElementById(id);
    const connect = byId("throttleConnect");
    const status = byId("throttleConnectionStatus");
    const slider = byId("throttleRange");
    const forward = byId("throttleForward");
    const reverse = byId("throttleReverse");
    const stop = byId("throttleStop");
    const brake = byId("throttleBrake");
    const switcher = byId("throttleSwitcher");
    let locked = false;

    const terminal = attachTerminal(command => session.sendTerminal(command));
    let features = null;
    const session = new PmtConnection({
        onTraffic: entry => terminal.append(entry),
        onFeatureLine: (link, line) => features?.observe(link, line),
        beforeClose: link => features?.beforeClose(link),
        onChange: render,
        onNotice: (message, error) => {
            const notice = byId("throttleNotice");
            notice.textContent = message;
            notice.dataset.error = String(error);
        }
    });

    features = window.PmtWebThrottleFeatures?.attach(session) || null;

    function render(s = session.state) {
        terminal.updateState(s);
        features?.update(s);
        const nextLocked = s.phase !== "idle";
        if (nextLocked !== locked) {
            locked = nextLocked;
            lockSelection(locked);
        }
        const train = s.train || getSelected();
        const ready = s.phase === "ready";
        const traction = ready && s.mode === 1;
        const drive = session.canMove();
        byId("throttleTrainName").textContent = train?.name || "No train selected";
        byId("throttleDeviceMode").textContent = s.mode === 2 ? "Controller" :
            s.mode === 1 ? "Throttle" : "—";
        status.textContent = { idle: "Not connected", connecting: "Connecting…",
            ready: s.stopUnconfirmed ? "Stop unconfirmed" : s.mode === 1 && s.stale ? "Telemetry stale" : "Connected", stopping: "Stopping…" }[s.phase];
        status.dataset.state = ready ? (s.stopUnconfirmed || (s.mode === 1 && s.stale) ? "stale" : "connected") : s.phase;
        connect.textContent = s.phase === "idle" ? "Connect" :
            ready ? "Disconnect" : s.phase === "stopping" ? "Stopping before disconnect…" : "Cancel connection";
        connect.disabled = s.phase === "stopping" || (!locked && !train);
        const motor = s.stale ? null : s.motor;
        byId("throttleActual").textContent = motor ? String(motor.mapped).padStart(3, "0") : "—";
        byId("throttleActualGauge").value = motor?.mapped ?? 0;
        byId("throttleActualGauge").setAttribute("aria-valuetext", motor ? motor.mapped + "%" : "Unavailable");
        byId("throttleDirection").textContent = motor?.direction === "STOPPED" ? s.direction :
            motor?.direction || "—";
        byId("throttleNotch").textContent = traction || s.phase === "stopping" ?
            (s.command * 8 / 100).toFixed(1) : "—";
        byId("throttleCommandValue").textContent = s.command + "%";
        byId("throttleFlags").textContent = s.flags ? "TF:" + s.flags : "—";
        byId("throttleMotorStatus").textContent = motor ?
            (motor.direction === "STOPPED" ? "Stopped" : motor.direction + " · HW " + motor.hardware + "%") : "No motor telemetry";
        byId("throttleBattery").textContent = s.voltage === null ? "Battery —" : (s.voltage / 1000).toFixed(2) + " V";
        byId("throttleBattery").dataset.state = s.flags === null ? "unknown" :
            s.flags[1] === "0" || s.flags[4] === "1" ? "critical" : s.flags[2] === "1" ? "warning" : "healthy";
        byId("throttleWifi").dataset.state = s.wifi && ready ? "connected" : "unknown";
        byId("throttleFirmware").textContent = s.firmware ? "FW " + s.firmware : "";
        slider.disabled = forward.disabled = reverse.disabled = switcher.disabled = !drive;
        stop.disabled = brake.disabled = !traction;
        slider.value = String(s.command);
        forward.setAttribute("aria-pressed", String(s.direction === "FWD"));
        reverse.setAttribute("aria-pressed", String(s.direction === "REV"));
        switcher.checked = s.switcher;
    }
    connect.addEventListener("click", () => {
        if (session.state.phase === "idle") {
            const train = getSelected();
            if (train) session.connect(train).catch(error => session.notice(error.message, true));
        } else session.disconnect();
    });
    slider.addEventListener("input", () => {
        if (!session.queueMotion(Number(slider.value))) render();
    });
    forward.addEventListener("click", () => session.queueMotion(session.state.command, "FWD"));
    reverse.addEventListener("click", () => session.queueMotion(session.state.command, "REV"));
    stop.addEventListener("click", () => session.stop("S"));
    brake.addEventListener("click", () => session.stop("B"));
    switcher.addEventListener("change", () => session.setSwitcher(switcher.checked));
    window.addEventListener("pagehide", () => session.pageExit());
    render();
    return { updateSelection: () => render(), session };
}

const api = { PmtConnection, parseMotor, motionCommand, endpoint,
    sanitizeTerminalText, terminalCommand, supportsWebThrottleVersion, attachThrottle };
if (typeof module !== "undefined" && module.exports) module.exports = api;
if (typeof window !== "undefined") window.PmtWebThrottleConnection = api;
})();
