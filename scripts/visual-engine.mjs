/**
 * Lõi Tìm & Tải Hình Ảnh ĐÚNG 100% NGỮ CẢNH dùng chung cho toàn bộ 8 kênh:
 *  - XÓA SỔ hoàn toàn Picsum ảnh ngẫu nhiên lạc đề!
 *  - Tầng 1: Kho ảnh chuẩn bản địa đã kiểm duyệt trong `assets/visuals/<channel>/`
 *            (đặc biệt cho xe VinFast VF 3 thật — đảm bảo kênh VF3 luôn hiện xe VF3 thật!).
 *  - Tầng 2: Openverse API (hơn 800 triệu ảnh thật CC / Public Domain miễn phí 100%,
 *            không cần API key, tìm chính xác theo ngữ cảnh từng cảnh + ngữ cảnh kênh).
 *  - Tầng 3: Nguồn chuyên ngành (TheMealDB cho Ẩm Thực) + Wikimedia Commons thông minh
 *            với bộ từ khóa cốt lõi từng kênh (chống trùng ảnh trong cùng 1 video).
 */

import fs from 'node:fs';
import path from 'node:path';
import { ROOT_DIR } from './channel-utils.mjs';

const UA = 'Mozilla/5.0 (compatible; ContextVisualEngine/1.0; +https://github.com/vkstoan-sudo)';

// Bộ từ khóa ngữ cảnh cốt lõi cho từng kênh (dùng làm mỏ neo ghép với từ khóa cảnh & làm dự phòng chuẩn xác 100%)
export const CHANNEL_VISUAL_CONTEXT = {
  vf3: {
    anchor: 'VinFast VF 3',
    preferLocalCurated: true,
    fallbackQueries: [
      'VinFast VF 3',
      'electric car charging station',
      'modern compact suv car',
      'electric vehicle dashboard interior',
      'car driving city street Vietnam',
      'small electric car parking',
    ],
  },
  'meo-ai': {
    anchor: 'technology laptop',
    fallbackQueries: [
      'artificial intelligence computer screen',
      'person working laptop modern desk',
      'smartphone productivity app',
      'office worker computer workspace',
      'futuristic digital technology data',
      'coding laptop coffee desk',
    ],
  },
  'phat-giao': {
    anchor: 'buddhist temple',
    fallbackQueries: [
      'vietnamese buddhist temple pagoda',
      'pink lotus flower pond peaceful',
      'buddha statue meditation serene',
      'zen temple morning incense sunlight',
      'peaceful nature sunrise lake',
      'buddhist monastery lantern evening',
    ],
  },
  'luat-doi-song': {
    anchor: 'law justice',
    fallbackQueries: [
      'scales of justice gavel courtroom',
      'lawyer signing legal contract document',
      'courthouse building architecture',
      'law books desk office',
      'traffic street city road Vietnam',
      'real estate house key contract',
    ],
  },
  'truyen-ma': {
    anchor: 'dark spooky night',
    fallbackQueries: [
      'misty dark forest fog night',
      'abandoned old house eerie night',
      'creepy dark corridor shadows',
      'full moon cloudy dark night sky',
      'old foggy rural road night',
      'candlelight dark room mysterious',
    ],
  },
  'ky-uc-8x': {
    anchor: 'vintage nostalgia',
    fallbackQueries: [
      'vintage audio cassette tape retro',
      'old hanoi street alley Vietnam',
      'vintage bicycle golden sunset',
      'old wooden desk warm lamp light',
      'rainy window evening nostalgic light',
      'classic retro radio vintage',
    ],
  },
  'ky-uc-8x-radio': {
    anchor: 'vintage nostalgia',
    fallbackQueries: [
      'vintage radio night warm light',
      'old hanoi street evening nostalgia',
      'vintage audio cassette tape retro',
      'rainy window city lights night',
      'old bicycle village sunset Vietnam',
      'warm coffee cup vintage table night',
    ],
  },
  'am-thuc': {
    anchor: 'food cooking',
    fallbackQueries: [
      'vietnamese food dish bowl',
      'asian stir fry cooking wok',
      'braised pork rice meal',
      'fresh herbs chili garlic kitchen',
      'vietnamese pho spring rolls food',
      'homemade dinner table delicious',
    ],
  },
  'bong-da': {
    anchor: 'football stadium',
    fallbackQueries: [
      'football stadium night floodlights',
      'soccer pitch stadium crowd',
      'football match stadium green grass',
    ],
  },
  'chong-lua-dao': {
    anchor: 'security',
    fallbackQueries: [
      'smartphone call',
      'cybersecurity',
      'laptop dark',
      'credit card',
      'police car',
      'padlock security',
      'courthouse law',
      'money bank',
    ],
  },
  'tin-viral': {
    anchor: 'vietnam city lifestyle',
    fallbackQueries: [
      'smartphone social media',
      'vietnam street crowd',
      'people talking cafe',
      'modern city night lights',
      'news studio microphone',
    ],
  },
};

const BAD_TITLE_PATTERN =
  /logo|icon|svg|map of|flag of|diagram|chart|graph|screenshot|qr code|barcode|coat of arms|emblem|seal of|signature|text only|book cover|poster/i;

export function detectImageExt(buf) {
  if (!buf || buf.length < 4000) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46) return 'webp';
  return null;
}

function cleanQuery(raw) {
  return String(raw || '')
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function shortenQuery(raw, maxWords = 4) {
  const stop = new Set([
    'the', 'and', 'with', 'for', 'from', 'into', 'over', 'near', 'very', 'realistic', 'cinematic',
    'photo', 'photography', 'vertical', 'portrait', 'illustration', 'lighting', 'bokeh', 'strictly',
    'text', 'image', 'style', 'high', 'quality', 'ultra', 'shot', 'view', 'scene',
  ]);
  const words = cleanQuery(raw)
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !stop.has(w.toLowerCase()));
  return words.slice(0, maxWords).join(' ');
}

function pickLocalCuratedImage(channelId, sceneIndex, state) {
  const dir = path.join(ROOT_DIR, 'assets', 'visuals', channelId);
  if (!fs.existsSync(dir)) return null;
  const files = fs
    .readdirSync(dir)
    .filter((f) => /\.(jpg|jpeg|png|webp)$/i.test(f))
    .sort();
  if (files.length === 0) return null;

  if (!state.usedLocal) state.usedLocal = new Set();
  // Tạo offset ngẫu nhiên theo ngày để mỗi tập có thứ tự góc xe khác nhau, không lặp cảnh trong cùng 1 video
  if (state.localSeedOffset === undefined) {
    state.localSeedOffset = Math.floor(Math.random() * files.length);
  }

  for (let tries = 0; tries < files.length; tries++) {
    const idx = (state.localSeedOffset + sceneIndex * 2 + tries) % files.length;
    const chosen = files[idx];
    if (!state.usedLocal.has(chosen) || state.usedLocal.size >= files.length) {
      state.usedLocal.add(chosen);
      const fullPath = path.join(dir, chosen);
      const buf = fs.readFileSync(fullPath);
      const ext = detectImageExt(buf) || 'jpg';
      return { buf, ext, source: `Curated/${channelId}/${chosen}` };
    }
  }
  return null;
}

async function fetchOpenversePhoto(query, sceneIndex, state, { preferLandscape = false } = {}) {
  const q = cleanQuery(query);
  if (!q) return null;
  if (!state.usedUrls) state.usedUrls = new Set();
  if (!state.openverseCache) state.openverseCache = new Map();

  let results = state.openverseCache.get(q.toLowerCase());
  if (!results) {
    try {
      const apiUrl = `https://api.openverse.org/v1/images/?q=${encodeURIComponent(q)}&page_size=20`;
      const res = await fetch(apiUrl, {
        headers: { 'User-Agent': UA },
        signal: AbortSignal.timeout(16000),
      });
      if (!res.ok) return null;
      const data = await res.json();
      results = (data.results || []).filter((it) => {
        const w = Number(it.width || 0);
        const h = Number(it.height || 0);
        const title = String(it.title || '');
        if (w < 550 || h < 400) return false;
        if (BAD_TITLE_PATTERN.test(title)) return false;
        if (it.filetype && !/^(jpe?g|png|webp)$/i.test(String(it.filetype))) return false;
        const ratio = w / h;
        if (ratio > 2.6 || ratio < 0.35) return false;
        if (preferLandscape && ratio < 1.05) return false;
        return true;
      });
      state.openverseCache.set(q.toLowerCase(), results);
    } catch {
      return null;
    }
  }

  if (!results || results.length === 0) return null;
  const start = (sceneIndex * 3) % results.length;
  for (let offset = 0; offset < Math.min(results.length, 8); offset++) {
    const item = results[(start + offset) % results.length];
    const keyUrl = item.url || item.thumbnail;
    if (!keyUrl || state.usedUrls.has(keyUrl)) continue;

    // Ưu tiên thumbnail chất lượng cao của Openverse (ổn định, không bị 403) rồi mới tới URL gốc
    const urlsToTry = [item.thumbnail, item.url].filter(Boolean);
    for (const u of urlsToTry) {
      try {
        const imgRes = await fetch(u, {
          headers: { 'User-Agent': UA },
          signal: AbortSignal.timeout(18000),
        });
        if (!imgRes.ok) continue;
        const buf = Buffer.from(await imgRes.arrayBuffer());
        const ext = detectImageExt(buf);
        if (ext && buf.length > 12000) {
          state.usedUrls.add(keyUrl);
          return { buf, ext, source: `Openverse ("${q}")` };
        }
      } catch {
        // Thử URL kế tiếp
      }
    }
  }
  return null;
}

async function fetchWikimediaPhoto(query, sceneIndex, state, { preferLandscape = false } = {}) {
  const q = cleanQuery(query);
  if (!q) return null;
  if (!state.usedUrls) state.usedUrls = new Set();

  try {
    const apiUrl =
      `https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*` +
      `&generator=search&gsrnamespace=6&gsrlimit=14&gsrsearch=${encodeURIComponent(q)}` +
      `&prop=imageinfo&iiprop=url|mime|size&iiurlwidth=1280`;
    const res = await fetch(apiUrl, {
      headers: { 'User-Agent': UA },
      signal: AbortSignal.timeout(18000),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const pages = Object.values(data.query?.pages || {});
    const candidates = [];
    for (const p of pages) {
      const info = p.imageinfo?.[0];
      if (!info) continue;
      const mime = info.mime || '';
      const title = String(p.title || '');
      if (!mime.startsWith('image/jpeg') && !mime.startsWith('image/png')) continue;
      if (BAD_TITLE_PATTERN.test(title)) continue;
      const w = Number(info.width || 0);
      const h = Number(info.height || 0);
      if (w < 600 || h < 450) continue;
      if (preferLandscape && w < h) continue;
      candidates.push(info.thumburl || info.url);
    }
    if (candidates.length === 0) return null;

    const start = sceneIndex % candidates.length;
    for (let offset = 0; offset < Math.min(candidates.length, 5); offset++) {
      const url = candidates[(start + offset) % candidates.length];
      if (!url || state.usedUrls.has(url)) continue;
      try {
        const imgRes = await fetch(url, {
          headers: { 'User-Agent': UA },
          signal: AbortSignal.timeout(20000),
        });
        if (!imgRes.ok) continue;
        const buf = Buffer.from(await imgRes.arrayBuffer());
        const ext = detectImageExt(buf);
        if (ext && buf.length > 12000) {
          state.usedUrls.add(url);
          return { buf, ext, source: `Wikimedia ("${q}")` };
        }
      } catch {}
    }
  } catch {}
  return null;
}

async function fetchTheMealDbFoodPhoto(keywords, sceneIndex, state) {
  if (!state.usedUrls) state.usedUrls = new Set();
  if (!state.foodPool) {
    state.foodPool = [];
    const urls = [
      'https://www.themealdb.com/api/json/v1/1/filter.php?a=Vietnamese',
      'https://www.themealdb.com/api/json/v1/1/filter.php?a=Chinese',
      'https://www.themealdb.com/api/json/v1/1/filter.php?a=Thai',
      'https://www.themealdb.com/api/json/v1/1/filter.php?c=Pork',
      'https://www.themealdb.com/api/json/v1/1/filter.php?c=Chicken',
    ];
    for (const u of urls) {
      try {
        const res = await fetch(u, { signal: AbortSignal.timeout(12000) });
        if (!res.ok) continue;
        const data = await res.json();
        for (const m of data.meals || []) {
          if (m.strMealThumb && !state.foodPool.includes(m.strMealThumb)) {
            state.foodPool.push(m.strMealThumb);
          }
        }
      } catch {}
    }
    state.foodPool.sort(() => Math.random() - 0.5);
  }

  const firstWord = String(keywords || '')
    .replace(/[^a-zA-Z\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .find((w) => w.length >= 4);
  if (firstWord) {
    try {
      const sRes = await fetch(
        `https://www.themealdb.com/api/json/v1/1/search.php?s=${encodeURIComponent(firstWord)}`,
        { signal: AbortSignal.timeout(10000) }
      );
      if (sRes.ok) {
        const sData = await sRes.json();
        const meals = (sData.meals || []).filter((m) => m.strMealThumb && !state.usedUrls.has(m.strMealThumb));
        if (meals.length > 0) {
          const pick = meals[sceneIndex % meals.length].strMealThumb;
          const imgRes = await fetch(pick, { signal: AbortSignal.timeout(18000) });
          if (imgRes.ok) {
            const buf = Buffer.from(await imgRes.arrayBuffer());
            const ext = detectImageExt(buf);
            if (ext) {
              state.usedUrls.add(pick);
              return { buf, ext, source: `TheMealDB ("${firstWord}")` };
            }
          }
        }
      }
    } catch {}
  }

  for (let i = 0; i < state.foodPool.length; i++) {
    const thumb = state.foodPool[(sceneIndex + i) % state.foodPool.length];
    if (state.usedUrls.has(thumb)) continue;
    try {
      const imgRes = await fetch(thumb, { signal: AbortSignal.timeout(18000) });
      if (!imgRes.ok) continue;
      const buf = Buffer.from(await imgRes.arrayBuffer());
      const ext = detectImageExt(buf);
      if (ext) {
        state.usedUrls.add(thumb);
        return { buf, ext, source: 'TheMealDB Ẩm Thực' };
      }
    } catch {}
  }
  return null;
}

/**
 * Tìm & lưu ảnh ĐÚNG NGỮ CẢNH 100% cho 1 cảnh video (KHÔNG BAO GIỜ dùng Picsum ảnh ngẫu nhiên!).
 */
export async function resolveContextualImage({
  channelId,
  sceneIndex,
  stockKeywords,
  imagePrompt,
  destBasePath,
  preferLandscape = false,
  state = {},
}) {
  const ctx = CHANNEL_VISUAL_CONTEXT[channelId] || CHANNEL_VISUAL_CONTEXT['meo-ai'];
  const shortSceneKw = shortenQuery(stockKeywords || imagePrompt, 4);
  const short2Kw = shortenQuery(stockKeywords || imagePrompt, 2);

  const saveResult = (res) => {
    const filePath = `${destBasePath}.${res.ext}`;
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, res.buf);
    return { fileName: path.basename(filePath), filePath, source: res.source, kb: Math.round(res.buf.length / 1024) };
  };

  // Tầng 1: Kênh đặc thù Việt Nam có bộ ảnh thật đã kiểm duyệt (như xe VinFast VF 3!)
  // Dùng ảnh xe VF 3 thật cho các cảnh chính (cảnh 0, 1, 2, 4) hoặc xen kẽ ảnh sạc pin/nội thất từ Openverse ở cảnh 3 nếu từ khóa là nội thất/sạc!
  if (ctx.preferLocalCurated) {
    const isInteriorOrCharging = /charg|interior|dashboard|screen|cabin|battery|cable|wheel/i.test(
      `${stockKeywords || ''} ${imagePrompt || ''}`
    );
    if (!isInteriorOrCharging || sceneIndex === 0 || sceneIndex === 4) {
      const local = pickLocalCuratedImage(channelId, sceneIndex, state);
      if (local) return saveResult(local);
    }
  }

  // Tầng 2: Openverse API — tìm đúng ngữ cảnh cảnh cụ thể trước, sau đó mở rộng sang từ khóa neo của kênh
  const openverseQueries = [];
  if (channelId === 'vf3') {
    if (shortSceneKw) openverseQueries.push(shortSceneKw);
    openverseQueries.push('VinFast VF 3');
  } else {
    if (shortSceneKw) openverseQueries.push(shortSceneKw);
    if (short2Kw && short2Kw.toLowerCase() !== shortSceneKw.toLowerCase()) {
      openverseQueries.push(`${short2Kw} ${ctx.anchor}`);
    }
  }

  for (const q of openverseQueries) {
    const ov = await fetchOpenversePhoto(q, sceneIndex, state, { preferLandscape });
    if (ov) return saveResult(ov);
  }

  // Tầng 3: Riêng kênh Ẩm Thực dùng TheMealDB ảnh món ăn thật HD
  if (channelId === 'am-thuc') {
    const food = await fetchTheMealDbFoodPhoto(shortSceneKw || stockKeywords, sceneIndex, state);
    if (food) return saveResult(food);
  }

  // Tầng 4: Wikimedia Commons với từ khóa cảnh -> từ khóa dự phòng đúng chủ đề kênh
  if (shortSceneKw) {
    const wm = await fetchWikimediaPhoto(shortSceneKw, sceneIndex, state, { preferLandscape });
    if (wm) return saveResult(wm);
  }

  // Tầng 5: Kho fallback ĐÚNG CHỦ ĐỀ KÊNH (Openverse -> Wikimedia -> Local Curated) — TUYỆT ĐỐI KHÔNG dùng Picsum ngẫu nhiên!
  const fbList = ctx.fallbackQueries || [];
  for (let i = 0; i < fbList.length; i++) {
    const fbQ = fbList[(sceneIndex + i) % fbList.length];
    const ovFb = await fetchOpenversePhoto(fbQ, sceneIndex + i, state, { preferLandscape });
    if (ovFb) return saveResult(ovFb);
  }
  for (let i = 0; i < Math.min(3, fbList.length); i++) {
    const fbQ = fbList[(sceneIndex + i) % fbList.length];
    const wmFb = await fetchWikimediaPhoto(fbQ, sceneIndex + i, state, { preferLandscape });
    if (wmFb) return saveResult(wmFb);
  }

  const localFallback = pickLocalCuratedImage(channelId, sceneIndex, state);
  if (localFallback) return saveResult(localFallback);

  return null;
}
