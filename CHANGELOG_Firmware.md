# Changelog — PoorMansThrottle

## Firmware:

### Version 5.0.5
* **Web Throttle Support** Firmware supports the Webthrottle capability of PMT
* **Misc refinements and bug squashing** The code monkey has been busy (me).

### Version 5.0.4
* **Added standalone RANDOM in automation scripts** Select a single entry from a shuffled LIST without replacement, using <ITEM> across subsequent commands and audio-length pauses. Once exhausted, the pool reshuffles. Executing LIST always clears the selection and resets the pool, even when the same values are supplied. Nonempty lists also accept unbracketed comma-separated values. Existing EACH and EACH RANDOM traversal behavior is unchanged (rev383).

### Version 5.0.3
* **Added Force Lights support in automation scripts** `FL1` (enable) and `FL0` (disable) are now allowed in firmware scripts and can be recorded in Throttle mode on Classic ESP32 and ESP32-S3. On S3 they are classified as non-throttle controls. Existing Force Lights runtime safety checks remain unchanged; Controller mode still rejects these commands.
* **Improved automation script validation errors** Rejected script uploads now return the specific validation reason and the offending line number when available. This covers unsupported commands, invalid pauses, prompts, repeat and list directives, and malformed conditional blocks. Existing saved scripts are not replaced when validation fails.
* **Improved script upload diagnostics** The bulk transfer protocol retains the accepted byte offset and can now report detailed script validation errors to the app without requiring a new protocol version.

### Version 5.0.2
* **Added Chuff Puff** New Output control to synchronize smoke with steam Chuffs.
* **Fixed issue with some OTA FW Updates** Some users experienced issues flashing FW OTA.
* **Added Poor Man’s Extender (PME) support** ESP32-S3 PMT firmware can now communicate through PME mesh networks, extending wireless control of locomotives and layout devices beyond the direct Bluetooth connection. Classic ESP32 firmware retains its existing connectivity without PME support.
* **Improved connection resilience with PME** Added mesh session handling and gateway handover support to help maintain control as the app changes its connection to the extender network.
* **Added interactive firmware automation prompts** The new `PROMPT` script instruction pauses automation until the user acknowledges an optional message in the app. Pending prompts remain available when the app reconnects, and work over BLE, Wi-Fi/WebSocket and PME on supported hardware.
* **Added volume overrides for one-shot audio in automation** `AC<track>=1;<offset>` accepts an offset from -100 to +100 percent (PMTPlayer), replacing the saved volume offset for that playback without changing the persisted setting. The command is recordable, works in Throttle and Controller modes, and leaves standard AC/ACR behavior intact.
* **Added list-based firmware automation** `LIST [values]`, `EACH`, `EACH RANDOM`, `<ITEM>` and `END` support sequential or randomized traversal of integer lists. Each listed entry is visited once per traversal, including repeated values; the current item can be substituted into audio, FX, motion and pause instructions. This enables shuffled playlists, sound sequences and other reusable automations without writing each command individually.
* **Extended dynamic script validation and classification** Each active script keeps independent list and iteration state. Resolved commands are validated before execution; dynamic audio and FX instructions remain non-throttle, while other dynamic control templates conservatively claim the throttle lane on S3. Conditional and iteration blocks share a 16-level nesting limit; nested EACH blocks are not supported.
* **Added dynamic audio-length pauses in lists** `PAUSE AL<ITEM>` resolves the duration of the current track in a list. Audio-length pauses also support millisecond additions or subtractions. Scripts containing EACH must be edited rather than adjusted using SA.
* **Added named script stop command** `SP0=<name>` stops only the named firmware automation script without stopping other running scripts. APP Command output controls can now start and stop individual scripts without using a firmware FX slot. `SP0` still stops all scripts.
* **Fixed concurrent script activation** Non-throttle firmware script buttons, GPIO functions, and audio commands can now operate while a throttle script is running.
* **Improved throttle script protection** Firmware-command functions and chained FX commands are checked so that non-throttle automation cannot indirectly override the active throttle script through movement commands.
* **Fixed multi-script stop cleanup** Corrected a memory-management issue that could cause a crash when stopping multiple active scripts with shared audio resources.
* **Fixed simultaneous song and script playback** SD audio streaming now uses PSRAM read-ahead buffers and a shared DMA buffer, resolving failures when playing multiple songs and firmware automation scripts at the same time. Existing audio buffer sizes and voice capacity are preserved. Classic firmware logic is unchanged.
* **Improved audio timing in automation** The PAUSE AL command now reuses audio duration information from an already-open audio stream when available, eliminating unnecessary duplicate WAV file opens and reducing internal memory pressure.
* **Added script-local repeat control** `REPEAT <n>` overrides the playback mode for the currently running firmware script only. `REPEAT 4` runs the initial pass plus four additional passes, bare `REPEAT` repeats indefinitely, and `REPEAT 0` finishes the current pass without repeating. A finite repeat budget is not reset on each pass. REPEAT is a non-throttle, script-only instruction, is not recordable, and returns `ERR:NO SCRIPT` when invoked outside a script.
* **Added firmware runtime query** `RT` returns the elapsed time since the current boot as `A:RT=DD:HH:MM:SS`. It is a recordable, non-throttle command and continues to report uptime across app reconnections until the next device reboot.
* **Fixed remote command recording** Accepted `RY` relay commands are now captured in firmware automation recordings with their original payload and timing. Rejected sends are not recorded, and commands executed by scripts do not recursively record themselves.
* **Improved Classic SD-card discovery** Firmware automation no longer blocks command processing while attempting to initialize an unavailable SD card. Discovery runs in the background, repeated requests share a single probe, and failed probes have a 30-second retry cooldown. Script operations report storage unavailable promptly; if a card is installed, retry after discovery. Already-mounted cards remain immediately available, and S3 storage initialization is unchanged.
* **Reduced unnecessary ESP-NOW processing and serial noise** S3 rejects recognized binary frames on its standalone text-command receiver before queuing or logging them. Classic rejects malformed and non-text traffic at the same stage. Legitimate inter-device text commands remain available even when the app is disconnected.
* **Misc refinements and bug squashing** The code monkey has been busy (me).

### Version 4.0.18
* **Added Branching in Scripts**. Added the ability for branching logic in automation scripts.

### Version 4.0.17
* **Event Automation Scripts** Added automation capability for Prime Mover Start/Stop and Locomotive Start/Stop.
* **Added 'audio' folder** Now custom audio files may be placed in a folder called 'audio' and dont need to be duplicated between diesel and steam.

### Version 4.0.15
* Added new Neutral Command.
* Added new cv that controls whether or not grace shutdown will occur while automation is running. (default no grace shutdown - CV50)

### Version 4.0.13
* **Added FTP Support** PMT now supports FTP to transfer files to and from the PMT device.  This makes it easier to transfer files to and from PMT.
* **Added Poor Mans Controllers** New non Throttle firmware to handling tasks like turnout switches, sound, lights for other areas of your layout.
* **Added Non-Throttle Scripts** Non throttle scripts are scripts that do not invoke any throttle commands and can run in parallel.
* Added resilience and parallel processing for scripts

### Version 4.0.1
* **Audio Command** Now there 2 new Audio Command.  AC and ACR.

### Version 3.6.6
* **Lockout Mode** PMT now supports lockout mode so only the device that has it locked may connect to it.
* FX command refinements

### Version 3.6.5
* **Added Grade Crossing Audio Command** Grade crossing is now a selectable audio sound.

### Version 3.6.4
* **Misc refinements and bug squashing** The code monkey has been busy (me).

### Version 3.6.2
* **Added NVS version command** Added NVS? command for NVS persistence.
* **Modified Automatic Sounds**. Now horns and bells are more prototypical in automatic mode.

### Version 3.6.0
* **Added Support for ESP-NOW Protocol** With ESP-NOW protocol, PMT modules and throttles can now talk to each other. This adds ability to a whole new family of features coming in the future.
* **Added new "Remote Command" command**. Added RY command to relay a command to another device.
* **DF Player playback modification** Changed playback of DF Player mp3 files to not automatically send volume commands before playback.  Some DF Player cards had issue with this approach.

### Version 3.5.0
* **Added new Bulk transfer commands** Added Wifi? command.
* **Added support for DF Player** DF player is supported for simple sound playing.  it is Not supported for full train lifecycle audio.
* **Fixed crash on some classic ESPs** Some classic ESPs could crash under certain audio loads.
* **Made audio more stable sounding on Classic ESP's** Some Classic ESP's had audible glitches when not exhausting the 3 voice limit.

### Version 3.4.1
* **Extended PMT data protocol to handle long data** Now the firmware supports long data transfer RX/TX beyond 20 bytes.

### Version 3.3.10
* **Updated sounds commensurate of new Feather Brake Realism**. Now sounds follow new feather braking system more realistically.
 
### Version 3.3.9
* **New Model for Feather Braking** A more realistic model for Pro feather braking. If the previous feather braking was preferable set CV47=0.
* **Added overrides for Defaults for stop and BLE disconnect Grace**. Quick-Stop Full-Scale Time (CV48) and Control-Loss Grace Time(CV49).

### Version 3.3.8
* **Added min throttle for reverse** CV46 now controls min throttle for reverse.

### Version 3.3.7
* **Added automatic sounds** CV45 now controls whether or not automatic sounds play. Default is off.

### Version 3.3.6
* **Newly available FX Pattern** Allows you to tie firmware commands to FX Outputs.

### Version 3.3.3
* **Lazy Loading of SD subsystem** There are some use cases where the SD subsystem was required without audio and didn't initialize unless audio was turned on. This is now corrected. 

### Version 3.3.2
* **Lazy Loading of SD subsystem** There are some use cases where the SD subsystem was required without audio and didn't initialize unless audio was turned on. This is now corrected. 

### Version 3.3.0
** **Added script recording and playback with named scripts** single-run and repeat modes, script deletion, recorded command timing with trailing pauses, non-drifting absolute playback timing, playback status/control, graceful stop behavior, and cycle timing diagnostics for repeatability.

### Version 3.2.0
* **Over The Air Firmware Flashing** Flash all firmware AFTER this version wirelessly (Available only in the firmware for the S3 version of the ESP32 Module)
* **New on-board LED light control** Added CV21 to control the LED light output on the ESP32 card.

### Version 3.1.0
* **Individual Volume** The firmware now has the ability to modify the relative volume level of a sound vs other sounds +/-.

### Version 3.0.1
* **Audio refinements** Modified so that it prototypically obeys startup and shutdown for diesel profiles and prohibits throttle input during those times.
* **Custom file searching** modified the code to make the resolution of custom audio files more robust.
* **Logging refinements** Improved D2 SD log reliability under sustained high activity. The logger now commits buffered log data after a short idle period, while also enforcing a maximum dirty interval so logs are still flushed even when the system never becomes fully idle. Short SD writes are retained and retried instead of being dropped, reducing the chance of missing or incomplete D2 logs during busy operation.

### Version 3.0.0
* **PMT Goes Vocal** Major locomotive audio system added — Firmware 3.0.0 introduces a full motion-aware sound engine with native ESP32-S3 PMTPlayer / SD-WAV audio playback, including support for playing custom user-provided WAV sound files. The system provides throttle-synchronized diesel prime-mover startup, shutdown, idle, and notch sounds; speed-responsive steam chuffs, moving sound beds, and stationary boiler/idle sounds; managed horn/whistle, bell, and brake-squeal effects; randomized cab chatter; and custom FX-triggered sounds. The audio engine adds priority-based multi-voice playback, smooth loop and notch transitions, crossfades, overlap handling, dynamic mix/headroom management, limiter and speaker-profile tuning, and extensive CV-based audio configuration—allowing users to combine PMT’s locomotive-responsive sound engine with their own custom WAV audio.
* **FX LED pattern support expanded from 5 to 19 patterns** with fourteen new function-output lighting modes: `DITCH+`, `DITCH-`, `STROBE+`, `STROBE-`, `ROTARY+`, `ROTARY-`, `MARS+`, `MARS-`, `GYRALITE+`, `GYRALITE-`, `FIREBOX_FLICKER`, `LANTERN_FLICKER`, `DYNAMO`, and `INCANDESCENT`.
* **Paired warning-light FX modes added** for ditch lights, strobes, rotary beacons, Mars lights, and Gyralites. Each `-` variant is shifted by half of the effect cycle relative to its matching `+` variant so paired outputs can run out of phase.
* **PWM-based simulated lighting effects added** for `ROTARY+/-`, `MARS+/-`, `GYRALITE+/-`, `FIREBOX_FLICKER`, `LANTERN_FLICKER`, `DYNAMO`, and `INCANDESCENT`, providing smooth brightness changes, flicker, beacon-style motion, dynamo warm-up/variation, and incandescent warm-up behavior instead of simple binary on/off output.
* **FX pattern values expanded** so the new LED modes use function pattern values `6` through `19`, while the existing `SOLID`, `DBL_BLNK`, `FRED`, `BLINK+`, and `BLINK-` modes remain values `1` through `5`.

### Version 2.0.0
* **Shared firmware versioning expanded across the Poor Man’s firmware family**, with Throttle, Module, and Turbine firmware now reporting the shared `2.0.0` firmware version.
* **PoorMansTurbine firmware added**, providing ESC-style output control for turbine, smoke, fan, or similar accessory modules using a standard servo-style PWM signal.
* **Turbine output commands added**, including normal `F<n>` output control, immediate `F<n>*` output changes, `F?` output queries, and a timed `FQ100` quick-blast command that temporarily applies the configured quick output before returning to the requested output.
* **Turbine output tuning added** through CVs for minimum output, full output, quick-blast output, ramp duration, low-voltage output cap, and ESC PWM pin assignment.
* **Turbine battery-protection behavior added**, allowing INA219 low-voltage shutdown to force output off and low-voltage limiting to cap turbine output.
* **PoorMansModule shared firmware foundation added**, giving module-class devices the same BLE, Wi-Fi/WebSocket, identity, debug, schedule, device-name, factory-reset, and battery telemetry configuration foundation used by the throttle firmware.
* **Scheduled command execution expanded across supported firmware images** so module and turbine firmware can also run their configured ON and OFF commands when schedule conditions are met.
* **Shared command handling standardized** so version, identity, connection status, IP, time, debug, async notification, grace enable/disable, Wi-Fi, LED timing, schedule, and INA219 configuration behave more consistently across supported firmware images.
* **Manual time support added** so devices can report current time with `T?` and accept a manually supplied Unix timestamp with `T=<time>`, helping scheduled operation when network time is not available.
* **Backup WebSocket handshake support added** so a secondary controller connection can be marked as backup without taking over the active control path.
* **BLE command processing reliability improved** by queueing received commands and reporting overflow instead of processing commands directly inside the BLE write callback.
* **Battery telemetry delivery reliability improved** by pacing queued telemetry lines over BLE/WebSocket, reducing dropped or crowded battery-status updates.

### Version 1.12.7
* Fixed telemetry queueing so `TF` battery telemetry updates are sent more reliably.


### Version 1.12.6
* Added `G0` / `G1` grace-shutdown control commands so grace shutdown can be disabled or re-enabled at runtime.

### Version 1.12.5
* Changed `CV40` battery-disconnect threshold default to `1000 mV`.

### Version 1.12.4
* Improved telemetry efficiency and reduced unnecessary background work.

### Version 1.12.3
* **Scheduled operating mode** added, allowing the controller to automatically turn activity on and off at user-configured times on selected days.
* **Autonomous operation during scheduled windows** added so the train can continue following its configured start and stop schedule even when no controller is actively connected.
* **Automatic start and stop actions** added so the configured ON and OFF commands run at the exact scheduled times on enabled days.
* **Safer scheduled behavior** added by requiring a complete and valid schedule before autonomous operation can activate, helping prevent accidental or partial schedule setups from taking effect.
* **More reliable unattended operation** added by temporarily suppressing disconnect grace, BLE recovery escalation, and pending reboot-after-stop behavior while scheduled autonomous mode is active.
* **Persistent schedule settings** added so schedule enablement, days, times, and commands are saved and restored after reboot.
* **Firmware support for app-managed consisting improved** so the MAUI app can coordinate multiple throttle controllers for MU / consist operation while each firmware device continues to handle its own safe throttle, direction, connection, and state-reporting behavior.

### Version 1.12.1
* **INA219 telemetry sampling default** changed from `250 ms` to `500 ms`, reducing background sensor polling frequency so battery monitoring stays lighter-weight relative to throttle-control work.
* **INA219 telemetry publish default** changed from `1000 ms` to `10000 ms`, making battery status reporting far less chatty over BLE and WebSocket connections.
* **INA219 recovery-threshold semantics corrected** so `CV39 = 0` now means **recovery disabled / off** instead of being treated as an always-satisfied recovery condition.
* **Safer low-voltage recovery behavior** added by preventing automatic recovery when no explicit recovery threshold is configured, avoiding unintended rapid recovery after shutdown or protection events.

### Version 1.12.0
* **Battery telemetry and protection support** added, giving the throttle controller optional live battery monitoring for voltage, current, and power when an INA219 sensor is enabled.
* **Low-voltage protection behavior** added so the controller can warn, reduce available throttle, or stop output based on configured battery thresholds.
* **Battery recovery behavior** added so protection states can clear automatically after voltage recovers above the configured recovery threshold.
* **Battery-disconnect detection** added so the controller can recognize a disconnected or collapsed battery condition and report it to the app.
* **Configurable battery-monitoring settings** added through CVs, including enable/disable, sensor connection settings, telemetry timing, voltage thresholds, throttle-cap percentage, and low-voltage indicator pin assignment.
* **Low-voltage indicator output** added so users can assign a dedicated output pin to visually show low-voltage-related states.
* **Compact app telemetry updates** added for battery voltage, current, power, and protection-state flags, using shorter async messages designed to fit more reliably over BLE.
* **Safer default rollout behavior** added by leaving battery-protection thresholds inactive until the feature is explicitly configured, allowing the monitoring subsystem to be introduced without immediately changing train behavior.

### Version 1.11.0
* **New `DUAL_INPT` motor driver mode** added for dual-input H-bridge drivers such as the DRV8833. The firmware header now documents this mode as a driver model that swaps which pin receives PWM based on direction.
* **`CV1` motor driver selection expanded** so the firmware now accepts and reports `DUAL_INPT` alongside the existing `DUAL_PWM`, `PWM_DIR`, and `PWM_BIDIR` modes.
* **`CV104` / `CV105` reused as the shared two-pin interface** for both `PWM_DIR` and `DUAL_INPT`, with the internal pin naming updated to neutral `TwoPinA` / `TwoPinB` semantics instead of the older PWM-vs-direction wording.
* **Two-pin PWM attachment and safe-pin handling expanded** so both two-pin outputs are forced safe, detached, and reattached correctly when `DUAL_INPT` is active.
* **`DUAL_INPT` setup behavior added** so startup and reconfiguration initialize both two-pin outputs as safe low outputs before motion begins.
* **Hardware-state readback support added for `DUAL_INPT`** so debug and verification logic can interpret forward, reverse, stop, and throttle percentage correctly when either two-pin channel is being PWM-driven.

### Version 1.10.9
* **WebSocket hardening** improved Wi-Fi WebSocket transport handling for stronger connectivity.

### Version 1.10.7
* **Feathered braking bug fix** The firmware now accurately re-establishes the remembered throttle when speed does not reach `0`.
* **Escalated BLE advertising recovery** added with a bounded hard-recovery path that triggers if normal BLE advertising restart and watchdog recovery do not restore scanability after disconnect.
* **Safe deferred BLE recovery reboot** added so, when hard BLE recovery is required, the controller first forces a quick stop and only reboots after the locomotive has safely stopped.
* **BLE hard-recovery cancellation during socket control** added so an active WebSocket control path suppresses BLE-forced reboot behavior instead of interrupting an otherwise valid control session.
* **Improved BLE disconnect recovery state handling** added by explicitly clearing hard-recovery, watchdog, and reboot-pending state in more reconnect and disconnect transitions, reducing stale recovery-state carryover.
* **Per-function application flags support** added by extending each configurable function slot with a persisted `appFlags` value stored in non-volatile memory.
* **New function CV field for app flags** added so each function now has an additional CV-backed field for reading and writing its unsigned 32-bit application flags value.
* **Unsigned 32-bit parsing for function flags** added to validate `appFlags` writes safely before storage, preventing invalid or overflowed values from being accepted.
* **Function configuration persistence expanded** so the new per-function `appFlags` value is loaded from and saved to preferences alongside each function’s name, pin, pattern, and direction mode.
* **Version command reply behavior** changed so the `V` command now responds through the ACK/reply path using the firmware version value instead of returning only the raw version string.

### Version 1.10.4

* **Configurable function-output / lighting support** added, introducing twelve configurable function slots with default roles such as `Headlight`, `ReverseLgt`, and additional `FX` outputs for accessory lighting or other switched outputs.
* **Per-function configuration persistence** added so each function can store its own name, assigned GPIO pin, output pattern, and direction behavior in non-volatile memory and restore those settings at startup.
* **Multiple LED output patterns** added for function outputs, including `SOLID`, `DBL_BLNK`, `FRED`, `BLINK+`, and `BLINK-`, expanding the available lighting effects beyond simple on/off behavior.
* **Direction-aware function gating** added so configured outputs can be limited to forward-only, reverse-only, or both directions, allowing headlight and reverse-light style behavior to follow train direction automatically.
* **Runtime subscribed LED-output management** added, allowing configured outputs to be activated, deactivated, tracked by pin, and safely forced off when needed.
* **Blink timing configuration** added through stored settings for phase period and on-time, allowing the `BLINK+` and `BLINK-` lighting modes to be tuned at runtime instead of using only fixed timing.
* **Startup function-safe initialization** added so all configured function outputs are explicitly forced off during boot before normal operation begins, improving output safety during startup and configuration restore.
* **Onboard status LED mode cleanup** appears to be improved by refactoring the built-in LED behavior to use the same named base-pattern concepts (`Solid`, `Double_Blink`, and `FRED`) now used by the new function-lighting system, which should make status-light behavior more consistent internally.

### Version 1.9.6

* **PWM_BIDIR motor driver support** added, expanding compatibility to include single-PWM plus separate forward/reverse logic driver boards in addition to the previously supported dual-PWM and PWM-plus-direction modes. 
* **Additional motor-driver pin configuration options** added for PWM_BIDIR operation, including configurable PWM, forward, and reverse control pins. 
* **Runtime pin validation** added so unsupported GPIO assignments are rejected instead of being applied, helping prevent invalid motor-control configurations. 
* **Safer live pin remapping behavior** added by forcing a motor stop, placing outputs in a safe state, and reinitializing PWM/output pins before applying a new pin configuration. 
* **Stored pin configuration sanitizing** added during startup so invalid saved pin assignments automatically fall back to safe default pins instead of being used as-is. 
* **Expanded hardware-state readback support** added for the new PWM_BIDIR driver mode, improving internal verification of actual direction and throttle output across supported driver types. 
* **Variable-brake resume handling** appears to be improved with added logic for releasing variable brake and replaying the remembered motion target, which should make recovery from braking behavior more consistent. 

* **Major speed and efficiency enhancements** Better memory management


### Version 1.8.0

* **Wi-Fi and WebSocket control support** added as a secondary communication path alongside BLE for controller access and state updates.
* **Wi-Fi configuration options** added, including enable/disable control, stored SSID, stored password, and configurable WebSocket port settings.
* **Support for multiple motor driver types** added, including both dual-PWM drivers and PWM-plus-direction drivers for broader hardware compatibility.
* **Configurable motor control pin mapping** added to support different driver boards and wiring layouts.
* **Direction inversion option** added to simplify setup when motor wiring produces reversed movement.
* **Custom train-name BLE advertising** added, allowing the controller to broadcast a user-defined train name instead of only the default device name.
* **Improved BLE advertising recovery** added, including restart handling and watchdog-based recovery when advertising does not resume correctly after disconnect.
* **Expanded disconnect grace-period handling** added so brief connection interruptions can be tolerated before stop behavior is forced.
* **Enhanced status LED behavior** added to indicate disconnected search mode, grace mode, active connection, and RX/TX activity.
* **MTU-aware BLE notification chunking** added for more reliable delivery of longer responses and status messages.
* **Asynchronous state notification scheduling** added with separate update timing for steady-state and changing-state conditions.
* **State reporting over both BLE and WebSocket** added so live controller updates can be delivered across either connection path.
* **Dual state reporting** added to show both commanded throttle values and hardware-level throttle values.
* **Hardware readback and mismatch diagnostics** added for monitoring actual PWM output, direction state, enable-pin behavior, and expected-versus-actual motor operation.
* **Start-assist / kick-start tuning controls** added, including configurable kick throttle, duration, ramp-down behavior, and maximum apply limits.
* **Variable braking support** added with dedicated runtime brake-state handling and controlled stop behavior.
* **Improved stop and reverse sequencing** added for cleaner direction changes, safer transition timing, and more controlled recovery from braking or stop states.
* **Expanded persistent configuration storage** added to save motor, Wi-Fi, train-name, kick-start, braking, and timing settings in non-volatile memory.


### Version 1.7.0

Version **1.7.0** introduces major flexibility improvements to the firmware, including support for multiple motor driver architectures, configurable GPIO assignments, direction inversion, and expanded CV-based configuration. These changes allow the same firmware image to support a wide range of motor driver boards without recompilation.

#### New Features

##### Multiple Motor Driver Support

Firmware now supports two motor driver control architectures:

* **DUAL_PWM** – separate PWM outputs for forward and reverse
* **PWM_DIR** – a single PWM output with a direction pin

Motor driver mode can be selected at runtime.

##### Motor Driver Mode Configuration

**CV1** selects the motor driver control type.

| CV  | Function          | Values                |
| --- | ----------------- | --------------------- |
| CV1 | Motor driver mode | `DUAL_PWM`, `PWM_DIR` |

When the driver mode is changed the firmware safely:

1. Stops the motor
2. Forces motor pins to a safe state
3. Detaches PWM outputs
4. Reinitializes the hardware for the new driver type

#### Supported Motor Driver Boards

The firmware now supports a wide variety of common motor driver boards that use either the **DUAL_PWM** or **PWM_DIR** electrical control model.

| Motor Driver Board | Driver Type | Control Method                                           |
| ------------------ | ----------- | -------------------------------------------------------- |
| IBT-2 (BTS7960)    | DUAL_PWM    | Separate Forward and Reverse PWM inputs with enable pins |
| IBT-20             | DUAL_PWM    | Separate Forward and Reverse PWM inputs with enable pins |
| BTS7960 Module     | DUAL_PWM    | Separate Forward and Reverse PWM inputs with enable pins |
| Cytron MD10C       | PWM_DIR     | PWM speed control with a direction pin                   |
| Cytron MD13S       | PWM_DIR     | PWM speed control with a direction pin                   |
| Cytron MDD10A      | PWM_DIR     | PWM speed control with a direction pin                   |
| Cytron MDD3A       | PWM_DIR     | PWM speed control with a direction pin                   |
| L298N              | PWM_DIR     | PWM speed control with a direction pin                   |
| L293D              | PWM_DIR     | PWM speed control with a direction pin                   |
| MX1508             | PWM_DIR     | PWM speed control with a direction pin                   |
| TB6612FNG          | PWM_DIR     | PWM speed control with a direction pin                   |
| DRV8871 / DRV8872  | PWM_DIR     | PWM speed control with a direction pin                   |

Boards that follow either of these control models can generally be used by configuring the appropriate GPIO pins.

#### Configurable GPIO Assignments

Motor driver pins are now configurable using CV values.

| CV    | Function              |
| ----- | --------------------- |
| CV100 | Dual PWM Forward pin  |
| CV101 | Dual PWM Reverse pin  |
| CV102 | Dual PWM Enable A     |
| CV103 | Dual PWM Enable B     |
| CV104 | PWM_DIR PWM pin       |
| CV105 | PWM_DIR Direction pin |

Changing these values safely stops the motor and reinitializes the hardware configuration.

#### Direction Inversion

**CV5** allows the motor direction to be inverted.

| CV  | Function            | Values                       |
| --- | ------------------- | ---------------------------- |
| CV5 | Direction inversion | `0` = normal, `1` = inverted |

Direction inversion is applied internally within the motor output layer so that:

* throttle logic
* ramp behavior
* state queries
* kick logic

remain unaffected.

#### Train Name Configuration

The train name is now stored using **CV4**.

| CV  | Function   |
| --- | ---------- |
| CV4 | Train name |

Behavior:

* The stored name is used as the BLE advertised device name.
* If the stored name is empty, the firmware automatically advertises using the firmware name.
* Advertising updates immediately when the name changes.

#### Configuration Reset via CV

A reset trigger has been added.

| CV  | Function      |
| --- | ------------- |
| CV8 | Reset trigger |

Behavior:

* `CV8=8` wipes stored configuration and reboots the device.
* `CV8?` always returns `0`.
* CV8 is not stored in persistent memory.

#### Persistence Improvements

Additional configuration values are now stored in persistent memory:

* Motor driver mode (CV1)
* Direction inversion (CV5)
* GPIO assignments (CV100–CV105)
* Train name (CV4)

The configuration storage schema has been expanded to support these settings.

Existing installations automatically migrate to the new configuration format.

#### Safety Improvements

##### Safe Hardware Reconfiguration

When motor mode or GPIO assignments are changed the firmware now:

1. Stops the motor immediately
2. Forces all motor-related pins into a safe state
3. Detaches PWM outputs
4. Reinitializes the hardware configuration

This prevents unintended motor activation during configuration changes.

##### Improved Boot Safety

Startup initialization order has been improved:

1. Load configuration from persistent storage
2. Force motor pins into a safe state
3. Configure motor driver pins
4. Initialize PWM outputs

This ensures safe hardware initialization when configurable GPIO assignments are used.

#### Internal Architecture Improvements

##### Motor Driver Abstraction

Motor output control is now separated by driver type. This architecture allows additional motor driver types to be added in future firmware versions with minimal changes to the throttle and ramp logic.

##### Hardware State Monitoring Enhancements

Hardware monitoring and debug comparison logic have been updated to properly interpret driver-specific behavior and direction inversion.

#### Compatibility Notes

* Default configuration behavior remains unchanged for standard setups.
* Existing installations automatically migrate to the updated configuration schema.
* The firmware now supports a significantly wider range of motor driver boards through runtime configuration.


---


### Version 1.6.2

* Added invalid command message error replies
* Minor bug fixes


---


### Version 1.6.1

* **Initial public release** of the ESP32 BLE-based train throttle controller.
* **BLE wireless throttle control** using a custom GATT service for command input and status notifications.
* **Secure connection handshake system** that requires a validated client before motion control is accepted.
* **Real-time throttle and direction control** for forward and reverse operation.
* **Dual ramping profiles** providing both realistic momentum-style acceleration and faster response control modes.
* **Smooth non-linear acceleration and deceleration engine** using integer-based easing for consistent motion without floating-point math.
* **Stop-first reversing logic** that forces the throttle to zero and waits a safety delay before reversing direction.
* **Multiple stopping behaviors** including fast stop and controlled braking-style deceleration.
* **Motor output shaping** through configurable **minimum-start floor** and **maximum ceiling limit** to better match motor characteristics.
* **Start-assist (“kick”) system** to help motors overcome static friction when starting from a stop.
* **Configurable train name broadcasting** so each throttle can advertise a custom identifier over BLE.
* **Persistent configuration storage** so tuning parameters survive power cycling.
* **Connection-loss safety system** with reconnection grace period followed by automatic emergency stop and control lockout.
* **Hardware state monitoring and reporting** including both commanded state and measured PWM output state.
* **Status LED system** providing visual feedback for searching, connected, and BLE activity states.
* **Built-in diagnostic and debug logging mode** with timestamped serial output and hardware/state comparison monitoring.
* **Periodic hardware verification system** capable of detecting mismatches between stored throttle state and actual PWM output.
* **Maintenance features** including configuration reset and system reboot capabilities.
