/**
 * Tự động cắt 1 clip Teaser 35 giây (chuẩn dọc 9:16 1080x1920) từ đoạn cao trào
 * của video Truyện Ma Dài (story.mp4) để đăng Facebook Reels & YouTube Shorts
 * kéo hàng nghìn lượt Thích & người nghe về bản Full 12 phút!
 *
 * Dùng font Be Vietnam Pro + sanitizeDisplayText() + expansion=none (0% lỗi ô vuông).
 *
 * Cách dùng:
 *  node scripts/render-story-teaser.mjs --channel truyen-ma --date 2026-12-26
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import ffmpegPath from 'ffmpeg-static';
import {
  ROOT_DIR,
  getTodayVN,
  loadChannelConfig,
  resolveDedicatedVietnameseFont,
  sanitizeDisplayText,
} from './channel-utils.mjs';

const FFMPEG_BIN =
  process.platform === 'linux' && fs.existsSync('/usr/bin/ffmpeg')
    ? '/usr/bin/ffmpeg'
    : ffmpegPath;

function parseArgs(argv) {
  const opts = { channel: 'truyen-ma', date: getTodayVN(), slot: 'night' };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--channel' && argv[i + 1]) opts.channel = argv[++i];
    else if (argv[i] === '--date' && argv[i + 1]) opts.date = argv[++i];
    else if (argv[i] === '--slot' && argv[i + 1]) opts.slot = argv[++i];
  }
  return opts;
}

function getDurationSec(filePath) {
  const res = spawnSync(FFMPEG_BIN, ['-i', filePath], { encoding: 'utf8' });
  const m = (res.stderr || '').match(/Duration:\s*(\d+):(\d+):(\d+\.\d+)/);
  if (!m) return 600;
  return parseInt(m[1], 10) * 3600 + parseInt(m[2], 10) * 60 + parseFloat(m[3]);
}

function wrapLines(text, maxChars = 20, maxLines = 3) {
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

function escapeFilterPath(p) {
  return p.replace(/\\/g, '/').replace(/:/g, '\\:');
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const runKey = `${opts.channel}-${opts.date}-${opts.slot}`;
  const dayDir = path.join(ROOT_DIR, 'output', runKey);
  const storyPath = path.join(dayDir, 'story.json');
  const fullMp4 = path.join(dayDir, 'story.mp4');

  if (!fs.existsSync(storyPath) || !fs.existsSync(fullMp4)) {
    throw new Error(`Thiếu story.json hoặc story.mp4 trong ${dayDir}`);
  }

  const story = JSON.parse(fs.readFileSync(storyPath, 'utf8'));
  const contentConfig = loadChannelConfig(opts.channel);
  const is8x = contentConfig.story_mode === 'nostalgia_8x';
  const totalSec = getDurationSec(fullMp4);
  const teaserDur = 35;
  // Cắt trích đoạn ở khoảng 52-58% thời lượng
  const startSec = Math.max(20, Math.min(totalSec - teaserDur - 15, Math.round(totalSec * (is8x ? 0.50 : 0.58))));

  const boldFont = resolveDedicatedVietnameseFont('bold');
  const extraFont = resolveDedicatedVietnameseFont('extrabold');
  const badgeFile = path.join(dayDir, 'teaser-badge.txt');
  const titleFile = path.join(dayDir, 'teaser-title.txt');
  const hookFile = path.join(dayDir, 'teaser-hook.txt');
  const ctaFile = path.join(dayDir, 'teaser-cta.txt');

  const accentBar = is8x ? '#D97706' : '#DC2626';
  const badgeBox = is8x ? '#B45309' : '#991B1B';
  fs.writeFileSync(
    badgeFile,
    sanitizeDisplayText(
      !is8x && story.source_badge
        ? story.source_badge
        : `${story.badge_title} | ${is8x ? 'TRÍCH ĐOẠN TÂM SỰ 8X' : 'TRÍCH ĐOẠN RÙNG RỢN'}`
    ),
    'utf8'
  );
  fs.writeFileSync(titleFile, wrapLines(story.story_name.toUpperCase(), 19, 3), 'utf8');
  fs.writeFileSync(
    hookFile,
    sanitizeDisplayText(is8x ? 'CHỈ THẾ HỆ 8X MỚI THẤM TỪNG LỜI NÀY...' : 'ĐEO TAI NGHE NGHE ĐOẠN CAO TRÀO NÀY...'),
    'utf8'
  );
  fs.writeFileSync(ctaFile, sanitizeDisplayText('THÍCH & XEM BẢN FULL Ở LINK BÌNH LUẬN!'), 'utf8');

  const outTeaser = path.join(dayDir, 'teaser.mp4');
  console.log(`✂️ Đang cắt Clip Teaser 35s (9:16) từ giây ${startSec}s của ${path.basename(fullMp4)}...`);

  const vf = [
    '[0:v]split=2[vbg][vfg]',
    '[vbg]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=24:4,eq=brightness=-0.24:contrast=1.1[bg]',
    '[vfg]scale=1080:-2[fg]',
    '[bg][fg]overlay=0:(H-h)/2[base]',
    `[base]drawbox=x=0:y=0:w=1080:h=16:color=white@0.22:t=fill,` +
      `drawbox=x=0:y=0:w='iw*min(1,t/${teaserDur})':h=16:color=${accentBar}@0.98:t=fill,` +
      `drawbox=x=60:y=170:w=960:h=82:color=${badgeBox}@0.95:t=fill,` +
      `drawbox=x=60:y=1520:w=960:h=96:color=${accentBar}@0.95:t=fill,` +
      `drawtext=fontfile='${escapeFilterPath(extraFont)}':textfile='${escapeFilterPath(badgeFile)}':expansion=none:fontcolor=white:fontsize=34:x=(w-text_w)/2:y=192,` +
      `drawtext=fontfile='${escapeFilterPath(extraFont)}':textfile='${escapeFilterPath(titleFile)}':expansion=none:fontcolor=#FEF08A:fontsize=56:line_spacing=16:borderw=3:bordercolor=black:x=(w-text_w)/2:y=310,` +
      `drawtext=fontfile='${escapeFilterPath(boldFont)}':textfile='${escapeFilterPath(hookFile)}':expansion=none:fontcolor=#F8FAFC:fontsize=34:x=(w-text_w)/2:y=1425,` +
      `drawtext=fontfile='${escapeFilterPath(extraFont)}':textfile='${escapeFilterPath(ctaFile)}':expansion=none:fontcolor=white:fontsize=34:x=(w-text_w)/2:y=1550,` +
      `fade=t=out:st=${teaserDur - 0.8}:d=0.8[vout]`,
  ].join(';');

  const af = `[0:a]afade=t=in:st=0:d=0.5,afade=t=out:st=${teaserDur - 1.5}:d=1.5[aout]`;

  const res = spawnSync(
    FFMPEG_BIN,
    [
      '-y',
      '-ss', String(startSec),
      '-t', String(teaserDur),
      '-i', fullMp4,
      '-filter_complex', `${vf};${af}`,
      '-map', '[vout]',
      '-map', '[aout]',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22', '-pix_fmt', 'yuv420p', '-r', '30',
      '-c:a', 'aac', '-b:a', '160k', '-ar', '44100', '-ac', '2',
      '-movflags', '+faststart',
      outTeaser,
    ],
    { encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 }
  );

  for (const f of [badgeFile, titleFile, hookFile, ctaFile]) {
    if (fs.existsSync(f)) fs.unlinkSync(f);
  }

  if (res.status !== 0) {
    throw new Error(`FFmpeg dựng Teaser 35s lỗi: ${(res.stderr || '').slice(-800)}`);
  }

  const sizeMb = (fs.statSync(outTeaser).size / (1024 * 1024)).toFixed(2);
  console.log(`✅ Đã tạo Teaser 35s (9:16): ${outTeaser} (${sizeMb} MB)`);
}

main();
