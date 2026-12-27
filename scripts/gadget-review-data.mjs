/**
 * Bộ quét & tải video review/đập hộp sản phẩm khớp 1-1 với Danh mục Shopee Affiliate (`config/gadget-catalog.json`):
 *  - Xoay vòng thông minh sản phẩm chưa review gần đây
 *  - Gọi Bilibili Search API công khai kèm cookie buvid3 tự lấy qua /finger/spi
 *  - Ưu tiên clip demo sản phẩm rõ nét (15s - 210s), nhiều lượt xem, chưa từng dùng trong lịch sử
 *  - Tải thẳng file MP4 720p gốc (không watermark, không cần đăng nhập)
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import ffmpegPath from 'ffmpeg-static';
import { ROOT_DIR } from './channel-utils.mjs';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const FFMPEG_BIN =
  process.env.FFMPEG_BIN ||
  (process.platform === 'linux' && fs.existsSync('/usr/bin/ffmpeg') ? '/usr/bin/ffmpeg' : ffmpegPath);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseDurationToSec(durStr) {
  if (typeof durStr === 'number') return durStr;
  const parts = String(durStr || '')
    .split(':')
    .map((x) => parseInt(x, 10));
  if (parts.some((n) => Number.isNaN(n))) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return parts[0] || 0;
}

export function probeVideoFile(filePath) {
  const res = spawnSync(FFMPEG_BIN, ['-i', filePath], { encoding: 'utf8' });
  const err = res.stderr || '';
  const durM = err.match(/Duration:\s*(\d+):(\d+):(\d+\.\d+)/);
  const dimM = err.match(/Video:.*?(\d{3,4})x(\d{3,4})/);
  const hasAudio = /Audio:\s*\w+/i.test(err);
  if (!durM || !dimM) return null;
  const duration = parseInt(durM[1], 10) * 3600 + parseInt(durM[2], 10) * 60 + parseFloat(durM[3]);
  const width = parseInt(dimM[1], 10);
  const height = parseInt(dimM[2], 10);
  return { duration, width, height, hasAudio, isPortrait: height > width };
}

async function getBilibiliHeaders() {
  try {
    const spi = await (
      await fetch('https://api.bilibili.com/x/frontend/finger/spi', {
        headers: { 'User-Agent': UA },
        signal: AbortSignal.timeout(12000),
      })
    ).json();
    const ck = `buvid3=${spi.data?.b_3 || ''}; buvid4=${spi.data?.b_4 || ''}`;
    return { 'User-Agent': UA, Referer: 'https://www.bilibili.com/', Cookie: ck };
  } catch {
    return { 'User-Agent': UA, Referer: 'https://www.bilibili.com/' };
  }
}

export function loadGadgetCatalog() {
  const p = path.join(ROOT_DIR, 'config', 'gadget-catalog.json');
  const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
  return Array.isArray(raw.products) ? raw.products : [];
}

/**
 * Chọn sản phẩm ưu tiên chưa review gần đây (xoay vòng công bằng toàn bộ danh mục).
 */
export function pickNextGadgetProducts({ recentProductIds = [], forcedProductId = '' }) {
  const catalog = loadGadgetCatalog().filter((p) => p.shopee_url && /^https?:\/\//i.test(p.shopee_url));
  if (catalog.length === 0) throw new Error('Danh mục config/gadget-catalog.json chưa có sản phẩm hợp lệ.');

  if (forcedProductId) {
    const found = catalog.find((p) => p.id === forcedProductId);
    if (found) return [found, ...catalog.filter((p) => p.id !== forcedProductId)];
  }

  // Tính vị trí lần gần nhất mỗi sản phẩm xuất hiện (-1 = chưa bao giờ review -> ưu tiên nhất!)
  const ranked = catalog
    .map((p, idx) => {
      const lastIdx = recentProductIds.lastIndexOf(p.id);
      return { product: p, lastIdx, idx };
    })
    .sort((a, b) => a.lastIdx - b.lastIdx || a.idx - b.idx);

  return ranked.map((r) => r.product);
}

async function searchBilibiliByKeyword(keyword, headers) {
  const results = [];
  for (const order of ['click', 'totalrank']) {
    try {
      const url =
        'https://api.bilibili.com/x/web-interface/search/type?' +
        new URLSearchParams({
          search_type: 'video',
          keyword,
          order,
          duration: '1', // < 10 phút
          page: '1',
        });
      const res = await fetch(url, {
        headers: { ...headers, Referer: 'https://search.bilibili.com/' },
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) continue;
      const text = await res.text();
      if (text.trim().startsWith('<')) continue;
      const json = JSON.parse(text);
      const list = Array.isArray(json.data?.result) ? json.data.result : [];
      for (const item of list) {
        if (!item?.bvid) continue;
        const durSec = parseDurationToSec(item.duration);
        if (durSec < 14 || durSec > 240) continue;
        results.push({
          bvid: item.bvid,
          zh_title: String(item.title || '').replace(/<[^>]+>/g, '').trim(),
          zh_desc: String(item.description || '').trim().slice(0, 260),
          author: String(item.author || 'Creator').trim(),
          views: Number(item.play || 0),
          likes: Number(item.like || 0),
          duration: durSec,
          score:
            Math.log10(Math.max(100, Number(item.play || 0))) * 10 +
            (durSec >= 18 && durSec <= 75 ? 16 : durSec <= 130 ? 8 : 0),
        });
      }
      await sleep(350);
    } catch {}
  }

  const seen = new Set();
  return results
    .filter((v) => {
      if (seen.has(v.bvid)) return false;
      seen.add(v.bvid);
      return true;
    })
    .sort((a, b) => b.score - a.score);
}

export async function fetchMatchingGadgetVideo({
  recentBvids = [],
  recentProductIds = [],
  forcedProductId = '',
  outMp4Path,
}) {
  const usedBvids = new Set(recentBvids);
  const headers = await getBilibiliHeaders();
  const orderedProducts = pickNextGadgetProducts({ recentProductIds, forcedProductId });

  for (const product of orderedProducts.slice(0, 8)) {
    const keywords = Array.isArray(product.search_zh) ? product.search_zh : [];
    const candidates = [];

    for (const kw of keywords) {
      const found = await searchBilibiliByKeyword(kw, headers);
      candidates.push(...found);
      if (candidates.length >= 12) break;
    }

    const fresh = candidates.filter((c) => !usedBvids.has(c.bvid)).slice(0, 8);
    for (const item of fresh) {
      try {
        await sleep(300);
        const viewRes = await fetch(`https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(item.bvid)}`, {
          headers,
          signal: AbortSignal.timeout(15000),
        });
        const viewText = await viewRes.text();
        if (viewText.trim().startsWith('<')) continue;
        const viewJson = JSON.parse(viewText);
        const cid = viewJson.data?.cid;
        if (!cid) continue;

        const playRes = await fetch(
          `https://api.bilibili.com/x/player/playurl?bvid=${encodeURIComponent(item.bvid)}&cid=${cid}&qn=64&fnval=1&platform=html5&high_quality=1`,
          { headers, signal: AbortSignal.timeout(15000) }
        );
        const playJson = await playRes.json();
        const mp4Url = playJson.data?.durl?.[0]?.url || '';
        if (!mp4Url) continue;

        const dlRes = await fetch(mp4Url, { headers, signal: AbortSignal.timeout(90000) });
        if (!dlRes.ok) continue;
        const buf = Buffer.from(await dlRes.arrayBuffer());
        if (buf.length < 300_000 || buf.length > 65 * 1024 * 1024) continue;

        fs.writeFileSync(outMp4Path, buf);
        const meta = probeVideoFile(outMp4Path);
        if (!meta || meta.duration < 12 || meta.width < 360 || meta.height < 360) {
          fs.unlinkSync(outMp4Path);
          continue;
        }

        return {
          product,
          bvid: item.bvid,
          cid,
          source_url: `https://www.bilibili.com/video/${item.bvid}`,
          zh_title: viewJson.data?.title || item.zh_title,
          zh_desc: viewJson.data?.desc || item.zh_desc,
          category: product.category,
          author: viewJson.data?.owner?.name || item.author,
          views: Number(viewJson.data?.stat?.view || item.views || 0),
          likes: Number(viewJson.data?.stat?.like || item.likes || 0),
          file_kb: Math.round(buf.length / 1024),
          video_meta: meta,
        };
      } catch {}
    }
  }

  throw new Error('Không tải được video review sản phẩm phù hợp từ Bilibili.');
}
