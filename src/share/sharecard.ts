import type { MissionResult } from '../missions/objectives';
import type { MissionDefinition } from '../missions/definitions';

export interface ShareCardData {
  mission: MissionDefinition;
  result: MissionResult;
  maxComboTier: number;
  timeSec: number;
  screenshot: HTMLCanvasElement | null;
  gameUrl: string;
}

/** Auto-generated 1200x675 share PNG: mission, rank, score, max combo,
 * best-moment screenshot backdrop, game URL. */
export function buildShareCard(data: ShareCardData): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 1200;
  c.height = 675;
  const g = c.getContext('2d')!;

  // backdrop: screenshot (cover-fit, darkened) or synth gradient city
  if (data.screenshot) {
    const src = data.screenshot;
    const scale = Math.max(1200 / src.width, 675 / src.height);
    const w = src.width * scale;
    const h = src.height * scale;
    g.drawImage(src, (1200 - w) / 2, (675 - h) / 2, w, h);
  } else {
    const grad = g.createLinearGradient(0, 0, 0, 675);
    grad.addColorStop(0, '#071a30');
    grad.addColorStop(0.6, '#0a1026');
    grad.addColorStop(1, '#2b1206');
    g.fillStyle = grad;
    g.fillRect(0, 0, 1200, 675);
  }
  g.fillStyle = 'rgba(4,10,22,0.62)';
  g.fillRect(0, 0, 1200, 675);
  const side = g.createLinearGradient(0, 0, 520, 0);
  side.addColorStop(0, 'rgba(3,8,20,0.88)');
  side.addColorStop(1, 'rgba(3,8,20,0)');
  g.fillStyle = side;
  g.fillRect(0, 0, 560, 675);

  // accent bar with gradient
  const accent = g.createLinearGradient(0, 0, 1200, 0);
  accent.addColorStop(0, '#22d3ee');
  accent.addColorStop(1, '#f59e0b');
  g.fillStyle = accent;
  g.fillRect(0, 0, 1200, 8);

  g.textBaseline = 'top';
  g.fillStyle = '#67e8f9';
  g.font = '700 26px Rajdhani, Arial, sans-serif';
  g.fillText(data.mission.codename + '  //  NEON CITY DEFENSE', 56, 44);

  g.fillStyle = '#f2fbff';
  g.font = '900 74px Orbitron, Arial, sans-serif';
  g.fillText(data.mission.name.toUpperCase(), 52, 86);

  // rank medallion
  const rank = data.result.rank;
  const rankColor = rank === 'S+' || rank === 'S' ? '#f59e0b' : rank === 'A' ? '#22d3ee' : rank === 'B' ? '#7dd3fc' : '#94a3b8';
  g.strokeStyle = rankColor;
  g.lineWidth = 5;
  g.beginPath();
  g.arc(150, 315, 86, 0, Math.PI * 2);
  g.stroke();
  g.fillStyle = 'rgba(6,14,28,0.75)';
  g.beginPath();
  g.arc(150, 315, 80, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = rankColor;
  g.font = '900 72px Orbitron, Arial, sans-serif';
  g.textAlign = 'center';
  g.fillText(rank, 150, 278);
  g.textAlign = 'left';

  const label = (x: number, y: number, text: string) => {
    g.fillStyle = '#7dd3fc';
    g.font = '700 22px Rajdhani, Arial, sans-serif';
    g.fillText(text, x, y);
  };
  const value = (x: number, y: number, text: string) => {
    g.fillStyle = '#ffffff';
    g.font = '900 46px Orbitron, Arial, sans-serif';
    g.fillText(text, x, y);
  };
  label(270, 240, 'SCORE');
  value(270, 268, data.result.score.toLocaleString('en-US'));
  label(270, 340, 'MAX COMBO');
  value(270, 368, ['x1', 'x2', 'x4', 'x8 UNSTOPPABLE'][data.maxComboTier] ?? 'x1');
  label(270, 440, 'MISSION TIME');
  value(270, 468, `${Math.floor(data.timeSec / 60)}:${String(Math.floor(data.timeSec % 60)).padStart(2, '0')}`);

  // stars row
  g.font = '900 40px Orbitron, Arial, sans-serif';
  for (let i = 0; i < 3; i++) {
    g.fillStyle = i < data.result.stars ? '#fbbf24' : 'rgba(148,163,184,0.4)';
    g.fillText('★', 56 + i * 52, 150);
  }

  g.fillStyle = '#e8f6ff';
  g.font = '700 30px Rajdhani, Arial, sans-serif';
  g.fillText('SKYBREAKER', 56, 600);
  g.fillStyle = '#67e8f9';
  g.font = '600 24px Rajdhani, Arial, sans-serif';
  g.fillText(data.gameUrl.replace(/^https?:\/\//, ''), 56, 632);

  return c;
}

export async function copyShareCard(canvas: HTMLCanvasElement): Promise<boolean> {
  try {
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
    if (!blob) return false;
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    return true;
  } catch {
    return false;
  }
}

export function downloadShareCard(canvas: HTMLCanvasElement, filename: string): void {
  const a = document.createElement('a');
  a.href = canvas.toDataURL('image/png');
  a.download = filename;
  a.click();
}

export function xIntentUrl(text: string, url: string): string {
  return `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`;
}
