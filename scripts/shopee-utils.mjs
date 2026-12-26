/**
 * Bộ tự động khớp Link Shopee Affiliate theo chủ đề video cho từng kênh (an toàn thuật toán 100%):
 *  - Facebook (Reels / Video dài): CHỈ chèn vào Bình luận đầu tiên (First Comment), KHÔNG chèn vào caption chính để tránh bóp Reach.
 *  - YouTube (Shorts / Video dài): Chèn gọn vào Mô tả video (Description) kèm ghi chú tiếp thị liên kết minh bạch.
 *  - Hỗ trợ đọc link từ `config/shopee-links.json` và ghi đè nhanh từ biến môi trường / GitHub Secrets (`SHOPEE_LINK_*`).
 *  - Nếu kênh/sản phẩm chưa điền link thật hợp lệ (`https://...`), tự động bỏ qua sạch sẽ (không bao giờ đăng link rỗng).
 */

import fs from 'node:fs';
import path from 'node:path';
import { ROOT_DIR } from './channel-utils.mjs';

const SHOPEE_CONFIG_PATH = path.join(ROOT_DIR, 'config', 'shopee-links.json');

function normalizeVi(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isValidHttpUrl(url) {
  const s = String(url || '').trim();
  return /^https?:\/\/[^\s]+$/i.test(s);
}

function loadShopeeConfig() {
  if (!fs.existsSync(SHOPEE_CONFIG_PATH)) return null;
  try {
    return JSON.parse(fs.readFileSync(SHOPEE_CONFIG_PATH, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Tìm sản phẩm Shopee Affiliate khớp sát nhất với chủ đề video của kênh.
 * Trả về `{ label, url, matchedKeyword }` hoặc `null` nếu chưa cấu hình link thật.
 */
export function resolveShopeeOffer({ channelId, title = '', topic = '', text = '' }) {
  const cfg = loadShopeeConfig();
  if (!cfg?.channels) return null;

  let chCfg = cfg.channels[channelId];
  if (chCfg?.alias_of && cfg.channels[chCfg.alias_of]) {
    chCfg = cfg.channels[chCfg.alias_of];
  }
  if (!chCfg || chCfg.enabled === false) return null;

  const envUrl = chCfg.env_fallback ? (process.env[chCfg.env_fallback] || '').trim() : '';
  const haystack = normalizeVi(`${title} ${topic} ${text}`);

  const items = Array.isArray(chCfg.items) ? chCfg.items : [];
  let best = null;
  let bestScore = 0;

  for (const item of items) {
    const itemUrl = isValidHttpUrl(item.url) ? item.url.trim() : isValidHttpUrl(envUrl) ? envUrl : '';
    if (!itemUrl) continue;
    const kws = Array.isArray(item.keywords) ? item.keywords : [];
    let score = 0;
    let firstMatched = '';
    for (const kw of kws) {
      const nkw = normalizeVi(kw);
      if (!nkw) continue;
      if (haystack.includes(nkw)) {
        // Cụm từ nhiều chữ được cộng điểm cao hơn từ đơn
        score += nkw.includes(' ') ? 3 : 2;
        if (!firstMatched) firstMatched = kw;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      best = {
        label: String(item.label || 'Sản phẩm gợi ý trên Shopee').trim(),
        url: itemUrl,
        matchedKeyword: firstMatched,
      };
    }
  }

  if (best) return best;

  // Dự phòng: dùng link mặc định của kênh (hoặc biến môi trường SHOPEE_LINK_*)
  const defItem = chCfg.default_item || {};
  const defUrl = isValidHttpUrl(defItem.url) ? defItem.url.trim() : isValidHttpUrl(envUrl) ? envUrl : '';
  if (!defUrl) return null;

  return {
    label: String(defItem.label || 'Sản phẩm gợi ý trên Shopee').trim(),
    url: defUrl,
    matchedKeyword: 'default',
  };
}

/**
 * Gắn gọn gàng sản phẩm Shopee khớp chủ đề vào Bình luận đầu tiên Facebook (an toàn 100% Reach).
 */
export function appendShopeeToFirstComment(baseComment, offer) {
  const cleanBase = String(baseComment || '').trim();
  if (!offer?.url) return cleanBase;
  const shopeeBlock = `🛒 ${offer.label}:\n👉 ${offer.url}`;
  return cleanBase ? `${cleanBase}\n\n${shopeeBlock}` : shopeeBlock;
}

/**
 * Gắn gọn gàng sản phẩm Shopee khớp chủ đề vào Mô tả video YouTube (minh bạch Affiliate).
 */
export function appendShopeeToYouTubeDesc(baseDesc, offer) {
  const cleanBase = String(baseDesc || '').trim();
  if (!offer?.url) return cleanBase;
  const shopeeBlock = `🛒 Gợi ý sản phẩm phù hợp (Link tiếp thị liên kết Shopee):\n• ${offer.label}: ${offer.url}`;
  return cleanBase ? `${cleanBase}\n\n${shopeeBlock}` : shopeeBlock;
}
