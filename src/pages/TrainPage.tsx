import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Edit3,
  Flame,
  ImagePlus,
  Info,
  KeyRound,
  Loader2,
  MapPin,
  Minus,
  Pause,
  Play,
  Plus,
  ShieldAlert,
  Sparkles,
  Timer,
  Trash2,
  X,
} from 'lucide-react';
import {
  getSplitConfig,
  getWorkoutDayLabel,
  JOINT_AREA_LABELS,
  type EffortLevel,
  type ExerciseLog,
  type Gym,
  type JointArea,
  type Machine,
  type PainLevel,
  type SetLog,
  type UserProfile,
  type WorkoutDay,
  type WorkoutSession,
} from '../types/models';
import {
  computeSessionStats,
  getMachineRecommendation,
  roundToStep,
  type MachineCoachRecommendation,
  type WeeklyCoachOverview,
} from '../coaching/engine';
import { inferMachineMetadataFromName } from '../coaching/exerciseTips';
import { trackEvent } from '../services/analytics';
import { logDiagnostic } from '../services/diagnostics';
import { playRestChime, useWakeLock } from '../services/gymFeedback';
import { distanceInMeters, getCurrentPosition } from '../services/location';
import { prepareScanImages } from '../services/imageUtils';
import {
  fetchFormTipsByName,
  getStoredGeminiApiKey,
  recognizeMachineFromPhoto,
} from '../services/geminiVision';
import {
  buildExerciseHistorySummary,
  generateExerciseHistoryAdvice,
  getCachedExerciseAdvice,
  type ExerciseHistoryAdvice,
} from '../services/coachAnalysis';
import { createId } from '../db/database';
import { LastRepLogo } from '../components/LastRepLogo';

interface TrainPageProps {
  profile: UserProfile;
  gym: Gym | undefined;
  machines: Machine[];
  completedWorkouts: WorkoutSession[];
  activeWorkout: WorkoutSession | undefined;
  overview: WeeklyCoachOverview;
  lastFinishedSummary: {
    workoutDay: WorkoutDay;
    activeDurationSeconds: number;
    totalPauseSeconds: number;
    machinesCount: number;
    workingSets: number;
    avgRestSeconds: number | null;
  } | null;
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

const JOINT_QUICK_LIST: JointArea[] = [
  'elbow',
  'shoulder',
  'knee',
  'lower_back',
  'wrist',
  'hip',
];

function formatDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

function coachTone(status: MachineCoachRecommendation['status']): string {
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
  const [manualDayOverride, setManualDayOverride] =
    useState<WorkoutDay | null>(null);
  const splitConfig = getSplitConfig(profile.splitType);
  const selectedDay =
    manualDayOverride && splitConfig.days.some((d) => d.id === manualDayOverride)
      ? manualDayOverride
      : splitConfig.days.some((d) => d.id === profile.nextWorkoutDay)
        ? profile.nextWorkoutDay
        : splitConfig.days[0].id;
  const selectedDayOption =
    splitConfig.days.find((d) => d.id === selectedDay) ?? splitConfig.days[0];
  const setSelectedDay = (day: WorkoutDay) => setManualDayOverride(day);

  // Live 1s clock tick while training is active
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!activeWorkout) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [activeWorkout]);

  // Camera capture & AI identification transient state
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const scanAbortRef = useRef<AbortController | null>(null);
  const [identifying, setIdentifying] = useState(false);
  const [scanStatusSteps, setScanStatusSteps] = useState<string[]>([]);
  const [scanStartedAtMs, setScanStartedAtMs] = useState<number | null>(null);
  const [scanNowMs, setScanNowMs] = useState<number>(() => Date.now());
  const [pendingPhotoThumb, setPendingPhotoThumb] = useState<string | null>(
    null,
  );
  const [pendingAiImage, setPendingAiImage] = useState<string | null>(null);
  const [manualMode, setManualMode] = useState(false);
  const [manualMachineName, setManualMachineName] = useState('');
  const [identifyError, setIdentifyError] = useState('');
  const [refreshingTips, setRefreshingTips] = useState(false);
  const [adviceMap, setAdviceMap] = useState<
    Record<string, ExerciseHistoryAdvice>
  >({});
  const [loadingAdvice, setLoadingAdvice] = useState(false);
  const [adviceError, setAdviceError] = useState('');
  const [aiBanner, setAiBanner] = useState<{
    text: string;
    isNew: boolean;
  } | null>(null);

  // Smooth elapsed timer while scanning a machine photo
  useEffect(() => {
    if (!identifying || scanStartedAtMs === null) return;
    const id = window.setInterval(() => setScanNowMs(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [identifying, scanStartedAtMs]);

  const appendScanStep = (message: string) => {
    setScanStatusSteps((prev) =>
      prev[prev.length - 1] === message ? prev : [...prev.slice(-4), message],
    );
  };

  // Active machine inline quick-edit (name / setup note / weight step)
  const [editingCurrentMachine, setEditingCurrentMachine] = useState(false);
  const [editName, setEditName] = useState('');
  const [editSetup, setEditSetup] = useState('');
  const [editStep, setEditStep] = useState(5);
  const [editUnilateral, setEditUnilateral] = useState(false);

  // Superset focus + readiness + pin-read badge state
  const [focusedExerciseId, setFocusedExerciseId] = useState<string | null>(
    null,
  );
  const [selectedReadiness, setSelectedReadiness] = useState<
    WorkoutSession['readiness']
  >('normal');
  const [detectedPinInfo, setDetectedPinInfo] = useState<{
    exId: string;
    weight: number;
  } | null>(null);

  // Active set input state (scoped by exerciseId so switching machines resets cleanly)
  const [weightDraft, setWeightDraft] = useState<{
    exId: string;
    value: number;
  } | null>(null);
  const [repsDraft, setRepsDraft] = useState<{
    exId: string;
    value: number;
  } | null>(null);
  const [effort, setEffort] = useState<EffortLevel>('solid');
  const [painLevel, setPainLevel] = useState<PainLevel>('none');
  const [painJoint, setPainJoint] = useState<JointArea>('elbow');
  const [showDetails, setShowDetails] = useState(false);
  const [activeSetState, setActiveSetState] = useState<{
    exId: string;
    setNumber: number;
    startedAtMs: number;
    lockedRestSeconds?: number;
  } | null>(null);
  const [nearGymMsg, setNearGymMsg] = useState<string | null>(null);
  const [checkingNearGym, setCheckingNearGym] = useState(false);
  const vibratedRestKeyRef = useRef<number | null>(null);

  const activeMachines = useMemo(
    () => machines.filter((m) => !m.archived && !m.deletedAt),
    [machines],
  );
  const machinesById = useMemo(
    () => new Map(machines.map((m) => [m.id, m])),
    [machines],
  );

  // Focused exercise defaults to the latest machine, or any earlier machine user tapped (superset)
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

  const lastWorkingSetOnCurrent = currentExercise
    ? [...currentExercise.sets].reverse().find((s) => !s.isWarmup)
    : undefined;
  const lastAnySetOnCurrent = currentExercise
    ? currentExercise.sets[currentExercise.sets.length - 1]
    : undefined;

  const defaultWeight =
    lastAnySetOnCurrent?.weight ??
    recommendation?.targetWeight ??
    currentMachine?.defaultWeight ??
    20;
  const defaultReps =
    lastAnySetOnCurrent?.reps ??
    recommendation?.targetMinReps ??
    currentMachine?.minReps ??
    10;

  const weight =
    currentExercise && weightDraft?.exId === currentExercise.id
      ? weightDraft.value
      : defaultWeight;
  const reps =
    currentExercise && repsDraft?.exId === currentExercise.id
      ? repsDraft.value
      : defaultReps;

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

  // Derive rest timer start directly from the last working set timestamp
  const restStartMs = lastWorkingSetOnCurrent
    ? Date.parse(lastWorkingSetOnCurrent.loggedAt) || null
    : null;
  const restElapsedSec = restStartMs
    ? Math.max(0, Math.floor((nowMs - restStartMs) / 1000))
    : 0;

  // Gentle vibration + optional chime once target rest time is reached
  useEffect(() => {
    if (
      restStartMs &&
      vibratedRestKeyRef.current !== restStartMs &&
      restElapsedSec >= profile.defaultRestSeconds
    ) {
      vibratedRestKeyRef.current = restStartMs;
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        navigator.vibrate([120, 80, 120]);
      }
      if (profile.restChimeEnabled) {
        playRestChime();
      }
    }
  }, [
    restStartMs,
    restElapsedSec,
    profile.defaultRestSeconds,
    profile.restChimeEnabled,
  ]);

  const isPausedForWake = Boolean(
    activeWorkout?.pauses?.some((p) => !p.resumedAt),
  );
  useWakeLock(Boolean(activeWorkout && !isPausedForWake));

  const sessionStats = useMemo(
    () => (activeWorkout ? computeSessionStats(activeWorkout, nowMs) : null),
    [activeWorkout, nowMs],
  );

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

  // Switch active session to a matched or newly created machine
  const activateMachineInSession = async (
    machine: Machine,
    identifiedBy: 'ai' | 'manual',
    detectedWeight?: number | null,
    bannerText?: string,
    isNew = false,
  ) => {
    if (!activeWorkout) return;
    const nowIso = new Date().toISOString();

    // Stamp completedAt on previous focused machine and measure transition time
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
    setEffort('solid');
    setPainLevel('none');
    setShowDetails(false);
    setActiveSetState(null);
    setEditingCurrentMachine(false);
    setPendingPhotoThumb(null);
    setPendingAiImage(null);
    setManualMode(false);
    setManualMachineName('');
    setIdentifyError('');
    setScanStatusSteps([]);
    setScanStartedAtMs(null);
    if (bannerText) {
      setAiBanner({ text: bannerText, isNew });
    }
    // Non-blocking background history-based AI advice for returning machines
    setAdviceError('');
    void fetchAdviceForMachine(machine, activeWorkout.workoutDay, false);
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
      logDiagnostic('vision', 'info', 'No Gemini key set — opening manual picker');
      setIdentifying(false);
      setScanStartedAtMs(null);
      setManualMode(true);
      return;
    }

    scanAbortRef.current?.abort();
    const controller = new AbortController();
    scanAbortRef.current = controller;

    const started = Date.now();
    setIdentifyError('');
    setManualMode(false);
    setScanStartedAtMs(started);
    setScanNowMs(started);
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
          await activateMachineInSession(
            refreshed,
            'ai',
            result.detectedWeightReading,
            `Matched "${matched.name}" (${secs}s · ${result.modelUsed}) · ${result.reason}`,
            false,
          );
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
        defaultWeight:
          result.detectedWeightReading ?? p.suggestedStartWeight,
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

  // Handle photo taken from camera or gallery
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

    scanAbortRef.current?.abort();
    const controller = new AbortController();
    scanAbortRef.current = controller;

    const started = Date.now();
    setScanStartedAtMs(started);
    setScanNowMs(started);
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
      // Clear file input ONLY after reading finishes so mobile camera blobs stay valid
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

  // Manual / offline machine selection or quick creation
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

    const created: Machine = {
      id: createId('mach'),
      gymId: gym?.id ?? activeWorkout.gymId,
      name: cleaned,
      workoutDay: inferred.workoutDay,
      muscleGroups: inferred.muscleGroups,
      weightType: inferred.weightType,
      weightStep: inferred.weightStep,
      defaultWeight: inferred.defaultWeight,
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
      null,
      `Added "${created.name}" with tailored form tips`,
      true,
    );
    // Non-blocking background enrichment if a Gemini key is configured
    void enrichMachineTipsWithAi(created);
  };

  // Pause / Resume workout tracking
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

  // Record actual set on current machine
  const handleRecordSet = async (isWarmup = false, wOverride?: number, rOverride?: number) => {
    if (!activeWorkout || !currentExercise) return;
    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    const currentNextNum =
      currentExercise.sets.filter((s) => !s.isWarmup).length + 1;
    const usingActiveSet = Boolean(
      !isWarmup &&
        activeSetState &&
        activeSetState.exId === currentExercise.id &&
        activeSetState.setNumber === currentNextNum,
    );

    const measuredRest = isWarmup
      ? undefined
      : usingActiveSet
        ? activeSetState!.lockedRestSeconds
        : restStartMs
          ? Math.max(1, Math.round((now - restStartMs) / 1000))
          : undefined;

    const startedAt = usingActiveSet
      ? new Date(activeSetState!.startedAtMs).toISOString()
      : undefined;
    const durationSeconds = usingActiveSet
      ? Math.max(1, Math.round((now - activeSetState!.startedAtMs) / 1000))
      : undefined;

    const newSet: SetLog = {
      id: createId('set'),
      setNumber: currentExercise.sets.length + 1,
      isWarmup,
      weight: wOverride ?? weight,
      reps: rOverride ?? reps,
      targetWeight: isWarmup ? undefined : recommendation?.targetWeight,
      targetReps: isWarmup ? undefined : recommendation?.targetMinReps,
      effort: isWarmup ? 'easy' : effort,
      painLevel: isWarmup ? 'none' : painLevel,
      painJoint: !isWarmup && painLevel !== 'none' ? painJoint : undefined,
      startedAt,
      durationSeconds,
      actualRestSeconds: measuredRest,
      loggedAt: nowIso,
    };

    const updatedExercises = activeWorkout.exercises.map((ex) =>
      ex.id === currentExercise.id
        ? {
            ...ex,
            coachSummary: recommendation?.headline,
            sets: [...ex.sets, newSet],
          }
        : ex,
    );

    await onUpdateWorkout({
      ...activeWorkout,
      exercises: updatedExercises,
      updatedAt: nowIso,
    });

    if (!isWarmup) {
      setPainLevel('none');
      setActiveSetState(null);
      setNowMs(now);
    }
  };

  const handleDeleteSet = async (setId: string) => {
    if (!activeWorkout || !currentExercise) return;
    const updatedExercises = activeWorkout.exercises.map((ex) =>
      ex.id === currentExercise.id
        ? { ...ex, sets: ex.sets.filter((s) => s.id !== setId) }
        : ex,
    );
    await onUpdateWorkout({
      ...activeWorkout,
      exercises: updatedExercises,
      updatedAt: new Date().toISOString(),
    });
  };

  const openInlineEdit = () => {
    if (!currentMachine) return;
    setEditName(currentMachine.name);
    setEditSetup(currentMachine.setupNotes ?? '');
    setEditStep(currentMachine.weightStep);
    setEditUnilateral(Boolean(currentMachine.isUnilateral));
    setEditingCurrentMachine(true);
  };

  const saveInlineEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentMachine || !activeWorkout || !currentExercise) return;
    const trimmed = editName.trim() || currentMachine.name;
    const nowIso = new Date().toISOString();
    await onUpsertMachine({
      ...currentMachine,
      name: trimmed,
      setupNotes: editSetup.trim() || undefined,
      weightStep: editStep > 0 ? editStep : 2.5,
      isUnilateral: editUnilateral,
      updatedAt: nowIso,
    });
    await onUpdateWorkout({
      ...activeWorkout,
      exercises: activeWorkout.exercises.map((ex) =>
        ex.id === currentExercise.id
          ? { ...ex, machineNameSnapshot: trimmed }
          : ex,
      ),
      updatedAt: nowIso,
    });
    setEditingCurrentMachine(false);
  };

  // =========================================================================
  // STATE A: IDLE (Not currently training)
  // =========================================================================
  if (!activeWorkout) {
    const progressPct = Math.min(
      100,
      Math.round(
        (overview.thisWeekSessions / Math.max(1, overview.weeklyGoal)) * 100,
      ),
    );

    return (
      <div className="space-y-5 px-4 pb-28 pt-safe">
        <header className="flex items-center justify-between pt-4">
          <div className="flex items-center gap-3">
            <LastRepLogo size="md" />
            <div>
              <p className="text-xs font-medium text-muted">
                LastRep · {gym?.name ?? 'My Gym'}
              </p>
              <h1 className="text-xl font-extrabold tracking-tight text-fg">
                Hey, {profile.displayName}
              </h1>
            </div>
          </div>
          <div className="flex items-center gap-1.5 rounded-2xl border border-border bg-surface px-3 py-2">
            <Flame
              className={`h-4 w-4 ${
                overview.weeklyStreak > 0 ? 'text-warn' : 'text-muted'
              }`}
            />
            <span className="text-xs font-bold text-fg">
              {overview.thisWeekSessions}/{overview.weeklyGoal} wk
            </span>
          </div>
        </header>

        {/* Session Complete Toast Card */}
        {gym?.lat != null && gym?.lng != null && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border bg-surface px-3.5 py-2 text-xs">
            <span className="text-muted">
              {nearGymMsg ?? `Check distance to ${gym.name}`}
            </span>
            <button
              type="button"
              disabled={checkingNearGym}
              onClick={async () => {
                setCheckingNearGym(true);
                try {
                  const pos = await getCurrentPosition();
                  const dist = Math.round(
                    distanceInMeters(pos, { lat: gym.lat!, lng: gym.lng! }),
                  );
                  setNearGymMsg(
                    dist <= 350
                      ? `You're at ${gym.name} (~${dist}m)!`
                      : `${dist >= 1000 ? `${(dist / 1000).toFixed(1)} km` : `${dist} m`} from ${gym.name}.`,
                  );
                } catch (err) {
                  setNearGymMsg(
                    err instanceof Error
                      ? err.message
                      : 'Could not read location.',
                  );
                } finally {
                  setCheckingNearGym(false);
                }
              }}
              className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-accent/15 px-2.5 py-1 text-[11px] font-bold text-accent disabled:opacity-60"
            >
              <MapPin className="h-3 w-3" />
              {checkingNearGym ? 'Checking…' : `Near ${gym.name}?`}
            </button>
          </div>
        )}

        {lastFinishedSummary && (
          <div className="rounded-3xl border border-success/40 bg-success/10 p-4">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-bold text-success">
                <CheckCircle2 className="h-5 w-5" />
                <span>
                  {getWorkoutDayLabel(lastFinishedSummary.workoutDay)} Training
                  Complete!
                </span>
              </div>
              <button
                type="button"
                onClick={onDismissSummary}
                aria-label="Dismiss summary"
                className="text-muted hover:text-fg"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-2 grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl bg-surface/80 p-2">
                <div className="font-mono text-sm font-bold text-fg">
                  {formatDuration(lastFinishedSummary.activeDurationSeconds)}
                </div>
                <div className="text-[10px] text-muted">Active Time</div>
              </div>
              <div className="rounded-xl bg-surface/80 p-2">
                <div className="font-mono text-sm font-bold text-fg">
                  {lastFinishedSummary.machinesCount} ·{' '}
                  {lastFinishedSummary.workingSets}s
                </div>
                <div className="text-[10px] text-muted">Machines · Sets</div>
              </div>
              <div className="rounded-xl bg-surface/80 p-2">
                <div className="font-mono text-sm font-bold text-fg">
                  {lastFinishedSummary.avgRestSeconds
                    ? formatDuration(lastFinishedSummary.avgRestSeconds)
                    : '—'}
                </div>
                <div className="text-[10px] text-muted">Avg Rest</div>
              </div>
            </div>
            {lastFinishedSummary.totalPauseSeconds > 0 && (
              <p className="mt-2 text-[11px] text-muted">
                Included {formatDuration(lastFinishedSummary.totalPauseSeconds)}{' '}
                in pauses.
              </p>
            )}
          </div>
        )}

        {/* Main Start Training Hero Card */}
        <section className="rounded-3xl border border-border bg-gradient-to-b from-accent/15 via-surface to-surface p-6 text-center shadow-lg">
          {splitConfig.days.length > 1 && (
            <div className="mx-auto inline-flex flex-wrap justify-center rounded-xl border border-border bg-surface-2 p-1 text-xs font-bold">
              {splitConfig.days.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => setSelectedDay(d.id)}
                  className={`rounded-lg px-3.5 py-1.5 transition-colors ${
                    selectedDay === d.id
                      ? 'bg-accent text-accent-fg'
                      : 'text-muted hover:text-fg'
                  }`}
                >
                  {d.label}
                </button>
              ))}
            </div>
          )}

          <h2 className="mt-4 text-3xl font-extrabold tracking-tight text-fg">
            {selectedDayOption.label}
          </h2>
          <p className="mt-1 text-xs text-muted">
            {selectedDayOption.subtitle}
          </p>

          <div className="mt-4 flex items-center justify-center gap-1.5">
            {(
              [
                { id: 'fresh', label: 'Fresh' },
                { id: 'normal', label: 'Normal' },
                { id: 'tired', label: 'Tired' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSelectedReadiness(opt.id)}
                className={`rounded-full border px-3 py-1 text-[11px] font-semibold transition-colors ${
                  selectedReadiness === opt.id
                    ? 'border-accent bg-accent/15 text-accent'
                    : 'border-border bg-surface-2 text-muted hover:text-fg'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => {
              setManualDayOverride(null);
              void onStartTraining(selectedDay, false, selectedReadiness);
            }}
            className="mt-5 flex h-14 w-full items-center justify-center gap-2.5 rounded-2xl bg-accent text-base font-extrabold text-accent-fg shadow-lg transition active:scale-[0.98]"
          >
            <Play className="h-5 w-5 fill-current" />
            Start Training
          </button>

          {overview.deloadRecommended && (
            <button
              type="button"
              onClick={() =>
                onStartTraining(selectedDay, true, selectedReadiness)
              }
              className="mt-2.5 flex h-11 w-full items-center justify-center gap-1.5 rounded-2xl border border-warn/40 bg-warn/10 text-xs font-bold text-warn active:scale-[0.98]"
            >
              <Sparkles className="h-4 w-4" />
              Start Recovery Deload (~80%)
            </button>
          )}

          <p className="mt-4 text-[11px] text-muted">
            Walk to your first machine, snap a photo, and LastRep guides your
            weight &amp; reps.
          </p>
        </section>

        {/* Compact Weekly Progress Bar */}
        <div className="rounded-2xl border border-border bg-surface px-4 py-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-fg">Weekly Goal</span>
            <span className="text-muted">
              {overview.thisWeekSessions} of {overview.weeklyGoal} workouts
              {overview.weeklyStreak > 0
                ? ` · ${overview.weeklyStreak}w streak`
                : ''}
            </span>
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-surface-2">
            <div
              className="h-full rounded-full bg-accent transition-all"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>

        {/* Calm Coach / Injury Notice (only when relevant) */}
        {(overview.armOverloadWarning ||
          overview.deloadRecommended ||
          overview.recentPainAlerts.length > 0) && (
          <div className="space-y-2 rounded-2xl border border-warn/35 bg-warn/10 p-3.5 text-xs text-fg">
            <div className="flex items-center gap-1.5 font-bold text-warn">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              Coach Care Note
            </div>
            {overview.armOverloadWarning && (
              <p className="text-fg/90">{overview.armOverloadWarning}</p>
            )}
            {overview.deloadRecommended && overview.deloadReason && (
              <p className="text-fg/90">{overview.deloadReason}</p>
            )}
            {overview.recentPainAlerts[0] && (
              <p className="text-fg/90">
                Recent {overview.recentPainAlerts[0].level}{' '}
                {JOINT_AREA_LABELS[overview.recentPainAlerts[0].joint]} note on{' '}
                <strong>{overview.recentPainAlerts[0].machineName}</strong> —
                LastRep will adjust weight automatically.
              </p>
            )}
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // ACTIVE TRAINING HEADER + HIDDEN CAMERA INPUTS
  // =========================================================================
  const isPaused = sessionStats?.isCurrentlyPaused ?? false;
  const workingSetsOnCurrent =
    currentExercise?.sets.filter((s) => !s.isWarmup).length ?? 0;
  const nextSetNumber = workingSetsOnCurrent + 1;
  const isDoingCurrentSet = Boolean(
    currentExercise &&
      activeSetState &&
      activeSetState.exId === currentExercise.id &&
      activeSetState.setNumber === nextSetNumber,
  );
  const setElapsedSec =
    isDoingCurrentSet && activeSetState
      ? Math.max(0, Math.floor((nowMs - activeSetState.startedAtMs) / 1000))
      : 0;
  const step = currentMachine?.weightStep ?? 2.5;
  const sharpPainLogged =
    currentExercise?.sets.some((s) => s.painLevel === 'sharp') ?? false;
  const restReady =
    !isDoingCurrentSet &&
    restStartMs !== null &&
    restElapsedSec >= profile.defaultRestSeconds;
  const restPct = restStartMs
    ? Math.min(100, Math.round((restElapsedSec / profile.defaultRestSeconds) * 100))
    : 0;
  const hasGeminiKey = Boolean(getStoredGeminiApiKey());
  const otherExercises = activeWorkout.exercises.filter(
    (e) => e.id !== currentExercise?.id,
  );

  const handleStartCurrentSet = () => {
    if (!currentExercise) return;
    const now = Date.now();
    const lockedRestSeconds = restStartMs
      ? Math.max(1, Math.round((now - restStartMs) / 1000))
      : undefined;
    setActiveSetState({
      exId: currentExercise.id,
      setNumber: nextSetNumber,
      startedAtMs: now,
      lockedRestSeconds,
    });
    setNowMs(now);
  };

  return (
    <div className="space-y-4 px-4 pb-36 pt-safe">
      {/* Hidden native camera & gallery file pickers */}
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

      {/* Minimal Sticky Active Session Bar */}
      <header className="sticky top-0 z-20 -mx-4 flex items-center justify-between gap-2 border-b border-border bg-bg/95 px-4 py-3 backdrop-blur-md">
        <div className="flex items-center gap-2.5">
          <span
            className={`h-2.5 w-2.5 rounded-full ${
              isPaused ? 'bg-warn' : 'animate-pulse bg-success'
            }`}
          />
          <div>
            <div className="flex items-center gap-1.5 text-sm font-extrabold capitalize text-fg">
              <span>{getWorkoutDayLabel(activeWorkout.workoutDay)}</span>
              <span className="font-mono text-xs font-semibold text-accent">
                {formatDuration(sessionStats?.activeDurationSeconds ?? 0)}
              </span>
              {activeWorkout.isDeload && (
                <span className="rounded bg-warn/20 px-1.5 py-0.5 text-[10px] font-bold text-warn">
                  DELOAD
                </span>
              )}
            </div>
            <div className="text-[11px] text-muted">
              {isPaused
                ? 'Paused'
                : `${activeWorkout.exercises.length} machine${
                    activeWorkout.exercises.length === 1 ? '' : 's'
                  } · ${sessionStats?.totalWorkingSets ?? 0} set${
                    (sessionStats?.totalWorkingSets ?? 0) === 1 ? '' : 's'
                  }`}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleTogglePause}
            className={`flex h-10 items-center gap-1 rounded-xl border px-3 text-xs font-bold active:scale-95 ${
              isPaused
                ? 'border-warn bg-warn/20 text-warn'
                : 'border-border bg-surface text-fg'
            }`}
          >
            {isPaused ? (
              <>
                <Play className="h-3.5 w-3.5 fill-current" />
                Resume
              </>
            ) : (
              <>
                <Pause className="h-3.5 w-3.5" />
                Pause
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => onStopTraining(activeWorkout)}
            aria-label="Finish and save training"
            className="flex h-10 items-center gap-1 rounded-xl border border-success/40 bg-success/15 px-3 text-xs font-bold text-success active:scale-95"
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            Finish
          </button>
        </div>
      </header>

      {/* Pause Banner */}
      {isPaused && (
        <div className="flex items-center justify-between rounded-2xl border border-warn/40 bg-warn/15 px-4 py-3 text-xs text-warn">
          <div className="flex items-center gap-2 font-bold">
            <Clock className="h-4 w-4" />
            <span>
              Training paused (total pauses:{' '}
              {formatDuration(sessionStats?.totalPauseSeconds ?? 0)})
            </span>
          </div>
          <button
            type="button"
            onClick={handleTogglePause}
            className="rounded-lg bg-warn px-2.5 py-1 text-xs font-bold text-slate-950"
          >
            Resume
          </button>
        </div>
      )}

      {/* AI Identifying Spinner State with Live Progress Clues */}
      {identifying && (
        <div className="space-y-3 rounded-3xl border border-accent/40 bg-surface p-5 text-center">
          {pendingPhotoThumb && (
            <img
              src={pendingPhotoThumb}
              alt="Machine being identified"
              className="mx-auto h-36 w-full max-w-xs rounded-2xl object-cover"
            />
          )}
          <div className="flex items-center justify-center gap-2 text-sm font-bold text-accent">
            <Loader2 className="h-5 w-5 animate-spin" />
            <span>
              {scanStatusSteps[scanStatusSteps.length - 1] ??
                'Identifying machine…'}
            </span>
          </div>
          {scanStartedAtMs !== null && (
            <div className="font-mono text-xs text-muted">
              Elapsed: {((Math.max(0, scanNowMs - scanStartedAtMs)) / 1000).toFixed(1)}s
            </div>
          )}
          {scanStatusSteps.length > 0 && (
            <ul className="mx-auto max-w-xs space-y-1 rounded-2xl border border-border bg-surface-2/70 p-2.5 text-left font-mono text-[11px] text-muted">
              {scanStatusSteps.map((stepMsg, idx) => (
                <li
                  key={`${stepMsg}-${idx}`}
                  className={
                    idx === scanStatusSteps.length - 1
                      ? 'font-semibold text-fg'
                      : ''
                  }
                >
                  • {stepMsg}
                </li>
              ))}
            </ul>
          )}
          <button
            type="button"
            onClick={handleCancelScanToManual}
            className="inline-flex h-10 items-center justify-center rounded-xl border border-border bg-surface-2 px-4 text-xs font-bold text-fg active:scale-95"
          >
            Type name instead
          </button>
        </div>
      )}

      {/* Manual / Zero-Key Machine Picker Overlay (only if no Gemini key or user chose manual) */}
      {manualMode && !identifying && (
        <form
          onSubmit={handleManualSubmit}
          className="space-y-3 rounded-3xl border border-border bg-surface p-4 shadow-lg"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-fg">Identify Machine</h2>
            <button
              type="button"
              onClick={() => {
                setManualMode(false);
                setPendingPhotoThumb(null);
                setPendingAiImage(null);
                setIdentifyError('');
              }}
              className="text-muted hover:text-fg"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {pendingPhotoThumb && (
            <img
              src={pendingPhotoThumb}
              alt="Captured machine"
              className="h-36 w-full rounded-2xl object-cover"
            />
          )}

          {identifyError && (
            <div className="space-y-1.5 rounded-xl bg-danger/10 px-3 py-2 text-xs text-danger">
              <div className="flex items-start justify-between gap-2">
                <span>{identifyError}</span>
                {pendingAiImage && pendingPhotoThumb && (
                  <button
                    type="button"
                    onClick={() =>
                      runAiIdentification(pendingAiImage, pendingPhotoThumb)
                    }
                    className="shrink-0 rounded-lg bg-danger/20 px-2.5 py-1 font-bold text-danger hover:bg-danger/30"
                  >
                    Retry
                  </button>
                )}
              </div>
              <p className="text-[10px] text-muted">
                Full scan details saved in Settings → Diagnostics.
              </p>
            </div>
          )}

          {!getStoredGeminiApiKey() && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-surface-2/70 px-3 py-2 text-[11px] text-muted">
              <span>
                Add a free Gemini key in Settings for automatic photo
                recognition.
              </span>
              <button
                type="button"
                onClick={onOpenSettings}
                className="shrink-0 font-bold text-accent"
              >
                Settings
              </button>
            </div>
          )}

          {activeMachines.length > 0 && (
            <div>
              <div className="mb-1.5 text-[11px] font-semibold text-muted">
                Your past machines:
              </div>
              <div className="flex flex-wrap gap-1.5">
                {activeMachines.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={async () => {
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
                    className="rounded-full border border-border bg-surface-2 px-3 py-1.5 text-xs font-semibold text-fg hover:border-accent"
                  >
                    {m.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="flex gap-2">
            <input
              type="text"
              value={manualMachineName}
              onChange={(e) => setManualMachineName(e.target.value)}
              placeholder="Or type machine name (e.g. Chest Press)"
              className="flex-1 rounded-xl border border-border bg-surface-2 px-3 py-2.5 text-sm text-fg placeholder:text-muted/60 focus:border-accent focus:outline-none"
            />
            <button
              type="submit"
              disabled={!manualMachineName.trim()}
              className="rounded-xl bg-accent px-4 text-xs font-bold text-accent-fg disabled:opacity-50"
            >
              Go
            </button>
          </div>
        </form>
      )}

      {/* STATE B: NO MACHINE SELECTED YET -> BIG CLEAN CAMERA PROMPT */}
      {!currentExercise && !identifying && !manualMode && (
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
      )}

      {/* STATE D: FOCUSED CURRENT MACHINE SET LOOP */}
      {currentExercise && currentMachine && !identifying && !manualMode && (
        <>
          {aiBanner && (
            <div className="flex items-center justify-between gap-2 rounded-2xl border border-accent/30 bg-accent/10 px-3.5 py-2 text-xs text-fg">
              <div className="flex items-center gap-2">
                <Sparkles className="h-3.5 w-3.5 shrink-0 text-accent" />
                <span>{aiBanner.text}</span>
              </div>
              <button
                type="button"
                onClick={() => setAiBanner(null)}
                className="text-muted hover:text-fg"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          <section className="overflow-hidden rounded-3xl border border-border bg-surface shadow-md">
            {/* Machine Header */}
            <div className="flex items-center gap-3 border-b border-border/70 p-4">
              {currentMachine.photoDataUrl && (
                <img
                  src={currentMachine.photoDataUrl}
                  alt={currentMachine.name}
                  className="h-14 w-14 shrink-0 rounded-2xl border border-border object-cover"
                />
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <h2 className="truncate text-lg font-extrabold text-fg">
                    {currentMachine.name}
                  </h2>
                  <button
                    type="button"
                    onClick={openInlineEdit}
                    aria-label="Edit machine details"
                    className="rounded-lg p-1 text-muted hover:bg-surface-2 hover:text-fg"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                  </button>
                </div>
                <p className="text-xs text-muted">
                  {currentMachine.setupNotes
                    ? currentMachine.setupNotes
                    : `Step ±${step} ${profile.unit} · Set ${nextSetNumber} of ${recommendation?.targetSets ?? currentMachine.targetSets}`}
                </p>
              </div>
            </div>

            {/* Optional inline edit drawer */}
            {editingCurrentMachine && (
              <form
                onSubmit={saveInlineEdit}
                className="space-y-2.5 border-b border-border bg-surface-2/60 p-3.5"
              >
                <input
                  type="text"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  placeholder="Machine name"
                  className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm text-fg"
                />
                <div className="grid grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={editSetup}
                    onChange={(e) => setEditSetup(e.target.value)}
                    placeholder="Seat / pad note"
                    className="col-span-2 rounded-xl border border-border bg-surface px-3 py-2 text-xs text-fg"
                  />
                  <input
                    type="number"
                    step="0.5"
                    min="0.5"
                    value={editStep}
                    onChange={(e) => setEditStep(Number(e.target.value))}
                    placeholder="Step"
                    className="rounded-xl border border-border bg-surface px-2 py-2 text-center text-xs text-fg"
                  />
                </div>
                <label className="flex cursor-pointer items-center gap-2 px-1 text-xs text-fg">
                  <input
                    type="checkbox"
                    checked={editUnilateral}
                    onChange={(e) => setEditUnilateral(e.target.checked)}
                    className="h-4 w-4 accent-accent"
                  />
                  <span>Per side (L/R unilateral machine)</span>
                </label>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingCurrentMachine(false)}
                    className="rounded-lg px-3 py-1.5 text-xs text-muted"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="rounded-lg bg-accent px-3 py-1.5 text-xs font-bold text-accent-fg"
                  >
                    Save
                  </button>
                </div>
              </form>
            )}

            <div className="space-y-4 p-4">
              {/* Coach Target Banner */}
              {recommendation && (
                <div
                  className={`rounded-2xl border p-3.5 ${coachTone(recommendation.status)}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold uppercase tracking-wide">
                      Target · Set {nextSetNumber}
                    </span>
                    <span className="font-mono text-sm font-extrabold">
                      {recommendation.targetWeight} {profile.unit} ×{' '}
                      {recommendation.targetMinReps}–
                      {recommendation.targetMaxReps}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-fg/90">
                    {recommendation.reason}
                  </p>
                  {recommendation.safetyNote && (
                    <p className="mt-1 text-xs font-semibold text-fg">
                      ⚠ {recommendation.safetyNote}
                    </p>
                  )}
                </div>
              )}

              {/* Live Rest / Active Set Timer */}
              {isDoingCurrentSet && activeSetState ? (
                <div className="flex items-center justify-between gap-2 rounded-2xl border border-accent/50 bg-accent/15 px-3.5 py-2.5 text-xs">
                  <div className="flex items-center gap-2 font-bold text-accent">
                    <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-accent" />
                    <span>
                      Doing Set {nextSetNumber}
                      {activeSetState.lockedRestSeconds != null
                        ? ` · Rested ${formatDuration(activeSetState.lockedRestSeconds)}`
                        : ''}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-sm font-extrabold text-fg">
                      {formatDuration(setElapsedSec)}
                    </span>
                    <button
                      type="button"
                      onClick={() => setActiveSetState(null)}
                      className="rounded-lg bg-surface/80 px-2 py-1 text-[10px] font-bold text-muted hover:text-fg"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : restStartMs !== null ? (
                <div
                  className={`overflow-hidden rounded-2xl border ${
                    restReady
                      ? 'border-success/50 bg-success/10'
                      : 'border-border bg-surface-2/70'
                  }`}
                >
                  <div className="h-1 w-full bg-surface-2">
                    <div
                      className={`h-full transition-all duration-500 ${
                        restReady ? 'bg-success' : 'bg-accent'
                      }`}
                      style={{ width: `${restPct}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 text-xs">
                    <div className="flex items-center gap-2 font-semibold text-fg">
                      <Timer
                        className={`h-4 w-4 ${
                          restReady ? 'text-success' : 'text-accent'
                        }`}
                      />
                      <span>
                        {restReady
                          ? 'Rest complete'
                          : 'Resting'}
                        {' · '}
                        <span className="font-mono font-extrabold">
                          {formatDuration(restElapsedSec)}
                        </span>
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={handleStartCurrentSet}
                      className="inline-flex h-8 shrink-0 items-center gap-1 rounded-xl bg-accent px-3 text-[11px] font-bold text-accent-fg active:scale-95"
                    >
                      <Play className="h-3 w-3 fill-current" />
                      Start Set {nextSetNumber}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={handleStartCurrentSet}
                    className="inline-flex h-8 items-center gap-1 rounded-xl border border-border bg-surface-2 px-3 text-[11px] font-semibold text-muted hover:text-fg active:scale-95"
                  >
                    <Play className="h-3 w-3 fill-current text-accent" />
                    Start Set {nextSetNumber} timer (optional)
                  </button>
                </div>
              )}

              {/* Sharp pain stop warning */}
              {sharpPainLogged && (
                <div className="flex items-start gap-2 rounded-2xl border border-danger/50 bg-danger/15 p-3 text-xs text-danger">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    <strong>Stop this machine for today.</strong> Move to a
                    pain-free station — LastRep will lower this weight next time.
                  </span>
                </div>
              )}

              {/* Big Clean Weight & Reps Steppers */}
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-2xl border border-border bg-surface-2 p-3">
                  <div className="mb-1.5 flex items-center justify-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-muted">
                    <span>Weight ({profile.unit})</span>
                    {detectedPinInfo?.exId === currentExercise.id &&
                      detectedPinInfo.weight === weight && (
                        <span className="rounded-full bg-accent/15 px-1.5 py-0.5 text-[9px] font-bold text-accent">
                          Pin read
                        </span>
                      )}
                  </div>
                  <div className="flex items-center justify-between gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        setWeight((w) =>
                          Math.max(0, roundToStep(w - step, step)),
                        )
                      }
                      aria-label="Decrease weight"
                      className="flex h-12 w-12 items-center justify-center rounded-xl border border-border bg-surface text-fg active:scale-95"
                    >
                      <Minus className="h-5 w-5" />
                    </button>
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      value={weight}
                      onChange={(e) =>
                        setWeight(Math.max(0, Number(e.target.value)))
                      }
                      className="w-14 bg-transparent text-center font-mono text-xl font-extrabold text-fg focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setWeight((w) => roundToStep(w + step, step))
                      }
                      aria-label="Increase weight"
                      className="flex h-12 w-12 items-center justify-center rounded-xl border border-border bg-surface text-fg active:scale-95"
                    >
                      <Plus className="h-5 w-5" />
                    </button>
                  </div>
                </div>

                <div className="rounded-2xl border border-border bg-surface-2 p-3">
                  <div className="mb-1.5 text-center text-[11px] font-bold uppercase tracking-wider text-muted">
                    Actual Reps
                    {currentMachine.isUnilateral ? ' (L/R)' : ''}
                  </div>
                  <div className="flex items-center justify-between gap-1">
                    <button
                      type="button"
                      onClick={() => setReps((r) => Math.max(1, r - 1))}
                      aria-label="Decrease reps"
                      className="flex h-12 w-12 items-center justify-center rounded-xl border border-border bg-surface text-fg active:scale-95"
                    >
                      <Minus className="h-5 w-5" />
                    </button>
                    <input
                      type="number"
                      min="1"
                      max="50"
                      value={reps}
                      onChange={(e) =>
                        setReps(Math.max(1, Number(e.target.value)))
                      }
                      className="w-12 bg-transparent text-center font-mono text-xl font-extrabold text-fg focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setReps((r) => r + 1)}
                      aria-label="Increase reps"
                      className="flex h-12 w-12 items-center justify-center rounded-xl border border-border bg-surface text-fg active:scale-95"
                    >
                      <Plus className="h-5 w-5" />
                    </button>
                  </div>
                </div>
              </div>

              {/* Compact Effort & Comfort Row */}
              <div className="grid grid-cols-2 gap-2">
                <div className="grid grid-cols-3 gap-1 rounded-xl border border-border bg-surface-2 p-1">
                  {(
                    [
                      { id: 'easy', label: 'Easy' },
                      { id: 'solid', label: 'Solid' },
                      { id: 'near_limit', label: 'Hard' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setEffort(opt.id)}
                      className={`h-8 rounded-lg text-[11px] font-bold ${
                        effort === opt.id
                          ? opt.id === 'near_limit'
                            ? 'bg-warn/25 text-warn'
                            : 'bg-accent text-accent-fg'
                          : 'text-muted'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-3 gap-1 rounded-xl border border-border bg-surface-2 p-1">
                  {(
                    [
                      { id: 'none', label: 'OK' },
                      { id: 'mild', label: 'Tight' },
                      { id: 'sharp', label: 'Pain' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setPainLevel(opt.id)}
                      className={`h-8 rounded-lg text-[11px] font-bold ${
                        painLevel === opt.id
                          ? opt.id === 'sharp'
                            ? 'bg-danger/25 text-danger'
                            : opt.id === 'mild'
                              ? 'bg-warn/25 text-warn'
                              : 'bg-success/20 text-success'
                          : 'text-muted'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {painLevel !== 'none' && (
                <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-warn/30 bg-surface-2/70 p-2">
                  <span className="text-[11px] font-semibold text-muted">
                    Joint:
                  </span>
                  {JOINT_QUICK_LIST.map((j) => (
                    <button
                      key={j}
                      type="button"
                      onClick={() => setPainJoint(j)}
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                        painJoint === j
                          ? 'bg-warn text-slate-950'
                          : 'bg-surface text-muted'
                      }`}
                    >
                      {JOINT_AREA_LABELS[j]}
                    </button>
                  ))}
                </div>
              )}

              {/* Primary Record Set CTA */}
              <button
                type="button"
                onClick={() => handleRecordSet(false)}
                className={`flex h-13 w-full items-center justify-center gap-2 rounded-2xl text-base font-extrabold shadow-md active:scale-[0.98] ${
                  isDoingCurrentSet
                    ? 'bg-success text-slate-950'
                    : 'bg-accent text-accent-fg'
                }`}
              >
                <Check className="h-5 w-5 stroke-[2.6]" />
                {isDoingCurrentSet
                  ? `Finish & Record Set ${nextSetNumber} (${weight} ${profile.unit} × ${reps})`
                  : `Record Set ${nextSetNumber} (${weight} ${profile.unit} × ${reps})`}
              </button>

              {/* Logged Sets on This Machine */}
              {currentExercise.sets.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  {currentExercise.sets.map((s, idx) => (
                    <div
                      key={s.id}
                      className="flex items-center justify-between rounded-xl border border-border/70 bg-surface-2/50 px-3 py-2 text-xs"
                    >
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="font-mono font-bold text-accent">
                          {s.isWarmup ? 'W' : `#${idx + 1}`}
                        </span>
                        <span className="font-mono font-bold text-fg">
                          {s.weight} {profile.unit} × {s.reps}
                        </span>
                        {s.actualRestSeconds != null && (
                          <span className="text-[11px] text-muted">
                            · {formatDuration(s.actualRestSeconds)} rest
                          </span>
                        )}
                        {s.durationSeconds != null && (
                          <span className="text-[11px] text-muted">
                            · {s.durationSeconds}s set
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeleteSet(s.id)}
                        aria-label="Delete set"
                        className="text-muted hover:text-danger"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* Optional Collapsible Form Cues, AI History Advice & Warm-Up */}
              {(currentMachine.formCues.length > 0 ||
                (recommendation?.warmups.length ?? 0) > 0 ||
                (currentMachineHistorySummary?.sessionCount ?? 0) > 0) && (
                <div className="border-t border-border/60 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowDetails((v) => !v)}
                    className="flex w-full items-center justify-between gap-2 text-xs font-semibold text-muted hover:text-fg"
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      <Info className="h-3.5 w-3.5 shrink-0 text-accent" />
                      <span className="shrink-0">
                        Form cues, AI advice &amp; warm-ups
                      </span>
                      {!showDetails && currentExerciseAdvice && (
                        <span className="truncate rounded-full bg-accent/15 px-2 py-0.5 text-[10px] font-bold text-accent">
                          {currentExerciseAdvice.actionCue}
                        </span>
                      )}
                    </span>
                    {showDetails ? (
                      <ChevronUp className="h-4 w-4 shrink-0" />
                    ) : (
                      <ChevronDown className="h-4 w-4 shrink-0" />
                    )}
                  </button>

                  {showDetails && (
                    <div className="mt-2.5 space-y-2.5 text-xs">
                      {/* History-based AI Advice right next to existing Form Cues */}
                      <div className="space-y-1.5 rounded-2xl border border-accent/30 bg-accent/10 p-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1 font-bold text-accent">
                            <Sparkles className="h-3.5 w-3.5" />
                            History-Based AI Advice
                          </span>
                          {hasGeminiKey &&
                            (currentMachineHistorySummary?.sessionCount ?? 0) >
                              0 && (
                              <button
                                type="button"
                                disabled={loadingAdvice}
                                onClick={() =>
                                  fetchAdviceForMachine(
                                    currentMachine,
                                    activeWorkout.workoutDay,
                                    true,
                                  )
                                }
                                className="rounded-lg bg-surface/80 px-2 py-0.5 text-[10px] font-bold text-fg disabled:opacity-60"
                              >
                                {loadingAdvice
                                  ? 'Loading…'
                                  : currentExerciseAdvice
                                    ? 'Refresh'
                                    : 'Get Advice'}
                              </button>
                            )}
                        </div>
                        {currentExerciseAdvice ? (
                          <div>
                            <div className="font-bold text-fg">
                              {currentExerciseAdvice.actionCue}
                            </div>
                            <p className="mt-0.5 text-[11px] text-fg/85">
                              {currentExerciseAdvice.advice}
                            </p>
                          </div>
                        ) : (currentMachineHistorySummary?.sessionCount ??
                            0) === 0 ? (
                          <p className="text-[11px] text-muted">
                            Log your first session here to unlock history-based
                            AI advice.
                          </p>
                        ) : (
                          <p className="text-[11px] text-muted">
                            {loadingAdvice
                              ? 'Checking your past sessions on this machine…'
                              : hasGeminiKey
                                ? 'Tap Get Advice for a concise tip based on your past numbers.'
                                : 'Add a Gemini API key in Settings for history-based AI advice.'}
                          </p>
                        )}
                        {adviceError && (
                          <p className="text-[11px] text-danger">
                            {adviceError}
                          </p>
                        )}
                      </div>

                      {recommendation && recommendation.warmups.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {recommendation.warmups.map((wu, idx) => (
                            <button
                              key={idx}
                              type="button"
                              onClick={() =>
                                handleRecordSet(true, wu.weight, wu.reps)
                              }
                              className="rounded-xl border border-border bg-surface-2 px-2.5 py-1.5 font-semibold text-fg"
                            >
                              + Warm-up {wu.weight} {profile.unit} × {wu.reps}
                            </button>
                          ))}
                        </div>
                      )}
                      {currentMachine.formCues.length > 0 && (
                        <ul className="list-disc space-y-1 pl-5 text-muted">
                          {currentMachine.formCues.map((cue, idx) => (
                            <li key={idx}>{cue}</li>
                          ))}
                        </ul>
                      )}
                      {getStoredGeminiApiKey() && (
                        <button
                          type="button"
                          disabled={refreshingTips}
                          onClick={async () => {
                            setRefreshingTips(true);
                            try {
                              await enrichMachineTipsWithAi(currentMachine);
                            } finally {
                              setRefreshingTips(false);
                            }
                          }}
                          className="inline-flex items-center gap-1 rounded-xl border border-accent/30 bg-accent/10 px-2.5 py-1.5 text-[11px] font-bold text-accent disabled:opacity-60"
                        >
                          <Sparkles className="h-3 w-3" />
                          {refreshingTips ? 'Updating tips…' : 'Refresh AI tips'}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>

          {/* NEXT MACHINE LOOP BUTTON */}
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

          {/* Other Machines This Session (Tap to return / superset) */}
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
                    onClick={() => {
                      setFocusedExerciseId(ex.id);
                      setActiveSetState(null);
                      setShowDetails(false);
                      setEditingCurrentMachine(false);
                    }}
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
