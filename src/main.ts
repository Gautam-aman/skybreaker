import { Game } from './game/game';
import './style.css';

const app = document.getElementById('app')!;
const canvas = document.createElement('canvas');
canvas.id = 'gl';
app.appendChild(canvas);

const game = new Game(canvas);
game.run();

// Expose for debugging / future embeds (harmless in production).
(window as unknown as { __skybreaker?: Game }).__skybreaker = game;
