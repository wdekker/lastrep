Give concise, injury-safe gym setup and form tips for the machine "{{machineName}}" (user current day: {{workoutDay}}, unit: {{unit}}).

Valid `muscleGroups` ONLY from: `back`, `chest`, `shoulders`, `biceps`, `triceps`, `forearms`, `quads`, `hamstrings`, `glutes`, `calves`, `core`.
Upper = back, chest, shoulders, arms; Lower = legs, arms (arm isolation machines use `"both"`).

Return ONLY valid JSON with this exact shape:
```json
{
  "workoutDay": "upper | lower | both",
  "muscleGroups": ["glutes"],
  "weightStep": 5,
  "minReps": 10,
  "maxReps": 15,
  "formCues": ["Specific cue 1", "Specific cue 2", "Specific cue 3"]
}
```
