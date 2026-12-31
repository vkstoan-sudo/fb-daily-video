/**
 * Bộ tự động khớp Link Shopee Affiliate + AccessTrade theo chủ đề video cho từng kênh (an toàn thuật toán 100%):
 *  - CHẾ ĐỘ NUÔI KÊNH AN TOÀN TỰ ĐỘNG (`< 100 follow/sub`):
 *      + Tự đọc số follow Facebook & sub YouTube thực tế trong `output/daily-metrics-history.json`.
 *      + Với 11 kênh nội dung: khi chưa đạt 100 follow FB (hoặc 100 sub YT), TỰ ĐỘNG ẨN link rút gọn ngoài ở Bình luận đầu tiên
 *        và Mô tả YouTube để thuật toán bơm đề xuất tối đa (khi cán mốc >= 100 follow/sub sẽ TỰ BẬT LẠI 100%!).
 *      + Với kênh chốt đơn `review-do-hay` (Góc Đồ Tiện Ích 24/7): LUÔN GIỮ link Shopee 1-1 trên Facebook Bình luận đầu tiên;
 *        riêng trên YouTube khi < 50 sub sẽ hiển thị dòng mời gọn sạch không URL để phá Sandbox 0 view YouTube!
 *      + Bot tự động trả lời bình luận (`auto-reply-comments.mjs`) vẫn luôn gửi link bình thường khi có người hỏi.
 *      + Có thể bật cưỡng bức mọi kênh bất cứ lúc nào bằng biến môi trường `FORCE_ENABLE_LINKS=true`.
 */

import fs from 'node:fs';
import path from 'node:path';
import { ROOT_DIR } from './channel-utils.mjs';

const SHOPEE_CONFIG_PATH = path.join(ROOT_DIR, 'config', 'shopee-links.json');
const ACCESSTRADE_CONFIG_PATH = path.join(ROOT_DIR, 'config', 'accesstrade-links.json');
const METRICS_HISTORY_PATH = path.join(ROOT_DIR, 'output', 'daily-metrics-history.json');

const MIN_FOLLOWERS_FOR_LINKS = Number(process.env.MIN_FOLLOWERS_FOR_LINKS || 100);
const MIN_YT_SUBS_GADGET = Number(process.env.MIN_YT_SUBS_GADGET || 50);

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

/**
 * Đọc số follower Facebook & subscriber YouTube mới nhất của kênh từ báo cáo hằng ngày.
 */
export function getChannelMetrics(channelId) {
  const mappedId = channelId === 'ky-uc-8x-radio' ? 'ky-uc-8x' : channelId;
  const hist = loadJsonSafe(METRICS_HISTORY_PATH);
  const snaps = Array.isArray(hist?.snapshots) ? hist.snapshots : [];
  const latest = snaps[snaps.length - 1];
  const ch = latest?.channels?.[mappedId] || {};
  return {
    fb_followers: Number(ch.fb_followers || 0),
    yt_subs: Number(ch.yt_subs || 0),
  };
}

/**
 * Kiểm tra xem kênh đã vượt ngưỡng an toàn để chèn link ngoài (Affiliate / Cross-platform) chưa.
 */
export function isChannelReadyForLinks(channelId = '', platform = 'fb') {
  if (String(process.env.FORCE_ENABLE_LINKS || '').trim().toLowerCase() === 'true') return true;
  if (!channelId) return false;
  const { fb_followers, yt_subs } = getChannelMetrics(channelId);
  if (platform === 'fb') {
    if (channelId === 'review-do-hay') return true; // Kênh review chốt đơn luôn giữ link Shopee 1-1 trên Facebook!
    return fb_followers >= MIN_FOLLOWERS_FOR_LINKS;
  }
  if (platform === 'yt') {
    if (channelId === 'review-do-hay') return yt_subs >= MIN_YT_SUBS_GADGET;
    return yt_subs >= MIN_FOLLOWERS_FOR_LINKS;
  }
  return false;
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
        channelId,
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
    channelId,
    store: String(defItem.store || '').trim(),
    label: String(defItem.label || 'Sản phẩm gợi ý').trim(),
    url: defUrl,
    matchedKeyword: 'default',
  };
}

/**
 * Tìm sản phẩm Shopee Affiliate khớp sát nhất với chủ đề video của kênh
 * (tự động kèm thêm ưu đãi đa sàn CellphoneS/NXB Kim Đồng từ AccessTrade nếu đã cấu hình).
 */
export function resolveShopeeOffer({ channelId, title = '', topic = '', text = '' }) {
  const primary = resolveOfferFromConfig(loadJsonSafe(SHOPEE_CONFIG_PATH), { channelId, title, topic, text });
  const secondary = resolveOfferFromConfig(loadJsonSafe(ACCESSTRADE_CONFIG_PATH), { channelId, title, topic, text });
  if (!primary && !secondary) return null;
  if (!primary) return { ...secondary, channelId };
  if (secondary && secondary.url !== primary.url) {
    return { ...primary, channelId, secondary };
  }
  return { ...primary, channelId };
}

/**
 * Gắn gọn gàng sản phẩm Shopee (+ link so giá đa sàn AccessTrade nếu có) vào Bình luận đầu tiên Facebook.
 * Tự động áp dụng Chế Độ Nuôi Kênh An Toàn: ẩn link ngoài với 11 kênh nội dung khi < 100 follow (tự bật lại khi >= 100!).
 */
export function appendShopeeToFirstComment(baseComment, offer, opts = {}) {
  const cleanBase = String(baseComment || '').trim();
  if (!offer?.url) return cleanBase;

  const chId = opts.channelId || offer.channelId || '';
  if (!opts.force && chId && !isChannelReadyForLinks(chId, 'fb')) {
    return cleanBase;
  }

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
 * Tự động áp dụng Chế Độ Nuôi Kênh An Toàn: ẩn link rút gọn ngoài khi < 100 sub để phá Sandbox YouTube Shorts!
 */
export function appendShopeeToYouTubeDesc(baseDesc, offer, opts = {}) {
  const cleanBase = String(baseDesc || '').trim();
  if (!offer?.url) return cleanBase;

  const chId = opts.channelId || offer.channelId || '';
  if (!opts.force && chId && !isChannelReadyForLinks(chId, 'yt')) {
    if (chId === 'review-do-hay') {
      const safeHint = `🛒 Sản phẩm trong video: ${offer.label}\n👉 Bình luận "LINK" bên dưới hoặc ghé Fanpage Góc Đồ Tiện Ích 24/7 để nhận link săn sale chính hãng nhé!`;
      return cleanBase ? `${cleanBase}\n\n${safeHint}` : safeHint;
    }
    return cleanBase;
  }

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
