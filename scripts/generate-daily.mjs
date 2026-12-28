/**
 * Script chạy tự động trên Cloud (GitHub Actions) để:
 *  1. Đọc config/channels/<channel>.json và history riêng (tính số tập Series + tránh trùng chủ đề)
 *  2. Gọi Gemini API (hoặc OpenAI API) viết kịch bản Viral Reels 5 cảnh (~30s)
 *  3. Đảm bảo 100% (5/5 cảnh) đều có ảnh minh họa 9:16 sắc nét:
 *     - Ưu tiên 1: Gemini / OpenAI Image API (nếu khóa có quota tạo ảnh)
 *     - Ưu tiên 2: Pollinations AI (768x1344 tỷ lệ 9:16, có giãn nhịp + retry chống rate-limit)
 *     - Ưu tiên 3: Ảnh thật HD từ Wikimedia Commons theo từ khóa cảnh (stock_keywords)
 *     - Ưu tiên 4: Ảnh nghệ thuật HD 1080x1920 từ Picsum (tuyệt đối không để nền đen trơn chỉ có chữ)
 *  4. Lưu vào output/<channel>-<YYYY-MM-DD>-<slot>/script.json
 */

import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import {
  ROOT_DIR,
  getTodayVN,
  getDefaultSlotVN,
  loadChannelConfig,
  resolveRunKey,
  resolveHistoryPath,
} from './channel-utils.mjs';
import { resolveContextualImage } from './visual-engine.mjs';
import { resolveStockMotionVideo } from './video-stock-engine.mjs';

dotenv.config({ path: path.join(ROOT_DIR, '.env') });

function parseArgs(argv) {
  const opts = {
    channel: 'meo-ai',
    date: getTodayVN(),
    slot: getDefaultSlotVN(),
  };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--channel' && argv[i + 1]) opts.channel = argv[++i];
    else if (argv[i] === '--date' && argv[i + 1]) opts.date = argv[++i];
    else if (argv[i] === '--slot' && argv[i + 1]) opts.slot = argv[++i];
  }
  return opts;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Kiểm tra buffer có phải ảnh JPEG/PNG/WebP thật hợp lệ không (tránh lưu nhầm trang lỗi HTML)
function detectImageExt(buf) {
  if (!buf || buf.length < 10000) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp';
  }
  return null;
}

function pickLegalDossier2026(posts) {
  const dossierFile = path.join(ROOT_DIR, 'config', 'legal-topics-2026.json');
  if (!fs.existsSync(dossierFile)) return null;
  try {
    const bank = JSON.parse(fs.readFileSync(dossierFile, 'utf8'));
    const dossiers = Array.isArray(bank.dossiers) ? bank.dossiers : [];
    if (dossiers.length === 0) return null;
    const usedIds = new Set(posts.map((p) => String(p.dossier_id || '').trim()).filter(Boolean));
    const usedTopicsLower = posts.map((p) => String(p.topic || '').toLowerCase());
    const unused = dossiers.filter((d) => {
      if (usedIds.has(d.id)) return false;
      const headKey = String(d.headline || '').toLowerCase().slice(0, 32);
      return !usedTopicsLower.some((t) => headKey && t.includes(headKey));
    });
    const pool = unused.length > 0 ? unused : dossiers;
    return pool[posts.length % pool.length];
  } catch {
    return null;
  }
}

function pickTopVnCookingRecipe(posts, slot) {
  const recipeFile = path.join(ROOT_DIR, 'config', 'cooking-recipes-vn-top.json');
  if (!fs.existsSync(recipeFile)) return null;
  try {
    const bank = JSON.parse(fs.readFileSync(recipeFile, 'utf8'));
    const recipes = Array.isArray(bank.recipes) ? bank.recipes : [];
    if (recipes.length === 0) return null;
    const usedIds = new Set(posts.map((p) => String(p.recipe_id || '').trim()).filter(Boolean));
    const usedTopicsLower = posts.map((p) => String(p.topic || '').toLowerCase());
    const unused = recipes.filter((r) => {
      if (usedIds.has(r.id)) return false;
      const key = String(r.dish_name || '').toLowerCase().slice(0, 22);
      return !usedTopicsLower.some((t) => key && t.includes(key));
    });
    const pool = unused.length > 0 ? unused : recipes;
    const prefSlot = slot === 'evening' ? 'evening' : 'morning';
    const slotMatches = pool.filter((r) => r.slot_pref === prefSlot);
    if (slotMatches.length > 0) return slotMatches[0];
    return pool[posts.length % pool.length];
  } catch {
    return null;
  }
}

function pickAiTutorial2026(posts) {
  const tutFile = path.join(ROOT_DIR, 'config', 'ai-tutorials-2026.json');
  if (!fs.existsSync(tutFile)) return null;
  try {
    const bank = JSON.parse(fs.readFileSync(tutFile, 'utf8'));
    const tutorials = Array.isArray(bank.tutorials) ? bank.tutorials : [];
    if (tutorials.length === 0) return null;
    const usedIds = new Set(posts.map((p) => String(p.tutorial_id || '').trim()).filter(Boolean));
    const usedTopicsLower = posts.map((p) => String(p.topic || '').toLowerCase());
    const unused = tutorials.filter((t) => {
      if (usedIds.has(t.id)) return false;
      const key = String(t.headline || '').toLowerCase().slice(0, 26);
      return !usedTopicsLower.some((u) => key && u.includes(key));
    });
    const pool = unused.length > 0 ? unused : tutorials;
    return pool[posts.length % pool.length];
  } catch {
    return null;
  }
}

function pickVf3Topic2026(posts) {
  const file = path.join(ROOT_DIR, 'config', 'vf3-topics-2026.json');
  if (!fs.existsSync(file)) return null;
  try {
    const bank = JSON.parse(fs.readFileSync(file, 'utf8'));
    const topics = Array.isArray(bank.topics) ? bank.topics : [];
    if (topics.length === 0) return null;
    const usedIds = new Set(posts.map((p) => String(p.vf3_topic_id || '').trim()).filter(Boolean));
    const usedTopics = posts.map((p) => String(p.topic || '').toLowerCase());
    const unused = topics.filter((t) => {
      if (usedIds.has(t.id)) return false;
      const key = String(t.headline || '').toLowerCase().slice(0, 24);
      return !usedTopics.some((u) => key && u.includes(key));
    });
    const pool = unused.length > 0 ? unused : topics;
    return pool[0];
  } catch {
    return null;
  }
}

function pickBuddhistStoryVn(posts) {
  const file = path.join(ROOT_DIR, 'config', 'buddhist-stories-vn.json');
  if (!fs.existsSync(file)) return null;
  try {
    const bank = JSON.parse(fs.readFileSync(file, 'utf8'));
    const stories = Array.isArray(bank.stories) ? bank.stories : [];
    if (stories.length === 0) return null;
    const usedIds = new Set(posts.map((p) => String(p.zen_story_id || '').trim()).filter(Boolean));
    const usedTopics = posts.map((p) => String(p.topic || '').toLowerCase());
    const unused = stories.filter((s) => {
      if (usedIds.has(s.id)) return false;
      const key = String(s.title || '').toLowerCase().slice(0, 24);
      return !usedTopics.some((u) => key && u.includes(key));
    });
    const pool = unused.length > 0 ? unused : stories;
    return pool[0];
  } catch {
    return null;
  }
}

function buildScriptPrompt({
  date,
  slot,
  episodeNumber,
  contentConfig,
  previousTopics,
  legalDossier = null,
  cookingRecipe = null,
  aiTutorial = null,
  vf3Topic = null,
  zenStory = null,
}) {
  const sceneCount = contentConfig.scene_count || 5;
  const seriesPrefix = contentConfig.series_prefix || 'MẸO AI';
  const epTag = `#${String(episodeNumber).padStart(2, '0')}`;
  const nextEpTag = `#${String(episodeNumber + 1).padStart(2, '0')}`;
  const nextSlotText = slot === 'morning' ? '19:30 tối nay' : '08:00 sáng mai';
  const hashtags = (contentConfig.default_hashtags || []).join(' ');
  const recentList =
    previousTopics.length > 0
      ? previousTopics.slice(-50).map((t, i) => `${i + 1}. ${t}`).join('\n')
      : '(Chưa có bài nào)';

  const extraRulesBlock = contentConfig.extra_rules
    ? `\nQUY TẮC RIÊNG ĐẶC THÙ CỦA KÊNH NÀY (ƯU TIÊN TUÂN THỦ):\n${contentConfig.extra_rules}\n`
    : '';

  if (legalDossier) {
    return `Bạn là luật sư tranh tụng, chuyên gia bình luận hình sự và nhà báo pháp luật sắc bén hàng đầu Việt Nam.
Hãy viết kịch bản **PHÂN TÍCH PHÁP LÝ CHUYÊN SÂU 8 CẢNH (~90-105 GIÂY)** cho kênh **${contentConfig.page_name}**, tập **${seriesPrefix} ${epTag}** (ngày ${date}, khung giờ 08:00 sáng):

HỒ SƠ PHÁP LÝ 2025-2026 ĐÃ KIỂM CHỨNG (BÁM SÁT 100%, TUYỆT ĐỐI KHÔNG BỊA THÊM SỐ ĐIỀU LUẬT NGOÀI HỒ SƠ):
- Nhóm chuyên đề: ${legalDossier.category}
- Chủ đề trọng tâm: ${legalDossier.headline}
- Căn cứ văn bản: ${legalDossier.law_ref}
- Mốc hiệu lực: ${legalDossier.effective_note}
- Nội dung cốt lõi: ${legalDossier.core_facts}
- So sánh Luật cũ vs Luật mới: ${legalDossier.old_vs_new}
- Luồng tranh luận 1: ${legalDossier.debate_side_a}
- Luồng tranh luận 2: ${legalDossier.debate_side_b}
- Lời khuyên tự bảo vệ: ${(legalDossier.protection_tips || []).join(' | ')}
${extraRulesBlock}
YÊU CẦU ĐỘ DÀI & CHIỀU SÂU CHỐNG ĐƠN ĐIỆU:
- PHẢI viết ĐÚNG **${sceneCount} cảnh** nối tiếp chặt chẽ như một phiên phân tích pháp lý kịch tính (tổng ~230-280 từ tiếng Việt, đọc ra khoảng **90-105 giây** — KHÔNG ĐƯỢC VIẾT CỤT LỦN 30 GIÂY!).
- Mỗi cảnh có độ dài **26-38 từ tiếng Việt** sắc sảo, giàu lập luận, có ví dụ đời thực cụ thể, ngắt dấu phẩy/chấm tự nhiên để giọng nam đọc đĩnh đạc, truyền cảm.
- Cấu trúc 8 cảnh BẮT BUỘC:
  * Cảnh 1 (\`section_tag\`: "TÌNH HUỐNG GÂY SỐC"): Hook 3 giây cực mạnh đặt thẳng vào tình huống/câu hỏi đắt giá + mở vòng lặp (KHÔNG chào hỏi!).
  * Cảnh 2 (\`section_tag\`: "LUẬT CŨ VS THỰC TẾ"): Chỉ ra lỗ hổng hoặc hiểu nhầm phổ biến mà rất nhiều người đang mắc phải.
  * Cảnh 3 (\`section_tag\`: "ĐIỂM MỚI LUẬT 2026"): Nêu chính xác căn cứ văn bản & quy định mới từ hồ sơ trên.
  * Cảnh 4 (\`section_tag\`: "RANH GIỚI DÍNH ÁN"): Bóc tách rõ hành vi nào bị khởi tố/xử nặng, điều kiện cấu thành là gì.
  * Cảnh 5 (\`section_tag\`: "CHẾ TÀI & HỆ LỤY"): Khung hình phạt, mức phạt hoặc hậu quả pháp lý thực tế đáng gờm.
  * Cảnh 6 (\`section_tag\`: "GÓC NHÌN ỦNG HỘ"): Lập luận thuyết phục của phe đồng tình với quy định mới.
  * Cảnh 7 (\`section_tag\`: "GÓC NHÌN PHẢN BIỆN"): Lập luận đối trọng sắc bén của phe còn băn khoăn trong thực tiễn.
  * Cảnh 8 (\`section_tag\`: "TỰ BẢO VỆ & TRANH LUẬN"): 1-2 lời khuyên hành động thiết thực + câu hỏi chọn phe 1 hay 2 + câu kết giọng đọc: "Bấm Theo dõi kênh ngay để 19 giờ 30 tối nay đón xem bản Phân tích chuyên sâu dài hơn cực cuốn nhé!".
- Mỗi cảnh BẮT BUỘC có:
  * \`section_tag\`: Nhãn mục IN HOA ngắn gọn (3-5 từ tiếng Việt CÓ DẤU ĐẦY ĐỦ, KHÔNG emoji).
  * \`key_fact\`: 1 câu chốt ý pháp lý đắt giá hiển thị nổi trên màn hình (tối đa 12 từ tiếng Việt CÓ DẤU ĐẦY ĐỦ, KHÔNG emoji).
  * \`stock_keywords\`: 2-3 từ khóa tiếng Anh CỤ THỂ bám sát bối cảnh từng cảnh (gợi ý: ${(legalDossier.visual_keywords || []).join(', ')}) để tải video/ảnh thật đa dạng, không lặp hình.
  * \`pace\`: luân phiên "hook" / "emphatic" / "normal" / "calm" cho có tiết tấu.
  * \`sfx\`: luân phiên "gavel" (cảnh 1, 3, 5), "whoosh" (chuyển cảnh), "pop" (cảnh tranh luận), "ding" (cảnh chốt 8).

Trả về DUY NHẤT 1 JSON object hợp lệ (không bọc markdown):
{
  "topic": "${legalDossier.headline.replace(/"/g, "'")}",
  "title": "${seriesPrefix} ${epTag}: Tiêu đề ngắn cực hút có tên tội/điều luật",
  "badge_title": "${seriesPrefix} ${epTag}",
  "caption": "Caption phân tích sâu 4-5 câu tiếng Việt có căn cứ văn bản, câu hỏi tranh luận chọn 1 hay 2, nhắc đón xem bản dài 19:30 tối nay, dòng lưu ý tham khảo pháp luật và hashtags ${hashtags}",
  "first_comment": "Câu hỏi tranh luận sắc bén dạng chọn 1 (Ủng hộ) hoặc 2 (Cần điều chỉnh) gắn đúng vấn đề trong tập này (2 câu tiếng Việt)",
  "cta_banner": "CHỌN PHE 1 HAY 2? BÌNH LUẬN NGAY!",
  "threads_post": "Bài đăng tranh luận pháp lý ngắn gọn chuẩn Threads (tối đa 360 ký tự, nêu 2 phe đối lập và đặt câu hỏi mở)",
  "scenes": [
    {
      "section_tag": "TÌNH HUỐNG GÂY SỐC",
      "key_fact": "Tóm tắt ý pháp lý nổi bật tối đa 12 từ",
      "narration": "Lời đọc phân tích sâu 26-38 từ tiếng Việt có dấu đầy đủ",
      "subtitle": "Phụ đề ngắn gọn tối đa 10 từ",
      "image_prompt": "Cinematic editorial courtroom or modern Vietnam legal scene, vertical 9:16, no text",
      "stock_keywords": "courtroom gavel law",
      "pace": "hook",
      "pause_after": 0.22,
      "sfx": "gavel"
    }
  ]
}
Mảng "scenes" phải có ĐÚNG ${sceneCount} phần tử.`;
  }

  if (cookingRecipe) {
    const nextCookSlotText = slot === 'morning' ? '17 giờ 30 chiều nay' : '11 giờ trưa mai';
    return `Bạn là đạo diễn ẩm thực & nhà sáng tạo video nấu ăn triệu view hàng đầu Việt Nam (học hỏi phong cách thành công nhất của Bếp Nhà Giang, Feedy, Cooky, Ẩm Thực Mẹ Làm trên Facebook Reels, Instagram Reels & YouTube Shorts).
Hãy viết kịch bản **VIDEO NẤU ĂN HẤP DẪN 7 CẢNH (~60-72 GIÂY)** cho kênh **${contentConfig.page_name}**, tập **${seriesPrefix} ${epTag}** (ngày ${date}, khung giờ ${slot === 'morning' ? '11:00 trưa' : '17:30 chiều đi chợ'}):

CÔNG THỨC MÓN VIỆT TRIỆU VIEW ĐÃ TUYỂN CHỌN HÔM NAY:
- Nhóm món: ${cookingRecipe.group}
- Tên món: ${cookingRecipe.dish_name}
- Chi phí & thời gian: ${cookingRecipe.budget_time}
- Góc Hook gây thèm: ${cookingRecipe.hook_angle}
- Nguyên liệu chợ Việt Nam: ${cookingRecipe.ingredients}
- Bí quyết sơ chế của đầu bếp: ${cookingRecipe.chef_secret}
- TỶ LỆ SỐT VÀNG (QUAN TRỌNG NHẤT ĐỂ NGƯỜI XEM BẤM LƯU): ${cookingRecipe.golden_ratio}
- Kỹ thuật chỉnh lửa & hoàn thiện: ${cookingRecipe.cooking_technique}
- Câu hỏi kéo bình luận: ${cookingRecipe.debate_question}
${extraRulesBlock}
CÔNG THỨC TRIỆU VIEW BẮT BUỘC (HỌC TỪ TOP VIDEO NẤU ĂN VIỆT NAM):
- PHẢI viết ĐÚNG **7 cảnh** nhịp nhanh, cuốn hút, tổng ~175-215 từ tiếng Việt (~60-72 giây), mỗi cảnh **22-32 từ** tả hương vị sống động nghe là chảy nước miếng!
- Cấu trúc 7 cảnh BẮT BUỘC:
  * Cảnh 1 (\`section_tag\`: "THÀNH PHẨM GÂY THÈM", \`sfx\`: "sizzle"): TUYỆT ĐỐI KHÔNG chào hỏi, KHÔNG mở bằng cảnh rửa rau! Quăng thẳng độ ngon khó cưỡng + nỗi đau nấu ăn hay gặp + gài vòng lặp mở ("Bước số 4 mới là bí quyết vét sạch nồi cơm!").
  * Cảnh 2 (\`section_tag\`: "NGUYÊN LIỆU CHỢ", \`sfx\`: "chop"): Liệt kê nhanh nguyên liệu bình dân chợ Việt Nam + nhấn chi phí/thời gian (${cookingRecipe.budget_time}).
  * Cảnh 3 (\`section_tag\`: "MẸO SƠ CHẾ ĐẦU BẾP", \`sfx\`: "pop"): Bật mí rõ ràng bí quyết sơ chế (${cookingRecipe.chef_secret}) để món thơm, giòn hoặc mềm tan hơn hẳn cách làm thông thường.
  * Cảnh 4 (\`section_tag\`: "TỶ LỆ SỐT VÀNG", \`sfx\`: "pop", \`pace\`: "emphatic"): Đọc chậm rõ từng thìa gia vị (${cookingRecipe.golden_ratio}) và đưa công thức rút gọn cực dễ chụp màn hình vào \`key_fact\` để người xem bấm LƯU video!
  * Cảnh 5 (\`section_tag\`: "KỸ THUẬT CHỈNH LỬA", \`sfx\`: "sizzle"): Hướng dẫn kỹ thuật đảo chảo / nướng / kho lửa chuẩn (${cookingRecipe.cooking_technique}) để sốt keo bóng, thơm nức.
  * Cảnh 6 (\`section_tag\`: "ĂN CÙNG CƠM NÓNG", \`sfx\`: "whoosh"): Tả khoảnh khắc thành phẩm vàng óng bốc khói, rưới sốt đậm đà lên bát cơm trắng nóng hổi nghe là đói bụng ngay!
  * Cảnh 7 (\`section_tag\`: "LƯU CÔNG THỨC NGAY", \`sfx\`: "ding"): Đặt câu hỏi tương tác (${cookingRecipe.debate_question}) + câu kết giọng đọc: "Bấm Lưu công thức và Theo dõi Bếp ngay để ${nextCookSlotText} đón xem thực đơn tập ${seriesPrefix} ${nextEpTag} siêu hao cơm nhé!".
- Mỗi cảnh BẮT BUỘC có:
  * \`section_tag\`: Nhãn giai đoạn nấu ăn IN HOA (3-4 từ tiếng Việt CÓ DẤU, KHÔNG emoji).
  * \`key_fact\`: Dòng chốt ngắn gọn hiển thị nổi bật trên màn hình (tối đa 12 từ tiếng Việt CÓ DẤU, KHÔNG emoji — riêng Cảnh 4 PHẢI ghi rõ tỷ lệ sốt rút gọn!).
  * \`stock_keywords\`: 2-3 từ khóa tiếng Anh CỤ THỂ sát từng thao tác bếp (ưu tiên lấy từ danh sách: ${(cookingRecipe.visual_keywords || []).join(', ')}) để tải đúng clip quay nấu ăn thật HD trên Pixabay!

Trả về DUY NHẤT 1 JSON object hợp lệ (không bọc markdown):
{
  "topic": "${cookingRecipe.dish_name.replace(/"/g, "'")} (${cookingRecipe.group})",
  "title": "${seriesPrefix} ${epTag}: ${cookingRecipe.dish_name.replace(/"/g, "'")}",
  "badge_title": "${seriesPrefix} ${epTag}",
  "caption": "Caption ấm áp ngon miệng 3-4 câu tiếng Việt có tóm tắt nhanh bí quyết + câu hỏi tương tác + kêu gọi Lưu công thức & Follow đón xem lúc 11:00 trưa & 17:30 chiều + hashtags ${hashtags}",
  "first_comment": "📝 CÔNG THỨC LƯU NHANH (${cookingRecipe.dish_name.replace(/"/g, "'")}):\\n• Tỷ lệ sốt vàng: ${cookingRecipe.golden_ratio.replace(/"/g, "'")}\\n• Mẹo đầu bếp: tóm tắt 1 câu gọn\\n👉 ${cookingRecipe.debate_question.replace(/"/g, "'")}",
  "cta_banner": "LƯU CÔNG THỨC NGAY | 11H & 17H30",
  "threads_post": "Bài chia sẻ công thức nấu ăn gọn gàng chuẩn Threads (tối đa 360 ký tự, nêu tỷ lệ sốt vàng + câu hỏi tương tác)",
  "scenes": [
    {
      "section_tag": "THÀNH PHẨM GÂY THÈM",
      "key_fact": "Tóm tắt công thức / mẹo nổi bật tối đa 12 từ",
      "narration": "Lời đọc ấm áp, rộn ràng, ngon miệng 22-32 từ tiếng Việt có dấu đầy đủ",
      "subtitle": "Phụ đề ngắn gọn tối đa 10 từ",
      "image_prompt": "Mouth-watering Vietnamese home-cooking scene, warm golden kitchen lighting, vertical 9:16, no text",
      "stock_keywords": "braised pork belly pot",
      "pace": "hook",
      "pause_after": 0.18,
      "sfx": "sizzle"
    }
  ]
}
Mảng "scenes" phải có ĐÚNG ${sceneCount} phần tử.`;
  }

  if (aiTutorial) {
    return `Bạn là chuyên gia đào tạo ứng dụng AI thực chiến cầm tay chỉ việc hàng đầu Việt Nam (phong cách chi tiết, thực tế, dễ áp dụng ngay lập tức như các kênh AI triệu view Việt Nam 2026).
Hãy viết kịch bản **HƯỚNG DẪN AI THỰC CHIẾN 8 CẢNH (~85-100 GIÂY)** cho kênh **${contentConfig.page_name}**, tập **${seriesPrefix} ${epTag}** (ngày ${date}, khung giờ 08:00 sáng):

GIÁO TRÌNH AI THỰC CHIẾN ĐÃ KIỂM CHỨNG HÔM NAY:
- Nhóm kỹ năng: ${aiTutorial.category}
- Chủ đề trọng tâm: ${aiTutorial.headline}
- Công cụ thật 2026: ${aiTutorial.tools}
- Nỗi đau làm thủ công: ${aiTutorial.pain_point}
- Quy trình bấm từng bước cụ thể: ${(aiTutorial.steps || []).join(' | ')}
- CÂU LỆNH PROMPT MẪU CHUẨN: ${aiTutorial.prompt_template}
- 2 Lỗi sai 90% người mới hay mắc: ${(aiTutorial.common_mistakes || []).join(' | ')}
- Kết quả Trước vs Sau: ${aiTutorial.before_after}
${extraRulesBlock}
YÊU CẦU CHIỀU SÂU & THỰC TIỄN (TUYỆT ĐỐI KHÔNG NÓI CHUNG CHUNG 30 GIÂY):
- PHẢI viết ĐÚNG **8 cảnh** chi tiết, tổng ~225-270 từ tiếng Việt (~85-100 giây), mỗi cảnh **26-36 từ** chỉ rõ TÊN CÔNG CỤ, NÚT BẤM, CÁCH DÁN PROMPT và CÁCH SỬA LỖI để người xem làm theo được ngay!
- Cấu trúc 8 cảnh BẮT BUỘC:
  * Cảnh 1 (\`section_tag\`: "BÀI TOÁN THỰC TẾ", \`sfx\`: "pop"): Hook 3 giây đập thẳng vào nỗi đau tốn hàng giờ làm tay + kết quả làm xong trong 2-3 phút (KHÔNG chào hỏi!).
  * Cảnh 2 (\`section_tag\`: "CÔNG CỤ AI MIỄN PHÍ", \`sfx\`: "whoosh"): Nêu chính xác tên công cụ/trang web miễn phí 2026 & ưu điểm vượt trội nhất.
  * Cảnh 3 (\`section_tag\`: "BƯỚC 1: CHUẨN BỊ ĐẦU VÀO", \`sfx\`: "pop"): Hướng dẫn chuẩn bị file/ảnh/dữ liệu đầu vào đúng cách.
  * Cảnh 4 (\`section_tag\`: "BƯỚC 2: CÂU LỆNH PROMPT VÀNG", \`sfx\`: "pop", \`pace\`: "emphatic"): Đọc rõ cấu trúc câu lệnh Prompt mẫu (Vai trò + Bối cảnh + Đầu ra) và ghi công thức Prompt rút gọn lên \`key_fact\` để người xem bấm Pause & Lưu!
  * Cảnh 5 (\`section_tag\`: "BƯỚC 3: XUẤT KẾT QUẢ", \`sfx\`: "whoosh"): Chỉ rõ thao tác xuất file / tinh chỉnh vòng 2 cho hoàn chỉnh.
  * Cảnh 6 (\`section_tag\`: "2 LỖI SAI CẦN TRÁNH", \`sfx\`: "pop"): Chỉ thẳng 2 lỗi khiến AI trả lời ngô nghê & cách khắc phục.
  * Cảnh 7 (\`section_tag\`: "SO SÁNH TRƯỚC & SAU", \`sfx\`: "whoosh"): Nhấn mạnh lợi ích thực tế (tiết kiệm bao nhiêu giờ/tiền, tăng hiệu suất ra sao).
  * Cảnh 8 (\`section_tag\`: "COPY PROMPT & LƯU NGAY", \`sfx\`: "ding"): Nhắc người xem bấm vào Bình luận đầu tiên để COPY NGUYÊN VĂN PROMPT MẪU + hỏi công việc muốn làm tập sau + câu kết giọng đọc: "Bấm Lưu video và Theo dõi Mẹo AI Mỗi Ngày ngay để 19 giờ tối nay đón xem bản Thực Hành Chi Tiết dài cực cuốn nhé!".
- Mỗi cảnh BẮT BUỘC có \`section_tag\` (3-5 từ IN HOA CÓ DẤU, không emoji), \`key_fact\` (ý chốt màn hình tối đa 12 từ CÓ DẤU, không emoji), và \`stock_keywords\` tiếng Anh cụ thể (gợi ý: ${(aiTutorial.visual_keywords || []).join(', ')}).

Trả về DUY NHẤT 1 JSON object hợp lệ (không bọc markdown):
{
  "topic": "${aiTutorial.headline.replace(/"/g, "'")}",
  "title": "${seriesPrefix} ${epTag}: Tiêu đề hấp dẫn ngắn gọn có tên công cụ AI",
  "badge_title": "${seriesPrefix} ${epTag}",
  "caption": "Caption thực chiến 4-5 câu tiếng Việt tóm tắt lợi ích + công cụ dùng + nhắc kéo xuống Bình luận đầu tiên để Copy trọn bộ Prompt mẫu + đón xem bản Thực Hành AI chi tiết 19:00 tối nay + hashtags ${hashtags}",
  "first_comment": "📋 COPY NGUYÊN VĂN PROMPT MẪU DÁN CHẠY NGAY:\\n\\"${aiTutorial.prompt_template.replace(/"/g, "'")}\\"\\n\\n💡 Công cụ: ${aiTutorial.tools.replace(/"/g, "'")}\\n👉 Bạn muốn tập sau mình làm hướng dẫn chi tiết cho việc gì (Excel, Bán hàng, Làm Video hay Tiếng Anh)? Bình luận bên dưới nhé!",
  "cta_banner": "LƯU NGAY | COPY PROMPT Ở BÌNH LUẬN!",
  "threads_post": "Bài chia sẻ mẹo AI thực chiến chuẩn Threads (tối đa 360 ký tự, nêu rõ công cụ + 3 bước làm nhanh + câu hỏi tương tác)",
  "scenes": [
    {
      "section_tag": "BÀI TOÁN THỰC TẾ",
      "key_fact": "Tóm tắt thao tác / công thức Prompt tối đa 12 từ",
      "narration": "Lời hướng dẫn chi tiết 26-36 từ tiếng Việt có dấu đầy đủ",
      "subtitle": "Phụ đề ngắn gọn tối đa 10 từ",
      "image_prompt": "Modern crisp tech productivity workspace with laptop AI screen, vertical 9:16, no text",
      "stock_keywords": "excel spreadsheet laptop office",
      "pace": "hook",
      "pause_after": 0.20,
      "sfx": "pop"
    }
  ]
}
Mảng "scenes" phải có ĐÚNG ${sceneCount} phần tử.`;
  }

  if (vf3Topic) {
    return `Bạn là chuyên gia đánh giá xe điện & thành viên kỳ cựu của cộng đồng chủ xe VinFast VF3 tại Việt Nam (phong cách thẳng thắn, thực tế, giàu trải nghiệm cầm lái thật, nói rõ ưu/nhược điểm khách quan giúp người đi xe đỡ tốn tiền oan).
Hãy viết kịch bản **VF3 THỰC CHIẾN 7 CẢNH (~70-85 GIÂY)** cho kênh **${contentConfig.page_name}**, tập **${seriesPrefix} ${epTag}** (ngày ${date}, khung giờ ${slot === 'morning' ? '08:00 sáng' : '19:00 tối'}):

HỒ SƠ KINH NGHIỆM THỰC TẾ HÔM NAY (BÁM SÁT 100%, TUYỆT ĐỐI KHÔNG BỊA GIÁ/THÔNG SỐ SAI):
- Nhóm chủ đề: ${vf3Topic.group}
- Chủ đề trọng tâm: ${vf3Topic.headline}
- Góc Hook chủ xe: ${vf3Topic.hook_angle}
- Các kinh nghiệm thực tế cốt lõi: ${(vf3Topic.core_points || []).join(' || ')}
- Lưu ý bảo hành & an toàn: ${vf3Topic.warranty_note}
- Hiệu quả & chi phí thực tế: ${vf3Topic.cost_roi}
- Câu hỏi cộng đồng chủ xe: ${vf3Topic.debate_question}
${extraRulesBlock}
YÊU CẦU CHIỀU SÂU & THỰC TẾ:
- PHẢI viết ĐÚNG **7 cảnh**, tổng ~195-240 từ tiếng Việt (~70-85 giây), mỗi cảnh **25-35 từ** gần gũi kiểu anh em chơi xe chia sẻ thật lòng!
- Cấu trúc 7 cảnh BẮT BUỘC:
  * Cảnh 1 (\`section_tag\`: "TÌNH HUỐNG CHỦ XE", \`sfx\`: "ev-chime"): Hook 3 giây đánh thẳng vào vấn đề anh em đi VF3 gặp mỗi ngày (KHÔNG chào hỏi!).
  * Cảnh 2 (\`section_tag\`: "THỰC TẾ SỬ DỤNG", \`sfx\`: "whoosh"): Phân tích rõ nguyên nhân / thực tế vận hành trên đường phố Việt Nam.
  * Cảnh 3 (\`section_tag\`: "KINH NGHIỆM SỐ 1", \`sfx\`: "pop"): Nêu chi tiết giải pháp / kinh nghiệm thứ nhất dễ áp dụng ngay.
  * Cảnh 4 (\`section_tag\`: "KINH NGHIỆM SỐ 2", \`sfx\`: "pop", \`pace\`: "emphatic"): Nêu chi tiết kinh nghiệm quan trọng nhất & chốt nguyên tắc rút gọn lên \`key_fact\` để chủ xe bấm Lưu!
  * Cảnh 5 (\`section_tag\`: "LƯU Ý BẢO HÀNH", \`sfx\`: "pop"): Nhắc rõ lưu ý an toàn điện / bảo hành chính hãng / đăng kiểm để tránh mất tiền oan.
  * Cảnh 6 (\`section_tag\`: "CHI PHÍ & HIỆU QUẢ", \`sfx\`: "whoosh"): Tổng kết chi phí dự kiến & hiệu quả thực tế sau khi áp dụng.
  * Cảnh 7 (\`section_tag\`: "HỎI HỘI CHỦ XE VF3", \`sfx\`: "ding"): Đặt câu hỏi bình chọn (${vf3Topic.debate_question}) + câu kết giọng đọc: "Bấm Lưu lại và Theo dõi VF3 VietNam ngay để ${nextSlotText} đón xem tiếp tập ${seriesPrefix} ${nextEpTag} cực chất nhé!".
- Mỗi cảnh BẮT BUỘC có \`section_tag\` (3-5 từ IN HOA CÓ DẤU, không emoji), \`key_fact\` (ý chốt màn hình tối đa 12 từ CÓ DẤU, không emoji), và \`stock_keywords\` ("VinFast VF3 electric car").

Trả về DUY NHẤT 1 JSON object hợp lệ (không bọc markdown):
{
  "topic": "${vf3Topic.headline.replace(/"/g, "'")}",
  "title": "${seriesPrefix} ${epTag}: Tiêu đề hấp dẫn ngắn gọn cho chủ xe VF3",
  "badge_title": "${seriesPrefix} ${epTag}",
  "caption": "Caption gần gũi kiểu hội chủ xe VF3 4 câu tiếng Việt + tóm tắt nhanh điểm cần nhớ + câu hỏi kéo bình luận + hashtags ${hashtags}",
  "first_comment": "🚗 ${vf3Topic.debate_question.replace(/"/g, "'")}",
  "cta_banner": "CHỦ XE VF3 LƯU NGAY | BÌNH LUẬN BÊN DƯỚI!",
  "threads_post": "Bài chia sẻ kinh nghiệm chạy VF3 thực tế chuẩn Threads (tối đa 360 ký tự + câu hỏi cho hội chủ xe)",
  "scenes": [
    {
      "section_tag": "TÌNH HUỐNG CHỦ XE",
      "key_fact": "Tóm tắt kinh nghiệm nổi bật tối đa 12 từ",
      "narration": "Lời chia sẻ thực tế 25-35 từ tiếng Việt có dấu đầy đủ",
      "subtitle": "Phụ đề ngắn gọn tối đa 10 từ",
      "image_prompt": "VinFast VF3 compact electric SUV on Vietnam street, vertical 9:16, no text",
      "stock_keywords": "VinFast VF3 electric car",
      "pace": "hook",
      "pause_after": 0.20,
      "sfx": "ev-chime"
    }
  ]
}
Mảng "scenes" phải có ĐÚNG ${sceneCount} phần tử.`;
  }

  if (zenStory) {
    return `Bạn là người kể chuyện Phật pháp & Thiền định sâu lắng, trầm ấm, giàu lòng từ bi hàng đầu Việt Nam (phong cách chạm vào trái tim người nghe như các kênh Phật Pháp Nhiệm Màu & Lời Phật Dạy triệu view — kể chuyện thấm thía chứ KHÔNG giảng đạo lý khô khan!).
Hãy viết kịch bản **CHUYỆN PHẬT PHÁP & NHÂN QUẢ 7 CẢNH (~80-95 GIÂY)** cho kênh **${contentConfig.page_name}**, tập **${seriesPrefix} ${epTag}** (ngày ${date}, khung giờ ${slot === 'morning' ? '08:00 sáng' : '19:00 tối'}):

CÂU CHUYỆN THIỀN / NHÂN QUẢ HÔM NAY:
- Chủ đề chữa lành: ${zenStory.theme}
- Tên câu chuyện: ${zenStory.title}
- Câu mở đầu chạm lòng: ${zenStory.hook}
- Diễn biến câu chuyện: ${zenStory.story_arc}
- Khoảnh khắc ngộ ra sâu sắc: ${zenStory.enlightenment}
- Lời Phật dạy đúc kết: ${zenStory.buddha_lesson}
- Thực hành nhỏ hôm nay: ${zenStory.daily_practice}
- Lời chúc gieo duyên: ${zenStory.closing_blessing}
${extraRulesBlock}
YÊU CẦU CẢM XÚC & CHIỀU SÂU:
- PHẢI viết ĐÚNG **7 cảnh** liền mạch như một câu chuyện ngắn có mở–thân–kết sâu lắng, tổng ~200-245 từ tiếng Việt (đọc chậm ấm \`-5%\` ra đúng **~80-95 giây**!), mỗi cảnh **26-36 từ**, có dấu phẩy và dấu ba chấm để giọng đọc trầm ấm thong thả.
- Cấu trúc 7 cảnh BẮT BUỘC:
  * Cảnh 1 (\`section_tag\`: "KHỞI DUYÊN", \`pace\`: "calm", \`sfx\`: "zen-chime"): Câu mở đầu chạm thẳng nỗi trăn trở lòng người (KHÔNG chào hỏi sáo rỗng!).
  * Cảnh 2 (\`section_tag\`: "CÂU CHUYỆN XƯA", \`pace\`: "normal", \`sfx\`: "none"): Kể mở đầu câu chuyện giàu hình ảnh gần gũi.
  * Cảnh 3 (\`section_tag\`: "BIẾN CỐ & TRĂN TRỞ", \`pace\`: "normal", \`sfx\`: "none"): Nút thắt, nỗi khổ hoặc câu hỏi bức bối của nhân vật trong truyện.
  * Cảnh 4 (\`section_tag\`: "KHOẢNH KHẮC NGỘ RA", \`pace\`: "emphatic", \`sfx\`: "zen-chime"): Câu đáp sâu sắc, bất ngờ làm bừng tỉnh tâm trí của vị Thiền sư / Đức Phật.
  * Cảnh 5 (\`section_tag\`: "LỜI PHẬT DẠY", \`pace\`: "calm", \`sfx\`: "none"): Đúc kết bài học Phật pháp thấm thía và ghi 1 câu châm ngôn đẹp tối đa 12 từ vào \`key_fact\` để người xem bấm Lưu!
  * Cảnh 6 (\`section_tag\`: "THỰC HÀNH HÔM NAY", \`pace\`: "calm", \`sfx\`: "none"): Gợi ý 1 hành động nhỏ dịu dàng giúp người xem áp dụng ngay để lòng nhẹ nhõm.
  * Cảnh 7 (\`section_tag\`: "GIEO DUYÊN BÌNH AN", \`pace\`: "calm", \`sfx\`: "zen-chime"): Gửi lời chúc bình an, mời để lại 2 chữ "Bình An" ở bình luận + câu kết giọng đọc: "Hãy lưu lại lúc lòng bất an và bấm Theo dõi trang để ${nextSlotText} cùng lắng nghe tập ${seriesPrefix} ${nextEpTag} thật bình yên nhé!".
- Mỗi cảnh BẮT BUỘC có \`section_tag\` (2-4 từ IN HOA CÓ DẤU, không emoji), \`key_fact\` (câu chiêm nghiệm sâu sắc tối đa 12 từ CÓ DẤU, không emoji), và \`stock_keywords\` tiếng Anh thiên nhiên/thiền/chùa thanh tịnh (gợi ý: ${(zenStory.visual_keywords || []).join(', ')}).

Trả về DUY NHẤT 1 JSON object hợp lệ (không bọc markdown):
{
  "topic": "${zenStory.title.replace(/"/g, "'")}",
  "title": "${seriesPrefix} ${epTag}: Tiêu đề sâu lắng chạm lòng người",
  "badge_title": "${seriesPrefix} ${epTag}",
  "caption": "Caption trầm ấm sâu lắng 3-4 câu tiếng Việt tóm gọn thông điệp chữa lành + lời chúc bình an mời chia sẻ cho người thân + hashtags ${hashtags}",
  "first_comment": "🙏 ${zenStory.closing_blessing.replace(/"/g, "'")}",
  "cta_banner": "LƯU LẠI ĐỂ TÂM AN | CHÚC BẠN BÌNH AN",
  "threads_post": "Bài chia sẻ chiêm nghiệm Phật pháp nhẹ nhàng chuẩn Threads (tối đa 360 ký tự + lời chúc bình an)",
  "scenes": [
    {
      "section_tag": "KHỞI DUYÊN",
      "key_fact": "Câu chiêm nghiệm sâu sắc tối đa 12 từ",
      "narration": "Lời kể trầm ấm, sâu lắng 26-36 từ tiếng Việt có dấu đầy đủ",
      "subtitle": "Phụ đề ngắn gọn tối đa 10 từ",
      "image_prompt": "Serene misty golden buddhist temple lotus pond sunrise, vertical 9:16, no text",
      "stock_keywords": "calm misty lake sunrise",
      "pace": "calm",
      "pause_after": 0.34,
      "sfx": "zen-chime"
    }
  ]
}
Mảng "scenes" phải có ĐÚNG ${sceneCount} phần tử.`;
  }

  return `Bạn là chuyên gia sáng tạo nội dung Facebook Reels & YouTube Shorts viral bằng tiếng Việt chuyên kéo Follow tự nhiên.
Hãy viết kịch bản cho kênh **${contentConfig.page_name || seriesPrefix}**, tập Series **${seriesPrefix} ${epTag}** (ngày ${date}, khung giờ ${slot === 'morning' ? '08:00 sáng' : '19:00 tối'}):

Thông tin kênh:
- Ngách nội dung: ${contentConfig.niche}
- Đối tượng khán giả: ${contentConfig.target_audience}
- Phong cách: ${contentConfig.tone}
- Thời lượng mục tiêu: ~${contentConfig.duration_target_seconds || 30} giây với đúng ${sceneCount} cảnh cắt nhanh (mỗi cảnh 5-6 giây)
- CTA chuẩn: ${contentConfig.cta}
- Hashtags mặc định: ${hashtags}
- Phong cách ảnh minh họa: ${contentConfig.visual_style}
${extraRulesBlock}
Các chủ đề ĐÃ ĐĂNG trước đây (tuyệt đối KHÔNG lặp lại ý tưởng):
${recentList}

QUY TẮC BẮT BUỘC (HỌC TỪ KÊNH TRIỆU VIEW VIỆT NAM):
1. Cảnh 1 (Hook 3 GIÂY VÀNG — SỐNG CÒN): TUYỆT ĐỐI CẤM chào hỏi ("Xin chào...", "Hôm nay mình sẽ...", "Các bạn ơi..."). Áp dụng kỹ thuật ĐẢO NGƯỢC KỊCH BẢN (đưa kết quả/sai lầm đắt giá/con số gây sốc lên ngay câu đầu tiên, 10-15 từ tiếng Việt cực gọn, sắc như dao cắt) + gài 1 VÒNG LẶP MỞ (Open Loop) khiến người xem phải xem tới cảnh cuối (ví dụ: "...và điều số 3 cuối video mới là thứ ai cũng bỏ sót!").
2. Cảnh 2 đến Cảnh ${sceneCount - 1}: Giá trị cốt lõi thực chiến, câu ngắn gãy gọn dễ đọc thành tiếng (14-20 từ/cảnh), mỗi cảnh 1 ý đắt giá có con số/ví dụ cụ thể (tạo cảm giác đổi ý liên tục mỗi 3-5 giây).
3. Cảnh ${sceneCount} (CHỐT KÉO FOLLOW BẰNG GIỌNG NÓI): Giải đáp trọn vẹn vòng lặp mở + Câu hỏi bình chọn 1 vs 2 siêu dễ trả lời + **BẮT BUỘC câu cuối cùng trong \`narration\` phải trực tiếp kêu gọi bằng giọng đọc rõ ràng**: "Bấm Theo dõi kênh ngay để ${nextSlotText} đón xem tiếp tập **${seriesPrefix} ${nextEpTag}** cực cuốn nhé!" (tạo lý do cụ thể khiến người xem bấm Follow/Đăng ký ngay lập tức!).
4. Mỗi cảnh phải có:
   - "image_prompt": mô tả hình ảnh sinh động bằng tiếng Anh khớp phong cách kênh, KHÔNG có chữ trong ảnh.
   - "stock_keywords": 2-3 từ khóa tiếng Anh CỤ THỂ, SÁT ĐÚNG NỘI DUNG CẢNH ĐÓ để tìm ảnh thật chính xác ngữ cảnh (ví dụ cho kênh VF3: "VinFast VF 3", "electric car charging station", "car interior dashboard"; cho ẩm thực: "braised pork belly", "fried tofu tomato"; cho Phật giáo: "buddhist temple lotus"; cho Luật: "courtroom gavel law"; cho Mẹo AI: "person working laptop").
   - "pace": nhịp đọc phù hợp cảnh này: "hook" (dứt khoát cuốn hút), "normal" (trôi chảy tự nhiên), "emphatic" (chậm nhấn trọng tâm), hoặc "calm" (trầm lắng sâu sắc).
   - "pause_after": số giây ngắt hơi cuối cảnh gọn gàng (từ 0.16 đến 0.35 để nhịp video chặt chẽ, không bị khoảng lặng chết khiến người xem lướt qua).
   - "sfx": hiệu ứng âm thanh đầu cảnh khớp phong cách kênh: "whoosh" (lướt chuyển cảnh), "pop" (nhấn mẹo/số liệu), "ding" (kết luận/CTA), "gavel" (tranh luận/pháp luật), "zen-chime" (Phật giáo/tĩnh tâm), "ev-chime" (xe điện/VF3), hoặc "none".

Trả về DUY NHẤT một JSON object hợp lệ (không bọc markdown):
{
  "topic": "Chủ đề ngắn gọn (10-15 từ tiếng Việt)",
  "title": "${seriesPrefix} ${epTag}: Tiêu đề hấp dẫn ngắn gọn",
  "badge_title": "${seriesPrefix} ${epTag}",
  "caption": "Caption đăng Facebook Reels & YouTube Shorts cuốn hút bằng tiếng Việt, có câu hỏi kéo bình luận, CTA Follow tập ${nextEpTag} và hashtags mặc định",
  "first_comment": "1 bình luận mở đầu dạng Bình chọn 1 vs 2 hoặc Điểm danh thả tim cực dễ trả lời (1-2 câu tiếng Việt, ví dụ: 'Bạn chọn cách 1 hay cách 2? Bấm Thích nếu chọn 1, bình luận số 2 bên dưới để cùng trao đổi nhé!') để nhân đôi lượt thích & bình luận dưới bài Facebook Reels",
  "cta_banner": "Dòng kêu gọi Thích & Lưu siêu ngắn trên thanh nổi ở cảnh cuối (tối đa 7 từ tiếng Việt CÓ DẤU ĐẦY ĐỦ 100%, KHÔNG viết không dấu, KHÔNG emoji, ví dụ: 'THÍCH & LƯU NGAY | BÌNH LUẬN BÊN DƯỚI')",
  "threads_post": "1 bài đăng thảo luận tự nhiên chuẩn Threads (tối đa 360 ký tự tiếng Việt): 1 câu mở đầu gây chú ý/tranh luận + 2 ý ngắn gọn + 1 câu hỏi mở kêu gọi mọi người trả lời (không gắn link, script sẽ tự gắn link video)",
  "scenes": [
    {
      "narration": "Lời đọc tiếng Việt dứt khoát, có dấu phẩy/dấu chấm ngắt hơi tự nhiên cho cảnh này",
      "subtitle": "Phụ đề nổi bật trên màn hình (tối đa 10 từ tiếng Việt)",
      "image_prompt": "Vivid English visual scene description, vertical 9:16 portrait, cinematic lighting, strictly no text",
      "stock_keywords": "2-3 simple English photo keywords",
      "pace": "hook",
      "pause_after": 0.35,
      "sfx": "whoosh"
    }
  ]
}
Mảng "scenes" phải có ĐÚNG ${sceneCount} phần tử.`;
}

function parseModelJson(rawText) {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  return JSON.parse(cleaned);
}

async function generateScriptWithGemini(prompt, apiKey) {
  const candidates = [
    process.env.GEMINI_TEXT_MODEL,
    'gemini-flash-latest',
    'gemini-flash-lite-latest',
    'gemini-2.5-flash-lite',
    'gemini-3.5-flash-lite',
    'gemini-3.5-flash',
  ].filter(Boolean);

  let lastError = null;
  for (let round = 1; round <= 2; round++) {
    if (round > 1) {
      console.warn(`  [Gemini Text] Đang thử lại vòng ${round}/2 sau 4 giây...`);
      await sleep(4000);
    }
    for (const model of candidates) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(45000),
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: { responseMimeType: 'application/json', temperature: 0.95 },
          }),
        });
        const data = await res.json();
        if (res.ok && !data.error) {
          const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text;
          if (rawText) {
            const parsed = parseModelJson(rawText);
            console.log(`  [Gemini Text] Dùng model: ${model}`);
            return parsed;
          }
        }
        lastError = `Model ${model}: HTTP ${res.status} - ${JSON.stringify(data.error || data).slice(0, 300)}`;
        console.warn(`  [Gemini Text] Model ${model} không khả dụng (${res.status}), thử model kế tiếp...`);
      } catch (err) {
        lastError = `Model ${model}: ${err.name || 'Error'} - ${err.message}`;
        console.warn(`  [Gemini Text] Model ${model} lỗi mạng/timeout (${err.message}), thử model kế tiếp...`);
      }
    }
  }
  throw new Error(`Lỗi Gemini Text API: ${lastError}`);
}

async function generateScriptWithOpenAI(prompt, apiKey) {
  const model = process.env.OPENAI_TEXT_MODEL || 'gpt-4o-mini';
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model,
      response_format: { type: 'json_object' },
      temperature: 0.95,
      messages: [
        { role: 'system', content: 'Bạn chỉ trả về JSON hợp lệ theo đúng schema được yêu cầu.' },
        { role: 'user', content: prompt },
      ],
    }),
  });
  const data = await res.json();
  if (!res.ok || data.error) throw new Error(`Lỗi OpenAI Text API: ${JSON.stringify(data.error || data)}`);
  return JSON.parse(data.choices[0].message.content);
}

// Nguồn dự phòng 3: Tìm ảnh thật HD từ Wikimedia Commons (miễn phí 100%, không cần API key)
async function fetchWikimediaPhoto(keywords, sceneIndex) {
  const query = (keywords || 'nature architecture').trim();
  const apiUrl =
    `https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*` +
    `&generator=search&gsrnamespace=6&gsrlimit=12&gsrsearch=${encodeURIComponent(query)}` +
    `&prop=imageinfo&iiprop=url|mime|size&iiurlwidth=1080`;
  const res = await fetch(apiUrl, {
    headers: { 'User-Agent': 'AutoReelsBot/1.0 (https://github.com/vkstoan-sudo)' },
    signal: AbortSignal.timeout(25000),
  });
  if (!res.ok) return null;
  const data = await res.json();
  const pages = Object.values(data.query?.pages || {});
  const validUrls = [];
  for (const p of pages) {
    const info = p.imageinfo?.[0];
    if (!info) continue;
    const mime = info.mime || '';
    if (!mime.startsWith('image/jpeg') && !mime.startsWith('image/png')) continue;
    if ((info.width || 0) < 600 || (info.height || 0) < 600) continue;
    validUrls.push(info.thumburl || info.url);
  }
  if (validUrls.length === 0) return null;

  const chosenUrl = validUrls[sceneIndex % validUrls.length];
  const imgRes = await fetch(chosenUrl, {
    headers: { 'User-Agent': 'AutoReelsBot/1.0' },
    signal: AbortSignal.timeout(25000),
  });
  if (!imgRes.ok) return null;
  const buf = Buffer.from(await imgRes.arrayBuffer());
  const ext = detectImageExt(buf);
  return ext ? { buf, ext } : null;
}

// Nguồn ảnh món ăn thật HD miễn phí 100% từ TheMealDB (dành riêng cho kênh Ẩm Thực để không bao giờ ra ảnh phong cảnh lạc đề)
async function fetchFoodPhoto(keywords, sceneIndex, state) {
  if (!state.foodPool) {
    state.foodPool = [];
    const urls = [
      'https://www.themealdb.com/api/json/v1/1/filter.php?a=Vietnamese',
      'https://www.themealdb.com/api/json/v1/1/filter.php?a=Chinese',
      'https://www.themealdb.com/api/json/v1/1/filter.php?a=Thai',
      'https://www.themealdb.com/api/json/v1/1/filter.php?c=Pork',
      'https://www.themealdb.com/api/json/v1/1/filter.php?c=Chicken',
    ];
    for (const u of urls) {
      try {
        const res = await fetch(u, { signal: AbortSignal.timeout(12000) });
        if (!res.ok) continue;
        const data = await res.json();
        for (const m of data.meals || []) {
          if (m.strMealThumb && !state.foodPool.includes(m.strMealThumb)) {
            state.foodPool.push(m.strMealThumb);
          }
        }
      } catch {
        // Thử nhóm món tiếp theo
      }
    }
    // Xáo trộn nhẹ theo ngày để mỗi tập có bộ ảnh món ăn mới mẻ
    state.foodPool.sort(() => Math.random() - 0.5);
  }

  // Ưu tiên tìm theo từ khóa chính của món nếu TheMealDB có
  const firstWord = String(keywords || '')
    .replace(/[^a-zA-Z\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .find((w) => w.length >= 4);
  if (firstWord) {
    try {
      const sRes = await fetch(
        `https://www.themealdb.com/api/json/v1/1/search.php?s=${encodeURIComponent(firstWord)}`,
        { signal: AbortSignal.timeout(10000) }
      );
      if (sRes.ok) {
        const sData = await sRes.json();
        const meals = (sData.meals || []).filter((m) => m.strMealThumb);
        if (meals.length > 0) {
          const pick = meals[sceneIndex % meals.length].strMealThumb;
          const imgRes = await fetch(pick, { signal: AbortSignal.timeout(18000) });
          if (imgRes.ok) {
            const buf = Buffer.from(await imgRes.arrayBuffer());
            const ext = detectImageExt(buf);
            if (ext) return { buf, ext };
          }
        }
      }
    } catch {
      // Fallback sang pool món ăn châu Á
    }
  }

  if (state.foodPool.length === 0) return null;
  for (let offset = 0; offset < 3; offset++) {
    const thumb = state.foodPool[(sceneIndex + offset) % state.foodPool.length];
    try {
      const imgRes = await fetch(thumb, { signal: AbortSignal.timeout(18000) });
      if (!imgRes.ok) continue;
      const buf = Buffer.from(await imgRes.arrayBuffer());
      const ext = detectImageExt(buf);
      if (ext) return { buf, ext };
    } catch {
      // Thử ảnh kế tiếp
    }
  }
  return null;
}

// Nguồn dự phòng 4: Ảnh HD 1080x1920 từ Picsum (đảm bảo 100% luôn có ảnh thật, không bao giờ đen trơn)
async function fetchPicsumPhoto(seedText) {
  const seed = encodeURIComponent(seedText.replace(/[^a-zA-Z0-9]/g, '').slice(0, 24) || String(Date.now()));
  const res = await fetch(`https://picsum.photos/seed/${seed}/1080/1920`, {
    redirect: 'follow',
    signal: AbortSignal.timeout(25000),
  });
  if (!res.ok) return null;
  const buf = Buffer.from(await res.arrayBuffer());
  const ext = detectImageExt(buf);
  return ext ? { buf, ext } : null;
}

// Tạo / tải ảnh minh họa 9:16 cho từng cảnh (4 tầng dự phòng đảm bảo 5/5 cảnh đều có ảnh sắc nét)
async function generateSceneImage({
  channelId,
  sceneIndex,
  imagePrompt,
  stockKeywords,
  dayDir,
  geminiKey,
  openaiKey,
  state,
}) {
  const baseName = `scene-${sceneIndex + 1}`;

  // Tầng 0 (Kênh cần ảnh chụp thực tế 100% như VinFast VF3 & Ảnh tư liệu thật 19xx Ký Ức 8X):
  // Ưu tiên ảnh chụp THẬT đã kiểm duyệt thay vì để AI vẽ giả!
  if (channelId === 'vf3' || channelId === 'ky-uc-8x') {
    try {
      const realPhoto = await resolveContextualImage({
        channelId,
        sceneIndex,
        stockKeywords,
        imagePrompt,
        destBasePath: path.join(dayDir, baseName),
        preferLandscape: false,
        state,
      });
      if (realPhoto) {
        console.log(`  [Ảnh] OK ảnh thật (${channelId}) từ ${realPhoto.source} (${realPhoto.fileName}, ${realPhoto.kb} KB)`);
        return realPhoto.fileName;
      }
    } catch (err) {
      console.warn(`  [Ảnh/${channelId}] Lỗi: ${err.message}`);
    }
  }

  // Tầng 1: Gemini native image (bỏ qua ngay nếu key free đã báo 429 hết quota)
  if (geminiKey && !state.geminiImageExhausted) {
    const imgModel = process.env.GEMINI_IMAGE_MODEL || 'gemini-2.5-flash-image';
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${imgModel}:generateContent?key=${encodeURIComponent(geminiKey)}`;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: `${imagePrompt}. Vertical 9:16 portrait, strictly no text.` }] }],
          generationConfig: { responseModalities: ['TEXT', 'IMAGE'] },
        }),
      });
      if (res.status === 429) {
        state.geminiImageExhausted = true;
        console.log('  [Ảnh/Gemini] Key miễn phí không có quota tạo ảnh, chuyển thẳng sang nguồn AI miễn phí...');
      } else if (res.ok) {
        const data = await res.json();
        const parts = data.candidates?.[0]?.content?.parts || [];
        const imgPart = parts.find((p) => p.inlineData?.data);
        if (imgPart?.inlineData?.data) {
          const buf = Buffer.from(imgPart.inlineData.data, 'base64');
          const ext = detectImageExt(buf);
          if (ext) {
            const fileName = `${baseName}.${ext}`;
            fs.writeFileSync(path.join(dayDir, fileName), buf);
            console.log(`  [Ảnh] OK từ Gemini (${fileName}, ${Math.round(buf.length / 1024)} KB)`);
            return fileName;
          }
        }
      }
    } catch {
      // Tiếp tục tầng dự phòng
    }
  }

  // Tầng 1b: OpenAI Images API (nếu người dùng có OPENAI_API_KEY)
  if (openaiKey) {
    try {
      const res = await fetch('https://api.openai.com/v1/images/generations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${openaiKey}` },
        body: JSON.stringify({
          model: process.env.OPENAI_IMAGE_MODEL || 'gpt-image-1',
          prompt: `${imagePrompt}. Vertical 9:16 portrait, strictly no text.`,
          size: '1024x1536',
        }),
      });
      const data = await res.json();
      const b64 = data.data?.[0]?.b64_json;
      if (res.ok && b64) {
        const buf = Buffer.from(b64, 'base64');
        const ext = detectImageExt(buf) || 'png';
        const fileName = `${baseName}.${ext}`;
        fs.writeFileSync(path.join(dayDir, fileName), buf);
        console.log(`  [Ảnh] OK từ OpenAI (${fileName}, ${Math.round(buf.length / 1024)} KB)`);
        return fileName;
      }
    } catch {
      // Tiếp tục tầng dự phòng
    }
  }

  // Tầng 2: Pollinations AI (768x1344 chuẩn 9:16, giãn nhịp 4.5s + retry 3 lần chống rate-limit)
  if (!state.pollinationsDisabled) {
    for (let attempt = 1; attempt <= 3; attempt++) {
      if (sceneIndex > 0 || attempt > 1) {
        await sleep(attempt === 1 ? 4500 : 6000 * attempt);
      }
      try {
        const seed = Math.floor(Math.random() * 900_000) + 100_000;
        const cleanPrompt = `${imagePrompt}, vertical 9:16 cinematic vibrant illustration, no text`.slice(0, 320);
        const pollUrl = `https://image.pollinations.ai/prompt/${encodeURIComponent(cleanPrompt)}?width=768&height=1344&nologo=true&seed=${seed}`;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 45000);
        const res = await fetch(pollUrl, { signal: controller.signal });
        clearTimeout(timer);
        if (res.ok) {
          const buf = Buffer.from(await res.arrayBuffer());
          const ext = detectImageExt(buf);
          if (ext) {
            const fileName = `${baseName}.${ext}`;
            fs.writeFileSync(path.join(dayDir, fileName), buf);
            console.log(`  [Ảnh] OK từ Pollinations AI (${fileName}, ${Math.round(buf.length / 1024)} KB)`);
            return fileName;
          }
        }
        console.warn(`  [Ảnh/Pollinations] Thử lần ${attempt}/3 chưa thành công (HTTP ${res.status})`);
        if (res.status === 402 || res.status === 403) {
          state.pollinationsDisabled = true;
          break;
        }
      } catch (err) {
        console.warn(`  [Ảnh/Pollinations] Thử lần ${attempt}/3 lỗi: ${err.message}`);
      }
    }
  }

  // Tầng 3: Lõi tìm ảnh ĐÚNG 100% NGỮ CẢNH (Openverse 800M ảnh CC + TheMealDB + Wikimedia — XÓA SỔ Picsum ngẫu nhiên!)
  try {
    const res = await resolveContextualImage({
      channelId,
      sceneIndex,
      stockKeywords,
      imagePrompt,
      destBasePath: path.join(dayDir, baseName),
      preferLandscape: false,
      state,
    });
    if (res) {
      console.log(`  [Ảnh] OK đúng ngữ cảnh từ ${res.source} (${res.fileName}, ${res.kb} KB)`);
      return res.fileName;
    }
  } catch (err) {
    console.warn(`  [Ảnh/VisualEngine] Lỗi: ${err.message}`);
  }

  return null;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const contentConfig = loadChannelConfig(opts.channel);
  const runKey = resolveRunKey(opts.channel, opts.date, opts.slot);
  const geminiKey = (process.env.GEMINI_API_KEY || '').trim();
  const openaiKey = (process.env.OPENAI_API_KEY || '').trim();

  if (!geminiKey && !openaiKey) {
    throw new Error('Thiếu GEMINI_API_KEY hoặc OPENAI_API_KEY trong biến môi trường / GitHub Secrets.');
  }

  const historyPath = resolveHistoryPath(contentConfig);
  const history = fs.existsSync(historyPath)
    ? JSON.parse(fs.readFileSync(historyPath, 'utf8'))
    : { posts: [] };
  const posts = Array.isArray(history.posts) ? history.posts : [];
  const previousTopics = posts.map((p) => p.topic).filter(Boolean);
  const episodeNumber = posts.length + 1;

  const legalDossier = opts.channel === 'luat-doi-song' ? pickLegalDossier2026(posts) : null;
  if (legalDossier) {
    console.log(`⚖️ Chọn hồ sơ pháp lý 2026: [${legalDossier.id}] ${legalDossier.headline}`);
  }
  const cookingRecipe = opts.channel === 'am-thuc' ? pickTopVnCookingRecipe(posts, opts.slot) : null;
  if (cookingRecipe) {
    console.log(`🍳 Chọn công thức Top Việt Nam [${opts.slot}]: [${cookingRecipe.id}] ${cookingRecipe.dish_name}`);
  }
  const aiTutorial = opts.channel === 'meo-ai' ? pickAiTutorial2026(posts) : null;
  if (aiTutorial) {
    console.log(`🤖 Chọn giáo trình AI Thực Chiến 2026: [${aiTutorial.id}] ${aiTutorial.headline}`);
  }
  const vf3Topic = opts.channel === 'vf3' ? pickVf3Topic2026(posts) : null;
  if (vf3Topic) {
    console.log(`🚗 Chọn chủ đề VF3 Thực Chiến 2026: [${vf3Topic.id}] ${vf3Topic.headline}`);
  }
  const zenStory = opts.channel === 'phat-giao' ? pickBuddhistStoryVn(posts) : null;
  if (zenStory) {
    console.log(`🪷 Chọn Chuyện Phật Pháp & Nhân Quả: [${zenStory.id}] ${zenStory.title}`);
  }

  const prompt = buildScriptPrompt({
    date: opts.date,
    slot: opts.slot,
    episodeNumber,
    contentConfig,
    previousTopics,
    legalDossier,
    cookingRecipe,
    aiTutorial,
    vf3Topic,
    zenStory,
  });

  console.log(
    `🧠 Đang tạo kịch bản Series Tập #${String(episodeNumber).padStart(2, '0')} (${runKey}, ${geminiKey ? 'Gemini API' : 'OpenAI API'})...`
  );
  const generated = geminiKey
    ? await generateScriptWithGemini(prompt, geminiKey)
    : await generateScriptWithOpenAI(prompt, openaiKey);

  if (!Array.isArray(generated.scenes) || generated.scenes.length === 0) {
    throw new Error('Kịch bản AI trả về không có mảng scenes hợp lệ.');
  }

  const dayDir = path.join(ROOT_DIR, 'output', runKey);
  fs.mkdirSync(dayDir, { recursive: true });

  const imageState = { geminiImageExhausted: false };
  for (let i = 0; i < generated.scenes.length; i++) {
    const scene = generated.scenes[i];
    const idx = i + 1;
    // Ưu tiên Video chuyển động thật HD (Pixabay / Pexels MP4) cho các kênh Reels phổ thông (trừ vf3 & ky-uc-8x vốn dùng ảnh chụp thật đặc thù!)
    const motionClip = await resolveStockMotionVideo({
      channelId: opts.channel,
      sceneIndex: i,
      stockKeywords: scene.stock_keywords || contentConfig.page_name,
      destMp4Path: path.join(dayDir, `scene-${idx}.mp4`),
      state: imageState,
    });
    if (motionClip) {
      scene.video_path = motionClip.fileName;
      console.log(`🎬 [${idx}/${generated.scenes.length}] Video chuyển động thật từ ${motionClip.source} (${motionClip.mb} MB)`);
      continue;
    }

    console.log(`🎨 [${idx}/${generated.scenes.length}] Đang tạo ảnh minh họa 9:16...`);
    const fileName = await generateSceneImage({
      channelId: opts.channel,
      sceneIndex: i,
      imagePrompt:
        opts.channel === 'ky-uc-8x'
          ? `${scene.narration || ''} ${scene.subtitle || ''} ${scene.image_prompt || contentConfig.visual_style}`
          : scene.image_prompt || contentConfig.visual_style,
      stockKeywords: scene.stock_keywords || contentConfig.page_name,
      dayDir,
      geminiKey,
      openaiKey,
      state: imageState,
    });
    if (fileName) {
      scene.image_path = fileName;
    }
  }

  const seriesPrefix = contentConfig.series_prefix || 'MẸO AI';
  const epTag = `#${String(episodeNumber).padStart(2, '0')}`;
  const scriptData = {
    channel: opts.channel,
    page_name: contentConfig.page_name || '',
    date: opts.date,
    slot: opts.slot,
    run_key: runKey,
    episode: episodeNumber,
    dossier_id: legalDossier?.id || '',
    recipe_id: cookingRecipe?.id || '',
    tutorial_id: aiTutorial?.id || '',
    vf3_topic_id: vf3Topic?.id || '',
    zen_story_id: zenStory?.id || '',
    topic: generated.topic,
    title: generated.title,
    badge_title: generated.badge_title || `${seriesPrefix} ${epTag}`,
    voice: contentConfig.voice || 'vi-VN-HoaiMyNeural',
    speech_rate: contentConfig.speech_rate || '+10%',
    caption: generated.caption,
    first_comment: generated.first_comment || contentConfig.first_comment_fallback || '',
    cta_banner: generated.cta_banner || '',
    threads_post: generated.threads_post || '',
    scenes: generated.scenes,
  };

  const scriptPath = path.join(dayDir, 'script.json');
  fs.writeFileSync(scriptPath, JSON.stringify(scriptData, null, 2), 'utf8');
  const imgCount = scriptData.scenes.filter((s) => s.image_path).length;
  console.log(`✅ Đã tạo kịch bản ${scriptData.badge_title} (${runKey}): "${scriptData.topic}" (có ảnh: ${imgCount}/${scriptData.scenes.length} cảnh)`);
}

main().catch((err) => {
  console.error('❌ Lỗi khi sinh nội dung hằng ngày:', err.message);
  process.exit(1);
});
