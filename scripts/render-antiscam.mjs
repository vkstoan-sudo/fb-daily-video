/**
 * Dựng trọn bộ 3 sản phẩm Điều Tra & Phòng Chống Lừa Đảo Chuẩn Truyền Hình
 * (100% ảnh thật đúng ngữ cảnh từ Openverse/Wikimedia + Font Be Vietnam Pro 0% lỗi ô vuông + Giọng Gemini 3.8 Orus):
 *  1. warning-poster.png (1080x1080): Poster Cảnh Báo Khẩn (3 Dấu hiệu nhận diện + 3 Quy tắc phòng vệ + Nguồn báo chí)
 *  2. reel.mp4 (1080x1920, ~65-75s) : Reels/Shorts bóc tách nhanh 5 cảnh (chuyển động camera 4 hướng Ken Burns + SFX + nhạc điều tra auto-ducking)
 *  3. investigation.mp4 (1280x720, ~5-8p, khóa <14p an toàn YouTube): Bản Tin Điều Tra Chuyên Sâu 5 Chương
 *     + thumbnail.jpg (1280x720) chèn 1.5s mở đầu để ảnh bìa sắc nét cả khi kênh YouTube chưa xác minh SĐT!
 *
 * Cách dùng:
 *  node scripts/render-antiscam.mjs --date 2026-12-27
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

dotenv.config({ path: path.join(ROOT_DIR, '.env') });

const FFMPEG_BIN =
  process.platform === 'linux' && fs.existsSync('/usr/bin/ffmpeg')
    ? '/usr/bin/ffmpeg'
    : ffmpegPath;

const SFX_DIR = path.join(ROOT_DIR, 'assets', 'sfx');
const SFX_VOL = {
  stinger: 0.24,
  heartbeat: 0.26,
  whoosh: 0.22,
  pop: 0.22,
  ding: 0.24,
  gavel: 0.26,
};

function parseArgs(argv) {
  const opts = { channel: 'chong-lua-dao', date: getTodayVN() };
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

function splitSentences(text, maxChars = 600) {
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
  pauseAfter = 0.45,
  workDir,
  prefix,
  outWav,
}) {
  const sents = splitSentences(text, 600);
  const parts = [];
  for (let i = 0; i < sents.length; i++) {
    const w = path.join(workDir, `${prefix}-s${i}.wav`);
    await synthesizeNaturalSpeech({
      text: sents[i],
      channelId: 'chong-lua-dao',
      pace,
      voice,
      rate,
      pitch: '+0Hz',
      outPath: w,
    });
    parts.push(w);
    if (i < sents.length - 1) {
      const br = path.join(workDir, `${prefix}-br${i}.wav`);
      runFfmpeg(['-y', '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-t', '0.28', '-c:a', 'pcm_s16le', br], 'br');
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
        `[0:a]${voiceEq},adelay=140|140[v];[1:a]aresample=44100,aformat=channel_layouts=stereo,volume=${vol}[s];[v][s]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.94[out]`,
        '-map', '[out]', '-ar', '44100', '-ac', '2', '-c:a', 'pcm_s16le',
        outWav,
      ],
      `sfx-${prefix}`
    );
  } else {
    runFfmpeg(['-y', '-i', rawWav, '-af', voiceEq, '-ar', '44100', '-ac', '2', '-c:a', 'pcm_s16le', outWav], `eq-${prefix}`);
  }
  return getAudioDurationSec(outWav);
}

function resolveBgImage(dayDir, relFile) {
  const candidate = relFile ? path.join(dayDir, relFile) : '';
  if (candidate && fs.existsSync(candidate)) return candidate;
  const studioCover = path.join(ROOT_DIR, 'assets', 'chong-lua-dao-cover.jpg');
  if (fs.existsSync(studioCover)) return studioCover;
  return '';
}

// =========================================================================
// 1. DỰNG POSTER CẢNH BÁO KHẨN 1080x1080 (DỄ CHIA SẺ NHÓM GIA ĐÌNH)
// =========================================================================
function renderWarningPoster({ caseData, workDir, outPng }) {
  const boldFont = resolveDedicatedVietnameseFont('bold');
  const extraFont = resolveDedicatedVietnameseFont('extrabold');
  const studioCover = path.join(ROOT_DIR, 'assets', 'chong-lua-dao-cover.jpg');
  const hasStudio = fs.existsSync(studioCover);

  const writeTxt = (k, val) => {
    const p = path.join(workDir, `poster-${k}.txt`);
    fs.writeFileSync(p, sanitizeDisplayText(val), 'utf8');
    return p;
  };

  const wp = caseData.warning_poster || {};
  const flags = Array.isArray(wp.red_flags) ? wp.red_flags : [];
  const rules = Array.isArray(wp.golden_rules) ? wp.golden_rules : [];

  const hdrTxt = writeTxt('hdr', `CẢNH BÁO LỪA ĐẢO KHẨN | ${caseData.date_display}`);
  const badgeTxt = writeTxt('badge', String(caseData.tactic_badge || 'THỦ ĐOẠN LỪA ĐẢO MỚI').toUpperCase());
  const headTxt = writeTxt('head', wrapLines(caseData.case_short_headline || caseData.real_case?.title, 36, 2));
  const rfTitle = writeTxt('rft', 'DẤU HIỆU NHẬN DIỆN BẪY LỪA ĐẢO');
  const rf1 = writeTxt('rf1', wrapLines(flags[0] ? `1. ${flags[0]}` : '', 50, 2));
  const rf2 = writeTxt('rf2', wrapLines(flags[1] ? `2. ${flags[1]}` : '', 50, 2));
  const rf3 = writeTxt('rf3', wrapLines(flags[2] ? `3. ${flags[2]}` : '', 50, 2));
  const grTitle = writeTxt('grt', 'QUY TẮC PHÒNG VỆ AN TOÀN CHO CẢ GIA ĐÌNH');
  const gr1 = writeTxt('gr1', wrapLines(rules[0] ? `- ${rules[0]}` : '', 50, 2));
  const gr2 = writeTxt('gr2', wrapLines(rules[1] ? `- ${rules[1]}` : '', 50, 2));
  const gr3 = writeTxt('gr3', wrapLines(rules[2] ? `- ${rules[2]}` : '', 50, 2));
  const srcTxt = writeTxt('src', `${caseData.source_label || 'Nguồn báo chí chính thống'} | CHIA SẺ NGAY CHO NGƯỜI THÂN!`);

  const inputs = hasStudio
    ? ['-i', studioCover]
    : ['-f', 'lavfi', '-i', 'color=c=#081020:s=1080x1080:d=1'];

  const baseFilter = hasStudio
    ? '[0:v]scale=1080:1080:force_original_aspect_ratio=increase,crop=1080:1080,boxblur=6:2,eq=brightness=-0.26:contrast=1.15[bg]'
    : '[0:v]copy[bg]';

  const fc = [
    baseFilter,
    `[bg]drawbox=x=0:y=0:w=1080:h=1080:color=#020617@0.58:t=fill,` +
      `drawbox=x=0:y=0:w=1080:h=130:color=#991B1B:t=fill,` +
      `drawbox=x=0:y=126:w=1080:h=6:color=#F59E0B:t=fill,` +
      `drawbox=x=54:y=154:w=972:h=52:color=#F59E0B:t=fill,` +
      // Hộp Dấu hiệu nhận diện (viền đỏ)
      `drawbox=x=54:y=350:w=972:h=292:color=#0F172A@0.92:t=fill,` +
      `drawbox=x=54:y=350:w=972:h=292:color=#EF4444:t=4,` +
      `drawbox=x=54:y=350:w=972:h=54:color=#7F1D1D:t=fill,` +
      // Hộp Quy tắc phòng vệ (viền xanh ngọc)
      `drawbox=x=54:y=666:w=972:h=292:color=#0F172A@0.92:t=fill,` +
      `drawbox=x=54:y=666:w=972:h=292:color=#10B981:t=4,` +
      `drawbox=x=54:y=666:w=972:h=54:color=#065F46:t=fill,` +
      // Chân trang nguồn báo chí & lời nhắn chia sẻ
      `drawbox=x=0:y=990:w=1080:h=90:color=#020617:t=fill,` +
      `drawbox=x=0:y=986:w=1080:h=4:color=#F59E0B:t=fill,` +
      `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(hdrTxt)}':expansion=none:fontcolor=white:fontsize=38:x=(w-text_w)/2:y=40,` +
      `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(badgeTxt)}':expansion=none:fontcolor=#0F172A:fontsize=24:x=(w-text_w)/2:y=167,` +
      `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(headTxt)}':expansion=none:fontcolor=#FEF08A:fontsize=34:line_spacing=12:x=(w-text_w)/2:y=232,` +
      `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(rfTitle)}':expansion=none:fontcolor=white:fontsize=24:x=82:y=365,` +
      `drawtext=fontfile='${esc(boldFont)}':textfile='${esc(rf1)}':expansion=none:fontcolor=#FEE2E2:fontsize=23:line_spacing=6:x=82:y=424,` +
      `drawtext=fontfile='${esc(boldFont)}':textfile='${esc(rf2)}':expansion=none:fontcolor=#FEE2E2:fontsize=23:line_spacing=6:x=82:y=498,` +
      `drawtext=fontfile='${esc(boldFont)}':textfile='${esc(rf3)}':expansion=none:fontcolor=#FEE2E2:fontsize=23:line_spacing=6:x=82:y=572,` +
      `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(grTitle)}':expansion=none:fontcolor=white:fontsize=24:x=82:y=681,` +
      `drawtext=fontfile='${esc(boldFont)}':textfile='${esc(gr1)}':expansion=none:fontcolor=#D1FAE5:fontsize=23:line_spacing=6:x=82:y=740,` +
      `drawtext=fontfile='${esc(boldFont)}':textfile='${esc(gr2)}':expansion=none:fontcolor=#D1FAE5:fontsize=23:line_spacing=6:x=82:y=814,` +
      `drawtext=fontfile='${esc(boldFont)}':textfile='${esc(gr3)}':expansion=none:fontcolor=#D1FAE5:fontsize=23:line_spacing=6:x=82:y=888,` +
      `drawtext=fontfile='${esc(boldFont)}':textfile='${esc(srcTxt)}':expansion=none:fontcolor=#FBBF24:fontsize=21:x=(w-text_w)/2:y=1022[out]`,
  ].join(';');

  runFfmpeg([...inputs, '-filter_complex', fc, '-map', '[out]', '-frames:v', '1', '-y', outPng], 'warning-poster');
}

// =========================================================================
// 2. DỰNG CẢNH REELS 9:16 CÓ CHUYỂN ĐỘNG CAMERA 4 HƯỚNG KEN BURNS + HUD ĐIỀU TRA
// =========================================================================
function renderReelSceneClip({ caseData, scene, sceneIdx, totalScenes, dur, wavPath, dayDir, workDir, outMp4 }) {
  const boldFont = resolveDedicatedVietnameseFont('bold');
  const extraFont = resolveDedicatedVietnameseFont('extrabold');
  const bgPath = resolveBgImage(dayDir, scene.imageFile);

  const writeTxt = (k, val) => {
    const p = path.join(workDir, `rs${sceneIdx}-${k}.txt`);
    fs.writeFileSync(p, sanitizeDisplayText(val), 'utf8');
    return p;
  };

  const tagTxt = writeTxt('tag', `CẢNH GIÁC LỪA ĐẢO | ${scene.scene_tag || 'BÓC TÁCH'}`);
  const tacticTxt = writeTxt('tac', String(caseData.tactic_badge || '').toUpperCase());
  const titleTxt = writeTxt('ct', wrapLines(scene.card_title || scene.scene_tag, 20, 2));
  const bullets = Array.isArray(scene.card_bullets) ? scene.card_bullets : [];
  const b1Txt = writeTxt('b1', wrapLines(bullets[0] ? `- ${bullets[0]}` : '', 27, 2));
  const b2Txt = writeTxt('b2', wrapLines(bullets[1] ? `- ${bullets[1]}` : '', 27, 2));
  const srcTxt = writeTxt(
    'src',
    sceneIdx === totalScenes - 1
      ? 'CHIA SẺ NGAY CHO CHA MẸ & NGƯỜI THÂN CÙNG PHÒNG TRÁNH!'
      : `${caseData.source_label || 'Hồ sơ cảnh báo có thật'} | CẢNH GIÁC 24/7`
  );

  // Chuyển động camera 4 hướng động Ken Burns tối ưu tốc độ trên Cloud (giống render-video.mjs)
  const fps = 20;
  const frames = Math.max(20, Math.ceil(dur * fps));
  const motionMode = sceneIdx % 4;
  let motionFilter;
  if (motionMode === 0) {
    motionFilter = `scale=1188:2112:force_original_aspect_ratio=increase,crop=1188:2112,zoompan=z='min(1.14,1+0.12*on/${frames})':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=1080x1920:fps=${fps}`;
  } else if (motionMode === 1) {
    motionFilter = `scale=1188:2112:force_original_aspect_ratio=increase,crop=1188:2112,zoompan=z='1.10':x='(iw-iw/zoom)*on/${frames}':y='ih/2-(ih/zoom/2)':d=${frames}:s=1080x1920:fps=${fps}`;
  } else if (motionMode === 2) {
    motionFilter = `scale=1188:2112:force_original_aspect_ratio=increase,crop=1188:2112,zoompan=z='max(1.0,1.14-0.12*on/${frames})':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=1080x1920:fps=${fps}`;
  } else {
    motionFilter = `scale=1188:2112:force_original_aspect_ratio=increase,crop=1188:2112,zoompan=z='1.10':x='(iw-iw/zoom)*(1-on/${frames})':y='ih/2-(ih/zoom/2)':d=${frames}:s=1080x1920:fps=${fps}`;
  }

  const accentBar = sceneIdx === totalScenes - 1 ? '#10B981' : '#DC2626';
  const fadeStr =
    sceneIdx === 0
      ? `fade=t=out:st=${Math.max(0.25, dur - 0.06).toFixed(2)}:d=0.06`
      : `fade=t=in:st=0:d=0.06,fade=t=out:st=${Math.max(0.25, dur - 0.06).toFixed(2)}:d=0.06`;

  // Phụ đề động nhảy từng cụm từ chuẩn CapCut ngay dưới hộp phân tích (vùng y=1358..1505 hoàn toàn thoáng!)
  const capFilters = buildSyncedCaptionFilters({
    narration: scene.narration,
    fallbackSubtitle: scene.card_title,
    speechStartSec: 0.14,
    speechDurationSec: Math.max(0.8, dur - 0.24),
    totalClipSec: dur,
    fontPath: extraFont,
    workDir,
    prefix: `asc-r${sceneIdx}`,
    yExpr: '1362',
    fontSize: 46,
    highlightColor: '#FACC15',
    baseColor: '#FFFFFF',
    boxColor: '#020617@0.86',
    maxWordsPerChunk: 5,
    maxCharsPerLine: 22,
  });

  const vf = [
    bgPath
      ? `${motionFilter},eq=brightness=-0.10:contrast=1.12`
      : `scale=1080:1920`,
    `drawbox=x=0:y=0:w=1080:h=1920:color=#020617@0.42:t=fill`,
    // Thanh cảnh báo trên cùng
    `drawbox=x=56:y=155:w=968:h=76:color=${accentBar}:t=fill`,
    `drawbox=x=56:y=246:w=968:h=50:color=#0F172A@0.88:t=fill`,
    // Hộp phân tích chính gọn gàng ở vùng trung tâm (y=835..1315) nhường vùng vàng y=1362 cho phụ đề nhảy từng cụm!
    `drawbox=x=56:y=835:w=968:h=480:color=#0F172A@0.90:t=fill`,
    `drawbox=x=56:y=835:w=968:h=480:color=${accentBar}@0.90:t=5`,
    `drawbox=x=56:y=835:w=968:h=12:color=#F59E0B:t=fill`,
    // Thanh nguồn/CTA dưới cùng (trên vùng caption Reels)
    `drawbox=x=56:y=1540:w=968:h=76:color=#F59E0B:t=fill`,
    `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(tagTxt)}':expansion=none:fontcolor=white:fontsize=30:x=(w-text_w)/2:y=176`,
    `drawtext=fontfile='${esc(boldFont)}':textfile='${esc(tacticTxt)}':expansion=none:fontcolor=#FDE047:fontsize=23:x=(w-text_w)/2:y=258`,
    `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(titleTxt)}':expansion=none:fontcolor=#FACC15:fontsize=44:line_spacing=10:x=(w-text_w)/2:y=882`,
    `drawtext=fontfile='${esc(boldFont)}':textfile='${esc(b1Txt)}':expansion=none:fontcolor=white:fontsize=34:line_spacing=12:x=104:y=1025`,
    `drawtext=fontfile='${esc(boldFont)}':textfile='${esc(b2Txt)}':expansion=none:fontcolor=#CBD5E1:fontsize=34:line_spacing=12:x=104:y=1162`,
    `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(srcTxt)}':expansion=none:fontcolor=#0F172A:fontsize=24:x=(w-text_w)/2:y=1564`,
    ...capFilters,
    ...(sceneIdx === totalScenes - 1
      ? buildFollowCtaFilters({
          workDir,
          prefix: 'asc-rcta',
          fontPath: extraFont,
          totalDurationSec: dur,
          showLastSec: Math.min(3.8, dur),
          isLandscape: false,
          headline: 'BẤM THEO DÕI / ĐĂNG KÝ NGAY!',
          subline: 'ĐÓN CẢNH BÁO LỪA ĐẢO 18H30 MỖI TỐI',
        })
      : []),
    fadeStr,
  ].join(',');

  const inputs = bgPath
    ? ['-i', bgPath, '-i', wavPath]
    : ['-f', 'lavfi', '-i', `color=c=#081020:s=1080x1920:d=${dur.toFixed(2)}`, '-i', wavPath];

  runFfmpeg(
    [
      '-y', ...inputs,
      '-vf', vf,
      '-t', dur.toFixed(2),
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22', '-pix_fmt', 'yuv420p', '-r', String(fps),
      '-c:a', 'aac', '-b:a', '160k', '-shortest',
      outMp4,
    ],
    `reel-clip-${sceneIdx}`
  );
}

// =========================================================================
// 3. DỰNG ẢNH BÌA 16:9 (1280x720) & KHUNG ĐỒ HỌA 5 CHƯƠNG ĐIỀU TRA CHUYÊN SÂU
// =========================================================================
function renderThumbnail16x9({ caseData, dayDir, workDir, outJpg }) {
  const extraFont = resolveDedicatedVietnameseFont('extrabold');
  const boldFont = resolveDedicatedVietnameseFont('bold');
  const firstImg = resolveBgImage(dayDir, caseData.full_investigation?.chapters?.[0]?.imageFile);

  const writeTxt = (k, val) => {
    const p = path.join(workDir, `thumb-${k}.txt`);
    fs.writeFileSync(p, sanitizeDisplayText(val), 'utf8');
    return p;
  };

  const topTxt = writeTxt('top', `CẢNH BÁO LỪA ĐẢO 24/7 | HỒ SƠ VỤ ÁN CÓ THẬT`);
  const badgeTxt = writeTxt('bd', String(caseData.tactic_badge || 'BÓC TÁCH THỦ ĐOẠN').toUpperCase());
  const mainTxt = writeTxt('mn', wrapLines(caseData.case_short_headline || caseData.real_case?.title, 22, 3));
  const botTxt = writeTxt('bt', 'BÓC TÁCH KỊCH BẢN 4 BƯỚC & CÁCH PHÒNG TRÁNH');

  const inputs = firstImg
    ? ['-i', firstImg]
    : ['-f', 'lavfi', '-i', 'color=c=#081020:s=1280x720:d=1'];

  const vf = [
    firstImg ? 'scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720,eq=brightness=-0.22:contrast=1.22' : 'copy',
    'drawbox=x=0:y=0:w=1280:h=720:color=#020617@0.58:t=fill',
    'drawbox=x=0:y=0:w=1280:h=90:color=#991B1B:t=fill',
    'drawbox=x=0:y=86:w=1280:h=6:color=#FACC15:t=fill',
    'drawbox=x=70:y=118:w=1140:h=56:color=#FACC15:t=fill',
    'drawbox=x=70:y=572:w=1140:h=98:color=#DC2626:t=fill',
    'drawbox=x=70:y=572:w=1140:h=6:color=#FACC15:t=fill',
    `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(topTxt)}':expansion=none:fontcolor=white:fontsize=34:x=(w-text_w)/2:y=26`,
    `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(badgeTxt)}':expansion=none:fontcolor=#0F172A:fontsize=27:x=(w-text_w)/2:y=131`,
    `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(mainTxt)}':expansion=none:fontcolor=#FEF08A:fontsize=56:line_spacing=16:borderw=4:bordercolor=black:x=(w-text_w)/2:y=220`,
    `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(botTxt)}':expansion=none:fontcolor=white:fontsize=34:x=(w-text_w)/2:y=604`,
  ].join(',');

  runFfmpeg([...inputs, '-vf', vf, '-frames:v', '1', '-q:v', '2', '-y', outJpg], 'thumb-antiscam');
}

function renderIntroBoard16x9({ caseData, posterPath, workDir, outPng }) {
  const extraFont = resolveDedicatedVietnameseFont('extrabold');
  const boldFont = resolveDedicatedVietnameseFont('bold');
  const t1 = path.join(workDir, 'bc-intro-t1.txt');
  const t2 = path.join(workDir, 'bc-intro-t2.txt');
  const t3 = path.join(workDir, 'bc-intro-t3.txt');
  fs.writeFileSync(t1, sanitizeDisplayText(`HỒ SƠ CẢNH GIÁC\n${caseData.date_display}`), 'utf8');
  fs.writeFileSync(t2, wrapLines(caseData.case_short_headline || caseData.real_case?.title, 22, 4), 'utf8');
  fs.writeFileSync(t3, sanitizeDisplayText(`${caseData.source_label || 'Nguồn báo chí chính thống'}\nBóc tách 4 bước & Tâm lý tội phạm`), 'utf8');

  runFfmpeg(
    [
      '-y',
      '-f', 'lavfi', '-i', 'color=c=#07111F:s=1280x720:d=1',
      '-i', posterPath,
      '-filter_complex',
      `[1:v]scale=660:660[p];` +
        `[0:v]drawbox=x=0:y=0:w=560:h=720:color=#7F1D1D@0.55:t=fill,` +
        `drawbox=x=556:y=0:w=6:h=720:color=#F59E0B:t=fill,` +
        `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(t1)}':expansion=none:fontcolor=#FACC15:fontsize=44:line_spacing=12:x=44:y=78,` +
        `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(t2)}':expansion=none:fontcolor=white:fontsize=34:line_spacing=14:x=44:y=245,` +
        `drawtext=fontfile='${esc(boldFont)}':textfile='${esc(t3)}':expansion=none:fontcolor=#FDE68A:fontsize=23:line_spacing=12:x=44:y=560[left];` +
        `[left][p]overlay=x=590:y=30[out]`,
      '-map', '[out]', '-frames:v', '1',
      outPng,
    ],
    'bc-intro-board'
  );
}

function renderChapterFrame16x9({ caseData, chapter, idxNum, totalChapters, dayDir, workDir, outPng }) {
  const extraFont = resolveDedicatedVietnameseFont('extrabold');
  const boldFont = resolveDedicatedVietnameseFont('bold');
  const bgImg = resolveBgImage(dayDir, chapter.imageFile);

  const writeTxt = (k, val) => {
    const p = path.join(workDir, `ch${idxNum}-${k}.txt`);
    fs.writeFileSync(p, sanitizeDisplayText(val), 'utf8');
    return p;
  };

  const isDefense = idxNum === totalChapters - 1;
  const accent = isDefense ? '#10B981' : '#DC2626';
  const hdrBg = isDefense ? '#065F46' : '#7F1D1D';

  const topTxt = writeTxt('top', `CẢNH GIÁC LỪA ĐẢO 24/7 | ${chapter.stage_label || `PHẦN ${idxNum + 1}/${totalChapters}`}`);
  const tacticTxt = writeTxt('tac', String(caseData.tactic_badge || '').toUpperCase().slice(0, 44));
  const headTxt = writeTxt('hd', wrapLines(chapter.headline || chapter.stage_label, 30, 2));
  const pts = Array.isArray(chapter.key_points) ? chapter.key_points : [];
  const p1Txt = writeTxt('p1', wrapLines(pts[0] ? `- ${pts[0]}` : '', 42, 2));
  const p2Txt = writeTxt('p2', wrapLines(pts[1] ? `- ${pts[1]}` : '', 42, 2));
  const p3Txt = writeTxt('p3', wrapLines(pts[2] ? `- ${pts[2]}` : '', 42, 2));
  const srcTxt = writeTxt('src', caseData.source_label || 'Nguồn báo chí chính thống');

  const inputs = [
    '-f', 'lavfi', '-i', 'color=c=#060D1A:s=1280x720:d=1',
    ...(bgImg ? ['-i', bgImg] : []),
  ];

  const filters = [];
  if (bgImg) {
    // Khung ảnh bằng chứng thật sắc nét ở cột trái (500x430)
    filters.push('[1:v]scale=500:430:force_original_aspect_ratio=increase,crop=500:430,eq=contrast=1.08[photo]');
  }

  filters.push(
    `[0:v]drawbox=x=0:y=0:w=1280:h=76:color=${hdrBg}:t=fill,` +
      `drawbox=x=0:y=74:w=1280:h=4:color=#F59E0B:t=fill,` +
      // Cột trái: Khung ảnh bối cảnh + nhãn hồ sơ
      `drawbox=x=36:y=108:w=512:h=574:color=#0F172A:t=fill,` +
      `drawbox=x=36:y=108:w=512:h=574:color=${accent}:t=3,` +
      `drawbox=x=36:y=556:w=512:h=52:color=${accent}:t=fill,` +
      // Cột phải: Bảng bóc tách 3 ý chuyên sâu
      `drawbox=x=576:y=108:w=668:h=574:color=#0F172A:t=fill,` +
      `drawbox=x=576:y=108:w=668:h=10:color=${accent}:t=fill,` +
      `drawbox=x=602:y=254:w=616:h=120:color=#1E293B@0.85:t=fill,` +
      `drawbox=x=602:y=394:w=616:h=120:color=#1E293B@0.85:t=fill,` +
      `drawbox=x=602:y=534:w=616:h=120:color=#1E293B@0.85:t=fill,` +
      `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(topTxt)}':expansion=none:fontcolor=white:fontsize=24:x=36:y=24,` +
      `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(tacticTxt)}':expansion=none:fontcolor=white:fontsize=19:x=292-(text_w/2):y=572,` +
      `drawtext=fontfile='${esc(boldFont)}':textfile='${esc(srcTxt)}':expansion=none:fontcolor=#FDE68A:fontsize=18:x=292-(text_w/2):y=632,` +
      `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(headTxt)}':expansion=none:fontcolor=#FACC15:fontsize=30:line_spacing=10:x=606:y=140,` +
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

function mixWithAutoDuckBgm({ rawMp4, bgmFile, bgmVol, progressColor, addProgressBar, barHeight = 16, outMp4 }) {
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
      'mix-antiscam-bgm'
    );
  } else {
    fs.copyFileSync(rawMp4, outMp4);
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const contentConfig = loadChannelConfig(opts.channel);
  const runKey = `chong-lua-dao-${opts.date}`;
  const dayDir = path.join(ROOT_DIR, 'output', runKey);
  const jsonPath = path.join(dayDir, 'case.json');
  if (!fs.existsSync(jsonPath)) throw new Error(`Thiếu ${jsonPath}`);

  const caseData = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  const workDir = path.join(dayDir, 'work');
  fs.mkdirSync(workDir, { recursive: true });

  const voice = contentConfig.voice || 'vi-VN-NamMinhNeural';
  const rate = contentConfig.speech_rate || '+4%';
  const bgmFile = path.join(ROOT_DIR, contentConfig.bgm_file || 'assets/bgm-debate.mp3');
  const bgmVol = Number(contentConfig.bgm_volume ?? 0.13);

  // 1. Poster Cảnh Báo Khẩn 1080x1080
  console.log('🛡️ [1/4] Đang dựng Poster Cảnh Báo Khẩn 1080x1080...');
  const posterPath = path.join(dayDir, 'warning-poster.png');
  renderWarningPoster({ caseData, workDir, outPng: posterPath });

  // 2. Reels/Shorts 9:16 (5 cảnh Ken Burns 4 hướng)
  console.log('🎬 [2/4] Đang dựng Reels/Shorts 9:16 Bóc Tách Nhanh...');
  const reelScenes = caseData.reel_alert?.scenes || [];
  const reelClips = [];
  for (let i = 0; i < reelScenes.length; i++) {
    const sc = reelScenes[i];
    const wavPath = path.join(workDir, `reel-a${i}.wav`);
    const dur = await synthesizeNarratedTrack({
      text: sc.narration,
      voice,
      rate,
      pace: sc.pace || (i === 0 ? 'hook' : 'emphatic'),
      sfxName: sc.sfx || (i === 0 ? 'stinger' : i === reelScenes.length - 1 ? 'ding' : 'whoosh'),
      pauseAfter: 0.16,
      workDir,
      prefix: `reel${i}`,
      outWav: wavPath,
    });
    const clipMp4 = path.join(workDir, `reel-c${i}.mp4`);
    renderReelSceneClip({
      caseData,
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
    outMp4: finalReel,
  });

  // 3. Ảnh Bìa 16:9 & Bản Tin Điều Tra Chuyên Sâu 5 Chương (<14 phút an toàn YouTube)
  console.log('🕵️ [3/4] Đang dựng Ảnh Bìa 16:9 & Bản Tin Điều Tra Chuyên Sâu 5 Chương (<14 phút)...');
  const fi = caseData.full_investigation || {};
  const chapters = Array.isArray(fi.chapters) ? fi.chapters : [];
  const thumbPath = path.join(dayDir, 'thumbnail.jpg');
  renderThumbnail16x9({ caseData, dayDir, workDir, outJpg: thumbPath });

  const bcClips = [];

  // 1.5s mở đầu bằng chính ảnh bìa điều tra sắc nét + hiệu ứng mở hồ sơ
  const splashWav = path.join(workDir, 'bc-splash.wav');
  const stingerFile = path.join(SFX_DIR, 'stinger.wav');
  if (fs.existsSync(stingerFile)) {
    runFfmpeg(
      ['-y', '-i', stingerFile, '-t', '1.5', '-af', 'aresample=44100,aformat=channel_layouts=stereo,apad=whole_dur=1.5,volume=0.26', '-ar', '44100', '-ac', '2', '-c:a', 'pcm_s16le', splashWav],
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

  // Intro: Bảng Hồ Sơ Vụ Án + Poster Cảnh Báo
  const introPng = path.join(workDir, 'bc-intro.png');
  renderIntroBoard16x9({ caseData, posterPath, workDir, outPng: introPng });
  const introWav = path.join(workDir, 'bc-intro.wav');
  const introDur = await synthesizeNarratedTrack({
    text: fi.intro_narration || `Chào mừng quý khán giả đến với bản tin Cảnh Giác Lừa Đảo 24/7 ngày ${caseData.date_display}.`,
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

  // 5 Chương Điều Tra Chuyên Sâu
  for (let i = 0; i < chapters.length; i++) {
    const ch = chapters[i];
    console.log(`   🔍 Chương ${i + 1}/${chapters.length}: ${ch.stage_label || ch.headline}...`);
    const chPng = path.join(workDir, `bc-ch${i}.png`);
    renderChapterFrame16x9({
      caseData,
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
      pace: ch.pace || 'normal',
      sfxName: ch.sfx || (i === 0 ? 'stinger' : i === chapters.length - 1 ? 'ding' : 'whoosh'),
      pauseAfter: 0.85,
      workDir,
      prefix: `bc-ch${i}`,
      outWav: chWav,
    });
    const chMp4 = path.join(workDir, `bc-ch${i}.mp4`);
    // Đèn sáng dẫn ý (Card 1 -> Card 2 -> Card 3) + Sóng âm thanh phát thanh trực tiếp + Thanh tiến độ mượt!
    const t1 = (chDur * 0.33).toFixed(2);
    const t2 = (chDur * 0.66).toFixed(2);
    const waveColor = i === chapters.length - 1 ? '#10B981|#FACC15' : '#FACC15|#EF4444';
    const chFc = [
      `[0:v]` +
        `drawbox=x=602:y=254:w=10:h=120:color=#FACC15:t=fill:enable='between(t,0,${t1})',` +
        `drawbox=x=602:y=254:w=616:h=120:color=#FACC15@0.90:t=4:enable='between(t,0,${t1})',` +
        `drawbox=x=602:y=394:w=10:h=120:color=#FACC15:t=fill:enable='between(t,${t1},${t2})',` +
        `drawbox=x=602:y=394:w=616:h=120:color=#FACC15@0.90:t=4:enable='between(t,${t1},${t2})',` +
        `drawbox=x=602:y=534:w=10:h=120:color=#FACC15:t=fill:enable='gte(t,${t2})',` +
        `drawbox=x=602:y=534:w=616:h=120:color=#FACC15@0.90:t=4:enable='gte(t,${t2})',` +
        `drawbox=x=42:y=502:w=500:h=44:color=#020617@0.78:t=fill[vbase]`,
      `[1:a]volume=2.4,showwaves=s=476x34:mode=cline:scale=sqrt:draw=full:rate=15:colors=${waveColor},format=rgba[wave]`,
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

  // Outro tổng kết & lời nhắn chia sẻ cho gia đình
  if (fi.outro_narration) {
    const outWav = path.join(workDir, 'bc-outro.wav');
    const outDur = await synthesizeNarratedTrack({
      text: fi.outro_narration,
      voice,
      rate,
      pace: 'calm',
      sfxName: 'ding',
      pauseAfter: 1.0,
      workDir,
      prefix: 'bc-outro',
      outWav: outWav,
    });
    const outMp4 = path.join(workDir, 'bc-outro.mp4');
    const outFollowOps = buildFollowCtaFilters({
      workDir,
      prefix: 'asc-bccta',
      fontPath: resolveDedicatedVietnameseFont('extrabold'),
      totalDurationSec: outDur,
      showLastSec: Math.min(9.0, outDur),
      isLandscape: true,
      headline: 'BẤM ĐĂNG KÝ KÊNH & CHIA SẺ CHO GIA ĐÌNH!',
      subline: 'ĐÓN BẢN TIN CẢNH GIÁC LỪA ĐẢO 18H30 MỖI TỐI',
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

  // Khóa an toàn thời lượng < 14 phút (840s) để YouTube luôn chấp nhận ngay cả khi chưa xác minh SĐT
  const MAX_UNVERIFIED_YT_SEC = 840;
  const rawDur = getAudioDurationSec(rawBc);
  const safeRawBc = rawDur > MAX_UNVERIFIED_YT_SEC ? path.join(workDir, 'bc-safe.mp4') : rawBc;
  if (rawDur > MAX_UNVERIFIED_YT_SEC) {
    runFfmpeg(['-y', '-i', rawBc, '-t', String(MAX_UNVERIFIED_YT_SEC), '-c', 'copy', safeRawBc], 'bc-cap-14m');
  }

  const finalBc = path.join(dayDir, 'investigation.mp4');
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

  console.log('✅ Dựng trọn bộ 3 sản phẩm Cảnh Giác Lừa Đảo thành công!');
  console.log(`   - Poster 1080x1080      : ${posterPath}`);
  console.log(`   - Reels 9:16            : ${finalReel} (${getAudioDurationSec(finalReel).toFixed(1)}s)`);
  console.log(`   - Bản tin điều tra 16:9 : ${finalBc} (${(getAudioDurationSec(finalBc) / 60).toFixed(1)} phút) + thumbnail.jpg`);
  process.exit(0);
}

main().catch((err) => {
  console.error('❌ Lỗi dựng Cảnh Giác Lừa Đảo:', err.message);
  process.exit(1);
});
