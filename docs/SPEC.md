# LastRep — Product Specification

> Living specification for **LastRep**, a simple, clean, 100% client-side mobile PWA fitness tracker driven by a camera-first machine loop and injury-aware coaching.
>
> **Last updated:** 2026-12-22

---

## 1. Core In-Gym Experience (Camera-First Loop)

LastRep is designed to stay completely out of your way in the gym with a **3-tab interface** (`Train`, `History`, `Settings`) and one focused loop:

1. **Start Training**: Walk into the gym (default `SportCity`), optionally check distance via the saved GPS **Near Gym?** button, pick your day from your active split (`Upper / Lower`, `Push / Pull / Legs`, or `Full Body`) and readiness (`Fresh` / `Normal` / `Tired`), and tap **Start Training**. LastRep immediately records `startedAt`.
2. **Snap Machine Photo**: Walk to your first machine and tap **Take Machine Photo**.
   - LastRep compresses the photo (`768px` JPEG for fast gym uploads) and sends it **along with the list of machine names discovered in your past workouts** to Gemini Vision (`gemini-3.5-flash-lite` primary with `thinking_level: 'minimal'`, `12s` per-attempt timeout, and automatic fallback to `gemini-flash-lite-latest` / `gemini-flash-latest`, BYOK in Settings).
   - Live step-by-step progress clues (compressed size, model called, elapsed time) show what the system is doing, with a 1-tap **Type name instead** button that cancels cleanly so a slow network never breaks your flow.
   - Diagnostic timings, HTTP status codes, and errors (never API keys or raw images) are saved locally in **Settings → Diagnostics** with 1-tap copy to clipboard.
   - **No static machine catalog**: The model reads placard/sticker labels first (e.g., Precor, TECA) and either selects an existing machine name from your past history or identifies a brand-new machine name with tailored form cues.
   - If offline or no Gemini key is set yet (or a scan fails), a clean 1-field fallback lets you tap a past machine name or type a new one — `inferMachineMetadataFromName` immediately supplies movement-specific muscle groups, rep bands, and form cues, and enriches them with AI text-only tips in the background when a key is saved.
3. **See Starting Weight & Reps → Record Set**:
   - The focused machine card shows your **Coach Target weight & reps** for Set 1 (based on past performance + injury guardrails) and big thumb-friendly `Weight` & `Actual Reps` steppers + compact Effort (`Easy` / `Solid` / `Hard`) and Comfort (`OK` / `Tight` / `Pain`) toggles.
   - Optional 1-tap **Start Set N** stops the rest timer cleanly (locking `actualRestSeconds`) and times the set itself (`startedAt`, `durationSeconds`).
   - Tap **Record Set 1** (or **Finish & Record Set N**) → logs actual weight, actual reps, effort, pain, optional set duration, and starts the live **Rest Timer** measuring exact rest seconds until the next set.
   - Continue through Set 2, Set 3, etc.
4. **Next Machine (Restart Loop)**:
   - Walk to your next machine and tap **Next Machine — Take Photo**.
   - LastRep closes out the previous machine, records transition time, identifies the new machine, and restarts the weight/reps loop cleanly.
5. **Pause & Stop Training**:
   - Tap **Pause** / **Resume** anytime to record exact pause intervals.
   - Tap **Finish** (positive green CTA) when done → saves the complete training session (start/end time, active duration, total pause duration, actual rest intervals, transitions, machines, weights, reps, effort/pain, readiness), logs your gym check-in, rotates to the next day in your active split, optionally auto-syncs to Google Drive if enabled and signed in, and shows a crisp session summary.
   - During a session, tap any machine under **Other Machines This Session (tap to switch)** for effortless **superset** switching, mark unilateral machines (`L/R`), keep the screen awake automatically (Wake Lock), and enable an optional soft **Web Audio rest-complete chime**.

---

## 2. Default Training Routine & Telemetry

- **Customizable Workout Splits**: Default **3×/week alternating Upper / Lower** (`Upper`: Back, Chest, Shoulders, Arms; `Lower`: Legs, Arms), configurable during Onboarding or in **Settings** to **Push / Pull / Legs** or **Full Body**.
- **History Editing & Machine Management**: Edit past set weights/reps inline, auto-save session notes, soft-delete workouts (propagated via sync tombstones), and rename, add setup notes, or merge duplicate discovered machines right inside **History**.
- **Export & Privacy-Friendly Analytics**: One-tap `lastrep-data.json` backup/import, `lastrep-workouts.csv` spreadsheet export, opt-in silent Google Drive auto-sync after finishing a workout, and anonymous cookieless GoatCounter analytics (skips `localhost`, sends only tab views and generic event names — never keys, names, weights, or photos).
- **Default Gym & Units**: `SportCity`, `kg` (configurable to `lb`, 2–6×/week).
- **Automatic Rich Telemetry Recorded Per Session**:
  - `startedAt`, `completedAt`, `activeDurationSeconds`, `totalPauseSeconds`
  - `pauses[]` (`pausedAt`, `resumedAt`, `durationSeconds`)
  - Per machine (`ExerciseLog`): `machineId`, `machineNameSnapshot`, `identifiedBy` (`ai` | `manual`), `startedAt`, `completedAt`, `transitionSecondsFromPrev`, `coachSummary`
  - Per set (`SetLog`): `setNumber`, `weight`, `reps`, `targetWeight`, `targetReps`, `effort`, `painLevel`, `painJoint`, `startedAt`, `durationSeconds`, `actualRestSeconds`, `isWarmup`, `loggedAt`

---

## 3. Coaching & Injury-Prevention Rules (Deterministic Local Engine)

All progression and safety math runs locally in TypeScript (`src/coaching/engine.ts`):

1. **Slow Double Progression**: Bumps weight by `+1 × weightStep` only after hitting `maxReps` across all target sets cleanly (`Easy` or `Solid`, zero pain). Resets target reps to `minReps` after a weight bump.
2. **No-Ego Jump Cap**: If `+weightStep` exceeds `10%` of current load, asks for `+2` buffer reps before stepping up.
3. **Arm / Elbow Overlap Guardrail**: Tracks 7-day weighted arm sets across Upper & Lower days and caps Lower-day arm isolation to 2 tendon-friendly sets (or lighter weight if elbow/wrist tightness was logged).
4. **Live Pain Protocol**: `Tight` holds weight steady; `Pain` (sharp) immediately advises stopping that machine today and drops next-session weight by `~15%`.
5. **Return-From-Break Ramp**: Applies `-10%` (`>10` days off) or `-15%` (`>21` days off) gentle re-entry weight.
6. **Deload Nudge**: Suggests a `~80%` recovery deload session after 5 consecutive active weeks without a deload or repeated near-limit fatigue.

---

## 4. Confirmed User Decisions Log

| Date | Decision | Details |
| :--- | :--- | :--- |
| 2026-12-18 | Platform & Architecture | 100% client-side mobile-first PWA; IndexedDB local storage; single-file JSON & Google Drive sync; BYOK Gemini Vision |
| 2026-12-18 | Theme & Living Docs | Dark gym-mode default (+ Light/System); keep `docs/SPEC.md`, `docs/ARCHITECTURE.md`, `docs/PROGRESS.md` continuously updated |
| 2026-12-21 | Simplified Camera-First UX | Streamlined to 3 tabs (`Train`, `History`, `Settings`). Focused single-machine loop: Start Training → Take Photo → Target Weight/Reps → Record Set → Next Machine Photo → Pause / Stop Training |
| 2026-12-21 | Dynamic Machines Only | Removed static 40-machine catalog and pre-seeded machines. Machines are discovered solely from photos/history, feeding past machine names back to Gemini Vision for consistent matching |
| 2026-12-21 | Full Timing & Pause Tracking | Automatically record session start/end, pauses, exact rest intervals between sets, and machine transition times |
| 2026-12-21 | App Rebrand → LastRep | Renamed from Fitboy to **LastRep** (training-to-failure identity), updated PWA manifest, DB (`lastrep_db`), and backup filename (`lastrep-data.json`, backward-compatible with legacy `fitboy` backups) |
| 2026-12-22 | Gym Field-Test Improvements | Fast `gemini-3.5-flash-lite` primary vision (`thinking_level: 'minimal'`, `768px` upload, `12s` timeout), live scan clues + copyable diagnostics, optional **Start Set** timer stopping rest accurately, tailored manual exercise tips (`exerciseTips.ts` + background AI enrichment), live API key validation in Settings, and pre-camera API key gating |
| 2026-12-22 | LLM Historical Analysis & Advice | Added global **AI Coach Analysis** card in `History` (synthesizing progress, strengths, focus next, injury watch, and rest/pacing) and concise **History-Based AI Advice** per machine right next to existing form cues in `Train` and under `Machine Progress` in `History`, powered by standalone prompts (`global-coach-analysis.md`, `exercise-history-advice.md`) and fingerprinted local caching |
| 2026-12-22 | Full Technical & Functional Improvements + Analytics | Added GoatCounter analytics + build-time CSP, `ErrorBoundary` + safe DB init + live system theme + custom `ConfirmDialog` + lazy-loaded pages, Wake Lock + rest chime + near-gym GPS check, superset switching + pin-read badge + unilateral (`L/R`) flag + readiness check-in, history editing/soft-deletion + duplicate machine merging, sync deletion tombstones + CSV export + smaller `320px` thumbnails + Drive auto-sync, customizable splits (`Upper / Lower`, `Push / Pull / Legs`, `Full Body`), modular timer-isolated `src/components/train/` refactor, and React Testing Library UI tests |
