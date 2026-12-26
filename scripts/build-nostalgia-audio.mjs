/**
 * Tổng hợp bộ âm thanh hoài niệm thế hệ 8X không bản quyền 100% bằng FFmpeg DSP:
 *  - assets/bgm-nostalgia.mp3     : Nhạc nền piano/pad ấm áp kiểu radio đêm xưa + tiếng vinyl/mưa dịu nhẹ (60s)
 *  - assets/sfx/cassette.wav      : Tiếng bấm nút băng cassette "tách" + tiếng băng quay nhẹ hoài cổ (1.4s)
 *  - assets/sfx/piano-chime.wav   : Hợp âm piano rải ấm áp sâu lắng chuyển đoạn tâm sự (3.2s)
 *
 * Chạy: node scripts/build-nostalgia-audio.mjs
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

  // 1. Nhạc nền hoài niệm 8X (hợp âm Am9 / Fmaj7 / Cmaj7 / G ấm áp êm dịu + tiếng hạt vinyl mưa rất nhẹ 60s)
  console.log('📻 Đang tạo assets/bgm-nostalgia.mp3 (nhạc nền radio hoài niệm 8X 60s)...');
  run(
    [
      '-y',
      '-f', 'lavfi', '-i',
      "aevalsrc='(0.22*sin(2*PI*220*t)+0.16*sin(2*PI*261.63*t)+0.14*sin(2*PI*329.63*t)+0.10*sin(2*PI*392*t))*(0.65+0.35*sin(2*PI*0.12*t))+0.14*sin(2*PI*110*t)*(0.7+0.3*sin(2*PI*0.18*t))+0.09*sin(2*PI*493.88*t)*pow(0.5+0.5*sin(2*PI*0.15*t),2)':s=44100:d=60",
      '-f', 'lavfi', '-i', 'anoisesrc=color=pink:duration=60:amplitude=0.018:seed=88',
      '-filter_complex',
      [
        '[0:a]lowpass=f=1800,highpass=f=85,aecho=0.82:0.86:90|210:0.35|0.2,volume=0.55[pad]',
        '[1:a]bandpass=f=2400:w=1800,volume=0.35[vinyl]',
        '[pad][vinyl]amix=inputs=2:normalize=0,afade=t=in:st=0:d=3,afade=t=out:st=57:d=3[out]',
      ].join(';'),
      '-map', '[out]',
      '-ac', '2', '-ar', '44100', '-c:a', 'libmp3lame', '-b:a', '128k',
      path.join(ROOT_DIR, 'assets', 'bgm-nostalgia.mp3'),
    ],
    'bgm-nostalgia'
  );

  // 2. Tiếng bấm băng cassette cổ điển (cassette.wav)
  console.log('📼 Đang tạo assets/sfx/cassette.wav...');
  run(
    [
      '-y',
      '-f', 'lavfi', '-i', 'anoisesrc=color=white:duration=0.12:amplitude=0.7:seed=81',
      '-f', 'lavfi', '-i', 'anoisesrc=color=pink:duration=1.4:amplitude=0.08:seed=82',
      '-f', 'lavfi', '-i', "aevalsrc='0.5*sin(2*PI*180*t)*exp(-45*t)+0.35*sin(2*PI*1400*(t-0.06))*gt(t,0.06)*exp(-55*max(0,t-0.06))':s=44100:d=0.3",
      '-filter_complex',
      [
        '[0:a]bandpass=f=1600:w=900,afade=t=out:st=0.02:d=0.09,volume=0.85[click]',
        '[1:a]highpass=f=1200,lowpass=f=4200,afade=t=in:st=0.08:d=0.2,afade=t=out:st=0.9:d=0.5,volume=0.5[hiss]',
        '[2:a]volume=0.9[mech]',
        '[click][hiss][mech]amix=inputs=3:duration=longest:normalize=0,alimiter=limit=0.9[out]',
      ].join(';'),
      '-map', '[out]',
      '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le',
      path.join(sfxDir, 'cassette.wav'),
    ],
    'cassette'
  );

  // 3. Hợp âm piano rải ấm áp sâu lắng (piano-chime.wav)
  console.log('🎹 Đang tạo assets/sfx/piano-chime.wav...');
  run(
    [
      '-y',
      '-f', 'lavfi', '-i',
      "aevalsrc='0.36*sin(2*PI*220*t)*exp(-1.1*t)+0.30*sin(2*PI*329.63*(t-0.18))*gt(t,0.18)*exp(-1.2*max(0,t-0.18))+0.28*sin(2*PI*440*(t-0.36))*gt(t,0.36)*exp(-1.3*max(0,t-0.36))+0.22*sin(2*PI*493.88*(t-0.54))*gt(t,0.54)*exp(-1.4*max(0,t-0.54))':s=44100:d=3.2",
      '-af', 'lowpass=f=2800,aecho=0.85:0.86:110|240:0.4|0.24,afade=t=in:st=0:d=0.015,afade=t=out:st=2.2:d=1.0,volume=0.85',
      '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le',
      path.join(sfxDir, 'piano-chime.wav'),
    ],
    'piano-chime'
  );

  console.log('✅ Đã tạo xong âm thanh hoài niệm 8X (bgm-nostalgia.mp3 + cassette.wav + piano-chime.wav)!');
}

main();
