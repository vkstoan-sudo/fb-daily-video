/**
 * Bộ Lọc 6 Gu Việt Nam Nâng Cấp Đa Nguồn Sạch Bản Quyền cho kênh Trạm Vietsub 24/7:
 *  - Tầng 1: Bilibili Mở Quyền Chia Sẻ (`rights.no_reprint === 0` & `copyright !== 2` — khóa chặt 100% clip cấm đăng lại / repost TV!)
 *  - Tầng 2: AcFun (`acfun.cn` — hệ sinh thái Kuaishou Trung Quốc, nguồn UGC nội địa sạch Content ID!)
 *  - Tầng 3: Gemini Vision Kiểm Định 6 Khung Hình THẬT trước khi chấp nhận (chấm độ sát gu Việt Nam >= 7/10 & rủi ro bản quyền = low,
 *            chặn tuyệt đối ẩm thực Ấn Độ, anime/tiên hiệp kỳ quặc, logo đài truyền hình, clip nói suông!)
 *  - Tầng 4: Cứu hộ 100% Sạch Bản Quyền Thương Mại CC0 (Pixabay Full HD Multi-Clip Montage đúng chủ đề) nếu không clip nào đạt chuẩn!
 */

import fs from 'node:fs';
import {
  getBilibiliHeaders,
  searchBilibiliSafeCandidates,
  downloadBilibiliSafeMp4,
  searchAcFunSafeCandidates,
  downloadAcFunMp4,
  auditVideoWithGeminiStoryboard,
  buildPixabayCc0Montage,
  probeVideoMeta,
} from './cn-media-audit.mjs';

export function probeVideoFile(filePath) {
  return probeVideoMeta(filePath);
}

export const VN_TASTE_THEMES = [
  {
    id: 'life-hacks',
    slotPref: 'morning',
    bgmHint: 'ambient',
    labelVi: 'Mẹo vặt cuộc sống siêu hữu ích',
    searchZh: ['居家清洁妙招', '生活实用小技巧', '厨房收纳小妙招', '衣服收纳技巧'],
    pixabayQueries: ['cleaning home kitchen', 'organizing home', 'laundry folding clothes', 'cooking kitchen hack'],
    dubbingToneVi:
      'Lồng tiếng nhanh gọn, cuốn hút, gần gũi kiểu "Hóa ra bấy lâu nay mình làm sai hết!"; giải thích rõ ràng từng thao tác dễ áp dụng ngay trong nhà để người xem bấm Lưu & Chia sẻ cho người thân!',
    shopeeHint: 'đời sống gia dụng tiện ích nhà cửa',
    hashtags: ['#MeoVatCuocSong', '#MeoHayMoiNgay', '#TramVietsub'],
  },
  {
    id: 'street-food',
    slotPref: 'morning',
    bgmHint: 'cooking',
    labelVi: 'Ẩm thực đường phố & Đồng quê Trung Hoa nhìn là đói',
    searchZh: ['中国夜市小吃', '农村柴火美食', '中华传统小吃制作', '街头手工美食'],
    pixabayQueries: ['chinese street food', 'wok cooking flames', 'asian noodles cooking', 'dumplings cooking kitchen'],
    dubbingToneVi:
      'Lồng tiếng hào hứng, gợi vị giác mạnh ("nhìn chảo xèo xèo vàng ruộm mà đói ngang luôn các bác ơi!"), miêu tả chân thật từng bước chế biến món ngon Trung Hoa khiến người xem thèm chảy nước miếng!',
    shopeeHint: 'ẩm thực món ăn nấu ăn bếp chảo',
    hashtags: ['#AmThucTrungHoa', '#NhinLaDoi', '#TramVietsub'],
  },
  {
    id: 'satisfying-craft',
    slotPref: 'morning',
    bgmHint: 'ambient',
    labelVi: 'Thủ công tinh xảo & Phục chế cực đã mắt',
    searchZh: ['手工木工制作', '旧物翻新过程', '传统手工艺制作', '解压清洁过程'],
    pixabayQueries: ['woodworking craft', 'pottery clay wheel', 'artisan handmade workshop', 'car detailing wash'],
    dubbingToneVi:
      'Lồng tiếng trầm trồ, cuốn hút theo từng công đoạn phục chế/dọn sạch/chế tác thủ công tinh xảo, nhấn mạnh màn lột xác trước-sau cực mãn nhãn khiến người xem dán mắt tới giây cuối!',
    shopeeHint: 'chế tạo thủ công đời sống tiện ích',
    hashtags: ['#ThuCongTinhXao', '#DaMat', '#TramVietsub'],
  },
  {
    id: 'smart-pets',
    slotPref: 'evening',
    bgmHint: 'ambient',
    labelVi: 'Thú cưng thành tinh lồng tiếng đọc suy nghĩ',
    searchZh: ['猫咪搞笑瞬间', '小狗聪明日常', '萌宠搞笑日常', '金毛聪明瞬间'],
    pixabayQueries: ['funny cat playing', 'cute puppy dog home', 'kitten playing indoors', 'golden retriever dog'],
    dubbingToneVi:
      'Lồng tiếng siêu duyên dáng, văn minh, hài hước theo phong cách ĐỌC SUY NGHĨ của chó/mèo bằng ngôi thứ nhất kiểu "Con sen hôm nay tính lừa trẫm à?" — cực dễ thương, chạm đúng gu hội yêu thú cưng Việt Nam!',
    shopeeHint: 'thú cưng chó mèo đời sống giải trí',
    hashtags: ['#ThuCungThanhTinh', '#ChoMeoHaiHuoc', '#TramVietsub'],
  },
  {
    id: 'twist-comedy',
    slotPref: 'evening',
    bgmHint: 'ambient',
    labelVi: 'Tình huống đời thường lật kèo hài hước',
    searchZh: ['夫妻日常搞笑', '家庭搞笑反转', '日常沙雕瞬间', '生活搞笑日常'],
    pixabayQueries: ['couple laughing home', 'funny surprise reaction', 'friends laughing cafe', 'family kitchen fun'],
    dubbingToneVi:
      'Lồng tiếng hài hước, duyên dáng, lịch sự kiểu đời thường Việt Nam (tuyệt đối không dùng từ thô tục); dẫn dắt tự nhiên giữ kín cú quay xe bất ngờ tới cuối clip rồi chốt cười cực duyên!',
    shopeeHint: 'hài clip lồng tiếng giải trí',
    hashtags: ['#HaiHuoc', '#TinhHuongLatKeo', '#TramVietsub'],
  },
  {
    id: 'heartwarming',
    slotPref: 'evening',
    bgmHint: 'ambient',
    labelVi: 'Khoảnh khắc nhân văn & Tình người chạm tim',
    searchZh: ['人间温暖瞬间', '普通人暖心日常', '家庭温暖瞬间', '父爱母爱感动'],
    pixabayQueries: ['family dinner happy', 'helping hands kindness', 'elderly smiling family', 'parent child love'],
    dubbingToneVi:
      'Lồng tiếng trầm ấm, chân thành, chậm rãi vừa phải, giàu cảm xúc về tình người và gia đình (TUYỆT ĐỐI không pha trò lố), chạm vào trái tim để người xem thả tim & chia sẻ!',
    shopeeHint: 'đời sống thư giãn giải trí gia đình',
    hashtags: ['#TinhNguoi', '#KhoanhKhacCamDong', '#TramVietsub'],
  },
];

export function pickOrderedVnThemes({ slot = 'evening', recentThemeIds = [] }) {
  const slotNorm = slot === 'morning' ? 'morning' : 'evening';
  const ranked = VN_TASTE_THEMES.map((theme, idx) => {
    const lastIdx = recentThemeIds.lastIndexOf(theme.id);
    const matchesSlot = theme.slotPref === slotNorm ? 1 : 0;
    return { theme, lastIdx, matchesSlot, idx };
  }).sort((a, b) => {
    if (b.matchesSlot !== a.matchesSlot) return b.matchesSlot - a.matchesSlot;
    return a.lastIdx - b.lastIdx || a.idx - b.idx;
  });
  return ranked.map((r) => r.theme);
}

/**
 * Săn video Trung Quốc sạch bản quyền & khớp gu Việt Nam:
 *   1. Quét Bilibili (`no_reprint === 0` & `copyright !== 2`) + AcFun (Kuaishou UGC)
 *   2. Tải từng ứng viên sáng giá -> Gemini Vision kiểm định trực tiếp 6 khung hình (độ sát chủ đề + rủi ro bản quyền)
 *   3. Nếu không clip Trung Quốc nào vượt qua cổng kiểm định -> tự tạo Montage Pixabay HD CC0 100% sạch bản quyền!
 */
export async function fetchTrendingChineseVideo({
  recentBvids = [],
  recentThemeIds = [],
  slot = 'evening',
  outMp4Path,
  workDir = '',
  geminiApiKey = '',
  pixabayApiKey = '',
}) {
  const usedIds = new Set(recentBvids);
  const headers = await getBilibiliHeaders();
  const orderedThemes = pickOrderedVnThemes({ slot, recentThemeIds });
  const tempPath = `${outMp4Path}.cand.mp4`;

  // Thử lần lượt 3 gu phù hợp ca nhất để tìm clip ĐẠT CHUẨN KIỂM ĐỊNH 100%
  for (const theme of orderedThemes.slice(0, 3)) {
    console.log(`  🎯 Đang săn nguồn sạch bản quyền cho gu: [${theme.labelVi}]...`);

    // Gọi song song Bilibili Mở (no_reprint=0) + AcFun (Kuaishou UGC)
    const [biliCands, acCands] = await Promise.all([
      searchBilibiliSafeCandidates({
        keywords: theme.searchZh,
        headers,
        usedIds,
        minDur: 15,
        maxDur: 165,
        maxInspect: 14,
      }),
      searchAcFunSafeCandidates({
        keywords: theme.searchZh.slice(0, 2),
        usedIds,
        maxCandidates: 4,
      }),
    ]);

    // Xen kẽ ứng viên Bilibili Mở (ưu tiên view tốt) và AcFun UGC để tăng độ đa dạng & tỷ lệ đậu kiểm định
    const pool = [];
    const maxLen = Math.max(biliCands.length, acCands.length);
    for (let i = 0; i < maxLen; i++) {
      if (biliCands[i]) pool.push(biliCands[i]);
      if (acCands[i]) pool.push(acCands[i]);
    }
    console.log(`     Tìm thấy ${biliCands.length} clip Bilibili mở (no_reprint=0) + ${acCands.length} clip AcFun UGC.`);

    let checked = 0;
    for (const cand of pool) {
      if (checked >= 4) break;
      checked++;
      try {
        try { fs.unlinkSync(tempPath); } catch {}
        const downloaded =
          cand.platform === 'acfun-ugc'
            ? await downloadAcFunMp4(cand, tempPath)
            : await downloadBilibiliSafeMp4(cand, headers, tempPath);

        if (!downloaded) continue;

        const audit = await auditVideoWithGeminiStoryboard({
          videoPath: tempPath,
          meta: downloaded.video_meta,
          cand: downloaded,
          mode: 'viral',
          targetLabel: theme.labelVi,
          targetDetails: theme.dubbingToneVi,
          apiKey: geminiApiKey,
        });

        console.log(
          `     🔍 Kiểm định [${downloaded.platform}] ${downloaded.bvid}: điểm=${audit.relevance_score}/10 | bản quyền=${audit.copyright_risk} | hành động=${audit.has_visual_action} => ${audit.approved ? 'ĐẠT ✅' : 'LOẠI ❌'} (${audit.reason_vi})`
        );

        if (audit.approved) {
          fs.renameSync(tempPath, outMp4Path);
          return {
            ...downloaded,
            vn_theme: theme,
            audit,
            recommended_start_sec: audit.recommended_start_sec,
            recommended_end_sec: audit.recommended_end_sec,
          };
        }
      } catch {}
    }
  }

  try { fs.unlinkSync(tempPath); } catch {}

  // Tầng 4 (Cứu hộ sạch 100% CC0 thương mại): Ghép Montage 5-6 clip Pixabay HD đúng gu #1!
  const primaryTheme = orderedThemes[0];
  console.log(`  🛡️ Không có clip Trung Quốc nào vượt cổng bản quyền chặt -> chuyển sang Nguồn Sạch 100% CC0 Pixabay HD [${primaryTheme.labelVi}]...`);
  const cc0 = await buildPixabayCc0Montage({
    queries: primaryTheme.pixabayQueries,
    outMp4Path,
    workDir,
    targetDurationSec: 46,
    apiKey: pixabayApiKey,
  });
  if (cc0) {
    return {
      ...cc0,
      zh_title: primaryTheme.labelVi,
      zh_desc: primaryTheme.dubbingToneVi,
      category: primaryTheme.labelVi,
      vn_theme: primaryTheme,
      audit: {
        approved: true,
        relevance_score: 9.0,
        copyright_risk: 'low',
        has_visual_action: true,
        reason_vi: `Nguồn Pixabay HD thương mại sạch bản quyền 100% CC0 (${cc0.clip_count} cảnh quay thật).`,
      },
      recommended_start_sec: 0,
      recommended_end_sec: cc0.video_meta.duration,
    };
  }

  throw new Error('Không tìm được nguồn video sạch bản quyền & đúng gu Việt Nam trong lượt này.');
}
