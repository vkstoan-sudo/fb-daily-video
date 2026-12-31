/**
 * Tạo trọn bộ Chuyên Đề Phân Tích Pháp Lý Chuyên Sâu BLHS 2026 & Luật Mới Hằng Ngày (19:30 VN):
 *  1. Chọn 1 hồ sơ pháp lý 2025-2026 chưa từng đăng từ `config/legal-topics-2026.json`
 *     (ưu tiên nhóm Tội danh mới BLHS 2026 - Luật số 36/2026/QH16, Luật 86/2025/QH15, Luật Dữ liệu cá nhân 91/2025/QH15...)
 *  2. Gọi Gemini API biên tập bộ 3 sản phẩm chuyên sâu không đơn điệu:
 *     - Poster Tóm Tắt Luật 2026 (`1080x1080`)
 *     - Reels Tranh Luận Chiều Sâu (`9:16`, 8 cảnh đổi màu phân mục, ~90-105s)
 *     - Video Phân Tích Pháp Lý Chuyên Sâu (`16:9`, 6 chương phân tích sâu ~6-9 phút: Tình huống -> So sánh Luật cũ vs 2026 -> Cấu thành tội phạm -> Khung hình phạt -> Tranh luận 2 chiều -> Cẩm nang tự bảo vệ)
 *  3. Tự động tìm & tải video chuyển động thật (Pixabay) + ảnh ngữ cảnh thực tế (Openverse/Wikimedia, 0% Picsum!)
 *
 * Cách dùng:
 *  node scripts/generate-legal-deep.mjs --date 2026-12-28
 */

import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { ROOT_DIR, getTodayVN, loadChannelConfig, resolveHistoryPath } from './channel-utils.mjs';
import { resolveContextualImage } from './visual-engine.mjs';
import { resolveStockMotionVideo } from './video-stock-engine.mjs';

dotenv.config({ path: path.join(ROOT_DIR, '.env') });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseArgs(argv) {
  const opts = { channel: 'luat-doi-song', date: getTodayVN(), dossierId: '' };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--channel' && argv[i + 1]) opts.channel = argv[++i];
    else if (argv[i] === '--date' && argv[i + 1]) opts.date = argv[++i];
    else if (argv[i] === '--dossier' && argv[i + 1]) opts.dossierId = argv[++i];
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
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
        apiKey
      )}`;
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(95000),
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: { responseMimeType: 'application/json', temperature: 0.74, thinkingConfig: { thinkingLevel: 'minimal' } },
          }),
        });
        const data = await res.json();
        const raw = data.candidates?.[0]?.content?.parts?.find((p) => p.text)?.text;
        if (res.ok && !data.error && raw) {
          console.log(`  [Gemini LegalDeep] Dùng model: ${model}`);
          return parseModelJson(raw);
        }
        lastErr = `Model ${model}: HTTP ${res.status}`;
      } catch (err) {
        lastErr = `Model ${model}: ${err.message}`;
      }
    }
  }
  throw new Error(`Gemini LegalDeep API lỗi: ${lastErr}`);
}

function pickNextDossier(posts, forcedId = '') {
  const bankPath = path.join(ROOT_DIR, 'config', 'legal-topics-2026.json');
  const bank = JSON.parse(fs.readFileSync(bankPath, 'utf8'));
  const dossiers = Array.isArray(bank.dossiers) ? bank.dossiers : [];
  if (dossiers.length === 0) throw new Error('Thiếu hồ sơ pháp lý trong config/legal-topics-2026.json');

  if (forcedId) {
    const found = dossiers.find((d) => d.id === forcedId);
    if (found) return found;
  }

  const usedIds = new Set(posts.map((p) => String(p.dossier_id || '').trim()).filter(Boolean));
  const usedTopics = posts.map((p) => String(p.topic || '').toLowerCase());
  const unused = dossiers.filter((d) => {
    if (usedIds.has(d.id)) return false;
    const key = String(d.headline || '').toLowerCase().slice(0, 32);
    return !usedTopics.some((t) => key && t.includes(key));
  });

  // Ưu tiên nhóm BLHS 2026 trước khi sang các luật đời sống khác
  const blhsUnused = unused.filter((d) => /BLHS|Hình sự/i.test(d.category || ''));
  if (blhsUnused.length > 0) return blhsUnused[0];
  if (unused.length > 0) return unused[0];
  return dossiers[posts.length % dossiers.length];
}

function buildDeepLegalPrompt({ dateVN, episodeNumber, dossier, contentConfig }) {
  const epTag = `#${String(episodeNumber).padStart(2, '0')}`;
  const hashtags = (contentConfig.default_hashtags || []).join(' ');

  return `Bạn là luật sư tranh tụng hình sự, giảng viên luật đại học và nhà báo bình luận pháp lý hàng đầu Việt Nam (phong cách sắc bén, dẫn chứng thực tế sinh động, lập luận 2 chiều sâu sắc như talkshow pháp lý truyền hình).

HỒ SƠ PHÁP LÝ CHUYÊN SÂU HÔM NAY (${dateVN} — TẬP ${epTag}):
- Nhóm chuyên đề: ${dossier.category}
- Tiêu đề trọng tâm: ${dossier.headline}
- Căn cứ văn bản xác thực: ${dossier.law_ref}
- Mốc hiệu lực: ${dossier.effective_note}
- Nội dung pháp lý cốt lõi: ${dossier.core_facts}
- So sánh Luật cũ vs Luật mới 2026: ${dossier.old_vs_new}
- Luồng tranh luận 1 (Ủng hộ): ${dossier.debate_side_a}
- Luồng tranh luận 2 (Phản biện / Băn khoăn): ${dossier.debate_side_b}
- Lời khuyên tự bảo vệ: ${(dossier.protection_tips || []).join(' | ')}

QUY TẮC BẮT BUỘC:
1. BÁM SÁT 100% căn cứ văn bản & số Điều trong hồ sơ trên. TUYỆT ĐỐI KHÔNG tự bịa thêm số Điều luật, số Nghị định hay mức phạt cụ thể không có trong hồ sơ (nếu muốn nói thêm khía cạnh thực tế, hãy phân tích bằng ví dụ tình huống đời sống rõ ràng).
2. CHỐNG ĐƠN ĐIỆU & TẠO CHIỀU SÂU THỰC SỰ:
   - Không nói chung chung sáo rỗng! Mỗi chương phân tích phải có **ví dụ tình huống giả định đời thường** (ví dụ: nhân viên sale chia sẻ file data khách hàng, nhóm bạn 3 người rủ nhau, người dân lập sàn gom tiền, chủ shop livestream...) để khán giả thấy điều luật tác động ngay sát sườn mình.
   - Bản Video Chuyên Sâu 16:9 PHẢI dài **~6 đến 9 phút** (tổng khoảng **1.350 đến 1.650 từ tiếng Việt** chia đều qua **6 chương**, mỗi chương **190-240 từ** đọc sâu sắc, mạch lạc + mở đầu 90-120 từ + kết bài 90-110 từ).
   - Bản Reels 9:16 đi kèm PHẢI súc tích cực cuốn đúng **5 cảnh (~38-46 giây, mỗi cảnh 19-25 từ)** để cắn đề xuất Reels/Shorts tối đa và kéo người xem sang bản dài 6-9 phút!
3. BẮT BUỘC 100% TIẾNG VIỆT CÓ DẤU ĐẦY ĐỦ trong mọi trường văn bản tiếng Việt (trừ \`stock_keywords\` là 2-3 từ tiếng Anh đơn giản để tìm đúng video/ảnh thật). KHÔNG dùng emoji trong \`law_badge\`, \`short_headline\`, \`new_points\`, \`avoid_rules\`, \`section_tag\`, \`key_fact\`, \`stage_label\`, \`headline\`, \`key_points\`.
4. Cuối mọi caption BẮT BUỘC có dòng: "Lưu ý: Nội dung mang tính tham khảo phổ biến pháp luật, không thay thế tư vấn pháp lý chính thức."

Trả về DUY NHẤT 1 JSON object hợp lệ (không bọc markdown):
{
  "law_badge": "NHÃN VĂN BẢN NGẮN IN HOA (tối đa 7 từ, ví dụ: BLHS 2026 - ĐIỀU 280 DỮ LIỆU CÁ NHÂN)",
  "short_headline": "Tiêu đề ngắn sắc bén in trên Poster & Thumbnail (tối đa 12 từ, đánh thẳng vào điểm nóng nhất)",
  "law_ref_short": "Căn cứ gọn (tối đa 12 từ, ví dụ: Luật 36/2026/QH16 & Luật 91/2025/QH15)",
  "legal_poster": {
    "new_points": [
      "Điểm mới cốt lõi 1 (tối đa 12 từ)",
      "Điểm mới cốt lõi 2 (tối đa 12 từ)",
      "Điểm mới cốt lõi 3 (tối đa 12 từ)"
    ],
    "avoid_rules": [
      "Điều phải tránh / tự bảo vệ 1 (tối đa 12 từ)",
      "Điều phải tránh / tự bảo vệ 2 (tối đa 12 từ)",
      "Điều phải tránh / tự bảo vệ 3 (tối đa 12 từ)"
    ],
    "poster_caption": "Caption đăng kèm Poster 1080x1080 trên Facebook (tóm tắt sắc nét 3 điểm mới + câu hỏi tranh luận chọn 1 hay 2 + lưu ý tham khảo + ${hashtags})"
  },
  "reel_debate": {
    "title": "Tiêu đề ngắn gây sốc ngay từ chữ đầu (KHÔNG ghi mã # hay tên kênh ở đầu, tối đa 14 từ)",
    "caption": "Caption đăng Facebook Reels (3 câu súc tích + câu hỏi gõ 1 hay 2 + nhắc xem bản phân tích dài 6-9 phút trên trang + lưu ý tham khảo + ${hashtags})",
    "first_comment": "Bạn chọn phe nào? Gõ 1 nếu ủng hộ siết chặt, gõ 2 nếu thấy cần linh hoạt hơn trong thực tế!",
    "scenes": [
      {
        "section_tag": "TÌNH HUỐNG GÂY SỐC",
        "key_fact": "Ý pháp lý chốt màn hình tối đa 10 từ",
        "narration": "Lời đọc súc tích sắc bén 19-25 từ tiếng Việt có dấu đầy đủ",
        "subtitle": "Phụ đề ngắn gọn tối đa 9 từ",
        "stock_keywords": "courtroom gavel law",
        "pace": "hook",
        "sfx": "gavel"
      }
    ]
  },
  "deep_broadcast": {
    "youtube_title": "Tiêu đề SEO gây tò mò ngay từ 40 ký tự đầu tiên có tên điều luật 2026 (KHÔNG ghi mã # hay 'PHÂN TÍCH CHUYÊN SÂU:' ở đầu, 60-90 ký tự)",
    "fb_video_title": "Tiêu đề sắc bén dễ hiểu cho bản phân tích 6 chương (KHÔNG ghi mã tập ở đầu)",
    "description": "Mô tả chi tiết có mục lục thời gian 6 chương + căn cứ văn bản luật + câu hỏi tranh luận 2 chiều + lưu ý tham khảo pháp luật + ${hashtags}",
    "first_comment": "Bình luận ghim mở cuộc tranh luận đa chiều dưới Video dài (2 câu tiếng Việt gần gũi, dễ chọn phe 1 vs 2)",
    "tags": ["Bộ luật Hình sự 2026", "Phân tích pháp lý", "Tội danh mới 2026", "Luật và Đời Sống", "Tranh luận pháp luật"],
    "intro_narration": "Đoạn mở đầu bản tin chuyên sâu dài 90-120 từ (đặt thẳng 1 tình huống đời thực nhức nhối khiến hàng triệu người dễ dính án theo Luật 2026, giới thiệu 6 phần bóc tách trong số đặc biệt hôm nay)",
    "chapters": [
      {
        "stage_label": "CHƯƠNG 1/6: TÌNH HUỐNG THỰC TẾ & ĐIỂM NÓNG",
        "accent_theme": "crimson",
        "headline": "Tiêu đề ngắn gọn sắc bén của chương (tối đa 12 từ)",
        "key_points": [
          "Ý phân tích trọng tâm 1 (tối đa 13 từ)",
          "Ý phân tích trọng tâm 2 (tối đa 13 từ)",
          "Ý phân tích trọng tâm 3 (tối đa 13 từ)"
        ],
        "narration": "Lời phân tích chuyên sâu 190-240 từ tiếng Việt (có ví dụ thực tế cụ thể, phân tích rõ ràng từng lớp ý, câu văn gãy gọn dễ nghe, ngắt nghỉ tự nhiên)",
        "stock_keywords": "2-3 simple English keywords",
        "pace": "normal",
        "sfx": "gavel"
      }
    ],
    "outro_narration": "Đoạn kết sâu sắc dài 90-110 từ: tóm lược thông điệp cốt lõi bảo vệ quyền lợi công dân, nhắc lưu ý tham khảo pháp luật, đặt câu hỏi tranh luận chọn phe 1 hay 2 dưới phần bình luận và kêu gọi bấm Đăng ký kênh & Theo dõi trang để đón xem bản Phân tích Luật 2026 lúc 19 giờ 30 mỗi tối!"
  }
}

Ràng buộc số lượng:
- \`reel_debate.scenes\` phải có ĐÚNG **5 cảnh** cực gọn (~42 giây) theo đúng trình tự 5 nhãn mục: (1) TÌNH HUỐNG GÂY SỐC, (2) ĐIỂM MỚI LUẬT 2026, (3) RANH GIỚI RỦI RO, (4) TRANH LUẬN 2 PHE, (5) TỰ BẢO VỆ & GÕ 1 HAY 2.
- \`deep_broadcast.chapters\` phải có ĐÚNG **6 chương**:
  1. CHƯƠNG 1/6: TÌNH HUỐNG THỰC TẾ & CÂU HỎI LỚN (\`accent_theme\`: "crimson")
  2. CHƯƠNG 2/6: SO SÁNH LUẬT CŨ VS LUẬT MỚI 2026 (\`accent_theme\`: "blue")
  3. CHƯƠNG 3/6: BÓC TÁCH CẤU THÀNH TỘI PHẠM (\`accent_theme\`: "amber")
  4. CHƯƠNG 4/6: KHUNG HÌNH PHẠT & HỆ LỤY THỰC TẾ (\`accent_theme\`: "crimson")
  5. CHƯƠNG 5/6: BÀN TRÒN TRANH LUẬN 2 CHIỀU (\`accent_theme\`: "purple")
  6. CHƯƠNG 6/6: CẨM NANG TỰ BẢO VỆ QUYỀN LỢI (\`accent_theme\`: "emerald")`;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const contentConfig = loadChannelConfig(opts.channel);
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) throw new Error('Thiếu GEMINI_API_KEY.');

  const historyPath = resolveHistoryPath(contentConfig);
  const history = fs.existsSync(historyPath) ? JSON.parse(fs.readFileSync(historyPath, 'utf8')) : { posts: [] };
  const posts = Array.isArray(history.posts) ? history.posts : [];
  const episodeNumber = posts.length + 1;

  const dossier = pickNextDossier(posts, opts.dossierId);
  const [yy, mm, dd] = opts.date.split('-');
  const dateVN = `${dd}/${mm}/${yy}`;

  console.log(`⚖️ [1/3] Hồ sơ Phân tích Pháp lý Chuyên sâu Tập #${episodeNumber} (${dateVN}):`);
  console.log(`   - Mã hồ sơ : ${dossier.id}`);
  console.log(`   - Chủ đề   : ${dossier.headline}`);
  console.log(`   - Căn cứ   : ${dossier.law_ref}`);

  console.log('🧠 [2/3] Đang gọi Gemini biên tập Poster + Reels 8 cảnh (~95s) + Bản tin Phân tích 6 chương (~6-9 phút)...');
  const prompt = buildDeepLegalPrompt({ dateVN, episodeNumber, dossier, contentConfig });
  const generated = await callGeminiJson(prompt, apiKey);

  const runKey = `luat-chuyen-sau-${opts.date}`;
  const dayDir = path.join(ROOT_DIR, 'output', runKey);
  const imgDir = path.join(dayDir, 'assets');
  fs.mkdirSync(imgDir, { recursive: true });

  const imgState = {};
  const motionState = {};
  const fallbackKws = Array.isArray(dossier.visual_keywords) && dossier.visual_keywords.length > 0
    ? dossier.visual_keywords
    : ['courtroom gavel law', 'justice scales legal', 'law office books', 'courthouse building'];

  console.log('🎬 [3/3] Đang săn video chuyển động thật (Pixabay) & ảnh ngữ cảnh thực tế (0% Picsum)...');
  const reelScenes = Array.isArray(generated.reel_debate?.scenes) ? generated.reel_debate.scenes : [];
  for (let i = 0; i < reelScenes.length; i++) {
    const sc = reelScenes[i];
    const kw = sc.stock_keywords || fallbackKws[i % fallbackKws.length];
    const motion = await resolveStockMotionVideo({
      channelId: 'luat-doi-song',
      sceneIndex: i,
      stockKeywords: kw,
      destMp4Path: path.join(imgDir, `reel-${i + 1}.mp4`),
      state: motionState,
    });
    if (motion) {
      sc.videoFile = `assets/reel-${i + 1}.mp4`;
      console.log(`   🎬 Reels [${i + 1}/${reelScenes.length}]: Video thật ${motion.source} (${motion.mb} MB)`);
      continue;
    }
    const img = await resolveContextualImage({
      channelId: 'luat-doi-song',
      sceneIndex: i,
      stockKeywords: kw,
      imagePrompt: sc.key_fact || sc.subtitle || dossier.headline,
      destBasePath: path.join(imgDir, `reel-bg-${i + 1}`),
      preferLandscape: false,
      state: imgState,
    });
    if (img) {
      sc.imageFile = `assets/${img.fileName}`;
      console.log(`   🖼️ Reels [${i + 1}/${reelScenes.length}]: Ảnh thật ${img.source} (${img.kb} KB)`);
    }
    await sleep(250);
  }

  const chapters = Array.isArray(generated.deep_broadcast?.chapters) ? generated.deep_broadcast.chapters : [];
  for (let i = 0; i < chapters.length; i++) {
    const ch = chapters[i];
    const kw = ch.stock_keywords || fallbackKws[i % fallbackKws.length];
    const img = await resolveContextualImage({
      channelId: 'luat-doi-song',
      sceneIndex: i + 10,
      stockKeywords: kw,
      imagePrompt: ch.headline || dossier.headline,
      destBasePath: path.join(imgDir, `chap-bg-${i + 1}`),
      preferLandscape: true,
      state: imgState,
    });
    if (img) {
      ch.imageFile = `assets/${img.fileName}`;
      console.log(`   🖼️ Chương [${i + 1}/${chapters.length}]: ${img.source} -> ${ch.imageFile} (${img.kb} KB)`);
    }
    await sleep(250);
  }

  const outData = {
    channel: opts.channel,
    date: opts.date,
    date_display: dateVN,
    episode: episodeNumber,
    dossier_id: dossier.id,
    dossier,
    ...generated,
  };

  const outPath = path.join(dayDir, 'legal-deep.json');
  fs.writeFileSync(outPath, JSON.stringify(outData, null, 2), 'utf8');

  const totalBcWords = [
    outData.deep_broadcast?.intro_narration || '',
    ...chapters.map((c) => c.narration || ''),
    outData.deep_broadcast?.outro_narration || '',
  ]
    .join(' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;

  console.log(`✅ Đã tạo hồ sơ phân tích chuyên sâu: ${outPath}`);
  console.log(`   - Nhãn luật  : ${outData.law_badge}`);
  console.log(`   - Reels 9:16 : ${reelScenes.length} cảnh`);
  console.log(`   - Video 16:9 : ${chapters.length} chương (~${totalBcWords} từ, dự kiến ~${(totalBcWords / 185).toFixed(1)} phút)`);
}

main().catch((err) => {
  console.error('❌ Lỗi tạo Phân tích Pháp lý Chuyên sâu:', err.message);
  process.exit(1);
});
