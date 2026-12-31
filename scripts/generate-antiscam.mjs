/**
 * Tạo trọn bộ nội dung điều tra & phòng chống lừa đảo hằng ngày (18:30 VN) gắn với VỤ ÁN CÓ THẬT:
 *  1. Quét vụ án lừa đảo có thật tại Việt Nam từ báo chí chính thống (VnExpress, Tuổi Trẻ, Dân Trí, Thanh Niên, Google News VN)
 *  2. Gọi Gemini API bóc tách thủ đoạn chuyên sâu, phân tích tâm lý tội phạm & quy tắc 3 KHÔNG - 3 PHẢI:
 *     - Poster Cảnh Báo Khẩn 1080x1080
 *     - Video Ngắn Cảnh Báo 9:16 (60-75s, 5 cảnh) cho Facebook Reels + YouTube Shorts
 *     - Bản Tin Điều Tra Chuyên Sâu 16:9 (5-8 phút, 5 chương) cho YouTube + Facebook Video dài
 *  3. Tự động tìm & tải ảnh thật 100% đúng ngữ cảnh từng cảnh/chương qua visual-engine.mjs (Openverse + Wikimedia, 0% Picsum!)
 *
 * Cách dùng:
 *  node scripts/generate-antiscam.mjs --date 2026-12-27
 */

import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { ROOT_DIR, getTodayVN, loadChannelConfig, resolveHistoryPath } from './channel-utils.mjs';
import { fetchRealScamCase } from './scam-data.mjs';
import { resolveContextualImage } from './visual-engine.mjs';

dotenv.config({ path: path.join(ROOT_DIR, '.env') });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseArgs(argv) {
  const opts = { channel: 'chong-lua-dao', date: getTodayVN() };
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
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
        apiKey
      )}`;
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(75000),
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: { responseMimeType: 'application/json', temperature: 0.72, thinkingConfig: { thinkingLevel: 'minimal' } },
          }),
        });
        const data = await res.json();
        const raw = data.candidates?.[0]?.content?.parts?.find((p) => p.text)?.text;
        if (res.ok && !data.error && raw) {
          console.log(`  [Gemini AntiScam] Dùng model: ${model}`);
          return parseModelJson(raw);
        }
        lastErr = `Model ${model}: HTTP ${res.status}`;
      } catch (err) {
        lastErr = `Model ${model}: ${err.message}`;
      }
    }
  }
  throw new Error(`Gemini AntiScam API lỗi: ${lastErr}`);
}

function buildAntiScamPrompt({ dateVN, realCase, contentConfig }) {
  return `Bạn là chuyên gia điều tra tội phạm công nghệ cao, nhà báo pháp luật và chuyên gia phân tích tâm lý phòng chống lừa đảo hàng đầu Việt Nam (phong cách đanh thép, sắc bén, nhân văn và dễ hiểu như chuyên mục Cảnh giác 24h / VTV24).

HỒ SƠ VỤ ÁN CÓ THẬT HÔM NAY (${dateVN}):
${realCase.real_facts}

QUY TẮC CỐT LÕI BẮT BUỘC:
1. Bám sát 100% sự thật từ hồ sơ vụ án bên trên (số tiền thiệt hại, thủ đoạn, bối cảnh, nguồn báo chí ${realCase.source_name}). TUYỆT ĐỐI KHÔNG bịa thêm tên riêng nạn nhân/cán bộ hay bịa số điều luật không chắc chắn — chỉ gọi nạn nhân theo vai trò chung (ví dụ "một người dân tại...", "nạn nhân") để tôn trọng quyền riêng tư.
2. Phân tích THỰC SỰ CHUYÊN SÂU — không nói chung chung! Phải bóc tách rành mạch:
   - Chuỗi 4 bước kịch bản giăng bẫy của kẻ gian (Mồi nhử -> Tạo lòng tin/Áp lực -> Cô lập & Ra đòn -> Xóa dấu vết / Bẫy lần 2).
   - Kỹ thuật ẩn sau thủ đoạn (ví dụ quyền Trợ năng APK, giả mạo tên miền, chim mồi Telegram, trạm BTS giả, thao túng màn hình, Deepfake...).
   - Tâm lý học tội phạm: vì sao người bình thường, thậm chí có học thức vẫn sập bẫy (hiệu ứng uy quyền, tâm lý hoảng loạn khẩn cấp, bẫy chi phí chìm muốn gỡ vốn).
   - Quy tắc vàng "3 KHÔNG - 3 PHẢI" cụ thể, dễ nhớ cho cả người lớn tuổi lẫn giới trẻ + cách xử lý trong 15 phút vàng nếu lỡ chuyển tiền (khóa thẻ/tài khoản, chụp sao kê, trình báo Công an phường/xã, báo cáo canhbao.ncsc.gov.vn — tuyệt đối KHÔNG tin "dịch vụ lấy lại tiền bị lừa" trên mạng!).
3. BẮT BUỘC 100% TIẾNG VIỆT CÓ DẤU ĐẦY ĐỦ trong TẤT CẢ các trường văn bản tiếng Việt (trừ trường stock_keywords phải viết bằng tiếng Anh NGẮN GỌN đúng 2-3 từ bám sát ĐÚNG bối cảnh thật của vụ án này — ví dụ "smartphone message", "credit card laptop", "police car", "real estate contract", "security padlock" để tìm đúng ảnh thật trên Openverse/Wikimedia). KHÔNG dùng emoji trong card_title, card_bullets, key_points, red_flags, golden_rules, headline! Lưu ý: "${realCase.source_name}" là TÊN TỜ BÁO/NGUỒN ĐƯA TIN, tuyệt đối không viết nhầm thành tên địa phương (ví dụ viết "Theo ${realCase.source_name}", KHÔNG viết "tại ${realCase.source_name}").
4. Văn phong mạch lạc, giàu nhịp điệu, dễ đọc thành tiếng tự nhiên (không markdown, không ký tự đặc biệt).

Trả về DUY NHẤT 1 JSON object hợp lệ:
{
  "tactic_badge": "TÊN THỦ ĐOẠN NGẮN IN HOA (tối đa 7 từ, ví dụ: GIẢ DANH CÔNG AN - CÀI APP GIẢ)",
  "case_short_headline": "Tiêu đề ngắn gây chú ý mạnh in trên Poster & Thumbnail (tối đa 12 từ, có con số/chi tiết đắt giá của vụ án)",
  "source_label": "Nguồn: ${realCase.source_name}",
  "warning_poster": {
    "red_flags": [
      "Dấu hiệu nhận diện 1 (ngắn gọn, tối đa 11 từ)",
      "Dấu hiệu nhận diện 2 (ngắn gọn, tối đa 11 từ)",
      "Dấu hiệu nhận diện 3 (ngắn gọn, tối đa 11 từ)"
    ],
    "golden_rules": [
      "Quy tắc phòng vệ 1 (ngắn gọn, tối đa 11 từ)",
      "Quy tắc phòng vệ 2 (ngắn gọn, tối đa 11 từ)",
      "Quy tắc phòng vệ 3 (ngắn gọn, tối đa 11 từ)"
    ],
    "poster_caption": "Caption cảnh báo khẩn đăng kèm Poster 1080x1080 trên Facebook (tóm tắt nhanh vụ án thật + 3 dấu hiệu + lời nhắn gửi người thân/cha mẹ cùng cảnh giác + hashtags ${(contentConfig.default_hashtags || []).join(' ')})"
  },
  "reel_alert": {
    "title": "CẢNH BÁO LỪA ĐẢO: Tiêu đề ngắn cực hút (tối đa 14 từ)",
    "caption": "Caption đăng Facebook Reels & YouTube Shorts (3-4 câu đắt giá + câu hỏi kéo bình luận + hashtags ${(contentConfig.default_hashtags || []).join(' ')})",
    "first_comment": "Bình luận đầu tiên tóm tắt 3 quy tắc vàng ngắn gọn + hỏi khán giả hoặc người thân đã từng gặp chiêu trò này chưa",
    "scenes": [
      {
        "scene_tag": "CẢNH BÁO KHẨN",
        "card_title": "Tiêu đề cảnh 1 cực ngắn (tối đa 7 từ)",
        "card_bullets": ["Ý ngắn 1 (tối đa 8 từ)", "Ý ngắn 2 (tối đa 8 từ)"],
        "narration": "TUYỆT ĐỐI CẤM mở đầu bằng 'Thưa quý vị' hay chào hỏi! Tung thẳng cú sốc có con số thiệt hại thật trong 3 giây đầu + gài 1 câu mở vòng lặp (ví dụ: '...nhưng cái bẫy ở bước 3 mới là thứ rút sạch tiền chỉ sau 30 giây!') (22-30 từ)",
        "stock_keywords": "smartphone warning dark",
        "sfx": "stinger",
        "pace": "hook"
      },
      {
        "scene_tag": "VỤ ÁN CÓ THẬT",
        "card_title": "Diễn biến mồi nhử ban đầu",
        "card_bullets": ["Ý ngắn 1 (tối đa 8 từ)", "Ý ngắn 2 (tối đa 8 từ)"],
        "narration": "Kể nhanh bối cảnh vụ án thật & cách kẻ gian tiếp cận nạn nhân (26-36 từ)",
        "stock_keywords": "worried person phone call night",
        "sfx": "whoosh",
        "pace": "tense"
      },
      {
        "scene_tag": "BÓC TÁCH THỦ ĐOẠN",
        "card_title": "Cái bẫy tinh vi phía sau",
        "card_bullets": ["Ý ngắn 1 (tối đa 8 từ)", "Ý ngắn 2 (tối đa 8 từ)"],
        "narration": "Chỉ thẳng bước kỹ thuật/lời dụ chí mạng khiến tài khoản bị rút sạch (28-38 từ)",
        "stock_keywords": "hacker laptop phishing code dark",
        "sfx": "pop",
        "pace": "emphatic"
      },
      {
        "scene_tag": "BẪY TÂM LÝ",
        "card_title": "Vì sao người tỉnh vẫn dính?",
        "card_bullets": ["Ý ngắn 1 (tối đa 8 từ)", "Ý ngắn 2 (tối đa 8 từ)"],
        "narration": "Bóc trần đòn tâm lý hoảng loạn/tham gỡ vốn kẻ gian đánh vào nạn nhân (25-35 từ)",
        "stock_keywords": "stressed person head hands desk",
        "sfx": "heartbeat",
        "pace": "tense"
      },
      {
        "scene_tag": "3 QUY TẮC VÀNG",
        "card_title": "Cách tự bảo vệ ngay hôm nay",
        "card_bullets": ["Ý ngắn 1 (tối đa 8 từ)", "Ý ngắn 2 (tối đa 8 từ)"],
        "narration": "Chốt quy tắc phòng vệ dễ nhớ + kêu gọi bấm Thích, Chia sẻ cho cha mẹ người thân và theo dõi kênh lúc 18 giờ 30 (28-36 từ)",
        "stock_keywords": "digital security shield padlock smartphone",
        "sfx": "ding",
        "pace": "emphatic"
      }
    ]
  },
  "full_investigation": {
    "title": "BÓC TÁCH LỪA ĐẢO: Tiêu đề điều tra chuyên sâu giàu từ khóa YouTube (dưới 92 ký tự)",
    "description": "Mô tả chi tiết chuẩn SEO YouTube & Facebook Video dài (tóm tắt vụ án có thật + các phần phân tích + 3 KHÔNG 3 PHẢI + hướng dẫn báo án 113 & canhbao.ncsc.gov.vn + nguồn báo chí + hashtags)",
    "first_comment": "Câu hỏi kéo bình luận sâu dưới video dài: mời mọi người chia sẻ chiêu trò lừa đảo họ từng gặp để cộng đồng cùng cảnh giác",
    "intro_narration": "TUYỆT ĐỐI KHÔNG mở đầu sáo rỗng bằng 'Kính chào quý vị...'. Vào thẳng khoảnh khắc kịch tính nhất của vụ án có thật (con số thiệt hại + tình huống bất ngờ) để giữ chân trong 15 giây đầu, rồi cài Open Loop hẹn bóc trần đòn tâm lý ở Phần 4 & quy tắc cứu tiền 15 phút vàng ở Phần 5 (75-95 từ)",
    "chapters": [
      {
        "chapter_index": 0,
        "stage_label": "PHẦN 1 | HỒ SƠ VỤ ÁN CÓ THẬT",
        "headline": "Tiêu đề ngắn chương 1 (tối đa 9 từ)",
        "key_points": [
          "Ý phân tích 1 (tối đa 12 từ)",
          "Ý phân tích 2 (tối đa 12 từ)",
          "Ý phân tích 3 (tối đa 12 từ)"
        ],
        "stock_keywords": "police investigation desk case file dark",
        "sfx": "stinger",
        "pace": "tense",
        "narration": "Trình bày đầy đủ, khách quan diễn biến vụ án có thật từ nguồn báo chí ${realCase.source_name}: bối cảnh, cách kẻ gian mở màn và thiệt hại thực tế (180-220 từ)"
      },
      {
        "chapter_index": 1,
        "stage_label": "PHẦN 2 | BÓC TÁCH KỊCH BẢN 4 BƯỚC",
        "headline": "Tiêu đề ngắn chương 2 (tối đa 9 từ)",
        "key_points": [
          "Bước 1-2: Mồi nhử & dựng vỏ bọc uy tín",
          "Bước 3: Cô lập & đẩy nạn nhân vào thế gấp",
          "Bước 4: Rút tiền & xóa dấu vết"
        ],
        "stock_keywords": "person typing smartphone scam message night",
        "sfx": "whoosh",
        "pace": "emphatic",
        "narration": "Mổ xẻ chi tiết từng bước trong kịch bản giăng bẫy: từ việc thu thập dữ liệu cá nhân, tạo niềm tin giả, gài chim mồi cho tới cú chốt hạ lấy tiền (190-230 từ)"
      },
      {
        "chapter_index": 2,
        "stage_label": "PHẦN 3 | KỸ THUẬT & LỖ HỔNG BỊ KHAI THÁC",
        "headline": "Tiêu đề ngắn chương 3 (tối đa 9 từ)",
        "key_points": [
          "Lỗ hổng kỹ thuật 1 (tối đa 12 từ)",
          "Lỗ hổng kỹ thuật 2 (tối đa 12 từ)",
          "Lỗ hổng kỹ thuật 3 (tối đa 12 từ)"
        ],
        "stock_keywords": "cybersecurity computer screen code alert",
        "sfx": "pop",
        "pace": "normal",
        "narration": "Giải thích dễ hiểu nhưng chuyên sâu cơ chế công nghệ mà nhóm lừa đảo dùng trong vụ việc này để chiếm quyền điện thoại, đánh cắp OTP, giả mạo giao diện hoặc luân chuyển dòng tiền (185-225 từ)"
      },
      {
        "chapter_index": 3,
        "stage_label": "PHẦN 4 | PHÂN TÍCH TÂM LÝ TỘI PHẠM",
        "headline": "Tiêu đề ngắn chương 4 (tối đa 9 từ)",
        "key_points": [
          "Đòn tâm lý 1 (tối đa 12 từ)",
          "Đòn tâm lý 2 (tối đa 12 từ)",
          "Đòn tâm lý 3 (tối đa 12 từ)"
        ],
        "stock_keywords": "worried person thinking dark room",
        "sfx": "heartbeat",
        "pace": "tense",
        "narration": "Phân tích sâu tâm lý học hành vi: vì sao người cẩn thận, tri thức cao vẫn bị thao túng (hiệu ứng uy quyền, áp lực thời gian cắt đứt tư duy phản biện, bẫy chi phí chìm sợ mất vốn) (185-225 từ)"
      },
      {
        "chapter_index": 4,
        "stage_label": "PHẦN 5 | QUY TẮC 3 KHÔNG - 3 PHẢI & XỬ LÝ KHẨN",
        "headline": "Tiêu đề ngắn chương 5 (tối đa 9 từ)",
        "key_points": [
          "3 KHÔNG tuyệt đối khi gặp tình huống lạ",
          "3 PHẢI để xác minh trong 30 giây",
          "Xử lý 15 phút vàng nếu lỡ chuyển tiền"
        ],
        "stock_keywords": "bank security protection lock shield",
        "sfx": "ding",
        "pace": "emphatic",
        "narration": "Hướng dẫn thực chiến quy tắc 3 KHÔNG - 3 PHẢI dễ áp dụng cho cả người lớn tuổi, kèm quy trình 4 việc cần làm ngay trong 15 phút vàng nếu lỡ chuyển tiền và cảnh báo mạnh bẫy dịch vụ lấy lại tiền bị lừa đảo trên mạng (190-230 từ)"
      }
    ],
    "outro_narration": "Lời kết sâu sắc và ấm áp: nhắc khán giả gửi ngay video này vào nhóm Zalo gia đình để bố mẹ và người thân cùng phòng tránh, bấm Thích, Đăng ký Cảnh Giác Lừa Đảo 24/7 và hẹn gặp lại lúc 18 giờ 30 tối mai (55-75 từ)."
  }
}`;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const contentConfig = loadChannelConfig(opts.channel);
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) throw new Error('Thiếu GEMINI_API_KEY.');

  const runKey = `chong-lua-dao-${opts.date}`;
  const dayDir = path.join(ROOT_DIR, 'output', runKey);
  const assetsDir = path.join(dayDir, 'assets');
  fs.mkdirSync(assetsDir, { recursive: true });

  // Đọc lịch sử vụ án đã phân tích để chống trùng lặp
  const histPath = resolveHistoryPath(contentConfig);
  const hist = fs.existsSync(histPath) ? JSON.parse(fs.readFileSync(histPath, 'utf8')) : { posts: [] };
  const posts = Array.isArray(hist.posts) ? hist.posts : [];
  const recentTitles = posts.slice(-40).map((p) => p.case_title || p.title || '').filter(Boolean);
  const recentKeys = posts.slice(-40).map((p) => p.case_key || '').filter(Boolean);

  console.log(`🕵️ [1/3] Đang quét vụ án lừa đảo có thật tại Việt Nam (${opts.date})...`);
  const realCase = await fetchRealScamCase({ recentTitles, recentKeys });
  console.log(`  ✅ Đã chọn vụ án thật [${realCase.mode}]: ${realCase.title}`);
  console.log(`     Nguồn: ${realCase.source_name}`);

  console.log(`🧠 [2/3] Đang gọi AI bóc tách thủ đoạn & phân tích tâm lý chuyên sâu...`);
  const dateDisplay = opts.date.split('-').reverse().join('/');
  const aiPlan = await callGeminiJson(
    buildAntiScamPrompt({ dateVN: dateDisplay, realCase, contentConfig }),
    apiKey
  );

  // Tải ảnh thật 100% đúng ngữ cảnh qua visual-engine.mjs (Openverse + Wikimedia, 0% Picsum!)
  console.log(`🖼️ [3/3] Đang tìm ảnh thật 100% đúng ngữ cảnh cho Reels & 5 Chương điều tra...`);
  const imgState = {};

  const reelScenes = Array.isArray(aiPlan.reel_alert?.scenes) ? aiPlan.reel_alert.scenes : [];
  for (let i = 0; i < reelScenes.length; i++) {
    const sc = reelScenes[i];
    const res = await resolveContextualImage({
      channelId: opts.channel,
      sceneIndex: i,
      stockKeywords: sc.stock_keywords,
      imagePrompt: sc.card_title,
      destBasePath: path.join(assetsDir, `reel-s${i}`),
      preferLandscape: false,
      state: imgState,
    });
    sc.imageFile = res ? `assets/${res.fileName}` : '';
    console.log(`   [Reel ${i + 1}/${reelScenes.length}] ${res ? `${res.source} (${res.kb}KB)` : 'Studio fallback'}`);
  }

  const chapters = Array.isArray(aiPlan.full_investigation?.chapters) ? aiPlan.full_investigation.chapters : [];
  for (let i = 0; i < chapters.length; i++) {
    const ch = chapters[i];
    const res = await resolveContextualImage({
      channelId: opts.channel,
      sceneIndex: i + 10,
      stockKeywords: ch.stock_keywords,
      imagePrompt: ch.headline,
      destBasePath: path.join(assetsDir, `chap-${i}`),
      preferLandscape: true,
      state: imgState,
    });
    ch.imageFile = res ? `assets/${res.fileName}` : '';
    console.log(`   [Chương ${i + 1}/${chapters.length}] ${res ? `${res.source} (${res.kb}KB)` : 'Studio fallback'}`);
  }

  const caseData = {
    channel: opts.channel,
    page_name: contentConfig.page_name,
    date: opts.date,
    date_display: dateDisplay,
    run_key: runKey,
    real_case: realCase,
    tactic_badge: aiPlan.tactic_badge || 'CẢNH BÁO LỪA ĐẢO CÔNG NGHỆ CAO',
    case_short_headline: aiPlan.case_short_headline || realCase.title,
    source_label: aiPlan.source_label || `Nguồn: ${realCase.source_name}`,
    warning_poster: aiPlan.warning_poster || {},
    reel_alert: { ...(aiPlan.reel_alert || {}), scenes: reelScenes },
    full_investigation: { ...(aiPlan.full_investigation || {}), chapters },
  };

  fs.writeFileSync(path.join(dayDir, 'case.json'), JSON.stringify(caseData, null, 2), 'utf8');
  console.log(`✅ Đã tạo hồ sơ & kịch bản Cảnh Giác Lừa Đảo: output/${runKey}/case.json!`);
}

main().catch((err) => {
  console.error('❌ Lỗi sinh nội dung Cảnh Giác Lừa Đảo:', err.message);
  process.exit(1);
});
