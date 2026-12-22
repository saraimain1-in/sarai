import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(__dirname, "../assets/sounds");
mkdirSync(outDir, { recursive: true });

const SAMPLE_RATE = 22050;

/**
 * Writes a mono 16-bit PCM RIFF/WAVE file from normalized samples in [-1, 1].
 */
function writeWav(filePath, samples) {
  const numSamples = samples.length;
  const dataSize = numSamples * 2;
  const buffer = Buffer.alloc(44 + dataSize);

  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16); // PCM chunk size
  buffer.writeUInt16LE(1, 20); // PCM format
  buffer.writeUInt16LE(1, 22); // Mono
  buffer.writeUInt32LE(SAMPLE_RATE, 24);
  buffer.writeUInt32LE(SAMPLE_RATE * 2, 28); // Byte rate
  buffer.writeUInt16LE(2, 32); // Block align
  buffer.writeUInt16LE(16, 34); // Bits per sample
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataSize, 40);

  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    buffer.writeInt16LE(Math.round(clamped * 32767), 44 + i * 2);
  }

  writeFileSync(filePath, buffer);
}

/**
 * Synthesizes a bright ascending C6-E6-G6 double hospitality bell chime (~2.0s seamless loop).
 */
function buildOrdersUrgentChime() {
  const durationSec = 2.0;
  const total = Math.floor(SAMPLE_RATE * durationSec);
  const samples = new Float32Array(total);

  const notes = [
    { start: 0.0, dur: 0.24, freq: 1046.5 }, // C6
    { start: 0.22, dur: 0.24, freq: 1318.51 }, // E6
    { start: 0.44, dur: 0.34, freq: 1567.98 }, // G6
    { start: 0.96, dur: 0.24, freq: 1046.5 }, // C6
    { start: 1.18, dur: 0.24, freq: 1318.51 }, // E6
    { start: 1.4, dur: 0.42, freq: 1567.98 }, // G6
  ];

  for (const note of notes) {
    const s0 = Math.floor(note.start * SAMPLE_RATE);
    const len = Math.floor(note.dur * SAMPLE_RATE);
    for (let i = 0; i < len && s0 + i < total; i++) {
      const t = i / SAMPLE_RATE;
      const attack = Math.min(1, t / 0.008);
      const decay = Math.exp(-t * 5.2);
      const env = attack * decay;
      const fundamental = Math.sin(2 * Math.PI * note.freq * t);
      const overtone = 0.28 * Math.sin(2 * Math.PI * note.freq * 2 * t);
      const sparkle = 0.12 * Math.sin(2 * Math.PI * note.freq * 3 * t);
      samples[s0 + i] += env * 0.58 * (fundamental + overtone + sparkle);
    }
  }

  return samples;
}

/**
 * Synthesizes an urgent 880Hz / 660Hz alternating security tripwire tone (~1.8s seamless loop).
 */
function buildOwnerTripwireChime() {
  const durationSec = 1.8;
  const total = Math.floor(SAMPLE_RATE * durationSec);
  const samples = new Float32Array(total);

  const pulses = [
    { start: 0.0, dur: 0.22, freq: 880.0 },
    { start: 0.26, dur: 0.22, freq: 660.0 },
    { start: 0.52, dur: 0.22, freq: 880.0 },
    { start: 0.78, dur: 0.22, freq: 660.0 },
    { start: 1.04, dur: 0.28, freq: 987.77 }, // B5 accent
  ];

  for (const pulse of pulses) {
    const s0 = Math.floor(pulse.start * SAMPLE_RATE);
    const len = Math.floor(pulse.dur * SAMPLE_RATE);
    for (let i = 0; i < len && s0 + i < total; i++) {
      const t = i / SAMPLE_RATE;
      const fadeIn = Math.min(1, t / 0.01);
      const fadeOut = Math.min(1, (pulse.dur - t) / 0.02);
      const env = Math.max(0, fadeIn * fadeOut);
      // Slight harmonic grit so it cuts through noisy hotel corridors
      const tone =
        0.72 * Math.sin(2 * Math.PI * pulse.freq * t) +
        0.22 * Math.sin(2 * Math.PI * pulse.freq * 2 * t) +
        0.1 * Math.sin(2 * Math.PI * pulse.freq * 3 * t);
      samples[s0 + i] += env * 0.62 * tone;
    }
  }

  return samples;
}

const ordersPath = path.join(outDir, "orders_urgent_chime.wav");
const tripwirePath = path.join(outDir, "owner_tripwire_chime.wav");

writeWav(ordersPath, buildOrdersUrgentChime());
writeWav(tripwirePath, buildOwnerTripwireChime());

console.log(`Generated alarm chimes in ${outDir}`);
