/**
 * Tạo bộ 6 hiệu ứng âm thanh (SFX) chuyên dụng cho 4 kênh video ngắn 9:16
 * (100% tổng hợp DSP không bản quyền, lưu trong assets/sfx/*.wav):
 *  - whoosh.wav    : Tiếng lướt chuyển cảnh hiện đại (Mẹo AI, Luật, VF3)
 *  - pop.wav       : Tiếng pop nảy nhấn mạnh ý chính / mẹo hay (Mẹo AI, VF3)
 *  - ding.wav      : Tiếng chuông sáng nhấn kết luận / CTA
 *  - gavel.wav     : Tiếng búa gỗ / trống trầm uy lực mở đầu tranh luận (Luật & Đời Sống)
 *  - zen-chime.wav : Tiếng chuông xoay Tây Tạng thanh tịnh (Tĩnh Tâm - Lời Phật Dạy)
 *  - ev-chime.wav  : Tiếng chuông khởi động xe điện hiện đại (VF3 VietNam)
 *
 * Chạy: node scripts/build-reels-sfx.mjs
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
    throw new Error(`FFmpeg lỗi (${label}): ${(res.stderr || '').slice(-800)}`);
  }
}

function main() {
  const sfxDir = path.join(ROOT_DIR, 'assets', 'sfx');
  fs.mkdirSync(sfxDir, { recursive: true });

  // 1. Whoosh chuyển cảnh mượt (0.45s)
  console.log('💨 Đang tạo assets/sfx/whoosh.wav...');
  run(
    [
      '-y',
      '-f', 'lavfi', '-i', 'anoisesrc=color=pink:duration=0.45:amplitude=0.45:seed=19',
      '-af', 'bandpass=f=1200:w=900,afade=t=in:st=0:d=0.14,afade=t=out:st=0.22:d=0.23,volume=0.85',
      '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le',
      path.join(sfxDir, 'whoosh.wav'),
    ],
    'whoosh'
  );

  // 2. Pop nhấn mạnh mẹo / con số (0.28s)
  console.log('✨ Đang tạo assets/sfx/pop.wav...');
  run(
    [
      '-y',
      '-f', 'lavfi', '-i',
      "aevalsrc='0.55*sin(2*PI*(420+580*t/0.28)*t)*exp(-14*t)':s=44100:d=0.28",
      '-af', 'highpass=f=220,afade=t=in:st=0:d=0.008,afade=t=out:st=0.12:d=0.16,volume=0.85',
      '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le',
      path.join(sfxDir, 'pop.wav'),
    ],
    'pop'
  );

  // 3. Ding nhấn CTA / kết luận (0.75s)
  console.log('🔔 Đang tạo assets/sfx/ding.wav...');
  run(
    [
      '-y',
      '-f', 'lavfi', '-i',
      "aevalsrc='(0.45*sin(2*PI*1046.5*t)+0.22*sin(2*PI*2093*t))*exp(-4.8*t)':s=44100:d=0.75",
      '-af', 'aecho=0.8:0.75:60:0.25,afade=t=in:st=0:d=0.008,afade=t=out:st=0.45:d=0.3,volume=0.72',
      '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le',
      path.join(sfxDir, 'ding.wav'),
    ],
    'ding'
  );

  // 4. Gavel / Impact trầm uy lực cho Luật & Tranh luận (0.55s)
  console.log('⚖️ Đang tạo assets/sfx/gavel.wav...');
  run(
    [
      '-y',
      '-f', 'lavfi', '-i',
      "aevalsrc='0.72*sin(2*PI*(155-85*t/0.55)*t)*exp(-7.5*t)':s=44100:d=0.55",
      '-f', 'lavfi', '-i', 'anoisesrc=color=brown:duration=0.22:amplitude=0.45:seed=31',
      '-filter_complex',
      '[0:a]lowpass=f=480[body];[1:a]bandpass=f=650:w=400,afade=t=out:st=0.04:d=0.18[hit];[body][hit]amix=inputs=2:duration=first:normalize=0,aecho=0.8:0.7:45:0.2,volume=0.95[out]',
      '-map', '[out]',
      '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le',
      path.join(sfxDir, 'gavel.wav'),
    ],
    'gavel'
  );

  // 5. Chuông thiền Tây Tạng thanh tịnh cho Tĩnh Tâm - Lời Phật Dạy (2.2s)
  console.log('🪷 Đang tạo assets/sfx/zen-chime.wav...');
  run(
    [
      '-y',
      '-f', 'lavfi', '-i',
      "aevalsrc='(0.42*sin(2*PI*432*t)*exp(-1.1*t)+0.24*sin(2*PI*864.5*t)*exp(-1.6*t)+0.12*sin(2*PI*1296*t)*exp(-2.2*t))':s=44100:d=2.2",
      '-af', 'aecho=0.85:0.85:95|210:0.4|0.22,afade=t=in:st=0:d=0.02,afade=t=out:st=1.4:d=0.8,volume=0.68',
      '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le',
      path.join(sfxDir, 'zen-chime.wav'),
    ],
    'zen-chime'
  );

  // 6. Chuông khởi động xe điện tương lai cho VF3 VietNam (0.65s)
  console.log('🚗 Đang tạo assets/sfx/ev-chime.wav...');
  run(
    [
      '-y',
      '-f', 'lavfi', '-i',
      "aevalsrc='(0.4*sin(2*PI*587.3*t)*exp(-5*t)+0.4*sin(2*PI*880*(t-0.12))*gt(t,0.12)*exp(-4.5*max(0,t-0.12)))':s=44100:d=0.65",
      '-af', 'aecho=0.8:0.75:55:0.22,afade=t=in:st=0:d=0.01,afade=t=out:st=0.4:d=0.25,volume=0.78',
      '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le',
      path.join(sfxDir, 'ev-chime.wav'),
    ],
    'ev-chime'
  );

  console.log('✅ Đã tạo xong 6 hiệu ứng âm thanh SFX cho 4 kênh video ngắn!');
}

main();
