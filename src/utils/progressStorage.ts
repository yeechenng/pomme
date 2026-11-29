import { MeasureMastery, PracticeProgress } from '../types/music';

const STORAGE_KEY = 'lumina-klavier-progress-v1';

export function getTodayKey(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function loadProgress(): PracticeProgress {
  const today = getTodayKey();
  const fallback: PracticeProgress = {
    dailyMinutes: 0,
    lastPracticeDate: today,
    weeklyDays: [today],
    readTheoryIds: [],
    masteryByScore: {},
  };

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as PracticeProgress;
    if (parsed.lastPracticeDate !== today) {
      return {
        ...parsed,
        dailyMinutes: 0,
        lastPracticeDate: today,
        weeklyDays: Array.from(new Set([...(parsed.weeklyDays || []), today])).slice(-7),
      };
    }
    return parsed;
  } catch {
    return fallback;
  }
}

export function saveProgress(progress: PracticeProgress): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(progress));
  } catch {
    // Ignore storage quota errors
  }
}

export function updateMeasureMastery(
  progress: PracticeProgress,
  scoreId: string,
  measureIndex: number,
  hit: boolean,
  isPerfect: boolean
): PracticeProgress {
  const scoreMap = { ...(progress.masteryByScore[scoreId] || {}) };
  const prev: MeasureMastery = scoreMap[measureIndex] || {
    attempts: 0,
    hits: 0,
    perfects: 0,
    bestAccuracy: 0,
    status: 'unplayed',
  };

  const attempts = prev.attempts + 1;
  const hits = prev.hits + (hit ? 1 : 0);
  const perfects = prev.perfects + (isPerfect ? 1 : 0);
  const accuracy = Math.round((hits / Math.max(1, attempts)) * 100);
  const bestAccuracy = Math.max(prev.bestAccuracy, accuracy);

  let status: MeasureMastery['status'] = 'practicing';
  if (hits >= 4 && accuracy >= 92) {
    status = 'gold';
  } else if (hits >= 2 && accuracy >= 75) {
    status = 'silver';
  }

  scoreMap[measureIndex] = {
    attempts,
    hits,
    perfects,
    bestAccuracy,
    status,
  };

  return {
    ...progress,
    masteryByScore: {
      ...progress.masteryByScore,
      [scoreId]: scoreMap,
    },
  };
}
