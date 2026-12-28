/**
 * Bộ Lọc 6 Gu Việt Nam cho kênh Trạm Vietsub 24/7:
 *  - Thay vì lấy ngẫu nhiên Bilibili Popular (hay dính game/anime/tin nội địa TQ),
 *    tự động xoay vòng theo **6 nhóm nội dung Trung Quốc dễ triệu view & đúng thị hiếu người Việt nhất**:
 *      1. Tiểu phẩm đời thường "Quay xe / Lật kèo" (Ca tối)
 *      2. Mẹo vặt cuộc sống "Hóa ra bấy lâu làm sai" (Ca trưa)
 *      3. Đã mắt / Phục chế đồ cũ / Nghề siêu khéo Satisfying (Ca trưa)
 *      4. Thú cưng "thành tinh" lồng tiếng đọc suy nghĩ (Ca tối)
 *      5. Khoảnh khắc nhân văn & tình người chạm tim (Ca tối)
 *      6. Ẩm thực đường phố & đồng quê "Nhìn là đói" (Ca trưa)
 *  - Chặn 100% clip game, anime, hoạt hình, MV bản quyền nhạc, VTuber, sao nội địa TQ.
 *  - Gọi Bilibili Search API kèm cookie buvid3 tự động + tải thẳng MP4 HD 720p (`qn=64`).
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import ffprobeStatic from 'ffprobe-static';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const FFPROBE_BIN =
  process.env.FFPROBE_BIN ||
  (process.platform === 'linux' && fs.existsSync('/usr/bin/ffprobe') ? '/usr/bin/ffprobe' : ffprobeStatic.path);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const VN_TASTE_THEMES = [
  {
    id: 'twist-comedy',
    slotPref: 'evening',
    labelVi: 'Tiểu phẩm đời thường lật kèo hài hước',
    searchZh: ['反转搞笑短剧', '夫妻搞笑日常', '爆笑反转剧情'],
    dubbingToneVi:
      'Lồng tiếng hài hước, duyên dáng kiểu đời thường Việt Nam; dẫn dắt tự nhiên để giữ kín cú quay xe bất ngờ tới cuối clip rồi chốt cười cực duyên!',
    shopeeHint: 'hài clip lồng tiếng giải trí',
    hashtags: ['#HaiHuoc', '#TieuPhamLatKeo', '#TramVietsub'],
  },
  {
    id: 'life-hacks',
    slotPref: 'morning',
    labelVi: 'Mẹo vặt cuộc sống siêu hữu ích',
    searchZh: ['生活小妙招', '实用生活技巧', '家居收纳技巧'],
    dubbingToneVi:
      'Lồng tiếng nhanh gọn, cuốn hút kiểu "Hóa ra bấy lâu nay mình làm sai hết!"; giải thích rõ ràng từng thao tác dễ áp dụng ngay trong nhà để người xem bấm Lưu & Chia sẻ cho người thân!',
    shopeeHint: 'đời sống gia dụng tiện ích nhà cửa',
    hashtags: ['#MeoVatCuocSong', '#MeoHayMoiNgay', '#TramVietsub'],
  },
  {
    id: 'satisfying-craft',
    slotPref: 'morning',
    labelVi: 'Phục chế đồ cũ & Nghề siêu khéo cực đã mắt',
    searchZh: ['旧物翻新修复', '极度舒适解压', '手工制作神器'],
    dubbingToneVi:
      'Lồng tiếng trầm trồ, cuốn hút theo từng công đoạn phục chế/dọn sạch/chế tác tinh xảo, nhấn mạnh màn lột xác trước-sau cực mãn nhãn khiến người xem dán mắt tới giây cuối!',
    shopeeHint: 'chế tạo thủ công đời sống tiện ích',
    hashtags: ['#PhucCheDoCu', '#DaMat', '#TramVietsub'],
  },
  {
    id: 'smart-pets',
    slotPref: 'evening',
    labelVi: 'Thú cưng thành tinh lồng tiếng đọc suy nghĩ',
    searchZh: ['萌宠搞笑配音', '狗狗成精', '猫咪搞笑日常'],
    dubbingToneVi:
      'Lồng tiếng siêu lầy lội theo phong cách ĐỌC SUY NGHĨ của chó/mèo bằng ngôi thứ nhất kiểu "Con sen hôm nay gan to quá rồi đấy!" — cực duyên, dí dỏm, chạm đúng gu hội yêu thú cưng Việt Nam!',
    shopeeHint: 'thú cưng chó mèo đời sống giải trí',
    hashtags: ['#ThuCungThanhTinh', '#ChoMeoHaiHuoc', '#TramVietsub'],
  },
  {
    id: 'heartwarming',
    slotPref: 'evening',
    labelVi: 'Khoảnh khắc nhân văn & Tình người chạm tim',
    searchZh: ['温暖瞬间感动', '人间烟火温暖', '正能量日常感动'],
    dubbingToneVi:
      'Lồng tiếng trầm ấm, chân thành, chậm rãi vừa phải, giàu cảm xúc về tình người và gia đình (TUYỆT ĐỐI không pha trò lố), chạm vào trái tim để người xem thả tim & chia sẻ!',
    shopeeHint: 'đời sống thư giãn giải trí gia đình',
    hashtags: ['#TinhNguoi', '#KhoanhKhacCamDong', '#TramVietsub'],
  },
  {
    id: 'street-food',
    slotPref: 'morning',
    labelVi: 'Ẩm thực đường phố & Đồng quê nhìn là đói',
    searchZh: ['街头美食制作', '乡村美食治愈', '夜市小吃制作'],
    dubbingToneVi:
      'Lồng tiếng hào hứng, gợi vị giác mạnh ("nhìn tiếng xèo xèo giòn rụm mà đói ngang luôn các bác ơi!"), miêu tả chân thật từng bước chế biến món ngon khiến người xem thèm chảy nước miếng!',
    shopeeHint: 'ẩm thực món ăn nấu ăn bếp chảo',
    hashtags: ['#AmThucTrungHoa', '#NhinLaDoi', '#TramVietsub'],
  },
];

// Danh sách đen khóa chặt 100% clip game, anime, MV bản quyền, nội địa TQ xa lạ với khán giả Việt
const SKIP_CATS_OR_TITLES =
  /MV|音乐|翻唱|演奏|舞蹈|网红舞|游戏|实机|预告|PV|番剧|国创|动画|鬼畜|MAD|AMV|原神|崩坏|鸣潮|王者|英雄联盟|绝区零|明日方舟|黑神话|我的世界|MC|LOL|电竞|二次元|手书|漫剪|Cosplay|虚拟主播|Vtuber|政治|军事|战争|血腥|死亡|自杀|娱乐圈|明星|综艺|直播回放|方言科普|高考|考研/i;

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

/**
 * Xoay vòng thông minh 6 gu Việt Nam theo ca sáng/tối & lịch sử gần nhất (không bao giờ lặp 2 ca liên tiếp cùng gu).
 */
export function pickOrderedVnThemes({ slot = 'evening', recentThemeIds = [] }) {
  const slotNorm = slot === 'morning' ? 'morning' : 'evening';
  const ranked = VN_TASTE_THEMES.map((theme, idx) => {
    const lastIdx = recentThemeIds.lastIndexOf(theme.id);
    const matchesSlot = theme.slotPref === slotNorm ? 1 : 0;
    return { theme, lastIdx, matchesSlot, idx };
  }).sort((a, b) => {
    // Ưu tiên gu hợp ca (sáng: mẹo vặt/đã mắt/ẩm thực; tối: lật kèo/thú cưng/nhân văn), sau đó ưu tiên gu lâu chưa lên sóng!
    if (b.matchesSlot !== a.matchesSlot) return b.matchesSlot - a.matchesSlot;
    return a.lastIdx - b.lastIdx || a.idx - b.idx;
  });
  return ranked.map((r) => r.theme);
}

async function searchThemeCandidates(theme, headers) {
  const candidates = [];
  const seen = new Set();

  for (const kw of theme.searchZh) {
    for (const order of ['click', 'totalrank']) {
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
        const data = JSON.parse(text);
        const list = Array.isArray(data.data?.result) ? data.data.result : [];
        for (const item of list) {
          if (!item?.bvid || seen.has(item.bvid)) continue;
          const durSec = parseDurationToSec(item.duration);
          if (durSec < 14 || durSec > 160) continue;
          const cleanTitle = String(item.title || '').replace(/<[^>]+>/g, '').trim();
          const cleanDesc = String(item.description || '').trim();
          const fullText = `${cleanTitle} ${cleanDesc} ${item.typename || ''}`;
          if (SKIP_CATS_OR_TITLES.test(fullText)) continue;

          seen.add(item.bvid);
          const views = Number(item.play || 0);
          let score = Math.log10(Math.max(100, views)) * 12;
          if (durSec >= 18 && durSec <= 68) score += 28; // Độ dài vàng 18-68s cho Reels/Shorts!
          else if (durSec <= 95) score += 14;
          if (views >= 500_000) score += 12;

          candidates.push({
            bvid: item.bvid,
            zh_title: cleanTitle,
            zh_desc: cleanDesc.slice(0, 350),
            category: item.typename || theme.labelVi,
            author: String(item.author || 'Bilibili Creator').trim(),
            views,
            likes: Number(item.like || 0),
            duration: durSec,
            _score: score,
          });
        }
        await sleep(300);
      } catch {}
    }
    if (candidates.length >= 16) break;
  }

  return candidates.sort((a, b) => b._score - a._score);
}

async function downloadBilibiliVideoByBvid(bvid, headers, outMp4Path) {
  const viewRes = await fetch(`https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(bvid)}`, {
    headers,
    signal: AbortSignal.timeout(14000),
  });
  const viewText = await viewRes.text();
  if (viewText.trim().startsWith('<')) return null;
  const viewJson = JSON.parse(viewText);
  const cid = viewJson.data?.cid;
  if (!cid) return null;

  const playUrl =
    `https://api.bilibili.com/x/player/playurl?bvid=${encodeURIComponent(bvid)}` +
    `&cid=${encodeURIComponent(cid)}&qn=64&fnval=1&platform=html5&high_quality=1`;
  const playRes = await fetch(playUrl, { headers, signal: AbortSignal.timeout(14000) });
  if (!playRes.ok) return null;
  const playJson = await playRes.json();
  const durl = playJson?.data?.durl?.[0];
  if (playJson.code !== 0 || !durl?.url) return null;
  if (Number(durl.size || 0) > 55 * 1024 * 1024) return null;

  const mp4Res = await fetch(durl.url, { headers, signal: AbortSignal.timeout(60000) });
  if (!mp4Res.ok) return null;
  const buf = Buffer.from(await mp4Res.arrayBuffer());
  if (buf.length < 150_000 || buf.length > 58 * 1024 * 1024) return null;

  fs.mkdirSync(path.dirname(outMp4Path), { recursive: true });
  fs.writeFileSync(outMp4Path, buf);
  const meta = probeVideoFile(outMp4Path);
  if (!meta) {
    try { fs.unlinkSync(outMp4Path); } catch {}
    return null;
  }

  return {
    bvid,
    cid,
    source_url: `https://www.bilibili.com/video/${bvid}`,
    zh_title: viewJson.data?.title || '',
    zh_desc: String(viewJson.data?.desc || '').slice(0, 400),
    category: viewJson.data?.tname || '',
    author: viewJson.data?.owner?.name || 'Bilibili Creator',
    views: Number(viewJson.data?.stat?.view || 0),
    likes: Number(viewJson.data?.stat?.like || 0),
    file_kb: Math.round(buf.length / 1024),
    video_meta: meta,
  };
}

export async function fetchTrendingChineseVideo({
  recentBvids = [],
  recentThemeIds = [],
  slot = 'evening',
  outMp4Path,
}) {
  const usedBvids = new Set(recentBvids);
  const headers = await getBilibiliHeaders();
  const orderedThemes = pickOrderedVnThemes({ slot, recentThemeIds });

  // Tầng 1 (ƯU TIÊN TUYỆT ĐỐI): Quét theo Bộ Lọc 6 Gu Việt Nam!
  for (const theme of orderedThemes) {
    console.log(`  🎯 Đang săn clip đúng gu Việt Nam: [${theme.labelVi}]...`);
    const candidates = await searchThemeCandidates(theme, headers);
    const fresh = candidates.filter((c) => !usedBvids.has(c.bvid)).slice(0, 10);

    for (const item of fresh) {
      try {
        await sleep(250);
        const downloaded = await downloadBilibiliVideoByBvid(item.bvid, headers, outMp4Path);
        if (downloaded) {
          return {
            ...downloaded,
            vn_theme: theme,
          };
        }
      } catch {}
    }
  }

  // Tầng 2 (Dự phòng an toàn): Bilibili Popular đã lọc sạch game/anime/nội địa
  console.log('  ⚙️ Chuyển sang tầng dự phòng Bilibili Popular (đã lọc sạch game/anime)...');
  for (let pn = 1; pn <= 3; pn++) {
    try {
      const res = await fetch(`https://api.bilibili.com/x/web-interface/popular?ps=50&pn=${pn}`, {
        headers,
        signal: AbortSignal.timeout(12000),
      });
      if (!res.ok) continue;
      const data = await res.json();
      for (const item of data?.data?.list || []) {
        const dur = Number(item.duration || 0);
        if (!item?.bvid || usedBvids.has(item.bvid) || dur < 14 || dur > 95) continue;
        if (SKIP_CATS_OR_TITLES.test(`${item.tname || ''} ${item.title || ''} ${item.desc || ''}`)) continue;
        const downloaded = await downloadBilibiliVideoByBvid(item.bvid, headers, outMp4Path);
        if (downloaded) {
          return {
            ...downloaded,
            vn_theme: VN_TASTE_THEMES[0],
          };
        }
      }
    } catch {}
  }

  throw new Error('Không tìm được video Trung Quốc đúng gu Việt Nam trong lượt này.');
}
