# LastRep — Architecture & Technical Design

> Living technical architecture guide for **LastRep**.
>
> **Last updated:** 2026-12-21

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
│   │   └── seed.ts             # Seeds profile + default SportCity gym only (no static machines)
│   ├── coaching/
│   │   ├── engine.ts           # Progressive overload, injury guardrails & session telemetry stats
│   │   ├── engine.test.ts      # Vitest unit tests (13 tests)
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
│   │   ├── coachAnalysis.ts    # Compact history builders, local cache & LLM analysis calls
│   │   ├── coachAnalysis.test.ts# Vitest unit tests (4 tests)
│   │   ├── diagnostics.ts      # Rolling local diagnostic logger & copyable plain-text report
│   │   ├── imageUtils.ts       # Client-side photo resize/compression
│   │   ├── geminiVision.ts     # BYOK Gemini Flash-Lite recognition, timeouts, retries & AI tips helper
│   │   ├── fileSync.ts         # Portable lastrep-data.json export, import & merge
│   │   ├── fileSync.test.ts    # Sync merge/replace unit tests (3 tests)
│   │   ├── googleDriveSync.ts  # Client-side Google Drive GIS OAuth (`drive.file`) sync
│   │   └── location.ts         # Opt-in GPS bookmark helper
│   ├── components/
│   │   ├── BottomNav.tsx       # Clean 3-tab mobile nav (`Train`, `History`, `Settings`)
│   │   ├── OnboardingModal.tsx # First-run setup modal
│   │   └── ProgressChart.tsx   # Pure-SVG per-machine progression chart
│   ├── pages/
│   │   ├── TrainPage.tsx       # Camera-first focused workout loop (Start → Photo → Sets → Next → Stop)
│   │   ├── HistoryPage.tsx     # Expandable workout logs (pauses/rests/sets) & machine charts
│   │   └── SettingsPage.tsx    # Profile, theme, Gemini BYOK key, JSON & Google Drive file sync
│   ├── App.tsx                 # Top-level app shell, session lifecycle & Dexie reactive queries
│   ├── main.tsx                # Entry point + PWA service worker registration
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
| `profile` | `'default'` | Display name, unit (`kg`/`lb`), weekly goal, next workout day, rest target, joint sensitivities, theme |
| `gyms` | `id` | Gym club name (e.g. `SportCity`) + optional GPS coordinates |
| `machines` | `id` | Dynamically discovered machines (name identified by AI or user, photo thumbnail, weight step, muscles, cues, optional seat note). **Starts empty — no static catalog.** |
| `workouts` | `id` | Sessions with `startedAt`, `completedAt`, `pauses[]`, `totalPauseSeconds`, `activeDurationSeconds`, and embedded `exercises[]` (`startedAt`, `completedAt`, `transitionSecondsFromPrev`, `sets[]` with `actualRestSeconds`, `weight`, `reps`, `targetWeight`, `targetReps`, `effort`, `painLevel`, `painJoint`) |
| `checkIns` | `id` | Automatic workout check-ins for weekly goal & streak tracking |

---

## 4. Dynamic Machine Recognition Protocol (`src/services/geminiVision.ts`)

1. User takes a photo at a gym machine (compressed client-side to max `768px` JPEG at `0.72` quality for fast gym upload + `480px` thumbnail for IndexedDB).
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
- Supports manual JSON Export/Import (`merge` by `id` + newer `updatedAt`, or `replace`) and client-side Google Drive file sync via Google Identity Services (`drive.file` scope).
