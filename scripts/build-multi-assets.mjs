/**
 * Tạo tài nguyên cho 2 kênh mới (100% nguyên bản, không bản quyền):
 *  - Nhạc nền thiền êm dịu: assets/bgm-zen.mp3 (cho kênh Phật giáo)
 *  - Nhạc nền phân tích thời sự: assets/bgm-debate.mp3 (cho kênh Luật & Tranh luận)
 *  - Bộ Avatar (1024x1024) & Ảnh bìa (1640x924) chuẩn dấu tiếng Việt cho cả 2 Page
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import ffmpegPath from 'ffmpeg-static';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const SAMPLE_RATE = 44100;
const DURATION_SEC = 60;
const TOTAL_SAMPLES = SAMPLE_RATE * DURATION_SEC;

function resolveFont() {
  for (const f of ['C:/Windows/Fonts/segoeuib.ttf', 'C:/Windows/Fonts/arialbd.ttf']) {
    if (fs.existsSync(f)) return f;
  }
  throw new Error('Không tìm thấy font tiếng Việt trên Windows.');
}

function escPath(p) {
  return p.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

function writeWavStereo(filePath, leftFloat, rightFloat) {
  const numSamples = leftFloat.length;
  const dataSize = numSamples * 4;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(2, 22);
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

// 1. Nhạc thiền ngũ cung ấm áp + tiếng chuông nhẹ mỗi 6 giây (bgm-zen.mp3)
function buildZenBgm(assetsDir) {
  const left = new Float32Array(TOTAL_SAMPLES);
  const right = new Float32Array(TOTAL_SAMPLES);
  const pentatonic = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25]; // C D E G A C5
  const drones = [130.81, 196.0, 261.63]; // C3 G3 C4

  for (let i = 0; i < TOTAL_SAMPLES; i++) {
    const t = i / SAMPLE_RATE;
    const loopEnv = Math.min(1, t / 1.5) * Math.min(1, (DURATION_SEC - t) / 1.5);

    // Nền thiền sâu lắng (drone mượt)
    let padL = 0;
    let padR = 0;
    const breath = 0.75 + 0.25 * Math.sin(2 * Math.PI * 0.12 * t);
    for (const f of drones) {
      padL += Math.sin(2 * Math.PI * f * t) * 0.14;
      padR += Math.sin(2 * Math.PI * (f * 1.0015) * t + 0.4) * 0.14;
    }

    // Giai điệu chuông/đàn tranh ngũ cung êm nhẹ mỗi 3 giây
    const notePeriod = 3.0;
    const noteIdx = Math.floor(t / notePeriod) % pentatonic.length;
    const nt = t % notePeriod;
    const nf = pentatonic[noteIdx];
    const chimeEnv = Math.exp(-nt * 1.6) * Math.min(1, nt / 0.04);
    const chime = (Math.sin(2 * Math.PI * nf * t) * 0.22 + Math.sin(2 * Math.PI * nf * 2.0 * t) * 0.05) * chimeEnv;

    // Tiếng chuông bát (singing bowl) mỗi 6 giây
    const bowlT = t % 6.0;
    const bowlEnv = Math.exp(-bowlT * 0.65) * Math.min(1, bowlT / 0.08);
    const bowl = Math.sin(2 * Math.PI * 392.0 * t) * bowlEnv * 0.12;

    left[i] = (padL * breath + chime * 0.9 + bowl) * loopEnv * 0.85;
    right[i] = (padR * breath + chime * 1.1 + bowl) * loopEnv * 0.85;
  }

  const wav = path.join(assetsDir, 'bgm-zen.wav');
  const mp3 = path.join(assetsDir, 'bgm-zen.mp3');
  writeWavStereo(wav, left, right);
  execFileSync(ffmpegPath, ['-y', '-i', wav, '-c:a', 'libmp3lame', '-b:a', '128k', mp3], { stdio: 'pipe' });
  fs.unlinkSync(wav);
  console.log('✅ Đã tạo nhạc thiền:', mp3);
}

// 2. Nhạc nền thời sự / tranh luận hiện đại, dứt khoát (bgm-debate.mp3)
function buildDebateBgm(assetsDir) {
  const left = new Float32Array(TOTAL_SAMPLES);
  const right = new Float32Array(TOTAL_SAMPLES);
  const bassNotes = [110.0, 98.0, 87.31, 98.0]; // A2 -> G2 -> F2 -> G2 (căng nhẹ, cuốn hút)
  const midChords = [
    [220.0, 261.63, 329.63],
    [196.0, 246.94, 293.66],
    [174.61, 220.0, 261.63],
    [196.0, 246.94, 329.63],
  ];

  for (let i = 0; i < TOTAL_SAMPLES; i++) {
    const t = i / SAMPLE_RATE;
    const loopEnv = Math.min(1, t / 0.8) * Math.min(1, (DURATION_SEC - t) / 1.0);
    const barIdx = Math.floor(t / 4.0) % bassNotes.length;
    const bassF = bassNotes[barIdx];
    const chord = midChords[barIdx];

    // Nhịp pulse hiện đại 120 BPM (mỗi 0.25s)
    const pulseT = t % 0.25;
    const pulseEnv = Math.exp(-pulseT * 14);
    const bassPulse = Math.sin(2 * Math.PI * bassF * t) * (0.14 + 0.10 * pulseEnv);

    let padL = 0;
    let padR = 0;
    for (const f of chord) {
      padL += Math.sin(2 * Math.PI * f * t) * 0.08;
      padR += Math.sin(2 * Math.PI * (f * 1.002) * t + 0.2) * 0.08;
    }

    // Nhịp tick thời sự nhẹ ở mỗi 0.5s
    const tickT = t % 0.5;
    const tickEnv = Math.exp(-tickT * 35);
    const tick = Math.sin(2 * Math.PI * 880 * t) * tickEnv * 0.06;

    left[i] = (bassPulse + padL + tick * 0.8) * loopEnv * 0.85;
    right[i] = (bassPulse + padR + tick * 1.2) * loopEnv * 0.85;
  }

  const wav = path.join(assetsDir, 'bgm-debate.wav');
  const mp3 = path.join(assetsDir, 'bgm-debate.mp3');
  writeWavStereo(wav, left, right);
  execFileSync(ffmpegPath, ['-y', '-i', wav, '-c:a', 'libmp3lame', '-b:a', '128k', mp3], { stdio: 'pipe' });
  fs.unlinkSync(wav);
  console.log('✅ Đã tạo nhạc tranh luận:', mp3);
}

// 3. Tạo bộ Avatar (1024x1024) và Cover (1640x924) cho từng Page
function buildBrandPair({ outDir, font, prefix, bgHex, innerHex, accent1, accent2, avatarLine1, avatarLine2, coverTitle, coverSub }) {
  const t1 = path.join(outDir, `_${prefix}_1.txt`);
  const t2 = path.join(outDir, `_${prefix}_2.txt`);
  const t3 = path.join(outDir, `_${prefix}_3.txt`);
  const t4 = path.join(outDir, `_${prefix}_4.txt`);
  fs.writeFileSync(t1, avatarLine1, 'utf8');
  fs.writeFileSync(t2, avatarLine2, 'utf8');
  fs.writeFileSync(t3, coverTitle, 'utf8');
  fs.writeFileSync(t4, coverSub, 'utf8');

  const avatarPath = path.join(outDir, `avatar-${prefix}.png`);
  const coverPath = path.join(outDir, `cover-${prefix}.png`);

  const avatarFilter = [
    `drawbox=x=0:y=0:w=1024:h=1024:color=${bgHex}:t=fill`,
    `drawbox=x=80:y=80:w=864:h=864:color=${innerHex}:t=fill`,
    `drawbox=x=80:y=80:w=864:h=14:color=${accent1}:t=fill`,
    `drawbox=x=80:y=930:w=864:h=14:color=${accent2}:t=fill`,
    `drawbox=x=212:y=515:w=600:h=10:color=${accent1}:t=fill`,
    `drawtext=fontfile='${font}':textfile='${escPath(t1)}':fontcolor=white:fontsize=140:x=(w-text_w)/2:y=315`,
    `drawtext=fontfile='${font}':textfile='${escPath(t2)}':fontcolor=${accent2}:fontsize=96:x=(w-text_w)/2:y=585`,
  ].join(',');

  execFileSync(
    ffmpegPath,
    ['-y', '-f', 'lavfi', '-i', `color=c=${bgHex}:s=1024x1024:d=1`, '-vf', avatarFilter, '-frames:v', '1', avatarPath],
    { stdio: 'pipe' }
  );

  const coverFilter = [
    `drawbox=x=0:y=0:w=1640:h=924:color=${bgHex}:t=fill`,
    `drawbox=x=0:y=0:w=1640:h=18:color=${accent1}:t=fill`,
    `drawbox=x=0:y=906:w=1640:h=18:color=${accent2}:t=fill`,
    `drawbox=x=110:y=190:w=1420:h=544:color=${innerHex}@0.96:t=fill`,
    `drawbox=x=470:y=468:w=700:h=8:color=${accent2}:t=fill`,
    `drawtext=fontfile='${font}':textfile='${escPath(t3)}':fontcolor=white:fontsize=88:x=(w-text_w)/2:y=320`,
    `drawtext=fontfile='${font}':textfile='${escPath(t4)}':fontcolor=${accent1}:fontsize=38:x=(w-text_w)/2:y=530`,
  ].join(',');

  execFileSync(
    ffmpegPath,
    ['-y', '-f', 'lavfi', '-i', `color=c=${bgHex}:s=1640x924:d=1`, '-vf', coverFilter, '-frames:v', '1', coverPath],
    { stdio: 'pipe' }
  );

  for (const f of [t1, t2, t3, t4]) fs.unlinkSync(f);
  console.log(`✅ Đã tạo bộ nhận diện [${prefix}]:`, avatarPath, '|', coverPath);
}

function main() {
  const assetsDir = path.join(ROOT_DIR, 'assets');
  const brandDir = path.join(assetsDir, 'branding');
  fs.mkdirSync(brandDir, { recursive: true });
  const font = escPath(resolveFont());

  buildZenBgm(assetsDir);
  buildDebateBgm(assetsDir);

  // Bộ nhận diện Phật giáo (nâu trầm thanh tịnh + vàng sen ấm áp)
  buildBrandPair({
    outDir: brandDir,
    font,
    prefix: 'phat-giao',
    bgHex: '0x1C140D',
    innerHex: '0x2C1F14',
    accent1: '0xF59E0B',
    accent2: '0xFDE68A',
    avatarLine1: 'TĨNH TÂM',
    avatarLine2: 'LỜI PHẬT DẠY',
    coverTitle: 'TĨNH TÂM – LỜI PHẬT DẠY MỖI NGÀY',
    coverSub: 'Triết lý nhân quả • Buông bỏ bình an • 08:00 & 19:00 hằng ngày',
  });

  // Bộ nhận diện Luật & Đời Sống (xanh đen nghiêm trang + đỏ đô/vàng đồng công lý)
  buildBrandPair({
    outDir: brandDir,
    font,
    prefix: 'luat-doi-song',
    bgHex: '0x0F172A',
    innerHex: '0x1E293B',
    accent1: '0xEF4444',
    accent2: '0xFACC15',
    avatarLine1: 'LUẬT &',
    avatarLine2: 'ĐỜI SỐNG',
    coverTitle: 'LUẬT & ĐỜI SỐNG – HỎI ĐÁP TRANH LUẬN',
    coverSub: 'Tình huống pháp luật thực tế • Góc nhìn đa chiều • 08:00 & 19:00 hằng ngày',
  });
}

main();
