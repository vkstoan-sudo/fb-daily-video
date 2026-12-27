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
const ACCESSTRADE_CONFIG_PATH = path.join(ROOT_DIR, 'config', 'accesstrade-links.json');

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

function loadJsonSafe(filePath) {
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function resolveOfferFromConfig(cfg, { channelId, title = '', topic = '', text = '' }) {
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
        score += nkw.includes(' ') ? 3 : 2;
        if (!firstMatched) firstMatched = kw;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      best = {
        store: String(item.store || '').trim(),
        label: String(item.label || 'Sản phẩm gợi ý').trim(),
        url: itemUrl,
        matchedKeyword: firstMatched,
      };
    }
  }

  if (best) return best;

  const defItem = chCfg.default_item || {};
  const defUrl = isValidHttpUrl(defItem.url) ? defItem.url.trim() : isValidHttpUrl(envUrl) ? envUrl : '';
  if (!defUrl) return null;

  return {
    store: String(defItem.store || '').trim(),
    label: String(defItem.label || 'Sản phẩm gợi ý').trim(),
    url: defUrl,
    matchedKeyword: 'default',
  };
}

/**
 * Tìm sản phẩm Shopee Affiliate khớp sát nhất với chủ đề video của kênh
 * (tự động kèm thêm ưu đãi đa sàn Lazada/Tiki/Fahasa từ AccessTrade nếu đã cấu hình).
 */
export function resolveShopeeOffer({ channelId, title = '', topic = '', text = '' }) {
  const primary = resolveOfferFromConfig(loadJsonSafe(SHOPEE_CONFIG_PATH), { channelId, title, topic, text });
  const secondary = resolveOfferFromConfig(loadJsonSafe(ACCESSTRADE_CONFIG_PATH), { channelId, title, topic, text });
  if (!primary && !secondary) return null;
  if (!primary) return secondary;
  if (secondary && secondary.url !== primary.url) {
    return { ...primary, secondary };
  }
  return primary;
}

/**
 * Gắn gọn gàng sản phẩm Shopee (+ link so giá đa sàn AccessTrade nếu có) vào Bình luận đầu tiên Facebook.
 */
export function appendShopeeToFirstComment(baseComment, offer) {
  const cleanBase = String(baseComment || '').trim();
  if (!offer?.url) return cleanBase;
  const blocks = [`🛒 ${offer.label}:\n👉 ${offer.url}`];
  if (offer.secondary?.url) {
    const storeTag = offer.secondary.store ? ` (${offer.secondary.store})` : ' (Lazada/Tiki)';
    blocks.push(`💙 Tham khảo thêm${storeTag} — ${offer.secondary.label}:\n👉 ${offer.secondary.url}`);
  }
  const affBlock = blocks.join('\n\n');
  return cleanBase ? `${cleanBase}\n\n${affBlock}` : affBlock;
}

/**
 * Gắn gọn gàng sản phẩm Shopee (+ link đa sàn AccessTrade nếu có) vào Mô tả video YouTube.
 */
export function appendShopeeToYouTubeDesc(baseDesc, offer) {
  const cleanBase = String(baseDesc || '').trim();
  if (!offer?.url) return cleanBase;
  const lines = [
    '🛒 Gợi ý sản phẩm phù hợp (Link tiếp thị liên kết chính hãng):',
    `• Shopee: ${offer.label} — ${offer.url}`,
  ];
  if (offer.secondary?.url) {
    const storeTag = offer.secondary.store || 'Lazada/Tiki';
    lines.push(`• ${storeTag}: ${offer.secondary.label} — ${offer.secondary.url}`);
  }
  const affBlock = lines.join('\n');
  return cleanBase ? `${cleanBase}\n\n${affBlock}` : affBlock;
}
