/**
 * Tạo trọn bộ nội dung Bóng Đá Hằng Ngày từ dữ liệu THẬT thời gian thực (ESPN Sports API):
 *  1. Quét lịch thi đấu thật hôm nay & 36 giờ tới (Ngoại Hạng Anh, C1, La Liga, Serie A, Bundesliga, C2, Ligue 1, AFF/AFC)
 *  2. Tải LOGO CLB CHÍNH CHỦ (500x500 PNG) + ảnh sân vận động thật + ảnh cầu thủ chủ lực
 *  3. Gọi Gemini API phân tích chiến thuật CHUYÊN SÂU bám sát 100% số liệu thật (BXH, phong độ 5 trận, cầu thủ, đối đầu)
 *     để sinh đồng thời:
 *       - Nội dung Poster Lịch Thi Đấu 1080x1080
 *       - Kịch bản Video Ngắn 9:16 (60-75s) Phân tích Trận Cầu Tâm Điểm
 *       - Kịch bản Bản Tin Dài 16:9 (3-5 phút) Tổng hợp Lịch & Nhận định 3-4 trận cầu đinh
 *
 * Cách dùng:
 *  node scripts/generate-football.mjs --date 2026-12-26
 */

import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { ROOT_DIR, getTodayVN, loadChannelConfig, resolveHistoryPath } from './channel-utils.mjs';
import {
  fetchUpcomingMatches,
  enrichMatchSummary,
  downloadAsset,
  fetchStadiumPhoto,
} from './football-data.mjs';

dotenv.config({ path: path.join(ROOT_DIR, '.env') });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseArgs(argv) {
  const opts = { channel: 'bong-da', date: getTodayVN() };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--channel' && argv[i + 1]) opts.channel = argv[++i];
    else if (argv[i] === '--date' && argv[i + 1]) opts.date = argv[++i];
  }
  return opts;
}

function parseModelJson(rawText) {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  return JSON.parse(cleaned);
}

async function callGeminiJson(prompt, apiKey) {
  const candidates = [
    process.env.GEMINI_TEXT_MODEL,
    'gemini-flash-lite-latest',
    'gemini-3.5-flash-lite',
    'gemini-flash-latest',
    'gemini-3.5-flash',
  ].filter(Boolean);

  let lastErr = null;
  for (let round = 1; round <= 2; round++) {
    if (round > 1) await sleep(3500);
    for (const model of candidates) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(65000),
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: { responseMimeType: 'application/json', temperature: 0.78, thinkingConfig: { thinkingLevel: 'minimal' } },
          }),
        });
        const data = await res.json();
        const raw = data.candidates?.[0]?.content?.parts?.find((p) => p.text)?.text;
        if (res.ok && !data.error && raw) {
          console.log(`  [Gemini Football] Dùng model: ${model}`);
          return parseModelJson(raw);
        }
        lastErr = `Model ${model}: HTTP ${res.status}`;
      } catch (err) {
        lastErr = `Model ${model}: ${err.message}`;
      }
    }
  }
  throw new Error(`Gemini Football API lỗi: ${lastErr}`);
}

function summarizeMatchForPrompt(m, index) {
  const hRank = m.standingsInfo?.home?.rank ? `Hạng ${m.standingsInfo.home.rank} (${m.standingsInfo.home.points} điểm, hiệu số ${m.standingsInfo.home.goalDiff})` : m.home.record || 'N/A';
  const aRank = m.standingsInfo?.away?.rank ? `Hạng ${m.standingsInfo.away.rank} (${m.standingsInfo.away.points} điểm, hiệu số ${m.standingsInfo.away.goalDiff})` : m.away.record || 'N/A';
  const hLast = (m.lastFive?.home || []).map((g) => `${g.result} ${g.score} vs ${g.opponent}`).join('; ') || m.home.form || 'N/A';
  const aLast = (m.lastFive?.away || []).map((g) => `${g.result} ${g.score} vs ${g.opponent}`).join('; ') || m.away.form || 'N/A';
  const hStars = (m.keyPlayers?.home || []).slice(0, 2).map((p) => `${p.name} (${p.category}: ${p.value})`).join(', ') || 'Chưa cập nhật';
  const aStars = (m.keyPlayers?.away || []).slice(0, 2).map((p) => `${p.name} (${p.category}: ${p.value})`).join(', ') || 'Chưa cập nhật';

  return [
    `TRẬN #${index + 1} [${m.leagueNameVi}] — ${m.kickoffLabelVN} giờ VN | Sân: ${m.venue || 'Sân nhà'}`,
    `  • Chủ nhà: ${m.home.name} | Phong độ 5 trận: ${m.home.form || 'N/A'} | BXH/Thành tích: ${hRank}`,
    `    5 trận gần nhất: ${hLast}`,
    `    Ngôi sao nổi bật: ${hStars}`,
    `  • Đội khách: ${m.away.name} | Phong độ 5 trận: ${m.away.form || 'N/A'} | BXH/Thành tích: ${aRank}`,
    `    5 trận gần nhất: ${aLast}`,
    `    Ngôi sao nổi bật: ${aStars}`,
  ].join('\n');
}

function buildFootballPrompt({ dateVN, topMatches, scheduleMatches, contentConfig }) {
  const matchBriefs = topMatches.map((m, i) => summarizeMatchForPrompt(m, i)).join('\n\n');
  const scheduleBrief = scheduleMatches
    .map((m, i) => `${i + 1}. [${m.leagueNameVi}] ${m.kickoffLabelVN}: ${m.home.name} vs ${m.away.name}`)
    .join('\n');
  const headline = topMatches[0];

  return `Bạn là bình luận viên & chuyên gia phân tích chiến thuật bóng đá hàng đầu Việt Nam (phong cách sắc bén, giàu kiến thức chiến thuật như bình luận viên K+/FPT Play, KHÔNG chứa nội dung cá độ/nhà cái/tỷ lệ kèo bất hợp pháp — chỉ tập trung 100% lịch thi đấu, phong độ, chiến thuật, nhân sự và dự đoán tỷ số vui).

DỮ LIỆU THẬT 100% HÔM NAY (${dateVN}, giờ Việt Nam) LẤY TỪ ESPN:
=== LỊCH THI ĐẤU ĐÁNG CHÚ Ý ===
${scheduleBrief}

=== THÔNG SỐ CHUYÊN SÂU TOP ${topMatches.length} TRẬN CẦU ĐINH ===
${matchBriefs}

QUY TẮC BẮT BUỘC:
1. Bám sát 100% tên đội bóng, giờ thi đấu VN, chuỗi phong độ W/D/L, BXH và tên cầu thủ trong dữ liệu trên — TUYỆT ĐỐI KHÔNG bịa tỷ số cũ hay bịa cầu thủ không có.
2. Phân tích thực sự CHUYÊN SÂU: lối chơi pressing/phản công, điểm mạnh sân nhà/sân khách, lỗ hổng phòng ngự, cách 2 đội khắc chế nhau và dự đoán tỷ số hợp lý.
3. Văn phong tiếng Việt sắc sảo, hào hứng, dễ đọc thành tiếng (không markdown, không ký tự lạ).
4. BẮT BUỘC 100% TIẾNG VIỆT CÓ DẤU ĐẦY ĐỦ trong TẤT CẢ các trường (bao gồm card_title, card_bullets, tactical_headline, key_points, title, caption, narration) — TUYỆT ĐỐI KHÔNG viết tiếng Việt không dấu (ví dụ viết "Đại chiến St. James' Park", "Hãy bình luận tỷ số của bạn!", KHÔNG viết "Dai chien" hay "Hay binh luan").

Trả về DUY NHẤT 1 JSON object hợp lệ:
{
  "poster_caption": "Caption ngắn gọn hấp dẫn đăng kèm Poster Lịch Thi Đấu hôm nay trên Facebook (liệt kê nhanh giờ VN các cặp đấu nổi bật + câu hỏi mời bình luận trận đáng xem nhất + hashtags ${(contentConfig.default_hashtags || []).join(' ')})",
  "reel_headline": {
    "title": "${headline.home.shortName} vs ${headline.away.shortName}: Câu hỏi chiến thuật cực gắt (KHÔNG ghi 'NHẬN ĐỊNH' ở đầu, tối đa 75 ký tự)",
    "predicted_score": "2 - 1",
    "caption": "Caption ngắn gọn cực cuốn cho Facebook Reels & YouTube Shorts + câu hỏi gõ 1 chọn ${headline.home.shortName}, gõ 2 chọn ${headline.away.shortName} + hashtags",
    "first_comment": "⚽ Anh em chọn đội nào trận ${headline.home.shortName} vs ${headline.away.shortName} (${headline.kickoffTimeVN})? Gõ 1 nếu tin ${headline.home.shortName}, gõ 2 nếu tin ${headline.away.shortName} & bình luận tỷ số nhé!",
    "scenes": [
      {
        "scene_tag": "TRẬN CẦU TÂM ĐIỂM",
        "narration": "TUYỆT ĐỐI CẤM chào hỏi! Hook 2 giây tung nghịch lý chiến thuật gắt nhất về cặp đấu + giờ đá VN (16-22 từ)",
        "card_title": "Tiêu đề ngắn in trên đồ họa (tối đa 7 từ, KHÔNG emoji)",
        "card_bullets": ["Ý ngắn 1 (tối đa 8 từ)", "Ý ngắn 2 (tối đa 8 từ)"],
        "sfx": "whistle"
      },
      {
        "scene_tag": "PHONG ĐỘ & BXH",
        "narration": "Phân tích cực gọn chuỗi 5 trận & vị thế BXH thật của 2 đội (18-24 từ)",
        "card_title": "PHONG ĐỘ 5 TRẬN GẦN NHẤT",
        "card_bullets": ["Chủ nhà: ...", "Đội khách: ..."],
        "sfx": "whoosh"
      },
      {
        "scene_tag": "PHÂN TÍCH CHIẾN THUẬT",
        "narration": "Điểm nóng chiến thuật: pressing, tuyến giữa & tử huyệt hàng thủ (18-24 từ)",
        "card_title": "ĐIỂM NÓNG CHIẾN THUẬT",
        "card_bullets": ["Điểm mạnh chủ nhà", "Vũ khí đội khách"],
        "sfx": "pop"
      },
      {
        "scene_tag": "NHÂN TỐ ĐỊNH ĐOẠT",
        "narration": "Nhắc tên ngôi sao thật từ dữ liệu & lợi thế sân ${headline.venue || 'sân nhà'} (16-22 từ)",
        "card_title": "NGÔI SAO ĐÁNG CHÚ Ý",
        "card_bullets": ["Ngôi sao chủ nhà", "Ngôi sao đội khách"],
        "sfx": "whoosh"
      },
      {
        "scene_tag": "DỰ ĐOÁN TỶ SỐ",
        "narration": "Chốt nhanh dự đoán tỷ số & kêu gọi: Gõ 1 hoặc 2 bình luận tỷ số và theo dõi kênh đón kèo thơm mỗi ngày! (18-24 từ)",
        "card_title": "DỰ ĐOÁN TỶ SỐ",
        "card_bullets": ["Kịch bản thế trận chặt chẽ", "Gõ 1 hoặc 2 dự đoán ngay!"],
        "sfx": "crowd-roar"
      }
    ]
  },
  "full_broadcast": {
    "title": "${headline.home.shortName} vs ${headline.away.shortName} (${headline.kickoffTimeVN}) & Lịch Bóng Đá ${dateVN} - Phân Tích Chiến Thuật",
    "description": "Mô tả chi tiết đăng YouTube Video dài & Facebook Video dài (liệt kê đầy đủ lịch thi đấu giờ VN + phân tích các cặp đấu + CTA bấm Thích & Đăng ký + hashtags)",
    "first_comment": "Câu hỏi kéo bình luận dưới video dài: 'Đêm nay anh em thức xem trận nào? Bấm Thích điểm danh và bình luận tỷ số dự đoán các trận bên dưới nhé!'",
    "intro_narration": "TUYỆT ĐỐI KHÔNG mở đầu sáo rỗng 'Chào mừng anh em...'. Tung ngay nghịch lý nóng nhất của trận cầu đinh hôm nay trong 10 giây đầu để hút người xem ở lại, rồi điểm nhanh lịch thi đấu giờ VN các cặp đấu đáng chú ý và hẹn phân tích chuyên sâu từng trận ngay sau đây (65-85 từ tiếng Việt)",
    "match_analyses": [
      {
        "match_index": 0,
        "predicted_score": "2 - 1",
        "tactical_headline": "Tiêu đề phân tích ngắn cho cặp đấu này (tối đa 9 từ, KHÔNG emoji)",
        "key_points": [
          "Ý chiến thuật 1 (tối đa 11 từ)",
          "Ý chiến thuật 2 (tối đa 11 từ)",
          "Ý chiến thuật 3 (tối đa 11 từ)"
        ],
        "narration": "Bài phân tích chuyên sâu đầy đủ dài 170-220 từ tiếng Việt cho cặp đấu này: bối cảnh BXH & chuỗi phong độ thật, sơ đồ & đấu pháp dự kiến, điểm nóng cá nhân nổi bật, điểm yếu có thể bị khai thác, và lý giải vì sao chọn tỷ số dự đoán."
      }
    ],
    "outro_narration": "Lời kết bản tin 17:00 sôi động, tổng kết nhanh các dự đoán tỷ số, mời khán giả bấm Thích, Đăng ký Nhận Định Bóng Đá 24/7 và hẹn gặp lại 17:00 chiều mai (45-60 từ)."
  }
}
Mảng "match_analyses" phải có ĐÚNG ${topMatches.length} phần tử (match_index từ 0 đến ${topMatches.length - 1}).`;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const contentConfig = loadChannelConfig(opts.channel);
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) throw new Error('Thiếu GEMINI_API_KEY.');

  const runKey = `bong-da-${opts.date}`;
  const dayDir = path.join(ROOT_DIR, 'output', runKey);
  const assetsDir = path.join(dayDir, 'assets');
  fs.mkdirSync(assetsDir, { recursive: true });

  console.log(`⚽ [1/3] Đang quét lịch bóng đá thật thời gian thực từ ESPN (${opts.date})...`);
  let allMatches = await fetchUpcomingMatches({ daysAhead: 3 });
  if (allMatches.length === 0) {
    console.log('  ⚠️ 3 ngày tới ít lịch giải lớn, mở rộng quét 7 ngày tới...');
    allMatches = await fetchUpcomingMatches({ daysAhead: 7 });
  }
  if (allMatches.length === 0) {
    throw new Error('Không tìm thấy trận đấu nào từ ESPN API trong 7 ngày tới.');
  }

  // CHỐNG TRÙNG TRẬN TÂM ĐIỂM 2 NGÀY LIÊN TIẾP (như vụ Aston Villa vs Liverpool lặp 29 & 30/12!)
  const histPath = resolveHistoryPath(contentConfig);
  const recentHeadlines = new Set();
  const recentEventIds = new Set();
  if (fs.existsSync(histPath)) {
    try {
      const h = JSON.parse(fs.readFileSync(histPath, 'utf8'));
      for (const p of (h.posts || []).slice(-6)) {
        if (p.headline) recentHeadlines.add(String(p.headline).toLowerCase().trim());
        if (p.headline_event_id) recentEventIds.add(String(p.headline_event_id));
      }
    } catch {}
  }
  const freshIdx = allMatches.findIndex((m) => {
    const pair = `${m.home.name} vs ${m.away.name}`.toLowerCase().trim();
    return !recentEventIds.has(String(m.eventId)) && !recentHeadlines.has(pair);
  });
  if (freshIdx > 0) {
    const [freshHeadline] = allMatches.splice(freshIdx, 1);
    allMatches.unshift(freshHeadline);
    console.log(`  🔄 Đã tự xoay Trận Cầu Tâm Điểm mới chưa phân tích: ${freshHeadline.home.name} vs ${freshHeadline.away.name}`);
  }

  const scheduleMatches = allMatches.slice(0, 5);
  const topCount = Math.min(3, scheduleMatches.length);
  console.log(`  ✅ Tìm thấy ${allMatches.length} trận! Chọn Top ${scheduleMatches.length} cho Poster & Top ${topCount} phân tích chuyên sâu:`);

  const enrichedTop = [];
  for (let i = 0; i < scheduleMatches.length; i++) {
    const baseMatch = scheduleMatches[i];
    const match = i < topCount ? await enrichMatchSummary(baseMatch) : baseMatch;

    // Tải LOGO CLB CHÍNH CHỦ 500x500 PNG cho cả 2 đội bóng
    const homeLogoPath = path.join(assetsDir, `m${i + 1}-home.png`);
    const awayLogoPath = path.join(assetsDir, `m${i + 1}-away.png`);
    match.home.logoFile = (await downloadAsset(match.home.logo, homeLogoPath)) ? `assets/m${i + 1}-home.png` : '';
    match.away.logoFile = (await downloadAsset(match.away.logo, awayLogoPath)) ? `assets/m${i + 1}-away.png` : '';

    if (i < topCount) {
      // Tải ảnh sân vận động thật từ Wikimedia Commons
      const stadiumPath = path.join(assetsDir, `m${i + 1}-stadium.jpg`);
      match.stadiumFile = (await fetchStadiumPhoto(match.venue, match.home.name, stadiumPath))
        ? `assets/m${i + 1}-stadium.jpg`
        : '';
      // Tải ảnh chân dung cầu thủ chủ lực (nếu ESPN có)
      const hStar = match.keyPlayers?.home?.[0];
      const aStar = match.keyPlayers?.away?.[0];
      if (hStar?.headshot) {
        const hp = path.join(assetsDir, `m${i + 1}-star-home.png`);
        hStar.headshotFile = (await downloadAsset(hStar.headshot, hp)) ? `assets/m${i + 1}-star-home.png` : '';
      }
      if (aStar?.headshot) {
        const ap = path.join(assetsDir, `m${i + 1}-star-away.png`);
        aStar.headshotFile = (await downloadAsset(aStar.headshot, ap)) ? `assets/m${i + 1}-star-away.png` : '';
      }
      enrichedTop.push(match);
    }

    scheduleMatches[i] = match;
    console.log(
      `     #${i + 1} [${match.leagueNameVi}] ${match.kickoffLabelVN}: ${match.home.name} vs ${match.away.name} (Logo: ${match.home.logoFile ? 'OK' : '-'} / ${match.away.logoFile ? 'OK' : '-'})`
    );
  }

  console.log(`🧠 [2/3] Đang gọi AI phân tích chiến thuật chuyên sâu bám sát 100% số liệu ESPN...`);
  const dateDisplay = opts.date.split('-').reverse().join('/');
  const aiPlan = await callGeminiJson(
    buildFootballPrompt({
      dateVN: dateDisplay,
      topMatches: enrichedTop,
      scheduleMatches,
      contentConfig,
    }),
    apiKey
  );

  const footballData = {
    channel: opts.channel,
    page_name: contentConfig.page_name,
    date: opts.date,
    date_display: dateDisplay,
    run_key: runKey,
    schedule_matches: scheduleMatches,
    top_matches: enrichedTop,
    poster_caption: aiPlan.poster_caption || '',
    reel_headline: aiPlan.reel_headline || {},
    full_broadcast: aiPlan.full_broadcast || {},
  };

  fs.writeFileSync(path.join(dayDir, 'football.json'), JSON.stringify(footballData, null, 2), 'utf8');
  console.log(`✅ [3/3] Đã tạo dữ liệu & kịch bản Bóng Đá Chuyên Sâu: output/${runKey}/football.json!`);
}

main().catch((err) => {
  console.error('❌ Lỗi sinh nội dung Bóng Đá:', err.message);
  process.exit(1);
});
