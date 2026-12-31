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
Hãy viết kịch bản **REELS PHÂN TÍCH LUẬT 2026 NHỊP NHANH 6 CẢNH (~38-46 GIÂY — CHUẨN VÀNG KÉO VIEW REELS/SHORTS)** cho kênh **${contentConfig.page_name}**, tập **${seriesPrefix} ${epTag}** (ngày ${date}, khung giờ 08:00 sáng):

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
YÊU CẦU TỐC ĐỘ KÉO VIEW CAO (BẮT BUỘC DƯỚI 48 GIÂY ĐỂ CẮN ĐỀ XUẤT 100%):
- PHẢI viết ĐÚNG **${sceneCount} cảnh** sắc như dao cắt, tổng **110–135 từ tiếng Việt** (~38–46 giây), mỗi cảnh **17–23 từ** (tuyệt đối không viết dài lê thê trên 55 giây!).
- Cấu trúc 6 cảnh BẮT BUỘC:
  * Cảnh 1 (\`section_tag\`: "TÌNH HUỐNG GÂY SỐC"): Hook 2 giây cực gắt đặt thẳng tình huống ai cũng dễ dính + mở vòng lặp (KHÔNG chào hỏi!).
  * Cảnh 2 (\`section_tag\`: "ĐIỂM MỚI LUẬT 2026"): Nêu chính xác căn cứ văn bản & quy định mới từ hồ sơ trên.
  * Cảnh 3 (\`section_tag\`: "RANH GIỚI RỦI RO"): Chỉ rõ hành vi cụ thể bị xử nặng & hệ lụy thực tế đáng gờm.
  * Cảnh 4 (\`section_tag\`: "PHE 1 ỦNG HỘ"): Lập luận đắt giá nhất của phe đồng tình quy định mới.
  * Cảnh 5 (\`section_tag\`: "PHE 2 PHẢN BIỆN"): Lập luận đối trọng sắc bén khiến dân mạng tranh cãi dữ dội.
  * Cảnh 6 (\`section_tag\`: "CHỌN PHE 1 HAY 2"): 1 mẹo tự bảo vệ ngắn gọn + câu kết: "Gõ 1 nếu ủng hộ, gõ 2 nếu phản biện, và theo dõi kênh đón bản phân tích sâu 19 giờ 30 tối nay nhé!".
- Mỗi cảnh BẮT BUỘC có:
  * \`section_tag\`: Nhãn mục IN HOA ngắn gọn (3-4 từ tiếng Việt CÓ DẤU, KHÔNG emoji).
  * \`key_fact\`: 1 câu chốt ý pháp lý nổi trên màn hình (tối đa 10 từ CÓ DẤU, KHÔNG emoji).
  * \`stock_keywords\`: 2-3 từ khóa tiếng Anh CỤ THỂ bám sát bối cảnh (gợi ý: ${(legalDossier.visual_keywords || []).join(', ')}).
  * \`pace\`: luân phiên "hook" / "emphatic" / "normal".
  * \`sfx\`: luân phiên "gavel", "whoosh", "pop", "ding".

Trả về DUY NHẤT 1 JSON object hợp lệ (không bọc markdown):
{
  "topic": "${legalDossier.headline.replace(/"/g, "'")}",
  "title": "Tiêu đề ngắn gây tò mò nhất ngay từ ký tự đầu (KHÔNG ghi mã # hay tên kênh ở đầu, tối đa 78 ký tự)",
  "badge_title": "${seriesPrefix} ${epTag}",
  "caption": "Caption 3 câu tiếng Việt cuốn hút (lưu ý dùng ngôn từ trang nhã tránh từ nhạy cảm ở 2 dòng đầu) + câu hỏi gõ 1 hay 2 + nhắc đón xem bản phân tích chuyên sâu 19:30 tối nay + lưu ý tham khảo pháp luật + ${hashtags}",
  "first_comment": "Bạn chọn phe nào? Gõ 1 nếu đồng tình siết chặt quy định, gõ 2 nếu thấy cần linh hoạt hơn trong thực tế!",
  "cta_banner": "GÕ 1 HAY 2? BÌNH LUẬN NGAY!",
  "threads_post": "Bài đăng tranh luận pháp lý ngắn gọn chuẩn Threads (tối đa 360 ký tự, nêu 2 phe đối lập và đặt câu hỏi mở)",
  "scenes": [
    {
      "section_tag": "TÌNH HUỐNG GÂY SỐC",
      "key_fact": "Tóm tắt ý pháp lý nổi bật tối đa 10 từ",
      "narration": "Lời đọc súc tích sắc bén 17-23 từ tiếng Việt có dấu đầy đủ",
      "subtitle": "Phụ đề ngắn gọn tối đa 9 từ",
      "image_prompt": "Cinematic editorial courtroom or modern Vietnam legal scene, vertical 9:16, no text",
      "stock_keywords": "courtroom gavel law",
      "pace": "hook",
      "pause_after": 0.14,
      "sfx": "gavel"
    }
  ]
}
Mảng "scenes" phải có ĐÚNG ${sceneCount} phần tử.`;
  }

  if (cookingRecipe) {
    const nextCookSlotText = slot === 'morning' ? '17 giờ 30 chiều nay' : '11 giờ trưa mai';
    return `Bạn là đạo diễn ẩm thực & nhà sáng tạo video nấu ăn triệu view hàng đầu Việt Nam (học hỏi phong cách Bếp Nhà Giang, Feedy, Cooky trên Reels & Shorts).
Hãy viết kịch bản **VIDEO NẤU ĂN NHỊP NHANH 6 CẢNH (~38-46 GIÂY — CHUẨN VÀNG KÉO TRIỆU VIEW)** cho kênh **${contentConfig.page_name}**, tập **${seriesPrefix} ${epTag}** (ngày ${date}, khung giờ ${slot === 'morning' ? '11:00 trưa' : '17:30 chiều đi chợ'}):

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
CÔNG THỨC TRIỆU VIEW BẮT BUỘC (DƯỚI 48 GIÂY — GIỮ CHÂN 100% NGƯỜI XEM):
- PHẢI viết ĐÚNG **${sceneCount} cảnh** nhịp nhanh, cuốn hút, tổng **115–138 từ tiếng Việt** (~38–46 giây), mỗi cảnh **18–23 từ** tả hương vị sống động nghe là chảy nước miếng!
- Cấu trúc 6 cảnh BẮT BUỘC:
  * Cảnh 1 (\`section_tag\`: "THÀNH PHẨM GÂY THÈM", \`sfx\`: "sizzle"): Hook 2 giây cực thèm + nỗi đau hay gặp + gài vòng lặp ("Bước số 3 là tỷ lệ sốt vàng vét sạch nồi cơm!").
  * Cảnh 2 (\`section_tag\`: "MẸO SƠ CHẾ ĐẦU BẾP", \`sfx\`: "chop"): Nhắc nhanh chi phí/thời gian (${cookingRecipe.budget_time}) + bí quyết sơ chế (${cookingRecipe.chef_secret}).
  * Cảnh 3 (\`section_tag\`: "TỶ LỆ SỐT VÀNG", \`sfx\`: "pop", \`pace\`: "emphatic"): Đọc rõ từng thìa gia vị (${cookingRecipe.golden_ratio}) và đưa công thức rút gọn vào \`key_fact\` để người xem bấm LƯU video!
  * Cảnh 4 (\`section_tag\`: "KỸ THUẬT CHỈNH LỬA", \`sfx\`: "sizzle"): Kỹ thuật đảo chảo / kho / nướng chuẩn (${cookingRecipe.cooking_technique}) giúp sốt keo bóng thơm nức.
  * Cảnh 5 (\`section_tag\`: "ĂN CÙNG CƠM NÓNG", \`sfx\`: "whoosh"): Khoảnh khắc thành phẩm vàng óng bốc khói rưới lên bát cơm nóng nghe là đói ngay!
  * Cảnh 6 (\`section_tag\`: "LƯU CÔNG THỨC NGAY", \`sfx\`: "ding"): Hỏi nhanh (${cookingRecipe.debate_question}) + câu kết: "Lưu công thức và theo dõi Bếp ngay để ${nextCookSlotText} đón món siêu hao cơm tiếp theo nhé!".
- Mỗi cảnh BẮT BUỘC có \`section_tag\` (3-4 từ IN HOA CÓ DẤU, không emoji), \`key_fact\` (tối đa 10 từ CÓ DẤU, riêng Cảnh 3 ghi rõ tỷ lệ sốt rút gọn!), và \`stock_keywords\` (ưu tiên từ: ${(cookingRecipe.visual_keywords || []).join(', ')}).

Trả về DUY NHẤT 1 JSON object hợp lệ (không bọc markdown):
{
  "topic": "${cookingRecipe.dish_name.replace(/"/g, "'")} (${cookingRecipe.group})",
  "title": "Tiêu đề món ăn cực gây thèm ngay từ chữ đầu (KHÔNG ghi mã # hay tên kênh ở đầu, ví dụ: 'Đừng luộc thịt nữa, kho kiểu này hao sạch 3 bát cơm!', tối đa 78 ký tự)",
  "badge_title": "${seriesPrefix} ${epTag}",
  "caption": "Caption ngon miệng 3 câu tiếng Việt có tóm tắt bí quyết + nhắc xem công thức chi tiết ở Bình luận đầu tiên + hashtags ${hashtags}",
  "first_comment": "📝 CÔNG THỨC LƯU NHANH (${cookingRecipe.dish_name.replace(/"/g, "'")}):\\n• Tỷ lệ sốt vàng: ${cookingRecipe.golden_ratio.replace(/"/g, "'")}\\n• Mẹo đầu bếp: tóm tắt 1 câu gọn\\n👉 ${cookingRecipe.debate_question.replace(/"/g, "'")}",
  "cta_banner": "LƯU CÔNG THỨC NGAY | 11H & 17H30",
  "threads_post": "Bài chia sẻ công thức nấu ăn gọn gàng chuẩn Threads (tối đa 360 ký tự, nêu tỷ lệ sốt vàng + câu hỏi tương tác)",
  "scenes": [
    {
      "section_tag": "THÀNH PHẨM GÂY THÈM",
      "key_fact": "Tóm tắt công thức / mẹo nổi bật tối đa 10 từ",
      "narration": "Lời đọc ấm áp, rộn ràng, ngon miệng 18-23 từ tiếng Việt có dấu đầy đủ",
      "subtitle": "Phụ đề ngắn gọn tối đa 9 từ",
      "image_prompt": "Mouth-watering Vietnamese home-cooking scene, warm golden kitchen lighting, vertical 9:16, no text",
      "stock_keywords": "braised pork belly pot",
      "pace": "hook",
      "pause_after": 0.14,
      "sfx": "sizzle"
    }
  ]
}
Mảng "scenes" phải có ĐÚNG ${sceneCount} phần tử.`;
  }

  if (aiTutorial) {
    return `Bạn là chuyên gia ứng dụng AI thực chiến hàng đầu Việt Nam.
Hãy viết kịch bản **REELS MẸO AI NHỊP NHANH 6 CẢNH (~38-46 GIÂY — CHUẨN VÀNG CẮN ĐỀ XUẤT)** cho kênh **${contentConfig.page_name}**, tập **${seriesPrefix} ${epTag}** (ngày ${date}, khung giờ 08:00 sáng):

GIÁO TRÌNH AI THỰC CHIẾN ĐÃ KIỂM CHỨNG HÔM NAY:
- Nhóm kỹ năng: ${aiTutorial.category}
- Chủ đề trọng tâm: ${aiTutorial.headline}
- Công cụ thật 2026: ${aiTutorial.tools}
- Nỗi đau làm thủ công: ${aiTutorial.pain_point}
- Quy trình bấm từng bước: ${(aiTutorial.steps || []).join(' | ')}
- CÂU LỆNH PROMPT MẪU CHUẨN: ${aiTutorial.prompt_template}
- Lỗi sai hay mắc: ${(aiTutorial.common_mistakes || []).join(' | ')}
- Kết quả Trước vs Sau: ${aiTutorial.before_after}
${extraRulesBlock}
YÊU CẦU TỐC ĐỘ KÉO VIEW CAO (BẮT BUỘC DƯỚI 48 GIÂY — CÒN BẢN DÀI 7 PHÚT ĐỂ TỐI 19:00):
- PHẢI viết ĐÚNG **${sceneCount} cảnh** cực gọn, thực chiến, tổng **115–138 từ tiếng Việt** (~38–46 giây), mỗi cảnh **18–23 từ** chỉ thẳng TÊN CÔNG CỤ + 3 BƯỚC + PROMPT MẪU!
- Cấu trúc 6 cảnh BẮT BUỘC:
  * Cảnh 1 (\`section_tag\`: "BÀI TOÁN THỰC TẾ", \`sfx\`: "pop"): Hook 2 giây đập thẳng nỗi đau làm tay 2 tiếng -> AI xử lý 2 phút (KHÔNG chào hỏi!).
  * Cảnh 2 (\`section_tag\`: "CÔNG CỤ AI MIỄN PHÍ", \`sfx\`: "whoosh"): Nêu đích danh công cụ miễn phí 2026 & cách vào nhanh nhất.
  * Cảnh 3 (\`section_tag\`: "BƯỚC 1 & 2 THAO TÁC", \`sfx\`: "pop"): Chỉ rõ thao tác tải file / nhập dữ liệu đầu vào.
  * Cảnh 4 (\`section_tag\`: "CÂU LỆNH PROMPT VÀNG", \`sfx\`: "pop", \`pace\`: "emphatic"): Đọc gọn công thức Prompt vàng & đưa vào \`key_fact\` để người xem bấm Pause & Lưu!
  * Cảnh 5 (\`section_tag\`: "TRÁNH LỖI & KẾT QUẢ", \`sfx\`: "whoosh"): Chỉ 1 lỗi sai phổ biến nhất + kết quả Trước vs Sau ấn tượng.
  * Cảnh 6 (\`section_tag\`: "COPY PROMPT NGAY", \`sfx\`: "ding"): Chốt cực gọn: "Mình ghim nguyên văn Prompt ở bình luận đầu tiên, bấm Lưu và Theo dõi kênh đón bản thực hành chi tiết 19 giờ tối nay nhé!".
- Mỗi cảnh BẮT BUỘC có \`section_tag\` (3-4 từ IN HOA CÓ DẤU, không emoji), \`key_fact\` (tối đa 10 từ CÓ DẤU, không emoji), và \`stock_keywords\` (gợi ý: ${(aiTutorial.visual_keywords || []).join(', ')}).

Trả về DUY NHẤT 1 JSON object hợp lệ (không bọc markdown):
{
  "topic": "${aiTutorial.headline.replace(/"/g, "'")}",
  "title": "Tiêu đề ngắn gây tò mò ngay từ chữ đầu có tên công cụ AI (KHÔNG ghi mã # hay tên kênh ở đầu, tối đa 78 ký tự)",
  "badge_title": "${seriesPrefix} ${epTag}",
  "caption": "Caption thực chiến 3 câu tiếng Việt + nhắc xuống Bình luận đầu tiên Copy trọn bộ Prompt mẫu + đón xem bản Thực Hành Chi Tiết 19:00 tối nay + ${hashtags}",
  "first_comment": "📋 COPY NGUYÊN VĂN PROMPT MẪU DÁN CHẠY NGAY:\\n\\"${aiTutorial.prompt_template.replace(/"/g, "'")}\\"\\n\\n🛠️ Công cụ: ${aiTutorial.tools.replace(/"/g, "'")}\\n👉 Gõ 1 nếu muốn tập sau làm về Excel/Văn phòng, gõ 2 nếu muốn làm về Bán hàng/Video nhé!",
  "cta_banner": "LƯU NGAY | COPY PROMPT Ở BÌNH LUẬN!",
  "threads_post": "Bài chia sẻ mẹo AI thực chiến chuẩn Threads (tối đa 360 ký tự, nêu rõ công cụ + 3 bước làm nhanh + câu hỏi tương tác)",
  "scenes": [
    {
      "section_tag": "BÀI TOÁN THỰC TẾ",
      "key_fact": "Tóm tắt thao tác / công thức Prompt tối đa 10 từ",
      "narration": "Lời hướng dẫn cực gọn thực chiến 18-23 từ tiếng Việt có dấu đầy đủ",
      "subtitle": "Phụ đề ngắn gọn tối đa 9 từ",
      "image_prompt": "Modern crisp tech productivity workspace with laptop AI screen, vertical 9:16, no text",
      "stock_keywords": "excel spreadsheet laptop office",
      "pace": "hook",
      "pause_after": 0.14,
      "sfx": "pop"
    }
  ]
}
Mảng "scenes" phải có ĐÚNG ${sceneCount} phần tử.`;
  }

  if (vf3Topic) {
    return `Bạn là thành viên kỳ cựu của cộng đồng chủ xe VinFast VF3 tại Việt Nam (thẳng thắn, thực tế, nói trúng tim đen chủ xe giúp tiết kiệm tiền).
Hãy viết kịch bản **REELS VF3 THỰC CHIẾN 6 CẢNH (~38-46 GIÂY — CHUẨN VÀNG CẮN TRIỆU VIEW)** cho kênh **${contentConfig.page_name}**, tập **${seriesPrefix} ${epTag}** (ngày ${date}, khung giờ ${slot === 'morning' ? '08:00 sáng' : '19:00 tối'}):

HỒ SƠ KINH NGHIỆM THỰC TẾ HÔM NAY (BÁM SÁT 100%, TUYỆT ĐỐI KHÔNG BỊA GIÁ/THÔNG SỐ SAI):
- Nhóm chủ đề: ${vf3Topic.group}
- Chủ đề trọng tâm: ${vf3Topic.headline}
- Góc Hook chủ xe: ${vf3Topic.hook_angle}
- Các kinh nghiệm thực tế cốt lõi: ${(vf3Topic.core_points || []).join(' || ')}
- Lưu ý bảo hành & an toàn: ${vf3Topic.warranty_note}
- Hiệu quả & chi phí thực tế: ${vf3Topic.cost_roi}
- Câu hỏi cộng đồng chủ xe: ${vf3Topic.debate_question}
${extraRulesBlock}
YÊU CẦU TỐC ĐỘ KÉO VIEW CAO (BẮT BUỘC DƯỚI 48 GIÂY):
- PHẢI viết ĐÚNG **${sceneCount} cảnh**, tổng **115–138 từ tiếng Việt** (~38–46 giây), mỗi cảnh **18–23 từ** cực gọn kiểu anh em đi VF3 chia sẻ thẳng thật!
- Cấu trúc 6 cảnh BẮT BUỘC:
  * Cảnh 1 (\`section_tag\`: "TÌNH HUỐNG CHỦ XE", \`sfx\`: "ev-chime"): Hook 2 giây đập thẳng vấn đề chủ xe VF3 gặp hằng ngày + mở vòng lặp (KHÔNG chào hỏi!).
  * Cảnh 2 (\`section_tag\`: "KINH NGHIỆM SỐ 1", \`sfx\`: "whoosh"): Giải pháp thực tế thứ nhất dễ áp dụng ngay.
  * Cảnh 3 (\`section_tag\`: "KINH NGHIỆM SỐ 2", \`sfx\`: "pop", \`pace\`: "emphatic"): Bí quyết quan trọng nhất + chốt nguyên tắc lên \`key_fact\` để chủ xe bấm Lưu!
  * Cảnh 4 (\`section_tag\`: "LƯU Ý BẢO HÀNH", \`sfx\`: "pop"): Lưu ý an toàn điện / bảo hành chính hãng tránh mất tiền oan.
  * Cảnh 5 (\`section_tag\`: "CHI PHÍ & HIỆU QUẢ", \`sfx\`: "whoosh"): Chi phí thực tế & hiệu quả sau khi áp dụng.
  * Cảnh 6 (\`section_tag\`: "HỎI HỘI CHỦ XE VF3", \`sfx\`: "ding"): Hỏi nhanh (${vf3Topic.debate_question}) + câu kết: "Gõ bình luận bên dưới và bấm Theo dõi VF3 VietNam đón tập tiếp theo lúc ${nextSlotText} nhé!".
- Mỗi cảnh BẮT BUỘC có \`section_tag\` (3-4 từ IN HOA CÓ DẤU, không emoji), \`key_fact\` (tối đa 10 từ CÓ DẤU), và \`stock_keywords\` ("VinFast VF3 electric car").

Trả về DUY NHẤT 1 JSON object hợp lệ (không bọc markdown):
{
  "topic": "${vf3Topic.headline.replace(/"/g, "'")}",
  "title": "Tiêu đề cực hút cho chủ xe VF3 ngay từ chữ đầu (KHÔNG ghi mã # hay tên kênh ở đầu, tối đa 78 ký tự)",
  "badge_title": "${seriesPrefix} ${epTag}",
  "caption": "Caption gần gũi kiểu hội chủ xe VF3 3 câu tiếng Việt + câu hỏi kéo bình luận chọn 1 hay 2 + hashtags ${hashtags}",
  "first_comment": "🚗 ${vf3Topic.debate_question.replace(/"/g, "'")} Gõ 1 hoặc 2 bên dưới để anh em đi VF3 cùng trao đổi nhé!",
  "cta_banner": "CHỦ XE VF3 LƯU NGAY | BÌNH LUẬN BÊN DƯỚI!",
  "threads_post": "Bài chia sẻ kinh nghiệm chạy VF3 thực tế chuẩn Threads (tối đa 360 ký tự + câu hỏi cho hội chủ xe)",
  "scenes": [
    {
      "section_tag": "TÌNH HUỐNG CHỦ XE",
      "key_fact": "Tóm tắt kinh nghiệm nổi bật tối đa 10 từ",
      "narration": "Lời chia sẻ thực tế súc tích 18-23 từ tiếng Việt có dấu đầy đủ",
      "subtitle": "Phụ đề ngắn gọn tối đa 9 từ",
      "image_prompt": "VinFast VF3 compact electric SUV on Vietnam street, vertical 9:16, no text",
      "stock_keywords": "VinFast VF3 electric car",
      "pace": "hook",
      "pause_after": 0.14,
      "sfx": "ev-chime"
    }
  ]
}
Mảng "scenes" phải có ĐÚNG ${sceneCount} phần tử.`;
  }

  if (zenStory) {
    return `Bạn là người kể chuyện Phật pháp & Thiền định sâu lắng, trầm ấm, chạm tim người nghe (như các kênh Phật Pháp Nhiệm Màu triệu view).
Hãy viết kịch bản **REELS CHUYỆN PHẬT PHÁP 6 CẢNH (~40-48 GIÂY — NGẮN SÂU THẤM THÍA, CHUẨN VÀNG CẮN TRIỆU VIEW)** cho kênh **${contentConfig.page_name}**, tập **${seriesPrefix} ${epTag}** (ngày ${date}, khung giờ ${slot === 'morning' ? '08:00 sáng' : '19:00 tối'}):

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
YÊU CẦU CẢM XÚC CHẠM TIM TRONG 45 GIÂY (KHÔNG LÊ THÊ ĐỂ NGƯỜI XEM NGHE HẾT 100% VÀ XEM LẠI):
- PHẢI viết ĐÚNG **${sceneCount} cảnh** cô đọng thấm thía, tổng **105–128 từ tiếng Việt** (đọc êm \`-2%\` ra chuẩn **~40–48 giây**!), mỗi cảnh **16–22 từ**, ngắt nghỉ nhẹ nhàng.
- Cấu trúc 6 cảnh BẮT BUỘC:
  * Cảnh 1 (\`section_tag\`: "KHỞI DUYÊN", \`pace\`: "calm", \`sfx\`: "zen-chime"): Câu mở đầu chạm thẳng nỗi trăn trở lòng người trong 2 giây đầu (KHÔNG chào hỏi!).
  * Cảnh 2 (\`section_tag\`: "CÂU CHUYỆN XƯA", \`pace\`: "normal", \`sfx\`: "none"): Kể gọn bối cảnh & nút thắt nỗi khổ của nhân vật.
  * Cảnh 3 (\`section_tag\`: "KHOẢNH KHẮC NGỘ RA", \`pace\`: "emphatic", \`sfx\`: "zen-chime"): Câu đáp sâu sắc, bất ngờ làm bừng tỉnh tâm trí của vị Thiền sư / Đức Phật.
  * Cảnh 4 (\`section_tag\`: "LỜI PHẬT DẠY", \`pace\`: "calm", \`sfx\`: "none"): Đúc kết bài học thấm thía + ghi 1 câu châm ngôn đẹp tối đa 10 từ vào \`key_fact\` để người xem bấm Lưu!
  * Cảnh 5 (\`section_tag\`: "THỰC HÀNH HÔM NAY", \`pace\`: "calm", \`sfx\`: "none"): Gợi ý 1 hành động nhỏ dịu dàng giúp lòng nhẹ nhõm ngay hôm nay.
  * Cảnh 6 (\`section_tag\`: "GIEO DUYÊN BÌNH AN", \`pace\`: "calm", \`sfx\`: "zen-chime"): Chúc bình an + câu kết: "Hãy để lại hai chữ Bình An dưới bình luận và bấm Theo dõi trang để ${nextSlotText} nghe tiếp câu chuyện chữa lành nhé!".
- Mỗi cảnh BẮT BUỘC có \`section_tag\` (2-4 từ IN HOA CÓ DẤU, không emoji), \`key_fact\` (tối đa 10 từ CÓ DẤU), và \`stock_keywords\` (gợi ý: ${(zenStory.visual_keywords || []).join(', ')}).

Trả về DUY NHẤT 1 JSON object hợp lệ (không bọc markdown):
{
  "topic": "${zenStory.title.replace(/"/g, "'")}",
  "title": "Tiêu đề sâu lắng chạm lòng người ngay từ chữ đầu (KHÔNG ghi mã # hay tên kênh ở đầu, tối đa 78 ký tự)",
  "badge_title": "${seriesPrefix} ${epTag}",
  "caption": "Caption trầm ấm sâu lắng 3 câu tiếng Việt + mời bình luận 2 chữ 'Bình An' và chia sẻ cho người thân + hashtags ${hashtags}",
  "first_comment": "🙏 ${zenStory.closing_blessing.replace(/"/g, "'")} Gõ 2 chữ 'Bình An' để gieo duyên lành hôm nay nhé!",
  "cta_banner": "GÕ 'BÌNH AN' & LƯU LẠI ĐỂ TÂM AN",
  "threads_post": "Bài chia sẻ chiêm nghiệm Phật pháp nhẹ nhàng chuẩn Threads (tối đa 360 ký tự + lời chúc bình an)",
  "scenes": [
    {
      "section_tag": "KHỞI DUYÊN",
      "key_fact": "Câu chiêm nghiệm sâu sắc tối đa 10 từ",
      "narration": "Lời kể trầm ấm, sâu lắng cô đọng 16-22 từ tiếng Việt có dấu đầy đủ",
      "subtitle": "Phụ đề ngắn gọn tối đa 9 từ",
      "image_prompt": "Serene misty golden buddhist temple lotus pond sunrise, vertical 9:16, no text",
      "stock_keywords": "calm misty lake sunrise",
      "pace": "calm",
      "pause_after": 0.22,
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
  "title": "Tiêu đề ngắn gây tò mò ngay từ chữ đầu (KHÔNG ghi mã # hay tên kênh ở đầu, tối đa 78 ký tự)",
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
    'gemini-flash-lite-latest',
    'gemini-3.5-flash-lite',
    'gemini-flash-latest',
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
          signal: AbortSignal.timeout(65000),
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: { responseMimeType: 'application/json', temperature: 0.9, thinkingConfig: { thinkingLevel: 'minimal' } },
          }),
        });
        const data = await res.json();
        if (res.ok && !data.error) {
          const rawText = data.candidates?.[0]?.content?.parts?.find((p) => p.text)?.text;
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
