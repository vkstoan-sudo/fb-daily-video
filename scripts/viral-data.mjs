/**
 * Bộ Quét Xu Hướng Viral MXH Việt Nam Thời Gian Thực + Trích Xuất Ảnh Chính Xác Từ Chính Bài Gốc:
 *  1. Quét Google Trends Việt Nam (ht:approx_traffic + bài báo liên quan + ảnh gốc)
 *  2. Quét tin đang gây sốt / đời sống / giải trí / công nghệ trên VnExpress, Kenh14, Dân Trí, Tuổi Trẻ
 *  3. Lọc an toàn nội dung (bỏ tin bạo lực nặng, nhạy cảm chính trị, cờ bạc), ưu tiên chủ đề viral dễ tranh luận 2 chiều
 *  4. Tải trực tiếp 2-5 ảnh THẬT sắc nét từ chính bài viết gốc (og:image + ảnh thân bài, lọc bỏ logo/icon nhỏ)
 *     để hình ảnh trên Thẻ Tin Nóng 1080x1080 & Video Reels 9:16 KHỚP 100% NỘI DUNG SỰ VIỆC!
 */

import fs from 'node:fs';
import path from 'node:path';
import { detectImageExt } from './visual-engine.mjs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const VIRAL_FEEDS = [
  { name: 'Google Trends VN', url: 'https://trends.google.com/trending/rss?geo=VN', isTrends: true },
  { name: 'Kenh14', url: 'https://kenh14.vn/rss/home.rss', isTrends: false },
  { name: 'VnExpress Tin Nổi Bật', url: 'https://vnexpress.net/rss/tin-noi-bat.rss', isTrends: false },
  { name: 'VnExpress Giải Trí', url: 'https://vnexpress.net/rss/giai-tri.rss', isTrends: false },
  { name: 'Dân Trí Đời Sống', url: 'https://dantri.com.vn/rss/doi-song.rss', isTrends: false },
  { name: 'Tuổi Trẻ Nhịp Sống Trẻ', url: 'https://tuoitre.vn/rss/nhip-song-tre.rss', isTrends: false },
];

// Lọc bỏ các chủ đề nhạy cảm/bạo lực nặng không phù hợp kiếm tiền Facebook & YouTube
const UNSAFE_PATTERN =
  /tử vong|chết người|tự tử|tự vẫn|giết người|thảm sát|hiếp dâm|cưỡng bức|xâm hại|ma túy|cá độ|cờ bạc|đánh bạc|tai nạn thảm khốc|thi thể|chém chết|nổ súng|bắn chết|khủng bố/i;

const VIRAL_BOOST_PATTERN =
  /mạng xã hội|gây sốt|xôn xao|tranh cãi|cộng đồng mạng|cư dân mạng|viral|triệu view|bùng nổ|độc lạ|bất ngờ|chấn động|xu hướng|gen z|kỷ lục|cực hiếm|dậy sóng|hài hước|cảm động|ấm lòng|nổi tiếng|nhà hàng|quán ăn|giá vé|nghệ sĩ|ca sĩ|phim|điện thoại|ai|xe điện|du lịch|tết|năm mới/i;

const BAD_IMAGE_URL_PATTERN =
  /logo|icon|avatar|favicon|badge|sprite|banner-ads|ads|tracking|pixel|1x1|blank|placeholder|default-thumb|share-default|\.svg(\?|$)|\.gif(\?|$)/i;

function decodeHtml(str) {
  return String(str || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeMatch(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenOverlap(a, b) {
  const ta = new Set(normalizeMatch(a).split(' ').filter((w) => w.length >= 3));
  const tb = new Set(normalizeMatch(b).split(' ').filter((w) => w.length >= 3));
  if (ta.size === 0 || tb.size === 0) return 0;
  let shared = 0;
  for (const w of ta) if (tb.has(w)) shared++;
  return shared / Math.min(ta.size, tb.size);
}

function parseRssFeed(xml, feed) {
  const items = [];
  const blocks = xml.match(/<item\b[\s\S]*?<\/item>/gi) || [];

  for (const block of blocks) {
    const getRaw = (tag) => {
      const m = block.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
      return m ? m[1] : '';
    };

    if (feed.isTrends) {
      const trendTitle = decodeHtml(getRaw('title'));
      const traffic = decodeHtml(getRaw('ht:approx_traffic'));
      const htPic = decodeHtml(getRaw('ht:picture'));
      const newsTitle = decodeHtml(getRaw('ht:news_item_title'));
      const newsUrl = decodeHtml(getRaw('ht:news_item_url'));
      const newsSource = decodeHtml(getRaw('ht:news_item_source')) || 'Google Trends VN';
      const newsSnippet = decodeHtml(getRaw('ht:news_item_snippet'));
      const title = newsTitle || trendTitle;
      if (!title || title.length < 10) continue;

      const trafficNum = parseInt(traffic.replace(/[^0-9]/g, ''), 10) || 0;
      items.push({
        title,
        trend_keyword: trendTitle,
        traffic_label: traffic || 'Đang lên xu hướng VN',
        link: newsUrl,
        description: newsSnippet || `Từ khóa "${trendTitle}" đang tăng vọt trên Google Trends Việt Nam (${traffic || 'nóng'}).`,
        source_name: newsSource,
        rss_image: htPic,
        base_score: 55 + Math.min(35, Math.round(trafficNum / 1000)),
      });
      continue;
    }

    const title = decodeHtml(getRaw('title'));
    const link = decodeHtml(getRaw('link'));
    const rawDesc = getRaw('description');
    const description = decodeHtml(rawDesc);
    if (!title || title.length < 18) continue;

    // Lấy ảnh từ <enclosure> hoặc thẻ <img src="..."> trong description RSS
    let rssImg = '';
    const encM = block.match(/<enclosure[^>]+url=["']([^"']+)["']/i);
    const imgM = rawDesc.match(/<img[^>]+src=["']([^"']+)["']/i);
    if (encM?.[1]) rssImg = encM[1].replace(/&amp;/g, '&');
    else if (imgM?.[1]) rssImg = imgM[1].replace(/&amp;/g, '&');

    items.push({
      title,
      trend_keyword: '',
      traffic_label: `Tin nổi bật ${feed.name}`,
      link,
      description,
      source_name: feed.name,
      rss_image: rssImg,
      base_score: 30,
    });
  }
  return items;
}

function scoreViralItem(item) {
  const full = `${item.title} ${item.description}`;
  if (UNSAFE_PATTERN.test(full)) return -1;

  let score = item.base_score || 20;
  if (VIRAL_BOOST_PATTERN.test(full)) score += 28;
  if (item.rss_image && !BAD_IMAGE_URL_PATTERN.test(item.rss_image)) score += 14;
  if (/\d+/.test(item.title)) score += 10; // Tiêu đề có con số cụ thể dễ hút CTR
  if (item.description && item.description.length >= 60) score += 8;
  // Loại tin thuần dự báo thời tiết quá nhạt trừ khi thật sự nổi bật
  if (/dự báo thời tiết|áp thấp nhiệt đới/i.test(item.title)) score -= 25;
  return score;
}

function resolveAbsoluteUrl(src, pageUrl) {
  if (!src) return '';
  const cleaned = src.trim().replace(/&amp;/g, '&');
  if (cleaned.startsWith('data:')) return '';
  try {
    return new URL(cleaned, pageUrl).toString();
  } catch {
    return '';
  }
}

async function fetchArticleDetailsAndImages(item) {
  const candidateImgs = [];
  const addImg = (u) => {
    const abs = resolveAbsoluteUrl(u, item.link || 'https://vnexpress.net');
    if (!abs || !/^https?:\/\//i.test(abs)) return;
    if (BAD_IMAGE_URL_PATTERN.test(abs)) return;
    if (!candidateImgs.includes(abs)) candidateImgs.push(abs);
  };

  let excerpt = '';
  if (item.link && /^https?:\/\//i.test(item.link)) {
    try {
      const res = await fetch(item.link, {
        headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml' },
        signal: AbortSignal.timeout(14000),
      });
      if (res.ok) {
        const html = await res.text();

        // 1. Ưu tiên tuyệt đối ảnh chính chuẩn bài báo (og:image / twitter:image)
        const ogMatches = [
          ...html.matchAll(/<meta[^>]+(?:property|name)=["'](?:og:image|twitter:image)["'][^>]+content=["']([^"']+)["']/gi),
          ...html.matchAll(/<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["'](?:og:image|twitter:image)["']/gi),
        ];
        for (const m of ogMatches) addImg(m[1]);

        // 2. Lấy thêm ảnh thật HD trong thân bài báo (data-src / data-original / src)
        const bodyClean = html
          .replace(/<script\b[\s\S]*?<\/script>/gi, '')
          .replace(/<style\b[\s\S]*?<\/style>/gi, '');

        const imgTags = bodyClean.match(/<img\b[^>]+>/gi) || [];
        for (const tag of imgTags) {
          const srcM =
            tag.match(/data-original=["']([^"']+)["']/i) ||
            tag.match(/data-src=["']([^"']+)["']/i) ||
            tag.match(/src=["']([^"']+)["']/i);
          if (srcM?.[1]) addImg(srcM[1]);
          if (candidateImgs.length >= 12) break;
        }

        // 3. Trích đoạn văn bản thật trong thân bài (tối đa 1900 ký tự)
        const pMatches = bodyClean.match(/<p\b[^>]*>[\s\S]*?<\/p>/gi) || [];
        const paras = [];
        for (const p of pMatches) {
          const txt = decodeHtml(p);
          if (
            txt.length >= 50 &&
            !/cookie|bản quyền|tòa soạn|hotline|quảng cáo|đăng nhập|theo dõi chúng tôi|giấy phép/i.test(txt)
          ) {
            paras.push(txt);
          }
          if (paras.join(' ').length >= 1750) break;
        }
        excerpt = paras.join('\n').slice(0, 1900);
      }
    } catch {
      // Dự phòng dùng ảnh & mô tả từ RSS
    }
  }

  // Cuối cùng thêm ảnh từ RSS nếu chưa có
  if (item.rss_image) addImg(item.rss_image);

  return { excerpt, candidateImgs };
}

async function downloadExactStoryImages(urls, destDir, maxCount = 5) {
  fs.mkdirSync(destDir, { recursive: true });
  const saved = [];
  const seenSizes = new Set();

  for (const url of urls) {
    if (saved.length >= maxCount) break;
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': UA, Accept: 'image/*,*/*;q=0.8' },
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      // Lọc bỏ ảnh quá nhỏ (< 18KB, thường là thumbnail mờ hoặc logo báo)
      if (buf.length < 18000 || buf.length > 15 * 1024 * 1024) continue;
      const ext = detectImageExt(buf);
      if (!ext) continue;
      // Chống trùng cùng 1 file ảnh kích thước giống hệt nhau
      if (seenSizes.has(buf.length)) continue;
      seenSizes.add(buf.length);

      const fileName = `exact-${saved.length}.${ext}`;
      const filePath = path.join(destDir, fileName);
      fs.writeFileSync(filePath, buf);
      saved.push({
        fileName,
        relPath: `assets/${fileName}`,
        filePath,
        kb: Math.round(buf.length / 1024),
        sourceUrl: url,
      });
    } catch {
      // Thử URL kế tiếp
    }
  }
  return saved;
}

/**
 * Quét & chọn 1 chủ đề VIRAL MXH nổi bật nhất chưa từng đăng + tải bộ ảnh THẬT khớp 100% sự việc!
 */
export async function fetchTrendingViralStory({ recentTitles = [], assetsDir }) {
  const all = [];
  await Promise.all(
    VIRAL_FEEDS.map(async (feed) => {
      try {
        const res = await fetch(feed.url, {
          headers: { 'User-Agent': UA },
          signal: AbortSignal.timeout(14000),
        });
        if (!res.ok) return;
        const xml = await res.text();
        for (const it of parseRssFeed(xml, feed)) {
          const score = scoreViralItem(it);
          if (score > 0) all.push({ ...it, score });
        }
      } catch {
        // Bỏ qua nguồn tạm gián đoạn
      }
    })
  );

  all.sort((a, b) => b.score - a.score);

  const isDup = (title) => recentTitles.some((prev) => tokenOverlap(title, prev) >= 0.45);

  for (const item of all.slice(0, 25)) {
    if (isDup(item.title)) continue;
    const { excerpt, candidateImgs } = await fetchArticleDetailsAndImages(item);
    const exactPhotos = await downloadExactStoryImages(candidateImgs, assetsDir, 5);
    // Yêu cầu bắt buộc phải có ít nhất 1 ảnh THẬT chính xác của sự việc đó!
    if (exactPhotos.length === 0) continue;

    const facts = [
      `Tiêu đề xu hướng thật: ${item.title}`,
      item.trend_keyword ? `Từ khóa lên Top xu hướng: ${item.trend_keyword} (${item.traffic_label})` : `Mức độ nổi bật: ${item.traffic_label}`,
      `Tên nguồn báo chí/nền tảng (KHÔNG phải tên địa danh): ${item.source_name}`,
      item.description ? `Tóm tắt sự việc: ${item.description}` : '',
      excerpt ? `Chi tiết bài gốc:\n${excerpt}` : '',
    ].filter(Boolean);

    return {
      title: item.title,
      trend_keyword: item.trend_keyword || '',
      traffic_label: item.traffic_label,
      source_name: item.source_name,
      source_url: item.link || '',
      real_facts: facts.join('\n'),
      exact_photos: exactPhotos,
    };
  }

  throw new Error('Không quét được chủ đề viral có ảnh thật hợp lệ trong lượt này.');
}
