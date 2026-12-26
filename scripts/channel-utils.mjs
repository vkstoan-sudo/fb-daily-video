/**
 * Tiện ích dùng chung cho hệ thống đa kênh (meo-ai, phat-giao, luat-doi-song).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const ROOT_DIR = path.resolve(__dirname, '..');

export function getTodayVN() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function getDefaultSlotVN() {
  const hourStr = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    hour12: false,
  }).format(new Date());
  return parseInt(hourStr, 10) < 14 ? 'morning' : 'evening';
}

export function loadChannelConfig(channelId = 'meo-ai') {
  const id = (channelId || 'meo-ai').trim();
  const channelPath = path.join(ROOT_DIR, 'config', 'channels', `${id}.json`);
  if (fs.existsSync(channelPath)) {
    return JSON.parse(fs.readFileSync(channelPath, 'utf8'));
  }
  const fallbackPath = path.join(ROOT_DIR, 'config', 'content.json');
  if (fs.existsSync(fallbackPath)) {
    return {
      channel_id: id,
      fb_page_id_env: 'FB_PAGE_ID',
      fb_token_env: 'FB_PAGE_ACCESS_TOKEN',
      history_file: 'output/history.json',
      ...JSON.parse(fs.readFileSync(fallbackPath, 'utf8')),
    };
  }
  throw new Error(`Không tìm thấy cấu hình kênh "${id}" tại ${channelPath}`);
}

export function resolveRunKey(channelId, date, slot) {
  const ch = (channelId || 'meo-ai').trim();
  const base = slot && slot !== 'none' ? `${date}-${slot}` : date;
  return `${ch}-${base}`;
}

export function resolveHistoryPath(channelConfig) {
  const rel = channelConfig.history_file || 'output/history.json';
  return path.isAbsolute(rel) ? rel : path.join(ROOT_DIR, rel);
}

/**
 * Ưu tiên tuyệt đối font chuyên dụng tiếng Việt Be Vietnam Pro đóng gói sẵn trong repo
 * (assets/fonts/BeVietnamPro-*.ttf) để hiển thị đồng nhất 100% dấu tiếng Việt trên cả Windows & Linux,
 * không bao giờ lỗi ô vuông (tofu).
 */
export function resolveDedicatedVietnameseFont(weight = 'bold') {
  const primary =
    weight === 'extrabold'
      ? [
          path.join(ROOT_DIR, 'assets', 'fonts', 'BeVietnamPro-ExtraBold.ttf'),
          path.join(ROOT_DIR, 'assets', 'fonts', 'BeVietnamPro-Bold.ttf'),
        ]
      : [
          path.join(ROOT_DIR, 'assets', 'fonts', 'BeVietnamPro-Bold.ttf'),
          path.join(ROOT_DIR, 'assets', 'fonts', 'BeVietnamPro-ExtraBold.ttf'),
        ];

  const fallbacks = [
    'C:/Windows/Fonts/segoeuib.ttf',
    'C:/Windows/Fonts/arialbd.ttf',
    '/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
  ];

  for (const fontPath of [...primary, ...fallbacks]) {
    if (fs.existsSync(fontPath)) {
      return fontPath;
    }
  }
  throw new Error('Không tìm thấy font tiếng Việt chuyên dụng (assets/fonts/BeVietnamPro-Bold.ttf).');
}

/**
 * Làm sạch tuyệt đối văn bản trước khi vẽ lên video bằng FFmpeg drawtext:
 *  - Chuẩn hóa Unicode NFC (tránh tách dấu tiếng Việt gây lỗi ô vuông/vỡ dấu)
 *  - Loại bỏ toàn bộ emoji, ký tự biến thể (FE0F), ký tự ẩn (ZWJ/BOM) vốn không có trong font chữ
 *  - Chuẩn hóa dấu gạch ngang, ngoặc kép, dấu chấm tròn, dấu ba chấm về ký tự chuẩn có glyph 100%
 *  - Giữ nghiêm ngặt ký tự Latin + đầy đủ bảng chữ cái & thanh điệu tiếng Việt (U+00C0–U+024F, U+1E00–U+1EFF)
 */
export function sanitizeDisplayText(text) {
  return String(text || '')
    .normalize('NFC')
    .replace(/[\uFE0E\uFE0F\u200B-\u200D\uFEFF\uFFFD]/g, '')
    .replace(/\p{Extended_Pictographic}/gu, '')
    .replace(/[•·●▪▫◆◇★☆✦✧►▶▸]/g, '|')
    .replace(/[—–―]/g, '-')
    .replace(/…/g, '...')
    .replace(/[“”„‟«»]/g, '"')
    .replace(/[‘’‚‛`´]/g, "'")
    .replace(/\u00A0/g, ' ')
    .replace(/[^\n\r\t \x21-\x7E\u00C0-\u024F\u1E00-\u1EFF]/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
