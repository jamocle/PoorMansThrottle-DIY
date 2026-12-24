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
  natural bell stop, bounded rhythmic voices, exact managed source stop,
  and generic brake three-part playback.
- `pmt-audio-pcm.js`: shared waveform matching, cyclic PCM sampling and
  correlation-compensated blend helpers extracted unchanged from the horn
  engine.
- `pmt-diesel-audio.js`: PMT-derived pitch analysis/validation, family-median
  correction, sample-aligned takeover, source-rate glide, adaptive target
  handoff, periodic unshifted target loop and diesel startup/shutdown.
- `pmt-horn-audio.js`: waveform-matched browser PCM preparation for horn/whistle
  0211/0212/0213. Attack and sustain run in one Web Audio source with an
  independently repeating sustain region; the handoff and loop seams never
  depend on a JavaScript timer. Release and retrigger use the outgoing audio
  position to create a continuous transition on the audio clock. The
  crossing phrase is prepared once per assigned triplet and plays as one
  non-looping audio buffer, independent of the control scheduler.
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
blasts and 400 ms command gaps, with attack starts at 0.0, 2.4, 4.8, 5.8 s.
All four attacks, matched sustains and releases are pre-rendered on a single
sample clock. For the first three blasts, where a release recording is too
long for the crossing gap, the preview applies a smooth taper (up to 180 ms)
to leave 60 ms quiet before the next attack; the final release and all manual
holds keep the original release tail. The bell uses the existing natural
completion behavior after its 13-second command. Source WAVs are never
modified. The preview uses smooth loop seams, bounded crossfades, a five-chuff-lane soft-steal policy
and a browser output compressor. Briefly fading outgoing voices can overlap
the active lane cap. Browser audio sounds different from locomotive speakers.
Incomplete individual chuff sets may reuse available recordings at the correct
cadence (complete packs keep numbered selection and skip missing chuffs).

### Diesel notch transition details

PMT 5.0.2 r381 uses a 120 ms sample-aligned takeover, 1000 ms outgoing
source-rate ramp and content-dependent 120–300 ms target handoff. The
browser implements those stages in a PCM composite (the old and takeover
voices are identical in phase, so one continuous signal is equivalent to
their constant-sum overlap). The target recording plays at its recorded
speed after the handoff. No JS callback is needed mid-transition.

Pitch analysis uses normalized autocorrelation at 22,050 Hz, 40–240 Hz,
2048-sample windows, 250 ms edge trim and a median estimate of 3–5 windows.
The same 0.25 confidence threshold, direction validation, 6–360 cent
adjacent-notch range and median of valid positive family steps are used.
If no valid measurement/family correction exists, use a waveform-matched
110–120 ms non-pitch-glide handoff. Unlike the MCU, the browser computes
matches from current decoded PCM rather than binary CSH sidecars;
resampling, matching and the adaptive gain model are browser equivalents,
not the firmware's bit-for-bit fixed-point DSP.

The firmware command step delays (idle-to-notch 1.4 s, notch-up 1.1 s,
notch-down 1.4 s, notch-to-idle 1.8 s) are preserved as minimum intervals.
Because 120 ms takeover + 1000 ms ramp + handoff can exceed 1.1 s, the
browser waits until the audible transition finishes before issuing the
next adjacent notch. New throttle commands replace target demand, never
interrupt an in-flight glide. Startup retains 0090's authored duration
(with a short matched splice at its end) and waits for idle; on power-off,
shutdown waits for startup and brake release, then splices to full 0091.
While braking, prime mover demand follows the preview's decelerating
throttle. Neutral still follows commanded throttle. Missing notch tracks
retain the existing fallback selection.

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
Diesel checks cover all nine pitch summaries, all sixteen adjacent upward
and downward handoffs, correction of invalid pitch direction, actual sample
continuity and loop attachment, one-second pitch slope, fast demand changes,
partial individual packs, full startup/shutdown, and simultaneous grade
crossing plus diesel acceleration. Grade checks inspect the rendered
four-burst PCM including release splice endpoints and quiet command gaps,
final release, user override and a long simulated control-loop stall.

Diesel/grade patch validation (2026-12-23): 15/15 tests at each of 22,050,
44,100 and 48,000 Hz, 14 ZIPs, 121 WAVs, eight complete horn/whistle triplets.
All 16 diesel transitions at each rate use the correct pitch direction;
four transitions use the PMT-family-median correction (129 cents at these
fixtures). Worst measured diesel handoff 8 ms RMS dip relative to the
quieter overlap input: 2.61 dB at 22,050 Hz, 1.89 dB at 44,100 Hz, 3.76 dB
at 48,000 Hz for the tested phase sequence. Horn attack/loop/release tests
from the previous fix also pass at all three rates. These are sample-level
measurements before the browser output compressor, not listening-test scores.
No live browser/audio-device audition was performed.

## Browser acceptance (after deploying or serving the installer over HTTP/HTTPS)

1. Open Sounds & Sound Packs. Confirm both Preview and Download appear for
   all entries, with no catalog changes. Verify the original Download ZIP.
2. Preview Starter Pack Steam. Enable audio; start engine; allow the idle
   background to play. Raise throttle slowly through 18% and 70% and then
   100%; check chuff cadence and overlapping tails, bell and horn.
   Hold the whistle through at least two sustain loops, then release;
   check rapid re-press. Brake to zero.
   Close while sounds are playing; audio must stop.
3. Preview Starter Pack Diesel. Wait for the full 0090 recording (about
   30 seconds in the supplied starter pack). Test 0→100→0 throttle; listen
   to each smooth notch ramp, then reverse demand mid-glide. Test neutral
   revving, braking and shutdown. Test horn
   press/release and re-press.
4. Preview a numbered three-part whistle, TimmySmallLoco, Timmy Bell, All Aboard
   and the descriptive train-station sounds. Choose sound type and confirm
   manual assignment and direct WAV replay are usable.
5. Repeat on mobile Safari and Chrome. Rotate the viewport, test a long
   touch-held horn, hide the page and confirm playback stops. Verify volume
   and the Stop all audio button. Confirm upload form behavior remains intact.

No firmware, sound archive, or upload service is included in this patch.

## Incremental diesel and grade-crossing patch

Overlay the included `installer/audio/` files onto the existing installer
source tree from the original simulator delivery. The files incorporate
the earlier horn-transition changes, so the patch works after either the
original simulator or the previous horn patch. No other website file needs
replacement. Hard-refresh the deployed page before testing so cached modules
are not reused. This patch does not change firmware, raw samples, steam
chuffs or standalone brake playback.

## PMT Sound Workbench — private contribution preview

This incremental patch builds on the PMT Audio Simulator, Horn Transition Fix,
and Diesel/Grade Crossing Fix already installed in the website. It adds a local
workbench to the Sound Packs crowdsourcing form, not to the firmware. Overlay
the ZIP at the existing documentation/installer repository root, preserving the
`installer/` path. No server/Worker, Turnstile configuration, sound library, or
firmware replacement is included. The previous audio engine, horn, chuff, diesel
transition, grade-crossing and locomotive scheduler code is unchanged.

### Workflow

1. Open Sound Packs and the Sound Workbench section. Pick one local ZIP,
   multiple WAVs, or WAVs plus optional .set files. A drop zone accepts the same
   inputs. Standard single-engine pack roots can be detected when the upload
   type has not yet been selected.
2. Choose Diesel or Steam and Full Sound Pack or Individual Sounds. Individual
   sounds use a selectable sound type. The original simulator roles are used;
   recognizable four-digit names fill track assignments automatically, and
   other recordings can be assigned to a role or custom track 0001–9999.
3. Preview locally. The simulator receives the same mapped WAVs and .set
   settings that the ZIP will contain. Raw WAV audition also remains available.
   Change assignments in the workbench, rather than in the local preview.
4. Prepare & download ZIP locally. A pack uses `steam/NNNN.wav` or
   `diesel/NNNN.wav`; individual numbered sounds use root `NNNN.wav`.
   Existing safe non-audio entries are retained, recognized numbered .set
   sidecars follow their recordings, and hidden system files are omitted on
   rebuild. Unchanged safe archives can retain their original compressed
   records. WAV payload bytes are never modified. Unnumbered custom WAVs may
   be retained, with a warning to assign a PMT number before installing.
   README.md uses the existing crowdsourcing metadata format (a locally
   prepared timestamp is not evidence of a submission).
5. If desired, enter a descriptive name and explicitly select Submit Sound
   Upload. The existing secure endpoint, human verification, review process,
   20 MB post-README limit and multipart field names remain unchanged. The
   workbench remains usable with missing/unavailable submission configuration.
   No sound bytes leave the browser through this feature before submission.
   Original files are never changed; Clear files releases the local selection.

### Validation and limits

- ZIP32 stored and deflated entries are supported, with CRC checks, bounded
  extraction, and rejection of unsafe/duplicate paths, encrypted files,
  unsupported ZIP variants and non-file entries.
- Inputs: 128 MiB archive, 48 MiB per recording/entry, 96 MiB total expanded
  selection; up to 4096 entries. These are preview limits, not upload limits.
- Export/submit require the documented PMT mono signed 16-bit PCM WAV format
  at 22,050 or 44,100 Hz. 44,100 Hz requires the matching firmware sample-rate
  setting. The preview may still audition browser-decodable incompatible WAVs.
- Duplicate tracks and conflicting output paths must be resolved. Incomplete
  supported sound sequences warn rather than forcing users to supply every
  optional locomotive recording. Preview remains available for partial sets.
- Compression uses native browser deflate-raw where supported, with ZIP stored
  fallback. The final submission size is checked after README.md is added.
  Local downloads exceeding 20 MB remain available, but cannot be submitted.

### Verification

Node 24, using the supplied unmodified `sounds(2).zip` unpacked to a directory
containing `steam/` and `diesel/`:

```sh
PMT_SOUND_FIXTURES=/path/to/sounds node --test installer/audio/tests/sound-workbench*.test.mjs
for rate in 22050 44100 48000; do
  PMT_SOUND_FIXTURES=/path/to/sounds PMT_TEST_SAMPLE_RATE=$rate \
    node --test installer/audio/tests/audio-preview.test.mjs
done
```

- 8 new workbench tests (including real form/controller integration with a
  mocked DOM, Turnstile and submission endpoint): all passed.
- All 14 supplied archives, 121 WAVs: round-trip preview/export byte equality,
  normalized paths, README metadata and source file integrity passed.
- Existing 15 simulator tests at each of 22,050, 44,100 and 48,000 Hz:
  45 passing regression test executions.
- Network isolation: no submission requests during local preview/download;
  one mocked POST after the explicit submit action, with the existing fields
  and exact prepared WAV contents. Secure live service was not contacted.
- The available Chromium launcher lacks its executable; actual interactive
  browser/audio listening and visual review were not run. Perform a final
  smoke test on the deployed website (select, preview, download, optional
  submission with authorized recordings) before public announcement.

## Grade Crossing control removal

The website simulator no longer offers the Grade Crossing button. Manual
hold, short and long horn/whistle controls remain. The internal crossing
implementation and firmware functionality are unchanged.

## Configurable sound categories

The authoritative registry is `sounds/categories.json` in the DIY repository.
The installer reads it on initialization. The Cloudflare Worker reads that same
public file from the DIY repository's main branch; the Windows submission
processor reads it from the local DIY checkout. The Worker and processor
updates are delivered separately; install all three to enable new submissions.

Each category defines an immutable folder ID, a display label, a playback
profile (`steam`, `diesel`, or `individual`), and `allowPacks` (boolean).
The individual profile supports non-engine-specific sound types (horn/whistle,
bell, brake, chatter and custom WAVs), not full locomotive engine packs.
Steam/diesel profiles reuse their established PMT track mapping and folder
names inside a locomotive ZIP, even if the public library category ID differs.

To add a category later, edit the registry, commit/push to DIY main, and sync
the local DIY checkout before processing new submissions. For example:
`{"id":"electric","label":"Electric","profile":"individual","allowPacks":false}`.
No website, Worker or processor source edits are needed. Published individual
archives live under `sounds/<id>/individual/`; pack archives (when enabled)
live under `sounds/<id>/`. The processor retains its pre-existing individual
submission scope. It creates the destination directory when processing an
approved individual submission. Do not rename an existing ID without moving
its associated library files. Missing or invalid registry data blocks uploads
rather than accepting unknown categories or unsafe paths. GitHub publication
and cache propagation can take a short time.

The Grade Crossing button remains removed. No audio engine, horn, diesel,
chuff, firmware, or source recording changes are included.

Verification: existing 23 simulator/workbench tests plus the config-only
category test pass with the supplied fixture library (14 archives, 121 WAVs).
The controller test also checks dynamic category controls, gallery paths,
ZIP bytes, and a mocked future-category submission. Worker tests are in the
separate Cloudflare delivery. No live submissions were made.

## Reopen and correct an existing PMT ZIP

Use **Choose Files** (or drag/drop) in the existing sound submission form
and select a ZIP downloaded from the website or submission queue. The
workbench restores category, pack/individual selection, sound name, individual
playback type, and numbered PMT track assignments. A root PMT README takes
precedence over a single legacy nested README. Older ZIPs without a playback
type infer it from the numbered tracks where unambiguous; otherwise they use
custom playback. If no configured category can be determined from the
metadata, archive folders or submission filename, select one manually.
Missing or ambiguous metadata is flagged for review. Category IDs and
supported collection types are still governed by the existing registry.

All fields remain editable. Use **Add recordings**, **Replace WAV**, and
**Remove** in the assignment list to change the local selection. Replacement
retains the original track and associated settings; removal also removes
matching .set files. WAVs are never transcoded. Preview uses the current
assignments. **Prepare and Download ZIP** creates a new local archive with
normalized filenames, unchanged selected WAV bytes and a fresh root README.
For individual recordings, the README now also includes an optional
`soundType` field, so the selected playback behavior survives another import.
Other submission metadata fields remain compatible with the existing
processor. Historical submission timestamps and identifiers are not restored.
**Submit** uses the same verified POST endpoint and creates a new submission;
it does not update or delete any previous publication or queued ZIP.
No uploads occur during ZIP import, editing, preview or download.

Deploy this incremental patch over the previous DIY sound-categories update.
No Cloudflare, Windows processor, category registry, firmware or simulator
audio changes are required.

Verification: use the original supplied sound library for the existing
regression suite and the converted sound library for the new import tests:

```sh
PMT_SOUND_FIXTURES=/path/to/original/sounds \
PMT_CONVERTED_FIXTURES=/path/to/converted/sounds \
PMT_TEST_SAMPLE_RATE=22050 node --test installer/audio/tests/*.test.mjs
for rate in 44100 48000; do
  PMT_SOUND_FIXTURES=/path/to/original/sounds PMT_TEST_SAMPLE_RATE=$rate \
    node --test installer/audio/tests/audio-preview.test.mjs
done
```

The import tests cover all 15 converted ZIPs (125 WAVs), exact recording
bytes, metadata and tracks before and after export/reopen, legacy metadata,
unknown categories, adding/replacing/removing recordings and associated
settings. A form/controller test reopens a miscategorized published ZIP,
changes its category and name, edits WAVs, previews and downloads without
uploading, then exercises two explicit new submissions with the existing
request contract and no prior submission ID. Network, DOM and verification
are mocked; no live service or interactive browser audio was exercised.

## Guided near-full-screen Sound Workbench

Open **Sound Workbench & community submissions → Open Sound Workbench**.
The dialog occupies 95% of the browser viewport in width and height, with a
scrollable content area and persistent navigation. The workflow is:
1. Choose a ZIP or WAV files. Existing PMT ZIP information is restored.
2. Configure category, pack/individual type, playback behavior and name;
   review or edit recording roles and preview in the simulator. The role
   labels show plain-language start/loop/end wording and PMT track numbers.
   Back and Next preserve the local recordings and assignments.
3. Download a local ZIP or explicitly submit a new ZIP for community review.
   Completing human verification is needed only for submission; its widget
   initializes when this step is visible. Narrow verification areas use a
   compact widget. A descriptive name remains required for submission.
   The existing ZIP validation and upload contract are unchanged.

Close and reopen the dialog during the same page session to continue the
current step. Close and navigation are locked while a ZIP is being prepared
or submitted. Closing the separate simulator returns focus to Preview sounds
in the workbench. Clear files returns to step 1. A successful submission
also returns to step 1 and shows the success confirmation. Refreshing or
leaving the page does not preserve local work.

The category gallery now includes the matching transparent
`installer/general-sounds.png` illustration for individual-profile
categories (General and future categories using that profile).
Category registry content, sound files, playback engine, Cloudflare
Worker and Windows submission processor are unchanged.

The controller tests cover opening/closing/reopening the workbench, Back
and Next, validation gating, preview focus return, deferred verification,
compact verification layout, downloads and explicit new submissions, plus
the prior ZIP restoration/editing and confirmation workflows. All existing
fixture and playback tests remain included. The controller tests mock
DOM and upload endpoints; the local Chromium/Playwright browser
executables are unavailable, so actual interactive browser layout and the
live secure-upload service still require a final smoke test.
