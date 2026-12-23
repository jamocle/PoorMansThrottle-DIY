# PMT Audio Simulator

Website-only preview of published PMT WAV sound archives. Firmware reference:
PMT 5.0.2 revision 381 (`PoorMansThrottle.ino`,
`PmtShared/src/PmtPlayerAudioBackend.cpp`, `PmtAudioTypes.h`).

## Integration

The existing installer catalog discovers `sounds/diesel`, `sounds/steam`,
and their respective `individual` subdirectories. Each row now has a Preview
button alongside the original unchanged Download link. The simulator is loaded
only when a preview is requested. It fetches the same ZIP, extracts WAV and
volume-setting files in memory, and uses one Web Audio context per dialog.
Click Enable audio preview to comply with browser autoplay policies.

Full packs use the catalog category and numbered filenames. Individual
collections require a sound-type choice for structured playback. Four-digit
prefixes are recognized, non-numbered WAVs can be assigned manually or auditioned
directly, and incomplete sounds remain available for raw one-shot/repeat
listening. No source archive is rewritten and the upload flow is untouched.

## Implementation

- `pmt-sound-pack.js`: bounded ZIP central-directory reader, stored/raw-deflate
  extraction using native browser streams, CRC verification, WAV catalog and
  editable group/per-track volume offsets. No server or external ZIP dependency.
- `pmt-audio-engine.js`: Web Audio decode, buffer playback, gain, smooth loops,
  natural bell stop, bounded rhythmic voices, and generic brake/diesel
  three-part playback.
- `pmt-horn-audio.js`: waveform-matched browser PCM preparation for horn/whistle
  0211/0212/0213. Attack and sustain run in one Web Audio source with an
  independently repeating sustain region; the handoff and loop seams never
  depend on a JavaScript timer. Release and retrigger use the outgoing audio
  position to create a continuous transition on the audio clock.
- `pmt-locomotive.js`: PMT-derived default rate curve, speed-band dwell, chuff
  sequence, moving/stationary steam layers, diesel startup and sequential
  notches, neutral, braking, horn gestures/crossing, and randomized chatter.
- `pmt-audio-simulator.js`: isolated responsive dialog, controls, manual track
  assignment and cancellation/cleanup.

The preview implements the firmware's default chuff timing and recording
selection, using an audio-clock lookahead and a 50 ms scheduler control step.
It is not a port of the ESP32 physical control model. Brake deceleration is
a preview-only 25 percentage points per second; exact CV motor settings,
hardware-specific voice arbitration, full adaptive limiter/DSP, calibration,
and binary CSH metadata are not simulated. The horn uses a bounded waveform
match (up to 450 ms from the sustain head, following PMT's ingress search
limit), short overlap with correlation-compensated gain, a matched sustain
loop, and 40 ms manual release grace. This is a browser approximation of the
firmware's metadata-derived splices, not identical DSP. A short press can
transition directly to release. A crossing uses PMT's 2.0/2.0/0.6/2.5 second
blasts and 400 ms command gaps. If a release recording is too long for a
crossing gap, the preview tapers its tail to leave 60 ms quiet before the next
attack; manual holds keep the original release tail. Source WAVs are never
modified. The preview uses smooth loop seams, bounded crossfades, a five-chuff-lane soft-steal policy
and a browser output compressor. Briefly fading outgoing voices can overlap
the active lane cap. Browser audio sounds different from locomotive speakers.
Incomplete individual chuff sets may reuse available recordings at the correct
cadence (complete packs keep numbered selection and skip missing chuffs).

Recent browsers must support Web Audio, HTML dialog and native
DecompressionStream with deflate-raw. If preview cannot load or decode the
archive, the original Download remains available. Archives are bounded in size;
unsupported ZIP64, encrypted, corrupt, or unusually large archives report an
error instead of exhausting browser memory. Published uploads currently have
a separate 20 MB server limit, which this preview does not change.

## Automated checks

Node 22+:
```sh
node --test installer/audio/tests/audio-preview.test.mjs
PMT_SOUND_FIXTURES=/path/to/sounds node --test installer/audio/tests/audio-preview.test.mjs
PMT_TEST_SAMPLE_RATE=44100 PMT_SOUND_FIXTURES=/path/to/sounds node --test installer/audio/tests/audio-preview.test.mjs
PMT_TEST_SAMPLE_RATE=48000 PMT_SOUND_FIXTURES=/path/to/sounds node --test installer/audio/tests/audio-preview.test.mjs
```
The second command uses the supplied extracted sounds directory with the two
starter packs and twelve individual archives. Tests exercise the actual ZIP
reader and PCM fixture parsing, track assignments, raw scheduling, three-part
playback, voice limits, chuff cadence/sequence, diesel notches and steam layers.
The test AudioContext is a deterministic mock, not the browser's audio renderer.
The tests additionally analyze actual PCM overlap segments, verify sample
continuity at attack/sustain/release and sustain wraps, check eight release
positions plus re-press for every supplied three-part horn, and exercise the
crossing pattern using a jittered scheduler. The optional sample-rate tests
resample the fixtures to exercise common browser audio rates; this is not a
measurement of a browser's own resampler or physical speaker output.

Horn transition patch validation (2026-12-23): 12/12 tests at each of 22,050,
44,100 and 48,000 Hz, 14 ZIPs, 121 WAVs, eight complete horn/whistle triplets.
Worst measured 8 ms RMS dip relative to the quieter of the two corresponding
overlap inputs: previous 35 ms linear attack overlap 7.23 dB; corrected attack
overlap 0.60 dB; corrected sustain seam 0.41 dB; tested release overlaps 2.50 dB.
These are sample-level measurements before the browser output compressor,
not listening-test scores. No live browser/audio-device audition was performed.

## Browser acceptance (after deploying or serving the installer over HTTP/HTTPS)

1. Open Sounds & Sound Packs. Confirm both Preview and Download appear for
   all entries, with no catalog changes. Verify the original Download ZIP.
2. Preview Starter Pack Steam. Enable audio; start engine; allow the idle
   background to play. Raise throttle slowly through 18% and 70% and then
   100%; check chuff cadence and overlapping tails, bell, horn and grade
   crossing. Hold the whistle through at least two sustain loops, then release;
   check rapid re-press and the long-long-short-long crossing. Brake to zero.
   Close while sounds are playing; audio must stop.
3. Preview Starter Pack Diesel. Confirm startup to idle, progressive notches,
   neutral revving, braking and shutdown. Test horn press/release and re-press.
4. Preview a numbered three-part whistle, TimmySmallLoco, Timmy Bell, All Aboard
   and the descriptive train-station sounds. Choose sound type and confirm
   manual assignment and direct WAV replay are usable.
5. Repeat on mobile Safari and Chrome. Rotate the viewport, test a long
   touch-held horn, hide the page and confirm playback stops. Verify volume
   and the Stop all audio button. Confirm upload form behavior remains intact.

No firmware, sound archive, or upload service is included in this patch.

## Incremental horn patch

Overlay the included `installer/audio/` files onto the existing installer
source tree from the original simulator delivery. No other website file needs
replacement. Hard-refresh the deployed page before testing so cached modules
are not reused. This patch does not change firmware, raw samples, chuffs,
diesel or brake logic.
