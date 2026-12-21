# LastRep — Camera-First Gym Tracker & Injury-Aware Coach

A simple, clean, 100% client-side **mobile PWA** for tracking gym workouts without clutter:

**Start Training → Snap Machine Photo → Get Weight & Reps → Record Set (Auto Rest Timer) → Snap Next Machine → Stop Training**

## Highlights

- **Zero Static Machine Lists**: Machines are learned automatically as you snap photos in the gym. LastRep sends your past machine names to Gemini Vision so it consistently matches machines you've used before or identifies new ones.
- **Full Automatic Telemetry**: Records training start/end times, active duration, pauses, exact rest intervals between sets, machine transition times, weights, reps, effort, and pain notes.
- **Injury-Aware Local Coaching**: Slow double-progression recommendations, Upper/Lower arm/elbow overlap protection, live pain-flag adjustments, return-from-break ramps, and deload nudges.
- **100% Client-Side & Simple File Sync**: Works offline in IndexedDB with one-tap `lastrep-data.json` export/import and optional client-side Google Drive sync.

## Documentation

- [Product Specification](docs/SPEC.md)
- [Technical Architecture](docs/ARCHITECTURE.md)
- [Implementation Progress](docs/PROGRESS.md)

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
