// Puts the site and the RNNoise files into dist/, which is what Render serves.
import { cpSync, mkdirSync, rmSync } from 'node:fs';

const lib = 'node_modules/@sapphi-red/web-noise-suppressor/dist/';
rmSync('dist', { recursive: true, force: true });
mkdirSync('dist/vendor/noise', { recursive: true });

// Add any other files your site uses (images, favicon) to this list.
for (const f of ['index.html', 'noise-suppression.js']) cpSync(f, 'dist/' + f);

for (const [from, to] of [
  ['index.js', 'index.js'],
  ['rnnoise/workletProcessor.js', 'rnnoiseWorklet.js'],
  ['rnnoise.wasm', 'rnnoise.wasm'],
  ['rnnoise_simd.wasm', 'rnnoise_simd.wasm'],
]) cpSync(lib + from, 'dist/vendor/noise/' + to);
