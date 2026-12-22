import { X } from 'lucide-react';
import type { Machine } from '../../types/models';

interface ManualMachinePickerProps {
  pendingPhotoThumb: string | null;
  pendingAiImage: string | null;
  identifyError: string;
  hasGeminiKey: boolean;
  activeMachines: Machine[];
  manualMachineName: string;
  onChangeName: (value: string) => void;
  onSubmit: (e: React.FormEvent) => void;
  onPickMachine: (machine: Machine) => void;
  onRetryAi: () => void;
  onClose: () => void;
  onOpenSettings: () => void;
}

export function ManualMachinePicker({
  pendingPhotoThumb,
  pendingAiImage,
  identifyError,
  hasGeminiKey,
  activeMachines,
  manualMachineName,
  onChangeName,
  onSubmit,
  onPickMachine,
  onRetryAi,
  onClose,
  onOpenSettings,
}: ManualMachinePickerProps) {
  return (
    <form
      onSubmit={onSubmit}
      className="space-y-3 rounded-3xl border border-border bg-surface p-4 shadow-lg"
    >
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-bold text-fg">Identify Machine</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close manual picker"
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
                onClick={onRetryAi}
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

      {!hasGeminiKey && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-surface-2/70 px-3 py-2 text-[11px] text-muted">
          <span>
            Add a free Gemini key in Settings for automatic photo recognition.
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
                onClick={() => onPickMachine(m)}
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
          onChange={(e) => onChangeName(e.target.value)}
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
  );
}
