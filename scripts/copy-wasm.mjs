// Copies the MediaPipe WASM runtime into public/ so it is served from the same
// origin and always matches the pinned @mediapipe/tasks-vision version.
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm');
const dst = join(root, 'public', 'mediapipe-wasm');
if (!existsSync(src)) {
  console.error('MediaPipe wasm not found; run npm install first.');
  process.exit(1);
}
mkdirSync(dst, { recursive: true });
cpSync(src, dst, { recursive: true });
console.log('Copied MediaPipe wasm to public/mediapipe-wasm');
