/**
 * Rolling client-side diagnostic log store (localStorage).
 * Helps debug real-world gym photo scans, network timeouts, and API fallbacks
 * without ever storing API keys or full image payloads.
 */

export type DiagnosticLevel = 'info' | 'warn' | 'error';

export interface DiagnosticEntry {
  id: string;
  ts: string;
  category: 'vision' | 'workout' | 'sync' | 'app';
  level: DiagnosticLevel;
  message: string;
  details?: Record<string, string | number | boolean | null | undefined>;
}

const LOG_STORAGE_KEY = 'lastrep_diagnostic_logs';
const MAX_ENTRIES = 60;

export function getDiagnosticLogs(): DiagnosticEntry[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(LOG_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as DiagnosticEntry[]) : [];
  } catch {
    return [];
  }
}

export function logDiagnostic(
  category: DiagnosticEntry['category'],
  level: DiagnosticLevel,
  message: string,
  details?: DiagnosticEntry['details'],
): DiagnosticEntry {
  const entry: DiagnosticEntry = {
    id: `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    ts: new Date().toISOString(),
    category,
    level,
    message,
    details,
  };

  if (typeof localStorage !== 'undefined') {
    try {
      const existing = getDiagnosticLogs();
      const next = [entry, ...existing].slice(0, MAX_ENTRIES);
      localStorage.setItem(LOG_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors for diagnostic logs
    }
  }
  return entry;
}

export function clearDiagnosticLogs(): void {
  if (typeof localStorage === 'undefined') return;
  localStorage.removeItem(LOG_STORAGE_KEY);
}

export function formatDiagnosticReport(): string {
  const logs = getDiagnosticLogs();
  const ua =
    typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown';
  const online =
    typeof navigator !== 'undefined' ? String(navigator.onLine) : 'unknown';

  const buildId =
    typeof __APP_BUILD_ID__ !== 'undefined' ? __APP_BUILD_ID__ : 'dev';

  const header = [
    'LastRep Diagnostic Report',
    `Build: ${buildId}`,
    `Generated: ${new Date().toISOString()}`,
    `Online: ${online}`,
    `User-Agent: ${ua}`,
    `Entries: ${logs.length}`,
    '---',
  ];

  const lines = logs.map((e) => {
    const extra = e.details
      ? ` | ${Object.entries(e.details)
          .filter(([, v]) => v !== undefined)
          .map(([k, v]) => `${k}=${String(v)}`)
          .join(', ')}`
      : '';
    return `[${e.ts}] [${e.level.toUpperCase()}] [${e.category}] ${e.message}${extra}`;
  });

  return [...header, ...lines].join('\n');
}
