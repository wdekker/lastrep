# LastRep — Camera-First Gym Tracker & Injury-Aware Coach

A simple, clean, 100% client-side **mobile PWA** for tracking gym workouts without clutter:

**Start Training → Snap Machine Photo → Get Weight & Reps → Record Set (Auto Rest Timer) → Snap Next Machine → Finish Training**

## Highlights

- **Zero Static Machine Lists**: Machines are learned automatically as you snap photos in the gym. LastRep sends your past machine names to Gemini Vision so it consistently matches machines you've used before or identifies new ones (and supports renaming or merging duplicates in History).
- **Flexible Splits & Superset Flow**: Choose between **Upper / Lower**, **Push / Pull / Legs**, or **Full Body**; switch smoothly between machines mid-session, flag unilateral (`L/R`) machines, log readiness, keep your screen awake (Wake Lock), and enable an optional rest-complete chime.
- **Full Automatic Telemetry & History Editing**: Records training start/end times, active duration, pauses, exact rest and set durations, machine transitions, weights, reps, effort, and pain notes — all editable in **History**.
- **Injury-Aware Local Coaching & AI Advice**: Deterministic slow double-progression, arm/elbow overlap protection, live pain-flag adjustments, return-from-break ramps, deload nudges, plus opt-in BYOK Gemini global **AI Coach Analysis** and per-machine advice.
- **100% Client-Side, Export & Sync**: Offline-first IndexedDB storage with `lastrep-data.json` backup/import (with deletion tombstones), `lastrep-workouts.csv` spreadsheet export, optional silent Google Drive sync, build-time CSP, and privacy-first GoatCounter analytics.

## Documentation

- [Product Specification](docs/SPEC.md)
- [Technical Architecture](docs/ARCHITECTURE.md)
- [Implementation Progress](docs/PROGRESS.md)
- [Future Ideas & Backlog](docs/IDEAS.md)

## Local Development, Tests & Build

```bash
npm install
npm run dev
npm test
npm run build
```

## Deploy to GitHub Pages

The repository includes [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml), which automatically tests, builds (with `VITE_BASE_PATH=/<repo-name>/`), and deploys the static PWA to GitHub Pages on every push to `main`:

1. Push this repo to GitHub.
2. In your GitHub repo, open **Settings → Pages** and set **Source** to **GitHub Actions**.
3. Open `https://<your-username>.github.io/<repo-name>/` on your phone and tap **Add to Home Screen**.
