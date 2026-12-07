# Offline metronome — development test checklist

Scope: an already-loaded BrushBeats web app. No YouTube content is downloaded or cached. A cold offline reload is not supported by this change (no service worker). Both guides are included in the initial application bundle.

- With hotspot on, load develop, choose a video, finish a brushing session. Turn hotspot off without refreshing. Stop the completed video if necessary, then start again. Expect a metronome notice and matching BPM, countdown and a full routine.
- While a video is playing, disconnect. Expect a switch when the browser reports offline or after eight seconds without advancing YouTube playback. The existing tooth progress must remain intact.
- Repeat on the flossing screen, including its handoff into brushing.
- Keep Wi-Fi connected but cut its upstream internet. Confirm stalled playback triggers the fallback.
- Pause and resume the metronome; reset; check countdown, focus areas, reminder and session completion behavior.
- Reconnect during the metronome routine; expect it to remain local until completion. On the next routine expect the chosen YouTube video to be used again when playable.
- Open a guide without a selected video; verify local metronome is available.
- Confirm no video and metronome overlap, local audio stops on pause/completion/navigation, and visual timing remains usable if browser audio is blocked.
- Confirm normal online playback still loops and finishes as previously implemented.
- Confirm English fallback strings and existing storage consent behavior; no new telemetry replay or sync mechanism is introduced.

Local metronome BPM uses the same selected BPM (or calculated BPM without a song) as the guide; audio is a synthesized Web Audio tone. Backend fetches fail promptly when browser reports offline. A playback error or stall can trigger fallback even if the browser reports online. The notification is non-blocking so a mid-session interruption does not require a tap to continue.

- Visual metronome: mute the device or use a noisy electric brush. The blue orb should pulse at the same BPM as the click. Check both guides, both jaws, countdown, focus transitions, pause/resume, reset and completion. Check that the cue avoids controls, stays static when paused, disappears after completion or return to video, and works even with audio blocked. Verify narrow mobile layouts and reduced motion.

- Manual Offline Mode: checkbox defaults off on fresh page load and appears between Extend and Alternate on both screen sizes. The underlined label opens the explanation without toggling the checkbox. With a playable video and internet, enable it, start each guide and confirm local audio/visual BPM without video or an outage warning. Mute the device to test visual-only guidance. Check automatic fallback turns the checkbox on, preserves progress and shows the existing notice. Toggle off between routines and verify normal playback on the next start; with no connectivity automatic fallback must still work. Manual selection lasts for the loaded page, not across reloads. Check both narrow and desktop layouts.

- Offline / Silent: sound is on by default. Toggle Play metronome sound off before and during both routines. No metronome clicks or completion chime; visual rhythm and elapsed time continue. Re-enable during a routine and confirm the audio rejoins the visual beat without a reset. Verify normal YouTube mode completion sound is unchanged. Sound choice lasts for the loaded page.
