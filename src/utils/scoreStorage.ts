import { ScoreData } from '../types/music';

const USER_SCORES_KEY = 'lumina-klavier-user-scores-v1';
const CURRENT_SCORE_KEY = 'lumina-klavier-current-score-v1';
const MAX_SAVED_SCORES = 18;

export function loadSavedUserScores(): ScoreData[] {
  try {
    const raw = localStorage.getItem(USER_SCORES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (s): s is ScoreData =>
        Boolean(s && typeof s.id === 'string' && typeof s.title === 'string' && Array.isArray(s.notes))
    );
  } catch {
    return [];
  }
}

export function saveUserScores(userScores: ScoreData[]): void {
  const list = userScores.slice(0, MAX_SAVED_SCORES);
  // If localStorage hits quota, gracefully trim oldest imported scores until it fits
  for (let count = list.length; count >= 0; count--) {
    try {
      localStorage.setItem(USER_SCORES_KEY, JSON.stringify(list.slice(0, count)));
      return;
    } catch {
      // Retry with fewer saved scores
    }
  }
}

export function loadLastScoreId(): string | null {
  try {
    return localStorage.getItem(CURRENT_SCORE_KEY);
  } catch {
    return null;
  }
}

export function saveLastScoreId(id: string): void {
  try {
    localStorage.setItem(CURRENT_SCORE_KEY, id);
  } catch {
    // Ignore storage quota errors
  }
}
