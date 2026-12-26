/**
 * Tổng hợp bộ âm thanh kinh dị không bản quyền 100% bằng FFmpeg DSP:
 *  - assets/bgm-horror.mp3        : Nền mưa đêm stereo + gió thoảng + drone âm trầm u ám (60s)
 *  - assets/sfx/thunder.wav       : Tiếng sấm sét rền vang xa gần (4.5s)
 *  - assets/sfx/creak.wav         : Tiếng cửa gỗ cũ kẽo kẹt rợn người (2.4s)
 *  - assets/sfx/wind.wav          : Tiếng gió rít lạnh lẽo qua khe cửa/rừng tre (3.8s)
 *  - assets/sfx/bell.wav          : Tiếng chuông đồng / chuông chùa vang vọng trong đêm (4.2s)
 *  - assets/sfx/heartbeat.wav     : Tiếng tim đập thình thịch dồn dập khi hồi hộp (3.6s)
 *  - assets/sfx/stinger.wav       : Hiệu ứng rùng mình / trầm vang chuyển hồi (3.2s)
 *
 * Chạy: node scripts/build-horror-audio.mjs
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

  // 1. Nền mưa đêm stereo + gió thoảng + drone u ám sâu lắng (60s)
  console.log('🌧️ Đang tạo assets/bgm-horror.mp3 (mưa đêm + gió + drone ma mị 60s)...');
  run(
    [
      '-y',
      '-f', 'lavfi', '-i', 'anoisesrc=color=pink:duration=60:amplitude=0.055:seed=11',
      '-f', 'lavfi', '-i', 'anoisesrc=color=brown:duration=60:amplitude=0.09:seed=29',
      '-f', 'lavfi', '-i', 'sine=frequency=55:duration=60',
      '-f', 'lavfi', '-i', 'sine=frequency=65.4:duration=60',
      '-f', 'lavfi', '-i', 'sine=frequency=110.4:duration=60',
      '-filter_complex',
      [
        '[0:a]highpass=f=900,lowpass=f=5200,tremolo=f=0.25:d=0.25,volume=0.42[rain_hi]',
        '[1:a]highpass=f=120,lowpass=f=950,tremolo=f=0.12:d=0.45,volume=0.75[rain_lo]',
        '[2:a]volume=0.14,tremolo=f=0.11:d=0.35[d1]',
        '[3:a]volume=0.08,tremolo=f=0.13:d=0.55[d2]',
        '[4:a]volume=0.04,tremolo=f=0.19:d=0.65[d3]',
        '[rain_hi][rain_lo][d1][d2][d3]amix=inputs=5:normalize=0,aecho=0.8:0.85:60:0.25,afade=t=in:st=0:d=3,afade=t=out:st=57:d=3[out]',
      ].join(';'),
      '-map', '[out]',
      '-ac', '2', '-ar', '44100', '-c:a', 'libmp3lame', '-b:a', '128k',
      path.join(ROOT_DIR, 'assets', 'bgm-horror.mp3'),
    ],
    'bgm-horror'
  );

  // 2. Sấm sét rền vang (thunder.wav)
  console.log('⚡ Đang tạo assets/sfx/thunder.wav...');
  run(
    [
      '-y',
      '-f', 'lavfi', '-i', 'anoisesrc=color=brown:duration=4.5:amplitude=0.75:seed=77',
      '-f', 'lavfi', '-i', 'anoisesrc=color=white:duration=1.2:amplitude=0.55:seed=91',
      '-filter_complex',
      [
        '[0:a]lowpass=f=220,aecho=0.8:0.85:180|360|620:0.55|0.4|0.25,afade=t=in:st=0:d=0.08,afade=t=out:st=1.4:d=3.0,volume=1.1[rumble]',
        '[1:a]bandpass=f=900:w=600,afade=t=in:st=0:d=0.02,afade=t=out:st=0.08:d=0.9,volume=0.75[crack]',
        '[rumble][crack]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.9[out]',
      ].join(';'),
      '-map', '[out]',
      '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le',
      path.join(sfxDir, 'thunder.wav'),
    ],
    'thunder'
  );

  // 3. Tiếng cửa gỗ kẽo kẹt (creak.wav)
  console.log('🚪 Đang tạo assets/sfx/creak.wav...');
  run(
    [
      '-y',
      '-f', 'lavfi', '-i',
      "aevalsrc='0.32*sin(2*PI*(240+190*sin(2*PI*0.35*t)+55*sin(2*PI*22*t))*t)*exp(-0.55*t)*(0.55+0.45*sin(2*PI*14*t))':s=44100:d=2.4",
      '-af', 'bandpass=f=520:w=420,aecho=0.8:0.75:55|130:0.35|0.2,afade=t=in:st=0:d=0.12,afade=t=out:st=1.7:d=0.7,volume=1.15',
      '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le',
      path.join(sfxDir, 'creak.wav'),
    ],
    'creak'
  );

  // 4. Tiếng gió rít lạnh lẽo (wind.wav)
  console.log('🌬️ Đang tạo assets/sfx/wind.wav...');
  run(
    [
      '-y',
      '-f', 'lavfi', '-i', 'anoisesrc=color=pink:duration=3.8:amplitude=0.45:seed=42',
      '-af', 'bandpass=f=680:w=220,vibrato=f=0.45:d=0.65,aecho=0.8:0.8:90|210:0.4|0.25,afade=t=in:st=0:d=1.0,afade=t=out:st=2.2:d=1.6,volume=1.1',
      '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le',
      path.join(sfxDir, 'wind.wav'),
    ],
    'wind'
  );

  // 5. Tiếng chuông đồng / chuông chùa vang vọng đêm khuya (bell.wav)
  console.log('🔔 Đang tạo assets/sfx/bell.wav...');
  run(
    [
      '-y',
      '-f', 'lavfi', '-i',
      "aevalsrc='(0.45*sin(2*PI*196*t)*exp(-0.9*t)+0.28*sin(2*PI*392.8*t)*exp(-1.25*t)+0.18*sin(2*PI*587*t)*exp(-1.7*t)+0.12*sin(2*PI*830*t)*exp(-2.4*t))':s=44100:d=4.2",
      '-af', 'lowpass=f=2400,aecho=0.85:0.85:110|240|420:0.45|0.3|0.18,afade=t=in:st=0:d=0.015,afade=t=out:st=3.2:d=1.0,volume=0.85',
      '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le',
      path.join(sfxDir, 'bell.wav'),
    ],
    'bell'
  );

  // 6. Tiếng tim đập thình thịch dồn dập (heartbeat.wav)
  console.log('💓 Đang tạo assets/sfx/heartbeat.wav...');
  run(
    [
      '-y',
      '-f', 'lavfi', '-i',
      "aevalsrc='0.75*sin(2*PI*56*t)*(exp(-30*pow(mod(t,0.9)-0.08,2))+0.65*exp(-34*pow(mod(t,0.9)-0.28,2)))':s=44100:d=3.6",
      '-af', 'lowpass=f=160,aecho=0.8:0.7:40:0.2,afade=t=in:st=0:d=0.05,afade=t=out:st=2.8:d=0.8,volume=1.35',
      '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le',
      path.join(sfxDir, 'heartbeat.wav'),
    ],
    'heartbeat'
  );

  // 7. Tiếng rùng mình / trầm vang chuyển hồi (stinger.wav)
  console.log('👻 Đang tạo assets/sfx/stinger.wav...');
  run(
    [
      '-y',
      '-f', 'lavfi', '-i',
      "aevalsrc='(0.45*sin(2*PI*(92-28*t/3.2)*t)+0.22*sin(2*PI*(138.5-30*t/3.2)*t)+0.16*sin(2*PI*466*t)*exp(-1.1*t))*exp(-0.65*t)':s=44100:d=3.2",
      '-af', 'aecho=0.85:0.85:95|220:0.45|0.28,afade=t=in:st=0:d=0.06,afade=t=out:st=2.0:d=1.2,volume=0.95',
      '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le',
      path.join(sfxDir, 'stinger.wav'),
    ],
    'stinger'
  );

  console.log('✅ Đã tạo xong toàn bộ nhạc nền kinh dị + 6 hiệu ứng âm thanh SFX!');
}

main();
