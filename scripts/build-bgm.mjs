/**
 * Tạo file nhạc nền ambient lo-fi nhẹ nhàng, ấm áp dài 60 giây (100% nguyên bản,
 * không bao giờ dính bản quyền Facebook Reels) lưu tại assets/bgm-ambient.mp3.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import ffmpegPath from 'ffmpeg-static';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const FFMPEG_PATH =
  process.env.FFMPEG_BIN ||
  (process.platform === 'linux' && fs.existsSync('/usr/bin/ffmpeg') ? '/usr/bin/ffmpeg' : ffmpegPath);

const SAMPLE_RATE = 44100;
const DURATION_SEC = 60;
const TOTAL_SAMPLES = SAMPLE_RATE * DURATION_SEC;

// Hợp âm chill hiện đại (Am7 -> Fmaj7 -> Cmaj7 -> G6), đổi mỗi 4 giây
const CHORDS = [
  [220.0, 261.63, 329.63, 392.0],   // Am7
  [174.61, 220.0, 261.63, 329.63],  // Fmaj7
  [130.81, 196.0, 246.94, 329.63],  // Cmaj7
  [196.0, 246.94, 293.66, 329.63],  // G6
];

// Ghi file WAV stereo 16-bit PCM
function writeWavStereo(filePath, leftFloat, rightFloat) {
  const numSamples = leftFloat.length;
  const dataSize = numSamples * 4;
  const buffer = Buffer.alloc(44 + dataSize);

  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(2, 22); // Stereo
  buffer.writeUInt32LE(SAMPLE_RATE, 24);
  buffer.writeUInt32LE(SAMPLE_RATE * 4, 28);
  buffer.writeUInt16LE(4, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const l = Math.max(-1, Math.min(1, leftFloat[i]));
    const r = Math.max(-1, Math.min(1, rightFloat[i]));
    buffer.writeInt16LE(Math.round(l * 32767), offset);
    buffer.writeInt16LE(Math.round(r * 32767), offset + 2);
    offset += 4;
  }

  fs.writeFileSync(filePath, buffer);
}

function main() {
  const assetsDir = path.join(ROOT_DIR, 'assets');
  fs.mkdirSync(assetsDir, { recursive: true });

  const left = new Float32Array(TOTAL_SAMPLES);
  const right = new Float32Array(TOTAL_SAMPLES);
  const chordLen = 4.0;
  const beatLen = 0.5; // 120 BPM nhẹ nhàng

  for (let i = 0; i < TOTAL_SAMPLES; i++) {
    const t = i / SAMPLE_RATE;
    const chordIdx = Math.floor(t / chordLen) % CHORDS.length;
    const chord = CHORDS[chordIdx];
    const localT = t % chordLen;

    // Fade mềm khi chuyển hợp âm để không bị khấc
    const env = Math.min(1, localT / 0.35) * Math.min(1, (chordLen - localT) / 0.35);

    // Pad hợp âm ấm áp (sine + harmonic nhẹ với độ lệch stereo)
    let padL = 0;
    let padR = 0;
    for (let n = 0; n < chord.length; n++) {
      const f = chord[n];
      padL += Math.sin(2 * Math.PI * f * t) * 0.14 + Math.sin(2 * Math.PI * f * 2 * t) * 0.025;
      padR += Math.sin(2 * Math.PI * (f * 1.002) * t + 0.3) * 0.14 + Math.sin(2 * Math.PI * f * 2 * t) * 0.025;
    }

    // Giai điệu pluck nhẹ nhàng trên mỗi nhịp 0.5s tạo năng lượng tích cực
    const beatT = t % beatLen;
    const step = Math.floor(t / beatLen) % 8;
    const arpFreq = chord[step % chord.length] * 2;
    const pluckEnv = Math.exp(-beatT * 9.5);
    const pluck = Math.sin(2 * Math.PI * arpFreq * t) * pluckEnv * 0.11;

    // Nhịp sub-kick cực êm ở phách 1 và 3
    const barT = t % 1.0;
    const kickEnv = Math.exp(-barT * 18);
    const kickFreq = 55 + 45 * Math.exp(-barT * 30);
    const kick = Math.sin(2 * Math.PI * kickFreq * barT) * kickEnv * 0.14;

    // Fade-in đầu bài & fade-out cuối bài để loop mượt
    const loopEnv = Math.min(1, t / 1.0) * Math.min(1, (DURATION_SEC - t) / 1.0);

    left[i] = (padL * env + pluck * 0.9 + kick) * loopEnv * 0.85;
    right[i] = (padR * env + pluck * 1.1 + kick) * loopEnv * 0.85;
  }

  const wavPath = path.join(assetsDir, 'bgm-ambient.wav');
  const mp3Path = path.join(assetsDir, 'bgm-ambient.mp3');
  writeWavStereo(wavPath, left, right);

  execFileSync(
    FFMPEG_PATH,
    ['-y', '-i', wavPath, '-c:a', 'libmp3lame', '-b:a', '128k', mp3Path],
    { stdio: 'pipe' }
  );
  fs.unlinkSync(wavPath);
  const sizeKb = (fs.statSync(mp3Path).size / 1024).toFixed(1);
  console.log(`✅ Đã tạo nhạc nền không bản quyền: ${mp3Path} (${sizeKb} KB)`);
}

main();
