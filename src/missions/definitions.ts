import type { EnemyKind } from '../systems/threatlock';

export interface WaveSpawn {
  kind: EnemyKind;
  count: number;
  /** seconds after mission start (or after previous wave clears if clearGated) */
  delay: number;
  clearGated?: boolean;
}

export interface MissionDefinition {
  id: string;
  name: string;
  codename: string;
  objectiveText: string;
  briefing: string;
  teaches: string;
  waves: WaveSpawn[];
  civilianZone?: { x: number; y: number; z: number };
  evacShuttles?: number;
  rankThresholds: readonly [number, number, number, number]; // B A S S+
  starDescriptions: [string, string];
  durationTarget: number;
  bossMission?: 'leviathan' | 'sovereign';
  finale?: boolean;
}

export const MISSIONS: MissionDefinition[] = [
  {
    id: 'm1',
    name: 'First Light',
    codename: 'OP-01',
    objectiveText: 'Destroy 30 drones',
    briefing:
      'Dawn over Neon City. The Sovereign’s drone legion is testing our defenses. VANTA — show them the sky belongs to us. Destroy 30 drones.',
    teaches: 'Flight, shooting, boost',
    waves: [
      { kind: 'swarmer', count: 8, delay: 1 },
      { kind: 'swarmer', count: 10, delay: 8, clearGated: true },
      { kind: 'swarmer', count: 12, delay: 8, clearGated: true },
    ],
    rankThresholds: [4000, 9000, 16000, 24000],
    starDescriptions: ['Take no hull damage', 'Finish under 90 seconds'],
    durationTarget: 90,
  },
  {
    id: 'm2',
    name: 'Priority Signal',
    codename: 'OP-02',
    objectiveText: 'Kill 8 Priority Threats',
    briefing:
      'Red brackets mark Priority Threats — enemies about to deal heavy damage. Kill them first: double score, combo tier up, Focus refilled. Kill 8.',
    teaches: 'Threat Lock system',
    waves: [
      { kind: 'gunship', count: 2, delay: 1 },
      { kind: 'swarmer', count: 6, delay: 6, clearGated: true },
      { kind: 'lancer', count: 2, delay: 6, clearGated: true },
      { kind: 'gunship', count: 2, delay: 5, clearGated: true },
      { kind: 'shieldbearer', count: 1, delay: 5, clearGated: true },
      { kind: 'lancer', count: 2, delay: 5, clearGated: true },
      { kind: 'gunship', count: 3, delay: 5, clearGated: true },
    ],
    rankThresholds: [8000, 16000, 26000, 38000],
    starDescriptions: ['Reach combo x4', 'Finish with 80% accuracy'],
    durationTarget: 120,
  },
  {
    id: 'm3',
    name: 'Glass Canyon',
    codename: 'OP-03',
    objectiveText: 'Escort 3 evac shuttles through the canyon',
    briefing:
      'Evac shuttles are threading Glass Canyon, a corridor of shattered towers. Stay close, clear drone packs, and land 3 Focus multi-kills along the way.',
    teaches: 'Focus mode, tight flying',
    waves: [
      { kind: 'swarmer', count: 6, delay: 2 },
      { kind: 'gunship', count: 1, delay: 10 },
      { kind: 'swarmer', count: 8, delay: 12 },
      { kind: 'lancer', count: 2, delay: 14 },
      { kind: 'swarmer', count: 8, delay: 10 },
      { kind: 'gunship', count: 2, delay: 10 },
    ],
    evacShuttles: 3,
    rankThresholds: [9000, 18000, 30000, 44000],
    starDescriptions: ['All shuttles survive', 'Land 3 Focus multi-kills (2+ locks)'],
    durationTarget: 130,
  },
  {
    id: 'm4',
    name: 'Dome Breaker',
    codename: 'OP-04',
    objectiveText: 'Break 5 Shieldbearer domes',
    briefing:
      'Shieldbearers project domes that protect their whole squad. Break the dome, then break them. Five domes — fast and clean.',
    teaches: 'Target priority under pressure',
    waves: [
      { kind: 'shieldbearer', count: 1, delay: 1 },
      { kind: 'gunship', count: 2, delay: 1 },
      { kind: 'swarmer', count: 5, delay: 4 },
      { kind: 'shieldbearer', count: 1, delay: 8, clearGated: true },
      { kind: 'lancer', count: 2, delay: 8, clearGated: true },
      { kind: 'shieldbearer', count: 1, delay: 8, clearGated: true },
      { kind: 'gunship', count: 2, delay: 8, clearGated: true },
      { kind: 'shieldbearer', count: 1, delay: 8, clearGated: true },
      { kind: 'shieldbearer', count: 1, delay: 8, clearGated: true },
      { kind: 'swarmer', count: 8, delay: 8, clearGated: true },
    ],
    rankThresholds: [10000, 20000, 33000, 48000],
    starDescriptions: ['Finish under 100 seconds', 'Take no shield breaks (hull intact)'],
    durationTarget: 110,
  },
  {
    id: 'm5',
    name: 'Leviathan Rising',
    codename: 'OP-05',
    objectiveText: 'Destroy LEVIATHAN’s cores (phases 1–2)',
    briefing:
      'It is waking. A 150-meter machine titan rising from the harbor fires. Strike the glowing cores, survive the sweep beams, thin its escorts.',
    teaches: 'Boss patterns',
    waves: [],
    bossMission: 'leviathan',
    rankThresholds: [12000, 24000, 40000, 60000],
    starDescriptions: ['Score an Ultimate beam kill on a core', 'Finish with no deaths'],
    durationTarget: 150,
  },
  {
    id: 'm6',
    name: 'Siege of Neon City',
    codename: 'OP-06',
    objectiveText: 'Defeat The Sovereign, then LEVIATHAN phase 3',
    briefing:
      'The Sovereign itself takes the field — a duelist in black aurum. Break it, then finish the titan as the city collapses around you. Everything you have learned.',
    teaches: 'Everything',
    waves: [],
    bossMission: 'sovereign',
    finale: true,
    rankThresholds: [18000, 34000, 55000, 80000],
    starDescriptions: ['Earn Rank S or better', 'Destroy all optional cores'],
    durationTarget: 150,
  },
];

export function missionById(id: string): MissionDefinition {
  return MISSIONS.find((m) => m.id === id) ?? MISSIONS[0]!;
}
