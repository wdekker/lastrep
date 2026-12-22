# LastRep — Architecture & Technical Design

> Living technical architecture guide for **LastRep**.
>
> **Last updated:** 2026-12-22

---

## 1. Architectural Style

LastRep is a **100% client-side, local-first Static Progressive Web App (PWA)**:
- Zero backend server, zero database hosting cost, zero central user accounts.
- Deployable as static files to Cloudflare Pages, GitHub Pages, Vercel, Netlify, or Firebase Hosting.
- Offline-first via Workbox Service Worker (`vite-plugin-pwa`) + IndexedDB (`Dexie.js`).

---

## 2. Repository Structure

```text
fitboy/
├── docs/
│   ├── SPEC.md                 # Product specification, UX loop & coaching rules
│   ├── ARCHITECTURE.md         # Technical architecture & data model (this file)
│   └── PROGRESS.md             # Milestone status, implemented features & resume context
├── public/
│   └── icons/icon.svg          # PWA vector icon
├── src/
│   ├── types/models.ts         # Core domain interfaces (telemetry, pauses, sets, sync)
│   ├── db/
│   │   ├── database.ts         # Dexie IndexedDB schema (`lastrep_db`)
│   │   ├── mutations.ts        # Edit sets/notes, soft-delete workouts & merge/rename machines
│   │   ├── mutations.test.ts   # Vitest unit tests (4 tests)
│   │   └── seed.ts             # Seeds profile + default SportCity gym only (no static machines)
│   ├── coaching/
│   │   ├── engine.ts           # Progressive overload, injury guardrails & session telemetry stats
│   │   ├── engine.test.ts      # Vitest unit tests (14 tests)
│   │   ├── exerciseTips.ts     # Keyword movement-pattern matcher for tailored manual form cues
│   │   └── exerciseTips.test.ts# Vitest unit tests (4 tests)
│   ├── prompts/
│   │   ├── recognize-machine.md      # Standalone vision identification prompt (imported via ?raw)
│   │   ├── form-tips-by-name.md      # Standalone text-only form tips prompt (imported via ?raw)
│   │   ├── global-coach-analysis.md  # Standalone global historical coaching prompt (imported via ?raw)
│   │   ├── exercise-history-advice.md# Standalone per-machine history advice prompt (imported via ?raw)
│   │   ├── index.ts                  # Prompt template loader & variable renderer
│   │   └── index.test.ts             # Vitest unit tests (5 tests)
│   ├── services/
│   │   ├── analytics.ts        # Privacy-first GoatCounter wrapper (skips localhost)
│   │   ├── coachAnalysis.ts    # Compact history builders, local cache & LLM analysis calls
│   │   ├── coachAnalysis.test.ts# Vitest unit tests (4 tests)
│   │   ├── diagnostics.ts      # Rolling local diagnostic logger & copyable plain-text report
│   │   ├── gymFeedback.ts      # Screen Wake Lock hook & Web Audio rest-complete chime
│   │   ├── imageUtils.ts       # Single-pass timeout-safe photo resize/compression (768px AI / 320px thumb)
│   │   ├── geminiVision.ts     # BYOK Gemini Flash-Lite recognition, key validation, timeouts & AI tips
│   │   ├── geminiVision.test.ts# Vitest unit tests (4 tests)
│   │   ├── fileSync.ts         # Portable lastrep-data.json export/import/tombstone merge & CSV export
│   │   ├── fileSync.test.ts    # Sync merge/tombstone/CSV unit tests (5 tests)
│   │   ├── googleDriveSync.ts  # Client-side Google Drive GIS OAuth (`drive.file`) & silent auto-sync
│   │   └── location.ts         # Opt-in GPS bookmark & distance helper
│   ├── components/
│   │   ├── train/              # Modular TrainPage components with isolated timers
│   │   │   ├── formatters.ts          # Duration formatting & coach tone helpers
│   │   │   ├── ActiveSessionHeader.tsx# Sticky header owning isolated 1s session timer
│   │   │   ├── IdleTrainView.tsx      # Split/readiness picker, near-gym GPS & start card
│   │   │   ├── MachineScanCard.tsx    # Live scan progress card with isolated 250ms timer
│   │   │   ├── ManualMachinePicker.tsx# Fallback picker, past machines & retry UI
│   │   │   └── ActiveMachineCard.tsx  # Machine loop card owning isolated 1s rest/set timer
│   │   ├── BottomNav.tsx       # Clean 3-tab mobile nav (`Train`, `History`, `Settings`)
│   │   ├── ConfirmDialog.tsx   # Accessible in-app confirmation modal
│   │   ├── ErrorBoundary.tsx   # Top-level crash recovery UI + diagnostic log copy
│   │   ├── ErrorBoundary.test.tsx # RTL UI test (1 test)
│   │   ├── LastRepLogo.tsx     # Brand mark component
│   │   ├── OnboardingModal.tsx # First-run setup modal (unit, goal, split, joints)
│   │   └── ProgressChart.tsx   # Pure-SVG per-machine progression chart
│   ├── pages/
│   │   ├── TrainPage.tsx       # Slim timer-free orchestrator for active workout flow
│   │   ├── TrainPage.test.tsx  # RTL UI tests (2 tests)
│   │   ├── HistoryPage.tsx     # Lazy-loaded workout logs, editing, machine merge & AI analysis
│   │   └── SettingsPage.tsx    # Lazy-loaded profile, splits, theme, BYOK key, JSON/CSV & Drive sync
│   ├── App.tsx                 # Top-level shell, safe DB init, live system theme & lazy tabs
│   ├── main.tsx                # Entry point, ErrorBoundary & PWA auto-reload registration
│   └── index.css               # Tailwind v4 + Dark/Light theme tokens
├── index.html
├── package.json
├── vite.config.ts
├── vitest.config.ts
└── README.md
```

---

## 3. Data Model & IndexedDB (`lastrep_db`, v1)

| Table | Primary Key | Purpose |
| :--- | :--- | :--- |
| `profile` | `'default'` | Display name, unit (`kg`/`lb`), weekly goal, `splitType`, next workout day, rest target, `restChimeEnabled`, `autoSyncDrive`, joint sensitivities, theme |
| `gyms` | `id` | Gym club name (e.g. `SportCity`) + optional GPS coordinates |
| `machines` | `id` | Dynamically discovered machines (name identified by AI or user, `320px` photo thumbnail, weight step, muscles, cues, optional seat note, `isUnilateral`, `deletedAt` tombstone). **Starts empty — no static catalog.** |
| `workouts` | `id` | Sessions with `startedAt`, `completedAt`, `readiness`, `pauses[]`, `totalPauseSeconds`, `activeDurationSeconds`, `notes`, `deletedAt` tombstone, and embedded `exercises[]` (`startedAt`, `completedAt`, `transitionSecondsFromPrev`, `sets[]` with `startedAt`, `durationSeconds`, `actualRestSeconds`, `weight`, `reps`, `targetWeight`, `targetReps`, `effort`, `painLevel`, `painJoint`) |
| `checkIns` | `id` | Automatic workout check-ins for weekly goal & streak tracking (`deletedAt` tombstone supported) |

---

## 4. Dynamic Machine Recognition Protocol (`src/services/geminiVision.ts`)

1. User takes a photo at a gym machine (compressed client-side in a single timeout-safe pass to max `768px` JPEG at `0.72` quality for fast gym upload + `320px` thumbnail at `0.65` quality for IndexedDB).
2. Calls `gemini-3.5-flash-lite` first (then `gemini-flash-lite-latest` → `gemini-flash-latest`) with `thinkingConfig: { thinking_level: 'minimal' }`, `12s` per-attempt timeout, and live status callbacks (`onStatus`) + diagnostic logging (`src/services/diagnostics.ts`).
3. Prompt instructs the model to **read printed placard/brand text first** (e.g., Precor, TECA Switching labels) and includes the user's **past discovered machine names** (`{ id, name, muscleGroups }[]`).
4. Model returns strict JSON:
   - `matchedMachineId` (if the photo matches a previously used machine, preserving exact naming & continuous history), OR
   - `matchedMachineId: null` + `proposedMachine` (`name`, `workoutDay`, `muscleGroups`, `weightStep`, conservative `suggestedStartWeight`, `minReps`–`maxReps`, tailored `formCues`) which is saved directly to `db.machines` and starts Set 1 immediately.
5. Optional `detectedWeightReading` pre-fills weight if the stack pin is clearly visible.
6. Manual fallback uses `src/coaching/exerciseTips.ts` immediately for movement-specific muscle groups & form cues, plus optional background `fetchFormTipsByName` enrichment when a Gemini API key is configured.

---

## 5. Single-File Sync (`lastrep-data.json`)

- All tables serialize cleanly into one versioned `lastrep-data.json` file (schemaVersion `1`, backward-compatible when importing legacy `fitboy` backups).
- Secrets (Gemini API key, Google OAuth token) remain strictly in `localStorage` and are **never** exported.
- Supports manual JSON Export/Import (`merge` by `id` + newer `updatedAt` with `deletedAt` tombstone propagation, or `replace`), CSV spreadsheet export (`lastrep-workouts.csv`), and client-side Google Drive file sync via Google Identity Services (`drive.file` scope) with optional silent auto-sync on workout finish.

---

## 6. Security & Privacy-First Analytics

- **Content Security Policy (CSP)**: Build-time `<meta http-equiv="Content-Security-Policy">` injected into `dist/index.html` by `injectProductionCsp()` in `vite.config.ts` restricting scripts, connections, images, and frames to required origins (self, Google AI Studio API, Google Identity/Drive APIs, GoatCounter).
- **GoatCounter Analytics (`src/services/analytics.ts`)**: Cookieless, privacy-friendly usage counts to `https://dekker-dev.goatcounter.com/count` with path prefix `/lastrep`. Automatically skipped on `localhost` / `127.0.0.1` and sends only tab views and generic event names (never personal data, API keys, machine names, weights, or photos).
