/**
 * Tổng hợp BỘ ÂM THANH KINH DỊ ĐA TẦNG KHÔNG BẢN QUYỀN 100% (Chuẩn The Ghost Radio / Đình Soạn / Đất Đồng Radio):
 *  - assets/bgm-horror.mp3          : 90s nền mưa đêm stereo + gió rít xoay trái-phải + sub-bass bất an 38Hz/40.5Hz
 *                                     + giai điệu hộp nhạc/dây đàn quãng thứ u ám vang vọng xa xa!
 *  - 12 hiệu ứng SFX kinh dị sắc nét (lồng đúng giây cao trào):
 *    1.  thunder.wav        : Sấm sét xé trời & rền vang xa gần (4.8s)
 *    2.  creak.wav          : Cửa gỗ mục kẽo kẹt kéo dài trong hành lang tối (2.8s)
 *    3.  wind.wav           : Gió rít lạnh lẽo lướt qua khe cửa/rừng trúc stereo (4.2s)
 *    4.  bell.wav           : Chuông đồng/chuông chùa trầm vang lạnh sống lưng (4.6s)
 *    5.  heartbeat.wav      : Nhịp tim đập thình thịch dồn dập tăng tốc (4.0s)
 *    6.  stinger.wav        : Cú giật gân trầm vang chuyển hồi / phát hiện điềm báo (3.4s)
 *    7.  knock.wav          : 3 tiếng gõ cửa gỗ nặng nề cộc... cộc... cộc lúc 3h sáng (3.2s) [MỚI!]
 *    8.  footsteps.wav      : Tiếng bước chân chậm rãi kéo lê trên sàn gỗ hành lang trống (4.2s) [MỚI!]
 *    9.  clock.wav          : Đồng hồ quả lắc tích-tắc nặng nề + tiếng điểm chuông nửa đêm (4.5s) [MỚI!]
 *    10. violin-screech.wav : Tiếng vĩ cầm/đàn nhị rít chói rợn gáy đúng giây cao trào/twist (3.0s) [MỚI!]
 *    11. musicbox.wav       : Hộp nhạc trẻ con lạc tông vang trong phòng tối (5.2s) [MỚI!]
 *    12. whisper-ghost.wav  : Tiếng gió thở thì thầm ma quái xoay binaural trái <-> phải (3.6s) [MỚI!]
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
  const res = spawnSync(FFMPEG_BIN, args, { encoding: 'utf8', maxBuffer: 30 * 1024 * 1024 });
  if (res.status !== 0) {
    throw new Error(`FFmpeg lỗi (${label}): ${(res.stderr || '').slice(-900)}`);
  }
}

function main() {
  const sfxDir = path.join(ROOT_DIR, 'assets', 'sfx');
  fs.mkdirSync(sfxDir, { recursive: true });

  // 1. NỀN KINH DỊ ĐA TẦNG 90 GIÂY (Mưa đêm + Gió rít binaural + Sub-bass 38/40.5Hz + Nốt hộp nhạc u ám xa xăm)
  console.log('🌧️ [1/13] Đang tổng hợp assets/bgm-horror.mp3 (90s không khí kinh dị đa tầng)...');
  // Giai điệu hộp nhạc quãng thứ rùng rợn chậm rãi (D5 - Eb5 - A4 - Bb4 - F#4 lặp giãn cách 15s cực ma mị)
  const eerieNotesExpr =
    "0.11*(sin(2*PI*587.3*t)*exp(-2.1*mod(t,15))*between(mod(t,15),0.5,3.5)" +
    "+sin(2*PI*622.3*t)*exp(-2.2*max(0,mod(t,15)-2.4))*between(mod(t,15),2.4,5.4)" +
    "+sin(2*PI*440.0*t)*exp(-1.9*max(0,mod(t,15)-4.8))*between(mod(t,15),4.8,8.0)" +
    "+sin(2*PI*466.2*t)*exp(-2.0*max(0,mod(t,15)-7.6))*between(mod(t,15),7.6,10.8)" +
    "+sin(2*PI*370.0*t)*exp(-1.6*max(0,mod(t,15)-10.4))*between(mod(t,15),10.4,14.5))";

  run(
    [
      '-y',
      '-f', 'lavfi', '-i', 'anoisesrc=color=pink:duration=90:amplitude=0.055:seed=13',
      '-f', 'lavfi', '-i', 'anoisesrc=color=brown:duration=90:amplitude=0.095:seed=31',
      '-f', 'lavfi', '-i', 'sine=frequency=38.0:duration=90',
      '-f', 'lavfi', '-i', 'sine=frequency=40.4:duration=90',
      '-f', 'lavfi', '-i', 'sine=frequency=82.4:duration=90',
      '-f', 'lavfi', '-i', 'sine=frequency=87.3:duration=90',
      '-f', 'lavfi', '-i', `aevalsrc='${eerieNotesExpr}':s=44100:d=90`,
      '-filter_complex',
      [
        '[0:a]highpass=f=1100,lowpass=f=5400,tremolo=f=0.22:d=0.30,volume=0.40[rain_hi]',
        '[1:a]highpass=f=90,lowpass=f=760,apulsator=hz=0.07:amount=0.55,volume=0.80[wind_lo]',
        '[2:a]volume=0.18,tremolo=f=0.12:d=0.35[sub1]',
        '[3:a]volume=0.15,tremolo=f=0.15:d=0.45[sub2]',
        '[4:a]volume=0.06,tremolo=f=0.14:d=0.60[d_low]',
        '[5:a]volume=0.045,tremolo=f=0.17:d=0.65[d_dis]',
        '[6:a]bandpass=f=1100:w=1400,aecho=0.8:0.88:240|520|880:0.48|0.34|0.22,volume=0.42[ghost_melody]',
        '[rain_hi][wind_lo][sub1][sub2][d_low][d_dis][ghost_melody]amix=inputs=7:normalize=0,aecho=0.82:0.86:95|210:0.30|0.18,afade=t=in:st=0:d=3.5,afade=t=out:st=86.5:d=3.5,alimiter=limit=0.92[out]',
      ].join(';'),
      '-map', '[out]',
      '-ac', '2', '-ar', '44100', '-c:a', 'libmp3lame', '-b:a', '128k',
      path.join(ROOT_DIR, 'assets', 'bgm-horror.mp3'),
    ],
    'bgm-horror'
  );

  // 2. Sấm sét rền vang xé trời (thunder.wav)
  console.log('⚡ [2/13] assets/sfx/thunder.wav...');
  run(
    [
      '-y',
      '-f', 'lavfi', '-i', 'anoisesrc=color=brown:duration=4.8:amplitude=0.85:seed=77',
      '-f', 'lavfi', '-i', 'anoisesrc=color=white:duration=1.3:amplitude=0.70:seed=91',
      '-filter_complex',
      [
        '[0:a]lowpass=f=210,aecho=0.85:0.88:160|380|700:0.58|0.42|0.28,afade=t=in:st=0:d=0.05,afade=t=out:st=1.6:d=3.2,volume=1.25[rumble]',
        '[1:a]bandpass=f=1050:w=850,afade=t=in:st=0:d=0.015,afade=t=out:st=0.06:d=0.95,volume=0.95[crack]',
        '[rumble][crack]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.92[out]',
      ].join(';'),
      '-map', '[out]', '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le',
      path.join(sfxDir, 'thunder.wav'),
    ],
    'thunder'
  );

  // 3. Cửa gỗ mục kẽo kẹt rợn người (creak.wav)
  console.log('🚪 [3/13] assets/sfx/creak.wav...');
  run(
    [
      '-y',
      '-f', 'lavfi', '-i',
      "aevalsrc='0.38*sin(2*PI*(210+220*sin(2*PI*0.32*t)+65*sin(2*PI*28*t))*t)*exp(-0.45*t)*(0.5+0.5*sin(2*PI*17*t))+0.18*sin(2*PI*(620+140*sin(2*PI*0.4*t))*t)*exp(-0.65*t)':s=44100:d=2.8",
      '-af', 'bandpass=f=580:w=520,aecho=0.82:0.8:65|160|290:0.40|0.25|0.14,afade=t=in:st=0:d=0.10,afade=t=out:st=2.0:d=0.8,volume=1.25',
      '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le',
      path.join(sfxDir, 'creak.wav'),
    ],
    'creak'
  );

  // 4. Gió rít lạnh lẽo xoay stereo (wind.wav)
  console.log('🌬️ [4/13] assets/sfx/wind.wav...');
  run(
    [
      '-y',
      '-f', 'lavfi', '-i', 'anoisesrc=color=pink:duration=4.2:amplitude=0.50:seed=42',
      '-af', 'bandpass=f=640:w=240,vibrato=f=0.40:d=0.70,apulsator=hz=0.35:amount=0.75,aecho=0.82:0.82:110|240:0.42|0.26,afade=t=in:st=0:d=0.9,afade=t=out:st=2.5:d=1.7,volume=1.20',
      '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le',
      path.join(sfxDir, 'wind.wav'),
    ],
    'wind'
  );

  // 5. Chuông đồng / chuông chùa trầm vang (bell.wav)
  console.log('🔔 [5/13] assets/sfx/bell.wav...');
  run(
    [
      '-y',
      '-f', 'lavfi', '-i',
      "aevalsrc='(0.48*sin(2*PI*164.8*t)*exp(-0.75*t)+0.28*sin(2*PI*331.2*t)*exp(-1.1*t)+0.19*sin(2*PI*495*t)*exp(-1.55*t)+0.14*sin(2*PI*742*t)*exp(-2.2*t))':s=44100:d=4.6",
      '-af', 'lowpass=f=2400,aecho=0.85:0.88:120|280|520:0.48|0.34|0.20,afade=t=in:st=0:d=0.015,afade=t=out:st=3.5:d=1.1,volume=0.95',
      '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le',
      path.join(sfxDir, 'bell.wav'),
    ],
    'bell'
  );

  // 6. Nhịp tim đập thình thịch dồn dập (heartbeat.wav)
  console.log('💓 [6/13] assets/sfx/heartbeat.wav...');
  run(
    [
      '-y',
      '-f', 'lavfi', '-i',
      "aevalsrc='0.82*sin(2*PI*52*t)*(exp(-34*pow(mod(t,0.78)-0.08,2))+0.68*exp(-38*pow(mod(t,0.78)-0.26,2)))':s=44100:d=4.0",
      '-af', 'lowpass=f=155,aecho=0.8:0.75:45:0.22,afade=t=in:st=0:d=0.05,afade=t=out:st=3.2:d=0.8,volume=1.45',
      '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le',
      path.join(sfxDir, 'heartbeat.wav'),
    ],
    'heartbeat'
  );

  // 7. Cú rùng mình trầm vang chuyển hồi (stinger.wav)
  console.log('👻 [7/13] assets/sfx/stinger.wav...');
  run(
    [
      '-y',
      '-f', 'lavfi', '-i',
      "aevalsrc='(0.52*sin(2*PI*(86-34*t/3.4)*t)+0.28*sin(2*PI*(128-35*t/3.4)*t)+0.22*sin(2*PI*(554-18*t)*t)*exp(-1.1*t))*exp(-0.55*t)':s=44100:d=3.4",
      '-af', 'aecho=0.85:0.88:110|260|440:0.48|0.32|0.20,afade=t=in:st=0:d=0.04,afade=t=out:st=2.2:d=1.2,volume=1.08',
      '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le',
      path.join(sfxDir, 'stinger.wav'),
    ],
    'stinger'
  );

  // 8. [MỚI] 3 tiếng gõ cửa gỗ nặng nề lúc 3 giờ sáng (knock.wav)
  console.log('✊ [8/13] assets/sfx/knock.wav (3 tiếng gõ cửa gỗ 3h sáng)...');
  run(
    [
      '-y',
      '-f', 'lavfi', '-i',
      "aevalsrc='0.92*(sin(2*PI*145*t)+0.55*sin(2*PI*295*t)+0.35*sin(2*PI*480*t))*(exp(-58*pow(t-0.35,2))+0.95*exp(-58*pow(t-1.22,2))+1.05*exp(-54*pow(t-2.10,2)))':s=44100:d=3.2",
      '-af', 'bandpass=f=280:w=420,aecho=0.85:0.84:75|185|340:0.44|0.28|0.16,afade=t=out:st=2.6:d=0.6,volume=1.35',
      '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le',
      path.join(sfxDir, 'knock.wav'),
    ],
    'knock'
  );

  // 9. [MỚI] Tiếng bước chân chậm rãi kéo lê trên sàn gỗ hành lang trống (footsteps.wav)
  console.log('👣 [9/13] assets/sfx/footsteps.wav (bước chân hành lang đêm)...');
  run(
    [
      '-y',
      '-f', 'lavfi', '-i', 'anoisesrc=color=brown:duration=4.2:amplitude=0.85:seed=53',
      '-f', 'lavfi', '-i',
      "aevalsrc='(exp(-42*pow(t-0.4,2))+0.9*exp(-42*pow(t-1.35,2))+0.95*exp(-42*pow(t-2.3,2))+0.85*exp(-40*pow(t-3.25,2)))':s=44100:d=4.2",
      '-filter_complex',
      '[0:a][1:a]amultiply,bandpass=f=220:w=320,aecho=0.85:0.84:90|220|390:0.45|0.28|0.16,afade=t=out:st=3.6:d=0.6,volume=1.65[out]',
      '-map', '[out]', '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le',
      path.join(sfxDir, 'footsteps.wav'),
    ],
    'footsteps'
  );

  // 10. [MỚI] Tiếng đồng hồ quả lắc tích-tắc nặng nề + tiếng điểm chuông đêm (clock.wav)
  console.log('🕰️ [10/13] assets/sfx/clock.wav (đồng hồ quả lắc tích-tắc nửa đêm)...');
  run(
    [
      '-y',
      '-f', 'lavfi', '-i',
      "aevalsrc='0.72*sin(2*PI*1350*t)*exp(-220*pow(mod(t,1.0)-0.12,2))+0.58*sin(2*PI*980*t)*exp(-220*pow(mod(t,1.0)-0.62,2))+0.45*sin(2*PI*220*t)*exp(-1.1*max(0,t-2.6))*gte(t,2.6)':s=44100:d=4.5",
      '-af', 'aecho=0.85:0.86:120|260:0.45|0.28,afade=t=in:st=0:d=0.05,afade=t=out:st=3.7:d=0.8,volume=1.15',
      '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le',
      path.join(sfxDir, 'clock.wav'),
    ],
    'clock'
  );

  // 11. [MỚI] Tiếng vĩ cầm / đàn nhị rít chói rợn gáy đúng giây cao trào & cú twist (violin-screech.wav)
  console.log('🎻 [11/13] assets/sfx/violin-screech.wav (vĩ cầm rít lạnh sống lưng)...');
  run(
    [
      '-y',
      '-f', 'lavfi', '-i',
      "aevalsrc='(0.35*sin(2*PI*(1180+95*t+18*sin(2*PI*9*t))*t)+0.28*sin(2*PI*(1248+90*t)*t)+0.18*sin(2*PI*(2420+110*t)*t)+0.25*sin(2*PI*73.4*t))*exp(-0.75*t)':s=44100:d=3.0",
      '-af', 'highpass=f=60,lowpass=f=4800,aecho=0.85:0.88:90|220|410:0.50|0.34|0.20,afade=t=in:st=0:d=0.08,afade=t=out:st=2.0:d=1.0,volume=0.88',
      '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le',
      path.join(sfxDir, 'violin-screech.wav'),
    ],
    'violin-screech'
  );

  // 12. [MỚI] Hộp nhạc trẻ con lạc tông vang vọng trong phòng tối (musicbox.wav)
  console.log('🎠 [12/13] assets/sfx/musicbox.wav (hộp nhạc ma ám lạc tông)...');
  const mbExpr =
    "0.42*(sin(2*PI*1046.5*t)*exp(-3.2*t)*between(t,0.0,1.2)" +
    "+sin(2*PI*987.8*t)*exp(-3.2*max(0,t-0.75))*between(t,0.75,2.0)" +
    "+sin(2*PI*784.0*t)*exp(-3.0*max(0,t-1.50))*between(t,1.50,2.8)" +
    "+sin(2*PI*830.6*t)*exp(-2.8*max(0,t-2.25))*between(t,2.25,3.8)" +
    "+sin(2*PI*622.3*t)*exp(-2.0*max(0,t-3.10))*between(t,3.10,5.2))";
  run(
    [
      '-y',
      '-f', 'lavfi', '-i', `aevalsrc='${mbExpr}':s=44100:d=5.2`,
      '-af', 'vibrato=f=3.2:d=0.22,aecho=0.85:0.88:160|360|620:0.52|0.36|0.22,afade=t=out:st=4.2:d=1.0,volume=0.92',
      '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le',
      path.join(sfxDir, 'musicbox.wav'),
    ],
    'musicbox'
  );

  // 13. [MỚI] Tiếng gió thở thì thầm ma quái xoay binaural trái <-> phải (whisper-ghost.wav)
  console.log('🗣️ [13/13] assets/sfx/whisper-ghost.wav (tiếng thở thì thầm binaural)...');
  run(
    [
      '-y',
      '-f', 'lavfi', '-i', 'anoisesrc=color=white:duration=3.6:amplitude=0.45:seed=108',
      '-af', 'bandpass=f=1850:w=900,tremolo=f=4.5:d=0.65,apulsator=hz=0.55:amount=0.90,aecho=0.82:0.86:85|190|340:0.48|0.32|0.18,afade=t=in:st=0:d=0.5,afade=t=out:st=2.4:d=1.2,volume=0.95',
      '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le',
      path.join(sfxDir, 'whisper-ghost.wav'),
    ],
    'whisper-ghost'
  );

  console.log('✅ Đã tạo xong nhạc nền kinh dị đa tầng 90s + trọn bộ 12 hiệu ứng SFX rùng rợn!');
}

main();
