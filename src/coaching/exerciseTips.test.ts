import { describe, expect, it } from 'vitest';
import { inferMachineMetadataFromName } from './exerciseTips';

describe('inferMachineMetadataFromName', () => {
  it('returns tailored tips and muscles for Outer Thigh', () => {
    const meta = inferMachineMetadataFromName('Outer Thigh', 'lower');
    expect(meta.workoutDay).toBe('lower');
    expect(meta.muscleGroups).toContain('glutes');
    expect(meta.formCues[1].toLowerCase()).toContain('outward');
  });

  it('returns tailored tips and muscles for Glute Extension', () => {
    const meta = inferMachineMetadataFromName('Glute Extension', 'lower');
    expect(meta.workoutDay).toBe('lower');
    expect(meta.muscleGroups).toContain('glutes');
    expect(meta.formCues[1].toLowerCase()).toContain('heel');
  });

  it('returns tailored tips and arm tags for Triceps and Arm Curl', () => {
    const tri = inferMachineMetadataFromName('TECA Triceps', 'upper');
    expect(tri.workoutDay).toBe('both');
    expect(tri.muscleGroups).toEqual(['triceps']);
    expect(tri.formCues[0].toLowerCase()).toContain('elbows');

    const curl = inferMachineMetadataFromName('Arm Curl', 'lower');
    expect(curl.workoutDay).toBe('both');
    expect(curl.muscleGroups).toContain('biceps');
    expect(curl.formCues[0].toLowerCase()).toContain('wrists');
  });

  it('provides clean fallback for unknown machine names', () => {
    const meta = inferMachineMetadataFromName('Mystery Machine 3000', 'upper');
    expect(meta.workoutDay).toBe('upper');
    expect(meta.formCues[0]).toContain('Mystery Machine 3000');
  });
});
