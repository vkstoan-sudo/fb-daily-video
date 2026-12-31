/**
 * Tạo trọn bộ Chuyên Đề Hướng Dẫn AI Thực Chiến Cầm Tay Chỉ Việc 2026 (19:00 VN hằng ngày):
 *  1. Chọn 1 giáo trình AI thực chiến chưa đăng từ `config/ai-tutorials-2026.json`
 *     (Excel/VBA, NotebookLM, Gamma Slide, Prompt 4 lớp, Ảnh sản phẩm Studio 0đ, Napkin Infographic, Luyện tiếng Anh, Gemini Canvas...)
 *  2. Gọi Gemini API biên tập trọn bộ 3 sản phẩm chi tiết & thực tiễn:
 *     - Poster Cheat-Sheet Công Cụ & Prompt (`1080x1080`)
 *     - Reels Thực Chiến 8 cảnh đổi màu từng bước (`9:16`, ~90-100s)
 *     - Video Thực Hành AI Chi Tiết 6 Chương (`16:9`, ~6-8 phút, ~1.300-1.600 từ cầm tay chỉ việc từng nút bấm + phân tích Prompt + sửa lỗi sai)
 *  3. Tự động tải video chuyển động thật HD (Pixabay) & 6 ảnh riêng biệt đúng ngữ cảnh (Openverse/Wikimedia, 0% Picsum!)
 *
 * Cách dùng:
 *  node scripts/generate-ai-deep.mjs --date 2026-12-28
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
  const opts = { channel: 'meo-ai', date: getTodayVN(), tutorialId: '' };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--channel' && argv[i + 1]) opts.channel = argv[++i];
    else if (argv[i] === '--date' && argv[i + 1]) opts.date = argv[++i];
    else if (argv[i] === '--tutorial' && argv[i + 1]) opts.tutorialId = argv[++i];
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
    'gemini-flash-latest',
    'gemini-flash-lite-latest',
    'gemini-3.5-flash-lite',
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
            generationConfig: { responseMimeType: 'application/json', temperature: 0.72 },
          }),
        });
        const data = await res.json();
        const raw = data.candidates?.[0]?.content?.parts?.[0]?.text;
        if (res.ok && !data.error && raw) {
          console.log(`  [Gemini AIDeep] Dùng model: ${model}`);
          return parseModelJson(raw);
        }
        lastErr = `Model ${model}: HTTP ${res.status}`;
      } catch (err) {
        lastErr = `Model ${model}: ${err.message}`;
      }
    }
  }
  throw new Error(`Gemini AIDeep API lỗi: ${lastErr}`);
}

function pickNextTutorial(posts, forcedId = '') {
  const bankPath = path.join(ROOT_DIR, 'config', 'ai-tutorials-2026.json');
  const bank = JSON.parse(fs.readFileSync(bankPath, 'utf8'));
  const tutorials = Array.isArray(bank.tutorials) ? bank.tutorials : [];
  if (tutorials.length === 0) throw new Error('Thiếu giáo trình trong config/ai-tutorials-2026.json');

  if (forcedId) {
    const found = tutorials.find((t) => t.id === forcedId);
    if (found) return found;
  }

  const usedIds = new Set(posts.map((p) => String(p.tutorial_id || '').trim()).filter(Boolean));
  const usedTopics = posts.map((p) => String(p.topic || '').toLowerCase());
  const unused = tutorials.filter((t) => {
    if (usedIds.has(t.id)) return false;
    const key = String(t.headline || '').toLowerCase().slice(0, 26);
    return !usedTopics.some((u) => key && u.includes(key));
  });

  if (unused.length > 0) return unused[0];
  return tutorials[posts.length % tutorials.length];
}

function buildDeepAiPrompt({ dateVN, episodeNumber, tutorial, contentConfig }) {
  const epTag = `#${String(episodeNumber).padStart(2, '0')}`;
  const hashtags = (contentConfig.default_hashtags || []).join(' ');

  return `Bạn là chuyên gia đào tạo ứng dụng AI thực chiến cầm tay chỉ việc hàng đầu Việt Nam (phong cách chi tiết, thực tế, dễ hiểu với người đi làm & chủ shop Việt Nam — KHÔNG bao giờ nói lý thuyết sáo rỗng!).

GIÁO TRÌNH AI THỰC CHIẾN HÔM NAY (${dateVN} — TẬP ${epTag}):
- Nhóm kỹ năng: ${tutorial.category}
- Chủ đề trọng tâm: ${tutorial.headline}
- Công cụ thật 2026: ${tutorial.tools}
- Nỗi đau làm thủ công: ${tutorial.pain_point}
- Quy trình bấm từng bước cụ thể: ${(tutorial.steps || []).join(' || ')}
- Câu lệnh Prompt mẫu nguyên văn: ${tutorial.prompt_template}
- Lỗi sai 90% người mới hay mắc: ${(tutorial.common_mistakes || []).join(' || ')}
- Kết quả Trước vs Sau: ${tutorial.before_after}

QUY TẮC BẮT BUỘC:
1. HƯỚNG DẪN THẬT CHI TIẾT & THỰC TIỄN:
   - Nêu rõ tên website/ứng dụng, từng thao tác bấm nút cụ thể, ví dụ tình huống đời thực tại văn phòng hoặc shop Việt Nam (kế toán, sale, marketing, chủ shop Shopee, sinh viên...).
   - Giải thích cặn kẽ TẠI SAO từng dòng trong câu lệnh Prompt mẫu lại quan trọng, cách thay ngoặc vuông [...] bằng dữ liệu thật của chính người xem, và cách tinh chỉnh vòng 2 nếu AI trả lời chưa ưng!
2. ĐỘ DÀI CHUYÊN SÂU:
   - Bản Video Thực Hành 16:9 PHẢI dài **~6 đến 8 phút** (tổng khoảng **1.300–1.550 từ tiếng Việt** chia đều qua **6 chương**, mỗi chương **185–230 từ** chi tiết, mạch lạc + mở đầu 85–110 từ + kết bài 85–105 từ).
   - Bản Reels 9:16 đi kèm PHẢI súc tích cực cuốn đúng **5 cảnh (~38-46 giây, mỗi cảnh 19-25 từ)** để cắn đề xuất Reels/Shorts tối đa và kéo người xem sang bản dài 7 phút!
3. BẮT BUỘC 100% TIẾNG VIỆT CÓ DẤU ĐẦY ĐỦ trong mọi trường tiếng Việt (trừ \`stock_keywords\` là 2-3 từ tiếng Anh đơn giản). KHÔNG dùng emoji trong \`tool_badge\`, \`short_headline\`, \`quick_steps\`, \`pro_tips\`, \`section_tag\`, \`key_fact\`, \`stage_label\`, \`headline\`, \`key_points\`.
4. TRONG \`first_comment\` VÀ \`description\` BẮT BUỘC CHÉP SẴN NGUYÊN VĂN PROMPT MẪU để người xem bấm Copy dán chạy ngay lập tức!

Trả về DUY NHẤT 1 JSON object hợp lệ (không bọc markdown):
{
  "tool_badge": "TÊN CÔNG CỤ NGẮN IN HOA (tối đa 7 từ, ví dụ: CHATGPT & GEMINI - EXCEL VBA THỰC CHIẾN)",
  "short_headline": "Tiêu đề ngắn đánh thẳng lợi ích in lên Poster & Thumbnail (tối đa 12 từ)",
  "tool_url_short": "Công cụ gọn (tối đa 10 từ, ví dụ: chatgpt.com / gemini.google.com - Miễn phí)",
  "cheat_poster": {
    "quick_steps": [
      "Bước 1 gọn sắc nét (tối đa 12 từ)",
      "Bước 2 gọn sắc nét (tối đa 12 từ)",
      "Bước 3 gọn sắc nét (tối đa 12 từ)"
    ],
    "pro_tips": [
      "Mẹo viết Prompt / tránh lỗi 1 (tối đa 12 từ)",
      "Mẹo viết Prompt / tránh lỗi 2 (tối đa 12 từ)",
      "Kết quả Trước vs Sau ấn tượng (tối đa 12 từ)"
    ],
    "poster_caption": "Caption đăng Poster Cheat-Sheet 1080x1080 trên Facebook (tóm tắt 3 bước + nhắc copy nguyên văn Prompt mẫu ở Bình luận đầu tiên + lưu ảnh về dùng dần + ${hashtags})"
  },
  "reel_guide": {
    "title": "Tiêu đề ngắn gây tò mò ngay từ chữ đầu có tên công cụ AI (KHÔNG ghi mã # hay tên kênh ở đầu, tối đa 14 từ)",
    "caption": "Caption đăng Facebook Reels (3 câu thực chiến + nhắc copy Prompt mẫu ở Bình luận đầu tiên + xem bản Thực Hành Chi Tiết 7 phút trên trang + ${hashtags})",
    "first_comment": "📋 COPY NGUYÊN VĂN PROMPT MẪU DÁN CHẠY NGAY:\\n\\"${tutorial.prompt_template.replace(/"/g, "'")}\\"\\n\\n🛠️ Công cụ: ${tutorial.tools.replace(/"/g, "'")}\\n👉 Gõ 1 nếu bạn làm văn phòng, gõ 2 nếu bạn bán hàng/kinh doanh để mình làm tiếp tập sát nghề nhé!",
    "scenes": [
      {
        "section_tag": "BÀI TOÁN THỰC TẾ",
        "key_fact": "Ý chốt / công thức Prompt tối đa 10 từ",
        "narration": "Lời hướng dẫn súc tích 19-25 từ tiếng Việt có dấu đầy đủ",
        "subtitle": "Phụ đề ngắn gọn tối đa 9 từ",
        "stock_keywords": "excel spreadsheet laptop office",
        "pace": "hook",
        "sfx": "pop"
      }
    ]
  },
  "deep_tutorial": {
    "youtube_title": "Tiêu đề SEO hấp dẫn ngay từ 40 ký tự đầu có tên công cụ AI & lợi ích thực tế (KHÔNG ghi mã # hay 'HƯỚNG DẪN AI THỰC CHIẾN:' ở đầu, 60-90 ký tự)",
    "fb_video_title": "Tiêu đề thực chiến rõ ràng cho bản thực hành 6 bước (KHÔNG ghi mã tập ở đầu)",
    "description": "Mô tả chuẩn SEO có mục lục 6 chương + tên công cụ + NGUYÊN VĂN PROMPT MẪU copy dùng ngay + lời kêu gọi Đăng ký kênh + ${hashtags}",
    "first_comment": "📋 COPY NGUYÊN VĂN PROMPT MẪU TRONG VIDEO:\\n\\"${tutorial.prompt_template.replace(/"/g, "'")}\\"\\n\\n👉 Bạn thử dán chạy ra kết quả thế nào? Comment bên dưới nếu cần mình chỉnh Prompt riêng theo ngành nghề của bạn nhé!",
    "tags": ["Mẹo AI Mỗi Ngày", "Hướng dẫn AI thực chiến", "Prompt mẫu", "AI văn phòng 2026", "Tự động hóa công việc"],
    "intro_narration": "Đoạn mở đầu dài 85-110 từ: đánh thẳng vào nỗi đau mất hàng giờ làm tay, bật mí kết quả sau khi làm theo hướng dẫn 6 phần hôm nay và nhắc sẵn nguyên văn Prompt mẫu đã ghim ở bình luận/mô tả",
    "chapters": [
      {
        "stage_label": "PHẦN 1/6: BÀI TOÁN THỰC TẾ & LÃNG PHÍ THỜI GIAN",
        "accent_theme": "crimson",
        "headline": "Tiêu đề ngắn sắc bén của phần (tối đa 12 từ)",
        "key_points": [
          "Ý thực hành trọng tâm 1 (tối đa 13 từ)",
          "Ý thực hành trọng tâm 2 (tối đa 13 từ)",
          "Ý thực hành trọng tâm 3 (tối đa 13 từ)"
        ],
        "narration": "Lời hướng dẫn cầm tay chỉ việc chi tiết 185-230 từ tiếng Việt (nêu rõ ví dụ thực tế, từng thao tác, cách xử lý tình huống cụ thể, câu văn mạch lạc dễ nghe)",
        "stock_keywords": "2-3 simple English tech office keywords",
        "pace": "normal",
        "sfx": "pop"
      }
    ],
    "outro_narration": "Đoạn kết thực tiễn 85-105 từ: tóm tắt công thức áp dụng trong 3 phút, nhắc người xem bấm xuống mô tả/bình luận copy ngay câu lệnh Prompt mẫu mang đi làm việc ngày mai, comment công việc muốn tự động hóa và bấm Đăng ký kênh đón tập AI Thực Chiến lúc 19 giờ mỗi tối!"
  }
}

Ràng buộc số lượng:
- \`reel_guide.scenes\` phải có ĐÚNG **5 cảnh** cực gọn (~42 giây) theo đúng trình tự: (1) BÀI TOÁN THỰC TẾ, (2) CÔNG CỤ AI MIỄN PHÍ, (3) CÂU LỆNH PROMPT VÀNG, (4) KẾT QUẢ TRƯỚC & SAU, (5) COPY PROMPT & LƯU NGAY.
- \`deep_tutorial.chapters\` phải có ĐÚNG **6 chương**:
  1. PHẦN 1/6: BÀI TOÁN THỰC TẾ & NỖI ĐAU LÀM TAY (\`accent_theme\`: "crimson")
  2. PHẦN 2/6: CÔNG CỤ AI 2026 & CÁCH VÀO MIỄN PHÍ (\`accent_theme\`: "cyan")
  3. PHẦN 3/6: CẦM TAY CHỈ VIỆC TỪNG BƯỚC THAO TÁC (\`accent_theme\`: "blue")
  4. PHẦN 4/6: GIẢI MÃ CÂU LỆNH PROMPT VÀNG (\`accent_theme\`: "amber")
  5. PHẦN 5/6: 3 LỖI SAI KINH ĐIỂN & CÁCH TINH CHỈNH (\`accent_theme\`: "purple")
  6. PHẦN 6/6: ỨNG DỤNG TĂNG THU NHẬP & COPY PROMPT (\`accent_theme\`: "emerald")`;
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

  const tutorial = pickNextTutorial(posts, opts.tutorialId);
  const [yy, mm, dd] = opts.date.split('-');
  const dateVN = `${dd}/${mm}/${yy}`;

  console.log(`🤖 [1/3] Giáo trình AI Thực Chiến Chuyên Sâu Tập #${episodeNumber} (${dateVN}):`);
  console.log(`   - Mã bài  : ${tutorial.id}`);
  console.log(`   - Chủ đề  : ${tutorial.headline}`);
  console.log(`   - Công cụ : ${tutorial.tools}`);

  console.log('🧠 [2/3] Đang gọi Gemini biên tập Cheat-Sheet + Reels 8 cảnh (~90s) + Thực Hành 6 chương (~6-8 phút)...');
  const prompt = buildDeepAiPrompt({ dateVN, episodeNumber, tutorial, contentConfig });
  const generated = await callGeminiJson(prompt, apiKey);

  const runKey = `meo-ai-chuyen-sau-${opts.date}`;
  const dayDir = path.join(ROOT_DIR, 'output', runKey);
  const imgDir = path.join(dayDir, 'assets');
  fs.mkdirSync(imgDir, { recursive: true });

  const imgState = {};
  const motionState = {};
  const fallbackKws = Array.isArray(tutorial.visual_keywords) && tutorial.visual_keywords.length > 0
    ? tutorial.visual_keywords
    : ['typing laptop office', 'data analytics screen', 'modern workspace computer', 'business meeting desk'];

  console.log('🎬 [3/3] Đang săn video chuyển động thật (Pixabay) & 6 ảnh riêng biệt đúng ngữ cảnh (0% Picsum)...');
  const reelScenes = Array.isArray(generated.reel_guide?.scenes) ? generated.reel_guide.scenes : [];
  for (let i = 0; i < reelScenes.length; i++) {
    const sc = reelScenes[i];
    const kw = sc.stock_keywords || fallbackKws[i % fallbackKws.length];
    const motion = await resolveStockMotionVideo({
      channelId: 'meo-ai',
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
      channelId: 'meo-ai',
      sceneIndex: i,
      stockKeywords: kw,
      imagePrompt: sc.key_fact || sc.subtitle || tutorial.headline,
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

  const chapters = Array.isArray(generated.deep_tutorial?.chapters) ? generated.deep_tutorial.chapters : [];
  for (let i = 0; i < chapters.length; i++) {
    const ch = chapters[i];
    const kw = ch.stock_keywords || fallbackKws[i % fallbackKws.length];
    const img = await resolveContextualImage({
      channelId: 'meo-ai',
      sceneIndex: i + 10,
      stockKeywords: kw,
      imagePrompt: ch.headline || tutorial.headline,
      destBasePath: path.join(imgDir, `chap-bg-${i + 1}`),
      preferLandscape: true,
      state: imgState,
    });
    if (img) {
      ch.imageFile = `assets/${img.fileName}`;
      console.log(`   🖼️ Phần [${i + 1}/${chapters.length}]: ${img.source} -> ${ch.imageFile} (${img.kb} KB)`);
    }
    await sleep(250);
  }

  const outData = {
    channel: opts.channel,
    date: opts.date,
    date_display: dateVN,
    episode: episodeNumber,
    tutorial_id: tutorial.id,
    tutorial,
    ...generated,
  };

  const outPath = path.join(dayDir, 'ai-deep.json');
  fs.writeFileSync(outPath, JSON.stringify(outData, null, 2), 'utf8');

  const totalWords = [
    outData.deep_tutorial?.intro_narration || '',
    ...chapters.map((c) => c.narration || ''),
    outData.deep_tutorial?.outro_narration || '',
  ]
    .join(' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;

  console.log(`✅ Đã tạo giáo trình AI chuyên sâu: ${outPath}`);
  console.log(`   - Công cụ    : ${outData.tool_badge}`);
  console.log(`   - Reels 9:16 : ${reelScenes.length} cảnh`);
  console.log(`   - Video 16:9 : ${chapters.length} chương (~${totalWords} từ, dự kiến ~${(totalWords / 190).toFixed(1)} phút)`);
}

main().catch((err) => {
  console.error('❌ Lỗi tạo Hướng Dẫn AI Chuyên Sâu:', err.message);
  process.exit(1);
});
