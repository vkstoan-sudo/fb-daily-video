/**
 * Sinh bộ âm thanh Ẩm Thực & Bếp Núc 100% không bản quyền bằng FFmpeg:
 *  1. assets/bgm-cooking.mp3 : Nhạc nền Acoustic bếp núc vui tươi, ấm áp (nhịp nhẹ nhàng, vòng hòa âm C-G-Am-F)
 *  2. assets/sfx/sizzle.wav  : Tiếng xèo xèo chảo nóng chiên xào siêu kích thích vị giác (ASMR bếp núc)
 *  3. assets/sfx/chop.wav    : Tiếng dao thái giòn rụm trên thớt gỗ (nhịp 3 nhát cắt dứt khoát)
 *
 * Cách dùng:
 *  node scripts/build-cooking-audio.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import ffmpegPath from 'ffmpeg-static';
import { ROOT_DIR } from './channel-utils.mjs';

const FFMPEG_BIN =
  process.platform === 'linux' && fs.existsSync('/usr/bin/ffmpeg')
    ? '/usr/bin/ffmpeg'
    : ffmpegPath;

function run(args, label) {
  const res = spawnSync(FFMPEG_BIN, args, { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 });
  if (res.status !== 0) {
    throw new Error(`FFmpeg lỗi (${label}): ${(res.stderr || '').slice(-600)}`);
  }
}

const sfxDir = path.join(ROOT_DIR, 'assets', 'sfx');
fs.mkdirSync(sfxDir, { recursive: true });

// 1. Tiếng xèo xèo chảo nóng (sizzle.wav - 2.2s): nhiễu trắng lọc dải cao kết hợp tiếng nổ lách tách nhẹ
console.log('🍳 [1/3] Đang tạo SFX tiếng xèo chảo nóng (assets/sfx/sizzle.wav)...');
run(
  [
    '-y',
    '-f', 'lavfi',
    '-i', 'anoisesrc=d=2.2:c=white:r=44100:a=0.35',
    '-af',
    'highpass=f=2400,lowpass=f=11500,tremolo=f=14:d=0.38,afade=t=in:st=0:d=0.12,afade=t=out:st=1.4:d=0.8,volume=0.85',
    '-ar', '44100', '-ac', '2', '-c:a', 'pcm_s16le',
    path.join(sfxDir, 'sizzle.wav'),
  ],
  'sizzle'
);

// 2. Tiếng dao thái giòn trên thớt gỗ (chop.wav - 1.1s): 3 nhịp gõ gỗ ngắn giòn
console.log('🔪 [2/3] Đang tạo SFX tiếng thái thớt gỗ (assets/sfx/chop.wav)...');
run(
  [
    '-y',
    '-f', 'lavfi',
    '-i',
    "aevalsrc='(sin(2*PI*310*t)+0.6*sin(2*PI*740*t)+0.4*sin(2*PI*1420*t))*exp(-55*mod(t,0.22))*lt(t,0.68)':s=44100:d=0.85",
    '-af', 'highpass=f=180,lowpass=f=4500,volume=0.85,afade=t=out:st=0.65:d=0.2',
    '-ar', '44100', '-ac', '2', '-c:a', 'pcm_s16le',
    path.join(sfxDir, 'chop.wav'),
  ],
  'chop'
);

// 3. Nhạc nền bếp núc ấm áp vui tươi (bgm-cooking.mp3 - 36s loop mượt)
console.log('🎵 [3/3] Đang tạo nhạc nền bếp núc ấm áp (assets/bgm-cooking.mp3)...');
const cookingExpr = [
  // Hợp âm ấm áp xoay vòng 4 giây (C -> G -> Am -> F) với giai điệu pluck nhẹ nhàng
  '0.18*sin(2*PI*261.63*t)*(0.5+0.5*sin(2*PI*0.25*t))',
  '0.14*sin(2*PI*329.63*t)*(0.5+0.5*cos(2*PI*0.5*t))',
  '0.14*sin(2*PI*392.00*t)*(0.5+0.5*sin(2*PI*0.33*t))',
  '0.10*sin(2*PI*523.25*t)*exp(-4.5*mod(t,0.5))',
  '0.08*sin(2*PI*659.25*t)*exp(-5.0*mod(t+0.25,0.5))',
  '0.16*sin(2*PI*130.81*t)*exp(-2.2*mod(t,1.0))',
].join('+');

run(
  [
    '-y',
    '-f', 'lavfi',
    '-i', `aevalsrc='${cookingExpr}':s=44100:d=36`,
    '-af', 'lowpass=f=4200,highpass=f=70,aecho=0.8:0.85:45:0.15,afade=t=in:st=0:d=1.2,afade=t=out:st=34.5:d=1.5,volume=0.65',
    '-ar', '44100', '-ac', '2', '-c:a', 'libmp3lame', '-b:a', '128k',
    path.join(ROOT_DIR, 'assets', 'bgm-cooking.mp3'),
  ],
  'bgm-cooking'
);

console.log('✅ Đã tạo xong bộ âm thanh Ẩm Thực (bgm-cooking.mp3, sizzle.wav, chop.wav)!');
