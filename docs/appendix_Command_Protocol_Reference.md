# Poor Man's Throttle (PMT) – Command Protocol Reference

**Firmware Version:** 5.0.0 rev362  
**Platform:** ESP32 PMT device family: Throttle / Controller, Module, and Turbine

---

# Purpose of This Reference

This appendix documents the **text command protocol** used by PMT firmware.

It is intended for:

* the PMT smartphone app
* diagnostic tools
* terminal users
* advanced builders
* compatible third-party control software

This is a protocol reference, not a beginner setup guide. It intentionally focuses on command syntax, response formats, command behavior, and device-specific command availability.

Detailed CV definitions, ranges, defaults, GPIO mappings, audio tuning, and function-pattern configuration are maintained in `appendix_Configuration_Variables.md`. This document references CVs only where they directly affect command behavior.

---

# Device Types Covered

PMT firmware 5.0.0 uses a shared protocol foundation across more than one device type.

| Device type / mode | Purpose | Protocol scope |
|---|---|---|
| **Poor Man's Throttle** | `PoorMansThrottle` locomotive operating mode (`CV19=1`) | Full throttle/motion protocol, function outputs, shared script management, shared configuration, schedule, INA219 telemetry/protection, and PoorMansThrottle audio commands/diagnostics |
| **Poor Man's Controller** | `PoorMansThrottle` Controller operating mode (`CV19=2`) | Uses the same PoorMansThrottle command parser but rejects locomotive motion/brake/Force Lights commands. Function outputs, direct custom audio, audio diagnostics, sound `.set` commands, CV handling, FTP maintenance, and supported S3 OTA remain available. Unsolicited locomotive `A:HW-*` state streaming is suppressed. |
| **Poor Man's Module** | General PMT module foundation | Shared identity, BLE, Wi-Fi/WebSocket, script management, schedule, INA219, debug, and configuration protocol |
| **Poor Man's Turbine** | ESC-style turbine / fan / blower controller | Turbine output protocol, shared script management, shared configuration, schedule, and INA219 telemetry/protection |

Controller is an operating mode of the `PoorMansThrottle` firmware, not a separate firmware image. Commands in this document are marked as **Shared**, **Throttle-only**, **Throttle / Controller**, or **Turbine-only** where needed.

---

# Transport Overview

PMT commands are ASCII text commands sent over supported control transports.

Supported transports:

* **BLE** — primary app control and discovery path
* **Wi-Fi / WebSocket** — optional secondary / backup app-control path when enabled and configured
* **ESP-NOW** — direct PMT-device-to-PMT-device relay path. It does not require a Wi-Fi router.

BLE and WebSocket feed the same external command parser for a given firmware image. ESP-NOW receives relayed PMT commands into that same command-processing model, so the remote payload is an ordinary PMT command rather than a separate relay language.

Command characteristics:

* Commands are case-insensitive.
* Leading/trailing whitespace and CR/LF are ignored.
* Numeric throttle/output values are generally clamped or validated in the `0..100` domain, depending on the command.
* CV commands require authorization first.
* Persist-only CV staging commands, shared script-management commands, and PoorMansThrottle audio diagnostic commands require authorization in normal external use.

---

# Device Availability Summary

| Command family | Throttle | Controller | Module | Turbine |
|---|---:|---:|---:|---:|
| Identity / authorization | Yes | Yes | Yes | Yes |
| Version queries (`V` / `VV`) | Yes | Yes | Yes | Yes |
| PX/1 bulk-transfer capability (`XFER?`) | Yes | Yes | Yes | Yes |
| Wi-Fi scan diagnostic (`WIFI?`) | Yes | Yes | Yes | Yes |
| ESP-NOW identity / relay (`MAC?` / `RY=`) | Yes | Yes | Yes | Yes |
| Connection status | Yes | Yes | Yes | Yes |
| IP query | Yes | Yes | Yes | Yes |
| Time query / set | Yes | Yes | Yes | Yes |
| Debug control / newest-log retrieval (`D0` / `D1` / `D2` / `D00` / `D00*`) | Yes | Yes | Yes | Yes |
| Async state notify control | Yes | Yes† | Yes | Yes |
| OTA capability/update (`OTA?` / `OTA`) | S3 only | S3 only | No | No |
| FTP SD maintenance (`FTP?` / `FTP1` / `FTP0`) | Yes** | Yes** | No | No |
| Grace shutdown runtime override | Yes | Yes | Yes | Yes |
| Persist-only CV staging (`PS?` / `PS1` / `PS0`) | Yes | Yes | Yes | Yes |
| Shared script record/playback/delete/timing adjustment (`SR` / `SR0` / `SRX` / `SP...` / `SS?` / `SD=` / `SA=`) | Yes* | Partial*‡ | Yes* | Yes* |
| Ordinary script-list discovery (`SL?`, rev368+) | Yes (Classic/S3) | Not specified | Not specified | Not specified |
| Throttle motion commands | Yes | No | No | No |
| Direct app-owned custom audio (`AC` / `ACR`) | Yes | Yes | No | No |
| Hardware/stored state query (`?` / `??`) | Yes | Yes† | No | No |
| Periodic PoorMansThrottle debug commands | Yes | Yes | No | No |
| Function output commands | Yes | Yes | No | No |
| Audio analysis / diagnostic commands | Yes | Yes | No | No |
| Sound `.set` get/set (`ST`) | Yes | Yes | No | No |
| Turbine output commands | No | No | No | Yes |
| Shared CV commands | Yes | Yes | Yes | Yes |
| PoorMansThrottle CV commands | Yes | Yes | No | No |
| Turbine CV commands | No | No | No | Yes |

`*` The shared script-management command family is present in all three firmware images, but SD-backed operations require an **active PMT SD filesystem**. The set of device-specific recordable controls varies by firmware image. `RY=<10-character-mac><command>` is a shared recordable relay control; `RT` is also shared and recordable; the generic Module image still has no module-specific physical recordable controls.

`†` Controller mode accepts `A0` / `A1` and direct `?` / `??` queries, but it suppresses unsolicited locomotive `A:HW-*` state notifications because Controller mode has no locomotive motor state to stream.

`‡` In the current supplied `PoorMansThrottle` source, Controller mode rejects `SS?` at the Controller command gate. The other shared script-management commands are not rejected solely because Controller mode is active.

`**` FTP maintenance is implemented by the **PoorMansThrottle firmware** and therefore applies to both Throttle and Controller operating modes of that firmware. It is not implemented in the Module or Turbine firmware images. FTP control commands are accepted only over the basic BLE command transport.

---

# Response Types

Most commands return one of:

```text
ACK:<command>
ERR:<command>
```

CV commands return:

```text
A:CV<n>=<value>
```

Some commands return raw lines without an `ACK:` or `ERR:` wrapper.

Common raw response examples:

```text
I:<id>
I:CONNECTED
CONN B1 S0 W1
IP:192.168.1.50
T:1720000000
F:25
HW-FWD M40 HW60
A:PS=1
A:NVS=315
```

`A:NVS=<revision>` is the response to the shared `NVS?` configuration-revision query.

`A:RT=DD:HH:MM:SS` reports boot runtime. `A:EQ <motion> B<brake> M<equilibrium>` is the modeled realistic feather-brake result, not a command or measured speed.

Throttle audio analysis also emits command-generated `AR:` progress/result lines.

Asynchronous runtime messages may also be sent without being directly requested.

---

# Authorization / Identity Handshake

CV commands require a successful authorization handshake.

Firmware 3.6.6 revision 331 uses the shared optional PIN factor controlled by `CV17` and `CV18`. When Require PIN is effective, `PIN:<pin>` must succeed first. Only then may `I,<token>` or `IB,<token>` complete authorization and return `I:CONNECTED`.

Before authorization, firmware allows a limited safe command set including identity, `PIN:<pin>`, firmware build information, connection status, `A0` / `A1`, `D0` / `D1` / `D2`, supported state queries, IP query, and time query/set. Exact configured autonomous schedule commands may also be accepted while autonomous schedule mode is active.

`PS?`, `PS1`, `PS0`, `A?`, `AudioMark`, and `AM` are not part of the normal pre-authorization allow-list.

If a protected command is attempted before authorization succeeds, the firmware returns:

```text
ERR:InvalidCMD
```

Authorization remains active until the firmware reboots.

---

## Request Device Identity

```text
I
```

Response:

```text
I:<device-id>
```

The returned ID is used by the client to compute the connection token.

---

## Optional PIN Factor

```text
PIN:<pin>
```

When `CV18` Require PIN is effective, `<pin>` is trimmed and compared case-sensitively with the secret stored in `CV17`.

Before authorization, a wrong or blank PIN returns:

```text
ERR:PIN
```

A correct PIN validates the prerequisite and returns:

```text
ACK:PIN
```

The client must then send `I,<token>` or `IB,<token>` to complete authorization.

After authorization is already complete, `PIN:<pin>` is verification-only. A matching PIN returns `ACK:PIN`; a bad PIN returns `ERR:PIN`; neither result changes the established authorization state.

When Require PIN is off or ineffective because CV17 is blank, any `PIN:<pin>` command is accepted with `ACK:PIN` and does not change connection eligibility.

`PIN:<pin>` is allowed before authorization specifically so it can participate in the handshake. PIN-bearing command text is filtered from firmware diagnostic command logs.

---

## Send Connection Token

Primary connection:

```text
I,<token>
```

Backup WebSocket connection:

```text
IB,<token>
```

When Require PIN is off, or after the PIN factor has already passed, a valid token returns:

```text
I:CONNECTED
```

When Require PIN is on and the client sends `I,<token>` or `IB,<token>` before a valid `PIN:<pin>`, firmware returns:

```text
ERR:PIN
```

The identity factor is not retained; after a correct `PIN:<pin>`, the identity transaction must be sent again.

Other identity failures return:

```text
ERR:ConnFailed
```

Notes:

* `I,<token>` authorizes a normal control connection.
* `IB,<token>` authorizes and marks the current socket connection as a backup connection.
* Only one backup socket connection is allowed.
* When Require PIN is effective, PIN validation must occur before the identity transaction.
* If authorization already succeeded earlier in the boot session, a valid identity command can still return `I:CONNECTED`.

---

## Verify Authorization State

```text
I?
```

Responses:

```text
ACK:Connected
```

or:

```text
ERR:ConnFailed
```

---

# Shared Runtime Commands

These commands are part of the shared PMT firmware foundation.

## Firmware Version

Semantic version only:

```text
V
```

Example response:

```text
ACK:V3.4.1
```

Full firmware build identifier:

```text
VV
```

Both `V` and `VV` are shared commands for Throttle, Module, and Turbine firmware and are ACK-wrapped. `VV` is useful when two firmware builds share the same semantic version but need to be distinguished by their full build identifiers.

## NVS Configuration Revision

Firmware 3.6.2 adds a shared persistent configuration-revision query:

```text
NVS?
```

Successful response:

```text
A:NVS=<revision>
```

Example:

```text
A:NVS=315
```

`NVS?` is shared by Throttle, Module, and Turbine firmware. The value is an unsigned 32-bit revision stored in the ESP32 NVS configuration namespace. A fresh or factory-reset namespace reports `0`.

The revision advances when a tracked CV-backed value actually changes in NVS. Rewriting the same stored value does not advance it. `CV8` and `CV14` are explicitly excluded. `CV8=8` clears the saved configuration namespace, so after the reset and reboot `NVS?` reports `0`. `CV14` changes do not advance the revision.

The counter is for CV configuration synchronization only. SD-card writes, script recording/playback files, audio files, debug logs, and other SD activity do not affect it.

## PX/1 Bulk-Transfer Capability

The existing text protocol is also used to discover whether the firmware supports the separate PX/1 binary bulk-transfer data plane:

```text
XFER?
```

Successful response:

```text
A:XFER=1
```

`XFER?` is a text command. The bulk transfer itself is **not** carried as ordinary text commands:

* BLE uses the dedicated PX bulk RX/TX characteristics.
* WebSocket uses binary frames rather than the normal text-command path.
* PX/1 uses transfer IDs, byte offsets, frame integrity checks, whole-resource CRC32 validation, ACK/retry, resume, and transport rebind/failover semantics.

Current PX/1 script resources are:

| Resource | Value | Access | Contents |
|---|---:|---|---|
| `Script` | `1` | Read / Write | Reads return the saved bytes of `/scripts/<name>.pmt`. Writes are validated and may be normalized before the file is committed; see the note below. |
| `ScriptList` | `2` | Read only | Snapshot of saved logical script names, UTF-8, one name per line, without `.pmt` |
| `CvValue` | `3` | Read / Write | UTF-8 CV value bytes. The PX header `value` field identifies the CV number. |
| `WifiInfo` | `4` | Diagnostic push | Versioned UTF-8 JSON returned by `WIFI?`. Data-frame `value` is the byte offset; Complete-frame `value` is the total JSON byte length. |
| `LogFile` | `5` | Read only | Newest numbered SD debug log returned by `D00*`. Data-frame `value` is the zero-based file byte offset; Complete-frame `value` is the total file byte length. |

Ordinary script-name discovery is also available on PMT rev368+; see [Script List Discovery](#script-list-discovery). PME does not carry PX/1 script-file transfers.

For PX/1 `Script` writes on supported ESP32-S3 PoorMansThrottle firmware, the incoming transfer is validated first. If the saved script is a non-throttle script that would reach end-of-file with a locally started `AC`, `ACR`, or audio-backed `FX` resource still active, and the script does not already end with a positive `PAUSE`, firmware appends `PAUSE 1000` before committing the file. `PAUSE 0` does not count as a positive trailing pause. A later PX read returns the normalized saved bytes, which can therefore differ from the bytes originally uploaded even though the upload CRC was valid.

An empty script directory returns a valid zero-byte `ScriptList`. The list is a snapshot for the lifetime of the transfer so its announced length and CRC remain stable. Directory enumeration order is not defined; clients may sort the returned names for display.

Starting with firmware **3.4.1**, `CvValue` is also used by the CV bulk-value protocol. The normal text command channel is used to open and complete the transaction, while the actual CV value is carried by PX/1.

---

## Wi-Fi Network Scan Diagnostic

Firmware **3.4.4** adds the shared `WIFI?` command:

```text
WIFI?
```

The command scans for nearby Wi-Fi networks and returns a versioned JSON diagnostic payload through PX/1 resource `WifiInfo` (`4`). It does **not** expose the saved Wi-Fi password.

The command is transport-affine:

* when issued over BLE, the `WifiInfo` PX Data and Complete frames return over BLE;
* when issued over WebSocket, the PX frames return only to the WebSocket client that issued the command;
* an active transfer is not moved from one transport to another mid-transfer.

The firmware first sends a text acceptance line:

```text
A:WIFI=*
```

It then performs the scan. On successful collection, firmware sends one or more `WifiInfo` Data frames followed by a `WifiInfo` Complete frame and then a final:

```text
A:WIFI=*
```

For `WifiInfo` Data frames, the PX header `value` is the zero-based byte offset of that frame's payload. For the Complete frame, `value` is the total UTF-8 JSON byte count.

A client may hide the transport-level acceptance/completion lines and expose the assembled result as one logical line:

```text
A:WIFI={...json...}
```

### Wi-Fi state behavior

`WIFI?` is intended to work even when normal Wi-Fi/WebSocket service is disabled.

* If Wi-Fi is already running, the scan uses the existing Wi-Fi subsystem and leaves it running.
* If Wi-Fi is normally off and the firmware memory guard has **not** prohibited Wi-Fi, the command temporarily starts only the Wi-Fi station resources needed for scanning, performs the scan, then shuts those temporary resources back down.
* The command does not change the persisted `CV10` Wi-Fi-enable setting.
* If the startup/resource memory guard has prohibited Wi-Fi operation, the command fails instead of overriding that safety decision.

Memory-guard rejection:

```text
ERR:WIFI=MEMORY
```

Other diagnostic failures use the `ERR:WIFI=<reason>` form.

### JSON payload

The current version-1 payload contains:

* `version`
* `elapsedMs`
* `scanPasses`
* `timedOut`
* `configured` — enabled state, saved SSID, and SSID hex representation
* `station` — connection status/code, IP, RSSI, and channel
* `configuredNetwork` — whether the configured SSID was found, match count, strongest RSSI, channel, and authentication
* `scan` — success/error, count, dropped observations, and the discovered-network list

Each discovered network includes its SSID, SSID hex representation, BSSID, strongest RSSI, channel, authentication type/code, hidden flag, and observation count. Multiple BSSIDs may legitimately advertise the same SSID.

The application may present a simplified SSID picker by hiding blank/hidden entries and combining duplicate visible SSIDs while retaining the strongest observation for display.

---

## ESP-NOW Device Address

```text
MAC?
```

Returns the compact ESP-NOW routing address for the current device:

```text
A:MAC=0FLJHFC3HO
```

The address is a fixed-width **10-character Base36** representation of the device's 48-bit Wi-Fi station MAC. Letters are uppercase in firmware replies. The PMT app stores this compact address for known devices so it can build Relay Command actions.

## Relay a PMT Command Over ESP-NOW

```text
RY=<10-character-mac><command>
```

There is **no separator** between the 10-character MAC and the remote PMT command.

Example:

```text
RY=0FSHTJPG90FX3=1
```

This asks the local PMT device to transmit `FX3=1` to the device whose compact ESP-NOW address is `0FSHTJPG90`.

Behavior:

* `CV16=1` must allow ESP-NOW operation on the sending device.
* The destination field is exactly 10 Base36 characters.
* The trimmed remainder of the line is the PMT command sent to the remote device (1–250 bytes).
* If ESP-NOW is disabled, the sender returns `ERR:CV16=0`.
* The sender returns `ACK:RY=...` only when the ESP-NOW transmission reports success; otherwise it returns `ERR`.
* The relay sender does **not** receive the remote command's normal command reply over ESP-NOW. An `ACK:RY=...` confirms the ESP-NOW send operation, not a second application-level ACK from the remote command.
* From rev362, during active recording, an externally submitted relay is captured once when accepted by the ESP-NOW send queue. Rejected/malformed/disabled/busy submissions, internally generated commands and playback are not captured. Recording is not a confirmation of eventual radio delivery or remote execution.
* The remote payload is processed as an ordinary PMT command on the destination device.
* ESP-NOW can operate without joining a Wi-Fi router. When normal Wi-Fi is disabled, firmware can keep only the minimum station-radio resources required by ESP-NOW.

Example session:

```text
MAC?
A:MAC=0FLJHFE3HO

RY=0FSHTJPG90FX3=1
ACK:RY=0FSHTJPG90FX3=1
```

## Connection Status

```text
C?
```

Example response:

```text
CONN B1 S0 W1
```

Fields:

| Field | Meaning |
|---|---|
| `B` | BLE connected |
| `S` | At least one tracked WebSocket client connected |
| `W` | Wi-Fi connected |

This is a raw response.

---

## IP Address Query

```text
IP?
```

Example response:

```text
IP:192.168.1.50
```

The default WebSocket endpoint is then:

```text
ws://192.168.1.50:81
```

`CV10` controls Wi-Fi enablement and `CV13` configures the WebSocket port. See `appendix_Configuration_Variables.md` for configuration details.

---

## FTP SD Maintenance

Firmware **4.0.13** adds a temporary FTP maintenance runtime to the **PoorMansThrottle firmware**. It is available in both Throttle and Controller operating modes of that firmware.

The FTP maintenance commands are accepted only over the **basic BLE command transport**. They are deliberately not accepted over WebSocket or other command transports.

### Query FTP maintenance state

```text
FTP?
```

Normal response:

```text
FTP:OFF
```

While the maintenance transition is in progress:

```text
FTP:ENTERING
```

When FTP maintenance is active and Wi-Fi is available:

```text
FTP:ON IP=<ip-address> PORT=21 ACCESS=ANONYMOUS
```

Example:

```text
FTP:ON IP=192.168.71.200 PORT=21 ACCESS=ANONYMOUS
```

If maintenance remains latched but Wi-Fi is unavailable:

```text
FTP:ON WIFI=DISCONNECTED
```

During the reboot-exit state:

```text
FTP:REBOOT
```

### Enter FTP maintenance

```text
FTP1
```

`FTP1` first performs preflight checks. Before the maintenance latch is set, failures leave normal operation intact.

Preflight failures include:

```text
ERR:FTP:NO_WIFI
ERR:FTP:NO_IP
ERR:FTP:NO_SD
ERR:FTP:BUSY
```

After preflight succeeds, the firmware enters a one-way maintenance transition for the current boot. On a throttle, the locomotive is stopped and active functions are forced off. The firmware then shuts down normal SD-card users and non-required services, including PMTPlayer audio, scripts, SD logging/log transfer, bulk BLE transfer, ESP-NOW, and the WebSocket command service. Basic BLE, Wi-Fi, the PMT-managed SD filesystem, and FTP remain available.

If a failure occurs **after** the maintenance latch has been set, the firmware stays in the safe maintenance state and reports that a reboot is required. Examples include:

```text
ERR:FTP:NO_SD REBOOT_REQUIRED
ERR:FTP:NO_WIFI REBOOT_REQUIRED
ERR:FTP:MEMORY REBOOT_REQUIRED
ERR:FTP:START REBOOT_REQUIRED
```

On successful startup, the firmware returns an FTP status line containing the assigned IP address and control port. FTP authentication is standard **anonymous FTP**.

> **Firmware 4.0.13 response-label note:** the initial successful `FTP1` reply currently ends with `USER=PMT`, while `FTP?` correctly reports `ACCESS=ANONYMOUS` and the FTP server accepts anonymous login. The `USER=PMT` text is a status-label inconsistency in the current firmware; it is not an authentication requirement.

Current initial success example:

```text
FTP:ON IP=192.168.71.200 PORT=21 USER=PMT
```

Authoritative session status from `FTP?`:

```text
FTP:ON IP=192.168.71.200 PORT=21 ACCESS=ANONYMOUS
```

### Exit FTP maintenance and reboot

```text
FTP0
```

When FTP maintenance is active, the response is:

```text
ACK:FTP0 REBOOT
```

The firmware stops FTP, closes its FTP-owned file activity, waits briefly for the BLE reply to be transmitted, and then calls `ESP.restart()`.

If FTP maintenance is already off:

```text
FTP:OFF
```

Normal operation is not rebuilt in-place. Reboot is the supported transition back to the normal runtime.

### Command lockout while FTP is active

Once FTP maintenance is latched, normal commands are blocked for the rest of the boot.

The normal script-status query is intentionally allowed as a read-only maintenance indicator:

```text
SS?
```

Response while FTP maintenance is active:

```text
A:SS=FTP
```

Other blocked commands return:

```text
ERR:CMD:FTP_MAINT_ACTIVE
```

The FTP maintenance commands themselves remain available over BLE:

```text
FTP?
FTP0
FTP1
```

If one of these commands arrives over a non-BLE command transport:

```text
ERR:FTP:BLE_REQUIRED
```

### FTP network behavior

The FTP control connection uses TCP port **21** and passive-mode data connections. The server exposes the PMT-managed SD filesystem and uses anonymous login.

FTP maintenance requires:

* Wi-Fi already connected;
* a valid local IP address;
* an active PMT SD filesystem/card;
* sufficient free runtime memory.

If Wi-Fi is lost after FTP maintenance has started, the firmware remains latched in maintenance mode. It does **not** resume normal throttle/controller operation.

The DFPlayer Mini's separate microSD card is **not** part of the PMT filesystem and is not exposed by FTP.

---

## Current Time Query

```text
T?
```

Successful response:

```text
T:<unix-time>
```

Example:

```text
T:1720000000
```

If time has not been established:

```text
ERR:No NTP
```

Notes:

* `T?` returns the firmware's current system-clock epoch.
* When firmware establishes its clock, it applies the configured `CV14` offset to the UTC source epoch. Therefore the returned epoch represents the **CV14-adjusted firmware clock**, not an untouched raw UTC source value.

---

## Boot Runtime Query

**Availability:** Shared, non-throttle; firmware 5.0.0 revision 361+. Send:

```text
RT
A:RT=00:02:31:45
```

The reply is `A:RT=DD:HH:MM:SS`: elapsed time since the current boot, with at least two digits for days (days can exceed 99). It is monotonic, independent of the wall clock, CV14 and reconnection, and resets on reboot. It is recordable and can be queried during playback. A saved `RT` line is executed during firmware playback; that playback suppresses individual command replies. App-side scripts can send RT as an ordinary device query.

---

## Manual Time Set

```text
T=<unix-time>
```

Example:

```text
T=1720000000
```

Successful response:

```text
T:<unix-time>
```

Invalid values return:

```text
ERR:T=<value>
```

Notes:

* The supplied value must be a positive Unix timestamp.
* The firmware accepts values up to `2147483647`.
* Firmware treats the supplied timestamp as the UTC source value, applies the configured `CV14` offset, then establishes the firmware system clock.
* Changing `CV14` while time is established shifts the firmware clock by the offset difference.
* Schedule boundaries are evaluated against this CV14-adjusted firmware clock.

---

## Debug Logging

### Persistent debug enable

```text
D1
```

Response:

```text
ACK:D1
```

Behavior:

* Enables debug event generation.
* Persists the debug startup override.
* Debug remains enabled across reboot until `D0`, `D00`, or `D00*` clears the override.

### Debug with SD logging request

```text
D2
```

Response:

```text
ACK:D2
```

Behavior:

* Enables debug event generation.
* Requests SD-backed debug logging.
* The ACK is sent before the firmware waits for the SD log file to become writable/open.
* If SD logging becomes operational, the firmware persists the SD-log startup override.
* A normal intentional software restart, including the restart requested by `CV8=0`, preserves that persisted D2 startup behavior. The next boot opens the next numbered normal log file.
* Panic and watchdog reset recovery clear the persisted SD-log startup override so a fault-reset loop does not automatically keep restarting SD logging.
* If SD logging cannot be activated, debug event generation remains enabled and the command can operate as serial-debug-only.
* Runtime resource policy can prevent SD logging on hardware/configurations where the logging path is not allowed.
* `D0`, `D00`, and `D00*` disable logging and clear the persistent debug/logging overrides.

Normal numbered SD debug logs are stored as:

```text
/logs/<n>Log.txt
```

The logger selects the next positive integer when it opens a new normal log.

### Disable debug/logging

```text
D0
```

Response:

```text
ACK:D0
```

Behavior:

* Clears the persistent debug startup override.
* Disables SD logging and clears its persisted startup behavior.
* When SD logging is active, drains accepted queued log bytes, writes any pending overflow marker, flushes the file, and closes it before logging is disabled.
* Disables debug event generation.

### Retrieve newest SD log through the terminal text channel

Firmware 3.6.3 adds the terminal-compatible newest-log command:

```text
D00
```

`D00` requires the normal identity/authorization handshake. It is intended to let a terminal use a new firmware log-retrieval feature without requiring dedicated PX `LogFile` support in the client.

Behavior:

1. Firmware performs the same internal D0 shutdown sequence: clear the persisted debug/logging overrides, stop new SD-log enqueues, drain accepted queued/task-local bytes and any pending overflow marker, flush, and close the current log.
2. Firmware selects the highest numbered normal file matching `/logs/<n>Log.txt`. `/logs/SdLogEmergency.txt` is not selected.
3. Firmware opens that file read-only and sends:

```text
A:D00=BEGIN,<bytes>
```

4. The exact file bytes are streamed directly from SD using bounded memory. The file is never loaded wholesale into RAM.
5. Firmware calculates CRC32 incrementally while reading the file.
6. If the file does not already end with a newline, firmware inserts a separator newline before the footer. That separator is not part of `<bytes>` or the CRC32.
7. Firmware sends:

```text
A:D00=END,<bytes>,<crc32>
```

`<crc32>` is eight uppercase hexadecimal digits and covers the exact file bytes.

For BLE terminal streaming, firmware uses the negotiated notification payload size and a **25 ms minimum spacing** between text notifications. WebSocket terminal reads are capped at 512 bytes. The transfer buffer is bounded; log size does not determine RAM use.

After the complete text stream and `A:D00=END...` marker have been handed to the active transport, firmware deletes the source log. Plain `D00` does **not** have receiver acknowledgements, so successful local transport handoff does not prove that every BLE notification was received by the terminal.

Because `D00` uses the ordinary text channel, other text responses can interleave with the log stream. For a clean capture, do not send additional commands until `A:D00=END...` is received. The byte count and CRC32 footer can be used to detect an incomplete/corrupted capture.

Typical failures are reported as `ERR:D00=<code>`, including conditions such as `BUSY`, `TRANSPORT`, `FLUSH`, `SD`, `NOLOG`, `OPEN`, `READ`, `TIMEOUT`, `TRANSFER`, or `DELETE`.

### Retrieve newest SD log through PX/1

For clients that implement PX resource `LogFile` (`5`), use:

```text
D00*
```

`D00*` requires the normal identity/authorization handshake.

Behavior:

1. Firmware sends an initial text marker:

```text
A:D00=*
```

2. Firmware performs the same internal D0 drain/flush/close sequence and selects the newest numbered normal log.
3. The log is streamed through PX/1 `LogFile` (`5`) `Data` frames. `Data.value` is the zero-based file byte offset.
4. BLE PX chunks are 192 bytes; WebSocket PX chunks are capped at 512 bytes. Only one chunk buffer is retained for retry.
5. The receiver acknowledges each accepted contiguous chunk with `Ack.value = next expected byte offset`. Missing acknowledgements cause firmware to retry the current chunk.
6. After all bytes are acknowledged, firmware sends `Complete` with `value = total file bytes`.
7. The receiver returns `CompleteAck` with the same total length.
8. Only after `CompleteAck` does firmware delete the source log and send the second/final:

```text
A:D00=*
```

If a PX transfer times out, disconnects, aborts, fails to read, or never receives the required `CompleteAck`, the source log is retained.

A client that does not implement PX `LogFile` resource `5` should use plain `D00`; without the required PX acknowledgements, `D00*` will time out.

`D0`, `D1`, and `D2` are available before authorization. `D00` and `D00*` require authorization.

---

## Async State Notify Control

Enable async state notifications:

```text
A1
```

Disable async state notifications:

```text
A0
```

Responses:

```text
ACK:A1
ACK:A0
```

Notes:

* `A1` / `A0` control normal `A:` state-notification publishing.
* OTA progress lines (`A:OTA 0`, `A:OTA 10`, ... `A:OTA 100`) are not controlled by `A1` / `A0`.
* INA219 telemetry lines such as `TV:`, `TI:`, `TP:`, and `TF:` are not controlled by `A1` / `A0`.

---

## Grace Shutdown Runtime Override

Enable grace shutdown when the configured grace duration is non-zero:

```text
G1
```

Disable grace shutdown:

```text
G0
```

Responses:

```text
ACK:G1
ACK:G0
```

Notes:

* This is runtime-only.
* On Throttle firmware, reboot derives grace-shutdown availability from CV49: `0` leaves it disabled; a non-zero value allows it to be enabled.
* `G1` enables grace shutdown only when the configured grace duration is non-zero. On Throttle firmware, `CV49=0` wins: `G1` is acknowledged but grace remains disabled.
* `CV50` is the global **Disable Grace While Automation Runs** setting. `CV50=1` is the default.
* While `CV50=1` and any firmware automation/script is actively running, grace shutdown is suppressed. This condition overrides the other grace deciders for the duration of automation playback.
* If automation starts while a grace countdown is already active, the active grace countdown is cancelled/suppressed by the existing grace-suppression path.
* While automation remains active, grace expiry cannot proceed. The automation is not stopped by grace because grace is being held off.
* As soon as automation is no longer running, CV50 becomes irrelevant and normal grace decisions resume.
* `CV50=0` disables this automation-specific protection and allows the normal grace rules to apply while a script is running.
* In Throttle mode, `CV49` sets the control-loss grace duration. Its default is `15000 ms`; `CV49=0` disables control-loss grace shutdown.
* `G0` disables grace shutdown and clears any active grace countdown. It does **not** stop an active script.
* These commands are shared across supported firmware images, but the visible shutdown effect depends on the device's disconnect behavior.

---

## Persist-Only CV Staging

These commands control a runtime-only CV staging mode. They require authorization.

### Query staging mode

```text
PS?
```

Response:

```text
A:PS=0
```

or:

```text
A:PS=1
```

### Enable persist-only staging

```text
PS1
```

Response:

```text
ACK:PS1
```

Behavior:

* Valid CV writes are applied to persisted configuration without applying their normal live runtime side effects.
* Staged values require a reboot before they become the active runtime configuration.
* The staging mode itself is runtime-only and is not persisted.

### Leave persist-only staging

```text
PS0
```

Response:

```text
ACK:PS0
```

Behavior:

* Leaves persist-only staging mode.
* Values already staged still require a reboot before they take effect.
* After staged writes exist, the firmware continues tracking the pending-reboot condition.

Important exception:

* `CV8` is a hardware-control CV rather than ordinary persisted configuration. Its restart/factory-reset behavior is not suppressed or staged by `PS1`.

---

# Shared Script Recording / Playback / Timing Adjustment

Firmware 3.3 adds a shared SD-backed script service for recording eligible control commands with timing, playing saved scripts once or repeatedly, checking script state, stopping playback, deleting saved scripts, and adjusting a script's total pause time.

The management commands are shared across PMT firmware images unless a command is explicitly marked device-specific. Actual recordable control commands remain device-specific. Named script stop (`SP0=<name>`) and concurrent non-throttle playback are supported on ESP32-S3 PoorMansThrottle; named stop and the revised concurrency command gating require firmware 5.0.0 revision 356 or later. Classic retains its single-script behavior.

## Storage and File Naming

Firmware scripts are stored as:

```text
/scripts/<name>.pmt
```

Name rules:

* The base name is limited to **16 characters**.
* Allowed characters are lowercase `a-z`, digits `0-9`, underscore `_`, and hyphen `-`.
* Input is normalized to lowercase.
* An optional `.pmt` suffix may be supplied in the command; firmware removes it before building the stored path.
* Saving a recording to an existing name overwrites that script.
* The `/scripts` directory is created when required for recording.
* Script files are limited to **32 KiB**.

Operations that read or write script files require an active PMT SD filesystem. If storage is unavailable, those commands return `ERR:SD`. Stopping an already-loaded script does not require rereading its file.

## Script List Discovery

Starting with PMT firmware **5.0.0 revision 368**, the ordinary text protocol supports saved script-name discovery on Classic and S3, including connections through PME. The app uses this path for the PME script player; direct BLE and WebSocket retain PX/1 `ScriptList`. This does not enable PX/1 file reads/writes or the Automation Scripts Configuration section over PME.

```text
SL?
SL?=<offset>
A:SL=<next offset>:<comma-separated names>
```

`SL?` starts at zero. A continuation uses the zero-based script index returned by the preceding response, not a byte offset. `-1` means the list is complete. Each response is limited to 1,024 bytes; names are not split across pages and omit the `.pmt` suffix. Request one page at a time and keep the script directory unchanged throughout enumeration. These are management commands, not recordable script instructions.

Single page: `SL?` → `A:SL=-1:christmas,music,locstart`. Empty directory: `SL?` → `A:SL=-1:`.

Illustrative pagination (actual page size depends on response length):

```text
SL?
A:SL=3:christmas,music,locstart
SL?=3
A:SL=6:station,horn,bell
SL?=6
A:SL=-1:shuttle,test
```

## Firmware Prompt Query and Acknowledgment

**Firmware-script only:** `PROMPT` and `PROMPT <text>` may execute only inside a running firmware script. Sending either as an ordinary command returns `ERR:NO SCRIPT`. The directive is not an ordinary command; the following ordinary management commands query and acknowledge its pending occurrence over direct BLE, WebSocket or PME. They are not recordable script-body commands.

| Request | Response / behavior |
|---|---|
| `PQ?` | `A:PQ=NONE` if no prompt is pending; otherwise `A:PQ=<id>,<name>,<hex>` for the oldest pending prompt. |
| `PQ?=<id>` | `A:PQ=SAME,<id>` if the oldest pending occurrence matches; otherwise the full current prompt or `A:PQ=NONE`. Invalid ID: `ERR:PQ=ID`. |
| `PQK=<id>` | `ACK:PQK=<id>` when the matching active occurrence is acknowledged; `ERR:PQK=<id>` if it is no longer pending; `ERR:PQK=ID` for invalid ID or non-external origin. |

The occurrence ID is exactly 16 case-sensitive base64url characters (`A-Z`, `a-z`, `0-9`, `-`, `_`); treat it as opaque. The script name is the normalized base name. Prompt text is UTF-8 encoded as uppercase hexadecimal, up to 160 original bytes (320 hex characters); blank text produces an empty final field. A query can return `ERR:PQ=MEMORY` if response allocation fails.

Example (illustrative ID):

```text
PQ?
A:PQ=AAAAAAAAAAAAAAAB,station,4F4B
PQ?=AAAAAAAAAAAAAAAB
A:PQ=SAME,AAAAAAAAAAAAAAAB
PQK=AAAAAAAAAAAAAAAB
ACK:PQK=AAAAAAAAAAAAAAAB
PQ?
A:PQ=NONE
```

Here `4F4B` decodes to `OK`. The app displays the prompt and acknowledges only after the operator presses OK. A disconnected app can query again after reconnecting; the wait belongs to the firmware script, not the connection. With concurrent S3 scripts, each pending occurrence is independent; query again after acknowledgment to discover the next pending prompt. Acknowledgment resumes only the matching script. Do not reuse an old ID for a later occurrence.

## Start Recording

```text
SR
```

Successful response:

```text
ACK:SR
```

Behavior:

* Recording is observational: eligible external control commands still execute normally while they are being recorded.
* Internally scheduled commands are not recorded.
* Playback-generated commands are not re-recorded.
* The first recorded control command is written immediately; firmware does **not** add a leading pause from `SR` to that first command.
* Between recorded control commands, firmware inserts `PAUSE <milliseconds>` using the elapsed time between those commands.
* If recording is already active, a stopped recording is pending save (`SAVE`), or playback is running, `SR` returns `ERR:BUSY`.
* Starting recording requires active SD storage so the `/scripts` directory can be verified or created.

## Stop Recording and Wait for a Name

```text
SR0
```

Successful response:

```text
ACK:SR0
```

Behavior:

* `SR0` immediately stops an active recording.
* If at least one control command was recorded, firmware measures the elapsed time from the **last recorded control command to `SR0`** and appends that as the final `PAUSE`.
* The completed recording remains in memory and is not yet written to SD.
* Script status changes to `A:SS=SAVE`.
* While `SAVE` is active, starting another recording or playback, deleting a script, and other conflicting script operations return `ERR:BUSY`.
* If no recording is active, `SR0` returns `ERR:STATE`.
* If the recording exceeded the 32 KiB in-memory limit, stopping returns `ERR:FULL` and the failed recording is discarded.

## Save the Recording

```text
SR=<name>
```

Example:

```text
SR=yard1
```

Successful response:

```text
ACK:SR
```

Behavior:

* In the normal app workflow, `SR=<name>` is sent while status is `SAVE` and writes the pending recording as `/scripts/<name>.pmt`.
* The time spent choosing or typing the name after `SR0` is **not** added to the script. The final recorded pause was already captured when `SR0` stopped recording.
* For backward compatibility, `SR=<name>` may also be sent directly while recording. In that case it stops the recording, measures the trailing pause at the `SR=<name>` command, and saves immediately.
* `SR=<name>` itself is not written into the script.
* If no eligible control commands were captured, an empty script file can be saved; attempting to play that file returns `ERR:EMPTY`.
* If neither recording nor `SAVE` is active, `SR=<name>` returns `ERR:STATE`.
* If saving fails while status is `SAVE`, the pending recording remains available so the save can be retried or discarded.

## Discard a Pending Recording

```text
SRX
```

Successful response:

```text
ACK:SRX
```

Behavior:

* `SRX` is valid only while `SS?` reports `A:SS=SAVE`.
* It discards the unsaved recording buffer and returns script state to `IDLE`.
* It does not create or overwrite a `.pmt` file.
* If no pending recording exists, `SRX` returns `ERR:STATE`.

Example recording using the current stop-then-name workflow:

```text
SR
F40
PAUSE 9910
FX4=1
PAUSE 1110
FX4=0
PAUSE 90
B
...wait 10 seconds...
SR0
SR=yard1
```

The final pause after `B` is captured at `SR0`; the time spent entering `yard1` is not part of the script.

## Play Once

```text
SP1=<name>
```

Successful response:

```text
ACK:SP1
```

Behavior:

* Loads and validates the script from SD.
* Initially runs the script once, unless an executed script-local `REPEAT` directive overrides the launch policy.
* The file is loaded into memory and closed before playback begins.
* Playback is non-blocking; `PAUSE` delays are serviced from the normal firmware loop.
* On supported ESP32-S3 PoorMansThrottle firmware, when a non-throttle script reaches normal end-of-file, firmware stops the active audio/effect resources owned by that script before releasing the playback instance. This matches the owned-resource cleanup used when that non-throttle script is explicitly stopped.

## Repeat Playback

```text
SPR=<name>
```

Successful response:

```text
ACK:SPR
```

Behavior:

* Loads and validates the script from SD.
* Initially repeats from the beginning after the final line completes; a script-local `REPEAT` directive may override this policy.
* A trailing `PAUSE` recorded when the recording is stopped (`SR0`, or direct `SR=<name>`) is honored before the next repetition begins.
* The single-script/throttle playback lane uses an absolute logical timeline. Normal command-processing time or loop jitter does not shift later pause deadlines, so small lateness does not accumulate as repeat-cycle drift. At a repeat boundary this lane rewinds the script content without resetting its logical timeline to the current time.
* S3 non-throttle playback instances maintain independent pause deadlines; each positive pause is scheduled from its execution time.

## Adjust Script Timing

The `SA` (**Script Adjust**) command changes the script's total pause time, saves the adjusted script automatically, and preserves the order of non-pause commands.

Named-script forms:

```text
SA=<name>,-<milliseconds>
SA=<name>,+<milliseconds>
```

Examples:

```text
SA=yard1,-1000
SA=yard1,+500
```

Current-playback forms:

```text
SA=-<milliseconds>
SA=+<milliseconds>
```

Successful response:

```text
ACK:SA
```

Meaning:

* A **negative** adjustment shortens the script by reducing its total `PAUSE` time.
* A **positive** adjustment lengthens the script by increasing its total `PAUSE` time.
* The adjustment must include an explicit `+` or `-` sign.
* The magnitude must be from **1 through 2147483647 ms**. Zero, an omitted sign, invalid decimal text, or a larger magnitude returns `ERR:VALUE`.
* `SA=<name>,...` adjusts the named saved script.
* `SA=...` without a name targets the active single-script/throttle playback lane. If that lane is idle (including when only non-throttle scripts are running on S3), it returns `ERR:STATE`.
* On S3, a named adjustment cannot target a running non-throttle script. While throttle playback is active, a named adjustment must target that throttle script; otherwise it returns `ERR:BUSY`. Single-script firmware retains its existing active-script checks.

Pause normalization:

* Firmware calculates the script's existing total pause time and redistributes the new target pause total **proportionally across the existing positive `PAUSE` positions**.
* Existing `PAUSE 0` positions remain zero while positive pause time still exists elsewhere.
* If a reduction is equal to or greater than the script's total pause time, every existing pause position is written as **`PAUSE 0`**. The pause lines are deliberately retained rather than removed.
* Retaining `PAUSE 0` positions allows a later positive adjustment to restore time at those same positions.
* When every existing pause position is `PAUSE 0`, a positive adjustment is distributed as evenly as possible across those saved pause positions.
* If the script has no `PAUSE` lines at all, a positive adjustment adds the requested time as a trailing pause. A negative adjustment leaves the timing unchanged.
* If an adjusted pause must exceed the maximum single parsed pause value, firmware splits it into multiple valid `PAUSE` lines.
* The adjusted file must remain within the existing **32 KiB** script limit.
* Scripts containing an `EACH` or `EACH RANDOM` block or a standalone `RANDOM` directive cannot be timing-adjusted with `SA`. After the normal state and content checks, the firmware rejects the adjustment with `ERR:SIZE`; edit the saved script manually instead.
* A resolved audio-length pause (`PAUSE AL<track>[+/-<ms>]`) in an otherwise adjustable script is treated as a delay in milliseconds and may be rewritten as a fixed numeric `PAUSE` when the adjusted file is saved.

Saving and active playback:

* The adjusted script is committed to SD automatically using the firmware's protected temporary/backup replacement path.
* If the script is not running, the saved file changes immediately.
* If the script is currently running **once**, the current pass continues unchanged; the saved adjustment is used the next time that script starts.
* If the script is currently **repeating**, the current cycle continues unchanged. The adjusted content is swapped in at the **next repeat boundary**.
* Adjusting a script does not stop active playback.

Example:

```text
F20
PAUSE 1000
FX4=1
PAUSE 3000
FX4=0
```

After:

```text
SA=<name>,-5000
```

the pause positions remain present as:

```text
F20
PAUSE 0
FX4=1
PAUSE 0
FX4=0
```

A later:

```text
SA=<name>,+1000
```

restores the available delay across those retained positions.

## Stop Playback

### Stop all active scripts

```text
SP0
```

On ESP32-S3 PoorMansThrottle this stops every active throttle and non-throttle playback instance. On firmware with single-script playback it stops the active script. It is a script-stop command, not a locomotive motion-stop command.

Successful response:

```text
ACK:SP0
```

If no script is running:

```text
ERR:STATE
```

### Stop a named script

**Availability:** ESP32-S3 PoorMansThrottle, firmware 5.0.0 revision 356 or later (not Classic).

```text
SP0=<name>
```

Example:

```text
SP0=christmas
ACK:SP0
```

This stops only the matching active script, whether throttle or non-throttle. All other active scripts continue. Names follow the normal script-name normalization rules (case-insensitive; optional `.pmt` suffix). The response is `ACK:SP0` on success, `ERR:NAME` for an invalid name, or `ERR:STATE` if that name is not currently running. `SP0=<name>` is a management command, not an executable line in a `.pmt` file.

Stopping a non-throttle script also stops active audio resources owned by that script, unless another active script owns the same resource. GPIO and ordinary physical FX commands are not privately owned by scripts: a script may intentionally change an output another script controls. Stopping playback does not automatically send a locomotive `S` or turn every GPIO off.

The special named-stop behavior of a configured FW Command output is described under [Function Output Commands](#function-output-commands). Standalone `SP0` remains a global script stop.

## Script Status

**Controller mode note:** In the current supplied `PoorMansThrottle` source, the Controller command gate rejects `SS?`. Throttle, Module, and Turbine behavior remains as documented below.

```text
SS?
```

Possible responses:

```text
A:SS=IDLE
A:SS=REC
A:SS=SAVE
A:SS=PLAY
A:SS=REPEAT
```

For a single active script, `A:SS=REPEAT` means another pass is currently permitted; the final finite pass reports `A:SS=PLAY`. On S3, two or more active playbacks return aggregate `A:SS=PLAY` even if all are repeating. This query does not identify individual active script names.

## Delete a Saved Script

```text
SD=<name>
```

Example:

```text
SD=yard1
```

Successful response:

```text
ACK:SD
```

Behavior:

* Deletes `/scripts/<name>.pmt`.
* The same name normalization and validation rules used by playback and recording are applied.
* Deletion is blocked while recording, pending save (`SAVE`), or playback is active and returns `ERR:BUSY`.
* A missing script returns `ERR:NOFILE`.
* A filesystem delete failure returns `ERR:DELETE`.

## Firmware `.pmt` Script Syntax

Firmware-resident `.pmt` scripts intentionally use a restricted command set:

```text
<recordable device control command>
PAUSE [<milliseconds>]
PAUSE AL<track>[+/-<milliseconds>]
REPEAT
REPEAT <n>
LIST [<integer>,<integer>,...]
RANDOM
<instructions with optional <ITEM> substitution>
EACH
  <script-body instructions with optional <ITEM> substitution>
END
EACH RANDOM
  <script-body instructions with optional <ITEM> substitution>
END
IF <boolean expression>
  <script-body instructions>
ELSE IF <boolean expression>
  <script-body instructions>
ELSE
  <script-body instructions>
END
```

Brackets in the PAUSE forms indicate an optional argument; the square brackets surrounding LIST entries are literal in the bracketed form. Firmware 5.0.3 rev383+ also accepts a nonempty list without brackets, e.g. `LIST 1,2,3`. The conditional forms are supported by the PoorMansThrottle image, which supplies the boolean-state adapter. The list and fixed-pause engine is shared across script-capable firmware images. Concurrent Throttle/Non-Throttle playback is specific to S3 PoorMansThrottle.

A bare:

```text
PAUSE
```

is also accepted and means 1000 ms.

The maximum single parsed pause value is `2147483647` ms. `PAUSE 0` is valid. Very long recorded intervals can be split across multiple `PAUSE` lines.

### Operator prompt directive

`PROMPT` or `PROMPT <text>` pauses the executing script until the operator acknowledges its occurrence in the app. Text may be empty (OK button only) or up to 160 UTF-8 bytes. Leading and trailing spaces/tabs are trimmed. The script remains waiting if the app disconnects; on reconnect the app can recover the pending prompt. Other concurrent S3 scripts can continue independently. **Firmware-script only:** Sending either form as an ordinary command returns `ERR:NO SCRIPT`. See [Firmware Prompt Query and Acknowledgment](#firmware-prompt-query-and-acknowledgment) for `PQ?`, `PQ?=<id>` and `PQK=<id>`.

### Script-local repeat override (firmware 5.0.0 rev361+)

| Saved instruction | Effect |
|---|---|
| `REPEAT n` | Allow n additional complete passes after the initial pass (e.g. `REPEAT 4` means five total passes). n is an unsigned decimal integer from 0 through 4294967295. |
| `REPEAT` | Repeat indefinitely until stopped or another executed directive overrides it. |
| `REPEAT 0` | Finish the current pass without starting another. |

The launch command `SP1=<name>` or `SPR=<name>` selects the initial policy. A literal `REPEAT` instruction overrides that policy for this playback instance only; it can turn Play Once into repeat or Repeat into one pass. The last executed directive wins. Finite budgets do not refill on subsequent passes. Fresh playback starts a fresh budget. The saved file, other concurrent scripts and default launch mode are not rewritten. The directive is non-throttle; the other commands determine the script classification.

For example, on a harmless mapped accessory:

```text
REPEAT 4
FX1=1
PAUSE 500
FX1=0
PAUSE 500
```

Both Play and Repeat launch modes run five full cycles. `REPEAT 0` does not stop the current pass, the locomotive, or another script.

These case-insensitive directives are interpreter-only, not recordable device commands. An authorized direct command that reaches the runtime handler returns `ERR:NO SCRIPT`, even if another script is running. Do not send them from Terminal, app-side scripts, FW Command or scheduled direct commands. Invalid static counts (negative, fractional, overflow or extra tokens) fail script validation with `ERR:SCRIPT`; an invalid dynamically substituted instruction stops the affected instance.

### Audio-length pauses

```text
PAUSE AL7
PAUSE AL7+500
PAUSE AL7-250
```

The track must be in the range `1..9999`; the active PMTPlayer audio backend must be able to resolve its duration (selected sound root, then alternate sound root). The optional signed millisecond adjustment adds or subtracts time. Subtraction is clamped to zero; an addition that exceeds `2147483647` ms is invalid. A missing/unresolvable track or invalid literal delay causes script validation to fail. If a dynamically substituted delay cannot be resolved during execution, playback of that instance stops. The pause is calculated from duration, not from an audio-completion signal.

### List iteration (firmware 5.0.0)

```text
LIST [5001,5002,5003]
EACH
  AC<ITEM>=1
  PAUSE AL<ITEM>
END
```

The example plays each track once in the listed order, pausing for its audio duration. For a randomized playlist with a temporary volume offset:

```text
LIST [5001,5002,5003]
EACH RANDOM
  AC<ITEM>=1;-25
  PAUSE AL<ITEM>
END
```

* `LIST` defines comma-separated integer text, allowing an optional leading sign, zero, leading zeros and duplicate entries. Empty `LIST []` is valid. Fractional/nonnumeric entries and trailing commas are invalid. A subsequent executed `LIST` replaces the current list and clears any standalone random selection, even if the values are identical; an active EACH traversal uses a snapshot.
* `EACH` visits each entry in list order; `EACH RANDOM` shuffles and visits each entry once (not random selection with replacement). Duplicate entries remain separate visits. Empty lists skip the loop body. An executing `EACH` must have loaded a list; defining it in a skipped conditional branch does not satisfy that requirement.
* `<ITEM>` is case-insensitive and may occur more than once in an instruction inside an `EACH` block or after an executed standalone `RANDOM`. Each occurrence is replaced with the current entry's text. The resolved instruction must conform to the same pause or recordable-control validation rules as its literal equivalent. For example, `FX<ITEM>=1`, `F<ITEM>`, `PAUSE <ITEM>` and `PAUSE AL<ITEM>` use the applicable command's usual range. Dynamic control templates that start with AC/ACR or FX remain Non-Throttle in S3 classification; other dynamic control templates are conservatively classified as Throttle.
* `END` closes the innermost open `IF` or `EACH` block. Nested `EACH` blocks are not supported. Where conditions are supported, `IF` blocks can be nested inside an `EACH` and vice versa; the combined maximum block depth is 16. `ELSE` and `ELSE IF` belong only to `IF` blocks.
* Each active playback instance owns its list, traversal order, item and conditional state. At a repeat boundary the state resets; a new `EACH RANDOM` traversal or standalone `RANDOM` selection uses a fresh shuffled order.
* Malformed static structure is rejected with `ERR:SCRIPT` at validation; a dynamically substituted invalid command or pause stops the affected playback instance. `SA` timing adjustment does not support scripts containing `EACH` or standalone `RANDOM`. The list data and script file are subject to the firmware's size and available-memory limits.
* Script directives are not ordinary transport commands and are not generated directly by the external-command recorder; write them in a saved `.pmt` file.

### Standalone RANDOM (firmware 5.0.3 rev383+)

```text
LIST 1,2,3,4,5
RANDOM
AC<ITEM>=1
PAUSE AL<ITEM>
RANDOM
AC<ITEM>=1
PAUSE AL<ITEM>
```

Each executed `RANDOM` selects exactly one entry from the current nonempty list. It does not start a loop and requires no `END`. The selected text remains available in `<ITEM>` across multiple instructions, including audio-length pauses, until the next executed `RANDOM` or `LIST`.

* Entries are drawn in a shuffled order without replacement. After every entry has been selected, the next call reshuffles the list and starts a new cycle. Duplicate entries remain separate selections, so identical values can occur when the list contains duplicates.
* Executing a new `LIST` discards the previous pool and selection, even if the values are identical. The next selection can therefore match the last selection from the old list. A value may also repeat across exhaustion/refill boundaries.
* Each script has its own selection state. A skipped `LIST` or `RANDOM` does not change it. A standalone `RANDOM` is not permitted inside an `EACH` block; use the loop's own `<ITEM>` there. When the loop ends, any previous standalone selection remains available unless an executed `LIST` reset it. The standalone pool and EACH traversal order are independent.
* A missing or empty list, arguments to `RANDOM`, and use of `<ITEM>` before selection are invalid. Where an executed branch does not establish a needed list or selection, the affected script stops rather than using stale data. Invalid static RANDOM usage reports `SCRIPT:<line>:RANDOM` in the PX/1 script-save error payload (ordinary playback rejection is `ERR:SCRIPT`).
* Standalone `RANDOM` is script-only (ordinary commands return `ERR:NO SCRIPT`) and is non-throttle. The resolved audio or control commands continue to use the standard validation and execution rules.

### Conditional branching

Firmware 4.0.18 introduced conditional branching on supported ESP32-S3 PoorMansThrottle firmware. In current 5.0.0 firmware, the PoorMansThrottle image supplies the boolean adapter for both Classic and S3. On S3, both Throttle and Non-Throttle `.pmt` scripts can use the same syntax:

```text
IF <boolean expression>
  ...
ELSE IF <boolean expression>
  ...
ELSE
  ...
END
```

`ELSE IF` and `ELSE` are optional. `IF` and `EACH` blocks share the maximum nesting depth of 16. The conditional keywords, boolean tokens, and boolean operators are case-insensitive.

Supported boolean tokens are:

| Token | Meaning |
|---|---|
| `FORWARD` | The last direction in which positive locomotive motion was actually applied is forward. This state remains forward while stopped and while a reverse request is pending but has not yet produced reverse motion. Before any direction has ever been applied after boot, `FORWARD` is true. |
| `REVERSE` | The last direction in which positive locomotive motion was actually applied is reverse. This state remains reverse while stopped and while a forward request is pending but has not yet produced forward motion. Before any direction has ever been applied after boot, `REVERSE` is false. |
| `NEUTRAL` | The locomotive Neutral latch is currently active. |
| `MOVING` | Applied throttle is greater than zero and the currently applied direction is forward or reverse. |

Supported boolean operators are `NOT`, `AND`, and `OR`, plus parentheses. Evaluation precedence is:

1. Parentheses
2. `NOT`
3. `AND`
4. `OR`

The expression parser has a separate maximum nesting depth of 32 for parentheses and unary `NOT`.

Example:

```text
IF MOVING AND FORWARD
  FX3=1
ELSE IF REVERSE AND NOT NEUTRAL
  FX3=0
ELSE
  PAUSE 250
END
```

Conditional expressions are state tests only. Referencing `FORWARD`, `REVERSE`, `NEUTRAL`, or `MOVING` does not by itself make a script a Throttle script. Script classification remains static: if any recordable command anywhere in the script is a throttle-control command, even inside a conditional branch, the complete script is classified as Throttle. Otherwise it may run as Non-Throttle. Each concurrent Non-Throttle playback instance maintains its own conditional nesting state. List, branch and pause directives themselves do not claim the throttle lane. For dynamic templates see [List iteration](#list-iteration-firmware-500).

A malformed conditional structure or boolean expression is rejected as `ERR:SCRIPT`. Examples include an unmatched or missing `END`, `ELSE` without a matching `IF`, more than one `ELSE` in the same block, `ELSE IF` after `ELSE`, an unknown boolean token/operator, unbalanced parentheses, or combined conditional/iteration block nesting deeper than 16 levels.

`SA` timing adjustment continues to operate on the saved script's `PAUSE` positions for eligible scripts without `EACH`. Conditional branching does not make `SA` path-sensitive; the saved pause lines are adjusted regardless of which branch may execute on a particular playback pass.

Firmware `.pmt` playback is **not** the same as the app's general-purpose terminal script runner. App-only script directives are not accepted in firmware `.pmt` files. A firmware script may contain blank lines, valid `PAUSE` lines, commands classified as recordable controls by the active firmware image, list-iteration control lines, and—where supported—the conditional control lines described above. Direct script-management commands are not script-body control commands.

## Recordable Commands by Device

`RT` is recordable on all script-capable images, regardless of device-specific physical controls.

### Throttle

The current PoorMansThrottle classifier accepts:

```text
S
FL0
FL1
B
B0..100
F0..100
R0..100
FQ0..100
RQ0..100
N
FX1..12=0/1
AC1..9999=0/1
AC1..9999=1;<offset>
AC1..9999=1:<offset>
ACR1..9999=0/1
ACR1..9999=1;<offset>
ACR1..9999=1:<offset>
RY=<10-character-mac><command>
RT
```

### Controller

Controller mode uses the same PoorMansThrottle recording classifier, but its command gate rejects the locomotive motion/brake/Neutral commands before they can execute as Controller controls. The recordable controls that remain available in Controller mode are:

```text
FX1..12=0/1
AC1..9999=0/1
AC1..9999=1;<offset>
AC1..9999=1:<offset>
ACR1..9999=0/1
ACR1..9999=1;<offset>
ACR1..9999=1:<offset>
RY=<10-character-mac><command>
RT
```

The optional `AC...=1;<offset>` / `AC...=1:<offset>` and `ACR...=1;<offset>` / `ACR...=1:<offset>` forms are recordable and Non-Throttle; they require independent per-request gain support in PMTPlayer. See [One-shot custom audio](#one-shot-custom-audio) and [Replay / loop custom audio](#replay--loop-custom-audio). Throttle and Controller mode share this syntax.

`RY=` is a shared recordable relay control. From rev362, the complete original externally submitted relay line is stored once if the send queue accepts it while recording; immediate rejection is not recorded, and queue acceptance does not guarantee remote delivery. On playback, the saved `RY=` line is re-entered through the normal command path and performs the ESP-NOW relay again.

Firmware 5.0.3 adds `FL0` and `FL1` as recordable, Non-Throttle controls on the Throttle firmware in Throttle mode. They are unavailable in Controller mode; execution still uses the normal Force Lights safety rules.

When saving a script through PX/1, firmware 5.0.3 returns a specific validation reason and a 1-based line number where available (for example, `SCRIPT:2:COMMAND`). The app can identify the rejected line without changing unsaved edits; plain `SCRIPT` from older firmware does not include that detail.

`N` is recordable as a throttle control command. During playback, Neutral uses the same latched semantics as a live command: the first `N` enters Neutral, subsequent F/R/FQ/RQ commands can update the deferred propulsion request while traction remains disconnected, and the next `N` releases Neutral.

### Turbine

The current turbine classifier accepts:

```text
F0..100
F0..100*
FQ100
RY=<10-character-mac><command>
RT
```

### Module

The generic Module firmware has no module-specific physical control commands classified as recordable, but the shared `RY=<10-character-mac><command>` relay control and `RT` query are recordable. A recording with no eligible controls still produces an empty script and later playback returns `ERR:EMPTY`.

## Playback Command Gating

### S3 concurrent playback (PoorMansThrottle)

The firmware permits one throttle script and multiple differently named non-throttle scripts to run at the same time. Throttle scripts contain locomotive movement/control commands. Non-throttle scripts can operate audio, functions, and other non-motion controls. Saved script classification metadata is validated against the script's CRC; missing or invalid metadata falls back to the throttle lane.

| Currently running | New script requested | Result |
|---|---|---|
| Throttle | Another throttle script | `ERR:BUSY`; original continues |
| Throttle | Non-throttle | Starts if otherwise valid |
| Non-throttle | Throttle | Starts if no throttle script is running |
| Non-throttle | Different non-throttle name | Starts if otherwise valid |
| Non-throttle | Same active non-throttle name | `ERR:BUSY`; original continues |

Starting a second independent script never intentionally replaces or stops the first. Recording, pending-save (`A:SS=SAVE`), and active bulk transfer can prevent new playback. Starting a recording while playback is active returns `ERR:BUSY`; deleting a running script is also rejected.

While a throttle script is running (S3 revision 356 or later):

* External recordable motion commands remain suppressed; the external `S` stop behavior below remains an exception.
* Ordinary GPIO and audio FX controls, direct `AC`/`ACR` audio, and safe FW Command FX controls can continue to operate. A named script start still uses the single-throttle/duplicate-name checks above.
* FW Command FX is checked before activation, including both ON and OFF actions and chained FX references. Named script starts/stops, valid audio commands, physical/audio FX, force lights (`FL0`/`FL1`), and `D0`/`D1` are permitted. Arbitrary or recursive firmware-command wrappers, including wrappers around motion commands, are not opened by this exception. Existing explicit FW Command stop behavior is preserved. An unsafe FX within a concurrent non-throttle playback is suppressed while the throttle lane is active; the script continues its timeline.
* A non-throttle script alone does not claim the throttle lane; external locomotive and non-throttle controls remain available.
* Firmware-internal and scheduled commands otherwise continue through their existing paths. Non-control management/configuration commands retain their own validation and state checks.
* Standalone `SP0` stops all scripts; `SP0=<name>` stops only the named script. The syntax is not restricted to FW Command buttons.
* `SA=+<ms>` / `SA=-<ms>` adjusts the active throttle script. A named `SA=<name>,...` cannot adjust a running non-throttle script, or a different script while the throttle lane is active (`ERR:BUSY`).

Classic and other single-script configurations retain their existing command gating: externally received recordable controls are suppressed while playback is active (subject to existing stop handling); another playback is rejected with `ERR:BUSY`. `SP0=<name>` is not supported there.

### `S` During Playback

The locomotive `S` command has origin-sensitive behavior:

* On S3, an external/app-originated `S` stops the active throttle script, if any, and executes the normal locomotive stop; unrelated non-throttle scripts continue. Classic retains its existing single-script stop behavior.
* An ordinary `S` generated by a firmware-command function follows existing locomotive-stop handling. The special OFF action of an S3 FW Command paired with `SP1=<name>` or `SPR=<name>` is different: `S` or `SP0` stops only its associated named script and is not dispatched as a locomotive or global stop.
* An `S` read from the running throttle script executes the normal train-stop behavior without terminating that script. It continues with the following `PAUSE` or command.
* Neither `SP0` nor `SP0=<name>` substitutes for a locomotive stop. They stop playback, not necessarily the last commanded motor speed.

### Grace Shutdown During Playback

`G0` and `G1` control runtime grace-shutdown state; they do not pause the script timeline:

* `G1` enables grace shutdown only when the configured grace duration is non-zero. On Throttle firmware, `CV49=0` remains authoritative and `G1` leaves grace disabled. With `CV50=0`, if a disconnect starts a grace countdown, script playback continues during that countdown. The default `CV50=1` suppresses grace shutdown while automation is active.
* Reconnection before expiry cancels the countdown and the script continues normally.
* Actual grace expiry stops active script playback, then the firmware continues with its existing grace-expiry shutdown behavior.
* `G0` disables grace shutdown and clears an active grace countdown. `G0` does not stop the script.

## Script Errors

| Response | Meaning |
|---|---|
| `ERR:BUSY` | Recording, pending-save (`SAVE`), or playback state prevents the requested operation; during playback, named `SA=` may only target the active script |
| `ERR:SD` | Active SD storage is unavailable |
| `ERR:MEM` | Required script buffer memory could not be reserved |
| `ERR:STATE` | Requested state transition is invalid, such as `SP0` while idle, `SP0=<name>` when that script is not running, `SR0` when not recording, `SRX` when not in `SAVE`, `SR=<name>` when neither recording nor `SAVE` is active, or unnamed `SA=...` when no script is playing |
| `ERR:NAME` | Script name is empty, too long, or contains invalid characters |
| `ERR:VALUE` | `SA` adjustment is missing an explicit sign, is zero, is not a valid decimal value, or exceeds 2147483647 ms |
| `ERR:FULL` | Recording exceeded the 32 KiB script limit |
| `ERR:WRITE` | Script data could not be written or safely replaced on SD |
| `ERR:NOFILE` | Requested script file does not exist |
| `ERR:READ` | Script file could not be read completely |
| `ERR:SIZE` | Script file or adjusted script result exceeds the 32 KiB limit; also returned when an otherwise eligible `SA` adjustment targets a script containing `EACH` |
| `ERR:EMPTY` | Script contains no executable content |
| `ERR:SCRIPT` | Script contains an invalid line or unsupported command (including malformed static REPEAT or list/conditional structure) |
| `ERR:NO SCRIPT` | REPEAT-family command reached the runtime handler outside the active firmware interpreter |
| `ERR:DELETE` | Script file could not be deleted |

## BLE Command-Length Constraint

The 16-character script-name limit keeps the longest management commands within the minimum 20-byte BLE payload:

```text
SP1=<16-character-name>
SPR=<16-character-name>
SP0=<16-character-name>
```

Each is at most 20 ASCII bytes before any transport framing when the optional `.pmt` suffix is omitted. `SP0=<name>` is S3-only as described above.

## Authorization

Shared script-management commands follow the normal externally authorized command path. They are not part of the pre-authorization command set.

---

# PoorMansThrottle Commands

These commands are implemented by the **PoorMansThrottle** firmware. Availability differs by operating mode. Controller mode (`CV19=2`) explicitly rejects locomotive motion, brake, Neutral, and Force Lights commands, while the function-output, audio, direct state-query, periodic-debug, CV, FTP, and supported S3 OTA paths remain available as noted below.

---

## ESP32-S3 OTA Capability and Firmware Update

**Availability:** Throttle / Controller on supported ESP32-S3 N16R8 and N8R8 boards.

These OTA commands are implemented by **PoorMansThrottle** firmware in both Throttle and Controller operating modes. OTA is not available on the Classic ESP32-WROOM build.

Both commands require the normal authorization handshake.

### Query OTA capability

```text
OTA?
```

Responses:

```text
ACK:OTA
```

Supported S3 PoorMansThrottle device, in Throttle or Controller mode, with Wi-Fi connected.

```text
ERR:NO WIFI
```

Supported S3 PoorMansThrottle device, in Throttle or Controller mode, without an active Wi-Fi connection.

```text
ERR:NS
```

Classic ESP32 PoorMansThrottle build; OTA is not supported.

`OTA?` is a query only. It does not invoke the internal safe-stop path, enter the OTA LED state, fetch the manifest, or start an update.

### Start OTA

```text
OTA
```

On an authorized supported S3 PoorMansThrottle device, in either Throttle or Controller mode, with Wi-Fi connected, the command is accepted with:

```text
ACK:OTA
```

The firmware then invokes its internal safe-stop behavior, waits until the propulsion state is safe, obtains private OTA validation time, reads the firmware catalog, selects the exact S3 board target, and installs that target's `latest` firmware image.

OTA does not accept a requested firmware version. The catalog `versions[]` list and `dropdownDefault` value are for USB installer selection and are not OTA version selectors.

`CV15` controls whether OTA may install a catalog `latest` version that is older than the semantic firmware version currently running:

* `CV15=0` (default) rejects a catalog downgrade and the OTA attempt fails with `ERR:OTA`.
* `CV15=1` allows OTA to install that board target's catalog `latest` even when it is older than the running semantic version.

`CV15` does not turn OTA into a historical-version selector. OTA still installs only the detected board target's catalog `latest`. Use the USB installer for recovery or when a specific firmware version must be selected.

During the actual firmware image transfer/write phase, the initiating transport receives:

```text
A:OTA 0
A:OTA 10
A:OTA 20
A:OTA 30
A:OTA 40
A:OTA 50
A:OTA 60
A:OTA 70
A:OTA 80
A:OTA 90
A:OTA 100
```

Progress rules:

* Progress is emitted in exact 10% buckets without intentionally skipping a bucket.
* `A:OTA 0` means the firmware image transfer/write phase has begun. NTP acquisition and manifest processing occur before this point.
* `A:OTA 100` means the firmware image transfer/write completed successfully. The device then reboots; no additional success packet is required.
* OTA progress is sent to the transport that initiated OTA.
* OTA progress is not controlled by the normal `A1` / `A0` async-state setting.
* `OTA?` never produces OTA progress lines.

Failure responses:

```text
ERR:NO WIFI
ERR:OTA
```

`ERR:NO WIFI` is used when Wi-Fi is unavailable when OTA is requested or is lost while OTA is active. Other OTA failures return `ERR:OTA`.

While OTA is active, motion commands are prevented from restarting motion. On supported S3 hardware, the onboard RGB LED alternates GREEN/PURPLE every 300 ms for the complete OTA lifecycle and this indication overrides the normal `CV21` LED output gate.

---


## Motion Commands

**Availability:** Throttle only. Controller mode rejects these locomotive motion commands.

Throttle values range from `0..100`.

Forward momentum ramp:

```text
F<n>
```

Reverse momentum ramp:

```text
R<n>
```

Forward quick ramp:

```text
FQ<n>
```

Reverse quick ramp:

```text
RQ<n>
```

Toggle Neutral:

```text
N
```

Examples:

```text
F40
RQ60
N
```

Responses:

```text
ACK:F40
ACK:RQ60
ACK:N
```

### Neutral behavior

`N` is a Throttle-only latched Neutral toggle introduced in firmware 4.0.15.

When Neutral is entered:

* The locomotive's applied traction target is disconnected from the commanded throttle and coasts toward zero using the same normal momentum/deceleration behavior as `F0` / `R0`.
* Neutral does **not** invoke brake physics and does **not** request brake-squeal audio.
* The logical/deferred propulsion command is retained separately from applied traction.

While Neutral remains active:

* `F<n>`, `R<n>`, `FQ<n>`, and `RQ<n>` remain valid and update the latest deferred direction/throttle request.
* Those commands do not reconnect traction. The motor continues toward or remains at zero until Neutral is released.
* Diesel prime-mover demand follows the live/deferred throttle request, so engine pitch can change while the locomotive remains in Neutral.
* Steam wheel-motion audio, including chuff cadence and moving-bed behavior, follows actual applied locomotive motion and therefore slows/stops with the wheels. It does not fake wheel motion from the deferred throttle request.
* Future steam sounds that represent regulator/power demand independently of wheel motion may follow the deferred command, but wheel-synchronized audio must remain tied to actual motion.

Sending `N` again releases Neutral. Traction then reconnects to the latest deferred F/R/FQ/RQ request through that command's ordinary ramp and direction-change logic.

Higher-priority traction/safety paths remain authoritative. `S`, explicit brake commands, diesel shutdown, forced-stop/OTA safeguards, and other existing interlocks are not bypassed by Neutral.

Notes:

* `CV2` controls the forward minimum-start floor. Reverse uses `CV46` when CV46 is non-zero; `CV46=0` means reverse inherits CV2 while `CV46?` still reports `0`.
* `CV5` direction inversion changes the physical motor direction but does not swap the logical forward/reverse meaning of CV2 and CV46.
* `CV3` controls maximum output / ceiling.
* `CV41` can cap throttle when low-voltage limiting is active.
* Direction changes while moving are handled as stop-first direction changes.
* Detailed CV semantics are in `appendix_Configuration_Variables.md`.

---

## Stop and Brake

**Availability:** Throttle only. Controller mode rejects `S`, `B`, and `B<n>` locomotive stop/brake commands.

Quick stop:

```text
S
```

Brake stop:

```text
B
```

Variable brake:

```text
B<n>
```

Release variable brake:

```text
B0
```

Examples:

```text
B35
B0
```

Responses:

```text
ACK:S
ACK:B
ACK:B35
ACK:B0
```

Notes:

* `S` uses the Throttle `QUICKSTOP` path in either travel direction. `CV48` sets its full-scale quick-stop duration in milliseconds; the default is `3000`.
* Plain `B` keeps the normal brake-stop behavior and does not use CV48.
* `B1..B100` feather-brake behavior is selected by `CV47`: `0` = Simple, `1` = Realistic. The default is `1`.
* `B0` releases the active variable brake.
* With CV47=1 and an active nonzero realistic feather brake, accepted external F/R/FQ/RQ or nonzero B changes can emit a second line after the ACK, for example `ACK:B35` followed by `A:EQ F50 B35 M17`. This reports the remembered motion command (or STOP), brake setting and predicted modeled equilibrium M, not measured speed or a new target. Simple mode, plain B, B0, S and internal script playback do not emit this result.

---

## Force Lights

**Availability:** Throttle only. Controller mode rejects `FL...` commands.

Enable Force Lights:

```text
FL1
```

Disable Force Lights:

```text
FL0
```

Successful responses:

```text
ACK:FL1
ACK:FL0
```

If `FL1` is requested while the effective minimum-start value for the last logical travel direction is `9` or lower, the command is rejected:

```text
ERR:FL1
```

Notes:

* The purpose of this command is to send voltage through the motor driver to light LED's in the engine but not move the motor block motors.  This is used to mimmic Light on/off behavior when all of PMT is installed in a training car and all that is senty to the engine is motor power.
* Force Lights is **Throttle-only** and runtime-only. It is disabled after reboot until `FL1` is sent again.
* `FL1` does not change normal acceleration, braking, reversing, or throttle mapping while the locomotive is moving.
* When the logical throttle reaches STOP, Force Lights keeps the physical motor-driver PWM at the effective `CV44` level instead of reducing it to zero.
* `CV44=0` selects AUTO. The stopped PWM is the effective minimum-start value for the **last logical travel direction** minus `3`; forward uses CV2, while reverse uses CV46 when non-zero or inherits CV2 when CV46 is `0`.
* An explicit non-zero `CV44` is a raw hardware PWM percentage and is constrained below the smaller effective forward/reverse minimum-start floor.
* If CV2 or CV46 changes, an explicit CV44 above the new safe limit is clamped down and stopped Force Lights output is recalculated. `FL1` is accepted only when the last logical travel direction has an effective minimum-start value greater than `9`.
* `FL0` disables Force Lights. If the locomotive is already stopped, the physical motor output returns to zero immediately.
* Force Lights does not make the logical throttle appear to be moving. `??` remains STOP/0, and normal asynchronous `A:` state notifications deliberately report `A:HW-STOPPED M0 HW0`.
* The `?` hardware query is intentionally different: while Force Lights is active at stop it reports the actual stopped PWM, for example `HW-STOPPED M0 HW22`.
* INA219 battery-disconnect and shutdown protection override Force Lights and can force a true zero-output stop.
* Starting with firmware 5.0.3, `FL1` and `FL0` are recordable firmware `.pmt` control commands in Throttle mode and are classified as Non-Throttle on S3. All Force Lights runtime safety checks still apply; Controller mode continues to reject these commands.

---

## Hardware State Query

**Availability:** Throttle / Controller.

Controller mode accepts the direct `?` query. Controller mode separately suppresses unsolicited locomotive `A:HW-*` state streaming, so this command remains a direct diagnostic query rather than an async motor-state feed.

```text
?
```

Example responses:

```text
HW-FWD M40 HW60
HW-REV M25 HW35
HW-STOPPED M0 HW0
HW-STOPPED M0 HW22
```

`HW-STOPPED M0 HW<n>` with a non-zero `HW<n>` can occur while Force Lights is active. `M0` remains the logical stopped throttle; `HW<n>` is the actual hardware PWM being applied.

Fields:

| Field | Meaning |
|---|---|
| `HW-FWD` / `HW-REV` / `HW-STOPPED` | Hardware direction/state |
| `M<n>` | Mapped throttle |
| `HW<n>` | Actual hardware output percentage |

---

## Stored State Query

**Availability:** Throttle / Controller.

Controller mode accepts the direct `??` query even though locomotive motion commands are disabled.

```text
??
```

Example response:

```text
FWD M40 HW60
```

This reports the stored/logical state rather than direct hardware state.

---

## Periodic Debug Logging

**Availability:** Throttle / Controller. The commands are accepted in Controller mode; locomotive-motion debug content is naturally limited because Controller mode does not run locomotive motion commands.

Print only mismatches:

```text
P0
```

Print every period:

```text
P1
```

Responses:

```text
ACK:P0
ACK:P1
```

---

## Function Output Commands

**Availability:** Throttle / Controller.

The `PoorMansThrottle` firmware supports 12 configurable function outputs in both operating modes. Controller mode does not reject `FX<n>=0/1`.

```text
FX<n>=0
FX<n>=1
```

Where `n` is `1..12`.

Examples:

```text
FX1=1
FX2=0
FX12=1
```

Responses:

```text
ACK:FX1=1
ACK:FX2=0
```

or:

```text
ERR:FX<n>=<value>
```

Notes:

* Function behavior is configured by the function CV blocks in the `CV150–CV231` range.
* Direction-gated functions can be forced off automatically when the active direction does not match their configured direction rule.
* For firmware-command pattern `200`, the function's data CV contains `<command on>,<command off>`. `FX<n>=1` dispatches the ON action and `FX<n>=0` dispatches the OFF action. Normally these use the firmware command parser; named script pairs on S3 have the special behavior below.
* Pattern `200` still obeys direction gating. If an enabled slot becomes direction-disallowed, firmware dispatches its OFF command; if it becomes allowed again while still enabled, firmware dispatches its ON command.
* Function CV layouts, patterns, pin/track/data semantics, defaults, validation, and reserved positions are documented only in `appendix_Configuration_Variables.md`.

### FW Command script controls (S3)

| Data CV command pair | FX ON | FX OFF |
|---|---|---|
| `SP1=christmas,S` | Play Christmas once | Stop Christmas only |
| `SPR=christmas,S` | Repeat Christmas | Stop Christmas only |
| `SP1=christmas,SP0` | Play Christmas once | Stop Christmas only |
| `SPR=christmas,SP0` | Repeat Christmas | Stop Christmas only |
| `SPR=christmas,SP0=christmas` | Repeat Christmas | Stop Christmas only (revision 356+) |

For the legacy `S` / `SP0` OFF actions, the FX handler extracts the name from its ON action and calls the named playback stop internally. This is not the same as sending standalone `S` or `SP0`. The explicit `SP0=<name>` form targets the specified name directly. Direction gating still applies. FX acknowledgment reports the FX action; the inner firmware-command result is logged when debugging is enabled. Direct script management commands return their own `ACK` or `ERR` replies.

To start or stop a script without consuming an FX slot, an APP Command output can send `SPR=christmas` (ON) and `SP0=christmas` (OFF) on revision 356 or later. Use an independent pair for each script. The app sends these commands directly and the firmware owns playback.

---

## Direct App-Owned Custom Audio Commands

**Availability:** Throttle / Controller.

Firmware 4.0.1 adds direct custom-audio commands to `PoorMansThrottle` firmware for the app-owned **App Audio Custom** and **App Audio Custom Replay** Output Controls. Controller mode does not reject these commands. They do not consume or modify FX1-FX12.

### One-shot custom audio

```text
AC<track>=1
AC<track>=0
AC<track>=1;<offset>
AC<track>=1:<offset>
```

Where `<track>` is `1..9999`.

`=1` starts or retriggers the selected custom track as a one-shot. `=0` immediately stops the matching one-shot app-audio request if it is still active.

Firmware 5.0.0 supports a temporary volume offset on a one-shot start. `<offset>` is a signed or unsigned integer from -100 through +100 percent (for example `AC7=1;-50`, `AC7=1;+25` or `AC7=1;0`). Either a semicolon (`;`) or a colon (`:`) separates the start value from the offset (for example `AC7=1:-50`). Colon support is pending firmware implementation; release version to be confirmed. It replaces, rather than adds to, the saved volume offset for that request; omitting the parameter uses the saved offset again. It does not persist changes to the track's `.set` file. The override requires PMTPlayer; a backend without independent gain support rejects the request. The override is not accepted on stop commands (`AC<track>=0` or `ACR<track>=0`). Both direct control and firmware script recording/playback support the form.

Example:

```text
AC7=1
AC7=0
```

### Replay / loop custom audio

```text
ACR<track>=1
ACR<track>=0
ACR<track>=1;<offset>
ACR<track>=1:<offset>
```

`=1` starts or retriggers replay/loop behavior for the selected track. `=0` immediately stops the matching replay app-audio request.

The optional `1;<offset>` and `1:<offset>` forms use the same integer range (-100 through +100) and PMTPlayer requirements as `AC`. The override replaces the saved offset for the entire replay request, including every repetition. Omitting it uses the saved setting; the `.set` file is unchanged. Direct execution and firmware script recording/playback support this form. ACR volume override support and colon delimiter support for AC and ACR are pending firmware implementation; release version to be confirmed.

Example:

```text
ACR9000=1;-50
ACR9000=0
```

Responses use the normal command form:

```text
ACK:AC7=1
ACK:AC7=0
ACK:ACR9000=1
ACK:ACR9000=0
```

Malformed commands (including multiple offset delimiters), out-of-range tracks, invalid values other than `0`, `1` or the supported `1;<offset>` or `1:<offset>` start forms, or a start request that cannot obtain an app-audio slot return `ERR:<original-command>`.

Notes:

* The firmware accepts numeric track text and validates the resulting value as `1..9999`.
* App 4.3.2 canonicalizes leading zeroes before persistence and transmission (`0007` becomes `7`).
* `AC` and `ACR` are mode-specific. `AC7=0` stops the matching one-shot request for track 7; `ACR7=0` stops the matching replay request.
* These direct commands use the active PoorMansThrottle audio service and the custom-audio track lookup behavior; they are separate from firmware FX patterns `103` and `104`.
* `AC` and `ACR` are part of the current PoorMansThrottle firmware script-recording control-command rule set in both Throttle and Controller modes.

---

## Audio Track-Length Analysis

**Availability:** Throttle / Controller. These commands require authorization in both modes.

### Analyze the default audio manifest

```text
A?
```

Behavior:

* Starts track-length recording/analysis for the firmware-selected default audio manifest for the active backend.
* `CV400` audio must be enabled.
* The active audio backend must expose the required BUSY/track-length recording capability.
* The operation emits `AR:` progress/result lines.

### Analyze an explicit track list

```text
A? N=<track>[,<track>...]
```

Example:

```text
A? N=202,211,212
```

Rules:

* Each explicit track value must be numeric and in the range `1..9999`.
* A malformed list produces an audio-analysis format error.
* A second analysis request while one is active is rejected as busy.

Typical command-generated replies include:

```text
AR:START N=<count>
AR:T<track> START
AR:T<track> L=<ms>
AR:DONE
ACK:A?
```

Failure examples include:

```text
AR:ERR AUDIO-OFF
ERR:A? AUDIO-OFF
```

Other verified failure reasons include `BUSY`, `BUSY-PIN`, `FORMAT`, and `START`.

---

## Audio Diagnostic Marker

**Availability:** Throttle / Controller.

Long form:

```text
AudioMark
```

Short alias:

```text
AM
```

Responses:

```text
ACK:AudioMark
ACK:AM
```

Behavior:

* Requests a manual audio diagnostic marker from the active audio service.
* The command is acknowledged after the marker attempt.
* This is a diagnostic/logging command; it does not configure an audio CV.

---

## Sound `.set` Field Get / Set (`ST`)

**Availability:** Throttle / Controller.

The implemented `ST` command reads or writes one field in a sound `.set` file.

Set:

```text
ST<set-id>.<field-id>=<value>
```

Query:

```text
ST<set-id>.<field-id>?
```

Successful set response:

```text
ACK:ST<set-id>.<field-id>=<value>
```

Successful query response:

```text
ACK:ST<set-id>.<field-id>=<value>
```

Invalid syntax, target IDs, field IDs, values, unavailable targets, or persistence failures return an `ERR:` response using the normal PMT error style.

### Addressing Rules

`<set-id>` is hexadecimal with no `0x` prefix.

`<field-id>` is decimal.

The hexadecimal target namespace is:

| Set ID | Target |
|---|---|
| `0001`–`270F` | Custom WAV `1`–`9999`, resolved as configured sound-pack root → opposite sound-pack root → `/audio` |
| `2A01` | `prime.set` |
| `2A02` | `horn.set` |
| `2A03` | `bell.set` |
| `2A04` | `cab.set` |
| `2A05` | `brake.set` |
| `2A06` | `steamfx.set` |
| `2A07` | `chuff.set` |
| `2A08` | `steambg.set` |

Custom WAV IDs are the WAV's decimal track number represented in hexadecimal.

Examples:

```text
9999 decimal = 270F hex
1234 decimal = 04D2 hex
```

Leading zeroes are not required on the wire, so custom WAV `1234.wav` may be addressed as:

```text
ST4D2.1=25
```

The firmware already knows the configured Steam/Diesel sound-pack root and applies the custom-audio fallback order. Therefore the custom-WAV `set-id` does **not** encode a folder.

For example, with custom WAV `9999.wav`:

```text
ST270F.1=25
ACK:ST270F.1=25

ST270F.1?
ACK:ST270F.1=25
```

The same command targets the custom sidecar beside the WAV location selected by the custom lookup order: configured sound-pack root first, opposite sound-pack root second, then `/audio`. For example, if `/audio/9999.wav` is the first existing match, the sidecar is `/audio/9999.set`. If no matching WAV exists in any of the three locations, the sidecar path defaults to the configured sound-pack root.

For `steamfx.set`:

```text
ST2A06.1=-20
ACK:ST2A06.1=-20

ST2A06.1?
ACK:ST2A06.1=-20
```

### Field IDs

Field IDs are stable numeric protocol identifiers. New `.set` properties can be added later without changing the `ST` command format.

Current field map:

| Field ID | `.set` property | Meaning |
|---:|---|---|
| `1` | `volumeOffsetPercent` | Signed percentage-point adjustment applied on top of existing firmware volume behavior |

Current `volumeOffsetPercent` range:

```text
-100..100
```

`0` is neutral.

Existing hard-coded firmware levels and dynamic curves remain authoritative baseline behavior. For example, the existing brake-squeal and steam-chuff relative percentages remain in code, and the `.set` value is additive to those values. The `0190` inverse-speed volume behavior also remains in code, with the applicable `.set` adjustment applied on top.

With all known `.set` values at `0` and no custom `.set` files present, volume behavior is required to remain equivalent to the existing firmware behavior.

### Runtime and Persistence Semantics

A successful set command must:

1. Validate the target, field, and value.
2. Apply the new value to the in-memory setting immediately so the runtime audio effect changes as soon as the applicable mixer/playback processing uses it.
3. Persist the same value to the corresponding `.set` file on the SD card.
4. Return `ACK:` only after the requested value is active in memory and persistence succeeds.

If persistence fails, the command must return `ERR:` and must not intentionally leave RAM and the persisted `.set` value inconsistent.

A query returns the current in-memory value. It does not require an SD-card reread.

### Known Category `.set` Files

For the known, non-custom category files, initialization behavior applies on both Classic and S3:

* If a known `.set` file is missing, firmware creates it with its default fields, currently including:

```text
version=1
volumeOffsetPercent=0
```

* After creation, the settings are loaded into memory.
* If the file already exists, firmware does not replace it; it loads the settings into memory.
* Runtime audio uses the in-memory values rather than repeatedly reading the SD card.

### Custom WAV `.set` Files

Custom WAV sidecars are different from known category files:

* They are not automatically created during normal initialization.
* If a custom `.set` file is missing, its effective adjustment is neutral (`0`).
* Querying a missing custom `.set` returns the neutral value without creating the file.
* Explicitly setting a custom field may create the custom `.set` file, then updates RAM and persists the requested value.
* The custom `.set` follows the WAV root selected by custom lookup: configured sound-pack root → opposite sound-pack root → `/audio`. If no matching WAV exists anywhere, creation defaults to the configured sound-pack root.

### Grouped Playback Versus Custom Playback

Playback context determines which `.set` applies.

When a WAV is played as part of a normal grouped sound, only the group's `.set` is used. Any individual `.set` file for a WAV inside that group is ignored.

Example:

```text
horn.set       volumeOffsetPercent=10
0211.set       volumeOffsetPercent=-25
```

If `0211.wav` is played as part of the normal horn function, `horn.set` applies and `0211.set` is ignored.

If that same `0211.wav` is selected and played as a custom individual sound, `0211.set` applies and `horn.set` is not inherited.

In short:

```text
Normal grouped playback
    -> group .set only
    -> individual WAV .set ignored

Custom individual playback
    -> individual WAV .set only
    -> normal group .set not inherited
```

### BLE MTU / Command-Length Constraint

The `ST` wire format is intentionally compact so commands and responses fit in a single BLE notification/write even when only the minimum 20-byte ATT payload is available.

With the planned two-digit future field-ID space, a long current-format response such as:

```text
ACK:ST2A06.99=-100
```

is 18 ASCII bytes before a line terminator and 19 bytes with a single newline.

The protocol should therefore preserve compact hexadecimal set IDs, decimal field IDs, and compact signed decimal values rather than replacing them with long property or filename strings.

### Authorization

`ST` commands use the normal externally authorized command path. They are not part of the pre-authorization command set.

---

# Turbine-Only Commands

These commands apply to **Poor Man's Turbine** firmware.

The turbine firmware controls an ESC-style PWM output using a percentage command domain.

---

## Turbine Output Query

```text
F?
```

Response:

```text
F:<requested-output>
```

Example:

```text
F:25
```

---

## Turbine Normal Output

Ramp to requested output:

```text
F<n>
```

Immediate output change:

```text
F<n>*
```

Where `n` is `0..100`.

Examples:

```text
F25
F0
F75*
```

Responses:

```text
ACK:F25
ACK:F0
ACK:F75*
```

Notes:

* Normal `F<n>` commands ramp using the configured turbine ramp behavior.
* `F<n>*` bypasses the normal ramp and applies the requested value immediately.
* `CV2` and `CV3` define the physical output scale used by normal turbine output.
* Detailed turbine CV values and board-specific defaults are maintained in `appendix_Configuration_Variables.md`.

---

## Turbine Quick Output

```text
FQ100
```

Response:

```text
ACK:FQ100
```

Behavior:

* Temporarily applies the configured turbine quick output.
* The quick-blast duration is 2000 ms.
* After the quick blast, the firmware returns to the previously requested `F<n>` output.

Notes:

* `FQ100` is the only valid turbine quick-output command.
* Other `FQ<n>` values return `ERR:<original-command>`.
* `CV5` controls the configured quick output percentage.

---

# Module Firmware Commands

Poor Man's Module firmware supports the shared PMT command set and shared CV handling.

It does **not** implement locomotive throttle commands or turbine output commands.

Use module firmware for PMT-compatible devices that need the shared foundation:

* BLE identity and authorization
* Wi-Fi / WebSocket transport
* debug commands
* time commands
* schedule/autonomous command execution
* persist-only CV staging
* shared configuration
* INA219 telemetry/protection
* shared LED timing

---

# Asynchronous Runtime Updates

The firmware can send unsolicited runtime updates.

There are two main categories:

1. `A:` state updates
2. INA219 telemetry/protection updates using `TV:`, `TI:`, `TP:`, and `TF:`

`AR:` lines are different: they are command-generated progress/result lines from the Throttle `A?` audio-analysis command.

---

## Async `A:` State Updates

Format:

```text
A:<state>
```

Throttle example:

```text
A:HW-FWD M30 HW50
```

Notes:

* Controlled by `A1` / `A0`.
* Disabled by default on boot.
* Throttle mode uses `CV6` and `CV7` for steady/changing locomotive state intervals.
* Controller mode accepts `A1` / `A0` but suppresses unsolicited locomotive `A:HW-*` notifications.

---

## INA219 Async Telemetry Updates

When INA219 support is enabled and telemetry publishing is active, the firmware can emit:

```text
TV:<millivolts>
TI:<milliamps>
TP:<milliwatts>
TF:<LED><BAT><WARN><LIM><SD>
```

Example:

```text
TV:18120
TI:410
TP:742
TF:01000
```

`TF` bit order:

| Position | Meaning |
|---:|---|
| 1 | `LED` — low-voltage LED subscription active |
| 2 | `BAT` — battery connected |
| 3 | `WARN` — low-voltage warning active |
| 4 | `LIM` — low-voltage limiting active |
| 5 | `SD` — shutdown active |

Notes:

* These telemetry lines are unsolicited.
* They are not controlled by `A1` / `A0`.
* If INA219 measurement data is invalid, voltage/current/power telemetry can report `0` until valid samples resume.
* Configuration of INA219 CVs is documented in `appendix_Configuration_Variables.md`.

---

# CV Command Format

CV commands require authorization.

## Legacy text query and set

Query:

```text
CV<n>?
```

Set:

```text
CV<n>=<value>
```

Successful response:

```text
A:CV<n>=<value>
```

These legacy forms remain supported. Existing firmware-specific response rules also remain in force; for example, `CV12` does not expose the stored Wi-Fi password through the legacy text query.

## Bulk CV value protocol — firmware 3.4.1+

Firmware 3.4.1 adds an explicit PX/1 path for CV values. The text channel carries the transaction markers and PX/1 resource `CvValue` (`3`) carries the value bytes.

Bulk write:

```text
CV<n>=*
A:CV<n>=*          # ready
<PX CvValue frame, value=<n>, payload=<CV value bytes>>
A:CV<n>=*          # complete
```

Bulk query:

```text
CV<n>?*
A:CV<n>=*          # ready
<PX CvValue frame, value=<n>, payload=<current CV value bytes>>
A:CV<n>=*          # complete
```

The two identical `A:CV<n>=*` responses are distinguished by transaction state: the first means the firmware is ready for the PX payload/response, and the second means the transaction completed successfully.

A zero-byte PX payload is valid success. In particular, `CV12?*` returns a `CvValue` frame for CV12 with a payload length of `0`, followed by the normal completion marker. The password is not exposed.

`CVABORT` cancels a pending CV bulk-value transaction and is idempotent:

```text
CVABORT
A:CVABORT
```

The firmware also clears pending CV bulk state on timeout or disconnect. Script-transfer state is independent and is not cleared by `CVABORT`.

Clients that support firmware 3.4.1 should keep legacy commands unchanged when the legacy request and response safely fit the text transport. When a CV value cannot be carried safely by the legacy text exchange, the client can use the bulk forms above. A client may translate the transport-level `A:CV<n>=*` completion back into the normal logical `A:CV<n>=<value>` result for higher layers.

Invalid syntax or invalid values return:

```text
ERR:<original-command>
```

---

# Command-Relevant CV Cross-References

This command reference intentionally does **not** duplicate the full CV catalog. Use `appendix_Configuration_Variables.md` as the authoritative CV reference for definitions, ranges, defaults, GPIO validation, function patterns, board differences, and audio tuning.

The following CVs remain here only because they directly change command behavior:

| CV / bank | Scope | Command relevance |
|---|---|---|
| `CV8` | Shared | Operational restart/reset control. `CV8=0` requests a safe restart without wiping configuration. `CV8=8` wipes persisted configuration and reboots. Querying CV8 returns `ERR`. `PS1` does not stage/suppress CV8. |
| `CV10`, `CV13` | Shared | Control Wi-Fi enablement and WebSocket port used by the command transport. |
| `CV14` | Shared | Offset applied when establishing/adjusting the firmware clock; therefore affects `T?`, `T=<unix>`, and schedule evaluation. |
| `CV15` | Shared | OTA downgrade gate. `0` (default) rejects a catalog `latest` version older than the running semantic firmware version; `1` permits that catalog downgrade. OTA still selects only the board target's catalog `latest`. |
| `CV16` | Shared | Enables/disables ESP-NOW relay support used by `MAC?` / `RY=`. Default `1`. On low-resource Classic hardware using PMTPlayer, the shared radio/audio memory guard can resolve and persist CV16 off. |
| `CV17` | Shared | Stores the secret optional connection PIN. `CV17?` does not disclose the value and returns `ERR`; `CV17=` clears it. |
| `CV18` | Shared | Controls Require PIN. Default `0`; `CV18=1:<pin>` enables only when `<pin>` matches CV17. When effective, both the identity token and `PIN:<pin>` must pass before authorization succeeds. |
| `CV2`, `CV46`, `CV3`, `CV41` | Throttle | Affect effective motor output for throttle motion commands. CV2 is the forward minimum-start floor; CV46 is the reverse override, with `0` meaning inherit CV2. |
| `CV6`, `CV7` | Throttle | Control steady/changing intervals for asynchronous `A:` state updates. |
| `CV44` | Throttle | Configures the stopped raw hardware PWM used by `FL1`. `0` selects directional AUTO (last logical direction effective MinStart minus `3`); explicit non-zero values are constrained below the smaller effective forward/reverse MinStart floor. |
| `CV47` | Throttle | Selects the `B1..B100` feather-brake model: `0` = Simple, `1` = Realistic. |
| `CV48` | Throttle | Sets the full-scale `QUICKSTOP` duration used by `S` and by the forced quick-stop after control-loss grace expires. |
| `CV49` | Throttle | Sets the control-loss grace duration before the forced quick-stop path begins; `0` disables control-loss grace shutdown and cannot be overridden by `G1`. |
| `CV150–CV231` | Throttle / Controller | Configure the 12 function outputs controlled by `FX<n>=0/1`. See the CV appendix for exact implemented positions and patterns. |
| `CV2`, `CV3`, `CV5` | Turbine | Affect turbine output mapping and the `FQ100` quick-output value. |
| `CV300–CV305` | Shared | Configure autonomous schedule operation and the commands executed at ON/OFF boundaries. |
| `CV400` | Audio / Throttle / Controller | Audio must be enabled for `A?` track-length analysis in either PoorMansThrottle operating mode. |

---

# Scheduling / Autonomous Mode

The schedule subsystem is configured with `CV300–CV305`. Full CV formats and defaults are in `appendix_Configuration_Variables.md`.

A schedule is valid only when the configured enable flag, weekday mask, ON/OFF times, and ON/OFF commands form a complete valid schedule. The ON time must be earlier than the OFF time; schedules that cross midnight are not supported.

Time behavior:

* `CV302` and `CV303` are evaluated against the **CV14-adjusted firmware clock**.
* The configured weekday is likewise derived from that adjusted firmware clock.
* `CV304` is the command executed at the ON boundary.
* `CV305` is the command executed at the OFF boundary.

Autonomous behavior:

* When system time is valid and the schedule is configured, the firmware can enter autonomous schedule mode around the configured operating window.
* The autonomous-mode window extends 2 minutes before the ON boundary and 2 minutes after the OFF boundary.
* The ON command still fires at the configured ON boundary.
* The OFF command still fires at the configured OFF boundary.
* Replies are suppressed for internally scheduled command execution.
* Internally scheduled commands execute through the normal command pipeline.
* Scheduled commands are firmware-internal and retain their normal command path during script playback; the external recordable-control suppression does not suppress scheduled commands.
* Device-specific commands must match the firmware image and operating mode. For example, Throttle mode can schedule locomotive `F40` or `S`; Controller mode rejects those locomotive commands; Turbine firmware can schedule `F50` or `F0`.
* While autonomous mode is active, the configured schedule's exact ON/OFF command strings can be allowed through the command gate even without a completed external handshake.

---

# WebSocket Operation

When Wi-Fi is enabled with `CV10=1`, firmware starts the configured Wi-Fi/WebSocket service.

Defaults:

```text
Port: 81
Max tracked WebSocket clients: 2
```

Notes:

* A third simultaneous socket client is rejected.
* A backup socket can use `IB,<token>`.
* WebSocket text payloads are processed through the same command handler as BLE.
* `WIFI?` is transport-affine: its `WifiInfo` PX response is returned to the same BLE transport or initiating WebSocket client that issued the command.
* When Wi-Fi connects, firmware can emit an unsolicited `IP:<address>` line.
* `CV13` configures the WebSocket port; detailed Wi-Fi/CV behavior is in `appendix_Configuration_Variables.md`.

---

# Control Transport Priority

Priority behavior:

* If BLE is connected, BLE is the preferred async/control path.
* If BLE is not connected and a WebSocket client is connected, socket control can operate.
* Both transports share the same command parser for the active firmware image.

---

# Disconnect / Recovery Behavior

The shared firmware foundation includes disconnect and recovery behavior intended to keep PMT devices predictable after communication loss.

For Throttle mode, this is especially important because the device may be driving a locomotive.

Typical behavior:

1. A qualifying disconnect can start a grace period.
2. In Throttle mode, `CV49` sets that control-loss grace duration. The default is `15000 ms`; `CV49=0` disables control-loss grace shutdown.
3. If no control connection returns before grace expires, the Throttle begins its forced `QUICKSTOP`; `CV48` sets the full-scale quick-stop duration and defaults to `3000 ms`.
4. BLE advertising recovery is attempted automatically.
5. When needed, hard recovery is deferred until safe conditions are reached.
6. Active WebSocket control can suppress BLE-only hard recovery paths.
7. Autonomous schedule mode can suppress disconnect grace behavior while scheduled operation is active.

In Throttle mode, when CV49 is non-zero and grace shutdown is enabled, the configured stop timing is sequential: **CV49 grace first, then the applicable CV48 quick-stop ramp**. Setting both CVs to `1000` can therefore approach two seconds of commanded stop timing from full throttle. `CV49=0` disables this control-loss grace shutdown path.

Runtime override:

* `G1` enables grace shutdown for the current runtime only when the configured grace duration is non-zero. On Throttle firmware, `CV49=0` wins and `G1` leaves grace disabled.
* `G0` disables grace shutdown for the current runtime.

---

# Runtime / Result Line Summary

OTA progress is reported as `A:OTA 0`, `A:OTA 10`, ... `A:OTA 100`. These OTA progress lines are independent of the normal `A1` / `A0` async-state setting.

Unsolicited runtime lines:

| Line prefix | Meaning |
|---|---|
| `A:` | General runtime state |
| `TV:` | INA219 bus voltage in mV |
| `TI:` | INA219 current in mA |
| `TP:` | INA219 power in mW |
| `TF:` | INA219 compact status flags |
| `IP:` | Wi-Fi IP announcement |

Command-generated configuration state line:

| Line | Meaning |
|---|---|
| `A:NVS=<revision>` | Persistent 32-bit CV/NVS configuration revision returned by `NVS?` |
| `A:RT=DD:HH:MM:SS` | Elapsed time since current boot |
| `A:EQ F50 B35 M17` | Example of modeled realistic feather-brake equilibrium response |

Command-generated script status lines:

| Line | Meaning |
|---|---|
| `A:SS=IDLE` | Script service is idle |
| `A:SS=REC` | Recording is active |
| `A:SS=SAVE` | Recording has stopped and is waiting to be named/saved or discarded |
| `A:SS=PLAY` | Playback active without another permitted pass, or S3 aggregate multiple playbacks |
| `A:SS=REPEAT` | One playback active with another pass permitted |

Command-generated audio-analysis lines:

| Line prefix | Meaning |
|---|---|
| `AR:START` | Track-length analysis started |
| `AR:T... START` | Analysis started for a track |
| `AR:T... L=...` | Track length measured |
| `AR:ERR ...` | Analysis failure |
| `AR:DONE` | Requested analysis completed |

---

# Appendix — Complete Command Index

Commands are listed alphabetically. When a command has different meanings on different device firmware, those meanings appear separately. This index covers commands documented in this reference; response and telemetry lines are not commands.

| Command | Description | Section where to get more information |
| --- | --- | --- |
| `?` | Read the direct PoorMansThrottle hardware-state diagnostic reply; accepted in Throttle and Controller modes. | [Hardware State Query](#hardware-state-query) |
| `??` | Read stored/logical PoorMansThrottle state; accepted in Throttle and Controller modes. | [Stored State Query](#stored-state-query) |
| `A0` | Disable asynchronous state notifications. | [Async State Notify Control](#async-state-notify-control) |
| `A1` | Enable asynchronous state notifications. | [Async State Notify Control](#async-state-notify-control) |
| `A?` | Analyze the default audio track manifest (Throttle / Controller). | [Analyze the default audio manifest](#analyze-the-default-audio-manifest) |
| `A? N=<tracks>` | Analyze specified audio tracks (Throttle / Controller). | [Analyze an explicit track list](#analyze-an-explicit-track-list) |
| `AC<track>=0` / `AC<track>=1` | Stop / start or retrigger app-owned custom one-shot audio (Throttle / Controller). | [Direct App-Owned Custom Audio Commands](#direct-app-owned-custom-audio-commands) |
| `AC<track>=1;<offset>` or `AC<track>=1:<offset>` | Start or retrigger one-shot audio with a temporary volume offset (-100..100; PMTPlayer). | [One-shot custom audio](#one-shot-custom-audio) |
| `ACR<track>=0` / `ACR<track>=1` | Stop / start or retrigger app-owned custom replay audio (Throttle / Controller). | [Direct App-Owned Custom Audio Commands](#direct-app-owned-custom-audio-commands) |
| `ACR<track>=1;<offset>` or `ACR<track>=1:<offset>` | Start or retrigger replay audio with a temporary volume offset (-100..100; PMTPlayer). | [Replay / loop custom audio](#replay--loop-custom-audio) |
| `AM` / `AudioMark` | Insert a manual audio diagnostic marker (Throttle / Controller). | [Audio Diagnostic Marker](#audio-diagnostic-marker) |
| `B` | Apply normal brake stop (Throttle). | [Stop and Brake](#stop-and-brake) |
| `B0` | Release variable braking (Throttle). | [Stop and Brake](#stop-and-brake) |
| `B<n>` | Apply variable feather brake, 1–100 (Throttle). | [Stop and Brake](#stop-and-brake) |
| `C?` | Query BLE, WebSocket, and Wi-Fi connection status. | [Connection Status](#connection-status) |
| `CV<n>=*` | Bulk-write a CV value through PX/1. | [Bulk CV value protocol — firmware 3.4.1+](#bulk-cv-value-protocol--firmware-341) |
| `CV<n>=<value>` | Set a CV using the text protocol. | [Legacy text query and set](#legacy-text-query-and-set) |
| `CV<n>?` | Query a CV using the text protocol. | [Legacy text query and set](#legacy-text-query-and-set) |
| `CV<n>?*` | Bulk-query a CV value through PX/1. | [Bulk CV value protocol — firmware 3.4.1+](#bulk-cv-value-protocol--firmware-341) |
| `CVABORT` | Cancel a pending CV bulk-value transaction. | [Bulk CV value protocol — firmware 3.4.1+](#bulk-cv-value-protocol--firmware-341) |
| `D0` | Disable debug and SD logging and clear saved overrides. | [Disable debug/logging](#disable-debuglogging) |
| `D00` | Drain/close D2 logging, stream the newest numbered log over the ordinary text terminal channel, then delete it after the stream is handed to the transport. | [Retrieve newest SD log through the terminal text channel](#retrieve-newest-sd-log-through-the-terminal-text-channel) |
| `D00*` | Drain/close D2 logging and transfer the newest numbered log over PX `LogFile` (`5`) with per-chunk ACKs and final `CompleteAck`. | [Retrieve newest SD log through PX/1](#retrieve-newest-sd-log-through-px1) |
| `D1` | Enable debug and persist startup override. | [Persistent debug enable](#persistent-debug-enable) |
| `D2` | Enable debug and request persistent SD logging. | [Debug with SD logging request](#debug-with-sd-logging-request) |
| `FTP0` | Exit FTP maintenance, stop FTP, and reboot the PoorMansThrottle firmware. | [FTP SD Maintenance](#ftp-sd-maintenance) |
| `FTP1` | Enter FTP SD maintenance mode after Wi-Fi/SD/resource preflight. | [FTP SD Maintenance](#ftp-sd-maintenance) |
| `FTP?` | Query FTP maintenance state and endpoint information. | [FTP SD Maintenance](#ftp-sd-maintenance) |
| `F<n>` (Throttle) | Ramp forward locomotive throttle, 0–100. | [Motion Commands](#motion-commands) |
| `F<n>` (Turbine) | Ramp turbine output, 0–100. | [Turbine Normal Output](#turbine-normal-output) |
| `F<n>*` | Set turbine output immediately, 0–100. | [Turbine Normal Output](#turbine-normal-output) |
| `F?` | Query requested turbine output. | [Turbine Output Query](#turbine-output-query) |
| `FL0` | Disable Force Lights (Throttle). | [Force Lights](#force-lights) |
| `FL1` | Enable stopped-locomotive Force Lights PWM (Throttle). | [Force Lights](#force-lights) |
| `FQ100` (Turbine) | Run turbine quick-output pulse. | [Turbine Quick Output](#turbine-quick-output) |
| `FQ<n>` | Quick-ramp forward throttle, 0–100. | [Motion Commands](#motion-commands) |
| `FX<n>=0` / `FX<n>=1` | Turn PoorMansThrottle function output 1–12 off/on in Throttle or Controller mode. | [Function Output Commands](#function-output-commands) |
| `G0` | Disable runtime grace shutdown. | [Grace Shutdown Runtime Override](#grace-shutdown-runtime-override) |
| `G1` | Enable runtime grace shutdown when the configured grace duration is non-zero; Throttle `CV49=0` wins. | [Grace Shutdown Runtime Override](#grace-shutdown-runtime-override) |
| `I` | Request device identity. | [Request Device Identity](#request-device-identity) |
| `I,<token>` | Authorize a primary control connection. | [Send Connection Token](#send-connection-token) |
| `I?` | Verify authorization state. | [Verify Authorization State](#verify-authorization-state) |
| `IB,<token>` | Authorize a backup WebSocket connection. | [Send Connection Token](#send-connection-token) |
| `IP?` | Query the device IP address. | [IP Address Query](#ip-address-query) |
| `MAC?` | Query the compact 10-character Base36 ESP-NOW routing address. | [ESP-NOW Device Address](#esp-now-device-address) |
| `N` | Toggle Throttle Neutral. While active, traction coasts/remains at zero while F/R/FQ/RQ update the deferred propulsion request; send `N` again to release. | [Motion Commands](#motion-commands) |
| `NVS?` | Query the persistent 32-bit CV/NVS configuration revision. | [NVS Configuration Revision](#nvs-configuration-revision) |
| `OTA` | Start a supported ESP32-S3 PoorMansThrottle firmware update in Throttle or Controller mode. | [Start OTA](#start-ota) |
| `OTA?` | Query supported ESP32-S3 PoorMansThrottle OTA readiness in Throttle or Controller mode. | [Query OTA capability](#query-ota-capability) |
| `P0` | Report periodic PoorMansThrottle debug mismatches only; command is accepted in Throttle and Controller modes. | [Periodic Debug Logging](#periodic-debug-logging) |
| `P1` | Report PoorMansThrottle debug state every period; command is accepted in Throttle and Controller modes. | [Periodic Debug Logging](#periodic-debug-logging) |
| `PIN:<pin>` | Validate the shared connection PIN. When Require PIN is active, PIN must pass before `I,<token>` / `IB,<token>`; after connection it is verification-only. | [Optional PIN Factor](#optional-pin-factor) |
| `PQ?` / `PQ?=<id>` | Query the oldest pending firmware prompt. | [Firmware Prompt Query and Acknowledgment](#firmware-prompt-query-and-acknowledgment) |
| `PQK=<id>` | Acknowledge a pending prompt occurrence. | [Firmware Prompt Query and Acknowledgment](#firmware-prompt-query-and-acknowledgment) |
| `PS0` | Exit persist-only CV staging. | [Leave persist-only staging](#leave-persist-only-staging) |
| `PS1` | Enable persist-only CV staging. | [Enable persist-only staging](#enable-persist-only-staging) |
| `PS?` | Query persist-only CV staging mode. | [Query staging mode](#query-staging-mode) |
| `R<n>` | Ramp reverse locomotive throttle, 0–100. | [Motion Commands](#motion-commands) |
| `RQ<n>` | Quick-ramp reverse locomotive throttle, 0–100. | [Motion Commands](#motion-commands) |
| `RT` | Query elapsed boot runtime; recordable. | [Boot Runtime Query](#boot-runtime-query) |
| `RY=<mac><command>` | Relay an ordinary PMT command over ESP-NOW to the specified 10-character compact address. | [Relay a PMT Command Over ESP-NOW](#relay-a-pmt-command-over-esp-now) |
| `S` | Quick-stop locomotive throttle. | [Stop and Brake](#stop-and-brake) |
| `SA=+<ms>` / `SA=-<ms>` | Adjust pause time of the actively playing script. | [Adjust Script Timing](#adjust-script-timing) |
| `SA=<name>,+<ms>` / `SA=<name>,-<ms>` | Adjust total pause time of a named saved script. | [Adjust Script Timing](#adjust-script-timing) |
| `SD=<name>` | Delete a saved firmware script. | [Delete a Saved Script](#delete-a-saved-script) |
| `SL?` / `SL?=<offset>` | Discover saved script names (rev368+). | [Script List Discovery](#script-list-discovery) |
| `SP0` | Stop all active script playback. | [Stop Playback](#stop-playback) |
| `SP0=<name>` | Stop only the named active script (S3 rev 356+). | [Stop Playback](#stop-playback) |
| `SP1=<name>` | Initially play a saved script once; file can override repetition. | [Play Once](#play-once) |
| `SPR=<name>` | Initially repeat a saved script; file can override repetition. | [Repeat Playback](#repeat-playback) |
| `SR` | Start script recording. | [Start Recording](#start-recording) |
| `SR0` | Stop script recording and await save/discard. | [Stop Recording and Wait for a Name](#stop-recording-and-wait-for-a-name) |
| `SR=<name>` | Save a recorded script under a name. | [Save the Recording](#save-the-recording) |
| `SRX` | Discard a pending unsaved recording. | [Discard a Pending Recording](#discard-a-pending-recording) |
| `SS?` | Query script recording/playback status; the current Controller command gate rejects this query. | [Script Status](#script-status) |
| `ST<set-id>.<field-id>=<value>` | Write and persist a sound `.set` field (Throttle / Controller). | [Sound `.set` Field Get / Set (`ST`)](#sound-set-field-get--set-st) |
| `ST<set-id>.<field-id>?` | Read a sound `.set` field (Throttle / Controller). | [Sound `.set` Field Get / Set (`ST`)](#sound-set-field-get--set-st) |
| `T=<unix-time>` | Set firmware time from a Unix UTC timestamp. | [Manual Time Set](#manual-time-set) |
| `T?` | Query CV14-adjusted firmware clock. | [Current Time Query](#current-time-query) |
| `V` | Query semantic firmware version. | [Firmware Version](#firmware-version) |
| `VV` | Query full firmware build identifier. | [Firmware Version](#firmware-version) |
| `WIFI?` | Scan nearby Wi-Fi networks using PX/1. | [Wi-Fi Network Scan Diagnostic](#wi-fi-network-scan-diagnostic) |
| `XFER?` | Query PX/1 binary bulk-transfer support. | [PX/1 Bulk-Transfer Capability](#px1-bulk-transfer-capability) |


## Firmware script-only directive index

These tokens belong in saved firmware `.pmt` files, not in ordinary device command messages. The recordable device-control commands are listed in [Recordable Commands by Device](#recordable-commands-by-device).

| Directive / token | Purpose |
| --- | --- |
| `PAUSE` / `PAUSE <ms>` | Wait 1000 ms or the specified number of milliseconds. |
| `PAUSE AL<track>[+/-<ms>]` | Wait for the resolved audio duration with optional millisecond adjustment. |
| `PROMPT` / `PROMPT <text>` | Wait for operator acknowledgment (0–160 UTF-8 bytes). Firmware-script only; ordinary command returns `ERR:NO SCRIPT`. |
| `REPEAT` / `REPEAT n` / `REPEAT 0` | Override repetition for the active script only. |
| `LIST [<values>]` / `LIST <values>` | Define the current integer list; reset standalone RANDOM state. |
| `EACH` / `EACH RANDOM` | Traverse every entry in order or in a shuffled order. |
| `RANDOM` | Select one entry without replacement; reshuffle after exhaustion. |
| `<ITEM>` | Substitute the current loop item or standalone RANDOM selection. |
| `IF` / `ELSE IF` / `ELSE` | Select conditional branches where supported. |
| `END` | End the innermost conditional or iteration block. |
| `FORWARD`, `REVERSE`, `NEUTRAL`, `MOVING` | Locomotive boolean state tests. |
| `NOT`, `AND`, `OR`, parentheses | Boolean operators and grouping. |

See [Firmware .pmt Script Syntax](#firmware-pmt-script-syntax) for detailed syntax, ranges, supported devices and examples.
