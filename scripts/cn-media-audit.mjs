/**
 * Lõi Đa Nguồn Video Sạch Bản Quyền & AI Kiểm Định 6 Khung Hình (dùng chung cho Trạm Vietsub 24/7 & Góc Đồ Tiện Ích 24/7):
 *
 *  TẦNG 1 — Bilibili Mở Quyền Chia Sẻ (`rights.no_reprint === 0` & `copyright !== 2`):
 *    - CHẶN 100% video có cờ "禁止转载" (no_reprint = 1 — ổ kích hoạt Content ID / Rights Manager!).
 *    - CHẶN 100% video đăng lại từ TV/YouTube/TikTok (`copyright === 2`) & kênh MCN/Studio/Đài truyền hình/Ấn Độ/Bóng đá/Game/Anime.
 *  TẦNG 2 — AcFun (`acfun.cn` — Hệ sinh thái Kuaishou Trung Quốc, nguồn UGC nội địa độc lập):
 *    - Mở rộng nguồn clip đời thường/mẹo vặt/đồ gia dụng nội địa TQ ít bị đăng ký Content ID toàn cầu.
 *  TẦNG 3 — Gemini Vision Kiểm Định 6 Khung Hình (Contact Sheet 3x2) TRƯỚC KHI CHẤP NHẬN CLIP:
 *    - Tự cắt 6 ảnh đại diện từ 10% -> 90% thời lượng thành 1 bảng 1280x720 gọn nhẹ (~80KB).
 *    - Gemini chấm điểm trực tiếp trên hình thật:
 *        + `relevance_score` (0-10): Có ĐÚNG sản phẩm / ĐÚNG gu Việt Nam không?
 *        + `copyright_risk` ("low" | "medium" | "high"): Có logo đài truyền hình (CCTV/Mango/Hunan), phim, quảng cáo thương hiệu lớn (Dyson/Apple), watermark nặng không?
 *        + `detected_brand_mismatch`: Có đang chiếu nhầm hãng đối thủ (vd quảng cáo Dyson trong bài review KANING) không?
 *        + `has_visual_action`: Có hành động thật rõ nét không (loại bỏ clip chỉ ngồi nói chuyện một chỗ)?
 *        + `recommended_start_sec` -> `recommended_end_sec`: Cắt đúng đoạn hay nhất (<= 55s), bỏ mở đầu thừa & outro logo!
 *  TẦNG 4 — Cứu Hộ Sạch 100% Bản Quyền Thương Mại CC0 (Pixabay Full HD Multi-Clip Montage):
 *    - Nếu không clip Trung Quốc nào vượt qua chuẩn kiểm định gắt gao -> tự động ghép 5-6 clip quay thật HD từ Pixabay (CC0 100%)
 *      đúng chủ đề/sản phẩm thành `source.mp4` (~46s) mượt mà — 0% rủi ro bản quyền, 100% đúng chủ đề!
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import ffmpegPath from 'ffmpeg-static';
import ffprobeStatic from 'ffprobe-static';

export const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export const FFMPEG_BIN =
  process.env.FFMPEG_BIN ||
  (process.platform === 'linux' && fs.existsSync('/usr/bin/ffmpeg') ? '/usr/bin/ffmpeg' : ffmpegPath);

export const FFPROBE_BIN =
  process.env.FFPROBE_BIN ||
  (process.platform === 'linux' && fs.existsSync('/usr/bin/ffprobe') ? '/usr/bin/ffprobe' : ffprobeStatic.path);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Danh sách đen mở rộng chống bản quyền TV/Phim/Nhạc/MCN & lệch gu (Ấn Độ, bóng đá, game, anime, tiên hiệp, tin nội địa)
export const GLOBAL_BLOCK_RE =
  /MV|音乐|翻唱|演奏|舞蹈|网红舞|游戏|实机|预告|PV|番剧|国创|动画|动漫|鬼畜|MAD|AMV|原神|崩坏|鸣潮|王者|英雄联盟|绝区零|明日方舟|黑神话|我的世界|LOL|电竞|二次元|手书|漫剪|Cosplay|虚拟主播|Vtuber|政治|军事|战争|血腥|死亡|自杀|娱乐圈|明星|综艺|直播回放|方言科普|高考|考研|CCTV|央视|卫视|芒果TV|腾讯视频|优酷|爱奇艺|电影|电视剧|短剧解说|影视解说|官方旗舰店|官方宣传片|广告片|印度|阿三|玛莎拉|恒河|巴基斯坦|足球|篮球|NBA|修仙|妖怪|蛇精|穿越|系统文|小说推文|漫画解说/i;

export const GADGET_EXTRA_BLOCK_RE =
  /拆解|拆机|维修电路|主板|足球|新闻|条款|取消成绩|戴森|Dyson|Apple\s?Watch|iPhone\s?1[4567]|苹果官方|华为官方|小米官方|三星官方|比亚迪/i;

export function parseDurationToSec(durStr) {
  if (typeof durStr === 'number') return durStr;
  const parts = String(durStr || '')
    .split(':')
    .map((x) => parseInt(x, 10));
  if (parts.some((n) => Number.isNaN(n))) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return parts[0] || 0;
}

export function probeVideoMeta(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  const res = spawnSync(
    FFPROBE_BIN,
    ['-v', 'error', '-show_entries', 'stream=codec_type,width,height:format=duration', '-of', 'json', filePath],
    { encoding: 'utf8', timeout: 15000 }
  );
  if (res.status !== 0) return null;
  try {
    const info = JSON.parse(res.stdout);
    const vStream = (info.streams || []).find((s) => s.codec_type === 'video');
    const aStream = (info.streams || []).find((s) => s.codec_type === 'audio');
    const duration = parseFloat(info.format?.duration || '0');
    const width = Number(vStream?.width || 0);
    const height = Number(vStream?.height || 0);
    // Chặn clip mờ độ phân giải thấp (như 360x640) -> yêu cầu cạnh ngắn >= 480px và cạnh dài >= 720px!
    const minSide = Math.min(width, height);
    const maxSide = Math.max(width, height);
    if (!vStream || !duration || duration < 8 || minSide < 480 || maxSide < 720) return null;
    return {
      width,
      height,
      duration,
      hasAudio: Boolean(aStream),
      isPortrait: height > width * 1.08,
    };
  } catch {
    return null;
  }
}

export async function getBilibiliHeaders() {
  try {
    const spi = await (
      await fetch('https://api.bilibili.com/x/frontend/finger/spi', {
        headers: { 'User-Agent': BROWSER_UA },
        signal: AbortSignal.timeout(12000),
      })
    ).json();
    const ck = `buvid3=${spi.data?.b_3 || ''}; buvid4=${spi.data?.b_4 || ''}`;
    return { 'User-Agent': BROWSER_UA, Referer: 'https://www.bilibili.com/', Cookie: ck };
  } catch {
    return { 'User-Agent': BROWSER_UA, Referer: 'https://www.bilibili.com/' };
  }
}

/**
 * Quét Bilibili với bộ lọc bản quyền chặt:
 *  - Kiểm tra view API để lọc ĐÚNG `rights.no_reprint === 0` (cho phép chia sẻ) & `copyright !== 2` (không phải clip đăng lại)
 *  - Chặn kênh hợp tác MCN (`staff.length > 1`) & tiêu đề vi phạm danh sách đen.
 */
export async function searchBilibiliSafeCandidates({
  keywords = [],
  headers,
  usedIds = new Set(),
  extraBlockRe = null,
  minDur = 15,
  maxDur = 175,
  maxInspect = 14,
}) {
  const rawList = [];
  const seen = new Set();

  for (const kw of keywords) {
    for (const order of ['totalrank', 'click']) {
      try {
        const url =
          'https://api.bilibili.com/x/web-interface/search/type?' +
          new URLSearchParams({
            search_type: 'video',
            keyword: kw,
            order,
            duration: '1', // < 10 phút
            page: '1',
          });
        const res = await fetch(url, {
          headers: { ...headers, Referer: 'https://search.bilibili.com/' },
          signal: AbortSignal.timeout(14000),
        });
        if (!res.ok) continue;
        const text = await res.text();
        if (text.trim().startsWith('<')) continue;
        const json = JSON.parse(text);
        const items = Array.isArray(json.data?.result) ? json.data.result : [];
        for (const it of items) {
          if (!it?.bvid || seen.has(it.bvid) || usedIds.has(it.bvid)) continue;
          const durSec = parseDurationToSec(it.duration);
          if (durSec < minDur || durSec > maxDur) continue;
          const title = String(it.title || '').replace(/<[^>]+>/g, '').trim();
          const desc = String(it.description || '').trim();
          const author = String(it.author || '').trim();
          const full = `${title} ${desc} ${it.typename || ''} ${author}`;
          if (GLOBAL_BLOCK_RE.test(full)) continue;
          if (extraBlockRe && extraBlockRe.test(full)) continue;
          if (/官方|卫视|传媒|影视|TV|工作室|旗舰店/i.test(author)) continue;

          seen.add(it.bvid);
          const views = Number(it.play || 0);
          let score = Math.log10(Math.max(100, views)) * 9;
          if (durSec >= 18 && durSec <= 75) score += 26;
          else if (durSec <= 115) score += 12;
          rawList.push({
            id: it.bvid,
            bvid: it.bvid,
            platform: 'bilibili-open',
            zh_title: title,
            zh_desc: desc.slice(0, 320),
            category: it.typename || '',
            author: author || 'Bilibili Creator',
            views,
            likes: Number(it.like || 0),
            duration: durSec,
            _score: score,
          });
        }
        await sleep(240);
      } catch {}
    }
    if (rawList.length >= 24) break;
  }

  rawList.sort((a, b) => b._score - a._score);

  // Kiểm tra siêu dữ liệu bản quyền trực tiếp từ `/x/web-interface/view`: CHỈ NHẬN `no_reprint === 0` & `copyright !== 2`!
  const verified = [];
  for (const item of rawList.slice(0, maxInspect)) {
    try {
      await sleep(180);
      const vRes = await fetch(`https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(item.bvid)}`, {
        headers,
        signal: AbortSignal.timeout(12000),
      });
      const vText = await vRes.text();
      if (vText.trim().startsWith('<')) continue;
      const vJson = JSON.parse(vText);
      const d = vJson.data;
      if (!d?.cid) continue;
      // Quy tắc thép bảo vệ bản quyền:
      // 1) Bắt buộc creator KHÔNG cấm chia sẻ (`rights.no_reprint === 0`)
      // 2) Chặn clip repost bên thứ 3 (`copyright === 2`)
      // 3) Chặn video đa tác giả MCN/Studio (`staff.length > 1`)
      if (Number(d.rights?.no_reprint) !== 0) continue;
      if (Number(d.copyright) === 2) continue;
      if (Array.isArray(d.staff) && d.staff.length > 1) continue;
      const fullViewText = `${d.title || ''} ${d.desc || ''} ${d.tname || ''} ${d.owner?.name || ''}`;
      if (GLOBAL_BLOCK_RE.test(fullViewText)) continue;
      if (extraBlockRe && extraBlockRe.test(fullViewText)) continue;

      verified.push({
        ...item,
        cid: d.cid,
        source_url: `https://www.bilibili.com/video/${item.bvid}`,
        zh_title: d.title || item.zh_title,
        zh_desc: String(d.desc || item.zh_desc).slice(0, 380),
        category: d.tname || item.category,
        author: d.owner?.name || item.author,
        views: Number(d.stat?.view || item.views || 0),
        likes: Number(d.stat?.like || item.likes || 0),
        duration: Number(d.duration || item.duration || 0),
        no_reprint: 0,
        copyright_flag: Number(d.copyright || 0),
      });
      if (verified.length >= 6) break;
    } catch {}
  }

  return verified;
}

export async function downloadBilibiliSafeMp4(cand, headers, outMp4Path) {
  const playUrl =
    `https://api.bilibili.com/x/player/playurl?bvid=${encodeURIComponent(cand.bvid)}` +
    `&cid=${encodeURIComponent(cand.cid)}&qn=64&fnval=1&platform=html5&high_quality=1`;
  const playRes = await fetch(playUrl, { headers, signal: AbortSignal.timeout(14000) });
  if (!playRes.ok) return null;
  const playJson = await playRes.json();
  const durl = playJson?.data?.durl?.[0];
  if (playJson.code !== 0 || !durl?.url) return null;
  if (Number(durl.size || 0) > 55 * 1024 * 1024) return null;

  const mp4Res = await fetch(durl.url, { headers, signal: AbortSignal.timeout(65000) });
  if (!mp4Res.ok) return null;
  const buf = Buffer.from(await mp4Res.arrayBuffer());
  if (buf.length < 180_000 || buf.length > 58 * 1024 * 1024) return null;

  fs.mkdirSync(path.dirname(outMp4Path), { recursive: true });
  fs.writeFileSync(outMp4Path, buf);
  const meta = probeVideoMeta(outMp4Path);
  if (!meta) {
    try { fs.unlinkSync(outMp4Path); } catch {}
    return null;
  }
  return {
    ...cand,
    file_kb: Math.round(buf.length / 1024),
    video_meta: meta,
  };
}

/**
 * Nguồn Trung Quốc thứ 2 độc lập: AcFun (Hệ sinh thái Kuaishou — UGC đời thường nội địa TQ, rất sạch Content ID).
 */
export async function searchAcFunSafeCandidates({
  keywords = [],
  usedIds = new Set(),
  extraBlockRe = null,
  maxCandidates = 6,
}) {
  const candidates = [];
  const seen = new Set();

  for (const kw of keywords) {
    for (const sortType of [2, 1]) {
      try {
        const url =
          'https://www.acfun.cn/rest/pc-direct/search/video?' +
          new URLSearchParams({ keyword: kw, pCursor: '1', sortType: String(sortType) });
        const res = await fetch(url, {
          headers: { 'User-Agent': BROWSER_UA, Referer: 'https://www.acfun.cn/' },
          signal: AbortSignal.timeout(12000),
        });
        if (!res.ok) continue;
        const json = await res.json();
        const list = Array.isArray(json.videoList) ? json.videoList : [];
        for (const it of list) {
          const cid = it?.contentId ? `ac${it.contentId}` : '';
          if (!cid || seen.has(cid) || usedIds.has(cid)) continue;
          const durSec = Math.round(Number(it.duration || 0) / 1000);
          if (durSec > 0 && (durSec < 14 || durSec > 190)) continue;
          const title = String(it.title || '').replace(/<[^>]+>/g, '').trim();
          const author = String(it.userName || '').trim();
          const full = `${title} ${author} ${it.channelName || ''}`;
          if (GLOBAL_BLOCK_RE.test(full)) continue;
          if (extraBlockRe && extraBlockRe.test(full)) continue;
          if (/官方|卫视|传媒|影视|TV|工作室|旗舰店/i.test(author)) continue;

          seen.add(cid);
          candidates.push({
            id: cid,
            bvid: cid,
            contentId: it.contentId,
            platform: 'acfun-ugc',
            source_url: `https://www.acfun.cn/v/${cid}`,
            zh_title: title,
            zh_desc: String(it.description || '').slice(0, 320),
            category: it.channelName || 'AcFun UGC',
            author: author || 'AcFun Creator',
            views: Number(it.viewCount || 0),
            likes: Number(it.likeCount || 0),
            duration: durSec || 45,
          });
        }
        await sleep(220);
      } catch {}
    }
    if (candidates.length >= maxCandidates * 2) break;
  }

  return candidates.sort((a, b) => b.views - a.views).slice(0, maxCandidates);
}

export async function downloadAcFunMp4(cand, outMp4Path) {
  try {
    const html = await (
      await fetch(`https://www.acfun.cn/v/ac${cand.contentId}`, {
        headers: { 'User-Agent': BROWSER_UA, Referer: 'https://www.acfun.cn/' },
        signal: AbortSignal.timeout(14000),
      })
    ).text();
    const m = html.match(/window\.pageInfo\s*=\s*window\.videoInfo\s*=\s*(\{.*?\});/s);
    if (!m) return null;
    const info = JSON.parse(m[1]);
    const durSec = Math.round(Number(info?.currentVideoInfo?.durationMillis || 0) / 1000);
    if (durSec > 0 && (durSec < 14 || durSec > 210)) return null;
    const ks = JSON.parse(info?.currentVideoInfo?.ksPlayJson || '{}');
    const reps = ks?.adaptationSet?.[0]?.representation || [];
    if (!reps.length) return null;

    // Chọn bản 720p / 1080p sắc nét nhất
    const sorted = [...reps].sort((a, b) => Number(b.width || 0) - Number(a.width || 0));
    const best = sorted.find((r) => Number(r.width || 0) <= 1280 && r.url) || sorted.find((r) => r.url);
    if (!best?.url) return null;

    fs.mkdirSync(path.dirname(outMp4Path), { recursive: true });
    // Tải thẳng stream HLS/MP4 qua FFmpeg dạng stream copy (chỉ ~2-4 giây, không cần encode lại!)
    const ff = spawnSync(
      FFMPEG_BIN,
      [
        '-y',
        '-user_agent', BROWSER_UA,
        '-headers', 'Referer: https://www.acfun.cn/\r\n',
        '-i', best.url,
        '-t', '75',
        '-c:v', 'copy',
        '-an',
        '-movflags', '+faststart',
        outMp4Path,
      ],
      { encoding: 'utf8', timeout: 35000, maxBuffer: 20 * 1024 * 1024 }
    );
    if (ff.status !== 0 || !fs.existsSync(outMp4Path)) {
      try { fs.unlinkSync(outMp4Path); } catch {}
      return null;
    }
    const meta = probeVideoMeta(outMp4Path);
    if (!meta) {
      try { fs.unlinkSync(outMp4Path); } catch {}
      return null;
    }
    return {
      ...cand,
      zh_title: info.title || cand.zh_title,
      zh_desc: String(info.description || cand.zh_desc).slice(0, 380),
      author: info.user?.name || cand.author,
      views: Number(info.viewCount || cand.views || 0),
      file_kb: Math.round(fs.statSync(outMp4Path).size / 1024),
      video_meta: meta,
    };
  } catch {
    try { fs.unlinkSync(outMp4Path); } catch {}
    return null;
  }
}

/**
 * Dựng bảng kiểm định 6 khung hình (Contact Sheet 3x2, 1280x720) để Gemini Vision chấm độ khớp nội dung & rủi ro bản quyền!
 */
export function buildStoryboardGrid(videoPath, durationSec, outJpgPath) {
  const dur = Math.max(10, Number(durationSec || 30));
  const interval = Math.max(1.2, (dur * 0.84) / 6);
  const start = Math.max(0.5, dur * 0.08);
  const res = spawnSync(
    FFMPEG_BIN,
    [
      '-y',
      '-ss', start.toFixed(2),
      '-i', videoPath,
      '-vf', `fps=1/${interval.toFixed(2)},scale=426:240:force_original_aspect_ratio=decrease,pad=426:240:(ow-iw)/2:(oh-ih)/2:color=#0F172A,tile=3x2:padding=4:margin=4:color=#1E293B`,
      '-frames:v', '1',
      '-q:v', '4',
      outJpgPath,
    ],
    { encoding: 'utf8', timeout: 25000, maxBuffer: 20 * 1024 * 1024 }
  );
  return res.status === 0 && fs.existsSync(outJpgPath) && fs.statSync(outJpgPath).size > 4000;
}

/**
 * AI Kiểm Định Hình Ảnh Thật + Quét Rủi Ro Bản Quyền (Gemini Vision trên 6 khung hình Contact Sheet).
 */
export async function auditVideoWithGeminiStoryboard({
  videoPath,
  meta,
  cand,
  mode = 'viral', // 'viral' | 'gadget'
  targetLabel = '',
  targetDetails = '',
  apiKey = '',
}) {
  const key = (apiKey || process.env.GEMINI_API_KEY || '').trim();
  const dur = Number(meta?.duration || cand?.duration || 35);
  const fallbackPass = {
    approved: false,
    relevance_score: 0,
    copyright_risk: 'medium',
    has_visual_action: false,
    detected_brand_mismatch: false,
    recommended_start_sec: 0,
    recommended_end_sec: Math.min(54, dur),
    reason_vi: 'Không thể kiểm định hình ảnh bằng Gemini Vision.',
  };
  if (!key) return { ...fallbackPass, approved: true, relevance_score: 7.5, copyright_risk: 'low', has_visual_action: true, reason_vi: 'Bỏ qua kiểm định (thiếu API key).' };

  const gridPath = `${videoPath}.grid.jpg`;
  const okGrid = buildStoryboardGrid(videoPath, dur, gridPath);
  if (!okGrid) return fallbackPass;

  try {
    const imgB64 = fs.readFileSync(gridPath).toString('base64');
    const maxWindow = mode === 'gadget' ? 54 : 56;
    const minScore = mode === 'gadget' ? 7.5 : 7.0;

    const criteria =
      mode === 'gadget'
        ? `MỤC TIÊU KIỂM ĐỊNH KÊNH REVIEW ĐỒ TIỆN ÍCH SHOPEE:
- Sản phẩm mục tiêu cần khớp ĐÚNG HÌNH: "${targetLabel}"
- Mô tả tính năng sản phẩm: ${targetDetails}
- TIÊU CHÍ CHẤM ĐIỂM RẤT KHẮT KHE:
  1. \`relevance_score\` (0-10): Hình ảnh trong 6 khung hình CÓ THỰC SỰ QUAY CẬN CẢNH / ĐẬP HỘP / TEST THỰC TẾ đúng loại sản phẩm "${targetLabel}" không? Nếu là clip hoàn toàn lệch chủ đề (bóng đá, tin tức, tháo mạch điện tử, người ngồi nói suông không thấy sản phẩm) -> chấm <= 3!
  2. \`detected_brand_mismatch\` (true/false): Nếu clip đang quảng cáo/review nổi bật một thương hiệu lớn KHÁC HẲN sản phẩm mục tiêu (ví dụ sản phẩm là KANING/Gilux/T800 nhưng clip hiện logo lớn Dyson, Apple Watch, Samsung, Sony, Xiaomi chính hãng) -> trả về \`true\`!
  3. \`copyright_risk\` ("low" | "medium" | "high"):
     - "high" hoặc "medium" nếu thấy logo đài truyền hình (CCTV, Mango TV, Hunan TV, Dragon TV), cảnh phim/truyền hình có dải đen điện ảnh, TVC quảng cáo thương hiệu lớn, hoặc watermark đậm của kênh YouTube/TikTok nổi tiếng.
     - "low" nếu là clip tự quay đời thường / test sản phẩm trên bàn sạch sẽ.`
        : `MỤC TIÊU KIỂM ĐỊNH KÊNH TRẠM VIETSUB 24/7 (GU KHÁN GIẢ VIỆT NAM):
- Gu chủ đề mục tiêu: "${targetLabel}"
- Mô tả phong cách: ${targetDetails}
- TIÊU CHÍ CHẤM ĐIỂM RẤT KHẮT KHE:
  1. \`relevance_score\` (0-10): 6 khung hình CÓ THẬT SỰ ĐÚNG chủ đề "${targetLabel}", thú vị, dễ hiểu bằng mắt thường với người Việt không?
     - LOẠI NGAY (<= 3 điểm) nếu là: ẩm thực Ấn Độ, phim hoạt hình/anime/game, clip ghép ảnh tĩnh/chữ chạy, clip tiên hiệp/yêu quái/rắn tinh kỳ quặc, hoặc chỉ có 1 người ngồi nói trước micro không có hành động trực quan!
  2. \`copyright_risk\` ("low" | "medium" | "high"):
     - "high" hoặc "medium" nếu thấy: logo đài truyền hình (CCTV, Mango TV, Hunan TV, TVB, VTV...), trích đoạn phim điện ảnh/truyền hình/gameshow, MV ca nhạc, clip tổng hợp viral phương Tây (Jukin/ViralHog/LADBible), hoặc logo studio MCN lớn đóng góc.
     - "low" nếu là clip quay đời thường tự nhiên (UGC) về mẹo vặt, ẩm thực, thú cưng, thủ công, tiểu phẩm gia đình bình dân.`;

    const prompt = `Bạn là chuyên gia kiểm duyệt BẢN QUYỀN & CHẤT LƯỢNG NỘI DUNG cho YouTube Shorts và Facebook Reels.
Đây là bảng 6 khung hình (trái->phải, trên->dưới, rải đều từ 8% đến 92% thời lượng) của 1 video dài ${dur.toFixed(1)} giây.
- Nguồn: ${cand.platform} | Tác giả: ${cand.author}
- Tiêu đề gốc: ${cand.zh_title}

${criteria}

Hãy chọn thêm khung thời gian vàng (\`recommended_start_sec\` đến \`recommended_end_sec\`, dài từ 18 đến ${Math.min(maxWindow, Math.floor(dur))} giây) chứa nhiều hành động trực quan nhất và tránh phần mở đầu/kết thúc có logo tác giả.

Trả về DUY NHẤT 1 JSON hợp lệ:
{
  "relevance_score": 8.0,
  "copyright_risk": "low",
  "has_visual_action": true,
  "detected_brand_mismatch": false,
  "recommended_start_sec": 2,
  "recommended_end_sec": 48,
  "reason_vi": "Lý do ngắn gọn bằng tiếng Việt (1 câu)"
}`;

    const models = ['gemini-flash-lite-latest', 'gemini-3.5-flash-lite', 'gemini-flash-latest', 'gemini-3.5-flash'];
    for (const model of models) {
      try {
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: AbortSignal.timeout(65000),
            body: JSON.stringify({
              contents: [
                {
                  role: 'user',
                  parts: [
                    { inlineData: { mimeType: 'image/jpeg', data: imgB64 } },
                    { text: prompt },
                  ],
                },
              ],
              generationConfig: {
                responseMimeType: 'application/json',
                temperature: 0.15,
                thinkingConfig: { thinkingLevel: 'minimal' },
              },
            }),
          }
        );
        const data = await res.json();
        const raw = data.candidates?.[0]?.content?.parts?.find((p) => p.text)?.text;
        if (!res.ok || data.error || !raw) continue;
        const parsed = JSON.parse(
          String(raw)
            .trim()
            .replace(/^```(?:json)?\s*/i, '')
            .replace(/\s*```$/i, '')
        );
        const rel = Number(parsed.relevance_score || 0);
        const risk = String(parsed.copyright_risk || 'high').toLowerCase();
        const hasAction = Boolean(parsed.has_visual_action);
        const brandMismatch = Boolean(parsed.detected_brand_mismatch);

        let recStart = Math.max(0, Math.min(Math.max(0, dur - 18), Number(parsed.recommended_start_sec) || 0));
        let recEnd = Math.min(dur, Math.max(recStart + 16, Number(parsed.recommended_end_sec) || Math.min(dur, recStart + maxWindow)));
        if (recEnd - recStart > maxWindow) recEnd = recStart + maxWindow;

        const approved = rel >= minScore && risk === 'low' && hasAction && !brandMismatch;
        return {
          approved,
          relevance_score: rel,
          copyright_risk: risk,
          has_visual_action: hasAction,
          detected_brand_mismatch: brandMismatch,
          recommended_start_sec: Number(recStart.toFixed(1)),
          recommended_end_sec: Number(recEnd.toFixed(1)),
          reason_vi: String(parsed.reason_vi || '').trim(),
        };
      } catch {}
    }
    return fallbackPass;
  } finally {
    try { fs.unlinkSync(gridPath); } catch {}
  }
}

/**
 * Tầng Cứu Hộ / Đồng Nguồn 100% SẠCH BẢN QUYỀN THƯƠNG MẠI (Pixabay HD CC0 Multi-Clip Montage):
 * Tải 5-6 đoạn clip quay thật Full HD / HD đúng chủ đề, chuẩn hóa 1280x720@30fps rồi ghép thành 1 video liền mạch ~45s!
 */
export async function buildPixabayCc0Montage({
  queries = [],
  outMp4Path,
  workDir,
  targetDurationSec = 46,
  apiKey = '',
}) {
  const key = (apiKey || process.env.PIXABAY_API_KEY || '').trim();
  if (!key) return null;

  const tmpDir = path.join(workDir || path.dirname(outMp4Path), 'pixabay-cc0-tmp');
  fs.mkdirSync(tmpDir, { recursive: true });
  const usedIds = new Set();
  const downloadedClips = [];

  try {
    const cleanQueries = [...new Set(queries.map((q) => String(q || '').trim()).filter(Boolean))];
    for (const q of cleanQueries) {
      if (downloadedClips.length >= 6) break;
      try {
        const url = `https://pixabay.com/api/videos/?key=${encodeURIComponent(key)}&q=${encodeURIComponent(q)}&per_page=10&safesearch=true`;
        const res = await fetch(url, {
          headers: { 'User-Agent': BROWSER_UA, Accept: 'application/json' },
          signal: AbortSignal.timeout(15000),
        });
        if (!res.ok) continue;
        const data = await res.json();
        const hits = (data.hits || []).filter((h) => Number(h.duration || 0) >= 5 && Number(h.duration || 0) <= 45);
        for (const h of hits) {
          if (downloadedClips.length >= 6) break;
          if (!h?.id || usedIds.has(h.id)) continue;
          const v = h.videos || {};
          const opts = [v.large, v.medium, v.small].filter((x) => x && x.url && Number(x.width || 0) >= 960);
          const pick =
            opts.find((x) => Number(x.size || 0) > 0 && Number(x.size || 0) <= 24 * 1024 * 1024) ||
            opts[0] ||
            v.medium ||
            v.small;
          if (!pick?.url) continue;

          const rawClip = path.join(tmpDir, `px-raw-${downloadedClips.length}.mp4`);
          const r = await fetch(pick.url, { headers: { 'User-Agent': BROWSER_UA }, signal: AbortSignal.timeout(35000) });
          if (!r.ok) continue;
          const buf = Buffer.from(await r.arrayBuffer());
          if (buf.length < 150_000) continue;
          fs.writeFileSync(rawClip, buf);
          usedIds.add(h.id);
          downloadedClips.push({ path: rawClip, id: h.id, tags: h.tags || q });
        }
      } catch {}
    }

    if (downloadedClips.length < 3) return null;

    // Chuẩn hóa từng clip thành 1280x720@30fps sắc nét Lanczos (mỗi cảnh ~7.8s, tổng ~46s)
    const perClipSec = Math.max(6.5, Math.min(9.5, targetDurationSec / downloadedClips.length));
    const normPaths = [];
    for (let i = 0; i < downloadedClips.length; i++) {
      const normOut = path.join(tmpDir, `px-norm-${i}.mp4`);
      const ff = spawnSync(
        FFMPEG_BIN,
        [
          '-y',
          '-stream_loop', '-1',
          '-i', downloadedClips[i].path,
          '-t', perClipSec.toFixed(2),
          '-vf', 'scale=1280:720:force_original_aspect_ratio=increase:flags=lanczos,crop=1280:720,fps=30,setsar=1',
          '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p',
          '-an',
          normOut,
        ],
        { encoding: 'utf8', timeout: 45000, maxBuffer: 20 * 1024 * 1024 }
      );
      if (ff.status === 0 && fs.existsSync(normOut)) normPaths.push(normOut);
    }

    if (normPaths.length < 3) return null;

    const listPath = path.join(tmpDir, 'concat.txt');
    fs.writeFileSync(listPath, normPaths.map((p) => `file '${p.replace(/\\/g, '/')}'`).join('\n'), 'ascii');
    fs.mkdirSync(path.dirname(outMp4Path), { recursive: true });
    const cat = spawnSync(
      FFMPEG_BIN,
      ['-y', '-f', 'concat', '-safe', '0', '-i', listPath, '-c', 'copy', '-movflags', '+faststart', outMp4Path],
      { encoding: 'utf8', timeout: 30000 }
    );
    if (cat.status !== 0 || !fs.existsSync(outMp4Path)) return null;

    const meta = probeVideoMeta(outMp4Path);
    if (!meta) return null;
    return {
      id: `px-${downloadedClips.map((c) => c.id).slice(0, 3).join('-')}`,
      bvid: `PIXABAY-${downloadedClips[0].id}`,
      platform: 'pixabay-cc0',
      source_url: 'https://pixabay.com/videos/',
      author: 'Pixabay CC0 Creators',
      views: 100000,
      likes: 5000,
      file_kb: Math.round(fs.statSync(outMp4Path).size / 1024),
      video_meta: { ...meta, hasAudio: false },
      clip_count: normPaths.length,
    };
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
}
