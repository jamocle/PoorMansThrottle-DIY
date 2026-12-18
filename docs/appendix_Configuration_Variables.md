# Poor Man's Throttle (PMT) – CV Configuration Reference

**Firmware Version:** 5.0.0 rev362
**Platform:** ESP32 PMT device firmware: Throttle / Controller, Module, and Turbine

---

# Overview

Poor Man's Throttle firmware uses **Configuration Variables (CVs)** to store device settings such as device name, Wi-Fi/WebSocket settings, battery telemetry, low-voltage behavior, schedules, throttle motor-driver settings, function outputs, and turbine output settings.

CVs are read and modified through the **Terminal** inside the PMT application. They can be sent over the active command transport, such as **BLE** or **Wi-Fi/WebSocket**, when that transport is connected and the device accepts commands.

Most CV values are persisted in ESP32 non-volatile storage, so they survive power-off and reboot.

**Exception:** `CV8` is a factory-reset trigger. It is not stored as a normal setting.

---

# Device Scope

PMT firmware 5.0.0 is shared across more than one device type. Some CVs are shared, while others only apply to a specific firmware image or operating mode.

`PoorMansThrottle` supports two persisted operating modes selected by `CV19`: **Throttle** (`CV19=1`) and **Controller** (`CV19=2`). Controller mode uses the same PoorMansThrottle CV command namespace and the same normal app CV Backup profile. It does not provide locomotive motor-control runtime behavior: locomotive motor commands are rejected and unsolicited locomotive hardware-state notifications are suppressed.

| Device Type / Mode | Meaning |
| --- | --- |
| **Throttle** | `PoorMansThrottle` firmware in locomotive throttle mode (`CV19=1`). Controls a motor driver and optional function outputs. |
| **Controller** | `PoorMansThrottle` firmware in Controller mode (`CV19=2`). Retains CV configuration, audio, function-output, communication, schedule, telemetry, and Backup support, while locomotive motor-control commands and locomotive hardware-state streaming are disabled. |
| **Module** | Shared PMT module firmware foundation. Uses the shared communication, identity, Wi-Fi, schedule, and telemetry configuration foundation. |
| **Turbine** | ESC-style output firmware for turbine, fan, smoke, blower, or similar accessory output. |

**Important:** The same CV number can have a different meaning in different firmware images. For example, `CV5` is direction inversion in the PoorMansThrottle CV namespace, but quick-output percentage on a Turbine. Controller mode shares the PoorMansThrottle CV namespace; where a CV controls locomotive motor behavior, the value can still be queried, stored, backed up, and restored in Controller mode even though the locomotive runtime effect is inactive.

---

# Using the PMT Terminal

1. Open the **PMT application**.
2. Connect to the PMT device.
3. Let the app complete the normal device handshake. If shared `CV18` Require PIN is active, the connection must also complete the `PIN:<pin>` factor before protected commands are authorized.
4. Open the **Terminal**.
5. Enter the desired command.
6. Press **Send**.

The device will respond with either the current value, a confirmation, or an error.

---

# CV Command Format

## Query a CV

```text
CV<number>?
```

Example:

```text
CV2?
```

Typical response:

```text
A:CV2=0
```

### Bulk query a CV (firmware 3.4.1+)

```text
CV<number>?*
```

`CV<number>?*` requests the value through PX/1 resource `CvValue` (`3`) instead of carrying the value in the ordinary text response. The firmware uses `A:CV<number>=*` as both the ready marker and the completion marker; transaction state distinguishes the two. The PX header `value` field carries the CV number and the payload carries the CV value bytes.

A zero-byte payload is valid success. `CV12?*` intentionally returns zero bytes so the Wi-Fi password is not exposed.

---

## Set a CV

```text
CV<number>=<value>
```

Example:

```text
CV2=25
```

Typical response:

```text
A:CV2=25
```

### Bulk write a CV (firmware 3.4.1+)

```text
CV<number>=*
```

After the firmware replies `A:CV<number>=*` to indicate readiness, send the value through PX/1 resource `CvValue` (`3`) with the CV number in the PX header `value` field. A second `A:CV<number>=*` confirms successful completion.

The ordinary `CV<number>=<value>` form remains supported and is the compatibility path for older firmware.

---

# Important Notes

* Invalid CV values return `ERR:<command>`.
* Most CV changes are saved automatically after a short delay.
* `PS1` enables persist-only staging: valid CV writes are saved but not applied live. `PS0` leaves staging mode, but already staged values still require a reboot before they take effect. Use `PS?` to check the mode.
* Some CV changes reinitialize network services, telemetry services, outputs, or pins.
* Pin CVs accept only the firmware's allowed runtime GPIO list.
* Wi-Fi password `CV12` is not exposed by the legacy text query. `CV12?` returns `ERR`. Firmware 3.4.1+ also accepts `CV12?*` as a bulk query; it succeeds with a zero-byte `CvValue` payload so the password is still not exposed.
* Security PIN `CV17` is also secret. `CV17?` returns `ERR`. `CV17=<pin>` sets/replaces it and `CV17=` clears it only while Require PIN is off; when CV18 is on, CV17 writes return `ERR:CV17`.
* `CV18` Require PIN defaults to `0`. OFF -> ON requires `CV18=1:<pin>` and ON -> OFF requires `CV18=0:<pin>`, where `<pin>` must match CV17. Plain `CV18=0` is accepted only when Require PIN is already off. A query returns `0` whenever CV17 is blank.
* Querying unset schedule values such as `CV302?`, `CV303?`, `CV304?`, or `CV305?` can return `ERR` until those values are configured.
* `CV8=8` wipes saved configuration and reboots the device.
* Use the app configuration screens when available. The terminal is best for advanced setup, recovery, diagnostics, and features not exposed in the UI.

---

# Availability Legend

| Availability | Meaning |
| --- | --- |
| **All** | Shared CV available on Throttle, Controller, Module, and Turbine firmware/modes. |
| **Throttle / Controller** | CV is implemented by `PoorMansThrottle` firmware and is available in both operating modes. A locomotive motor-specific runtime effect may still apply only in Throttle mode. |
| **Throttle** | Runtime feature is meaningful only in locomotive Throttle mode. Where specifically documented, the underlying CV can still be queried, stored, backed up, and restored in Controller mode. |
| **Controller** | Runtime feature is specific to Controller mode. |
| **Turbine** | Available only on PoorMansTurbine firmware. |
| **Module** | Available only on module firmware. In firmware 3.3.0, Module uses the shared CV set and has no module-specific CVs in this appendix. |

---

# Shared CVs

These CVs are part of the shared PMT firmware foundation.

| CV | Availability | Purpose | Values / Default | Description |
| ---: | --- | --- | --- | --- |
| **CV4** | All | Device / Component Name | Up to 29 letters, digits, and spaces / blank | Sets the device name used for identity and advertising. Leading/trailing spaces are trimmed; values longer than 29 characters are truncated to 29 characters; characters other than letters, digits, and spaces are rejected. For a throttle, this is normally the train name shown by the app. |
| **CV8** | All | Factory Reset Trigger | Must write `8` | `CV8=8` wipes saved configuration and reboots the ESP32. Not persisted as a normal setting and does not advance the `NVS?` configuration revision. Clearing the namespace also resets that revision to `0`. |
| **CV10** | All | Wi-Fi Enable | `0`, `1` / `0` | Enables or disables Wi-Fi/WebSocket service when configured. On hardware where the firmware resource guard does not allow concurrent Wi-Fi and audio, setting `CV10=1` while `CV400=1` disables audio (`CV400=0`). |
| **CV11** | All | Wi-Fi SSID | Text / blank | Wi-Fi network name. |
| **CV12** | All | Wi-Fi Password | Text / blank | The legacy text query `CV12?` returns `ERR`. On firmware 3.4.1+, `CV12?*` is a valid bulk query but intentionally returns a zero-byte value payload. |
| **CV13** | All | WebSocket Port | `1 – 65535` / `81` | WebSocket server port. |
| **CV14** | All | UTC Offset | `-24` to `+24` hours / `0` | Stored time offset from UTC. Supports whole hours and one decimal place, such as `-5`, `+1`, or `+5.5`. CV14 writes are explicitly excluded from the `NVS?` configuration revision. |
| **CV15** | All | OTA Allow Downgrade | `0`, `1` / `0` | Controls downgrade protection for supported ESP32-S3 Throttle OTA. `0` rejects a catalog `latest` semantic version older than the firmware currently running; `1` permits OTA to install that older catalog `latest`. This does not select an arbitrary historical version; use the USB installer when a specific version or recovery image must be chosen. |
| **CV16** | All | ESP-NOW Enable | `0`, `1` / `1` | Enables or disables direct PMT-to-PMT ESP-NOW relay support. ESP-NOW does not require the device to join a Wi-Fi router. On low-resource Classic ESP32 hardware using the PMTPlayer backend, PMTPlayer and the protected radio features cannot run together; see [Wi-Fi and ESP-NOW Control](#wi-fi-and-esp-now-control). |
| **CV17** | All | Security PIN | Trimmed, case-sensitive text / blank | Shared security PIN used by the optional connection PIN factor. `CV17=<pin>` sets/replaces it and `CV17=` clears it only while CV18 is off. While Require PIN is on, all CV17 writes return `ERR:CV17`. `CV17?` returns `ERR` so the stored PIN is never disclosed. |
| **CV18** | All | Require PIN | `0`, `0:<pin>`, or `1:<pin>` / `0` | OFF -> ON requires `CV18=1:<pin>` and ON -> OFF requires `CV18=0:<pin>`; the PIN must match CV17. Plain `CV18=0` is only a no-op success when already off. `CV18?` reports `1` only when Require PIN is enabled and CV17 is non-blank. When effective, `PIN:<pin>` must pass before the normal identity token. |
| **CV20** | All | LED Blink Timing | `<periodMs>,<onMs>` / `1000,250` | Blink timing used by `BLINK+` and `BLINK-` style LED outputs. `periodMs` must be `1 – 60000`; `onMs` must be `1 – periodMs`. |
| **CV21** | All | Onboard LED Output Gate | `0`, `1`, `2` / `1` | Final hardware-output gate for the firmware-controlled onboard status LED. `0` forces the onboard LED output off. `1` passes the LED state currently proposed by the firmware, including its current color and blink pattern. `2` forces the onboard LED output off while either BLE or WebSocket control is connected and passes the proposed LED state while disconnected. The LED state machine continues running while output is gated. |
| **CV30** | All | INA219 Enable | `0`, `1` / `0` | Enables or disables optional INA219 battery telemetry. Disabled by default. |
| **CV31** | All where pin adapter exists | INA219 SDA Pin | Classic `16`; S3 `17` | I²C SDA pin used by the INA219. |
| **CV32** | All where pin adapter exists | INA219 SCL Pin | Classic `17`; S3 `18` | I²C SCL pin used by the INA219. |
| **CV33** | All | INA219 I²C Address | `64 – 79` / `64` | Decimal I²C address. `64` corresponds to `0x40`. |
| **CV34** | All | INA219 Sample Interval | `50 – 60000 ms` / `500` | How often the firmware samples INA219 measurements. |
| **CV35** | All | INA219 Publish Interval | `100 – 60000 ms` / `10000` | How often battery telemetry is published while enabled. |
| **CV36** | All | Low-Voltage Warn Threshold | `0 – 50000 mV` / `0` | Warning threshold. `0` disables this threshold. |
| **CV37** | All | Low-Voltage Limit Threshold | `0 – 50000 mV` / `0` | Threshold that activates output limiting. `0` disables this threshold. |
| **CV38** | All | Low-Voltage Shutdown Threshold | `0 – 50000 mV` / `0` | Threshold that forces shutdown/stop behavior. `0` disables this threshold. |
| **CV39** | All | Recovery Threshold | `0 – 50000 mV` / `0` | Hysteresis threshold used to recover from low-voltage states. `0` disables automatic recovery. |
| **CV40** | All | Disconnect Threshold | `0 – 50000 mV` / `1000` | Threshold used to infer a disconnected or collapsed battery/supply. `0` disables this threshold. |
| **CV42** | All where pin adapter exists | Low-Voltage LED Pin | Allowed runtime GPIO or `0` / `0` | Optional LED output used to indicate low-voltage state. `0` means unassigned. |
| **CV300** | All | Schedule Enable | `0`, `1` / `0` | Enables or disables scheduled operation. |
| **CV301** | All | Schedule Weekday Bitmask | `0 – 127` / `0` | Day mask using Sunday=`1`, Monday=`2`, Tuesday=`4`, Wednesday=`8`, Thursday=`16`, Friday=`32`, Saturday=`64`. |
| **CV302** | All | Schedule ON Time | Strict `HH:MM` / unset | Scheduled ON boundary on the **CV14-adjusted firmware clock**. Query returns `ERR` when unset. |
| **CV303** | All | Schedule OFF Time | Strict `HH:MM` / unset | Scheduled OFF boundary on the **CV14-adjusted firmware clock**. Query returns `ERR` when unset. |
| **CV304** | All | Schedule ON Command | Command text / blank | Command executed at the scheduled ON boundary. Query returns `ERR` when blank. |
| **CV305** | All | Schedule OFF Command | Command text / blank | Command executed at the scheduled OFF boundary. Query returns `ERR` when blank. |

## Shared Connection PIN Security

Firmware 3.6.6 revision 331 provides shared PIN authorization for Throttle, Module, and Turbine firmware.

The stored PIN is `CV17`. Leading and trailing whitespace is trimmed, comparisons are case-sensitive, and a blank value means no PIN is configured.

```text
CV17=MyPin123
```

The stored value is intentionally not readable:

```text
CV17?
ERR:CV17
```

CV17 may be set, replaced, or cleared only while Require PIN is off. When CV18 is on, every CV17 write returns `ERR:CV17`. To change a locked device PIN, first unlock with the current PIN, then write CV17, then optionally lock again with the new PIN.

Require PIN is `CV18` and defaults to `0`.

Lock:

```text
CV18=1:MyPin123
```

Unlock:

```text
CV18=0:MyPin123
```

Both state transitions require the stored CV17 PIN to match. A missing or incorrect PIN returns `ERR:CV18` and leaves the current state unchanged. Plain `CV18=0` is accepted only as a no-op when Require PIN is already off; this keeps reset/restore scripts safe without providing an unauthenticated unlock path.

When Require PIN is effective, `PIN:<pin>` must succeed before the normal `I,<token>` / `IB,<token>` identity transaction. Sending identity first returns `ERR:PIN`; after `ACK:PIN`, resend the identity transaction to obtain `I:CONNECTED`.

After authorization is complete, `PIN:<pin>` is verification-only and does not alter the established session whether it succeeds or fails.

`CV8=8` clears the saved NVS configuration, including CV17 and CV18.

---

## Shared Audio CVs

The `CV400–CV431` bank is stored by the shared CV layer. In `PoorMansThrottle`, these CVs configure audio in both Throttle and Controller modes. Controller mode keeps the audio and CV command paths active even though locomotive motor-control commands are disabled. Module and Turbine firmware can store the shared values, but that does not create PoorMansThrottle locomotive/controller sound playback.

| CV | Purpose | Values / Default | What it means |
| ---: | --- | --- | --- |
| **CV400** | Audio Enable | `0`, `1` / `0` | `0` disables audio; `1` enables it. On hardware where the firmware resource guard does not allow concurrent Wi-Fi and audio, setting `CV400=1` while `CV10=1` disables Wi-Fi (`CV10=0`). |
| **CV401** | PMTPlayer Sound Mode | `0`, `2`, `3` / `2` | `0=None`, `2=Diesel`, `3=Steam`. For PMTPlayer, select `2` or `3` before changing custom audio pins or tuning values. |
| **CV402** | Master Volume | `0..30` / `15` | Overall PMTPlayer volume. |
| **CV403** | SD Chip Select (CS) | Classic `21`; S3 `10` | GPIO used for the microSD CS signal. |
| **CV404** | SD SCK | Classic `-1`; S3 `11` | **Classic `-1` means use the Arduino/core default SPI SCK, effective GPIO18.** |
| **CV405** | SD MISO | Classic `-1`; S3 `8` | **Classic `-1` means use the Arduino/core default SPI MISO, effective GPIO19.** |
| **CV406** | SD MOSI | Classic `-1`; S3 `9` | **Classic `-1` means use the Arduino/core default SPI MOSI, effective GPIO23.** |
| **CV407** | I2S BCLK | Classic `13`; S3 `12` | Bit-clock pin to the I2S amplifier (recommended NS4168; MAX98357A supported alternative). |
| **CV408** | I2S LRCLK / WS | Classic `12`; S3 `13` | Left/right word-clock pin to the I2S amplifier (recommended NS4168; MAX98357A supported alternative). |
| **CV409** | I2S DIN | `14` | Digital-audio data pin to the I2S amplifier (recommended NS4168; MAX98357A supported alternative). |
| **CV410** | Default Audio Priority | `0..100` / `30` | Default priority for audio requests. |
| **CV411** | Conflict Policy | `0..2` / `1` | `0=IgnoreLowerPriority`, `1=InterruptThenResume`, `2=ReplaceSameGroup`. |
| **CV412** | Startup Delay | `0..10000 ms` / `0` | Delay after audio startup. |
| **CV413** | Shutdown Delay | `0..10000 ms` / `0` | Delay before audio shutdown completes. |
| **CV414** | Amplifier Enable Pin | `-1` or valid output GPIO / `-1` | Optional amplifier enable control. |
| **CV415** | Amplifier Mute Pin | `-1` or valid output GPIO / `-1` | Optional amplifier mute control. |
| **CV416** | Amplifier Standby Pin | `-1` or valid output GPIO / `-1` | Optional amplifier standby control. |
| **CV417** | Fault Input Pin | `-1` or valid input GPIO / `-1` | Optional amplifier fault/status input. |
| **CV418** | PMTPlayer Profile | `0..3` / `3` | `0=Conservative`, `1=Balanced`, `2=Loud`, `3=use the explicit advanced CV values below. Selecting profile `0`, `1`, or `2` reapplies that profile's predefined advanced audio settings across `CV419–CV429`; profile `3` preserves explicit advanced values. |
| **CV419** | WAV Gain | `1..12` / `1` | PMTPlayer WAV gain. |
| **CV420** | Output Headroom | `50..100%` / `100` | Output headroom percentage. |
| **CV421** | Limiter / Loudness Mode | `0..10` / `10` | PMTPlayer limiter/loudness setting. |
| **CV422** | Speaker Size Profile | `0..2` / `2` | `0=large`, `1=medium`, `2=small`. Writing `CV422` switches `CV418` to explicit profile `3` and automatically refreshes `CV421`: speaker size `0` sets `CV421=3`; sizes `1` or `2` set `CV421=10`. |
| **CV423** | Maximum Active Voices | `0..255` / board default | `0` means use the board default; current defaults are Classic `3`, S3 `13`. |
| **CV424** | Overlap Mode | effective `0..2` / `1` | PMTPlayer overlap behavior. |
| **CV425** | Async Overlap Start | `0`, `1` / `1` | Enables asynchronous overlap start. |
| **CV426** | Start Prime Bytes | `0..16384` / `12288` | Initial audio-buffer priming target. |
| **CV427** | Overlap Prime Bytes | `0..16384` / `0` | Overlap-stream priming target. |
| **CV428** | Mixer Attenuation | `25..100%` / `100` | Mixer attenuation percentage. |
| **CV429** | Clip Telemetry | `0`, `1` / default constant `1`; normal non-verbose builds normalize to `0` | Diagnostic request. In verbose-audio-diagnostic builds, `0`/`1` controls clip telemetry. In normal non-verbose builds, firmware normalizes this CV to `0`, so clip telemetry remains disabled. |
| **CV430** | PMTPlayer Learned Attenuation Enable | `0`, `1` / `0` | `0` bypasses persisted learned attenuation and disables self-heal learning/persistence without deleting existing `.csh` history. `1` enables applying persisted learned attenuation and self-heal learning/persistence for eligible non-transparent PMTPlayer playback. `CV430` is independent of `CV418` profiles. |
| **CV431** | Audio Sampling Rate | `0`, `1` / `0` | `0` uses the normal/legacy PMTPlayer audio path. `1` enables source compatibility for both 22.05 kHz and 44.1 kHz mono 16-bit PCM WAV files. `CV431` is independent of `CV418` profiles and is latched when PMTPlayer audio first loads; later writes are persisted for the next boot/audio initialization and do not alter the current audio session. |

### Classic `-1` SPI sentinel behavior

For Classic ESP32-WROOM PMTPlayer, `CV404`, `CV405`, and `CV406` intentionally store `-1`. In `PmtCardReader`, explicit `SPI.begin(sck, miso, mosi, cs)` remapping occurs only when **all three values are non-negative**. With the Classic `-1/-1/-1` defaults, PMT leaves the global Arduino `SPI` bus on its core defaults and opens the SD card using the configured chip-select pin.

| CV | Stored Classic default | Effective Classic pin |
|---:|---:|---:|
| `CV404` | `-1` | SCK `GPIO18` |
| `CV405` | `-1` | MISO `GPIO19` |
| `CV406` | `-1` | MOSI `GPIO23` |

The `-1` values mean **use the Arduino/core default SPI mapping**, not “no SD connection.”

---

# Throttle-Specific CVs

These CVs are implemented by **PoorMansThrottle firmware**. They can be queried, written, backed up, and restored in both **Throttle** and **Controller** operating modes. CVs whose purpose is specifically locomotive motion, motor-driver output, Force Lights, braking, quick-stop, or motion-derived sound still have their runtime effect only in Throttle mode because Controller mode rejects locomotive motor-control commands and does not stream locomotive motor hardware state.

| CV | Purpose | Values / Default | Description |
| ---: | --- | --- | --- |
| **CV1** | Motor Driver Mode | `DUAL_PWM`, `PWM_DIR`, `PWM_BIDIR`, `DUAL_INPT` / `DUAL_PWM` | Selects the motor-driver control style. |
| **CV2** | Forward Minimum Start / Floor | `0 – 100` / `0` | Forward minimum hardware output when a non-zero mapped throttle is commanded. Reverse also uses CV2 when `CV46=0`. |
| **CV3** | Maximum Output / Ceiling | `0 – 100` / `100` | Caps maximum motor output. `0` means no ceiling cap, which behaves as `100`. |
| **CV5** | Direction Inversion | `0`, `1` / `0` | Reverses motor direction logic. |
| **CV6** | Async Notify, Steady | `50 – 10000 ms` / `10000` | State update interval when throttle is steady. |
| **CV7** | Async Notify, Changing | `50 – 10000 ms` / `500` | State update interval while throttle is changing or ramping. |
| **CV9** | Kick Configuration | `<throttle>,<ms>,<rampDownMs>,<maxApply>` / `0,0,80,15` | Start-assist kick used when starting from stop at low throttle. |
| **CV19** | Operating Mode | `1`, `2` / `1` (`0` can be reported on a fresh, not-yet-configured device) | `1=Throttle`, `2=Controller`. The value is persisted and selected at boot. Writing `CV19=2` acknowledges the change and restarts into the Controller BLE profile. Writing `CV19=1` persists Throttle mode for the next boot. |
| **CV41** | Low-Voltage Throttle Cap | `0 – 100` / `25` | Maximum allowed mapped throttle while low-voltage limiting is active. |
| **CV43** | Locomotive Background Audio | `0`, `1` / `0` | Enables automatic locomotive background sound such as prime-mover or steam background behavior when PMTPlayer audio is enabled. |
| **CV44** | Force Lights PWM | `0` (AUTO) or safe explicit raw PWM / `0` | Raw stopped hardware PWM used when runtime command `FL1` is enabled. AUTO uses the effective minimum-start value for the last logical travel direction minus 3. An explicit value is constrained below the smaller effective forward/reverse start floor. |
| **CV45** | Automatic Horn/Bell Sounds | `0`, `1` / `0` | Enables automatic operating cues from real locomotive motion transitions. `0` disables the feature; `1` enables it. Requires PMTPlayer audio (`CV400=1`) but does not require locomotive background audio (`CV43=1`). |
| **CV46** | Reverse Minimum Start Override | `0 – 100` / `0` | Reverse minimum-start floor. `0` means inherit the current CV2 value dynamically; `CV46?` still reports the stored raw value `0`. Values `1 – 100` set an explicit reverse minimum-start floor. |
| **CV47** | Feather Brake Mode | `0`, `1` / `1` | Selects the `B1..B100` feather-brake model. `0` = Simple; `1` = Realistic. |
| **CV48** | Quick-Stop Full-Scale Time | `1 – 60000 ms` / `3000` | Full-scale duration used by the existing `QUICKSTOP` ramp, including normal `S` stops and the forced quick-stop that begins after control-loss grace expires. |
| **CV49** | Control-Loss Grace Time | `0 – 60000 ms` / `15000` | Grace duration after qualifying control loss before the existing forced quick-stop path begins. `0` disables control-loss grace shutdown; while CV49 is `0`, `G1` cannot enable it. |
| **CV50** | Disable Grace While Automation Runs | `0`, `1` / `1` | Global automation protection. `1` (default) suppresses grace shutdown while any firmware automation/script is actively running; this overrides other grace deciders for the duration of playback. `0` allows normal grace behavior during automation. When no automation is running, CV50 is ignored. |
| **CV51** | Event Automation Script Enable Mask | `0 – 15` / `0` | Enables the four optional S3 Throttle event scripts independently: bit 0 (`1`) `pmstart.pmt`, bit 1 (`2`) `pmstop.pmt`, bit 2 (`4`) `locstart.pmt`, bit 3 (`8`) `locstop.pmt`. Values are additive. |
| **CV90** | Motor PWM Frequency Curve | `2`, `4`, `6`, or `12` digits / `202020202020` | Controls motor PWM frequency from `1–40 kHz` across six throttle anchors. Short forms expand to the canonical six-point curve. |
| **CV98** | Steam Chuff-Rate Curve, Low-Speed Anchors | 12 digits / `010510152025` | Six two-digit cadence values for speeds `1,5,10,15,20,25%`. `01..99` means 1..99%; `00` means 100%. |
| **CV99** | Steam Chuff-Rate Curve, High-Speed Anchors | 12 digits / `355065809000` | Six two-digit cadence values for speeds `35,50,65,80,90,100%`. Firmware interpolates between anchors. These values change chuff cadence, not locomotive speed. |
| **CV100** | Dual PWM Forward Pin | Classic `25`; S3 `6` | Forward PWM pin for `DUAL_PWM`. |
| **CV101** | Dual PWM Reverse Pin | Classic `26`; S3 `7` | Reverse PWM pin for `DUAL_PWM`. |
| **CV102** | Dual PWM Enable A | Classic `27`; S3 `4` | Enable pin A for `DUAL_PWM`. |
| **CV103** | Dual PWM Enable B | Classic `33`; S3 `5` | Enable pin B for `DUAL_PWM`. |
| **CV104** | Two-Pin A | Classic `25`; S3 `6` | Shared two-pin control input A. Used as PWM in `PWM_DIR` and as input A in `DUAL_INPT`. |
| **CV105** | Two-Pin B | Classic `26`; S3 `7` | Shared two-pin control input B. Used as direction in `PWM_DIR` and as input B in `DUAL_INPT`. |
| **CV106** | PWM_BIDIR PWM / Enable Pin | Classic `25`; S3 `6` | PWM/enable pin for `PWM_BIDIR`. |
| **CV107** | PWM_BIDIR Forward Pin | Classic `27`; S3 `4` | Forward logic pin for `PWM_BIDIR`. |
| **CV108** | PWM_BIDIR Reverse Pin | Classic `33`; S3 `5` | Reverse logic pin for `PWM_BIDIR`. |

## CV44 — Force Lights PWM

CV44 is implemented by **PoorMansThrottle firmware** and can be queried, stored, backed up, and restored in both Throttle and Controller modes. Its Force Lights runtime behavior is available only in Throttle mode because Controller mode rejects `FL...` commands. In Throttle mode, CV44 configures the physical motor-driver PWM that can remain active after the logical throttle has reached STOP so locomotive lights powered in parallel with the motor can remain on.

This is used in conjunctiopn with FL1/FL0 commands. The purpose of these commands is to send voltage through the motor driver to light LED's in the engine but not move the motor block motors.  This is used to mimmic Light on/off behavior when all of PMT is installed in a training car and all that is senty to the engine is motor power.
The runtime commands are:

```text
FL1
FL0
```

`FL1` enables Force Lights and `FL0` disables it. The enable state is runtime-only and is not persisted across reboot.

CV44 behavior:

* `CV44=0` is the default and selects **AUTO**. The effective Force Lights PWM is the effective minimum-start value for the **last logical travel direction** minus `3`. Forward uses CV2. Reverse uses CV46 when CV46 is non-zero, otherwise it inherits CV2.
* A non-zero CV44 is an explicit **raw hardware PWM percentage**. It bypasses normal minimum-start remapping.
* An explicit CV44 is constrained below the smaller effective forward/reverse minimum-start floor so stopped lighting cannot accidentally reach a movement threshold in either direction. The absolute maximum explicit value remains `99`.
* `FL1` is accepted only when the effective minimum-start value for the last logical travel direction is greater than `9`.
* If CV2 or CV46 changes so an existing explicit CV44 is above the new safe limit, CV44 is clamped down to the safe limit.
* If configuration changes leave no direction with an effective minimum-start value greater than `9`, active Force Lights is disabled. Stopped Force Lights output is recalculated immediately when CV2, CV46, or CV44 changes.
* `CV44?` returns the stored CV44 setting. In AUTO mode it returns `0`; it does not return the calculated directional PWM value.

Example:

```text
CV2=25
CV46=0
CV44=0
FL1
```

With those settings, reverse inherits CV2, so AUTO resolves the stopped hardware PWM to `22` after either forward or reverse travel. If CV46 is given an explicit reverse minimum, AUTO instead uses that reverse minimum minus `3` after reverse travel.

Force Lights does not change the logical stopped state. While active at stop:

* the `?` hardware query can report a real output such as `HW-STOPPED M0 HW22`;
* stored/logical state remains STOP/0;
* normal asynchronous `A:` state notification remains `A:HW-STOPPED M0 HW0`.

INA219 battery-disconnect and shutdown protection remain authoritative and can force the motor output fully off even when Force Lights is enabled.

---

## CV45 — Automatic Horn/Bell Sounds. (**Not supported on Classic ESP32**)

CV45 is implemented by **PoorMansThrottle firmware** and can be queried, stored, backed up, and restored in both Throttle and Controller modes. Its automatic motion-cue behavior is meaningful only in Throttle mode because Controller mode has no locomotive motor motion state. In Throttle mode, CV45 enables automatic horn/whistle and bell cues based on the locomotive's **actual applied motion state**, rather than merely on receipt of a direction or speed command.

CV45 behavior:

* `CV45=0` is the default and disables automatic horn/bell cues.
* `CV45=1` enables automatic horn/bell cues. (**Not supported on Classic ESP32**)
* PMTPlayer audio must be enabled with `CV400=1`.
* `CV43` is **not required**. The prime mover, steam background, chuffs, and other locomotive background audio can remain disabled with `CV43=0` while CV45 automatic horn/bell cues continue to operate.
* Manual horn or bell operation takes precedence. If the operator manually requests the horn or bell while an automatic sequence is active, the automatic sequence is cancelled so it cannot later turn off the manually held sound.

Automatic motion cues:

| Motion event | Automatic cue |
| --- | --- |
| Actual STOP → forward motion | Bell + **2** horn/whistle blasts |
| Actual moving → STOP | **1** horn/whistle blast after the locomotive reaches stop |
| Actual STOP → reverse motion | Bell + **3** horn/whistle blasts |
| Forward motion → stop-first reversal → reverse motion | Intermediate stop cue is suppressed; reverse departure gets bell + **3** horn/whistle blasts |

The automatic sequence uses the normal PMTPlayer bell and managed three-part horn/whistle assets:

```text
0202.wav  Bell
0211.wav  Horn/whistle start
0212.wav  Horn/whistle sustain
0213.wav  Horn/whistle release
```

The selected PMTPlayer sound root determines whether the diesel or steam versions of those files are used.

The automatic horn timing is non-blocking. Each automatic blast is approximately `600 ms`, the gap between blasts is approximately `350 ms`, and departure sequences keep the bell active for approximately `750 ms` after the final horn/whistle blast.

Example setup with automatic sounds enabled and prime-mover/background audio disabled:

```text
CV400=1
CV43=0
CV45=1
```

To disable the feature again:

```text
CV45=0
```

A normal safety or forced stop is not treated as an operator-requested automatic stop cue. Stop-first direction reversal is also handled specially so the temporary zero-speed state does not add an extra one-blast stop cue before the reverse departure sequence.

---

## CV47 — Feather Brake Mode

CV47 is implemented by **PoorMansThrottle firmware** and can be queried, stored, backed up, and restored in both Throttle and Controller modes. Its feather-brake runtime behavior is available only in Throttle mode because Controller mode rejects locomotive `B...` braking commands. In Throttle mode, CV47 selects how variable feather-brake commands `B1` through `B100` are modeled.

* `CV47=0` selects **Simple** feather braking.
* `CV47=1` selects **Realistic** feather braking and is the default.
* Plain `B`, `B0`, and `S` continue to use their normal stop/brake handlers rather than the feather-brake model selected by CV47.
* With realistic braking active, an accepted external motion or nonzero feather-brake change can emit `A:EQ F50 B35 M17` after the ACK. This is the predicted modeled equilibrium, not measured speed. See the command protocol reference.
* An explicitly persisted `CV47=0` remains Simple. A throttle with no stored CV47 uses the current default of `1`.

---

## CV48 — Quick-Stop Full-Scale Time

CV48 is implemented by **PoorMansThrottle firmware** and can be queried, stored, backed up, and restored in both Throttle and Controller modes. Its locomotive quick-stop runtime effect is available only in Throttle mode. In Throttle mode, CV48 sets the full-scale duration, in milliseconds, used by the existing `QUICKSTOP` ramp.

* Valid range: `1 – 60000 ms`.
* Default: `3000 ms`, preserving the previous fixed quick-stop timing.
* Normal `S` stops use CV48 in both forward and reverse.
* The forced stop that begins after control-loss grace expires also uses the same CV48 quick-stop path.
* The duration is full-scale. When the current applied throttle is below full output, the existing ramp engine proportionally shortens the applicable quick-stop ramp.

Changing CV48 changes the timing used by subsequent quick stops; it does not itself issue a stop command.

---

## CV49 — Control-Loss Grace Time

CV49 is implemented by **PoorMansThrottle firmware** and can be queried, stored, backed up, and restored in both Throttle and Controller modes. Its locomotive control-loss stop behavior is available only in Throttle mode. In Throttle mode, CV49 sets the control-loss grace duration, in milliseconds, before the existing forced quick-stop path begins.

* Valid range: `0 – 60000 ms`.
* Default: `15000 ms`, preserving the previous fixed grace duration.
* If control returns before grace expires, the active countdown is cancelled by the existing recovery behavior.
* `CV49=0` disables control-loss grace shutdown. This setting is authoritative: while CV49 is `0`, runtime command `G1` is acknowledged but does not enable grace shutdown.

When CV49 is non-zero and grace shutdown is enabled, control-loss stopping is sequential: **CV49 grace first, then the applicable CV48 quick-stop ramp**. For example, `CV49=1000` plus `CV48=1000` can approach two seconds of commanded stop timing from full throttle. When `CV49=0`, the control-loss grace shutdown path is disabled rather than shortened to zero delay.

These CVs control firmware timing to motor STOP output. They do not measure or guarantee the physical stopping distance or stopping time of the locomotive.

---

## CV51 — Event Automation Script Enable Mask. (**Not supported on Classic ESP32**)

CV51 is implemented by **PoorMansThrottle firmware** and stores the enable state for four optional event-based automation scripts. The app exposes these scripts on supported ESP32-S3 Throttle firmware. Controller mode can store/read the CV through the PoorMansThrottle CV namespace, but it does not generate the locomotive/prime-mover event behavior and the app does not expose these event controls in Controller mode.

* Valid range: `0 – 15`.
* Default: `0` (all four event scripts disabled).
* Each script is enabled independently by one bit.
* CV51 is separate from `CV45` Automatic Horn/Bell Sounds. Either feature can be used by itself, or both can be enabled together.

| Bit | Value | Script | Runs when |
|---:|---:|---|---|
| 0 | `1` | `pmstart.pmt` | The prime mover start sequence begins. |
| 1 | `2` | `pmstop.pmt` | The prime mover stop sequence begins. |
| 2 | `4` | `locstart.pmt` | The locomotive actually starts moving. |
| 3 | `8` | `locstop.pmt` | The locomotive actually comes to a stop. |

Event scripts initially launch once. From firmware 5.0.0 rev361, a saved script may override its own initial repeat policy with `REPEAT`, `REPEAT n`, or `REPEAT 0`; opposite-event cleanup is unchanged. No new CV is needed for this or for the `RT` boot-runtime query.

The values are additive. For example, `CV51=5` enables `pmstart.pmt` (`1`) and `locstart.pmt` (`4`) while leaving the two stop scripts disabled.

The locomotive start/stop events follow actual applied-motion behavior. A temporary stop used as part of a stop-first direction reversal does not run `locstop.pmt`; the subsequent departure in the new direction can run `locstart.pmt`.

The prime-mover stop event follows the actual prime-mover lifecycle. If shutdown is delayed until the locomotive stops, `pmstop.pmt` runs when the real shutdown sequence begins rather than when the setting was first changed.

If the opposite event occurs while its paired event script is still running, the earlier script is stopped first. For example, a locomotive stop stops a still-running `locstart.pmt` before `locstop.pmt` is started (when enabled).

The app provides an independent enable switch and **Edit** button for each fixed script name. The file does not need to exist before editing; saving creates or updates the script.

---

## CV90 — Motor PWM Frequency Curve

CV90 controls the **motor PWM switching frequency**, not the commanded throttle percentage. The motor PWM resolution remains firmware-controlled at 10 bits.

The canonical form contains six two-digit frequency values in **kHz** at effective mapped-throttle anchors:

| Curve point | Throttle anchor |
|---:|---:|
| 1 | 1% |
| 2 | 10% |
| 3 | 25% |
| 4 | 50% |
| 5 | 75% |
| 6 | 100% |

Each two-digit frequency must be `01` through `40`, meaning **1 kHz through 40 kHz**. Firmware linearly interpolates the requested PWM frequency between the six anchors.

The default is:

```text
CV90=202020202020
```

This selects 20 kHz at every point and preserves the historical fixed-20-kHz motor behavior.

CV90 also accepts shorthand forms. Firmware expands them to the canonical 12-digit form:

| Written value | Canonical value |
|---|---|
| `CV90=20` | `202020202020` |
| `CV90=2030` | `202020303030` |
| `CV90=203040` | `202030304040` |
| `CV90=202020202020` | `202020202020` |

The expansion rules are:

```text
A           -> A A A A A A
A B         -> A A A B B B
A B C       -> A A B B C C
A B C D E F -> A B C D E F
```

Only 2-, 4-, 6-, and 12-digit numeric forms are valid. Invalid lengths or values outside `01..40` are rejected.

CV90 query/readback returns the **canonical 12-digit value**, even when shorthand was written.

Changing CV90 is live. If the locomotive is moving, firmware reapplies the appropriate frequency for the current effective mapped throttle while preserving the existing motor-duty command.

PWM frequency is a motor/driver tuning control. Lower or higher frequencies can change motor sound, smoothness, heating, and low-speed behavior depending on the motor and driver. CV90 is **not a direct torque command** and does not replace CV2/CV3 duty mapping or CV9 start-kick behavior.

---

# Turbine-Specific CVs

These CVs apply to **PoorMansTurbine firmware**. They are not locomotive motor-driver CVs.

| CV | Purpose | Values / Default | Description |
| ---: | --- | --- | --- |
| **CV2** | Minimum Turbine Output | `0 – 100` / `0` | Minimum physical output percentage used by turbine output mapping. Must not exceed `CV3`. |
| **CV3** | Full Turbine Output | `1 – 100` / `100` | Physical output percentage used when requested output is full. Must not be lower than `CV2`. |
| **CV5** | Quick Output | `0 – 100` / `0` | Output percentage used by the `FQ100` quick-blast command. |
| **CV9** | Ramp to Full Output Time | `100 – 60000 ms` / `4000` | Time used to ramp from zero to full output. |
| **CV41** | Low-Voltage Output Cap | `0 – 100` / `25` | Maximum turbine output while low-voltage limiting is active. |
| **CV100** | ESC PWM Pin | Allowed runtime GPIO / Classic `25`; S3 `6` | PWM signal pin for ESC-style output. |

## Turbine Runtime Commands

Turbine output is controlled with `F` commands, not locomotive throttle commands.

| Command | Meaning |
| --- | --- |
| `F?` | Query requested turbine output. |
| `F<n>` | Ramp turbine output to `0 – 100`. |
| `F<n>*` | Immediately set requested turbine output to `0 – 100`. |
| `FQ100` | Run a timed quick-blast using the configured quick output, then return to the requested output. |

---

# Module-Specific CVs

In firmware 3.3.0, **PoorMansModule** uses the shared CV foundation and does not add its own separate module-specific CV block in this appendix.

Use the **Shared CVs** table for Module configuration.

---

# Allowed GPIOs for Runtime Pin Assignment

Runtime pin validation is **board-profile specific**. Do not copy a Classic pin list onto an S3 build.

**Classic ESP32-WROOM output-capable runtime list:**

```text
0, 1, 2, 3, 4, 5, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33
```

**ESP32-S3-WROOM-1-N16R8 output-capable runtime list:**

```text
1, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 21, 33, 34, 38, 39, 40, 41, 42, 47
```

Different CVs can use different validation rules. For example, an input CV may accept an input-capable pin that an output CV does not.

If a pin value is not valid for that CV and board profile, the firmware returns `ERR:<command>`.

**Builder note:** Firmware acceptance does not guarantee a pin is convenient or safe for every attached board. Check the wiring guide for the selected PMT board profile before moving hardware pins.

---

# INA219 Telemetry and Protection

The optional INA219 subsystem can provide:

* bus-voltage measurement
* current measurement
* power measurement
* battery-disconnected detection
* low-voltage warning
* output limiting
* shutdown and recovery behavior
* compact telemetry publishing to the app

The INA219 is the **sensor**. The warning, limiting, shutdown, recovery, and LED behavior are firmware policy built around the sensor readings.

## INA219 Defaults

| Setting | Classic ESP32-WROOM | ESP32-S3-WROOM-1-N16R8 |
| --- | ---: | ---: |
| INA219 enabled | `0` / disabled | `0` / disabled |
| SDA (`CV31`) | GPIO16 | GPIO17 |
| SCL (`CV32`) | GPIO17 | GPIO18 |
| I²C address | `64` (`0x40`) | `64` (`0x40`) |
| Sample interval | `500 ms` | `500 ms` |
| Publish interval | `10000 ms` | `10000 ms` |
| Warn threshold | `0` | `0` |
| Limit threshold | `0` | `0` |
| Shutdown threshold | `0` | `0` |
| Recovery threshold | `0` | `0` |
| Disconnect threshold | `1000 mV` | `1000 mV` |
| Low-voltage output cap | `25%` on Throttle/Turbine where supported | `25%` on Throttle/Turbine where supported |
| Low-voltage LED pin | `0` / unassigned | `0` / unassigned |

## INA219 Async Telemetry Format

When telemetry publishing is active, firmware can emit compact telemetry lines:

```text
TV:<millivolts>
TI:<milliamps>
TP:<milliwatts>
TF:<LED><BAT><WARN><LIM><SD>
```

Status bit order in `TF:` is:

1. `LED`
2. `BAT`
3. `WARN`
4. `LIM`
5. `SD`

Battery bit meaning:

* `BAT=1` = battery connected
* `BAT=0` = battery disconnected

Example:

```text
TV:18120
TI:410
TP:742
TF:01000
```

Meaning:

* `LED=0`
* `BAT=1`
* `WARN=0`
* `LIM=0`
* `SD=0`

## INA219 Suggested Starting Values by Battery Type

These are **starting-point recommendations**, not absolute battery-protection rules. Actual safe thresholds depend on battery chemistry, cell count, wiring loss under load, BMS behavior, and voltage sag under real locomotive load.

| Battery / Supply Type | Typical Pack Range | CV36 Warn | CV37 Limit | CV38 Shutdown | CV39 Recovery | CV40 Disconnect | Notes |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| 3S Li-ion / LiPo | 12.6V full, ~9.0V near empty | `10200` | `9600` | `9300` | `10500` | `6000` | Starting point for small 12V-class lithium packs. |
| 4S Li-ion / LiPo | 16.8V full, ~12.0V near empty | `13600` | `12800` | `12400` | `14000` | `8000` | Common for 16V / 18V-class packs. |
| 5S Li-ion / LiPo | 21.0V full, ~15.0V near empty | `17000` | `16000` | `15500` | `17500` | `10000` | Useful for higher-voltage tool-battery style packs. |
| 4S LiFePO4 | 14.6V full, ~10.0V near empty | `12400` | `12000` | `11600` | `12800` | `8000` | LiFePO4 holds voltage flat; field tuning is important. |
| 12V SLA / AGM / Gel | ~12.7V full, ~11.0V very low | `11800` | `11400` | `11100` | `12300` | `9000` | Conservative starting point for sealed lead-acid packs. |
| 12-cell NiMH | ~16.8V fresh, ~12.0V under load late in discharge | `12600` | `11800` | `11000` | `13200` | `8000` | NiMH sag varies with load, age, and temperature. |
| Bench / regulated DC supply | Fixed supply | `0` | `0` | `0` | `0` | `0` | Leave policy thresholds off unless you specifically want telemetry-based behavior. |

## Suggested Tuning Order

1. Start with **CV36** warning only.
2. Add **CV37** limiting if you want reduced output before shutdown.
3. Add **CV38** shutdown only after validating behavior under real train or turbine load.
4. Set **CV39** above shutdown if you want automatic recovery hysteresis.
5. Leave **CV39=0** if you do not want automatic recovery.
6. Add **CV40** only after you understand your pack's worst-case voltage sag.

---

# Scheduling / Autonomous Operation

The schedule subsystem allows supported firmware to run configured commands at selected times and days using the **CV14-adjusted firmware clock**.

## Schedule Requirements

A schedule is considered fully configured only when all of the following are true:

* `CV300=1`
* `CV301` contains at least one enabled day bit
* `CV302` is a valid 24-hour `HH:MM`
* `CV303` is a valid 24-hour `HH:MM`
* `CV302` is earlier than `CV303`
* `CV304` is non-empty
* `CV305` is non-empty

Schedules that cross midnight are not supported in this firmware generation.

**How CV14 affects schedule time:** The device receives/sets a UTC epoch, applies the offset stored in `CV14`, and then evaluates `CV302`/`CV303` against that adjusted clock. If `CV14=0`, schedule times behave as raw UTC. If `CV14=-5`, a schedule time of `08:00` means 08:00 on the firmware's UTC-5 adjusted clock.

## Weekday Bitmask

| Day | Bit Value |
| --- | ---: |
| Sunday | `1` |
| Monday | `2` |
| Tuesday | `4` |
| Wednesday | `8` |
| Thursday | `16` |
| Friday | `32` |
| Saturday | `64` |

Example:

```text
CV301=62
```

Meaning: Monday through Friday.

## Example Throttle Schedule

```text
CV300=1
CV301=62
CV302=08:00
CV303=17:00
CV304=F50
CV305=FQ0
```

In this example:

* schedule is enabled Monday through Friday
* `F50` runs at 08:00 on the CV14-adjusted firmware clock
* `FQ0` runs at 17:00 on the CV14-adjusted firmware clock

## Example Turbine Schedule

```text
CV300=1
CV301=65
CV302=10:00
CV303=10:30
CV304=F75
CV305=F0
```

In this example:

* schedule is enabled Saturday and Sunday
* turbine output ramps to 75 at 10:00 on the CV14-adjusted firmware clock
* turbine output ramps to 0 at 10:30 on the CV14-adjusted firmware clock

---

# Function Output CVs (Throttle / Controller)

`PoorMansThrottle` firmware supports **12 function outputs** with per-function configuration in both Throttle and Controller modes. Controller mode does not reject `FX` commands, so function configuration and runtime function control remain available even though locomotive motor-control commands are disabled.

Each function uses a 7-CV block. In firmware 3.3.3, the first five CVs in each block are implemented; the last two positions remain reserved.

| Function | Name CV | Pin CV | Pattern CV | Direction CV | AppFlags CV |
| --- | ---: | ---: | ---: | ---: | ---: |
| **FX1** | 150 | 151 | 152 | 153 | 154 |
| **FX2** | 157 | 158 | 159 | 160 | 161 |
| **FX3** | 164 | 165 | 166 | 167 | 168 |
| **FX4** | 171 | 172 | 173 | 174 | 175 |
| **FX5** | 178 | 179 | 180 | 181 | 182 |
| **FX6** | 185 | 186 | 187 | 188 | 189 |
| **FX7** | 192 | 193 | 194 | 195 | 196 |
| **FX8** | 199 | 200 | 201 | 202 | 203 |
| **FX9** | 206 | 207 | 208 | 209 | 210 |
| **FX10** | 213 | 214 | 215 | 216 | 217 |
| **FX11** | 220 | 221 | 222 | 223 | 224 |
| **FX12** | 227 | 228 | 229 | 230 | 231 |

The remaining two offsets inside each 7-CV block are reserved and return `ERR`.

## Function Name CVs

Examples:

```text
CV150=Headlight
CV157=ReverseLgt
CV164=CabLight
```

Factory defaults:

* FX1 = `Headlight`
* FX2 = `ReverseLgt`
* FX3 through FX12 = `FX3` through `FX12`

## Function Pin / Track / Data CVs

The meaning of the function's data CV depends on the selected pattern.

For a physical/LED pattern (`1..99`), the value is a GPIO number. `0` means unassigned.

Examples:

```text
CV151=4
CV158=5
```

For custom PMTPlayer audio patterns `103` and `104`, the same CV stores a **track number from 1..9999** instead of a GPIO.

Bell, horn, and cab-chatter patterns (`100`, `101`, `102`) do not need a physical FX GPIO.

For firmware-command pattern `200`, the same CV stores a command pair:

```text
<command on>,<command off>
```

Example:

```text
CV166=200
CV165=D1,D0
```

The command pair must contain exactly one comma. Both commands must be non-empty after leading/trailing whitespace is trimmed. Firmware stores and reports the normalized form without surrounding whitespace, such as `D1,D0`.

When changing a slot to pattern `200`, write the Pattern CV first and then write the command-pair Data CV. The Data CV is interpreted according to the slot's current or staged pattern.

### S3 firmware script command pairs

For example, to configure FX7 to repeat `christmas.pmt`:

```text
CV194=200
CV193=SPR=christmas,S
```

`FX7=1` starts the named script. `FX7=0` stops only that script; the FW Command handler extracts the name from the ON command instead of sending a locomotive `S`. `SP1=christmas,S` plays once instead of repeating. `SPR=christmas,SP0` and `SP1=christmas,SP0` use the same legacy named-stop behavior. Firmware 5.0.0 revision 356 or later also supports an explicit `SP0=christmas` OFF command, for example `SPR=christmas,SP0=christmas`.

On S3, different non-throttle scripts can run concurrently, alongside at most one throttle script. These scoped stops leave other running scripts unaffected. While a throttle script is active, revision 356 allows safe non-throttle FX (including these script pairs); motion-command wrappers remain protected. Physical GPIO output commands intentionally affect the configured output regardless of which script issued them. Classic retains its previous behavior. See the [Command Protocol Reference](appendix_Command_Protocol_Reference.md#stop-playback) for direct named-stop syntax and responses.

## Function Pattern CVs

Current pattern values:

| Value | Meaning | Legacy text accepted |
|---:|---|---|
| `0` | None / unconfigured | — |
| `1` | LED solid | `SOLID`, `LED_SOLID` |
| `2` | LED double blink | `DBL_BLNK`, `LED_DBL_BLNK` |
| `3` | FRED | `FRED`, `LED_FRED` |
| `4` | LED blink+ | `BLINK+`, `LED_BLINK+` |
| `5` | LED blink- | `BLINK-`, `LED_BLINK-` |
| `6` | LED ditch+ | `DITCH+`, `LED_DITCH+` |
| `7` | LED ditch- | `DITCH-`, `LED_DITCH-` |
| `8` | LED strobe+ | `STROBE+`, `LED_STROBE+` |
| `9` | LED strobe- | `STROBE-`, `LED_STROBE-` |
| `10` | LED rotary+ | `ROTARY+`, `LED_ROTARY+` |
| `11` | LED rotary- | `ROTARY-`, `LED_ROTARY-` |
| `12` | LED Mars+ | `MARS+`, `LED_MARS+` |
| `13` | LED Mars- | `MARS-`, `LED_MARS-` |
| `14` | LED Gyralite+ | `GYRALITE+`, `LED_GYRALITE+` |
| `15` | LED Gyralite- | `GYRALITE-`, `LED_GYRALITE-` |
| `16` | Firebox flicker | `FIREBOX`, `FIREBOX_FLICKER`, `LED_FIREBOX_FLICKER` |
| `17` | Lantern flicker | `LANTERN`, `LANTERN_FLICKER`, `LED_LANTERN_FLICKER` |
| `18` | Dynamo | `DYNAMO`, `LED_DYNAMO` |
| `19` | Incandescent | `INCANDESCENT`, `LED_INCANDESCENT` |
| `100` | Audio bell | `AUDIO_BELL` |
| `101` | Audio horn | `AUDIO_HORN` |
| `102` | Audio cab chatter | `AUDIO_CAB_CHATTER` and accepted aliases |
| `103` | PMTPlayer custom one-shot | `AUDIO_CUSTOM`, `CUSTOM` |
| `104` | PMTPlayer custom replay / loop | `AUDIO_CUSTOM_REPLAY` and accepted aliases |
| `200` | Firmware command | `FW_COMMAND`, `COMMAND` |

Values `1..99` are reserved for physical/LED patterns. Values `100..199` are reserved for audio patterns. Values `200..299` are reserved for firmware-command patterns. Queries return numeric values.

`BLINK+` and `BLINK-` use the timing configured by `CV20`.

## Function Direction CVs

Allowed values:

```text
BOTH
FWD
REV
```

Factory defaults:

* FX1 direction = `FWD`
* FX2 direction = `REV`
* FX3 through FX12 direction = `BOTH`

## AppFlags CVs

AppFlags values are stored as unsigned 32-bit integers.

Examples:

```text
CV154=0
CV161=1
CV168=32
```

The firmware stores and reports AppFlags. Any app-side meaning depends on how the PMT app chooses to use those flags.

## Function Runtime Commands

Function outputs are turned on and off with `FX` commands, not CV commands.

```text
FX<number>=0
FX<number>=1
```

Examples:

```text
FX1=1
FX1=0
FX2=1
```

Rules:

* valid function numbers are `1 – 12`
* `FXn=1` activates the function
* `FXn=0` deactivates the function
* physical patterns (`1..99`) require a valid non-conflicting GPIO; bell/horn/cab-chatter audio patterns do not require an FX GPIO; custom audio patterns `103/104` require a valid PMTPlayer track number `1..9999` in the pin/track/data CV
* firmware-command pattern `200` requires a valid `<command on>,<command off>` pair in the pin/track/data CV; `FXn=1` executes the ON command and `FXn=0` executes the OFF command through the normal firmware command parser
* direction rules still apply to pattern `200`: an enabled FX executes its ON command when direction gating allows it and its OFF command when gating transitions it to an effective OFF state
* app-owned **App Audio Custom** / **App Audio Custom Replay** controls are not CV-backed FX patterns; firmware 4.0.1 handles them through the direct `AC<track>=0/1` and `ACR<track>=0/1` runtime commands, so they do not consume FX1-FX12

**Electrical note:** ESP32 GPIO pins are low-current logic outputs. Use appropriate resistors, drivers, transistors, MOSFETs, or LED modules for your load. Do not assume a GPIO pin can safely power an LED, lamp, relay, smoke unit, or accessory directly.

---

# Wi-Fi and ESP-NOW Control

When `CV10=1`, supported PMT firmware enables Wi-Fi/WebSocket service using the saved SSID, password, and port.

When `CV16=1`, firmware enables ESP-NOW relay support. ESP-NOW uses the Wi-Fi radio but does **not** require the PMT device to associate with a Wi-Fi router.

Wi-Fi/WebSocket uses the same command-processing path as BLE. ESP-NOW relays an ordinary PMT command to another PMT device, which then processes that payload through its normal command path.

Radio combinations, when the low-memory PMTPlayer guard is not active:

| CV10 | CV16 | Radio behavior |
|---:|---:|---|
| `0` | `0` | Wi-Fi radio can remain off |
| `0` | `1` | Minimum station radio for ESP-NOW; no router connection required |
| `1` | `0` | Normal Wi-Fi/WebSocket; ESP-NOW disabled |
| `1` | `1` | Wi-Fi/WebSocket and ESP-NOW coexist |

### Classic ESP32 PMTPlayer Memory Guard

On low-resource Classic ESP32 hardware, the PMTPlayer backend cannot safely coexist with `CV10` Wi-Fi or `CV16` ESP-NOW. DFPlayer is exempt from this specific guard.

The resolved configuration is persisted:

* At startup, if PMTPlayer audio is active and either radio feature is enabled, PMTPlayer wins; firmware disables and persists both `CV10=0` and `CV16=0`.
* If the user explicitly enables `CV10=1` while PMTPlayer is active, the explicit Wi-Fi request wins and PMTPlayer audio is disabled before Wi-Fi starts.
* If the user explicitly enables `CV16=1` while PMTPlayer is active, the explicit ESP-NOW request wins and PMTPlayer resources are released before ESP-NOW starts.
* If PMTPlayer is explicitly enabled while either radio feature is active, firmware stops ESP-NOW/Wi-Fi as required, persists `CV10=0` and `CV16=0`, and then initializes PMTPlayer.
* Turning `CV10` or `CV16` off does not automatically enable PMTPlayer.

### ESP-NOW Address and Relay Commands

Use:

```text
MAC?
```

to read the local fixed-width 10-character Base36 ESP-NOW routing address.

Use:

```text
RY=<10-character-mac><command>
```

to relay an ordinary PMT command to another device. There is no separator between the 10-character MAC and the command.

Example:

```text
RY=0FSHTJPG90FX3=1
```

## Wi-Fi Setup Example

```text
CV10=1
CV11=MyNetwork
CV12=MyPassword
CV13=81
```

## Scan for Nearby Wi-Fi Networks

On firmware **3.4.4+**, use:

```text
WIFI?
```

`WIFI?` returns a versioned Wi-Fi scan result using PX resource `WifiInfo` (`4`). The scan can be requested even when `CV10=0`: if the Wi-Fi radio is otherwise allowed to run, firmware temporarily starts the minimum station resources required for scanning and shuts them down again afterward. The command does **not** change `CV10`.

If the firmware startup/resource memory guard has prohibited Wi-Fi operation, `WIFI?` returns:

```text
ERR:WIFI=MEMORY
```

The saved password in `CV12` is never included in the diagnostic payload.

Current PMT app builds can use this command from the Wi-Fi configuration UI to show nearby visible SSIDs. Choosing an SSID updates the normal SSID field and writes it through the existing `CV11` configuration path; cancelling the picker leaves the existing SSID unchanged.

## Query Device IP Address

```text
IP?
```

Example response:

```text
IP:192.168.1.50
```

## Query Connection State

```text
C?
```

Example response:

```text
CONN B1 S0 W1
```

Meaning:

* `B1` = BLE connected
* `S0` = no active WebSocket client
* `W1` = Wi-Fi connected

---

# Time Commands

Schedules depend on device time.

## Query Current Time

```text
T?
```

If time is not established, the device can return:

```text
ERR:No NTP
```

## Manually Set Current Time

```text
T=<unixTime>
```

Example:

```text
T=1767225600
```

The value is a positive Unix timestamp. `CV14` is used as the stored offset from UTC.

---

# Resetting Configuration

```text
CV8=8
```

This will:

1. Stop or safe the device as appropriate for the installed firmware.
2. Clear saved configuration, including the persisted `NVS?` configuration revision.
3. Reboot the ESP32.

`CV8` itself does not advance the revision. After the reset and reboot, `NVS?` reports `A:NVS=0`.

Use this after major hardware changes, incorrect pin assignments, or when you need to return the device to factory defaults.

---

# Best Practices

* Use the app configuration screens first when they cover the setting you need.
* Confirm which firmware is installed before changing CVs.
* Do not apply Throttle CV meanings to Turbine firmware or Turbine CV meanings to Throttle firmware.
* Change pin CVs carefully. Wrong pin settings can make hardware appear dead or behave unexpectedly.
* Configure one feature at a time, then test it.
* For throttle builds, set `CV2` so the locomotive just begins to move forward. Use `CV46` for an independent reverse starting floor, or leave `CV46=0` to inherit CV2. Approach each minimum from fully stopped toward first movement, then set `CV3` to limit unsafe top speed.
* For turbine builds, calibrate and verify the ESC/output behavior before using high output values.
* For INA219 battery protection, start with warning only before enabling limit or shutdown behavior.
* For scheduled operation, verify time first using `T?` and avoid schedules that cross midnight.
* For function outputs, use appropriate external components for the load being controlled.

---

# Appendix — Complete CV Index

All documented configuration variables, in numeric order. Where a CV has different meanings for different firmware types, both meanings are shown. Reserved, unimplemented CV slots are not included.

**Controller Backup note:** Controller mode is a `PoorMansThrottle` operating mode, not a separate module profile. The app therefore uses the same normal PoorMansThrottle Backup CV list for Throttle and Controller. Entries in the App Backup column that include Throttle also include Controller unless the row explicitly states otherwise.

| CV | Description | Section where to get more information | App Backup |
| --- | --- | --- | --- |
| CV1 | Motor Driver Mode | [Throttle-Specific CVs](#throttle-specific-cvs) | Yes — Throttle / Controller |
| CV2 | Throttle: Forward Minimum Start / Floor; Turbine: Minimum Turbine Output | [Throttle-Specific CVs](#throttle-specific-cvs); [Turbine-Specific CVs](#turbine-specific-cvs) | Yes — Throttle / Controller / Turbine |
| CV3 | Throttle: Maximum Output / Ceiling; Turbine: Full Turbine Output | [Throttle-Specific CVs](#throttle-specific-cvs); [Turbine-Specific CVs](#turbine-specific-cvs) | Yes — Throttle / Controller / Turbine |
| CV4 | Device / Component Name | [Shared CVs](#shared-cvs) | No — intentionally omitted |
| CV5 | Throttle: Direction Inversion; Turbine: Quick Output | [Throttle-Specific CVs](#throttle-specific-cvs); [Turbine-Specific CVs](#turbine-specific-cvs) | Yes — Throttle / Controller |
| CV6 | Async Notify, Steady | [Throttle-Specific CVs](#throttle-specific-cvs) | Yes — Throttle / Controller |
| CV7 | Async Notify, Changing | [Throttle-Specific CVs](#throttle-specific-cvs) | Yes — Throttle / Controller |
| CV8 | Factory Reset Trigger | [Resetting Configuration](#resetting-configuration) | No — restore control only (`CV8=8`) |
| CV9 | Throttle: Kick Configuration; Turbine: Ramp to Full Output Time | [Throttle-Specific CVs](#throttle-specific-cvs); [Turbine-Specific CVs](#turbine-specific-cvs) | Yes — Throttle / Controller / Turbine |
| CV10 | Wi-Fi Enable | [Wi-Fi and ESP-NOW Control](#wi-fi-and-esp-now-control) | Yes — Throttle / Controller / Module / Turbine |
| CV11 | Wi-Fi SSID | [Wi-Fi and ESP-NOW Control](#wi-fi-and-esp-now-control) | No — SSID value not stored; prompted on restore |
| CV12 | Wi-Fi Password | [Wi-Fi and ESP-NOW Control](#wi-fi-and-esp-now-control) | No — password value not read/stored; prompted on restore |
| CV13 | WebSocket Port | [Wi-Fi and ESP-NOW Control](#wi-fi-and-esp-now-control) | Yes — Throttle / Controller / Module / Turbine |
| CV14 | UTC Offset | [Scheduling / Autonomous Operation](#scheduling--autonomous-operation) | Yes — Throttle / Controller |
| CV15 | OTA Allow Downgrade | [Shared CVs](#shared-cvs) | Yes — Throttle / Controller / Module / Turbine |
| CV16 | ESP-NOW Enable | [Wi-Fi and ESP-NOW Control](#wi-fi-and-esp-now-control) | Yes — Throttle / Controller |
| CV17 | Security PIN | [Shared Connection PIN Security](#shared-connection-pin-security) | No — secret/non-readable and not included in app backup profiles |
| CV18 | Require PIN | [Shared Connection PIN Security](#shared-connection-pin-security) | Yes — restore script deliberately emits `CV18=0` after reset; it never stores a PIN |
| CV19 | Operating Mode (`1=Throttle`, `2=Controller`) | [Throttle-Specific CVs](#throttle-specific-cvs) | Yes — Throttle / Controller |
| CV20 | LED Blink Timing | [Function Pattern CVs](#function-pattern-cvs) | Yes — Throttle / Controller / Module / Turbine |
| CV21 | Onboard LED Output Gate | [Shared CVs](#shared-cvs) | Yes — Throttle / Controller / Module / Turbine |
| CV30 | INA219 Enable | [INA219 Telemetry and Protection](#ina219-telemetry-and-protection) | Yes — Throttle / Controller / Module / Turbine |
| CV31 | INA219 SDA Pin | [INA219 Telemetry and Protection](#ina219-telemetry-and-protection) | Yes — Throttle / Controller / Module / Turbine |
| CV32 | INA219 SCL Pin | [INA219 Telemetry and Protection](#ina219-telemetry-and-protection) | Yes — Throttle / Controller / Module / Turbine |
| CV33 | INA219 I²C Address | [INA219 Telemetry and Protection](#ina219-telemetry-and-protection) | Yes — Throttle / Controller / Module / Turbine |
| CV34 | INA219 Sample Interval | [INA219 Telemetry and Protection](#ina219-telemetry-and-protection) | Yes — Throttle / Controller / Module / Turbine |
| CV35 | INA219 Publish Interval | [INA219 Telemetry and Protection](#ina219-telemetry-and-protection) | Yes — Throttle / Controller / Module / Turbine |
| CV36 | Low-Voltage Warn Threshold | [INA219 Telemetry and Protection](#ina219-telemetry-and-protection) | Yes — Throttle / Controller / Module / Turbine |
| CV37 | Low-Voltage Limit Threshold | [INA219 Telemetry and Protection](#ina219-telemetry-and-protection) | Yes — Throttle / Controller / Module / Turbine |
| CV38 | Low-Voltage Shutdown Threshold | [INA219 Telemetry and Protection](#ina219-telemetry-and-protection) | Yes — Throttle / Controller / Module / Turbine |
| CV39 | Recovery Threshold | [INA219 Telemetry and Protection](#ina219-telemetry-and-protection) | Yes — Throttle / Controller / Module / Turbine |
| CV40 | Disconnect Threshold | [INA219 Telemetry and Protection](#ina219-telemetry-and-protection) | Yes — Throttle / Controller / Module / Turbine |
| CV41 | Throttle: Low-Voltage Throttle Cap; Turbine: Low-Voltage Output Cap | [INA219 Telemetry and Protection](#ina219-telemetry-and-protection); [Turbine-Specific CVs](#turbine-specific-cvs) | Yes — Throttle / Controller / Module / Turbine |
| CV42 | Low-Voltage LED Pin | [INA219 Telemetry and Protection](#ina219-telemetry-and-protection) | Yes — Throttle / Controller / Module / Turbine |
| CV43 | Locomotive Background Audio | [Throttle-Specific CVs](#throttle-specific-cvs) | Yes — Throttle / Controller |
| CV44 | Force Lights PWM | [CV44 — Force Lights PWM](#cv44--force-lights-pwm) | Yes — Throttle / Controller |
| CV45 | Automatic Horn/Bell Sounds | [CV45 — Automatic Horn/Bell Sounds](#cv45--automatic-hornbell-sounds) | Yes — Throttle / Controller |
| CV46 | Reverse Minimum Start Override | [Throttle-Specific CVs](#throttle-specific-cvs) | Yes — Throttle / Controller |
| CV47 | Feather Brake Mode | [CV47 — Feather Brake Mode](#cv47--feather-brake-mode) | Yes — Throttle / Controller |
| CV48 | Quick-Stop Full-Scale Time | [CV48 — Quick-Stop Full-Scale Time](#cv48--quick-stop-full-scale-time) | Yes — Throttle / Controller |
| CV49 | Control-Loss Grace Time | [CV49 — Control-Loss Grace Time](#cv49--control-loss-grace-time) | Yes — Throttle / Controller |
| CV51 | Event Automation Script Enable Mask | [CV51 — Event Automation Script Enable Mask](#cv51--event-automation-script-enable-mask-not-supported-on-classic-esp32) | Yes — Throttle / Controller |
| CV90 | Motor PWM Frequency Curve | [CV90 — Motor PWM Frequency Curve](#cv90--motor-pwm-frequency-curve) | Yes — Throttle / Controller |
| CV98 | Steam Chuff-Rate Curve, Low-Speed Anchors | [Throttle-Specific CVs](#throttle-specific-cvs) | Yes — Throttle / Controller |
| CV99 | Steam Chuff-Rate Curve, High-Speed Anchors | [Throttle-Specific CVs](#throttle-specific-cvs) | Yes — Throttle / Controller |
| CV100 | Throttle: Dual PWM Forward Pin; Turbine: ESC PWM Pin | [Throttle-Specific CVs](#throttle-specific-cvs); [Turbine-Specific CVs](#turbine-specific-cvs) | Yes — Throttle / Controller / Turbine |
| CV101 | Dual PWM Reverse Pin | [Throttle-Specific CVs](#throttle-specific-cvs) | Yes — Throttle / Controller |
| CV102 | Dual PWM Enable A | [Throttle-Specific CVs](#throttle-specific-cvs) | Yes — Throttle / Controller |
| CV103 | Dual PWM Enable B | [Throttle-Specific CVs](#throttle-specific-cvs) | Yes — Throttle / Controller |
| CV104 | Two-Pin A | [Throttle-Specific CVs](#throttle-specific-cvs) | Yes — Throttle / Controller |
| CV105 | Two-Pin B | [Throttle-Specific CVs](#throttle-specific-cvs) | Yes — Throttle / Controller |
| CV106 | PWM_BIDIR PWM / Enable Pin | [Throttle-Specific CVs](#throttle-specific-cvs) | Yes — Throttle / Controller |
| CV107 | PWM_BIDIR Forward Pin | [Throttle-Specific CVs](#throttle-specific-cvs) | Yes — Throttle / Controller |
| CV108 | PWM_BIDIR Reverse Pin | [Throttle-Specific CVs](#throttle-specific-cvs) | Yes — Throttle / Controller |
| CV150 | FX1 Name | [Function Name CVs](#function-name-cvs) | Yes — Throttle / Controller |
| CV151 | FX1 Pin / Track / Data | [Function Pin / Track / Data CVs](#function-pin--track--data-cvs) | Yes — Throttle / Controller |
| CV152 | FX1 Pattern | [Function Pattern CVs](#function-pattern-cvs) | Yes — Throttle / Controller |
| CV153 | FX1 Direction | [Function Direction CVs](#function-direction-cvs) | Yes — Throttle / Controller |
| CV154 | FX1 AppFlags | [AppFlags CVs](#appflags-cvs) | Yes — Throttle / Controller |
| CV157 | FX2 Name | [Function Name CVs](#function-name-cvs) | Yes — Throttle / Controller |
| CV158 | FX2 Pin / Track / Data | [Function Pin / Track / Data CVs](#function-pin--track--data-cvs) | Yes — Throttle / Controller |
| CV159 | FX2 Pattern | [Function Pattern CVs](#function-pattern-cvs) | Yes — Throttle / Controller |
| CV160 | FX2 Direction | [Function Direction CVs](#function-direction-cvs) | Yes — Throttle / Controller |
| CV161 | FX2 AppFlags | [AppFlags CVs](#appflags-cvs) | Yes — Throttle / Controller |
| CV164 | FX3 Name | [Function Name CVs](#function-name-cvs) | Yes — Throttle / Controller |
| CV165 | FX3 Pin / Track / Data | [Function Pin / Track / Data CVs](#function-pin--track--data-cvs) | Yes — Throttle / Controller |
| CV166 | FX3 Pattern | [Function Pattern CVs](#function-pattern-cvs) | Yes — Throttle / Controller |
| CV167 | FX3 Direction | [Function Direction CVs](#function-direction-cvs) | Yes — Throttle / Controller |
| CV168 | FX3 AppFlags | [AppFlags CVs](#appflags-cvs) | Yes — Throttle / Controller |
| CV171 | FX4 Name | [Function Name CVs](#function-name-cvs) | Yes — Throttle / Controller |
| CV172 | FX4 Pin / Track / Data | [Function Pin / Track / Data CVs](#function-pin--track--data-cvs) | Yes — Throttle / Controller |
| CV173 | FX4 Pattern | [Function Pattern CVs](#function-pattern-cvs) | Yes — Throttle / Controller |
| CV174 | FX4 Direction | [Function Direction CVs](#function-direction-cvs) | Yes — Throttle / Controller |
| CV175 | FX4 AppFlags | [AppFlags CVs](#appflags-cvs) | Yes — Throttle / Controller |
| CV178 | FX5 Name | [Function Name CVs](#function-name-cvs) | Yes — Throttle / Controller |
| CV179 | FX5 Pin / Track / Data | [Function Pin / Track / Data CVs](#function-pin--track--data-cvs) | Yes — Throttle / Controller |
| CV180 | FX5 Pattern | [Function Pattern CVs](#function-pattern-cvs) | Yes — Throttle / Controller |
| CV181 | FX5 Direction | [Function Direction CVs](#function-direction-cvs) | Yes — Throttle / Controller |
| CV182 | FX5 AppFlags | [AppFlags CVs](#appflags-cvs) | Yes — Throttle / Controller |
| CV185 | FX6 Name | [Function Name CVs](#function-name-cvs) | Yes — Throttle / Controller |
| CV186 | FX6 Pin / Track / Data | [Function Pin / Track / Data CVs](#function-pin--track--data-cvs) | Yes — Throttle / Controller |
| CV187 | FX6 Pattern | [Function Pattern CVs](#function-pattern-cvs) | Yes — Throttle / Controller |
| CV188 | FX6 Direction | [Function Direction CVs](#function-direction-cvs) | Yes — Throttle / Controller |
| CV189 | FX6 AppFlags | [AppFlags CVs](#appflags-cvs) | Yes — Throttle / Controller |
| CV192 | FX7 Name | [Function Name CVs](#function-name-cvs) | Yes — Throttle / Controller |
| CV193 | FX7 Pin / Track / Data | [Function Pin / Track / Data CVs](#function-pin--track--data-cvs) | Yes — Throttle / Controller |
| CV194 | FX7 Pattern | [Function Pattern CVs](#function-pattern-cvs) | Yes — Throttle / Controller |
| CV195 | FX7 Direction | [Function Direction CVs](#function-direction-cvs) | Yes — Throttle / Controller |
| CV196 | FX7 AppFlags | [AppFlags CVs](#appflags-cvs) | Yes — Throttle / Controller |
| CV199 | FX8 Name | [Function Name CVs](#function-name-cvs) | Yes — Throttle / Controller |
| CV200 | FX8 Pin / Track / Data | [Function Pin / Track / Data CVs](#function-pin--track--data-cvs) | Yes — Throttle / Controller |
| CV201 | FX8 Pattern | [Function Pattern CVs](#function-pattern-cvs) | Yes — Throttle / Controller |
| CV202 | FX8 Direction | [Function Direction CVs](#function-direction-cvs) | Yes — Throttle / Controller |
| CV203 | FX8 AppFlags | [AppFlags CVs](#appflags-cvs) | Yes — Throttle / Controller |
| CV206 | FX9 Name | [Function Name CVs](#function-name-cvs) | Yes — Throttle / Controller |
| CV207 | FX9 Pin / Track / Data | [Function Pin / Track / Data CVs](#function-pin--track--data-cvs) | Yes — Throttle / Controller |
| CV208 | FX9 Pattern | [Function Pattern CVs](#function-pattern-cvs) | Yes — Throttle / Controller |
| CV209 | FX9 Direction | [Function Direction CVs](#function-direction-cvs) | Yes — Throttle / Controller |
| CV210 | FX9 AppFlags | [AppFlags CVs](#appflags-cvs) | Yes — Throttle / Controller |
| CV213 | FX10 Name | [Function Name CVs](#function-name-cvs) | Yes — Throttle / Controller |
| CV214 | FX10 Pin / Track / Data | [Function Pin / Track / Data CVs](#function-pin--track--data-cvs) | Yes — Throttle / Controller |
| CV215 | FX10 Pattern | [Function Pattern CVs](#function-pattern-cvs) | Yes — Throttle / Controller |
| CV216 | FX10 Direction | [Function Direction CVs](#function-direction-cvs) | Yes — Throttle / Controller |
| CV217 | FX10 AppFlags | [AppFlags CVs](#appflags-cvs) | Yes — Throttle / Controller |
| CV220 | FX11 Name | [Function Name CVs](#function-name-cvs) | Yes — Throttle / Controller |
| CV221 | FX11 Pin / Track / Data | [Function Pin / Track / Data CVs](#function-pin--track--data-cvs) | Yes — Throttle / Controller |
| CV222 | FX11 Pattern | [Function Pattern CVs](#function-pattern-cvs) | Yes — Throttle / Controller |
| CV223 | FX11 Direction | [Function Direction CVs](#function-direction-cvs) | Yes — Throttle / Controller |
| CV224 | FX11 AppFlags | [AppFlags CVs](#appflags-cvs) | Yes — Throttle / Controller |
| CV227 | FX12 Name | [Function Name CVs](#function-name-cvs) | Yes — Throttle / Controller |
| CV228 | FX12 Pin / Track / Data | [Function Pin / Track / Data CVs](#function-pin--track--data-cvs) | Yes — Throttle / Controller |
| CV229 | FX12 Pattern | [Function Pattern CVs](#function-pattern-cvs) | Yes — Throttle / Controller |
| CV230 | FX12 Direction | [Function Direction CVs](#function-direction-cvs) | Yes — Throttle / Controller |
| CV231 | FX12 AppFlags | [AppFlags CVs](#appflags-cvs) | Yes — Throttle / Controller |
| CV300 | Schedule Enable | [Scheduling / Autonomous Operation](#scheduling--autonomous-operation) | Yes — Throttle / Controller / Module / Turbine |
| CV301 | Schedule Weekday Bitmask | [Scheduling / Autonomous Operation](#scheduling--autonomous-operation) | Yes — Throttle / Controller / Module / Turbine |
| CV302 | Schedule ON Time | [Scheduling / Autonomous Operation](#scheduling--autonomous-operation) | Yes — Throttle / Controller / Module / Turbine |
| CV303 | Schedule OFF Time | [Scheduling / Autonomous Operation](#scheduling--autonomous-operation) | Yes — Throttle / Controller / Module / Turbine |
| CV304 | Schedule ON Command | [Scheduling / Autonomous Operation](#scheduling--autonomous-operation) | Yes — Throttle / Controller / Module / Turbine |
| CV305 | Schedule OFF Command | [Scheduling / Autonomous Operation](#scheduling--autonomous-operation) | Yes — Throttle / Controller / Module / Turbine |
| CV400 | Audio Enable | [Shared Audio CVs](#shared-audio-cvs) | Yes — Throttle / Controller |
| CV401 | PMTPlayer Sound Mode | [Shared Audio CVs](#shared-audio-cvs) | Yes — Throttle / Controller |
| CV402 | Master Volume | [Shared Audio CVs](#shared-audio-cvs) | Yes — Throttle / Controller |
| CV403 | SD Chip Select (CS) | [Shared Audio CVs](#shared-audio-cvs) | Yes — Throttle / Controller |
| CV404 | SD SCK | [Shared Audio CVs](#shared-audio-cvs) | Yes — Throttle / Controller |
| CV405 | SD MISO | [Shared Audio CVs](#shared-audio-cvs) | Yes — Throttle / Controller |
| CV406 | SD MOSI | [Shared Audio CVs](#shared-audio-cvs) | Yes — Throttle / Controller |
| CV407 | I2S BCLK | [Shared Audio CVs](#shared-audio-cvs) | Yes — Throttle / Controller |
| CV408 | I2S LRCLK / WS | [Shared Audio CVs](#shared-audio-cvs) | Yes — Throttle / Controller |
| CV409 | I2S DIN | [Shared Audio CVs](#shared-audio-cvs) | Yes — Throttle / Controller |
| CV410 | Default Audio Priority | [Shared Audio CVs](#shared-audio-cvs) | Yes — Throttle / Controller |
| CV411 | Conflict Policy | [Shared Audio CVs](#shared-audio-cvs) | Yes — Throttle / Controller |
| CV412 | Startup Delay | [Shared Audio CVs](#shared-audio-cvs) | Yes — Throttle / Controller |
| CV413 | Shutdown Delay | [Shared Audio CVs](#shared-audio-cvs) | Yes — Throttle / Controller |
| CV414 | Amplifier Enable Pin | [Shared Audio CVs](#shared-audio-cvs) | Yes — Throttle / Controller |
| CV415 | Amplifier Mute Pin | [Shared Audio CVs](#shared-audio-cvs) | Yes — Throttle / Controller |
| CV416 | Amplifier Standby Pin | [Shared Audio CVs](#shared-audio-cvs) | Yes — Throttle / Controller |
| CV417 | Fault Input Pin | [Shared Audio CVs](#shared-audio-cvs) | Yes — Throttle / Controller |
| CV418 | PMTPlayer Profile | [Shared Audio CVs](#shared-audio-cvs) | Yes — Throttle / Controller |
| CV419 | WAV Gain | [Shared Audio CVs](#shared-audio-cvs) | Yes — Throttle / Controller |
| CV420 | Output Headroom | [Shared Audio CVs](#shared-audio-cvs) | Yes — Throttle / Controller |
| CV421 | Limiter / Loudness Mode | [Shared Audio CVs](#shared-audio-cvs) | Yes — Throttle / Controller |
| CV422 | Speaker Size Profile | [Shared Audio CVs](#shared-audio-cvs) | Yes — Throttle / Controller |
| CV423 | Maximum Active Voices | [Shared Audio CVs](#shared-audio-cvs) | Yes — Throttle / Controller |
| CV424 | Overlap Mode | [Shared Audio CVs](#shared-audio-cvs) | Yes — Throttle / Controller |
| CV425 | Async Overlap Start | [Shared Audio CVs](#shared-audio-cvs) | Yes — Throttle / Controller |
| CV426 | Start Prime Bytes | [Shared Audio CVs](#shared-audio-cvs) | Yes — Throttle / Controller |
| CV427 | Overlap Prime Bytes | [Shared Audio CVs](#shared-audio-cvs) | Yes — Throttle / Controller |
| CV428 | Mixer Attenuation | [Shared Audio CVs](#shared-audio-cvs) | Yes — Throttle / Controller |
| CV429 | Clip Telemetry | [Shared Audio CVs](#shared-audio-cvs) | Yes — Throttle / Controller |
| CV430 | PMTPlayer Learned Attenuation Enable | [Shared Audio CVs](#shared-audio-cvs) | Yes — Throttle / Controller |
| CV431 | Audio Sampling Rate | [Shared Audio CVs](#shared-audio-cvs) | Yes — Throttle / Controller |
