/**
 * Dựng Thẻ Ảnh Tin Nóng MXH 1080x1080 (viral-card.png) kiểu BeatVN / Theanh28 / VTV24:
 *  - Nửa trên (1080x630): Ảnh THẬT CHÍNH XÁC của sự việc đang gây sốt + nhãn TIN NÓNG MXH đỏ rực
 *  - Nửa dưới (1080x450): Tiêu đề sắc nét Be Vietnam Pro ExtraBold + tóm tắt 2 chiều + nguồn báo chí + CTA kéo bình luận
 *
 * Cách dùng:
 *  node scripts/render-viral-card.mjs --channel tin-viral --date 2026-12-27 --slot morning
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import ffmpegPath from 'ffmpeg-static';
import {
  ROOT_DIR,
  getTodayVN,
  getDefaultSlotVN,
  resolveRunKey,
  resolveDedicatedVietnameseFont,
  sanitizeDisplayText,
} from './channel-utils.mjs';

const FFMPEG_BIN =
  process.platform === 'linux' && fs.existsSync('/usr/bin/ffmpeg')
    ? '/usr/bin/ffmpeg'
    : ffmpegPath;

function parseArgs(argv) {
  const opts = { channel: 'tin-viral', date: getTodayVN(), slot: getDefaultSlotVN() };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--channel' && argv[i + 1]) opts.channel = argv[++i];
    else if (argv[i] === '--date' && argv[i + 1]) opts.date = argv[++i];
    else if (argv[i] === '--slot' && argv[i + 1]) opts.slot = argv[++i];
  }
  return opts;
}

function esc(p) {
  return String(p || '').replace(/\\/g, '/').replace(/:/g, '\\:');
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

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const runKey = resolveRunKey(opts.channel, opts.date, opts.slot);
  const dayDir = path.join(ROOT_DIR, 'output', runKey);
  const viralPath = path.join(dayDir, 'viral.json');
  if (!fs.existsSync(viralPath)) throw new Error(`Thiếu ${viralPath}`);

  const data = JSON.parse(fs.readFileSync(viralPath, 'utf8'));
  const workDir = path.join(dayDir, 'card-work');
  fs.mkdirSync(workDir, { recursive: true });

  const extraFont = resolveDedicatedVietnameseFont('extrabold');
  const boldFont = resolveDedicatedVietnameseFont('bold');

  const heroCandidate = data.hero_photo ? path.join(dayDir, data.hero_photo) : '';
  const fallbackCover = path.join(ROOT_DIR, 'assets', 'tin-viral-cover.jpg');
  const photoPath =
    heroCandidate && fs.existsSync(heroCandidate)
      ? heroCandidate
      : fs.existsSync(fallbackCover)
        ? fallbackCover
        : '';

  const writeTxt = (k, v) => {
    const p = path.join(workDir, `${k}.txt`);
    fs.writeFileSync(p, sanitizeDisplayText(v), 'utf8');
    return p;
  };

  const tagFile = writeTxt('tag', String(data.badge_tag || 'TIN NÓNG MXH | ĐANG GÂY SỐT').toUpperCase().slice(0, 36));
  const brandFile = writeTxt('brand', 'ĐIỂM TIN VIRAL 24/7');
  const headFile = writeTxt('head', wrapLines(data.card_headline || data.story?.title, 31, 3));
  const subFile = writeTxt('sub', wrapLines(data.card_subtext || '', 46, 2));
  const srcFile = writeTxt('src', `${data.source_label || 'Tổng hợp MXH'} | BẠN CHỌN PHE NÀO? BÌNH LUẬN NGAY!`);

  const outPng = path.join(dayDir, 'viral-card.png');
  const inputs = [
    '-f', 'lavfi', '-i', 'color=c=#090D16:s=1080x1080:d=1',
    ...(photoPath ? ['-i', photoPath] : []),
  ];

  const filters = [];
  let baseNode = '0:v';

  if (photoPath) {
    // Khung ảnh thật 1080x610 sắc nét ở nửa trên (không méo tỷ lệ)
    filters.push('[1:v]scale=1080:610:force_original_aspect_ratio=increase,crop=1080:610,eq=contrast=1.06[hero]');
    filters.push(`[${baseNode}][hero]overlay=x=0:y=0[withHero]`);
    baseNode = 'withHero';
  }

  filters.push(
    `[${baseNode}]` +
      // Dải tối nhẹ trên cùng cho nhãn thương hiệu & nhãn tin nóng
      `drawbox=x=0:y=0:w=1080:h=86:color=#020617@0.58:t=fill,` +
      `drawbox=x=32:y=20:w=520:h=48:color=#E11D48:t=fill,` +
      `drawbox=x=736:y=20:w=312:h=48:color=#0F172A@0.90:t=fill,` +
      `drawbox=x=736:y=20:w=312:h=48:color=#F59E0B:t=3,` +
      // Thanh phân tách vàng rực giữa ảnh thật & khung chữ tin nóng
      `drawbox=x=0:y=606:w=1080:h=8:color=#F59E0B:t=fill,` +
      `drawbox=x=0:y=614:w=1080:h=390:color=#0B1120:t=fill,` +
      // Chân trang nguồn báo chí + lời mời bình luận
      `drawbox=x=0:y=1004:w=1080:h=76:color=#9F1239:t=fill,` +
      `drawbox=x=0:y=1000:w=1080:h=4:color=#F59E0B:t=fill,` +
      `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(tagFile)}':expansion=none:fontcolor=white:fontsize=23:x=52:y=32,` +
      `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(brandFile)}':expansion=none:fontcolor=#FACC15:fontsize=23:x=760:y=32,` +
      `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(headFile)}':expansion=none:fontcolor=#FEF08A:fontsize=40:line_spacing=12:x=(w-text_w)/2:y=646,` +
      `drawtext=fontfile='${esc(boldFont)}':textfile='${esc(subFile)}':expansion=none:fontcolor=#E2E8F0:fontsize=27:line_spacing=10:x=(w-text_w)/2:y=868,` +
      `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(srcFile)}':expansion=none:fontcolor=white:fontsize=21:x=(w-text_w)/2:y=1030[out]`
  );

  const res = spawnSync(
    FFMPEG_BIN,
    ['-y', ...inputs, '-filter_complex', filters.join(';'), '-map', '[out]', '-frames:v', '1', outPng],
    { encoding: 'utf8', maxBuffer: 40 * 1024 * 1024 }
  );
  if (res.status !== 0) {
    throw new Error(`FFmpeg dựng viral-card lỗi: ${(res.stderr || '').slice(-800)}`);
  }

  fs.rmSync(workDir, { recursive: true, force: true });
  console.log(`✅ Đã dựng Thẻ Ảnh Tin Nóng 1080x1080 (kèm ảnh gốc chính xác): ${outPng}`);
}

main();
