export type QualitySetting = 'auto' | 'low' | 'medium' | 'high' | 'ultra';

export interface Settings {
  quality: QualitySetting;
  difficulty: 'normal' | 'hard';
  sensitivity: number; // 0.4 - 2.0
  invertY: boolean;
  volumeMaster: number; // 0 - 1
  volumeMusic: number;
  volumeSfx: number;
  reduceMotion: boolean;
  colorblindThreats: boolean; // blue instead of red for threats
  muted: boolean;
}

export interface LeaderboardEntry {
  name: string;
  score: number;
  date: string; // ISO
}

export interface SaveData {
  version: 1;
  stars: Record<string, number>; // missionId -> 0..3
  bestRank: Record<string, string>; // missionId -> rank
  bestScore: Record<string, number>;
  totalScore: number;
  highestCombo: number;
  unlockedHard: boolean;
  missionsCompleted: number;
  endlessUnlocked: boolean;
  skin: number; // suit color index
  tracerColor: number;
  settings: Settings;
  leaderboard: LeaderboardEntry[];
  dailyBest: number;
  seenTutorial: boolean;
}

export const SAVE_KEY = 'skybreaker-save-v1';

export function defaultSettings(): Settings {
  return {
    quality: 'auto',
    difficulty: 'normal',
    sensitivity: 1,
    invertY: false,
    volumeMaster: 0.9,
    volumeMusic: 0.75,
    volumeSfx: 1,
    reduceMotion: false,
    colorblindThreats: false,
    muted: false,
  };
}

export function defaultSave(): SaveData {
  return {
    version: 1,
    stars: {},
    bestRank: {},
    bestScore: {},
    totalScore: 0,
    highestCombo: 0,
    unlockedHard: false,
    missionsCompleted: 0,
    endlessUnlocked: false,
    skin: 0,
    tracerColor: 0,
    settings: defaultSettings(),
    leaderboard: [],
    dailyBest: 0,
    seenTutorial: false,
  };
}

/** Migrate any older/partial save shape to the current version. Pure + tested. */
export function migrateSave(raw: unknown): SaveData {
  const base = defaultSave();
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Partial<SaveData> & { settings?: Partial<Settings> };
  const settings: Settings = { ...base.settings, ...(r.settings ?? {}) };
  let leaderboard: LeaderboardEntry[] = [];
  if (Array.isArray(r.leaderboard)) {
    leaderboard = r.leaderboard
      .filter(
        (e): e is LeaderboardEntry =>
          !!e && typeof e === 'object' && typeof (e as LeaderboardEntry).score === 'number',
      )
      .map((e) => ({
        name: String(e.name ?? 'VANTA').slice(0, 16),
        score: Math.max(0, Math.floor(e.score)),
        date: String(e.date ?? new Date().toISOString()),
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 10);
  }
  return {
    version: 1,
    stars: r.stars && typeof r.stars === 'object' ? { ...r.stars } : {},
    bestRank: r.bestRank && typeof r.bestRank === 'object' ? { ...r.bestRank } : {},
    bestScore: r.bestScore && typeof r.bestScore === 'object' ? { ...r.bestScore } : {},
    totalScore: Math.max(0, Math.floor(r.totalScore ?? 0)),
    highestCombo: Math.max(0, Math.floor(r.highestCombo ?? 0)),
    unlockedHard: !!r.unlockedHard,
    missionsCompleted: Math.max(0, Math.floor(r.missionsCompleted ?? 0)),
    endlessUnlocked: !!r.endlessUnlocked,
    skin: clampInt(r.skin, 0, 4),
    tracerColor: clampInt(r.tracerColor, 0, 5),
    settings,
    leaderboard,
    dailyBest: Math.max(0, Math.floor(r.dailyBest ?? 0)),
    seenTutorial: !!r.seenTutorial,
  };
}

function clampInt(v: unknown, min: number, max: number): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? Math.floor(v) : min;
  return Math.min(max, Math.max(min, n));
}

export class SaveSystem {
  data: SaveData;

  constructor() {
    this.data = this.load();
  }

  load(): SaveData {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return defaultSave();
      return migrateSave(JSON.parse(raw) as unknown);
    } catch {
      return defaultSave();
    }
  }

  persist(): void {
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(this.data));
    } catch {
      /* storage unavailable (private mode) — game still runs */
    }
  }

  addLeaderboard(name: string, score: number): LeaderboardEntry[] {
    this.data.leaderboard.push({
      name: name.slice(0, 16) || 'VANTA',
      score: Math.max(0, Math.floor(score)),
      date: new Date().toISOString(),
    });
    this.data.leaderboard.sort((a, b) => b.score - a.score);
    this.data.leaderboard = this.data.leaderboard.slice(0, 10);
    this.persist();
    return this.data.leaderboard;
  }

  reset(): void {
    this.data = defaultSave();
    this.persist();
  }
}
