/**
 * Lõi Phụ Đề Nhảy Từng Cụm Từ Chuẩn CapCut (Synced Kinetic Captions) dùng chung cho toàn bộ Reels/Shorts:
 *  - Tự động tách lời đọc (narration) thành các cụm ngắn 4-6 từ tự nhiên theo dấu câu tiếng Việt
 *  - Đồng bộ mốc thời gian (startSec -> endSec) tỷ lệ chuẩn theo độ dài âm tiết/ký tự khớp với file giọng đọc thật
 *  - Xuất chuỗi filter FFmpeg `drawtext` với `enable='between(t,s,e)'`, phông Be Vietnam Pro ExtraBold,
 *    đổi màu nhấn nổi bật (Vàng #FACC15 cho cụm chứa con số / từ khóa mạnh / mở đầu, Trắng #FFFFFF xen kẽ),
 *    viền đen dày + hộp nền bán trong suốt tại vùng an toàn Reels/Shorts (0% lỗi ô vuông!).
 */

import fs from 'node:fs';
import path from 'node:path';
import { sanitizeDisplayText } from './channel-utils.mjs';

function escapeFilterPath(p) {
  return String(p || '').replace(/\\/g, '/').replace(/:/g, '\\:');
}

const IMPACT_WORD_PATTERN =
  /\d|triệu|tỷ|nghìn|phần trăm|đừng|tuyệt đối|sai lầm|bí quyết|cảnh báo|lừa đảo|mất trắng|ngay lập tức|sốc|bí mật|chú ý|nhớ kỹ|100%|3 không|3 phải/i;

/**
 * Tách lời thoại tiếng Việt thành các cụm ngắn 4-6 từ tự nhiên để chạy phụ đề động kiểu CapCut.
 */
export function splitNarrationIntoCaptionPhrases(narration, { maxWordsPerChunk = 5, maxCharsPerLine = 20 } = {}) {
  const clean = sanitizeDisplayText(narration)
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return [];

  // Tách theo ngắt nhịp tự nhiên (dấu chấm, chấm hỏi, chấm than, dấu phẩy, hai chấm, chấm phẩy)
  const clauses = clean
    .split(/(?<=[.!?…,:;])\s+/)
    .map((c) => c.trim())
    .filter(Boolean);

  const rawPhrases = [];
  for (const clause of clauses) {
    const words = clause.split(/\s+/).filter(Boolean);
    if (words.length <= maxWordsPerChunk) {
      rawPhrases.push(clause);
      continue;
    }
    // Chia đều cụm dài sao cho không bị lẻ 1 từ ở cuối
    const chunkCount = Math.ceil(words.length / maxWordsPerChunk);
    const idealSize = Math.ceil(words.length / chunkCount);
    for (let i = 0; i < words.length; i += idealSize) {
      rawPhrases.push(words.slice(i, i + idealSize).join(' '));
    }
  }

  // Gộp các cụm quá ngắn (1-2 từ) vào cụm liền kề nếu tổng vẫn <= 6 từ
  const merged = [];
  for (const p of rawPhrases) {
    const pWords = p.split(/\s+/).length;
    if (merged.length > 0 && pWords <= 2) {
      const prev = merged[merged.length - 1];
      if (prev.split(/\s+/).length + pWords <= maxWordsPerChunk + 1) {
        merged[merged.length - 1] = `${prev} ${p}`;
        continue;
      }
    }
    merged.push(p);
  }

  // Gói mỗi cụm tối đa 2 dòng cân đối
  return merged.map((phrase) => {
    const words = phrase.split(/\s+/);
    if (phrase.length <= maxCharsPerLine || words.length <= 2) return phrase;
    let bestSplit = Math.ceil(words.length / 2);
    let bestDiff = Infinity;
    for (let i = 1; i < words.length; i++) {
      const l1 = words.slice(0, i).join(' ').length;
      const l2 = words.slice(i).join(' ').length;
      const diff = Math.abs(l1 - l2);
      if (l1 <= maxCharsPerLine + 3 && l2 <= maxCharsPerLine + 3 && diff < bestDiff) {
        bestDiff = diff;
        bestSplit = i;
      }
    }
    return `${words.slice(0, bestSplit).join(' ')}\n${words.slice(bestSplit).join(' ')}`;
  });
}

/**
 * Tạo mảng chuỗi `drawtext` FFmpeg cho các cụm phụ đề đồng bộ thời gian thực trong 1 cảnh.
 */
export function buildSyncedCaptionFilters({
  narration,
  fallbackSubtitle = '',
  speechStartSec = 0.08,
  speechDurationSec,
  totalClipSec,
  fontPath,
  workDir,
  prefix,
  yExpr = 'h*0.64',
  fontSize = 58,
  highlightColor = '#FACC15',
  baseColor = '#FFFFFF',
  boxColor = 'black@0.76',
  maxWordsPerChunk = 5,
  maxCharsPerLine = 20,
}) {
  const sourceText = sanitizeDisplayText(narration || fallbackSubtitle);
  const phrases = splitNarrationIntoCaptionPhrases(sourceText, { maxWordsPerChunk, maxCharsPerLine });
  if (phrases.length === 0) return [];

  // Tính trọng số thời gian từng cụm theo độ dài ký tự + thêm nhịp nghỉ ngắn ở dấu câu
  const weights = phrases.map((p) => {
    const bare = p.replace(/\s+/g, '');
    const punctBonus = /[.!?…]$/.test(p.trim()) ? 5 : /[,:;]$/.test(p.trim()) ? 2.5 : 0;
    return Math.max(4, bare.length + punctBonus);
  });
  const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;

  const effDur = Math.max(0.6, Number(speechDurationSec) || Math.max(0.6, totalClipSec - speechStartSec - 0.12));
  const escFont = escapeFilterPath(fontPath);
  const filters = [];

  let cursor = Math.max(0, speechStartSec);
  for (let i = 0; i < phrases.length; i++) {
    const dur = (effDur * weights[i]) / totalWeight;
    const start = i === 0 ? 0 : cursor;
    const end = i === phrases.length - 1 ? totalClipSec : Math.min(totalClipSec, cursor + dur);
    cursor += dur;

    const txtPath = path.join(workDir, `${prefix}-cap-${i}.txt`);
    fs.writeFileSync(txtPath, phrases[i], 'utf8');

    // Cụm chứa con số/từ khóa mạnh hoặc cụm mở đầu/chẵn được nhấn màu Vàng nổi bật kiểu CapCut
    const isHighlight = i === 0 || IMPACT_WORD_PATTERN.test(phrases[i]) || i % 3 === 2;
    const color = isHighlight ? highlightColor : baseColor;
    const size = isHighlight ? fontSize + 4 : fontSize;

    filters.push(
      `drawtext=fontfile='${escFont}':textfile='${escapeFilterPath(txtPath)}':expansion=none:` +
        `fontcolor=${color}:fontsize=${size}:line_spacing=14:` +
        `x=(w-text_w)/2:y=${yExpr}:` +
        `box=1:boxcolor=${boxColor}:boxborderw=22:borderw=4:bordercolor=black@0.95:` +
        `enable='between(t,${start.toFixed(3)},${end.toFixed(3)})'`
    );
  }

  return filters;
}
