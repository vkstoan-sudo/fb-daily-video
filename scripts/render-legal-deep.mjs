/**
 * Dựng trọn bộ 3 sản phẩm Phân Tích Pháp Lý Chuyên Sâu BLHS 2026 & Luật Mới (19:30 VN):
 *  1. legal-poster.png (1080x1080): Poster Tóm Tắt Luật 2026 (3 Điểm Mới Cốt Lõi + 3 Điều Cần Tránh/Tự Bảo Vệ)
 *  2. reel.mp4 (1080x1920, ~90-105s): Reels Tranh Luận 8 cảnh đổi màu phân mục + Video chuyển động thật + Phụ đề CapCut + Nút Follow
 *  3. deep-analysis.mp4 (1280x720, ~6-9 phút, khóa an toàn <14p): Chương trình Phân tích Pháp lý 6 Chương (ảnh thật + sóng âm thanh live + thẻ điều luật sáng đèn theo từng ý + Thumbnail 1.5s mở đầu)
 *
 * Cách dùng:
 *  node scripts/render-legal-deep.mjs --date 2026-12-28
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
import { buildSyncedCaptionFilters } from './caption-utils.mjs';
import { buildFollowCtaFilters } from './follow-cta-utils.mjs';
import { buildSmartPortraitBgFilter } from './media-frame-utils.mjs';

dotenv.config({ path: path.join(ROOT_DIR, '.env') });

const FFMPEG_BIN =
  process.platform === 'linux' && fs.existsSync('/usr/bin/ffmpeg')
    ? '/usr/bin/ffmpeg'
    : ffmpegPath;

const SFX_DIR = path.join(ROOT_DIR, 'assets', 'sfx');
const SFX_VOL = {
  gavel: 0.30,
  stinger: 0.24,
  whoosh: 0.22,
  pop: 0.22,
  ding: 0.26,
};

function parseArgs(argv) {
  const opts = { channel: 'luat-doi-song', date: getTodayVN() };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--channel' && argv[i + 1]) opts.channel = argv[++i];
    else if (argv[i] === '--date' && argv[i + 1]) opts.date = argv[++i];
  }
  return opts;
}

function runFfmpeg(args, label) {
  const res = spawnSync(FFMPEG_BIN, args, { encoding: 'utf8', maxBuffer: 60 * 1024 * 1024 });
  if (res.status !== 0) {
    throw new Error(`FFmpeg lỗi (${label}): ${(res.stderr || '').slice(-1000)}`);
  }
  return res.stderr || '';
}

function getAudioDurationSec(filePath) {
  const res = spawnSync(FFMPEG_BIN, ['-i', filePath], { encoding: 'utf8' });
  const m = (res.stderr || '').match(/Duration:\s*(\d+):(\d+):(\d+\.\d+)/);
  if (!m) return 4;
  return parseInt(m[1], 10) * 3600 + parseInt(m[2], 10) * 60 + parseFloat(m[3]);
}

function esc(p) {
  return p.replace(/\\/g, '/').replace(/:/g, '\\:');
}

function wrapLines(text, maxChars, maxLines) {
  const words = sanitizeDisplayText(text).replace(/\s+/g, ' ').trim().split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (const w of words) {
    if (!cur) cur = w;
    else if ((cur + ' ' + w).length <= maxChars) cur += ' ' + w;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines.slice(0, maxLines).join('\n');
}

function sanitizeTts(text) {
  return String(text || '')
    .replace(/&/g, ' và ')
    .replace(/[<>{}\[\]_*#`~]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitSentences(text, maxChars = 560) {
  const clean = sanitizeTts(text);
  const sents = clean.split(/(?<=[.!?…])\s+/).filter(Boolean);
  const out = [];
  let cur = '';
  for (const s of sents) {
    if ((cur + ' ' + s).trim().length <= maxChars) {
      cur = (cur + ' ' + s).trim();
    } else {
      if (cur) out.push(cur);
      cur = s.length <= maxChars ? s : s.slice(0, maxChars);
    }
  }
  if (cur) out.push(cur);
  return out.filter(Boolean);
}

async function synthesizeNarratedTrack({
  text,
  voice,
  rate,
  pace = 'normal',
  sfxName,
  pauseAfter = 0.42,
  workDir,
  prefix,
  outWav,
}) {
  const sents = splitSentences(text, 560);
  const parts = [];
  for (let i = 0; i < sents.length; i++) {
    const w = path.join(workDir, `${prefix}-s${i}.wav`);
    await synthesizeNaturalSpeech({
      text: sents[i],
      channelId: 'luat-doi-song',
      pace,
      voice,
      rate,
      pitch: '+0Hz',
      outPath: w,
    });
    parts.push(w);
    if (i < sents.length - 1) {
      const br = path.join(workDir, `${prefix}-br${i}.wav`);
      runFfmpeg(['-y', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-t', '0.26', '-c:a', 'pcm_s16le', br], 'br');
      parts.push(br);
    }
  }
  const pad = path.join(workDir, `${prefix}-pad.wav`);
  runFfmpeg(['-y', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-t', String(pauseAfter), '-c:a', 'pcm_s16le', pad], 'pad');
  parts.push(pad);

  const listFile = path.join(workDir, `${prefix}-list.txt`);
  fs.writeFileSync(listFile, parts.map((f) => `file '${f.replace(/\\/g, '/')}'`).join('\n'), 'ascii');
  const rawWav = path.join(workDir, `${prefix}-raw.wav`);
  runFfmpeg(['-y', '-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy', rawWav], `cat-${prefix}`);

  const voiceEq =
    'highpass=f=68,lowpass=f=12000,equalizer=f=150:t=q:w=1.2:g=1.4,equalizer=f=2800:t=q:w=1.2:g=0.9,alimiter=limit=0.94,volume=1.08';
  const sfxFile = sfxName ? path.join(SFX_DIR, `${sfxName}.wav`) : '';

  if (sfxFile && fs.existsSync(sfxFile)) {
    const vol = SFX_VOL[sfxName] || 0.24;
    runFfmpeg(
      [
        '-y', '-i', rawWav, '-i', sfxFile,
        '-filter_complex',
        `[0:a]aresample=44100,aformat=channel_layouts=stereo,${voiceEq},adelay=110|110[v];` +
          `[1:a]aresample=44100,aformat=channel_layouts=stereo,volume=${vol}[s];` +
          `[v][s]amix=inputs=2:duration=first:dropout_transition=1:normalize=0,alimiter=limit=0.94[a]`,
        '-map', '[a]', '-ar', '44100', '-ac', '2', '-c:a', 'pcm_s16le',
        outWav,
      ],
      `sfx-${prefix}`
    );
  } else {
    runFfmpeg(
      ['-y', '-i', rawWav, '-af', `aresample=44100,aformat=channel_layouts=stereo,${voiceEq}`, '-ar', '44100', '-ac', '2', '-c:a', 'pcm_s16le', outWav],
      `eq-${prefix}`
    );
  }
  return getAudioDurationSec(outWav);
}

function resolveFile(dayDir, relPath) {
  if (!relPath) return null;
  const full = path.isAbsolute(relPath) ? relPath : path.join(dayDir, relPath);
  return fs.existsSync(full) ? full : null;
}

function resolveSectionColor(sectionTag, idx) {
  const s = String(sectionTag || '').toUpperCase();
  if (/TÌNH HUỐNG|GÂY SỐC/.test(s)) return '#DC2626';
  if (/LUẬT CŨ|THỰC TẾ/.test(s)) return '#475569';
  if (/ĐIỂM MỚI|CĂN CỨ|BLHS|LUẬT 2026/.test(s)) return '#1D4ED8';
  if (/RANH GIỚI|CẤU THÀNH|CHẾ TÀI|HỆ LỤY|HÌNH PHẠT/.test(s)) return '#B45309';
  if (/ỦNG HỘ/.test(s)) return '#047857';
  if (/PHẢN BIỆN|BĂN KHOĂN/.test(s)) return '#C2410C';
  if (/BẢO VỆ|TRANH LUẬN/.test(s)) return '#6D28D9';
  return ['#DC2626', '#475569', '#1D4ED8', '#B45309', '#047857', '#C2410C', '#6D28D9'][idx % 7];
}

function resolveChapterPalette(theme, idx, total) {
  if (idx === total - 1 || theme === 'emerald') return { accent: '#10B981', hdrBg: '#065F46', wave: '#10B981|#FACC15' };
  if (theme === 'blue') return { accent: '#3B82F6', hdrBg: '#1E3A8A', wave: '#60A5FA|#FACC15' };
  if (theme === 'amber') return { accent: '#F59E0B', hdrBg: '#78350F', wave: '#FACC15|#FB923C' };
  if (theme === 'purple') return { accent: '#A855F7', hdrBg: '#581C87', wave: '#C084FC|#FACC15' };
  return { accent: '#DC2626', hdrBg: '#7F1D1D', wave: '#FACC15|#EF4444' };
}

function renderLegalPoster({ data, workDir, outPng }) {
  const extraFont = resolveDedicatedVietnameseFont('extrabold');
  const boldFont = resolveDedicatedVietnameseFont('bold');
  const writeTxt = (k, v) => {
    const p = path.join(workDir, `poster-${k}.txt`);
    fs.writeFileSync(p, sanitizeDisplayText(v), 'utf8');
    return p;
  };

  const lp = data.legal_poster || {};
  const newPts = Array.isArray(lp.new_points) ? lp.new_points : [];
  const avoidPts = Array.isArray(lp.avoid_rules) ? lp.avoid_rules : [];

  const hdrTxt = writeTxt('hdr', `PHÂN TÍCH PHÁP LÝ 2026  |  ${data.date_display}`);
  const badgeTxt = writeTxt('badge', String(data.law_badge || 'BỘ LUẬT HÌNH SỰ 2026').toUpperCase().slice(0, 44));
  const headTxt = writeTxt('head', wrapLines(data.short_headline || data.dossier?.headline, 28, 2));
  const sec1Hdr = writeTxt('s1h', '3 ĐIỂM MỚI PHÁP LÝ CỐT LÕI');
  const sec1Body = writeTxt(
    's1b',
    newPts.slice(0, 3).map((x, i) => `${i + 1}. ${wrapLines(x, 42, 2)}`).join('\n')
  );
  const sec2Hdr = writeTxt('s2h', '3 NGUYÊN TẮC TỰ BẢO VỆ NGAY');
  const sec2Body = writeTxt(
    's2b',
    avoidPts.slice(0, 3).map((x, i) => `${i + 1}. ${wrapLines(x, 42, 2)}`).join('\n')
  );
  const footTxt = writeTxt('foot', `${data.law_ref_short || 'Luật & Đời Sống 24/7'}  |  Bình luận quan điểm bên dưới!`);

  const vf = [
    'drawbox=x=0:y=0:w=1080:h=1080:color=#071121:t=fill',
    'drawbox=x=0:y=0:w=1080:h=96:color=#1E3A8A:t=fill',
    'drawbox=x=0:y=92:w=1080:h=6:color=#FACC15:t=fill',
    'drawbox=x=52:y=118:w=976:h=52:color=#B91C1C:t=fill',
    'drawbox=x=52:y=188:w=976:h=142:color=#0F172A:t=fill',
    'drawbox=x=52:y=188:w=10:h=142:color=#FACC15:t=fill',
    // Khối 1: 3 Điểm mới
    'drawbox=x=52:y=354:w=976:h=292:color=#0F172A:t=fill',
    'drawbox=x=52:y=354:w=976:h=52:color=#1D4ED8:t=fill',
    'drawbox=x=52:y=354:w=976:h=292:color=#3B82F6:t=3',
    // Khối 2: 3 Nguyên tắc tự bảo vệ
    'drawbox=x=52:y=668:w=976:h=292:color=#0F172A:t=fill',
    'drawbox=x=52:y=668:w=976:h=52:color=#047857:t=fill',
    'drawbox=x=52:y=668:w=976:h=292:color=#10B981:t=3',
    // Footer
    'drawbox=x=0:y=986:w=1080:h=94:color=#111827:t=fill',
    'drawbox=x=0:y=986:w=1080:h=4:color=#FACC15:t=fill',
    `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(hdrTxt)}':expansion=none:fontcolor=white:fontsize=30:x=(w-text_w)/2:y=30`,
    `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(badgeTxt)}':expansion=none:fontcolor=#FEF08A:fontsize=25:x=(w-text_w)/2:y=131`,
    `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(headTxt)}':expansion=none:fontcolor=white:fontsize=38:line_spacing=12:x=84:y=208`,
    `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(sec1Hdr)}':expansion=none:fontcolor=white:fontsize=26:x=82:y=366`,
    `drawtext=fontfile='${esc(boldFont)}':textfile='${esc(sec1Body)}':expansion=none:fontcolor=#E2E8F0:fontsize=25:line_spacing=14:x=82:y=426`,
    `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(sec2Hdr)}':expansion=none:fontcolor=white:fontsize=26:x=82:y=680`,
    `drawtext=fontfile='${esc(boldFont)}':textfile='${esc(sec2Body)}':expansion=none:fontcolor=#D1FAE5:fontsize=25:line_spacing=14:x=82:y=740`,
    `drawtext=fontfile='${esc(boldFont)}':textfile='${esc(footTxt)}':expansion=none:fontcolor=#FACC15:fontsize=24:x=(w-text_w)/2:y=1020`,
  ].join(',');

  runFfmpeg(['-y', '-f', 'lavfi', '-i', 'color=c=#071121:s=1080x1080:d=1', '-vf', vf, '-frames:v', '1', outPng], 'legal-poster');
}

function renderReelSceneClip({ data, scene, sceneIdx, totalScenes, dur, wavPath, dayDir, workDir, outMp4 }) {
  const extraFont = resolveDedicatedVietnameseFont('extrabold');
  const boldFont = resolveDedicatedVietnameseFont('bold');
  const fps = 30;
  const totalFrames = Math.max(30, Math.ceil(dur * fps));

  const bgVid = resolveFile(dayDir, scene.videoFile);
  const bgImg = resolveFile(dayDir, scene.imageFile);

  const writeTxt = (k, v) => {
    const p = path.join(workDir, `r${sceneIdx}-${k}.txt`);
    fs.writeFileSync(p, sanitizeDisplayText(v), 'utf8');
    return p;
  };

  const topTxt = writeTxt('top', `PHÂN TÍCH LUẬT 2026 #${String(data.episode || 1).padStart(2, '0')}`);
  const stagTxt = writeTxt('stag', `${sceneIdx + 1}/${totalScenes} | ${String(scene.section_tag || 'PHÂN TÍCH PHÁP LÝ').toUpperCase()}`);
  const stagColor = resolveSectionColor(scene.section_tag, sceneIdx);
  const kfTxt = writeTxt('kf', wrapLines(sceneIdx === 0 ? (scene.subtitle || data.short_headline) : (scene.key_fact || scene.subtitle || ''), 24, 3));

  const inputs = [];
  const filters = [];

  if (bgVid) {
    inputs.push('-stream_loop', '-1', '-i', bgVid);
    filters.push(
      buildSmartPortraitBgFilter({
        filePath: bgVid,
        isVideo: true,
        fps,
        totalFrames,
        sceneIndex: sceneIdx,
        borderColor: '#FACC15@0.88',
        maxFrameW: 996,
        maxFrameH: 604,
        centerY: 855,
      }).filterStr
    );
  } else if (bgImg) {
    inputs.push('-loop', '1', '-t', dur.toFixed(2), '-i', bgImg);
    filters.push(
      buildSmartPortraitBgFilter({
        filePath: bgImg,
        isVideo: false,
        fps,
        totalFrames,
        sceneIndex: sceneIdx,
        borderColor: '#FACC15@0.88',
        maxFrameW: 996,
        maxFrameH: 604,
        centerY: 855,
      }).filterStr
    );
  } else {
    inputs.push('-f', 'lavfi', '-i', `color=c=#0F172A:s=1080x1920:r=${fps}:d=${dur.toFixed(2)}`);
    filters.push('[0:v]setsar=1[bg]');
  }

  inputs.push('-i', wavPath);

  const captionOps = buildSyncedCaptionFilters({
    narration: scene.narration || '',
    fallbackSubtitle: scene.subtitle || '',
    speechStartSec: 0.11,
    speechDurationSec: Math.max(0.9, dur - 0.28),
    totalClipSec: dur,
    fontPath: extraFont,
    workDir,
    prefix: `lr-s${sceneIdx}`,
    yExpr: 'h*0.64',
    fontSize: 54,
    highlightColor: '#FACC15',
    baseColor: '#FFFFFF',
    boxColor: 'black@0.80',
    maxWordsPerChunk: 5,
    maxCharsPerLine: 20,
  });

  const ops = [
    'drawbox=x=0:y=0:w=iw:h=ih:color=#020617@0.12:t=fill',
    'drawbox=x=0:y=ih*0.615:w=iw:h=ih*0.23:color=#020617@0.32:t=fill',
    `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(topTxt)}':expansion=none:fontcolor=white:fontsize=40:x=(w-text_w)/2:y=156:box=1:boxcolor=#B91C1C@0.96:boxborderw=18`,
    `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(stagTxt)}':expansion=none:fontcolor=white:fontsize=34:x=(w-text_w)/2:y=248:box=1:boxcolor=${stagColor}@0.96:boxborderw=14`,
    `drawtext=fontfile='${esc(sceneIdx === 0 ? extraFont : boldFont)}':textfile='${esc(kfTxt)}':expansion=none:fontcolor=#FEF08A:fontsize=${sceneIdx === 0 ? 48 : 38}:line_spacing=12:x=(w-text_w)/2:y=334:box=1:boxcolor=#0F172A@0.84:boxborderw=18:borderw=2:bordercolor=black@0.90`,
    ...captionOps,
  ];

  if (sceneIdx === totalScenes - 1) {
    const ctaTxt = writeTxt('cta', 'CHỌN PHE 1 HAY 2? BÌNH LUẬN NGAY!');
    ops.push(
      `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(ctaTxt)}':expansion=none:fontcolor=white:fontsize=34:x=(w-text_w)/2:y=h*0.81:box=1:boxcolor=#B91C1C@0.96:boxborderw=18`,
      ...buildFollowCtaFilters({
        workDir,
        prefix: `lr-cta${sceneIdx}`,
        fontPath: extraFont,
        totalDurationSec: dur,
        showLastSec: Math.min(4.0, dur),
        isLandscape: false,
        headline: 'BẤM THEO DÕI / ĐĂNG KÝ NGAY!',
        subline: 'ĐÓN BẢN PHÂN TÍCH LUẬT 2026 MỖI TỐI',
      })
    );
  }

  filters.push(`[bg]${ops.join(',')}[vout]`);

  runFfmpeg(
    [
      '-y', ...inputs,
      '-filter_complex', filters.join(';'),
      '-map', '[vout]', '-map', '1:a',
      '-t', dur.toFixed(2),
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22', '-pix_fmt', 'yuv420p', '-r', String(fps),
      '-c:a', 'aac', '-b:a', '128k', '-ar', '44100', '-ac', '2',
      '-movflags', '+faststart',
      outMp4,
    ],
    `legal-reel-s${sceneIdx}`
  );
}

function renderThumbnail16x9({ data, dayDir, workDir, outJpg }) {
  const extraFont = resolveDedicatedVietnameseFont('extrabold');
  const firstImg = resolveFile(dayDir, data.deep_broadcast?.chapters?.[0]?.imageFile);

  const writeTxt = (k, v) => {
    const p = path.join(workDir, `thumb-${k}.txt`);
    fs.writeFileSync(p, sanitizeDisplayText(v), 'utf8');
    return p;
  };
  const topTxt = writeTxt('top', `PHÂN TÍCH PHÁP LÝ CHUYÊN SÂU  |  ${data.date_display}`);
  const badgeTxt = writeTxt('badge', String(data.law_badge || 'BỘ LUẬT HÌNH SỰ 2026').toUpperCase().slice(0, 48));
  const mainTxt = writeTxt('main', wrapLines(data.short_headline || data.dossier?.headline, 24, 3));
  const botTxt = writeTxt('bot', `${data.law_ref_short || 'BLHS 2026'}  |  SO SÁNH LUẬT CŨ & TRANH LUẬN 2 CHIỀU`);

  const inputs = firstImg
    ? ['-i', firstImg]
    : ['-f', 'lavfi', '-i', 'color=c=#081020:s=1280x720:d=1'];

  const vf = [
    firstImg ? 'scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720,eq=brightness=-0.22:contrast=1.22' : 'copy',
    'drawbox=x=0:y=0:w=1280:h=720:color=#020617@0.60:t=fill',
    'drawbox=x=0:y=0:w=1280:h=88:color=#1E3A8A:t=fill',
    'drawbox=x=0:y=84:w=1280:h=6:color=#FACC15:t=fill',
    'drawbox=x=66:y=116:w=1148:h=56:color=#FACC15:t=fill',
    'drawbox=x=66:y=574:w=1148:h=96:color=#B91C1C:t=fill',
    'drawbox=x=66:y=574:w=1148:h=6:color=#FACC15:t=fill',
    `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(topTxt)}':expansion=none:fontcolor=white:fontsize=33:x=(w-text_w)/2:y=25`,
    `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(badgeTxt)}':expansion=none:fontcolor=#0F172A:fontsize=27:x=(w-text_w)/2:y=130`,
    `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(mainTxt)}':expansion=none:fontcolor=#FEF08A:fontsize=54:line_spacing=16:borderw=4:bordercolor=black:x=(w-text_w)/2:y=220`,
    `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(botTxt)}':expansion=none:fontcolor=white:fontsize=28:x=(w-text_w)/2:y=608`,
  ].join(',');

  runFfmpeg([...inputs, '-vf', vf, '-frames:v', '1', '-q:v', '2', '-y', outJpg], 'thumb-legal');
}

function renderIntroBoard16x9({ data, posterPath, workDir, outPng }) {
  const extraFont = resolveDedicatedVietnameseFont('extrabold');
  const boldFont = resolveDedicatedVietnameseFont('bold');
  const t1 = path.join(workDir, 'bc-intro-t1.txt');
  const t2 = path.join(workDir, 'bc-intro-t2.txt');
  const t3 = path.join(workDir, 'bc-intro-t3.txt');
  fs.writeFileSync(t1, sanitizeDisplayText(`HỒ SƠ PHÁP LÝ 2026\nTẬP #${String(data.episode || 1).padStart(2, '0')} | ${data.date_display}`), 'utf8');
  fs.writeFileSync(t2, wrapLines(data.short_headline || data.dossier?.headline, 21, 4), 'utf8');
  fs.writeFileSync(t3, sanitizeDisplayText(`${data.law_ref_short || 'Bộ luật Hình sự 2026'}\n6 Chương Phân Tích & Tranh Luận 2 Chiều`), 'utf8');

  runFfmpeg(
    [
      '-y',
      '-f', 'lavfi', '-i', 'color=c=#07111F:s=1280x720:d=1',
      '-i', posterPath,
      '-filter_complex',
      `[1:v]scale=660:660[p];` +
        `[0:v]drawbox=x=0:y=0:w=560:h=720:color=#1E3A8A@0.58:t=fill,` +
        `drawbox=x=556:y=0:w=6:h=720:color=#FACC15:t=fill,` +
        `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(t1)}':expansion=none:fontcolor=#FACC15:fontsize=38:line_spacing=12:x=40:y=72,` +
        `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(t2)}':expansion=none:fontcolor=white:fontsize=34:line_spacing=14:x=40:y=235,` +
        `drawtext=fontfile='${esc(boldFont)}':textfile='${esc(t3)}':expansion=none:fontcolor=#FDE68A:fontsize=22:line_spacing=12:x=40:y=560[left];` +
        `[left][p]overlay=x=590:y=30[out]`,
      '-map', '[out]', '-frames:v', '1',
      outPng,
    ],
    'bc-intro-board'
  );
}

function renderChapterFrame16x9({ data, chapter, idxNum, totalChapters, dayDir, workDir, outPng }) {
  const extraFont = resolveDedicatedVietnameseFont('extrabold');
  const boldFont = resolveDedicatedVietnameseFont('bold');
  const bgImg = resolveFile(dayDir, chapter.imageFile);
  const pal = resolveChapterPalette(chapter.accent_theme, idxNum, totalChapters);

  const writeTxt = (k, val) => {
    const p = path.join(workDir, `ch${idxNum}-${k}.txt`);
    fs.writeFileSync(p, sanitizeDisplayText(val), 'utf8');
    return p;
  };

  const topTxt = writeTxt('top', `LUẬT & ĐỜI SỐNG 24/7  |  ${chapter.stage_label || `CHƯƠNG ${idxNum + 1}/${totalChapters}`}`);
  const lawTxt = writeTxt('law', String(data.law_badge || 'BLHS 2026').toUpperCase().slice(0, 44));
  const refTxt = writeTxt('ref', String(data.law_ref_short || 'Pháp luật Việt Nam 2026').slice(0, 48));
  const headTxt = writeTxt('hd', wrapLines(chapter.headline || chapter.stage_label, 30, 2));
  const pts = Array.isArray(chapter.key_points) ? chapter.key_points : [];
  const p1Txt = writeTxt('p1', wrapLines(pts[0] ? `1. ${pts[0]}` : '', 42, 2));
  const p2Txt = writeTxt('p2', wrapLines(pts[1] ? `2. ${pts[1]}` : '', 42, 2));
  const p3Txt = writeTxt('p3', wrapLines(pts[2] ? `3. ${pts[2]}` : '', 42, 2));

  const inputs = [
    '-f', 'lavfi', '-i', 'color=c=#060D1A:s=1280x720:d=1',
    ...(bgImg ? ['-i', bgImg] : []),
  ];

  const filters = [];
  if (bgImg) {
    filters.push('[1:v]scale=500:430:force_original_aspect_ratio=decrease:flags=lanczos,pad=500:430:(ow-iw)/2:(oh-ih)/2:color=#0B1220,unsharp=5:5:0.45:3:3:0.0,eq=contrast=1.06[photo]');
  }

  filters.push(
    `[0:v]drawbox=x=0:y=0:w=1280:h=76:color=${pal.hdrBg}:t=fill,` +
      `drawbox=x=0:y=74:w=1280:h=4:color=#FACC15:t=fill,` +
      `drawbox=x=36:y=108:w=512:h=574:color=#0F172A:t=fill,` +
      `drawbox=x=36:y=108:w=512:h=574:color=${pal.accent}:t=3,` +
      `drawbox=x=36:y=556:w=512:h=52:color=${pal.accent}:t=fill,` +
      `drawbox=x=576:y=108:w=668:h=574:color=#0F172A:t=fill,` +
      `drawbox=x=576:y=108:w=668:h=10:color=${pal.accent}:t=fill,` +
      `drawbox=x=602:y=254:w=616:h=120:color=#1E293B@0.85:t=fill,` +
      `drawbox=x=602:y=394:w=616:h=120:color=#1E293B@0.85:t=fill,` +
      `drawbox=x=602:y=534:w=616:h=120:color=#1E293B@0.85:t=fill,` +
      `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(topTxt)}':expansion=none:fontcolor=white:fontsize=23:x=36:y=24,` +
      `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(lawTxt)}':expansion=none:fontcolor=white:fontsize=18:x=292-(text_w/2):y=572,` +
      `drawtext=fontfile='${esc(boldFont)}':textfile='${esc(refTxt)}':expansion=none:fontcolor=#FDE68A:fontsize=18:x=292-(text_w/2):y=632,` +
      `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(headTxt)}':expansion=none:fontcolor=#FACC15:fontsize=30:line_spacing=10:x=606:y=138,` +
      `drawtext=fontfile='${esc(boldFont)}':textfile='${esc(p1Txt)}':expansion=none:fontcolor=white:fontsize=24:line_spacing=10:x=622:y=278,` +
      `drawtext=fontfile='${esc(boldFont)}':textfile='${esc(p2Txt)}':expansion=none:fontcolor=#E2E8F0:fontsize=24:line_spacing=10:x=622:y=418,` +
      `drawtext=fontfile='${esc(boldFont)}':textfile='${esc(p3Txt)}':expansion=none:fontcolor=#CBD5E1:fontsize=24:line_spacing=10:x=622:y=558[panel]`
  );

  let finalNode = 'panel';
  if (bgImg) {
    filters.push('[panel][photo]overlay=x=42:y=116[final]');
    finalNode = 'final';
  }

  runFfmpeg([...inputs, '-filter_complex', filters.join(';'), '-map', `[${finalNode}]`, '-frames:v', '1', '-y', outPng], `bc-chap-${idxNum}`);
}

function mixWithAutoDuckBgm({ rawMp4, bgmFile, bgmVol, progressColor, addProgressBar, barHeight = 14, outMp4 }) {
  const totalDur = getAudioDurationSec(rawMp4);
  const hasBgm = bgmFile && fs.existsSync(bgmFile);
  const vFilter = addProgressBar
    ? `[0:v]drawbox=x=0:y=0:w=iw:h=${barHeight}:color=white@0.25:t=fill,drawbox=x=0:y=0:w='iw*min(1,t/${totalDur.toFixed(3)})':h=${barHeight}:color=${progressColor}@0.98:t=fill[vout]`
    : '';

  if (hasBgm) {
    const aFilter =
      `[0:a]asplit=2[vm][vsc];` +
      `[1:a]aresample=44100,aformat=channel_layouts=stereo,volume=${bgmVol}[bm];` +
      `[bm][vsc]sidechaincompress=threshold=0.03:ratio=4:attack=20:release=350[bd];` +
      `[vm][bd]amix=inputs=2:duration=first:dropout_transition=2:normalize=0,alimiter=limit=0.95[aout]`;

    const fc = vFilter ? `${vFilter};${aFilter}` : aFilter;
    runFfmpeg(
      [
        '-y', '-i', rawMp4, '-stream_loop', '-1', '-i', bgmFile,
        '-filter_complex', fc,
        '-map', vFilter ? '[vout]' : '0:v',
        '-map', '[aout]',
        '-c:v', vFilter ? 'libx264' : 'copy',
        ...(vFilter ? ['-preset', 'veryfast', '-crf', '22', '-pix_fmt', 'yuv420p'] : []),
        '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart',
        outMp4,
      ],
      'mix-legal-bgm'
    );
  } else {
    fs.copyFileSync(rawMp4, outMp4);
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const contentConfig = loadChannelConfig(opts.channel);
  const runKey = `luat-chuyen-sau-${opts.date}`;
  const dayDir = path.join(ROOT_DIR, 'output', runKey);
  const jsonPath = path.join(dayDir, 'legal-deep.json');
  if (!fs.existsSync(jsonPath)) throw new Error(`Thiếu ${jsonPath}`);

  const data = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  const workDir = path.join(dayDir, 'work');
  fs.mkdirSync(workDir, { recursive: true });

  const voice = contentConfig.voice || 'vi-VN-NamMinhNeural';
  const rate = contentConfig.speech_rate || '+2%';
  const bgmFile = path.join(ROOT_DIR, contentConfig.bgm_file || 'assets/bgm-debate.mp3');
  const bgmVol = Number(contentConfig.bgm_volume ?? 0.12);

  // 1. Poster Tóm Tắt Luật 2026 (1080x1080)
  console.log('⚖️ [1/4] Đang dựng Poster Tóm Tắt Luật 2026 (1080x1080)...');
  const posterPath = path.join(dayDir, 'legal-poster.png');
  renderLegalPoster({ data, workDir, outPng: posterPath });

  // 2. Reels Tranh Luận Chiều Sâu 9:16 (8 cảnh ~90-105s)
  console.log('🎬 [2/4] Đang dựng Reels Tranh Luận Chiều Sâu 9:16 (8 cảnh đổi màu phân mục)...');
  const reelScenes = data.reel_debate?.scenes || [];
  const reelClips = [];
  for (let i = 0; i < reelScenes.length; i++) {
    const sc = reelScenes[i];
    const wavPath = path.join(workDir, `reel-a${i}.wav`);
    const dur = await synthesizeNarratedTrack({
      text: sc.narration,
      voice,
      rate,
      pace: sc.pace || (i === 0 ? 'hook' : i % 2 === 0 ? 'emphatic' : 'normal'),
      sfxName: sc.sfx || (i === 0 ? 'gavel' : i === reelScenes.length - 1 ? 'ding' : 'whoosh'),
      pauseAfter: 0.18,
      workDir,
      prefix: `reel${i}`,
      outWav: wavPath,
    });
    const clipMp4 = path.join(workDir, `reel-c${i}.mp4`);
    renderReelSceneClip({
      data,
      scene: sc,
      sceneIdx: i,
      totalScenes: reelScenes.length,
      dur,
      wavPath,
      dayDir,
      workDir,
      outMp4: clipMp4,
    });
    reelClips.push(clipMp4);
  }

  const reelList = path.join(workDir, 'reel-concat.txt');
  fs.writeFileSync(reelList, reelClips.map((f) => `file '${f.replace(/\\/g, '/')}'`).join('\n'), 'ascii');
  const rawReel = path.join(workDir, 'reel-raw.mp4');
  runFfmpeg(['-y', '-f', 'concat', '-safe', '0', '-i', reelList, '-c', 'copy', rawReel], 'reel-concat');
  const finalReel = path.join(dayDir, 'reel.mp4');
  mixWithAutoDuckBgm({
    rawMp4: rawReel,
    bgmFile,
    bgmVol,
    progressColor: contentConfig.progress_color || '0xF59E0B',
    addProgressBar: true,
    barHeight: 16,
    outMp4: finalReel,
  });

  // 3. Ảnh Bìa 16:9 & Chương Trình Phân Tích Pháp Lý Chuyên Sâu 6 Chương (~6-9 phút, <14p an toàn YouTube)
  console.log('📺 [3/4] Đang dựng Ảnh Bìa 16:9 & Video Phân Tích Pháp Lý 6 Chương (~6-9 phút)...');
  const db = data.deep_broadcast || {};
  const chapters = Array.isArray(db.chapters) ? db.chapters : [];
  const thumbPath = path.join(dayDir, 'thumbnail.jpg');
  renderThumbnail16x9({ data, dayDir, workDir, outJpg: thumbPath });

  const bcClips = [];

  // 1.5s mở đầu bằng ảnh bìa 16:9 sắc nét + tiếng búa tòa
  const splashWav = path.join(workDir, 'bc-splash.wav');
  const gavelFile = path.join(SFX_DIR, 'gavel.wav');
  if (fs.existsSync(gavelFile)) {
    runFfmpeg(
      ['-y', '-i', gavelFile, '-t', '1.5', '-af', 'aresample=44100,aformat=channel_layouts=stereo,apad=whole_dur=1.5,volume=0.32', '-ar', '44100', '-ac', '2', '-c:a', 'pcm_s16le', splashWav],
      'bc-splash-wav'
    );
  } else {
    runFfmpeg(['-y', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-t', '1.5', '-c:a', 'pcm_s16le', splashWav], 'bc-splash-sil');
  }
  const splashMp4 = path.join(workDir, 'bc-splash.mp4');
  runFfmpeg(
    [
      '-y', '-loop', '1', '-framerate', '15', '-t', '1.50', '-i', thumbPath,
      '-i', splashWav,
      '-c:v', 'libx264', '-tune', 'stillimage', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-r', '15',
      '-c:a', 'aac', '-b:a', '160k', '-shortest',
      splashMp4,
    ],
    'bc-splash-clip'
  );
  bcClips.push(splashMp4);

  // Intro: Bảng Hồ Sơ Pháp Lý + Poster Tóm Tắt
  const introPng = path.join(workDir, 'bc-intro.png');
  renderIntroBoard16x9({ data, posterPath, workDir, outPng: introPng });
  const introWav = path.join(workDir, 'bc-intro.wav');
  const introDur = await synthesizeNarratedTrack({
    text: db.intro_narration || `Chào mừng quý khán giả đến với chương trình Phân tích Pháp lý Chuyên sâu ngày ${data.date_display}.`,
    voice,
    rate,
    pace: 'emphatic',
    sfxName: 'whoosh',
    pauseAfter: 0.7,
    workDir,
    prefix: 'bc-intro',
    outWav: introWav,
  });
  const introMp4 = path.join(workDir, 'bc-intro.mp4');
  runFfmpeg(
    [
      '-y', '-loop', '1', '-framerate', '15', '-t', introDur.toFixed(2), '-i', introPng,
      '-i', introWav,
      '-c:v', 'libx264', '-tune', 'stillimage', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-r', '15',
      '-c:a', 'aac', '-b:a', '160k', '-shortest',
      introMp4,
    ],
    'bc-intro-clip'
  );
  bcClips.push(introMp4);

  // 6 Chương Phân Tích Chuyên Sâu
  for (let i = 0; i < chapters.length; i++) {
    const ch = chapters[i];
    const pal = resolveChapterPalette(ch.accent_theme, i, chapters.length);
    console.log(`   ⚖️ Chương ${i + 1}/${chapters.length}: ${ch.stage_label || ch.headline}...`);
    const chPng = path.join(workDir, `bc-ch${i}.png`);
    renderChapterFrame16x9({
      data,
      chapter: ch,
      idxNum: i,
      totalChapters: chapters.length,
      dayDir,
      workDir,
      outPng: chPng,
    });
    const chWav = path.join(workDir, `bc-ch${i}.wav`);
    const chDur = await synthesizeNarratedTrack({
      text: ch.narration || ch.headline,
      voice,
      rate,
      pace: ch.pace || (i === 4 ? 'emphatic' : 'normal'),
      sfxName: ch.sfx || (i === 0 ? 'gavel' : i === chapters.length - 1 ? 'ding' : 'whoosh'),
      pauseAfter: 0.8,
      workDir,
      prefix: `bc-ch${i}`,
      outWav: chWav,
    });
    const chMp4 = path.join(workDir, `bc-ch${i}.mp4`);
    const t1 = (chDur * 0.33).toFixed(2);
    const t2 = (chDur * 0.66).toFixed(2);
    const chFc = [
      `[0:v]` +
        `drawbox=x=602:y=254:w=10:h=120:color=#FACC15:t=fill:enable='between(t,0,${t1})',` +
        `drawbox=x=602:y=254:w=616:h=120:color=#FACC15@0.90:t=4:enable='between(t,0,${t1})',` +
        `drawbox=x=602:y=394:w=10:h=120:color=#FACC15:t=fill:enable='between(t,${t1},${t2})',` +
        `drawbox=x=602:y=394:w=616:h=120:color=#FACC15@0.90:t=4:enable='between(t,${t1},${t2})',` +
        `drawbox=x=602:y=534:w=10:h=120:color=#FACC15:t=fill:enable='gte(t,${t2})',` +
        `drawbox=x=602:y=534:w=616:h=120:color=#FACC15@0.90:t=4:enable='gte(t,${t2})',` +
        `drawbox=x=42:y=502:w=500:h=44:color=#020617@0.78:t=fill[vbase]`,
      `[1:a]volume=2.4,showwaves=s=476x34:mode=cline:scale=sqrt:draw=full:rate=15:colors=${pal.wave},format=rgba[wave]`,
      `[vbase][wave]overlay=x=54:y=507[vout]`,
    ].join(';');
    runFfmpeg(
      [
        '-y', '-loop', '1', '-framerate', '15', '-t', chDur.toFixed(2), '-i', chPng,
        '-i', chWav,
        '-filter_complex', chFc,
        '-map', '[vout]', '-map', '1:a',
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-r', '15',
        '-c:a', 'aac', '-b:a', '160k', '-shortest',
        chMp4,
      ],
      `bc-chap-clip-${i}`
    );
    bcClips.push(chMp4);
  }

  // Outro tổng kết & kêu gọi tranh luận + Đăng ký kênh
  if (db.outro_narration) {
    const outWav = path.join(workDir, 'bc-outro.wav');
    const outDur = await synthesizeNarratedTrack({
      text: db.outro_narration,
      voice,
      rate,
      pace: 'calm',
      sfxName: 'ding',
      pauseAfter: 0.9,
      workDir,
      prefix: 'bc-outro',
      outWav,
    });
    const outMp4 = path.join(workDir, 'bc-outro.mp4');
    const outFollowOps = buildFollowCtaFilters({
      workDir,
      prefix: 'leg-bccta',
      fontPath: resolveDedicatedVietnameseFont('extrabold'),
      totalDurationSec: outDur,
      showLastSec: Math.min(9.0, outDur),
      isLandscape: true,
      headline: 'BẤM ĐĂNG KÝ KÊNH & BÌNH LUẬN QUAN ĐIỂM!',
      subline: 'ĐÓN BẢN PHÂN TÍCH LUẬT 2026 LÚC 19H30 MỖI TỐI',
    });
    runFfmpeg(
      [
        '-y', '-loop', '1', '-framerate', '15', '-t', outDur.toFixed(2), '-i', introPng,
        '-i', outWav,
        '-vf', outFollowOps.join(','),
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-r', '15',
        '-c:a', 'aac', '-b:a', '160k', '-shortest',
        outMp4,
      ],
      'bc-outro-clip'
    );
    bcClips.push(outMp4);
  }

  const bcList = path.join(workDir, 'bc-concat.txt');
  fs.writeFileSync(bcList, bcClips.map((f) => `file '${f.replace(/\\/g, '/')}'`).join('\n'), 'ascii');
  const rawBc = path.join(workDir, 'bc-raw.mp4');
  runFfmpeg(['-y', '-f', 'concat', '-safe', '0', '-i', bcList, '-c', 'copy', rawBc], 'bc-concat');

  // Khóa an toàn < 14 phút (840s) cho YouTube
  const MAX_YT_SEC = 840;
  const rawDur = getAudioDurationSec(rawBc);
  const safeRawBc = rawDur > MAX_YT_SEC ? path.join(workDir, 'bc-safe.mp4') : rawBc;
  if (rawDur > MAX_YT_SEC) {
    runFfmpeg(['-y', '-i', rawBc, '-t', String(MAX_YT_SEC), '-c', 'copy', safeRawBc], 'bc-cap-14m');
  }

  const finalBc = path.join(dayDir, 'deep-analysis.mp4');
  mixWithAutoDuckBgm({
    rawMp4: safeRawBc,
    bgmFile,
    bgmVol,
    progressColor: contentConfig.progress_color || '0xF59E0B',
    addProgressBar: true,
    barHeight: 8,
    outMp4: finalBc,
  });

  console.log('🧹 [4/4] Đang dọn tệp tạm...');
  fs.rmSync(workDir, { recursive: true, force: true });

  console.log('✅ Dựng trọn bộ 3 sản phẩm Phân Tích Pháp Lý Chuyên Sâu thành công!');
  console.log(`   - Poster 1080x1080      : ${posterPath}`);
  console.log(`   - Reels 9:16 (8 cảnh)   : ${finalReel} (${getAudioDurationSec(finalReel).toFixed(1)}s)`);
  console.log(`   - Video Phân Tích 16:9  : ${finalBc} (${(getAudioDurationSec(finalBc) / 60).toFixed(1)} phút) + thumbnail.jpg`);
  process.exit(0);
}

main().catch((err) => {
  console.error('❌ Lỗi dựng Phân Tích Pháp Lý Chuyên Sâu:', err.message);
  process.exit(1);
});
