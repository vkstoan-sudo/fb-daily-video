/**
 * Dựng trọn bộ 3 sản phẩm Bóng Đá Truyền Hình (100% LOGO CLB THẬT từ ESPN + Font Be Vietnam Pro 0% lỗi ô vuông):
 *  1. schedule-poster.png (1080x1080): Poster Lịch Thi Đấu Hôm Nay có logo thật cả 2 đội + giờ VN từng trận
 *  2. reel.mp4 (1080x1920, ~60-75s)  : Video Ngắn phân tích chuyên sâu Trận Cầu Tâm Điểm (đủ 2 logo CLB thật,
 *     màu áo thật, phong độ, SVĐ, còi khai cuộc + khán đài reo hò + nhạc thể thao auto-ducking, frame 0 sáng rõ!)
 *  3. broadcast.mp4 (1280x720, ~3-5p): Bản Tin Lịch Thi Đấu & Phân Tích Chuyên Sâu Top 3 Trận Đinh
 *     + thumbnail.jpg (1280x720) có logo thật 2 đội trận tâm điểm!
 *
 * Cách dùng:
 *  node scripts/render-football.mjs --date 2026-12-26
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
  whistle: 0.55,
  'crowd-roar': 0.52,
  whoosh: 0.48,
  pop: 0.48,
  ding: 0.45,
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseArgs(argv) {
  const opts = { channel: 'bong-da', date: getTodayVN() };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--channel' && argv[i + 1]) opts.channel = argv[++i];
    else if (argv[i] === '--date' && argv[i + 1]) opts.date = argv[++i];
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
    .replace(/\bvs\.?\b/gi, ' gặp ')
    .replace(/[<>{}\[\]_*#`~]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitSentences(text, maxChars = 230) {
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

async function synthSentence({ text, voice, rate, pace = 'normal', outWav }) {
  await synthesizeNaturalSpeech({
    text,
    channelId: 'bong-da',
    pace,
    voice,
    rate,
    pitch: '+0Hz',
    outPath: outWav,
  });
}

async function synthesizeNarratedTrack({ text, voice, rate, pace = 'normal', sfxName, pauseAfter = 0.45, workDir, prefix, outWav }) {
  // Gom đoạn tối đa 620 ký tự để giọng bình luận viên Gemini 3.8 TTS trôi chảy liên mạch & cực nhanh
  const sents = splitSentences(text, 620);
  const parts = [];
  for (let i = 0; i < sents.length; i++) {
    const w = path.join(workDir, `${prefix}-s${i}.wav`);
    await synthSentence({ text: sents[i], voice, rate, pace, outWav: w });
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
    'highpass=f=70,lowpass=f=12000,equalizer=f=160:t=q:w=1.2:g=1.4,equalizer=f=3000:t=q:w=1.2:g=1.0,alimiter=limit=0.94,volume=1.08';
  const sfxFile = sfxName ? path.join(SFX_DIR, `${sfxName}.wav`) : '';

  if (sfxFile && fs.existsSync(sfxFile)) {
    const vol = SFX_VOL[sfxName] || 0.48;
    runFfmpeg(
      [
        '-y', '-i', rawWav, '-i', sfxFile,
        '-filter_complex',
        `[0:a]${voiceEq},adelay=150|150[v];[1:a]aresample=44100,aformat=channel_layouts=stereo,volume=${vol}[s];[v][s]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.94[out]`,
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

// =========================================================================
// 1. DỰNG POSTER LỊCH THI ĐẤU 1080x1080 CÓ LOGO THẬT TẤT CẢ CÁC ĐỘI BÓNG
// =========================================================================
function renderSchedulePoster({ football, dayDir, workDir, outPng }) {
  const boldFont = resolveDedicatedVietnameseFont('bold');
  const extraFont = resolveDedicatedVietnameseFont('extrabold');
  const matches = (football.schedule_matches || []).slice(0, 5);

  const inputs = ['-f', 'lavfi', '-i', 'color=c=#06131F:s=1080x1080:d=1'];
  const filters = [
    '[0:v]drawbox=x=0:y=0:w=1080:h=168:color=#064E3B:t=fill,' +
      'drawbox=x=0:y=164:w=1080:h=6:color=#10B981:t=fill,' +
      'drawbox=x=0:y=988:w=1080:h=92:color=#020617:t=fill,' +
      'drawbox=x=0:y=986:w=1080:h=4:color=#10B981:t=fill[base]',
  ];

  const writeTxt = (name, val) => {
    const p = path.join(workDir, `poster-${name}.txt`);
    fs.writeFileSync(p, sanitizeDisplayText(val), 'utf8');
    return p;
  };

  const titleTxt = writeTxt('title', `LỊCH BÓNG ĐÁ HÔM NAY | ${football.date_display}`);
  const subTxt = writeTxt('sub', 'NHẬN ĐỊNH BÓNG ĐÁ 24/7 | GIỜ THI ĐẤU VIỆT NAM (UTC+7)');
  const footerTxt = writeTxt('footer', 'ANH EM ĐỢI TRẬN NÀO NHẤT? BẤM THÍCH & BÌNH LUẬN TỶ SỐ NGAY!');

  let cur = 'base';
  filters.push(
    `[${cur}]drawtext=fontfile='${esc(extraFont)}':textfile='${esc(titleTxt)}':expansion=none:fontcolor=white:fontsize=42:x=(w-text_w)/2:y=36,` +
      `drawtext=fontfile='${esc(boldFont)}':textfile='${esc(subTxt)}':expansion=none:fontcolor=#6EE7B7:fontsize=24:x=(w-text_w)/2:y=102,` +
      `drawtext=fontfile='${esc(boldFont)}':textfile='${esc(footerTxt)}':expansion=none:fontcolor=#34D399:fontsize=22:x=(w-text_w)/2:y=1022[hdr]`
  );
  cur = 'hdr';

  let nextInputIdx = 1;
  const startY = 194;
  const rowH = 148;
  const gap = 10;

  matches.forEach((m, i) => {
    const y = startY + i * (rowH + gap);
    const leagueTxt = writeTxt(`lg${i}`, `${m.leagueNameVi.toUpperCase()} | ${m.kickoffDayVN}`);
    const homeTxt = writeTxt(`h${i}`, m.home.shortName.slice(0, 17));
    const awayTxt = writeTxt(`a${i}`, m.away.shortName.slice(0, 17));
    const timeTxt = writeTxt(`t${i}`, m.kickoffTimeVN);

    const rowOut = `r${i}`;
    filters.push(
      `[${cur}]drawbox=x=44:y=${y}:w=992:h=${rowH}:color=#0F172A:t=fill,` +
        `drawbox=x=44:y=${y}:w=992:h=${rowH}:color=#1E293B:t=3,` +
        `drawbox=x=44:y=${y}:w=10:h=${rowH}:color=${m.home.color}:t=fill,` +
        `drawbox=x=1026:y=${y}:w=10:h=${rowH}:color=${m.away.color}:t=fill,` +
        `drawbox=x=470:y=${y + 58}:w=140:h=58:color=#10B981:t=fill,` +
        `drawtext=fontfile='${esc(boldFont)}':textfile='${esc(leagueTxt)}':expansion=none:fontcolor=#94A3B8:fontsize=20:x=76:y=${y + 14},` +
        `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(homeTxt)}':expansion=none:fontcolor=white:fontsize=28:x=176:y=${y + 72},` +
        `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(timeTxt)}':expansion=none:fontcolor=#022C22:fontsize=30:x=(w-text_w)/2:y=${y + 70},` +
        `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(awayTxt)}':expansion=none:fontcolor=white:fontsize=28:x=632:y=${y + 72}[${rowOut}]`
    );
    cur = rowOut;

    const hLogo = m.home.logoFile ? path.join(dayDir, m.home.logoFile) : '';
    const aLogo = m.away.logoFile ? path.join(dayDir, m.away.logoFile) : '';

    if (hLogo && fs.existsSync(hLogo)) {
      inputs.push('-i', hLogo);
      const idx = nextInputIdx++;
      filters.push(`[${cur}]drawbox=x=70:y=${y + 42}:w=88:h=88:color=#F1F5F9@0.92:t=fill[hbg${i}]`);
      filters.push(`[${idx}:v]scale=74:74:force_original_aspect_ratio=decrease[hl${i}]`);
      filters.push(`[hbg${i}][hl${i}]overlay=x=70+(88-w)/2:y=${y + 42}+(88-h)/2[rh${i}]`);
      cur = `rh${i}`;
    }
    if (aLogo && fs.existsSync(aLogo)) {
      inputs.push('-i', aLogo);
      const idx = nextInputIdx++;
      filters.push(`[${cur}]drawbox=x=918:y=${y + 42}:w=88:h=88:color=#F1F5F9@0.92:t=fill[abg${i}]`);
      filters.push(`[${idx}:v]scale=74:74:force_original_aspect_ratio=decrease[al${i}]`);
      filters.push(`[abg${i}][al${i}]overlay=x=918+(88-w)/2:y=${y + 42}+(88-h)/2[ra${i}]`);
      cur = `ra${i}`;
    }
  });

  runFfmpeg([...inputs, '-filter_complex', filters.join(';'), '-map', `[${cur}]`, '-frames:v', '1', '-y', outPng], 'schedule-poster');
}

// =========================================================================
// 2. DỰNG KHUNG ĐỒ HỌA TRẬN ĐẤU 9:16 (REELS) CÓ 2 LOGO CLB THẬT + MÀU ÁO THẬT
// =========================================================================
function renderReelSceneImage({ match, scene, sceneIdx, totalScenes, predictedScore, dayDir, workDir, outPng }) {
  const boldFont = resolveDedicatedVietnameseFont('bold');
  const extraFont = resolveDedicatedVietnameseFont('extrabold');

  const fallbackStadium = path.join(ROOT_DIR, 'assets', 'bong-da-cover.jpg');
  const stadiumCandidate = match.stadiumFile ? path.join(dayDir, match.stadiumFile) : '';
  const stadiumFull =
    stadiumCandidate && fs.existsSync(stadiumCandidate)
      ? stadiumCandidate
      : fs.existsSync(fallbackStadium)
        ? fallbackStadium
        : '';
  const hasStadium = Boolean(stadiumFull);
  const hLogo = match.home.logoFile ? path.join(dayDir, match.home.logoFile) : '';
  const aLogo = match.away.logoFile ? path.join(dayDir, match.away.logoFile) : '';

  const inputs = [];
  if (hasStadium) {
    inputs.push('-i', stadiumFull);
  } else {
    inputs.push('-f', 'lavfi', '-i', 'color=c=#06131F:s=1080x1920:d=1');
  }

  const writeTxt = (k, val) => {
    const p = path.join(workDir, `rs${sceneIdx}-${k}.txt`);
    fs.writeFileSync(p, sanitizeDisplayText(val), 'utf8');
    return p;
  };

  const tagTxt = writeTxt('tag', `${match.leagueNameVi.toUpperCase()} | ${scene.scene_tag || 'NHẬN ĐỊNH'}`);
  const kickTxt = writeTxt('kick', `${match.kickoffLabelVN} GIỜ VN${match.venue ? ` | ${match.venue}` : ''}`);
  const hNameTxt = writeTxt('hn', match.home.shortName.toUpperCase());
  const aNameTxt = writeTxt('an', match.away.shortName.toUpperCase());
  const hFormTxt = writeTxt('hf', `5 trận: ${match.home.form || match.home.record || 'N/A'}`);
  const aFormTxt = writeTxt('af', `5 trận: ${match.away.form || match.away.record || 'N/A'}`);
  const cardTitleTxt = writeTxt('ct', wrapLines(scene.card_title || scene.scene_tag, 22, 2));
  const bullets = Array.isArray(scene.card_bullets) ? scene.card_bullets : [];
  const b1Txt = writeTxt('b1', wrapLines(bullets[0] ? `- ${bullets[0]}` : '', 28, 2));
  const b2Txt = writeTxt('b2', wrapLines(bullets[1] ? `- ${bullets[1]}` : '', 28, 2));
  const scoreTxt = writeTxt('sc', `DỰ ĐOÁN: ${predictedScore || '2 - 1'}`);
  const ctaTxt = writeTxt('cta', 'CHỌN ĐỘI NÀO? THÍCH & BÌNH LUẬN TỶ SỐ NGAY!');

  const filters = [
    hasStadium
      ? '[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=6:2,eq=brightness=-0.16:contrast=1.14[bg]'
      : '[0:v]copy[bg]',
    // Thanh màu 2 đội đối đầu phía trên + khung thông số chuyên sâu gọn gàng (y=835..1315) chừa vùng vàng y=1355 cho phụ đề nhảy từng cụm!
    `[bg]drawbox=x=0:y=0:w=1080:h=1920:color=#020617@0.46:t=fill,` +
      `drawbox=x=0:y=315:w=540:h=455:color=${match.home.color}@0.38:t=fill,` +
      `drawbox=x=540:y=315:w=540:h=455:color=${match.away.color}@0.38:t=fill,` +
      `drawbox=x=60:y=155:w=960:h=76:color=#10B981:t=fill,` +
      `drawbox=x=60:y=835:w=960:h=480:color=#0F172A@0.90:t=fill,` +
      `drawbox=x=60:y=835:w=960:h=480:color=#10B981@0.85:t=5,` +
      `drawbox=x=60:y=835:w=960:h=10:color=#10B981:t=fill[panel]`,
  ];

  let cur = 'panel';
  let textOps = [
    `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(tagTxt)}':expansion=none:fontcolor=#022C22:fontsize=30:x=(w-text_w)/2:y=176`,
    `drawtext=fontfile='${esc(boldFont)}':textfile='${esc(kickTxt)}':expansion=none:fontcolor=#E2E8F0:fontsize=26:x=(w-text_w)/2:y=255`,
    `drawtext=fontfile='${esc(extraFont)}':text='VS':expansion=none:fontcolor=#FACC15:fontsize=76:x=(w-text_w)/2:y=460`,
    `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(hNameTxt)}':expansion=none:fontcolor=white:fontsize=34:x=270-(text_w/2):y=630`,
    `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(aNameTxt)}':expansion=none:fontcolor=white:fontsize=34:x=810-(text_w/2):y=630`,
    `drawtext=fontfile='${esc(boldFont)}':textfile='${esc(hFormTxt)}':expansion=none:fontcolor=#6EE7B7:fontsize=24:x=270-(text_w/2):y=688`,
    `drawtext=fontfile='${esc(boldFont)}':textfile='${esc(aFormTxt)}':expansion=none:fontcolor=#6EE7B7:fontsize=24:x=810-(text_w/2):y=688`,
    `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(cardTitleTxt)}':expansion=none:fontcolor=#FACC15:fontsize=44:line_spacing=10:x=(w-text_w)/2:y=882`,
    `drawtext=fontfile='${esc(boldFont)}':textfile='${esc(b1Txt)}':expansion=none:fontcolor=white:fontsize=34:line_spacing=12:x=110:y=1025`,
    `drawtext=fontfile='${esc(boldFont)}':textfile='${esc(b2Txt)}':expansion=none:fontcolor=#CBD5E1:fontsize=34:line_spacing=12:x=110:y=1162`,
  ];

  // Cảnh cuối hiển thị nổi bật hộp Dự đoán tỷ số + CTA Thích & Bình luận dưới vùng phụ đề động
  if (sceneIdx === totalScenes - 1) {
    filters.push(
      `[${cur}]drawbox=x=180:y=1515:w=720:h=92:color=#FACC15:t=fill,` +
        `drawbox=x=60:y=1625:w=960:h=78:color=#10B981:t=fill[panel2]`
    );
    cur = 'panel2';
    textOps.push(
      `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(scoreTxt)}':expansion=none:fontcolor=#0F172A:fontsize=48:x=(w-text_w)/2:y=1534`,
      `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(ctaTxt)}':expansion=none:fontcolor=#022C22:fontsize=29:x=(w-text_w)/2:y=1648`
    );
  }

  filters.push(`[${cur}]${textOps.join(',')}[txtDone]`);
  cur = 'txtDone';

  let idx = 1;
  if (hLogo && fs.existsSync(hLogo)) {
    inputs.push('-i', hLogo);
    const iNum = idx++;
    filters.push(`[${iNum}:v]scale=230:230:force_original_aspect_ratio=decrease[hl]`);
    filters.push(`[${cur}][hl]overlay=x=270-(w/2):y=375+(230-h)/2[withH]`);
    cur = 'withH';
  }
  if (aLogo && fs.existsSync(aLogo)) {
    inputs.push('-i', aLogo);
    const iNum = idx++;
    filters.push(`[${iNum}:v]scale=230:230:force_original_aspect_ratio=decrease[al]`);
    filters.push(`[${cur}][al]overlay=x=810-(w/2):y=375+(230-h)/2[withA]`);
    cur = 'withA';
  }

  runFfmpeg([...inputs, '-filter_complex', filters.join(';'), '-map', `[${cur}]`, '-frames:v', '1', '-y', outPng], `reel-frame-${sceneIdx}`);
}

// =========================================================================
// 3. DỰNG KHUNG ĐỒ HỌA 16:9 (1280x720) CHO BẢN TIN DÀI & THUMBNAIL
// =========================================================================
function renderBroadcastMatchFrame({ match, analysis, idxNum, totalMatches, dayDir, workDir, outPng, isThumb = false }) {
  const boldFont = resolveDedicatedVietnameseFont('bold');
  const extraFont = resolveDedicatedVietnameseFont('extrabold');
  const fallbackStadium = path.join(ROOT_DIR, 'assets', 'bong-da-cover.jpg');
  const stadiumCandidate = match.stadiumFile ? path.join(dayDir, match.stadiumFile) : '';
  const stadiumFull =
    stadiumCandidate && fs.existsSync(stadiumCandidate)
      ? stadiumCandidate
      : fs.existsSync(fallbackStadium)
        ? fallbackStadium
        : '';
  const hasStadium = Boolean(stadiumFull);
  const hLogo = match.home.logoFile ? path.join(dayDir, match.home.logoFile) : '';
  const aLogo = match.away.logoFile ? path.join(dayDir, match.away.logoFile) : '';

  const inputs = [
    hasStadium ? '-i' : '-f',
    ...(hasStadium ? [stadiumFull] : ['lavfi', '-i', 'color=c=#06131F:s=1280x720:d=1']),
  ];

  const writeTxt = (k, val) => {
    const p = path.join(workDir, `bf${idxNum}-${isThumb ? 'th' : 'sl'}-${k}.txt`);
    fs.writeFileSync(p, sanitizeDisplayText(val), 'utf8');
    return p;
  };

  const badgeTxt = writeTxt(
    'bg',
    isThumb
      ? `NHẬN ĐỊNH BÓNG ĐÁ 24/7 | ${match.leagueNameVi.toUpperCase()}`
      : `TRẬN ĐINH ${idxNum + 1}/${totalMatches} | ${match.leagueNameVi.toUpperCase()} | ${match.kickoffLabelVN} VN`
  );
  const hTxt = writeTxt('h', match.home.shortName.toUpperCase());
  const aTxt = writeTxt('a', match.away.shortName.toUpperCase());
  const hInfoTxt = writeTxt('hi', `${match.home.form || match.home.record || ''}`);
  const aInfoTxt = writeTxt('ai', `${match.away.form || match.away.record || ''}`);
  const headTxt = writeTxt(
    'hd',
    wrapLines(isThumb ? `${match.home.shortName} VS ${match.away.shortName}` : analysis?.tactical_headline || `${match.home.shortName} vs ${match.away.shortName}`, 36, 2)
  );
  const pts = Array.isArray(analysis?.key_points) ? analysis.key_points : [];
  const p1Txt = writeTxt('p1', wrapLines(pts[0] ? `- ${pts[0]}` : '', 46, 2));
  const p2Txt = writeTxt('p2', wrapLines(pts[1] ? `- ${pts[1]}` : '', 46, 2));
  const p3Txt = writeTxt('p3', wrapLines(pts[2] ? `- ${pts[2]}` : '', 46, 2));
  const predTxt = writeTxt('pr', `DỰ ĐOÁN: ${analysis?.predicted_score || '2 - 1'}`);

  const filters = [
    hasStadium
      ? '[0:v]scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720,boxblur=5:2,eq=brightness=-0.16:contrast=1.14[bg]'
      : '[0:v]copy[bg]',
  ];

  let cur = 'bg';
  if (isThumb) {
    filters.push(
      `[${cur}]drawbox=x=0:y=0:w=640:h=720:color=${match.home.color}@0.45:t=fill,` +
        `drawbox=x=640:y=0:w=640:h=720:color=${match.away.color}@0.45:t=fill,` +
        `drawbox=x=0:y=0:w=1280:h=720:color=#020617@0.48:t=fill,` +
        `drawbox=x=80:y=46:w=1120:h=68:color=#10B981:t=fill,` +
        `drawbox=x=80:y=568:w=1120:h=102:color=#FACC15:t=fill,` +
        `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(badgeTxt)}':expansion=none:fontcolor=#022C22:fontsize=30:x=(w-text_w)/2:y=63,` +
        `drawtext=fontfile='${esc(extraFont)}':text='VS':expansion=none:fontcolor=#FACC15:fontsize=110:borderw=5:bordercolor=black:x=(w-text_w)/2:y=265,` +
        `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(hTxt)}':expansion=none:fontcolor=white:fontsize=36:borderw=3:bordercolor=black:x=310-(text_w/2):y=470,` +
        `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(aTxt)}':expansion=none:fontcolor=white:fontsize=36:borderw=3:bordercolor=black:x=970-(text_w/2):y=470,` +
        `drawtext=fontfile='${esc(extraFont)}':text='LỊCH THI ĐẤU & PHÂN TÍCH CHUYÊN SÂU':expansion=none:fontcolor=#0F172A:fontsize=46:x=(w-text_w)/2:y=595[tbase]`
    );
    cur = 'tbase';
    let iNum = 1;
    if (hLogo && fs.existsSync(hLogo)) {
      inputs.push('-i', hLogo);
      filters.push(`[${iNum++}:v]scale=250:250:force_original_aspect_ratio=decrease[hl]`);
      filters.push(`[${cur}][hl]overlay=x=310-(w/2):y=185+(250-h)/2[th1]`);
      cur = 'th1';
    }
    if (aLogo && fs.existsSync(aLogo)) {
      inputs.push('-i', aLogo);
      filters.push(`[${iNum++}:v]scale=250:250:force_original_aspect_ratio=decrease[al]`);
      filters.push(`[${cur}][al]overlay=x=970-(w/2):y=185+(250-h)/2[th2]`);
      cur = 'th2';
    }
    runFfmpeg([...inputs, '-filter_complex', filters.join(';'), '-map', `[${cur}]`, '-frames:v', '1', '-q:v', '2', '-y', outPng], 'thumb-football');
    return;
  }

  // Slide phân tích 16:9: Cột trái 2 Logo + BXH/Phong độ + Dự đoán | Cột phải Phân tích chiến thuật 3 ý sâu
  filters.push(
    `[${cur}]drawbox=x=0:y=0:w=1280:h=720:color=#020617@0.65:t=fill,` +
      `drawbox=x=0:y=0:w=1280:h=76:color=#064E3B:t=fill,` +
      `drawbox=x=0:y=74:w=1280:h=4:color=#10B981:t=fill,` +
      `drawbox=x=36:y=110:w=520:h=565:color=#0F172A@0.90:t=fill,` +
      `drawbox=x=36:y=110:w=260:h=290:color=${match.home.color}@0.35:t=fill,` +
      `drawbox=x=296:y=110:w=260:h=290:color=${match.away.color}@0.35:t=fill,` +
      `drawbox=x=86:y=565:w=420:h=76:color=#FACC15:t=fill,` +
      `drawbox=x=584:y=110:w=660:h=565:color=#0F172A@0.92:t=fill,` +
      `drawbox=x=584:y=110:w=660:h=8:color=#10B981:t=fill,` +
      `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(badgeTxt)}':expansion=none:fontcolor=white:fontsize=24:x=40:y=24,` +
      `drawtext=fontfile='${esc(extraFont)}':text='VS':expansion=none:fontcolor=#FACC15:fontsize=46:x=296-(text_w/2):y=220,` +
      `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(hTxt)}':expansion=none:fontcolor=white:fontsize=22:x=166-(text_w/2):y=415,` +
      `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(aTxt)}':expansion=none:fontcolor=white:fontsize=22:x=426-(text_w/2):y=415,` +
      `drawtext=fontfile='${esc(boldFont)}':textfile='${esc(hInfoTxt)}':expansion=none:fontcolor=#6EE7B7:fontsize=20:x=166-(text_w/2):y=456,` +
      `drawtext=fontfile='${esc(boldFont)}':textfile='${esc(aInfoTxt)}':expansion=none:fontcolor=#6EE7B7:fontsize=20:x=426-(text_w/2):y=456,` +
      `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(predTxt)}':expansion=none:fontcolor=#0F172A:fontsize=34:x=296-(text_w/2):y=584,` +
      `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(headTxt)}':expansion=none:fontcolor=#FACC15:fontsize=30:line_spacing=10:x=616:y=142,` +
      `drawtext=fontfile='${esc(boldFont)}':textfile='${esc(p1Txt)}':expansion=none:fontcolor=white:fontsize=25:line_spacing=10:x=616:y=265,` +
      `drawtext=fontfile='${esc(boldFont)}':textfile='${esc(p2Txt)}':expansion=none:fontcolor=#E2E8F0:fontsize=25:line_spacing=10:x=616:y=395,` +
      `drawtext=fontfile='${esc(boldFont)}':textfile='${esc(p3Txt)}':expansion=none:fontcolor=#CBD5E1:fontsize=25:line_spacing=10:x=616:y=525[sbase]`
  );
  cur = 'sbase';

  let iNum = 1;
  if (hLogo && fs.existsSync(hLogo)) {
    inputs.push('-i', hLogo);
    filters.push(`[${iNum++}:v]scale=170:170:force_original_aspect_ratio=decrease[hl]`);
    filters.push(`[${cur}][hl]overlay=x=166-(w/2):y=165+(170-h)/2[sm1]`);
    cur = 'sm1';
  }
  if (aLogo && fs.existsSync(aLogo)) {
    inputs.push('-i', aLogo);
    filters.push(`[${iNum++}:v]scale=170:170:force_original_aspect_ratio=decrease[al]`);
    filters.push(`[${cur}][al]overlay=x=426-(w/2):y=165+(170-h)/2[sm2]`);
    cur = 'sm2';
  }

  runFfmpeg([...inputs, '-filter_complex', filters.join(';'), '-map', `[${cur}]`, '-frames:v', '1', '-y', outPng], `broadcast-frame-${idxNum}`);
}

function renderBroadcastIntroBoard({ football, dayDir, workDir, outPng }) {
  // Dùng Poster 1080x1080 đặt trang trọng giữa nền sân vận động 16:9 1280x720 cho phần điểm lịch thi đấu!
  const posterPath = path.join(dayDir, 'schedule-poster.png');
  const boldFont = resolveDedicatedVietnameseFont('bold');
  const extraFont = resolveDedicatedVietnameseFont('extrabold');
  const t1 = path.join(workDir, 'intro-t1.txt');
  const t2 = path.join(workDir, 'intro-t2.txt');
  fs.writeFileSync(t1, sanitizeDisplayText(`BẢN TIN BÓNG ĐÁ\n${football.date_display}`), 'utf8');
  fs.writeFileSync(t2, sanitizeDisplayText('LỊCH THI ĐẤU CHÍNH XÁC\n& PHÂN TÍCH CHUYÊN SÂU\nTOP TRẬN CẦU ĐINH!'), 'utf8');

  runFfmpeg(
    [
      '-y',
      '-f', 'lavfi', '-i', 'color=c=#06131F:s=1280x720:d=1',
      '-i', posterPath,
      '-filter_complex',
      `[1:v]scale=660:660[p];` +
        `[0:v]drawbox=x=0:y=0:w=560:h=720:color=#064E3B@0.75:t=fill,` +
        `drawbox=x=556:y=0:w=6:h=720:color=#10B981:t=fill,` +
        `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(t1)}':expansion=none:fontcolor=#FACC15:fontsize=46:line_spacing=14:x=48:y=120,` +
        `drawtext=fontfile='${esc(boldFont)}':textfile='${esc(t2)}':expansion=none:fontcolor=white:fontsize=30:line_spacing=16:x=48:y=320[left];` +
        `[left][p]overlay=x=590:y=30[out]`,
      '-map', '[out]', '-frames:v', '1',
      outPng,
    ],
    'broadcast-intro-board'
  );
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
      'mix-sports-bgm'
    );
  } else {
    fs.copyFileSync(rawMp4, outMp4);
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const contentConfig = loadChannelConfig(opts.channel);
  const runKey = `bong-da-${opts.date}`;
  const dayDir = path.join(ROOT_DIR, 'output', runKey);
  const jsonPath = path.join(dayDir, 'football.json');
  if (!fs.existsSync(jsonPath)) throw new Error(`Thiếu ${jsonPath}`);

  const football = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  const workDir = path.join(dayDir, 'work');
  fs.mkdirSync(workDir, { recursive: true });

  const voice = contentConfig.voice || 'vi-VN-NamMinhNeural';
  const rate = contentConfig.speech_rate || '+6%';
  const bgmFile = path.join(ROOT_DIR, contentConfig.bgm_file || 'assets/bgm-sports.mp3');
  const bgmVol = Number(contentConfig.bgm_volume ?? 0.16);

  // 1. Poster Lịch Thi Đấu 1080x1080
  console.log('🖼️ [1/4] Đang dựng Poster Lịch Thi Đấu 1080x1080 (có logo thật các đội)...');
  const posterPath = path.join(dayDir, 'schedule-poster.png');
  renderSchedulePoster({ football, dayDir, workDir, outPng: posterPath });

  // 2. Video Ngắn Reels/Shorts 9:16 (60-75s) cho Trận Cầu Tâm Điểm #1
  console.log('🎬 [2/4] Đang dựng Video Ngắn 9:16 Phân Tích Trận Cầu Tâm Điểm...');
  const headlineMatch = football.top_matches[0];
  const reelScenes = football.reel_headline?.scenes || [];
  const reelClips = [];

  for (let i = 0; i < reelScenes.length; i++) {
    const sc = reelScenes[i];
    const wavPath = path.join(workDir, `reel-a${i}.wav`);
    const dur = await synthesizeNarratedTrack({
      text: sc.narration,
      voice,
      rate,
      sfxName: sc.sfx || (i === 0 ? 'whistle' : i === reelScenes.length - 1 ? 'crowd-roar' : 'whoosh'),
      pauseAfter: 0.16,
      workDir,
      prefix: `reel${i}`,
      outWav: wavPath,
    });
    const framePng = path.join(workDir, `reel-f${i}.png`);
    renderReelSceneImage({
      match: headlineMatch,
      scene: sc,
      sceneIdx: i,
      totalScenes: reelScenes.length,
      predictedScore: football.reel_headline?.predicted_score,
      dayDir,
      workDir,
      outPng: framePng,
    });
    const clipMp4 = path.join(workDir, `reel-c${i}.mp4`);
    // Cảnh 1 không fade-in từ đen để ảnh bìa lưới Reels sáng rực 2 logo CLB + phụ đề nhảy từng cụm chuẩn CapCut!
    const extraFont = resolveDedicatedVietnameseFont('extrabold');
    const capFilters = buildSyncedCaptionFilters({
      narration: sc.narration,
      fallbackSubtitle: sc.card_title,
      speechStartSec: 0.14,
      speechDurationSec: Math.max(0.8, dur - 0.24),
      totalClipSec: dur,
      fontPath: extraFont,
      workDir,
      prefix: `fb-r${i}`,
      yExpr: '1355',
      fontSize: 46,
      highlightColor: '#FACC15',
      baseColor: '#FFFFFF',
      boxColor: '#020617@0.86',
      maxWordsPerChunk: 5,
      maxCharsPerLine: 22,
    });
    const fadeStr =
      i === 0
        ? `fade=t=out:st=${Math.max(0.25, dur - 0.06).toFixed(2)}:d=0.06`
        : `fade=t=in:st=0:d=0.06,fade=t=out:st=${Math.max(0.25, dur - 0.06).toFixed(2)}:d=0.06`;
    const followOps =
      i === reelScenes.length - 1
        ? buildFollowCtaFilters({
            workDir,
            prefix: 'fb-rcta',
            fontPath: resolveDedicatedVietnameseFont('extrabold'),
            totalDurationSec: dur,
            showLastSec: Math.min(3.8, dur),
            isLandscape: false,
            headline: 'BẤM THEO DÕI / ĐĂNG KÝ NGAY!',
            subline: 'ĐÓN LỊCH & NHẬN ĐỊNH 17H MỖI NGÀY',
          })
        : [];
    const reelVf = [...capFilters, ...followOps, fadeStr].join(',');
    runFfmpeg(
      [
        '-y', '-loop', '1', '-framerate', '24', '-t', dur.toFixed(2), '-i', framePng,
        '-i', wavPath,
        '-vf', reelVf,
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22', '-pix_fmt', 'yuv420p', '-r', '24',
        '-c:a', 'aac', '-b:a', '160k', '-shortest',
        clipMp4,
      ],
      `reel-clip-${i}`
    );
    reelClips.push(clipMp4);
  }

  const reelList = path.join(workDir, 'reel-concat.txt');
  fs.writeFileSync(reelList, reelClips.map((f) => `file '${f.replace(/\\/g, '/')}'`).join('\n'), 'ascii');
  const rawReel = path.join(workDir, 'reel-raw.mp4');
  runFfmpeg(['-y', '-f', 'concat', '-safe', '0', '-i', reelList, '-c', 'copy', rawReel], 'reel-concat');
  const finalReel = path.join(dayDir, 'reel.mp4');
  mixWithAutoDuckBgm({ rawMp4: rawReel, bgmFile, bgmVol, progressColor: '0x10B981', addProgressBar: true, outMp4: finalReel });

  // 3. Dựng Thumbnail 16:9 trận tâm điểm (2 logo CLB lớn) trước để chèn 1.5s mở đầu bản tin
  // giúp YouTube & Facebook hiển thị ảnh bìa 2 logo siêu đẹp ngay cả khi kênh chưa xác minh SĐT
  console.log('🎯 [3/4] Đang dựng Ảnh Bìa 16:9 trận tâm điểm & Bản Tin Dài (<14 phút)...');
  const fb = football.full_broadcast || {};
  const analyses = Array.isArray(fb.match_analyses) ? fb.match_analyses : [];
  const thumbPath = path.join(dayDir, 'thumbnail.jpg');
  renderBroadcastMatchFrame({
    match: headlineMatch,
    analysis: analyses[0] || {},
    idxNum: 0,
    totalMatches: football.top_matches.length,
    dayDir,
    workDir,
    outPng: thumbPath,
    isThumb: true,
  });

  const broadcastClips = [];

  // 1.5 giây mở đầu bằng chính ảnh bìa 2 logo CLB + còi khai cuộc
  const splashWav = path.join(workDir, 'bc-splash.wav');
  const whistleFile = path.join(SFX_DIR, 'whistle.wav');
  if (fs.existsSync(whistleFile)) {
    runFfmpeg(
      ['-y', '-i', whistleFile, '-t', '1.5', '-af', 'aresample=44100,aformat=channel_layouts=stereo,apad=whole_dur=1.5,volume=0.55', '-ar', '44100', '-ac', '2', '-c:a', 'pcm_s16le', splashWav],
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
  broadcastClips.push(splashMp4);

  // Intro: Bảng Lịch Thi Đấu
  const introPng = path.join(workDir, 'bc-intro.png');
  renderBroadcastIntroBoard({ football, dayDir, workDir, outPng: introPng });
  const introWav = path.join(workDir, 'bc-intro.wav');
  const introDur = await synthesizeNarratedTrack({
    text: fb.intro_narration || `Chào mừng anh em đến với Bản Tin Lịch Thi Đấu và Nhận Định Bóng Đá 24/7 ngày ${football.date_display}.`,
    voice,
    rate,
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
  broadcastClips.push(introMp4);

  // Từng trận phân tích chuyên sâu
  for (let i = 0; i < football.top_matches.length; i++) {
    const match = football.top_matches[i];
    console.log(`   ⚽ Đang dựng trận ${i + 1}/${football.top_matches.length}: ${match.home.shortName} vs ${match.away.shortName}...`);
    const analysis = analyses.find((a) => a.match_index === i) || analyses[i] || {};
    const mPng = path.join(workDir, `bc-m${i}.png`);
    renderBroadcastMatchFrame({
      match,
      analysis,
      idxNum: i,
      totalMatches: football.top_matches.length,
      dayDir,
      workDir,
      outPng: mPng,
      isThumb: false,
    });
    const mWav = path.join(workDir, `bc-m${i}.wav`);
    const mDur = await synthesizeNarratedTrack({
      text: analysis.narration || `Nhận định cặp đấu ${match.home.name} gặp ${match.away.name}.`,
      voice,
      rate,
      sfxName: i === 0 ? 'crowd-roar' : 'whoosh',
      pauseAfter: 0.9,
      workDir,
      prefix: `bc-m${i}`,
      outWav: mWav,
    });
    const mMp4 = path.join(workDir, `bc-m${i}.mp4`);
    // Đèn sáng dẫn ý chiến thuật 1 -> 2 -> 3 + Sóng âm thanh BLV trực tiếp trong khung trái!
    const t1 = (mDur * 0.33).toFixed(2);
    const t2 = (mDur * 0.66).toFixed(2);
    const mFc = [
      `[0:v]` +
        `drawbox=x=598:y=258:w=10:h=105:color=#FACC15:t=fill:enable='between(t,0,${t1})',` +
        `drawbox=x=598:y=388:w=10:h=105:color=#FACC15:t=fill:enable='between(t,${t1},${t2})',` +
        `drawbox=x=598:y=518:w=10:h=105:color=#FACC15:t=fill:enable='gte(t,${t2})',` +
        `drawbox=x=56:y=504:w=480:h=46:color=#020617@0.72:t=fill[vbase]`,
      `[1:a]volume=2.4,showwaves=s=456x36:mode=cline:scale=sqrt:draw=full:rate=15:colors=#10B981|#FACC15,format=rgba[wave]`,
      `[vbase][wave]overlay=x=68:y=509[vout]`,
    ].join(';');
    runFfmpeg(
      [
        '-y', '-loop', '1', '-framerate', '15', '-t', mDur.toFixed(2), '-i', mPng,
        '-i', mWav,
        '-filter_complex', mFc,
        '-map', '[vout]', '-map', '1:a',
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-r', '15',
        '-c:a', 'aac', '-b:a', '160k', '-shortest',
        mMp4,
      ],
      `bc-match-clip-${i}`
    );
    broadcastClips.push(mMp4);
  }

  // Outro tổng kết
  if (fb.outro_narration) {
    const outWav = path.join(workDir, 'bc-outro.wav');
    const outDur = await synthesizeNarratedTrack({
      text: fb.outro_narration,
      voice,
      rate,
      sfxName: 'crowd-roar',
      pauseAfter: 1.0,
      workDir,
      prefix: 'bc-outro',
      outWav,
    });
    const outMp4 = path.join(workDir, 'bc-outro.mp4');
    const outFollowOps = buildFollowCtaFilters({
      workDir,
      prefix: 'fb-bccta',
      fontPath: resolveDedicatedVietnameseFont('extrabold'),
      totalDurationSec: outDur,
      showLastSec: Math.min(9.0, outDur),
      isLandscape: true,
      headline: 'BẤM ĐĂNG KÝ KÊNH & BẬT CHUÔNG NGAY!',
      subline: 'ĐÓN LỊCH THI ĐẤU & NHẬN ĐỊNH BÓNG ĐÁ 17H MỖI NGÀY',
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
    broadcastClips.push(outMp4);
  }

  const bcList = path.join(workDir, 'bc-concat.txt');
  fs.writeFileSync(bcList, broadcastClips.map((f) => `file '${f.replace(/\\/g, '/')}'`).join('\n'), 'ascii');
  const rawBc = path.join(workDir, 'bc-raw.mp4');
  runFfmpeg(['-y', '-f', 'concat', '-safe', '0', '-i', bcList, '-c', 'copy', rawBc], 'bc-concat');
  // Khóa an toàn thời lượng < 14 phút (840s) để luôn đạt chuẩn YouTube khi kênh chưa xác minh SĐT (giới hạn 15 phút)
  const MAX_UNVERIFIED_YT_SEC = 840;
  const rawDur = getAudioDurationSec(rawBc);
  const safeRawBc = rawDur > MAX_UNVERIFIED_YT_SEC ? path.join(workDir, 'bc-safe.mp4') : rawBc;
  if (rawDur > MAX_UNVERIFIED_YT_SEC) {
    runFfmpeg(['-y', '-i', rawBc, '-t', String(MAX_UNVERIFIED_YT_SEC), '-c', 'copy', safeRawBc], 'bc-cap-14m');
  }
  const finalBc = path.join(dayDir, 'broadcast.mp4');
  mixWithAutoDuckBgm({ rawMp4: safeRawBc, bgmFile, bgmVol, progressColor: '0x10B981', addProgressBar: true, barHeight: 8, outMp4: finalBc });

  console.log('🧹 [4/4] Đang dọn tệp tạm...');

  fs.rmSync(workDir, { recursive: true, force: true });

  console.log(`✅ Dựng trọn bộ 3 món Bóng Đá thành công!`);
  console.log(`   - Poster 1080x1080 : ${posterPath}`);
  console.log(`   - Reels 9:16       : ${finalReel} (${getAudioDurationSec(finalReel).toFixed(1)}s)`);
  console.log(`   - Bản tin dài 16:9 : ${finalBc} (${(getAudioDurationSec(finalBc) / 60).toFixed(1)} phút) + thumbnail.jpg`);
  process.exit(0);
}

main().catch((err) => {
  console.error('❌ Lỗi dựng Bóng Đá:', err.message);
  process.exit(1);
});
