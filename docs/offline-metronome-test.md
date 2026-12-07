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
