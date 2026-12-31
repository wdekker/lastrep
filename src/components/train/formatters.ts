import type { MachineCoachRecommendation } from '../../coaching/engine';
import type { JointArea } from '../../types/models';

export const JOINT_QUICK_LIST: JointArea[] = [
  'elbow',
  'shoulder',
  'knee',
  'lower_back',
  'wrist',
  'hip',
];

export function formatDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function coachTone(status: MachineCoachRecommendation['status']): string {
  switch (status) {
    case 'progress':
      return 'border-success/40 bg-success/10 text-success';
    case 'caution':
      return 'border-danger/40 bg-danger/10 text-danger';
    case 'hold':
    case 'ramp':
    case 'deload':
      return 'border-warn/40 bg-warn/10 text-warn';
    default:
      return 'border-accent/40 bg-accent/10 text-accent';
  }
}

export function coachTextTone(
  status: MachineCoachRecommendation['status'],
): string {
  switch (status) {
    case 'progress':
      return 'text-success';
    case 'caution':
      return 'text-danger';
    case 'hold':
    case 'ramp':
    case 'deload':
      return 'text-warn';
    default:
      return 'text-accent';
  }
}
