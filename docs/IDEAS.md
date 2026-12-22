# LastRep — Future Ideas & Backlog

> Living backlog of near-term polish items, deployment tasks, and outside-the-box explorations so we can evaluate and pick them up after real-world gym testing.
>
> **Last updated:** 2026-12-23

---

## 1. Near-Term High-Signal Polish (Validate in the Gym First)

| Idea | Problem It Solves | Effort | Trade-Offs / Notes |
| :--- | :--- | :---: | :--- |
| **Accidental "Finish" guard (Confirm or Undo/Reopen)** | Tapping **Finish** in the active header immediately ends a workout if ≥1 set is logged, with no way to reopen it. | Small | `ConfirmDialog` adds 1 extra tap at the end; an **Undo / Reopen** button on the `Training Complete!` summary card protects against stray taps with zero extra friction. |
| **Compact "Last time" sets line on active machine card** | Coach Target shows what to aim for today, but not exact previous sets at a glance (e.g. `Last time (4d ago): 45×12 · 45×11 · 45×10`). | Small | Very motivating in the gym with minimal visual clutter. |
| **Wire `Tired` readiness into local coaching engine** | `Fresh / Normal / Tired` is saved and sent to LLM global analysis, but `src/coaching/engine.ts` doesn't adjust today's targets yet. | Small | Holding weight flat (instead of suggesting a `+step` bump) when `readiness === 'tired'` makes the selector immediately useful offline. |
| **1-tap quick-pick chips for repeat machines** | Once you reuse the same ~12 machines at your gym, snapping a photo every time may feel slower than tapping a recent machine. | Small | Wait for 3–5 gym sessions first — if photo scan + pin reading feels fast enough, keep the screen minimal. |
| **Public Google Cloud OAuth Client ID (`VITE_GOOGLE_CLIENT_ID`)** | Drive sync currently requires pasting a Client ID in Settings, and GIS tokens live only in memory across reloads. | Small (infra) | Needed only if you want 1-tap Drive sync for public users or seamless phone ↔ laptop sync. |
| **Pass active split into `recognize-machine.md`** | Vision prompt still mentions `Upper / Lower` even when a user selects `Push / Pull / Legs` or `Full Body`. | Tiny | Low urgency — Gemini already returns valid tags, just cleaner for PPL/Full Body users. |

### Known Web PWA Platform Constraints
- **Background rest chime**: Wake Lock keeps the screen on while LastRep is open, and elapsed rest stays exact via timestamps, but mobile browsers/PWAs do not reliably play Web Audio chimes while locked or backgrounded.

### Explicitly Out of Scope (Avoid Bloat)
- Static 100+ exercise catalogs, 3D anatomy maps, or social/gamification feeds.
- Direct gym-portal scraping (e.g. SportCity login scraping) — fragile and unnecessary.
- Heavy chart/UI libraries — keep pure SVG + zero runtime vulnerabilities.

---

## 2. Outside-the-Box Explorations (Unique to LastRep's DNA)

These ideas specifically leverage LastRep's **camera-first**, **BYOK Gemini multimodal**, **injury-aware**, and **100% client-side** strengths:

1. **5-Second AI Form-Check Video Clip (Biomechanics Coach)**
   - Prop your phone on a water bottle, record a 5–8s clip of a hard set, and send it via your own BYOK Gemini call (Gemini natively understands short video).
   - Returns *one* specific joint-safety or tempo cue (e.g., *"Elbows flaring on reps 8–10 — drop seat 1 notch and slow the lowering"*). Video is never persisted or uploaded to any third-party server.
2. **Voice-Only "Sweaty Hands" Set Logging**
   - One thumb tap on a mic button between sets: say *"11 reps, felt hard, slight left elbow tightness"* → Web Speech API (or Gemini audio) parses reps, effort, pain level, and joint automatically without fiddling with small inputs.
3. **Visual Seat & Pin Memory ("Setup Snapshot")**
   - Instead of typing `"Seat 4, backrest 2"`, snap a close-up photo of the seat/lever notch once and attach it to the machine card as a tiny 1-tap visual reference for next time.
4. **"Machine Occupied!" Smart Swap**
   - Peak hour at the gym and the machine is taken? Tap **Machine Taken?** → suggests an equivalent machine already in your gym history (or a cable/dumbbell fallback) hitting the same muscles while respecting your sensitive joints, with an estimated starting weight so you don't cool down waiting.
5. **Personal Gym Muscle-Coverage Radar**
   - Because LastRep dynamically learns *your* gym's real machines, it can map 14-day muscle volume and highlight blind spots (e.g., *"Strong quads & chest, zero direct hamstrings or rear delts in 2 weeks — look for a Seated Leg Curl or Reverse Pec Deck next visit"*).
6. **Per-Machine Native Stack Calibration (`kg` / `lb` / `level #`)**
   - Some machines only label plates `1..15`, or mix `lb` stacks inside a `kg` gym. Allow a per-machine unit/scale, or snap a photo of the weight stack placard once so Gemini extracts the `plate # → kg` table automatically.
7. **"Express 25-Minute Mode" (Time-Crunched Sessions)**
   - Toggle *"Short on time"* before **Start Training** → trims targets to 2 high-quality sets, pairs opposing known machines into supersets, and tightens rest targets to 60s so busy days still count instead of becoming skipped workouts.
8. **Injury-Safe Eccentric Tempo Pacer (Haptic / Visual)**
   - Built for the **LastRep** philosophy (training close to failure without joint strain): an optional subtle 3-1-1 visual/haptic pulse during `Doing Set N` (3s slow lower, 1s pause, 1s drive) to maximize stimulus at lighter, tendon-friendly loads.
9. **Local-Only "Strength Story" Share Card (`<canvas>` PNG)**
   - Zero backend or social network: generate a crisp dark-mode milestone image locally on `<canvas>` (e.g. monthly tonnage, streak, biggest machine PR) shareable via Web Share API to WhatsApp or friends.
10. **Shareable Gym Machine Pack (Stripped of Personal Data)**
    - Export *only* your discovered gym's machine metadata (names, brands, weight steps, form cues — zero weights, logs, or personal info) as a tiny JSON or QR share so a friend at the same gym starts with your club's machines pre-named.

---

## 3. Optional Body Metrics & Athlete Context (For Smarter Coaching)

> Principle: **Keep 100% optional and low-friction.** Never block workouts or turn LastRep into a calorie/scale tracker — only collect metrics that genuinely improve starting weights, progression math, injury prevention, or AI Coach advice.

### High-Signal Metrics Worth Adding Later
1. **Training Goal** (`Strength & Muscle` | `Fat Loss / Maintain` | `Longevity & Joint Health` | `Rehab / Return`)
   - One-time profile pick; dramatically improves AI coaching and local deload/rep-band tuning (e.g., holding strength during a fat-loss cut is a win, not a stall).
2. **Bodyweight (Profile + optional periodic log)**
   - Calibrates conservative starting weights on brand-new machines, enables accurate bodyweight/assisted machine tracking (dips, pull-ups), provides relative-strength context for the AI Coach, and correlates weight loss/gain with strength trends.
3. **Experience Level (`Beginner` | `Intermediate` | `Experienced`) & Optional Age Band**
   - Helps tune warm-up sets, progression speed, and tendon recovery margins (e.g., 40+/50+ lifters benefit from slightly earlier deload nudges and extra elbow/shoulder care).
4. **Optional Height & Biological Sex (completely optional)**
   - Improves initial machine weight guesses on first scan and relative strength context for global AI analysis.
5. **Pre-Session Recovery Context (`Fresh` / `Normal` / `Tired`)**
   - Already captured on `WorkoutSession.readiness`; wire `Tired` into `src/coaching/engine.ts` so it holds weight steady on rough days and correlates with sleep/recovery notes in AI Coach summaries.

### How They Wire In (When Implemented)
- Store all athlete context fields as optional properties on `UserProfile` (plus an optional `bodyMetrics` table for periodic bodyweight check-ins with a compact trend chart in `HistoryPage`).
- Feed only populated fields into the local coaching engine (`src/coaching/engine.ts`) and your BYOK Gemini prompts (`recognize-machine.md`, `global-coach-analysis.md`, `exercise-history-advice.md`) — never into analytics.

### Explicitly Skip (Low Coaching Value / High Friction)
- **Consumer scale body-fat %, tape measurements, calories/macros, BMI** — noisy, high logging burden, better handled by dedicated health apps.
- **Direct Apple Health / Google Health Connect sync** — unavailable to pure client-side web PWAs without a native app wrapper.
