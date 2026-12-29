import { useCallback, useMemo, useRef, useState } from 'react';
import { Camera, ImagePlus, KeyRound, Sparkles, X } from 'lucide-react';
import {
  getMachineRecommendation,
  type WeeklyCoachOverview,
} from '../coaching/engine';
import { inferMachineMetadataFromName } from '../coaching/exerciseTips';
import {
  ActiveMachineCard,
  type ActiveSetTimingMeta,
} from '../components/train/ActiveMachineCard';
import { ActiveSessionHeader } from '../components/train/ActiveSessionHeader';
import {
  IdleTrainView,
  type FinishedWorkoutSummary,
} from '../components/train/IdleTrainView';
import { MachineScanCard } from '../components/train/MachineScanCard';
import { ManualMachinePicker } from '../components/train/ManualMachinePicker';
import {
  RegisteredMachineList,
  type MachineUsageInfo,
} from '../components/train/RegisteredMachineList';
import { createId } from '../db/database';
import { trackEvent } from '../services/analytics';
import {
  buildExerciseHistorySummary,
  generateExerciseHistoryAdvice,
  getCachedExerciseAdvice,
  type ExerciseHistoryAdvice,
} from '../services/coachAnalysis';
import { logDiagnostic } from '../services/diagnostics';
import {
  fetchFormTipsByName,
  getStoredGeminiApiKey,
  recognizeMachineFromPhoto,
} from '../services/geminiVision';
import { playRestChime, useWakeLock } from '../services/gymFeedback';
import { prepareScanImages } from '../services/imageUtils';
import type {
  EffortLevel,
  ExerciseLog,
  Gym,
  JointArea,
  Machine,
  PainLevel,
  SetLog,
  UserProfile,
  WorkoutDay,
  WorkoutSession,
} from '../types/models';

interface TrainPageProps {
  profile: UserProfile;
  gym: Gym | undefined;
  machines: Machine[];
  completedWorkouts: WorkoutSession[];
  activeWorkout: WorkoutSession | undefined;
  overview: WeeklyCoachOverview;
  lastFinishedSummary: FinishedWorkoutSummary | null;
  onDismissSummary: () => void;
  onStartTraining: (
    day: WorkoutDay,
    isDeload: boolean,
    readiness?: WorkoutSession['readiness'],
  ) => Promise<void>;
  onUpdateWorkout: (updated: WorkoutSession) => Promise<void>;
  onStopTraining: (session: WorkoutSession) => Promise<void>;
  onUpsertMachine: (machine: Machine) => Promise<void>;
  onOpenSettings: () => void;
}

export function TrainPage({
  profile,
  gym,
  machines,
  completedWorkouts,
  activeWorkout,
  overview,
  lastFinishedSummary,
  onDismissSummary,
  onStartTraining,
  onUpdateWorkout,
  onStopTraining,
  onUpsertMachine,
  onOpenSettings,
}: TrainPageProps) {
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const scanAbortRef = useRef<AbortController | null>(null);

  const [identifying, setIdentifying] = useState(false);
  const [scanStatusSteps, setScanStatusSteps] = useState<string[]>([]);
  const [scanStartedAtMs, setScanStartedAtMs] = useState<number | null>(null);
  const [pendingPhotoThumb, setPendingPhotoThumb] = useState<string | null>(
    null,
  );
  const [pendingAiImage, setPendingAiImage] = useState<string | null>(null);
  const [pendingDetectedWeight, setPendingDetectedWeight] = useState<
    number | null
  >(null);
  const [manualMode, setManualMode] = useState(false);
  const [manualMachineName, setManualMachineName] = useState('');
  const [identifyError, setIdentifyError] = useState('');

  const [adviceMap, setAdviceMap] = useState<
    Record<string, ExerciseHistoryAdvice>
  >({});
  const [loadingAdvice, setLoadingAdvice] = useState(false);
  const [adviceError, setAdviceError] = useState('');
  const [aiBanner, setAiBanner] = useState<{
    text: string;
    isNew: boolean;
    exerciseId?: string;
    matchedMachineName?: string;
    photoThumb?: string;
    suggestedAlternativeName?: string;
    detectedWeight?: number | null;
  } | null>(null);

  const [focusedExerciseId, setFocusedExerciseId] = useState<string | null>(
    null,
  );
  const [detectedPinInfo, setDetectedPinInfo] = useState<{
    exId: string;
    weight: number;
  } | null>(null);
  const [weightDraft, setWeightDraft] = useState<{
    exId: string;
    value: number;
  } | null>(null);
  const [repsDraft, setRepsDraft] = useState<{
    exId: string;
    value: number;
  } | null>(null);

  const isPaused = Boolean(activeWorkout?.pauses?.some((p) => !p.resumedAt));
  useWakeLock(Boolean(activeWorkout && !isPaused));

  const notifiedRestKeyRef = useRef<number | null>(null);
  const handleNotifyRestComplete = useCallback(
    (restKey: number) => {
      if (notifiedRestKeyRef.current === restKey) return;
      notifiedRestKeyRef.current = restKey;
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        navigator.vibrate([120, 80, 120]);
      }
      if (profile.restChimeEnabled) {
        playRestChime();
      }
    },
    [profile.restChimeEnabled],
  );

  // Track the latest working set across the entire session so rest timing keeps
  // running seamlessly when switching to a newly scanned or superset machine.
  const sessionLastWorkingSetMs = useMemo(() => {
    if (!activeWorkout) return null;
    let latestMs: number | null = null;
    for (const ex of activeWorkout.exercises) {
      for (const s of ex.sets) {
        if (s.isWarmup) continue;
        const ms = Date.parse(s.loggedAt);
        if (Number.isFinite(ms) && (latestMs === null || ms > latestMs)) {
          latestMs = ms;
        }
      }
    }
    return latestMs;
  }, [activeWorkout]);

  const appendScanStep = (message: string) => {
    setScanStatusSteps((prev) =>
      prev[prev.length - 1] === message ? prev : [...prev.slice(-4), message],
    );
  };

  const activeMachines = useMemo(
    () => machines.filter((m) => !m.archived && !m.deletedAt),
    [machines],
  );
  const machinesById = useMemo(
    () => new Map(machines.map((m) => [m.id, m])),
    [machines],
  );
  const usageByMachineId = useMemo(() => {
    const map = new Map<string, MachineUsageInfo>();
    for (const w of completedWorkouts) {
      const completedMs = w.completedAt ? Date.parse(w.completedAt) : 0;
      if (!Number.isFinite(completedMs) || completedMs <= 0) continue;
      for (const ex of w.exercises) {
        const working = ex.sets.filter((s) => !s.isWarmup);
        const maxWeight =
          working.length > 0
            ? Math.max(...working.map((s) => s.weight))
            : undefined;
        const existing = map.get(ex.machineId);
        if (!existing || completedMs > existing.lastUsedMs) {
          map.set(ex.machineId, {
            lastUsedMs: completedMs,
            lastWeight: maxWeight,
          });
        }
      }
    }
    return map;
  }, [completedWorkouts]);

  const currentExercise: ExerciseLog | undefined = activeWorkout
    ? (focusedExerciseId
        ? activeWorkout.exercises.find((e) => e.id === focusedExerciseId)
        : undefined) ??
      activeWorkout.exercises[activeWorkout.exercises.length - 1]
    : undefined;
  const currentMachine: Machine | undefined = currentExercise
    ? machinesById.get(currentExercise.machineId)
    : undefined;

  const recommendation = useMemo(() => {
    if (!activeWorkout || !currentMachine) return null;
    return getMachineRecommendation({
      machine: currentMachine,
      workouts: completedWorkouts,
      machines,
      workoutDay: activeWorkout.workoutDay,
      isDeload: activeWorkout.isDeload,
      profile,
    });
  }, [activeWorkout, currentMachine, completedWorkouts, machines, profile]);

  const lastAnySetOnCurrent = currentExercise
    ? currentExercise.sets[currentExercise.sets.length - 1]
    : undefined;

  const weight =
    currentExercise && weightDraft?.exId === currentExercise.id
      ? weightDraft.value
      : (lastAnySetOnCurrent?.weight ??
        recommendation?.targetWeight ??
        currentMachine?.defaultWeight ??
        20);
  const reps =
    currentExercise && repsDraft?.exId === currentExercise.id
      ? repsDraft.value
      : (lastAnySetOnCurrent?.reps ??
        recommendation?.targetMinReps ??
        currentMachine?.minReps ??
        10);

  const setWeight = (next: number | ((prev: number) => number)) => {
    if (!currentExercise) return;
    const val = typeof next === 'function' ? next(weight) : next;
    setWeightDraft({ exId: currentExercise.id, value: val });
  };
  const setReps = (next: number | ((prev: number) => number)) => {
    if (!currentExercise) return;
    const val = typeof next === 'function' ? next(reps) : next;
    setRepsDraft({ exId: currentExercise.id, value: val });
  };

  const currentMachineHistorySummary = useMemo(() => {
    if (!activeWorkout || !currentMachine) return null;
    return buildExerciseHistorySummary({
      machine: currentMachine,
      workouts: completedWorkouts,
      profile,
      workoutDay: activeWorkout.workoutDay,
    });
  }, [activeWorkout, currentMachine, completedWorkouts, profile]);

  const currentExerciseAdvice = useMemo(() => {
    if (!currentMachine || !currentMachineHistorySummary) return null;
    return (
      adviceMap[currentMachine.id] ??
      getCachedExerciseAdvice(
        currentMachine.id,
        currentMachineHistorySummary.dataFingerprint,
      )
    );
  }, [currentMachine, currentMachineHistorySummary, adviceMap]);

  const fetchAdviceForMachine = async (
    machine: Machine,
    day: WorkoutDay,
    force = false,
  ) => {
    const apiKey = getStoredGeminiApiKey();
    if (!apiKey) return;
    const summary = buildExerciseHistorySummary({
      machine,
      workouts: completedWorkouts,
      profile,
      workoutDay: day,
    });
    if (summary.sessionCount === 0) return;
    if (!force && getCachedExerciseAdvice(machine.id, summary.dataFingerprint)) {
      return;
    }
    setLoadingAdvice(true);
    setAdviceError('');
    try {
      const result = await generateExerciseHistoryAdvice({
        machine,
        workouts: completedWorkouts,
        profile,
        workoutDay: day,
        apiKey,
      });
      if (result) {
        setAdviceMap((prev) => ({ ...prev, [machine.id]: result }));
      }
    } catch (err) {
      setAdviceError(
        err instanceof Error ? err.message : 'Could not fetch history advice.',
      );
    } finally {
      setLoadingAdvice(false);
    }
  };

  const activateMachineInSession = async (
    machine: Machine,
    identifiedBy: 'ai' | 'manual',
    detectedWeight?: number | null,
    bannerText?: string,
    isNew = false,
  ): Promise<string | undefined> => {
    if (!activeWorkout) return undefined;
    const nowIso = new Date().toISOString();

    let transitionSecondsFromPrev: number | undefined;
    const updatedExercises = activeWorkout.exercises.map((ex, idx) => {
      if (idx === activeWorkout.exercises.length - 1) {
        const lastSetTime = ex.sets[ex.sets.length - 1]?.loggedAt;
        const endIso = ex.completedAt ?? lastSetTime ?? nowIso;
        transitionSecondsFromPrev = Math.max(
          0,
          Math.round((Date.parse(nowIso) - Date.parse(endIso)) / 1000),
        );
        return { ...ex, completedAt: endIso };
      }
      return ex;
    });

    const newExercise: ExerciseLog = {
      id: createId('ex'),
      machineId: machine.id,
      machineNameSnapshot: machine.name,
      identifiedBy,
      startedAt: nowIso,
      transitionSecondsFromPrev,
      sets: [],
    };

    await onUpdateWorkout({
      ...activeWorkout,
      exercises: [...updatedExercises, newExercise],
      updatedAt: nowIso,
    });

    if (detectedWeight != null && detectedWeight > 0) {
      setWeightDraft({ exId: newExercise.id, value: detectedWeight });
      setDetectedPinInfo({ exId: newExercise.id, weight: detectedWeight });
    } else {
      setWeightDraft(null);
      setDetectedPinInfo(null);
    }
    setFocusedExerciseId(newExercise.id);
    setRepsDraft(null);
    setPendingPhotoThumb(null);
    setPendingAiImage(null);
    setPendingDetectedWeight(null);
    setManualMode(false);
    setManualMachineName('');
    setIdentifyError('');
    setScanStatusSteps([]);
    setScanStartedAtMs(null);
    if (bannerText) {
      setAiBanner({ text: bannerText, isNew });
    }
    setAdviceError('');
    void fetchAdviceForMachine(machine, activeWorkout.workoutDay, false);
    return newExercise.id;
  };

  const handleCancelScanToManual = () => {
    scanAbortRef.current?.abort();
    scanAbortRef.current = null;
    setIdentifying(false);
    setScanStartedAtMs(null);
    setManualMode(true);
    setIdentifyError(
      'Scan stopped so you can keep moving — pick or type the machine name below.',
    );
  };

  const runAiIdentification = async (
    aiImg: string,
    thumb: string,
    initialStep?: string,
  ) => {
    if (!activeWorkout) return;
    const apiKey = getStoredGeminiApiKey();
    if (!apiKey) {
      logDiagnostic(
        'vision',
        'info',
        'No Gemini key set — opening manual picker',
      );
      setIdentifying(false);
      setScanStartedAtMs(null);
      setManualMode(true);
      return;
    }

    scanAbortRef.current?.abort();
    const controller = new AbortController();
    scanAbortRef.current = controller;

    setIdentifyError('');
    setManualMode(false);
    setScanStartedAtMs(Date.now());
    setScanStatusSteps(initialStep ? [initialStep] : ['Preparing photo…']);
    setIdentifying(true);

    try {
      const result = await recognizeMachineFromPhoto(
        aiImg,
        activeMachines,
        apiKey,
        profile.unit,
        {
          onStatus: appendScanStep,
          signal: controller.signal,
        },
      );

      if (controller.signal.aborted) return;

      const nowIso = new Date().toISOString();
      const secs = (result.elapsedMs / 1000).toFixed(1);

      if (result.matchedMachineId) {
        const matched = activeMachines.find(
          (m) => m.id === result.matchedMachineId,
        );
        if (matched) {
          const refreshed = matched.photoDataUrl
            ? matched
            : { ...matched, photoDataUrl: thumb, updatedAt: nowIso };
          if (!matched.photoDataUrl) {
            await onUpsertMachine(refreshed);
          }
          const exerciseId = await activateMachineInSession(
            refreshed,
            'ai',
            result.detectedWeightReading,
            undefined,
            false,
          );
          const proposedName = result.proposedMachine.name.trim();
          const suggestedAlternativeName =
            proposedName &&
            proposedName.toLowerCase() !== matched.name.toLowerCase()
              ? proposedName
              : '';
          setAiBanner({
            text: `Matched "${matched.name}" (${secs}s · ${result.modelUsed}) · ${result.reason}`,
            isNew: false,
            exerciseId,
            matchedMachineName: matched.name,
            photoThumb: thumb,
            suggestedAlternativeName,
            detectedWeight: result.detectedWeightReading,
          });
          trackEvent('machine-scanned');
          return;
        }
      }

      const p = result.proposedMachine;
      const created: Machine = {
        id: createId('mach'),
        gymId: gym?.id ?? activeWorkout.gymId,
        name: p.name,
        brand: p.brand,
        workoutDay: p.workoutDay,
        muscleGroups: p.muscleGroups,
        weightType: p.weightType,
        weightStep: p.weightStep,
        defaultWeight: result.detectedWeightReading ?? p.suggestedStartWeight,
        minReps: p.minReps,
        maxReps: p.maxReps,
        targetSets: p.targetSets,
        formCues: p.formCues,
        photoDataUrl: thumb,
        archived: false,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      await onUpsertMachine(created);
      await activateMachineInSession(
        created,
        'ai',
        result.detectedWeightReading,
        `New machine "${created.name}" (${secs}s · ${result.modelUsed}) · ${result.reason}`,
        true,
      );
      trackEvent('machine-scanned');
    } catch (err) {
      if (controller.signal.aborted) return;
      const msg =
        err instanceof Error
          ? err.message
          : 'Could not identify photo automatically.';
      setIdentifyError(msg);
      setManualMode(true);
    } finally {
      if (scanAbortRef.current === controller) {
        scanAbortRef.current = null;
        setIdentifying(false);
        setScanStartedAtMs(null);
      }
    }
  };

  const handlePhotoFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.currentTarget;
    const file = input.files?.[0];
    if (!file || !activeWorkout) {
      input.value = '';
      return;
    }
    if (!getStoredGeminiApiKey()) {
      input.value = '';
      onOpenSettings();
      return;
    }

    setIdentifyError('');
    setAiBanner(null);
    setPendingPhotoThumb(null);
    setPendingAiImage(null);
    setPendingDetectedWeight(null);

    scanAbortRef.current?.abort();
    const controller = new AbortController();
    scanAbortRef.current = controller;

    const started = Date.now();
    setScanStartedAtMs(started);
    setScanStatusSteps(['Compressing photo for fast upload…']);
    setIdentifying(true);

    try {
      const prepared = await prepareScanImages(file, {
        aiMaxDimension: 768,
        thumbMaxDimension: 320,
        quality: 0.72,
        thumbQuality: 0.65,
        timeoutMs: 6000,
        onStep: appendScanStep,
      });
      if (controller.signal.aborted) return;

      const compressMs = Date.now() - started;
      const approxKb = Math.round(
        ((prepared.aiDataUrl.length - 23) * 0.75) / 1024,
      );
      logDiagnostic('vision', 'info', 'Photo compressed client-side', {
        originalBytes: file.size,
        mimeType: file.type || 'unknown',
        compressedKb: approxKb,
        width: prepared.width,
        height: prepared.height,
        method: prepared.method,
        compressMs,
      });
      setPendingPhotoThumb(prepared.thumbDataUrl);
      setPendingAiImage(prepared.aiDataUrl);
      await runAiIdentification(
        prepared.aiDataUrl,
        prepared.thumbDataUrl,
        prepared.method === 'raw'
          ? `Photo ready (${approxKb} KB, raw)`
          : `Photo ready (${approxKb} KB, ${compressMs}ms)`,
      );
    } catch (err) {
      if (controller.signal.aborted) return;
      const errMsg =
        err instanceof Error ? err.message : 'Unknown compression error';
      logDiagnostic('vision', 'error', 'Failed to compress selected photo', {
        originalBytes: file.size,
        mimeType: file.type || 'unknown',
        error: errMsg.slice(0, 140),
      });
      if (scanAbortRef.current === controller) {
        scanAbortRef.current = null;
      }
      setIdentifying(false);
      setScanStartedAtMs(null);
      setIdentifyError(
        `Could not process that photo (${errMsg}). Try again or type the machine name below.`,
      );
      setManualMode(true);
    } finally {
      input.value = '';
    }
  };

  const enrichMachineTipsWithAi = async (machine: Machine) => {
    const apiKey = getStoredGeminiApiKey();
    if (!apiKey || !activeWorkout) return;
    try {
      const tips = await fetchFormTipsByName(
        machine.name,
        activeWorkout.workoutDay,
        apiKey,
        profile.unit,
      );
      await onUpsertMachine({
        ...machine,
        workoutDay: tips.workoutDay,
        muscleGroups: tips.muscleGroups,
        weightStep: tips.weightStep,
        minReps: tips.minReps,
        maxReps: tips.maxReps,
        formCues: tips.formCues,
        updatedAt: new Date().toISOString(),
      });
    } catch {
      // Non-blocking: keyword-inferred tips remain intact
    }
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = manualMachineName.trim();
    if (!cleaned || !activeWorkout) return;

    const existing = activeMachines.find(
      (m) => m.name.toLowerCase() === cleaned.toLowerCase(),
    );
    const nowIso = new Date().toISOString();

    if (existing) {
      const updated =
        pendingPhotoThumb && !existing.photoDataUrl
          ? { ...existing, photoDataUrl: pendingPhotoThumb, updatedAt: nowIso }
          : existing;
      if (updated !== existing) await onUpsertMachine(updated);
      await activateMachineInSession(updated, 'manual');
      return;
    }

    const inferred = inferMachineMetadataFromName(
      cleaned,
      activeWorkout.workoutDay,
    );
    const detected =
      pendingDetectedWeight != null && pendingDetectedWeight > 0
        ? pendingDetectedWeight
        : null;

    const created: Machine = {
      id: createId('mach'),
      gymId: gym?.id ?? activeWorkout.gymId,
      name: cleaned,
      workoutDay: inferred.workoutDay,
      muscleGroups: inferred.muscleGroups,
      weightType: inferred.weightType,
      weightStep: inferred.weightStep,
      defaultWeight: detected ?? inferred.defaultWeight,
      minReps: inferred.minReps,
      maxReps: inferred.maxReps,
      targetSets: inferred.targetSets,
      formCues: inferred.formCues,
      photoDataUrl: pendingPhotoThumb ?? undefined,
      archived: false,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    await onUpsertMachine(created);
    await activateMachineInSession(
      created,
      'manual',
      detected,
      `Added "${created.name}" with tailored form tips`,
      true,
    );
    void enrichMachineTipsWithAi(created);
  };

  const handleTogglePause = async () => {
    if (!activeWorkout) return;
    const nowIso = new Date().toISOString();
    const pauses = [...(activeWorkout.pauses ?? [])];
    const openIdx = pauses.findIndex((p) => !p.resumedAt);

    if (openIdx >= 0) {
      const open = pauses[openIdx];
      const dur = Math.max(
        0,
        Math.round((Date.parse(nowIso) - Date.parse(open.pausedAt)) / 1000),
      );
      pauses[openIdx] = {
        ...open,
        resumedAt: nowIso,
        durationSeconds: dur,
      };
    } else {
      pauses.push({ pausedAt: nowIso });
    }

    await onUpdateWorkout({
      ...activeWorkout,
      pauses,
      updatedAt: nowIso,
    });
  };

  const handleRecordSet = async (params: {
    isWarmup: boolean;
    weightOverride?: number;
    repsOverride?: number;
    effort: EffortLevel;
    painLevel: PainLevel;
    painJoint: JointArea;
    timing: ActiveSetTimingMeta;
  }) => {
    if (!activeWorkout || !currentExercise) return;
    const nowIso = new Date().toISOString();
    const newSet: SetLog = {
      id: createId('set'),
      setNumber: currentExercise.sets.length + 1,
      isWarmup: params.isWarmup,
      weight: params.weightOverride ?? weight,
      reps: params.repsOverride ?? reps,
      targetWeight: params.isWarmup ? undefined : recommendation?.targetWeight,
      targetReps: params.isWarmup ? undefined : recommendation?.targetMinReps,
      effort: params.isWarmup ? 'easy' : params.effort,
      painLevel: params.isWarmup ? 'none' : params.painLevel,
      painJoint:
        !params.isWarmup && params.painLevel !== 'none'
          ? params.painJoint
          : undefined,
      startedAt: params.timing.startedAt,
      durationSeconds: params.timing.durationSeconds,
      actualRestSeconds: params.timing.actualRestSeconds,
      loggedAt: nowIso,
    };

    await onUpdateWorkout({
      ...activeWorkout,
      exercises: activeWorkout.exercises.map((ex) =>
        ex.id === currentExercise.id
          ? {
              ...ex,
              coachSummary: recommendation?.headline,
              sets: [...ex.sets, newSet],
            }
          : ex,
      ),
      updatedAt: nowIso,
    });
  };

  const handleDeleteSet = async (setId: string) => {
    if (!activeWorkout || !currentExercise) return;
    await onUpdateWorkout({
      ...activeWorkout,
      exercises: activeWorkout.exercises.map((ex) =>
        ex.id === currentExercise.id
          ? { ...ex, sets: ex.sets.filter((s) => s.id !== setId) }
          : ex,
      ),
      updatedAt: new Date().toISOString(),
    });
  };

  const handleSaveMachineDetails = async (patch: {
    name: string;
    setupNotes?: string;
    weightStep: number;
    isUnilateral: boolean;
  }) => {
    if (!currentMachine || !activeWorkout || !currentExercise) return;
    const nowIso = new Date().toISOString();
    await onUpsertMachine({
      ...currentMachine,
      ...patch,
      updatedAt: nowIso,
    });
    await onUpdateWorkout({
      ...activeWorkout,
      exercises: activeWorkout.exercises.map((ex) =>
        ex.id === currentExercise.id
          ? { ...ex, machineNameSnapshot: patch.name }
          : ex,
      ),
      updatedAt: nowIso,
    });
  };

  if (!activeWorkout) {
    return (
      <IdleTrainView
        profile={profile}
        gym={gym}
        overview={overview}
        lastFinishedSummary={lastFinishedSummary}
        onDismissSummary={onDismissSummary}
        onStartTraining={onStartTraining}
      />
    );
  }

  const hasGeminiKey = Boolean(getStoredGeminiApiKey());
  const otherExercises = activeWorkout.exercises.filter(
    (e) => e.id !== currentExercise?.id,
  );
  const sessionMachineIds = new Set(
    activeWorkout.exercises.map((e) => e.machineId),
  );
  const availableNextMachines = activeMachines.filter(
    (m) => !sessionMachineIds.has(m.id),
  );

  return (
    <div className="space-y-4 px-4 pb-36 pt-safe">
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handlePhotoFile}
        className="hidden"
      />
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        onChange={handlePhotoFile}
        className="hidden"
      />

      <ActiveSessionHeader
        activeWorkout={activeWorkout}
        onTogglePause={handleTogglePause}
        onFinish={() => onStopTraining(activeWorkout)}
      />

      {identifying && (
        <MachineScanCard
          photoThumb={pendingPhotoThumb}
          statusSteps={scanStatusSteps}
          startedAtMs={scanStartedAtMs}
          onCancelToManual={handleCancelScanToManual}
        />
      )}

      {manualMode && !identifying && (
        <ManualMachinePicker
          pendingPhotoThumb={pendingPhotoThumb}
          pendingAiImage={pendingAiImage}
          identifyError={identifyError}
          hasGeminiKey={hasGeminiKey}
          activeMachines={activeMachines}
          manualMachineName={manualMachineName}
          onChangeName={setManualMachineName}
          onSubmit={handleManualSubmit}
          onPickMachine={async (m) => {
            const updated =
              pendingPhotoThumb && !m.photoDataUrl
                ? {
                    ...m,
                    photoDataUrl: pendingPhotoThumb,
                    updatedAt: new Date().toISOString(),
                  }
                : m;
            if (updated !== m) await onUpsertMachine(updated);
            await activateMachineInSession(updated, 'manual');
          }}
          onRetryAi={() => {
            if (pendingAiImage && pendingPhotoThumb) {
              void runAiIdentification(pendingAiImage, pendingPhotoThumb);
            }
          }}
          onClose={() => {
            setManualMode(false);
            setPendingPhotoThumb(null);
            setPendingAiImage(null);
            setPendingDetectedWeight(null);
            setIdentifyError('');
          }}
          onOpenSettings={onOpenSettings}
        />
      )}

      {!currentExercise &&
        !identifying &&
        !manualMode &&
        (activeMachines.length > 0 ? (
          <RegisteredMachineList
            title="Select a machine"
            subtitle="Tap a registered station to start immediately, or scan a new one."
            machines={activeMachines}
            workoutDay={activeWorkout.workoutDay}
            usageByMachineId={usageByMachineId}
            unit={profile.unit}
            hasGeminiKey={hasGeminiKey}
            onSelectMachine={(m) => void activateMachineInSession(m, 'manual')}
            onTakePhoto={() => cameraInputRef.current?.click()}
            onPickGallery={() => galleryInputRef.current?.click()}
            onTypeNew={() => setManualMode(true)}
            onOpenSettings={onOpenSettings}
          />
        ) : (
          <section className="space-y-4 rounded-3xl border border-border bg-surface p-6 text-center shadow-sm">
          <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-accent/15 text-accent">
            <Camera className="h-9 w-9" />
          </div>
          <div>
            <h2 className="text-xl font-extrabold text-fg">
              Go to your first machine
            </h2>
            <p className="mt-1 text-xs text-muted">
              Take a picture of the machine or placard to get your starting
              weight and reps.
            </p>
          </div>

          {hasGeminiKey ? (
            <>
              <button
                type="button"
                onClick={() => cameraInputRef.current?.click()}
                className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-accent text-base font-extrabold text-accent-fg shadow-lg active:scale-[0.98]"
              >
                <Camera className="h-5 w-5" />
                Take Machine Photo
              </button>

              <div className="flex items-center justify-center gap-4 pt-1 text-xs font-semibold text-muted">
                <button
                  type="button"
                  onClick={() => galleryInputRef.current?.click()}
                  className="flex items-center gap-1 hover:text-fg"
                >
                  <ImagePlus className="h-3.5 w-3.5" />
                  Photo library
                </button>
                <span>·</span>
                <button
                  type="button"
                  onClick={() => setManualMode(true)}
                  className="hover:text-fg"
                >
                  Pick / type name
                </button>
              </div>
            </>
          ) : (
            <div className="space-y-3 rounded-2xl border border-warn/40 bg-warn/10 p-4 text-left">
              <div className="flex items-start gap-2.5 text-xs">
                <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-warn" />
                <div>
                  <div className="font-bold text-warn">
                    Gemini API key needed for photo scan
                  </div>
                  <p className="mt-0.5 text-fg/85">
                    Add and verify your free Google AI Studio key in Settings
                    before taking machine photos.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onOpenSettings}
                className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-accent text-sm font-extrabold text-accent-fg shadow-md active:scale-[0.98]"
              >
                <KeyRound className="h-4 w-4" />
                Add API Key in Settings
              </button>
              <button
                type="button"
                onClick={() => setManualMode(true)}
                className="w-full py-1 text-center text-xs font-semibold text-muted hover:text-fg"
              >
                Pick / type machine name manually
              </button>
            </div>
          )}
        </section>
        ))}

      {currentExercise && currentMachine && !identifying && !manualMode && (
        <>
          {aiBanner && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-accent/30 bg-accent/10 px-3.5 py-2 text-xs text-fg">
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <Sparkles className="h-3.5 w-3.5 shrink-0 text-accent" />
                <span>{aiBanner.text}</span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {!aiBanner.isNew &&
                  currentExercise.id === aiBanner.exerciseId &&
                  currentExercise.sets.length === 0 && (
                    <button
                      type="button"
                      onClick={async () => {
                        const wrongExId = aiBanner.exerciseId;
                        const matchedName = aiBanner.matchedMachineName ?? 'this machine';
                        const thumb = aiBanner.photoThumb ?? null;
                        const altName = aiBanner.suggestedAlternativeName ?? '';
                        const detected = aiBanner.detectedWeight ?? null;
                        setAiBanner(null);
                        setFocusedExerciseId(null);
                        setWeightDraft(null);
                        setDetectedPinInfo(null);
                        setRepsDraft(null);
                        if (wrongExId) {
                          await onUpdateWorkout({
                            ...activeWorkout,
                            exercises: activeWorkout.exercises.filter(
                              (e) => e.id !== wrongExId,
                            ),
                            updatedAt: new Date().toISOString(),
                          });
                        }
                        setPendingPhotoThumb(thumb);
                        setPendingDetectedWeight(detected);
                        setManualMachineName(altName);
                        setIdentifyError(
                          `Not "${matchedName}" — pick another machine or enter a distinct name (e.g. Seated vs. Standing) to track its weights separately.`,
                        );
                        setManualMode(true);
                      }}
                      className="rounded-lg border border-warn/40 bg-warn/15 px-2 py-1 text-[11px] font-bold text-warn active:scale-95"
                    >
                      Wrong machine?
                    </button>
                  )}
                <button
                  type="button"
                  onClick={() => setAiBanner(null)}
                  aria-label="Dismiss banner"
                  className="text-muted hover:text-fg"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          <ActiveMachineCard
            key={currentExercise.id}
            profile={profile}
            exercise={currentExercise}
            machine={currentMachine}
            recommendation={recommendation}
            weight={weight}
            reps={reps}
            detectedPinWeight={
              detectedPinInfo?.exId === currentExercise.id
                ? detectedPinInfo.weight
                : null
            }
            sessionLastWorkingSetMs={sessionLastWorkingSetMs}
            onNotifyRestComplete={handleNotifyRestComplete}
            hasGeminiKey={hasGeminiKey}
            historySessionCount={
              currentMachineHistorySummary?.sessionCount ?? 0
            }
            advice={currentExerciseAdvice}
            loadingAdvice={loadingAdvice}
            adviceError={adviceError}
            onChangeWeight={setWeight}
            onChangeReps={setReps}
            onRecordSet={handleRecordSet}
            onDeleteSet={handleDeleteSet}
            onSaveMachineDetails={handleSaveMachineDetails}
            onRefreshAdvice={() =>
              fetchAdviceForMachine(
                currentMachine,
                activeWorkout.workoutDay,
                true,
              )
            }
            onRefreshAiTips={() => enrichMachineTipsWithAi(currentMachine)}
          />

          {/* NEXT MACHINE LOOP */}
          {availableNextMachines.length > 0 ? (
            <RegisteredMachineList
              title="Next machine"
              subtitle="Tap your next registered machine or take a photo for a new one."
              machines={availableNextMachines}
              workoutDay={activeWorkout.workoutDay}
              usageByMachineId={usageByMachineId}
              unit={profile.unit}
              hasGeminiKey={hasGeminiKey}
              onSelectMachine={(m) =>
                void activateMachineInSession(m, 'manual')
              }
              onTakePhoto={() => cameraInputRef.current?.click()}
              onPickGallery={() => galleryInputRef.current?.click()}
              onTypeNew={() => setManualMode(true)}
              onOpenSettings={onOpenSettings}
            />
          ) : (
            <div className="space-y-2">
              {hasGeminiKey ? (
                <>
                  <button
                    type="button"
                    onClick={() => cameraInputRef.current?.click()}
                    className="flex h-13 w-full items-center justify-center gap-2 rounded-2xl border border-accent/50 bg-accent/15 text-sm font-extrabold text-accent shadow-sm active:scale-[0.98]"
                  >
                    <Camera className="h-5 w-5" />
                    Next Machine — Take Photo
                  </button>
                  <div className="flex items-center justify-center gap-3 text-[11px] font-semibold text-muted">
                    <button
                      type="button"
                      onClick={() => galleryInputRef.current?.click()}
                      className="hover:text-fg"
                    >
                      Choose photo
                    </button>
                    <span>·</span>
                    <button
                      type="button"
                      onClick={() => setManualMode(true)}
                      className="hover:text-fg"
                    >
                      Pick / type next machine
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={onOpenSettings}
                    className="flex h-13 w-full items-center justify-center gap-2 rounded-2xl border border-warn/40 bg-warn/10 text-sm font-extrabold text-warn shadow-sm active:scale-[0.98]"
                  >
                    <KeyRound className="h-4 w-4" />
                    Add Gemini Key to Scan Next Machine
                  </button>
                  <div className="flex items-center justify-center text-[11px] font-semibold text-muted">
                    <button
                      type="button"
                      onClick={() => setManualMode(true)}
                      className="hover:text-fg"
                    >
                      Pick / type next machine
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {/* Other Machines This Session (Superset switching) */}
          {otherExercises.length > 0 && (
            <div className="space-y-1.5 pt-1">
              <div className="px-1 text-[11px] font-bold uppercase tracking-wider text-muted">
                Other Machines This Session (tap to switch)
              </div>
              {otherExercises.map((ex) => {
                const ws = ex.sets.filter((s) => !s.isWarmup);
                return (
                  <button
                    key={ex.id}
                    type="button"
                    onClick={() => setFocusedExerciseId(ex.id)}
                    className="flex w-full items-center justify-between rounded-xl border border-border bg-surface/70 px-3.5 py-2.5 text-left text-xs transition hover:border-accent/60 active:scale-[0.99]"
                  >
                    <span className="font-semibold text-fg">
                      {ex.machineNameSnapshot}
                    </span>
                    <span className="text-muted">
                      {ws.length} set{ws.length === 1 ? '' : 's'} · Switch
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
