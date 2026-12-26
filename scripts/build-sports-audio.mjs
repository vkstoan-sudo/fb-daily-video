/**
 * Tổng hợp bộ âm thanh thể thao / bóng đá không bản quyền 100% bằng FFmpeg DSP:
 *  - assets/bgm-sports.mp3       : Nhạc nền thể thao truyền hình kịch tính nhịp 120 BPM (48s)
 *  - assets/sfx/whistle.wav      : Tiếng còi trọng tài khai cuộc sắc nét (1.1s)
 *  - assets/sfx/crowd-roar.wav   : Tiếng khán đài sân vận động reo hò đầy khí thế (3.2s)
 *
 * Chạy: node scripts/build-sports-audio.mjs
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

  // 1. Nhạc nền thể thao kịch tính kiểu bản tin bóng đá TV (48s, nhịp 120 BPM)
  console.log('⚽ Đang tạo assets/bgm-sports.mp3 (nhạc nền bản tin thể thao 48s)...');
  run(
    [
      '-y',
      '-f', 'lavfi', '-i',
      "aevalsrc='0.34*sin(2*PI*65.41*t)*exp(-6*mod(t,0.5))+0.18*sin(2*PI*130.81*t)*exp(-9*mod(t,0.25))+0.12*sin(2*PI*196*t)*(0.5+0.5*sin(2*PI*2*t))+0.09*sin(2*PI*261.63*t)*exp(-4*mod(t,1.0))+0.07*sin(2*PI*311.13*t)*exp(-4*mod(t+0.5,1.0))':s=44100:d=48",
      '-f', 'lavfi', '-i', 'anoisesrc=color=white:duration=48:amplitude=0.04:seed=55',
      '-filter_complex',
      [
        '[0:a]lowpass=f=2400,highpass=f=45,aecho=0.8:0.8:125:0.22,volume=0.72[synth]',
        '[1:a]highpass=f=5000,tremolo=f=4:d=0.85,volume=0.28[hihat]',
        '[synth][hihat]amix=inputs=2:normalize=0,afade=t=in:st=0:d=1.5,afade=t=out:st=46:d=2[out]',
      ].join(';'),
      '-map', '[out]',
      '-ac', '2', '-ar', '44100', '-c:a', 'libmp3lame', '-b:a', '128k',
      path.join(ROOT_DIR, 'assets', 'bgm-sports.mp3'),
    ],
    'bgm-sports'
  );

  // 2. Tiếng còi trọng tài khai cuộc (whistle.wav)
  console.log('📯 Đang tạo assets/sfx/whistle.wav...');
  run(
    [
      '-y',
      '-f', 'lavfi', '-i',
      "aevalsrc='0.48*sin(2*PI*(2850+140*sin(2*PI*32*t))*t)*(0.75+0.25*sin(2*PI*36*t))':s=44100:d=0.95",
      '-af', 'bandpass=f=2900:w=900,aecho=0.8:0.78:90|210:0.35|0.2,afade=t=in:st=0:d=0.03,afade=t=out:st=0.55:d=0.4,volume=0.75',
      '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le',
      path.join(sfxDir, 'whistle.wav'),
    ],
    'whistle'
  );

  // 3. Tiếng khán đài sân vận động reo hò (crowd-roar.wav)
  console.log('🏟️ Đang tạo assets/sfx/crowd-roar.wav...');
  run(
    [
      '-y',
      '-f', 'lavfi', '-i', 'anoisesrc=color=pink:duration=3.2:amplitude=0.42:seed=66',
      '-f', 'lavfi', '-i', 'anoisesrc=color=brown:duration=3.2:amplitude=0.55:seed=67',
      '-filter_complex',
      [
        '[0:a]bandpass=f=1100:w=950,tremolo=f=0.7:d=0.25,volume=0.75[mid]',
        '[1:a]lowpass=f=420,volume=0.65[low]',
        '[mid][low]amix=inputs=2:normalize=0,aecho=0.82:0.85:70|160:0.35|0.2,afade=t=in:st=0:d=0.7,afade=t=out:st=1.9:d=1.3,volume=0.82[out]',
      ].join(';'),
      '-map', '[out]',
      '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le',
      path.join(sfxDir, 'crowd-roar.wav'),
    ],
    'crowd-roar'
  );

  console.log('✅ Đã tạo xong âm thanh sân cỏ thể thao (bgm-sports.mp3 + whistle.wav + crowd-roar.wav)!');
}

main();
