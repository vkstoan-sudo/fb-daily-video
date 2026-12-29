/**
 * Dựng video Truyện Ma Dài 16:9 HD (1280x720, ~11-14 phút) phong cách Radio Đêm Khuya:
 *  - Đọc theo nhịp cảm xúc từng beat (slow / normal / tense / whisper) với khoảng lặng kịch tính
 *    giữa câu & giữa đoạn bằng giọng nam trầm đồng nhất 100% (vi-VN-NamMinhNeural, retry giãn nhịp)
 *  - Xử lý hậu kỳ giọng đọc kiểu phòng thu radio đêm khuya (tăng âm trầm ấm + vang nhẹ ma mị)
 *  - Lồng hiệu ứng âm thanh kinh dị (sấm sét, cửa kẽo kẹt, gió rít, chuông đêm, tim đập, chuyển hồi)
 *    chính xác theo từng dấu mốc thời gian của câu chuyện
 *  - Trộn nhạc nền mưa đêm stereo có auto-ducking (tự nhỏ lại khi người kể nói, nổi lên khi ngắt nghỉ)
 *  - Tự tạo ảnh bìa Thumbnail 16:9 (thumbnail.jpg)
 *
 * Cách dùng:
 *  node scripts/render-story.mjs --channel truyen-ma --date 2026-12-26
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import dotenv from 'dotenv';
import ffmpegPath from 'ffmpeg-static';
import {
  ROOT_DIR,
  getTodayVN,
  loadChannelConfig,
  resolveDedicatedVietnameseFont,
  sanitizeDisplayText,
} from './channel-utils.mjs';
import { synthesizeNaturalSpeech } from './tts-engine.mjs';
import { buildFollowCtaFilters } from './follow-cta-utils.mjs';
import { buildSmartLandscapeBgFilter } from './media-frame-utils.mjs';

dotenv.config({ path: path.join(ROOT_DIR, '.env') });

const FFMPEG_BIN =
  process.platform === 'linux' && fs.existsSync('/usr/bin/ffmpeg')
    ? '/usr/bin/ffmpeg'
    : ffmpegPath;

const SFX_DIR = path.join(ROOT_DIR, 'assets', 'sfx');
const SFX_VOLUMES = {
  thunder: 0.74,
  creak: 0.72,
  wind: 0.58,
  bell: 0.62,
  heartbeat: 0.80,
  stinger: 0.68,
  knock: 0.86,
  footsteps: 0.82,
  clock: 0.72,
  'violin-screech': 0.70,
  musicbox: 0.66,
  'whisper-ghost': 0.76,
  cassette: 0.58,
  'piano-chime': 0.52,
};

const PACE_PROFILES = {
  slow: { rate: '-16%', pitch: '-9Hz' },
  normal: { rate: '-9%', pitch: '-6Hz' },
  tense: { rate: '-2%', pitch: '-4Hz' },
  whisper: { rate: '-19%', pitch: '-12Hz' },
  climax: { rate: '-4%', pitch: '-8Hz' },
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseArgs(argv) {
  const opts = {
    channel: 'truyen-ma',
    date: getTodayVN(),
    slot: 'night',
  };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--channel' && argv[i + 1]) opts.channel = argv[++i];
    else if (argv[i] === '--date' && argv[i + 1]) opts.date = argv[++i];
    else if (argv[i] === '--slot' && argv[i + 1]) opts.slot = argv[++i];
  }
  return opts;
}

function runFfmpeg(args, label) {
  const res = spawnSync(FFMPEG_BIN, args, { encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 });
  if (res.status !== 0) {
    throw new Error(`FFmpeg lỗi (${label}): ${(res.stderr || '').slice(-1000)}`);
  }
  return res.stderr || '';
}

function getAudioDurationSec(audioPath) {
  const res = spawnSync(FFMPEG_BIN, ['-i', audioPath], { encoding: 'utf8' });
  const stderr = res.stderr || '';
  const m = stderr.match(/Duration:\s*(\d+):(\d+):(\d+\.\d+)/);
  if (!m) return 2;
  return parseInt(m[1], 10) * 3600 + parseInt(m[2], 10) * 60 + parseFloat(m[3]);
}

function findFontPath(weight = 'bold') {
  return resolveDedicatedVietnameseFont(weight);
}

function escapeFilterPath(p) {
  return p.replace(/\\/g, '/').replace(/:/g, '\\:');
}

function sanitizeTtsText(text) {
  return String(text || '')
    .replace(/&/g, ' và ')
    .replace(/[<>{}\[\]_*#`~]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Tách từng beat thành các câu ngắn <= 230 ký tự để ngắt hơi tự nhiên & chống Edge TTS timeout
function splitBeatIntoSentences(text, maxChars = 230) {
  const clean = sanitizeTtsText(text);
  const sentences = clean.split(/(?<=[.!?…])\s+/).filter(Boolean);
  const out = [];
  let cur = '';
  for (const s of sentences) {
    if ((cur + ' ' + s).trim().length <= maxChars) {
      cur = (cur + ' ' + s).trim();
    } else {
      if (cur) out.push(cur);
      if (s.length <= maxChars) {
        cur = s;
      } else {
        const parts = s.split(/(?<=,)\s+/);
        let sub = '';
        for (const p of parts) {
          if ((sub + ' ' + p).trim().length <= maxChars) {
            sub = (sub + ' ' + p).trim();
          } else {
            if (sub) out.push(sub);
            sub = p.slice(0, maxChars);
          }
        }
        cur = sub;
      }
    }
  }
  if (cur) out.push(cur);
  return out.filter((c) => c.length > 0);
}

async function synthesizeGoogleFallback(text, outWav) {
  const subParts = splitBeatIntoSentences(text, 180);
  const mp3Bufs = [];
  for (const part of subParts) {
    const url =
      `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=vi&ttsspeed=0.85&q=` +
      encodeURIComponent(part);
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) throw new Error(`Google TTS HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 400) throw new Error('Google TTS trả về audio rỗng');
    mp3Bufs.push(buf);
  }
  const tmpMp3 = `${outWav}.g.mp3`;
  fs.writeFileSync(tmpMp3, Buffer.concat(mp3Bufs));
  // Hạ cao độ giọng dự phòng xuống trầm ấm để đồng điệu với giọng nam chính (không bị chói giọng nữ)
  runFfmpeg(
    [
      '-y', '-i', tmpMp3,
      '-af', 'asetrate=24000*0.78,aresample=44100,atempo=1.18',
      '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le',
      outWav,
    ],
    'google-pitch-match'
  );
  fs.unlinkSync(tmpMp3);
}

// Thu âm 1 đoạn truyện bằng lõi giọng đọc tự nhiên (Gemini 3.8 Native Audio TTS -> Python edge-tts -> fallback)
async function synthesizeSentence({ text, channelId, pace, voice, rate, pitch, outWav }) {
  const res = await synthesizeNaturalSpeech({
    text,
    channelId,
    pace: pace || 'normal',
    voice,
    rate,
    pitch,
    outPath: outWav,
  });
  return res.engine;
}

function makeSilenceWav(durationSec, outWav) {
  const dur = Math.max(0.2, Number(durationSec) || 0.5).toFixed(2);
  runFfmpeg(
    ['-y', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-t', dur, '-c:a', 'pcm_s16le', outWav],
    `silence-${dur}`
  );
}

// Lồng các hiệu ứng SFX đúng thời điểm vào track giọng kể của hồi + hậu kỳ giọng radio đêm khuya
function masterChapterAudioWithSfx({ rawVoiceWav, sfxEvents, outWav, isHorror = false }) {
  // Lọc các SFX thực sự tồn tại trên đĩa
  const validEvents = sfxEvents
    .map((ev) => ({
      ...ev,
      file: path.join(SFX_DIR, `${ev.sfx}.wav`),
      vol: SFX_VOLUMES[ev.sfx] || 0.62,
    }))
    .filter((ev) => fs.existsSync(ev.file));

  // Riêng Truyện Ma: tăng độ trầm ấm lồng ngực + sắc nét hơi thở thì thầm + vang phòng tối cực tinh tế (chuẩn MC Đình Soạn / Đất Đồng Radio)
  const voiceFilter = isHorror
    ? '[0:a]highpass=f=58,lowpass=f=11200,equalizer=f=115:t=q:w=1.1:g=2.8,equalizer=f=3600:t=q:w=1.3:g=1.4,aecho=0.86:0.84:55|130:0.15|0.08,alimiter=limit=0.94,volume=1.10[voice]'
    : '[0:a]highpass=f=65,lowpass=f=11500,equalizer=f=145:t=q:w=1.2:g=1.8,alimiter=limit=0.94,volume=1.08[voice]';

  if (validEvents.length === 0) {
    runFfmpeg(
      ['-y', '-i', rawVoiceWav, '-filter_complex', voiceFilter, '-map', '[voice]', '-ar', '44100', '-ac', '2', '-c:a', 'pcm_s16le', outWav],
      'master-voice-only'
    );
    return;
  }

  const inputs = ['-i', rawVoiceWav];
  const filters = [voiceFilter];
  const mixLabels = ['[voice]'];

  validEvents.forEach((ev, idx) => {
    const inputIdx = idx + 1;
    const delayMs = Math.max(0, Math.round(ev.offsetSec * 1000));
    const label = `[sfx${idx}]`;
    inputs.push('-i', ev.file);
    filters.push(`[${inputIdx}:a]volume=${ev.vol},adelay=${delayMs}|${delayMs}${label}`);
    mixLabels.push(label);
  });

  filters.push(
    `${mixLabels.join('')}amix=inputs=${mixLabels.length}:duration=first:dropout_transition=2:normalize=0,alimiter=limit=0.92[aout]`
  );

  runFfmpeg(
    ['-y', ...inputs, '-filter_complex', filters.join(';'), '-map', '[aout]', '-ar', '44100', '-ac', '2', '-c:a', 'pcm_s16le', outWav],
    'master-voice-sfx'
  );
}

function wrapText(text, maxCharsPerLine = 22) {
  const words = sanitizeDisplayText(text).replace(/\s+/g, ' ').trim().split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (const w of words) {
    if ((cur + ' ' + w).trim().length <= maxCharsPerLine) {
      cur = (cur + ' ' + w).trim();
    } else {
      if (cur) lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines.slice(0, 3).join('\n');
}

function renderThumbnail({ bgImage, storyName, badgeTitle, sourceBadge = '', fontPath, outJpg, badgeBg = '#991B1B', titleColor = '#FEF08A', bgHex = '#09090B' }) {
  const titleFile = `${outJpg}.title.txt`;
  const badgeFile = `${outJpg}.badge.txt`;
  const srcFile = `${outJpg}.src.txt`;
  fs.writeFileSync(titleFile, wrapText(sanitizeDisplayText(storyName).toUpperCase(), 22), 'utf8');
  fs.writeFileSync(badgeFile, sanitizeDisplayText(badgeTitle), 'utf8');
  if (sourceBadge) fs.writeFileSync(srcFile, sanitizeDisplayText(sourceBadge).toUpperCase(), 'utf8');

  const inputArgs = bgImage && fs.existsSync(bgImage)
    ? ['-i', bgImage]
    : ['-f', 'lavfi', '-i', `color=c=${bgHex}:s=1280x720:d=1`];

  const filters = [
    'scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720',
    'eq=brightness=-0.12:contrast=1.20:saturation=0.78',
    'drawbox=x=0:y=0:w=1280:h=720:color=black@0.42:t=fill',
    `drawbox=x=60:y=56:w=560:h=64:color=${badgeBg}@0.95:t=fill`,
  ];
  if (sourceBadge) {
    filters.push('drawbox=x=60:y=134:w=760:h=50:color=#0F172A@0.88:t=fill', 'drawbox=x=60:y=134:w=8:h=50:color=#FACC15:t=fill');
  }
  if (fontPath) {
    const escFont = escapeFilterPath(fontPath);
    filters.push(
      `drawtext=fontfile='${escFont}':textfile='${escapeFilterPath(badgeFile)}':expansion=none:fontcolor=white:fontsize=29:x=84:y=73`,
      ...(sourceBadge
        ? [`drawtext=fontfile='${escFont}':textfile='${escapeFilterPath(srcFile)}':expansion=none:fontcolor=#FDE047:fontsize=23:x=84:y=147`]
        : []),
      `drawtext=fontfile='${escFont}':textfile='${escapeFilterPath(titleFile)}':expansion=none:fontcolor=${titleColor}:fontsize=64:line_spacing=16:borderw=4:bordercolor=black:shadowcolor=black@0.9:shadowx=4:shadowy=4:x=64:y=${sourceBadge ? 230 : 215}`
    );
  }

  runFfmpeg([...inputArgs, '-vf', filters.join(','), '-frames:v', '1', '-q:v', '2', '-y', outJpg], 'thumbnail');
  fs.unlinkSync(titleFile);
  fs.unlinkSync(badgeFile);
  if (fs.existsSync(srcFile)) fs.unlinkSync(srcFile);
}

async function buildStoryVideo() {
  const opts = parseArgs(process.argv.slice(2));
  const contentConfig = loadChannelConfig(opts.channel);
  const runKey = `${opts.channel}-${opts.date}-${opts.slot}`;
  const dayDir = path.join(ROOT_DIR, 'output', runKey);
  const storyPath = path.join(dayDir, 'story.json');

  if (!fs.existsSync(storyPath)) {
    throw new Error(`Không tìm thấy ${storyPath}. Hãy chạy generate-story.mjs trước.`);
  }

  const story = JSON.parse(fs.readFileSync(storyPath, 'utf8'));
  const workDir = path.join(dayDir, 'work');
  fs.mkdirSync(workDir, { recursive: true });

  const fontPath = findFontPath('bold');
  const thumbFontPath = findFontPath('extrabold');
  const voice = story.voice || contentConfig.voice || 'vi-VN-NamMinhNeural';
  const bgmFile = path.join(ROOT_DIR, contentConfig.bgm_file || 'assets/bgm-horror.mp3');
  const bgmVol = Number(contentConfig.bgm_volume ?? 0.30);
  const themeBadgeBg = contentConfig.theme_badge_bg || '#991B1B';
  const themeAccent = contentConfig.theme_accent || '#F87171';
  const themeTitleColor = contentConfig.theme_title_color || '#FEF08A';
  const themeBg = contentConfig.theme_bg || '#09090B';
  const introSfx = contentConfig.theme_intro_sfx || 'bell';
  const transSfx = contentConfig.theme_transition_sfx || 'stinger';
  const channelUpper = sanitizeDisplayText(contentConfig.page_name || 'ĐÊM KHUYA KỂ CHUYỆN MA').toUpperCase();

  const segmentFiles = [];
  let totalSec = 0;
  let totalSfxPlaced = 0;
  let totalGoogleFallbacks = 0;

  console.log(`🎙️ [1/3] Đang thu âm giọng radio có nhịp điệu & lồng SFX cho ${story.chapters.length} hồi...`);

  for (let i = 0; i < story.chapters.length; i++) {
    const ch = story.chapters[i];
    const chIdx = i + 1;
    // Tương thích ngược nếu story.json cũ chỉ có narration mà chưa có beats
    const beats =
      Array.isArray(ch.beats) && ch.beats.length > 0
        ? ch.beats
        : [{ text: ch.narration, pace: 'normal', pause_after: 1.0, sfx: chIdx === 1 ? 'bell' : 'stinger' }];

    const wavParts = [];
    const sfxEvents = [];
    let cursorSec = 0;

    // Mở đầu mỗi hồi có khoảng thở nhẹ + hiệu ứng chuyển hồi riêng theo kênh
    const introPause = path.join(workDir, `ch${chIdx}-intro.wav`);
    makeSilenceWav(chIdx === 1 ? 1.4 : 0.9, introPause);
    wavParts.push(introPause);
    sfxEvents.push({ sfx: chIdx === 1 ? introSfx : transSfx, offsetSec: 0.15 });
    cursorSec += chIdx === 1 ? 1.4 : 0.9;

    let partCounter = 0;
    let chGoogleCount = 0;

    for (let bIdx = 0; bIdx < beats.length; bIdx++) {
      const beat = beats[bIdx];
      const profile = PACE_PROFILES[beat.pace] || PACE_PROFILES.normal;
      // Gom đoạn dài đến 620 ký tự để Gemini 3.8 TTS giữ trọn mạch cảm xúc & tiết kiệm quota
      const sentences = splitBeatIntoSentences(beat.text, 620);

      // Ghi nhận thời điểm đặt SFX ngay đầu beat (hoặc sau 0.3s để hòa vào lời kể tự nhiên)
      if (beat.sfx && beat.sfx !== 'none' && !(bIdx === 0 && (beat.sfx === 'bell' || beat.sfx === 'stinger'))) {
        sfxEvents.push({ sfx: beat.sfx, offsetSec: Math.max(0, cursorSec - 0.1) });
      }

      for (let sIdx = 0; sIdx < sentences.length; sIdx++) {
        partCounter++;
        const sentWav = path.join(workDir, `ch${chIdx}-p${partCounter}.wav`);
        const engine = await synthesizeSentence({
          text: sentences[sIdx],
          channelId: opts.channel,
          pace: beat.pace || 'normal',
          voice,
          rate: profile.rate,
          pitch: profile.pitch,
          outWav: sentWav,
        });
        if (engine === 'google-emergency') {
          chGoogleCount++;
          totalGoogleFallbacks++;
        }
        const dur = getAudioDurationSec(sentWav);
        wavParts.push(sentWav);
        cursorSec += dur;

        // Nhịp ngắt hơi tự nhiên 0.32s giữa các câu trong cùng một beat
        if (sIdx < sentences.length - 1) {
          const breathWav = path.join(workDir, `ch${chIdx}-br${partCounter}.wav`);
          makeSilenceWav(0.32, breathWav);
          wavParts.push(breathWav);
          cursorSec += 0.32;
        }
      }

      // Khoảng lặng kịch tính sau mỗi beat theo đúng nhịp kể của AI
      const pauseSec = Math.max(0.55, Math.min(2.0, Number(beat.pause_after) || 0.9));
      const beatPauseWav = path.join(workDir, `ch${chIdx}-bp${bIdx}.wav`);
      makeSilenceWav(pauseSec, beatPauseWav);
      wavParts.push(beatPauseWav);
      cursorSec += pauseSec;
    }

    // Khoảng lặng dư âm 1.6s cuối hồi
    const outroPause = path.join(workDir, `ch${chIdx}-outro.wav`);
    makeSilenceWav(1.6, outroPause);
    wavParts.push(outroPause);
    cursorSec += 1.6;

    // Ghép toàn bộ giọng đọc thô của hồi
    const audioListPath = path.join(workDir, `ch${chIdx}-audio.txt`);
    fs.writeFileSync(audioListPath, wavParts.map((f) => `file '${f.replace(/\\/g, '/')}'`).join('\n'), 'ascii');
    const rawVoiceWav = path.join(workDir, `ch${chIdx}-raw.wav`);
    runFfmpeg(['-y', '-f', 'concat', '-safe', '0', '-i', audioListPath, '-c', 'copy', rawVoiceWav], `concat-ch${chIdx}`);

    // Hậu kỳ giọng radio trầm ấm + lồng SFX đúng dấu mốc thời gian
    const isHorrorChannel = opts.channel === 'truyen-ma' && contentConfig.story_mode !== 'nostalgia_8x';
    const masteredAudioWav = path.join(workDir, `ch${chIdx}-master.wav`);
    masterChapterAudioWithSfx({ rawVoiceWav, sfxEvents, outWav: masteredAudioWav, isHorror: isHorrorChannel });

    const chDur = getAudioDurationSec(masteredAudioWav);
    totalSec += chDur;
    totalSfxPlaced += sfxEvents.length;
    console.log(
      `  ✅ Hồi ${chIdx}/${story.chapters.length} ("${ch.chapter_title}"): ${chDur.toFixed(1)}s (${beats.length} nhịp, ${sfxEvents.length} SFX${chGoogleCount ? `, ${chGoogleCount} cứu hộ` : ', giọng AI tự nhiên'})`
    );

    // Dựng clip hình 16:9 HD (1280x720) kèm tên truyện + tên hồi
    const imgFull = ch.image_path ? path.join(dayDir, ch.image_path) : '';
    const hasImg = Boolean(imgFull && fs.existsSync(imgFull));
    const badgeFile = path.join(workDir, `ch${chIdx}-badge.txt`);
    const titleFile = path.join(workDir, `ch${chIdx}-title.txt`);
    const chLabelFile = path.join(workDir, `ch${chIdx}-label.txt`);

    const topLine = story.source_badge
      ? `${story.badge_title}  |  ${story.source_badge}`
      : `${story.badge_title} | ${channelUpper}`;
    fs.writeFileSync(badgeFile, sanitizeDisplayText(topLine), 'utf8');
    fs.writeFileSync(titleFile, sanitizeDisplayText(story.story_name), 'utf8');
    fs.writeFileSync(chLabelFile, sanitizeDisplayText(ch.chapter_title), 'utf8');

    const isNostalgia8x = opts.channel === 'ky-uc-8x-radio' || contentConfig.story_mode === 'nostalgia_8x';
    const storyGrade = isNostalgia8x
      ? 'colorbalance=rs=0.05:gs=0.02:bs=-0.05:rm=0.04:bm=-0.04,eq=brightness=-0.06:contrast=1.10:saturation=0.86,noise=alls=5:allf=t+u,vignette=PI/4.8'
      : 'eq=brightness=-0.12:contrast=1.15:saturation=0.82';
    const bg169Filter = hasImg
      ? buildSmartLandscapeBgFilter({ filePath: imgFull, gradeFilter: storyGrade, outW: 1280, outH: 720, fps: 15 })
      : `[0:v]${storyGrade},setsar=1[bg169]`;
    const vfParts = [
      'drawbox=x=0:y=0:w=1280:h=86:color=black@0.68:t=fill',
      'drawbox=x=0:y=612:w=1280:h=108:color=black@0.76:t=fill',
      `drawbox=x=42:y=628:w=6:h=72:color=${themeBadgeBg}:t=fill`,
    ];
    if (fontPath) {
      const escFont = escapeFilterPath(fontPath);
      vfParts.push(
        `drawtext=fontfile='${escFont}':textfile='${escapeFilterPath(badgeFile)}':expansion=none:fontcolor=${themeAccent}:fontsize=22:x=42:y=28`,
        `drawtext=fontfile='${escFont}':textfile='${escapeFilterPath(titleFile)}':expansion=none:fontcolor=${themeTitleColor}:fontsize=30:x=64:y=630`,
        `drawtext=fontfile='${escFont}':textfile='${escapeFilterPath(chLabelFile)}':expansion=none:fontcolor=#E2E8F0:fontsize=22:x=64:y=672`
      );
    }

    const segMp4 = path.join(workDir, `seg-${chIdx}.mp4`);
    const inputArgs = hasImg
      ? ['-loop', '1', '-framerate', '15', '-t', chDur.toFixed(2), '-i', imgFull]
      : ['-f', 'lavfi', '-i', `color=c=#09090B:s=1280x720:r=15:d=${chDur.toFixed(2)}`];

    // Sóng âm thanh phát thanh trực tiếp chuẩn Radio Đêm Khuya (cột phải bảng chân trang) + thanh tiến độ hồi
    const storyFollowOps =
      chIdx === story.chapters.length
        ? buildFollowCtaFilters({
            workDir,
            prefix: 'st-fcta',
            fontPath: resolveDedicatedVietnameseFont('extrabold'),
            totalDurationSec: chDur,
            showLastSec: Math.min(10.0, chDur),
            isLandscape: true,
            headline: 'BẤM ĐĂNG KÝ KÊNH & BẬT CHUÔNG NGAY!',
            subline:
              opts.channel === 'ky-uc-8x-radio'
                ? 'ĐÓN SỐ RADIO TÂM SỰ 8X MỚI LÚC 20H MỖI TỐI'
                : 'ĐÓN NGHE TRUYỆN MA MỚI LÚC 21H MỖI ĐÊM',
          })
        : [];
    const segFc = [
      bg169Filter,
      `[bg169]${vfParts.join(',')},` +
        `drawbox=x=0:y=0:w=iw:h=6:color=white@0.18:t=fill,` +
        `drawbox=x=0:y=0:w='iw*min(1,t/${chDur.toFixed(3)})':h=6:color=${themeAccent}@0.95:t=fill` +
        `${storyFollowOps.length ? ',' + storyFollowOps.join(',') : ''}[vbase]`,
      `[1:a]volume=2.4,showwaves=s=380x44:mode=cline:scale=sqrt:draw=full:rate=15:colors=${themeAccent}|${themeTitleColor},format=rgba[wave]`,
      `[vbase][wave]overlay=x=860:y=642[vout]`,
    ].join(';');

    runFfmpeg(
      [
        '-y',
        ...inputArgs,
        '-i', masteredAudioWav,
        '-filter_complex', segFc,
        '-map', '[vout]',
        '-map', '1:a',
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '24',
        '-pix_fmt', 'yuv420p', '-r', '15',
        '-c:a', 'aac', '-b:a', '160k',
        '-shortest',
        segMp4,
      ],
      `render-seg-${chIdx}`
    );
    segmentFiles.push(segMp4);
  }

  // Bước 2: Ghép trọn bộ các hồi + trộn nền mưa đêm stereo có auto-ducking theo giọng kể
  console.log(
    `🎬 [2/3] Đang ghép ${segmentFiles.length} hồi (~${(totalSec / 60).toFixed(1)} phút, ${totalSfxPlaced} hiệu ứng SFX) + nhạc nền mưa đêm auto-ducking...`
  );
  const segListPath = path.join(workDir, 'segments.txt');
  fs.writeFileSync(segListPath, segmentFiles.map((f) => `file '${f.replace(/\\/g, '/')}'`).join('\n'), 'ascii');
  const rawFullMp4 = path.join(workDir, 'story-no-bgm.mp4');
  runFfmpeg(['-y', '-f', 'concat', '-safe', '0', '-i', segListPath, '-c', 'copy', rawFullMp4], 'concat-segments');

  const finalMp4 = path.join(dayDir, 'story.mp4');
  if (fs.existsSync(bgmFile)) {
    // Sidechain ducking: nhạc mưa đêm tự hạ nhẹ khi có giọng nói và nổi rõ hơn trong những khoảng lặng rùng rợn!
    runFfmpeg(
      [
        '-y',
        '-i', rawFullMp4,
        '-stream_loop', '-1', '-i', bgmFile,
        '-filter_complex',
        [
          '[0:a]asplit=2[voice_main][voice_sc]',
          `[1:a]volume=${bgmVol}[bgm_raw]`,
          '[bgm_raw][voice_sc]sidechaincompress=threshold=0.03:ratio=4:attack=25:release=450[bgm_ducked]',
          '[voice_main][bgm_ducked]amix=inputs=2:duration=first:dropout_transition=3:normalize=0,alimiter=limit=0.95[aout]',
        ].join(';'),
        '-map', '0:v',
        '-map', '[aout]',
        '-c:v', 'copy',
        '-c:a', 'aac', '-b:a', '160k',
        '-movflags', '+faststart',
        finalMp4,
      ],
      'mix-horror-bgm-ducking'
    );
  } else {
    fs.copyFileSync(rawFullMp4, finalMp4);
  }

  // Bước 3: Dựng ảnh bìa Thumbnail 16:9
  const firstImg = story.chapters[0]?.image_path ? path.join(dayDir, story.chapters[0].image_path) : '';
  const thumbPath = path.join(dayDir, 'thumbnail.jpg');
  renderThumbnail({
    bgImage: firstImg,
    storyName: story.story_name,
    badgeTitle: story.badge_title,
    sourceBadge: story.source_badge || '',
    fontPath: thumbFontPath,
    outJpg: thumbPath,
    badgeBg: themeBadgeBg,
    titleColor: themeTitleColor,
    bgHex: themeBg,
  });

  fs.rmSync(workDir, { recursive: true, force: true });

  const finalSizeMb = (fs.statSync(finalMp4).size / (1024 * 1024)).toFixed(2);
  console.log(
    `✅ [3/3] Dựng xong Truyện Ma Radio HD: ${finalMp4} (${finalSizeMb} MB, ${(totalSec / 60).toFixed(1)} phút, ${totalSfxPlaced} SFX, ${totalGoogleFallbacks} fallback) + thumbnail.jpg!`
  );
  process.exit(0);
}

buildStoryVideo().catch((err) => {
  console.error('❌ Lỗi khi dựng video Truyện Ma Dài:', err.message);
  process.exit(1);
});
