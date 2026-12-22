import { useState } from 'react';
import { Camera, Check, ShieldCheck } from 'lucide-react';
import { LastRepLogo } from './LastRepLogo';
import {
  JOINT_AREA_LABELS,
  SPLIT_CONFIGS,
  type JointArea,
  type SplitType,
  type UserProfile,
  type WeightUnit,
} from '../types/models';

interface OnboardingModalProps {
  profile: UserProfile;
  defaultGymName: string;
  onComplete: (values: {
    displayName: string;
    gymName: string;
    unit: WeightUnit;
    weeklyGoal: number;
    splitType: SplitType;
    jointSensitivities: JointArea[];
  }) => Promise<void>;
}

const JOINT_OPTIONS: JointArea[] = [
  'elbow',
  'shoulder',
  'knee',
  'lower_back',
  'wrist',
  'hip',
];

export function OnboardingModal({
  profile,
  defaultGymName,
  onComplete,
}: OnboardingModalProps) {
  const [displayName, setDisplayName] = useState(
    profile.displayName === 'Athlete' ? '' : profile.displayName,
  );
  const [gymName, setGymName] = useState(defaultGymName || 'SportCity');
  const [unit, setUnit] = useState<WeightUnit>(profile.unit);
  const [weeklyGoal, setWeeklyGoal] = useState(profile.weeklyGoal);
  const [splitType, setSplitType] = useState<SplitType>(
    profile.splitType ?? 'upper_lower',
  );
  const [joints, setJoints] = useState<JointArea[]>(profile.jointSensitivities);
  const [saving, setSaving] = useState(false);

  const toggleJoint = (j: JointArea) => {
    setJoints((prev) =>
      prev.includes(j) ? prev.filter((item) => item !== j) : [...prev, j],
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onComplete({
        displayName: displayName.trim() || 'Athlete',
        gymName: gymName.trim() || 'SportCity',
        unit,
        weeklyGoal,
        splitType,
        jointSensitivities: joints,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-3 sm:items-center">
      <form
        onSubmit={handleSubmit}
        className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-3xl border border-border bg-surface p-5 shadow-2xl"
      >
        <div className="mb-4 flex items-center gap-3">
          <LastRepLogo size="lg" />
          <div>
            <h1 className="text-xl font-bold text-fg">Welcome to LastRep</h1>
            <p className="text-xs text-muted">
              Snap a machine photo · get weight &amp; reps · train safely
            </p>
          </div>
        </div>

        <div className="mb-4 flex items-start gap-2.5 rounded-2xl border border-success/30 bg-success/10 p-3 text-xs text-fg">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" />
          <span>
            <strong>100% local-first:</strong> Your data stays on your phone,
            works offline in the gym, and syncs to your own Google Drive
            whenever you want.
          </span>
        </div>

        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-muted">
                Your Name
              </span>
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="e.g. Willem"
                className="w-full rounded-xl border border-border bg-surface-2 px-3 py-2.5 text-sm text-fg placeholder:text-muted/60 focus:border-accent focus:outline-none"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-muted">
                Home Gym
              </span>
              <input
                type="text"
                value={gymName}
                onChange={(e) => setGymName(e.target.value)}
                placeholder="SportCity"
                className="w-full rounded-xl border border-border bg-surface-2 px-3 py-2.5 text-sm text-fg placeholder:text-muted/60 focus:border-accent focus:outline-none"
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <span className="mb-1 block text-xs font-medium text-muted">
                Weight Unit
              </span>
              <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-border bg-surface-2 p-1">
                {(['kg', 'lb'] as WeightUnit[]).map((u) => (
                  <button
                    key={u}
                    type="button"
                    onClick={() => setUnit(u)}
                    className={`rounded-lg py-2 text-sm font-semibold transition-colors ${
                      unit === u
                        ? 'bg-accent text-accent-fg'
                        : 'text-muted hover:text-fg'
                    }`}
                  >
                    {u.toUpperCase()}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <span className="mb-1 block text-xs font-medium text-muted">
                Weekly Goal
              </span>
              <div className="grid grid-cols-4 gap-1 rounded-xl border border-border bg-surface-2 p-1">
                {[2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setWeeklyGoal(n)}
                    className={`rounded-lg py-2 text-sm font-semibold transition-colors ${
                      weeklyGoal === n
                        ? 'bg-accent text-accent-fg'
                        : 'text-muted hover:text-fg'
                    }`}
                  >
                    {n}×
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div>
            <span className="mb-1.5 block text-xs font-medium text-muted">
              Training Split
            </span>
            <div className="grid grid-cols-3 gap-1.5 rounded-xl border border-border bg-surface-2 p-1">
              {(Object.keys(SPLIT_CONFIGS) as SplitType[]).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setSplitType(s)}
                  className={`rounded-lg px-2 py-2 text-[11px] font-semibold leading-tight transition-colors ${
                    splitType === s
                      ? 'bg-accent text-accent-fg'
                      : 'text-muted hover:text-fg'
                  }`}
                >
                  {SPLIT_CONFIGS[s].label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-start gap-2.5 rounded-2xl border border-border bg-surface-2/60 p-3 text-xs text-muted">
            <Camera className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
            <span>
              <strong className="text-fg">No setup lists needed:</strong> Walk
              up to any machine, take a photo, and LastRep learns your machines
              automatically across your{' '}
              <strong>{SPLIT_CONFIGS[splitType].label}</strong> rotation.
            </span>
          </div>

          <div>
            <span className="mb-1.5 block text-xs font-medium text-muted">
              Any sensitive joints the coach should protect? (optional)
            </span>
            <div className="flex flex-wrap gap-2">
              {JOINT_OPTIONS.map((j) => {
                const active = joints.includes(j);
                return (
                  <button
                    key={j}
                    type="button"
                    onClick={() => toggleJoint(j)}
                    className={`flex items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
                      active
                        ? 'border-warn bg-warn/15 text-warn'
                        : 'border-border bg-surface-2 text-muted hover:text-fg'
                    }`}
                  >
                    {active && <Check className="h-3.5 w-3.5" />}
                    {JOINT_AREA_LABELS[j]}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <button
          type="submit"
          disabled={saving}
          className="mt-5 flex min-h-12 w-full items-center justify-center rounded-2xl bg-accent px-4 text-sm font-bold text-accent-fg shadow-lg transition active:scale-[0.98] disabled:opacity-60"
        >
          {saving ? 'Setting up…' : 'Start with LastRep'}
        </button>
      </form>
    </div>
  );
}
