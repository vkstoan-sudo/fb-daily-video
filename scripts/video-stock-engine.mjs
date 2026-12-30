/**
 * Lõi Tìm & Tải Video Chuyển Động Thật HD Dọc 9:16 (Stock Motion Video MP4) miễn phí bản quyền thương mại 100%
 * dùng cho các kênh Reels (`am-thuc`, `meo-ai`, `phat-giao`, `luat-doi-song`, `tin-viral`):
 *  - Giữ nguyên ảnh chụp thật cho `vf3` (xe VF3 thật) và `ky-uc-8x` (22 ảnh tư liệu 1989-1999 thật)!
 *  - Tầng 1 (Khuyên dùng - Miễn phí 100%): **Pixabay Video API** (`PIXABAY_API_KEY` — 100 req/phút, kho hàng trăm nghìn clip quay thật HD)
 *  - Tầng 2 (Dự phòng): **Pexels Video API** (`PEXELS_API_KEY` — clip dọc 9:16 HD)
 *  - Chống trùng video ID trong cùng 1 tập Reels; tải tệp MP4 HD (~1-20 MB) về `scene-N.mp4`
 *    để `render-video.mjs` dựng mượt mà nhanh hơn cả ảnh tĩnh zoompan!
 *  - Nếu chưa có API key hoặc cảnh không có clip khớp -> trả về `null` để tự dùng ảnh ngữ cảnh (an toàn 100%).
 */

import fs from 'node:fs';
import path from 'node:path';

export const MOTION_VIDEO_CHANNELS = new Set([
  'am-thuc',
  'meo-ai',
  'phat-giao',
  'luat-doi-song',
  'tin-viral',
]);

const CHANNEL_VIDEO_FALLBACKS = {
  'am-thuc': ['cooking wok', 'frying pan food', 'chopping vegetables', 'boiling soup kitchen', 'asian food cooking'],
  'meo-ai': ['typing laptop', 'office computer', 'smartphone technology', 'digital data screen', 'working desk'],
  'phat-giao': ['buddhist temple', 'lotus flower water', 'sunrise nature calm', 'incense smoke meditation', 'peaceful lantern'],
  'luat-doi-song': ['city traffic', 'signing contract office', 'courthouse building', 'business meeting', 'house keys'],
  'tin-viral': ['scrolling smartphone', 'city night lights', 'people cafe talking', 'crowd street walking', 'social media phone'],
};

function cleanQuery(raw, maxWords = 3) {
  const stop = new Set(['the', 'and', 'with', 'for', 'from', 'very', 'realistic', 'cinematic', 'vertical', 'portrait', 'photo', 'image', 'strictly', 'no', 'text']);
  return String(raw || '')
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !stop.has(w.toLowerCase()))
    .slice(0, maxWords)
    .join(' ')
    .trim();
}

async function searchPixabayVideo(query, apiKey, state) {
  if (!query || !apiKey) return null;
  if (!state.pixabayCache) state.pixabayCache = new Map();
  if (!state.usedVideoIds) state.usedVideoIds = new Set();

  const key = query.toLowerCase();
  let hits = state.pixabayCache.get(key);
  if (!hits) {
    try {
      const url = `https://pixabay.com/api/videos/?key=${encodeURIComponent(apiKey)}&q=${encodeURIComponent(query)}&per_page=12&safesearch=true`;
      const res = await fetch(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) return null;
      const data = await res.json();
      hits = (data.hits || []).filter((v) => Number(v.duration || 0) >= 4 && Number(v.duration || 0) <= 50);
      state.pixabayCache.set(key, hits);
    } catch {
      return null;
    }
  }

  for (const v of hits) {
    const uid = `px_${v?.id}`;
    if (!v?.id || state.usedVideoIds.has(uid)) continue;
    // Ưu tiên chất lượng Full HD / HD sắc nét (large >= 1920p hoặc medium >= 1280p, tránh small 640p bị mờ bể!)
    const candidates = [v.videos?.large, v.videos?.medium, v.videos?.small].filter(
      (f) => f?.url && Number(f.width || 0) >= 960
    );
    const fileObj =
      candidates.find((f) => Number(f.size || 0) > 0 && Number(f.size) <= 24 * 1024 * 1024) ||
      candidates[0] ||
      v.videos?.medium ||
      v.videos?.large;
    if (!fileObj?.url) continue;
    try {
      const dl = await fetch(fileObj.url, { signal: AbortSignal.timeout(35000) });
      if (!dl.ok) continue;
      const buf = Buffer.from(await dl.arrayBuffer());
      if (buf.length < 150_000 || buf.length > 26 * 1024 * 1024) continue;
      state.usedVideoIds.add(uid);
      return { buf, id: v.id, provider: 'PixabayVideo', query };
    } catch {}
  }
  return null;
}

function pickBestPexelsMp4(videoFiles) {
  const mp4s = (Array.isArray(videoFiles) ? videoFiles : []).filter(
    (f) => f?.file_type === 'video/mp4' && f?.link && Number(f.width || 0) >= 480 && Number(f.height || 0) >= 640
  );
  if (mp4s.length === 0) return null;
  return mp4s.find((f) => f.width >= 720 && f.width <= 1200) || mp4s[0];
}

async function searchPexelsVideo(query, apiKey, state) {
  if (!query || !apiKey) return null;
  if (!state.pexelsCache) state.pexelsCache = new Map();
  if (!state.usedVideoIds) state.usedVideoIds = new Set();

  const key = query.toLowerCase();
  let videos = state.pexelsCache.get(key);
  if (!videos) {
    try {
      const url = `https://api.pexels.com/videos/search?query=${encodeURIComponent(query)}&orientation=portrait&size=medium&per_page=10`;
      const res = await fetch(url, {
        headers: { Authorization: apiKey },
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) return null;
      const data = await res.json();
      videos = (data.videos || []).filter((v) => Number(v.duration || 0) >= 4 && Number(v.duration || 0) <= 45);
      state.pexelsCache.set(key, videos);
    } catch {
      return null;
    }
  }

  for (const v of videos) {
    const uid = `pe_${v?.id}`;
    if (!v?.id || state.usedVideoIds.has(uid)) continue;
    const file = pickBestPexelsMp4(v.video_files);
    if (!file) continue;
    try {
      const dl = await fetch(file.link, { signal: AbortSignal.timeout(35000) });
      if (!dl.ok) continue;
      const buf = Buffer.from(await dl.arrayBuffer());
      if (buf.length < 150_000 || buf.length > 26 * 1024 * 1024) continue;
      state.usedVideoIds.add(uid);
      return { buf, id: v.id, provider: 'PexelsVideo', query };
    } catch {}
  }
  return null;
}

/**
 * Tải clip chuyển động thật HD từ Pixabay / Pexels cho 1 cảnh Reels.
 */
export async function resolveStockMotionVideo({ channelId, sceneIndex, stockKeywords, destMp4Path, state = {} }) {
  if (!MOTION_VIDEO_CHANNELS.has(channelId)) return null;
  const pixabayKey = (process.env.PIXABAY_API_KEY || '').trim();
  const pexelsKey = (process.env.PEXELS_API_KEY || '').trim();
  if (!pixabayKey && !pexelsKey) return null;

  const queries = [];
  const primary = cleanQuery(stockKeywords, 3);
  const shorter = cleanQuery(stockKeywords, 2);
  if (primary) queries.push(primary);
  if (shorter && shorter !== primary) queries.push(shorter);

  const fallbacks = CHANNEL_VIDEO_FALLBACKS[channelId] || [];
  if (fallbacks.length > 0) {
    queries.push(fallbacks[sceneIndex % fallbacks.length]);
    queries.push(fallbacks[(sceneIndex + 1) % fallbacks.length]);
  }

  for (const q of queries) {
    const hit =
      (pixabayKey ? await searchPixabayVideo(q, pixabayKey, state) : null) ||
      (pexelsKey ? await searchPexelsVideo(q, pexelsKey, state) : null);
    if (hit) {
      fs.mkdirSync(path.dirname(destMp4Path), { recursive: true });
      fs.writeFileSync(destMp4Path, hit.buf);
      return {
        fileName: path.basename(destMp4Path),
        filePath: destMp4Path,
        source: `${hit.provider} ("${hit.query}" #${hit.id})`,
        mb: (hit.buf.length / (1024 * 1024)).toFixed(2),
      };
    }
  }
  return null;
}
