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

/**
 * Xóa mã tập / nhãn series dài dòng ở đầu tiêu đề ("BẾP NGON MỖI NGÀY #09: ", "PHÂN TÍCH LUẬT 2026 #10: ",
 * "RADIO TÂM SỰ 8X #04: ", "LỊCH BÓNG ĐÁ & NHẬN ĐỊNH CHUYÊN SÂU 30/12/2026: ", "NHẬN ĐỊNH ")
 * để 40 ký tự đầu tiên trên điện thoại & YouTube Search đập thẳng vào câu Hook gây tò mò nhất!
 */
export function cleanViralTitle(rawTitle) {
  let t = String(rawTitle || '').replace(/\s+/g, ' ').trim();
  const patterns = [
    /^(?:BẾP NGON MỖI NGÀY|MẸO AI THỰC CHIẾN|MẸO AI|THỰC HÀNH AI CHI TIẾT|HƯỚNG DẪN AI THỰC CHIẾN(?:\s*\d{4})?|PHÂN TÍCH LUẬT(?:\s*\d{4})?|PHÂN TÍCH PHÁP LÝ CHUYÊN SÂU|PHÂN TÍCH CHUYÊN SÂU LUẬT(?:\s*\d{4})?|LUẬT TRANH LUẬN|VF3 THỰC CHIẾN|VF3 THỰC TẾ|CHUYỆN PHẬT PHÁP|LỜI PHẬT DẠY|KÝ ỨC 8X|RADIO TÂM SỰ 8X|TRUYỆN MA(?:\s+(?:VIỆT NAM|TRUNG QUỐC|THÁI LAN|ĐÀI LOAN|NHẬT BẢN|ĐÊM KHUYA))?|ĐIỂM TIN VIRAL|LỊCH BÓNG ĐÁ\s*&\s*NHẬN ĐỊNH CHUYÊN SÂU|NHẬN ĐỊNH)\s*(?:#\d+)?\s*(?:\(\d{1,2}\/\d{1,2}\/\d{4}\)|\d{1,2}\/\d{1,2}\/\d{4})?\s*[:\-–|]\s*/i,
    /^NHẬN ĐỊNH\s+(?=[A-ZÀ-Ỹ])/i,
  ];
  for (const re of patterns) {
    const next = t.replace(re, '').trim();
    if (next.length >= 16) t = next;
  }
  if (t.length > 0) {
    t = t.charAt(0).toUpperCase() + t.slice(1);
  }
  return t;
}

/**
 * Làm dịu nhẹ các từ khóa nhạy cảm dễ bị bộ lọc tự động Facebook Reels bóp reach (còn 5 view)
 * ở 2 dòng đầu caption (áp dụng cho kênh Luật & Đời Sống và Cảnh Giác Lừa Đảo), vẫn giữ nguyên nghĩa chuẩn xác!
 */
export function sanitizeFbReachCaption(caption, channelId = '') {
  const raw = String(caption || '').trim();
  if (!raw || (channelId !== 'luat-doi-song' && channelId !== 'chong-lua-dao')) return raw;

  const headLen = Math.min(260, raw.length);
  let head = raw.slice(0, headLen);
  const tail = raw.slice(headLen);

  const softMap = [
    [/\bđi tù\b/gi, 'vướng lao lý'],
    [/\bphạt tù\b/gi, 'chế tài nghiêm khắc'],
    [/\btù chung thân\b/gi, 'mức án cao nhất'],
    [/\bkhởi tố\b/gi, 'xử lý hình sự'],
    [/\blừa đảo\b/gi, 'bẫy tài chính tinh vi'],
    [/\bchiếm đoạt\b/gi, 'lấy mất tài sản'],
    [/\bma túy\b/gi, 'chất cấm'],
    [/\bgiết người\b/gi, 'trọng án'],
    [/\btự tử\b/gi, 'nghĩ quẩn'],
    [/\bbùa yêu\b/gi, 'chiêu trò tâm linh'],
  ];

  for (const [re, rep] of softMap) {
    head = head.replace(re, rep);
  }
  return head + tail;
}
