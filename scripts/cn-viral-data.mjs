/**
 * Quét & tải video Trung Quốc ngắn đang viral (triệu view) từ Bilibili Popular Public API:
 *  - Quét 250 video thịnh hành nhất Trung Quốc hiện tại (popular?ps=50&pn=1..5)
 *  - Lọc thông minh các clip ngắn 14-85s (hài hước, đời sống, ẩm thực, thú cưng, chế tạo, du lịch, mẹo vặt)
 *    loại bỏ MV bản quyền nhạc, trailer game/anime, và nội dung nhạy cảm
 *  - Chống trùng theo `bvid` trong output/history-trung-quoc-viral.json
 *  - Tải thẳng file MP4 HD 720p (`qn=64&fnval=1&platform=html5&high_quality=1`) + đo chính xác kích thước/thời lượng bằng ffprobe
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import ffprobeStatic from 'ffprobe-static';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const FFPROBE_BIN =
  process.env.FFPROBE_BIN ||
  (process.platform === 'linux' && fs.existsSync('/usr/bin/ffprobe') ? '/usr/bin/ffprobe' : ffprobeStatic.path);

// Các nhóm nội dung viral dễ Việt hóa lồng tiếng & ít rủi ro bản quyền phim/nhạc thương mại
const PREFERRED_CATS = /搞笑|日常|美食|动物|生活|手工|出行|科技|三农|家居|运动|汽车|科普|萌宠|亲子|情感|校园|vlog|开箱/i;
const SKIP_CATS_OR_TITLES =
  /MV|音乐|翻唱|演奏|舞蹈|网红舞|游戏|实机|预告|PV|番剧|国创|动画|鬼畜|MAD|AMV|原神|崩坏|鸣潮|王者|英雄联盟|绝区零|明日方舟|政治|军事|战争|血腥|死亡|自杀/i;

export function probeVideoFile(filePath) {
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
    if (!vStream || !duration || duration < 8) return null;
    return {
      width: Number(vStream.width || 1280),
      height: Number(vStream.height || 720),
      duration,
      hasAudio: Boolean(aStream),
      isPortrait: Number(vStream.height || 720) > Number(vStream.width || 1280) * 1.08,
    };
  } catch {
    return null;
  }
}

function scoreChineseVideo(v) {
  const dur = Number(v.duration || 0);
  if (dur < 14 || dur > 125) return -1;
  const text = `${v.tname || ''} ${v.title || ''} ${v.desc || ''}`;
  if (SKIP_CATS_OR_TITLES.test(text)) return -1;

  let score = 20;
  if (dur >= 18 && dur <= 68) score += 35; // Thời lượng vàng cho Reels/Shorts Vietsub lồng tiếng!
  else if (dur <= 88) score += 18;
  else score += 4;

  if (PREFERRED_CATS.test(text)) score += 30;
  const views = Number(v.stat?.view || 0);
  if (views >= 1_000_000) score += 25;
  else if (views >= 400_000) score += 18;
  else if (views >= 100_000) score += 10;

  const likes = Number(v.stat?.like || 0);
  if (views > 0 && likes / views >= 0.06) score += 12; // Tỷ lệ thích cao = nội dung cực cuốn!
  return score;
}

async function fetchBilibiliMp4Url(bvid, cid) {
  const url =
    `https://api.bilibili.com/x/player/playurl?bvid=${encodeURIComponent(bvid)}` +
    `&cid=${encodeURIComponent(cid)}&qn=64&fnval=1&platform=html5&high_quality=1`;
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Referer: 'https://www.bilibili.com/' },
    signal: AbortSignal.timeout(14000),
  });
  if (!res.ok) return null;
  const data = await res.json();
  const durl = data?.data?.durl?.[0];
  if (data.code !== 0 || !durl?.url) return null;
  return { url: durl.url, size: Number(durl.size || 0), quality: data.data.quality };
}

export async function fetchTrendingChineseVideo({ recentBvids = [], outMp4Path }) {
  const all = [];
  const seen = new Set();

  for (let pn = 1; pn <= 5; pn++) {
    try {
      const res = await fetch(`https://api.bilibili.com/x/web-interface/popular?ps=50&pn=${pn}`, {
        headers: { 'User-Agent': UA, Referer: 'https://www.bilibili.com/' },
        signal: AbortSignal.timeout(12000),
      });
      if (!res.ok) continue;
      const data = await res.json();
      for (const item of data?.data?.list || []) {
        if (!item?.bvid || seen.has(item.bvid)) continue;
        seen.add(item.bvid);
        const score = scoreChineseVideo(item);
        if (score > 0) all.push({ ...item, _score: score });
      }
    } catch {
      // Thử trang kế tiếp
    }
  }

  all.sort((a, b) => b._score - a._score);

  for (const item of all.slice(0, 30)) {
    if (recentBvids.includes(item.bvid)) continue;
    try {
      const stream = await fetchBilibiliMp4Url(item.bvid, item.cid);
      if (!stream?.url) continue;
      if (stream.size > 48 * 1024 * 1024) continue; // Tránh tải file quá nặng trên Cloud

      const mp4Res = await fetch(stream.url, {
        headers: { 'User-Agent': UA, Referer: 'https://www.bilibili.com/' },
        signal: AbortSignal.timeout(45000),
      });
      if (!mp4Res.ok) continue;
      const buf = Buffer.from(await mp4Res.arrayBuffer());
      if (buf.length < 150_000) continue;

      fs.mkdirSync(path.dirname(outMp4Path), { recursive: true });
      fs.writeFileSync(outMp4Path, buf);

      const meta = probeVideoFile(outMp4Path);
      if (!meta) continue;

      return {
        bvid: item.bvid,
        cid: item.cid,
        source_url: `https://www.bilibili.com/video/${item.bvid}`,
        zh_title: item.title || '',
        zh_desc: (item.desc || '').slice(0, 400),
        category: item.tname || '',
        author: item.owner?.name || 'Bilibili Creator',
        views: Number(item.stat?.view || 0),
        likes: Number(item.stat?.like || 0),
        file_kb: Math.round(buf.length / 1024),
        video_meta: meta,
      };
    } catch {
      // Thử video viral tiếp theo
    }
  }

  throw new Error('Không tìm được video Trung Quốc ngắn hợp lệ từ Bilibili Popular API trong lượt này.');
}
