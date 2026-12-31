/**
 * Biên tập nội dung Điểm Tin Viral 24/7 (từ tin đang gây sốt trên Google Trends VN & MXH/báo chí lớn):
 *  1. Quét chủ đề đang gây sốt + tải 1-5 ảnh THẬT CHÍNH XÁC của chính sự việc đó (viral-data.mjs)
 *  2. Gọi Gemini biên tập lại sáng tạo 100% (tuyệt đối không copy nguyên văn báo gốc):
 *     - Thẻ Ảnh Tin Nóng 1080x1080 (kiểu BeatVN/Theanh28) kèm ảnh gốc sắc nét + câu hỏi 2 phe kéo bình luận
 *     - Kịch bản Reels/Shorts 9:16 (5 cảnh, ~40-50s) chuẩn công thức Hook 3 giây + Vòng lặp mở + Bình luận 2 chiều
 *  3. Nếu bài gốc có ít hơn 5 ảnh, bổ sung ảnh đúng ngữ cảnh qua visual-engine.mjs (0% Picsum ngẫu nhiên!)
 *
 * Cách dùng:
 *  node scripts/generate-viral.mjs --channel tin-viral --date 2026-12-27 --slot morning
 */

import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import {
  ROOT_DIR,
  getTodayVN,
  getDefaultSlotVN,
  loadChannelConfig,
  resolveHistoryPath,
  resolveRunKey,
} from './channel-utils.mjs';
import { fetchTrendingViralStory } from './viral-data.mjs';
import { resolveContextualImage } from './visual-engine.mjs';
import { resolveStockMotionVideo } from './video-stock-engine.mjs';

dotenv.config({ path: path.join(ROOT_DIR, '.env') });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseArgs(argv) {
  const opts = { channel: 'tin-viral', date: getTodayVN(), slot: getDefaultSlotVN() };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--channel' && argv[i + 1]) opts.channel = argv[++i];
    else if (argv[i] === '--date' && argv[i + 1]) opts.date = argv[++i];
    else if (argv[i] === '--slot' && argv[i + 1]) opts.slot = argv[++i];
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
          signal: AbortSignal.timeout(65000),
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: { responseMimeType: 'application/json', temperature: 0.82, thinkingConfig: { thinkingLevel: 'minimal' } },
          }),
        });
        const data = await res.json();
        const raw = data.candidates?.[0]?.content?.parts?.find((p) => p.text)?.text;
        if (res.ok && !data.error && raw) {
          console.log(`  [Gemini Viral] Dùng model: ${model}`);
          return parseModelJson(raw);
        }
        lastErr = `Model ${model}: HTTP ${res.status}`;
      } catch (err) {
        lastErr = `Model ${model}: ${err.message}`;
      }
    }
  }
  throw new Error(`Gemini Viral API lỗi: ${lastErr}`);
}

function buildViralPrompt({ dateVN, slot, story, contentConfig }) {
  const nextSlot = slot === 'morning' ? '20:30 tối nay' : '09:30 sáng mai';
  return `Bạn là tổng biên tập kênh tin tức xu hướng mạng xã hội hàng đầu Việt Nam (**${contentConfig.page_name}** — phong cách sắc bén, nhanh gọn, khách quan 2 chiều, cực cuốn như BeatVN / VTV24 / Theanh28).

SỰ VIỆC ĐANG GÂY SỐT THẬT HÔM NAY (${dateVN}):
${story.real_facts}

QUY TẮC BẮT BUỘC:
1. BIÊN TẬP LẠI SÁNG TẠO 100% bằng văn phong kể chuyện & bình luận khách quan của riêng bạn — TUYỆT ĐỐI KHÔNG sao chép nguyên văn bài gốc, GIỮ CHÍNH XÁC TUYỆT ĐỐI mọi con số (tháng/năm/số tiền/địa danh) trong tin gốc, KHÔNG bịa thêm chi tiết không có, KHÔNG công kích bôi nhọ cá nhân.
2. Áp dụng chuẩn VIDEO TRIỆU VIEW:
   - Cảnh 1 (Hook 3 giây vàng): CẤM chào hỏi ("Xin chào...", "Hôm nay..."). Tung thẳng chi tiết bất ngờ/con số gây sốt nhất + gài Vòng lặp mở (Open Loop) khiến người xem phải xem tiếp phản ứng trái chiều của dân mạng!
   - Cảnh 2: Tóm gọn diễn biến thật súc tích, dễ hiểu.
   - Cảnh 3: Phản ứng 2 phe trái chiều của cộng đồng mạng (Phe 1 ủng hộ/đồng cảm — Phe 2 phản biện/lo ngại).
   - Cảnh 4: Góc nhìn sâu sắc / bài học thực tế rút ra cho người xem.
   - Cảnh 5: Câu hỏi bình chọn 1 vs 2 siêu dễ comment + kêu gọi Thích & Theo dõi đón bản tin tiếp theo lúc **${nextSlot}**.
3. BẮT BUỘC 100% TIẾNG VIỆT CÓ DẤU ĐẦY ĐỦ trong mọi trường tiếng Việt (trừ stock_keywords viết 2-3 từ tiếng Anh sát đúng bối cảnh sự việc). KHÔNG dùng emoji trong card_headline, card_subtext, badge_title, cta_banner!

Trả về DUY NHẤT 1 JSON object hợp lệ:
{
  "badge_tag": "NHÃN NGẮN IN HOA (tối đa 5 từ, ví dụ: TIN NÓNG MXH | ĐANG GÂY SỐT)",
  "card_headline": "Tiêu đề giật tít khách quan, sắc bén in cực to trên Thẻ Ảnh 1080x1080 (10-15 từ tiếng Việt CÓ DẤU, KHÔNG emoji)",
  "card_subtext": "1 câu tóm tắt điểm nóng + câu hỏi 2 phe in dưới tiêu đề Thẻ Ảnh (14-22 từ tiếng Việt CÓ DẤU, KHÔNG emoji)",
  "source_label": "Tổng hợp nguồn: ${story.source_name}",
  "card_caption": "Caption đăng kèm Thẻ Ảnh Tin Nóng 1080x1080 trên Facebook (3-4 câu biên tập hấp dẫn + câu hỏi 2 phe kéo bình luận + ghi nguồn ${story.source_name} + hashtags ${(contentConfig.default_hashtags || []).join(' ')})",
  "reel": {
    "title": "ĐIỂM TIN VIRAL: Tiêu đề hấp dẫn ngắn gọn cho Reels & YouTube Shorts (dưới 88 ký tự)",
    "caption": "Caption đăng Facebook Reels & YouTube Shorts kèm câu hỏi bình chọn 1 vs 2 + nguồn ${story.source_name} + hashtags ${(contentConfig.default_hashtags || []).join(' ')}",
    "first_comment": "Bình luận mở đầu dạng chọn phe 1 vs 2 cực cuốn để kích thích tranh luận văn minh",
    "cta_banner": "BẠN CHỌN PHE 1 HAY 2? BÌNH LUẬN NGAY!",
    "scenes": [
      {
        "narration": "Hook 3 giây cực mạnh + vòng lặp mở (18-26 từ tiếng Việt)",
        "subtitle": "Tiêu đề Hook 3 giây cực gọn (tối đa 8 từ tiếng Việt CÓ DẤU)",
        "stock_keywords": "2-3 English keywords matching this exact story",
        "pace": "hook",
        "pause_after": 0.16,
        "sfx": "stinger"
      },
      {
        "narration": "Toàn cảnh diễn biến thật ngắn gọn, sắc nét (20-28 từ tiếng Việt)",
        "subtitle": "Tóm tắt ngắn cảnh 2 (tối đa 8 từ)",
        "stock_keywords": "2-3 English keywords matching this exact story",
        "pace": "normal",
        "pause_after": 0.16,
        "sfx": "whoosh"
      },
      {
        "narration": "Cộng đồng mạng chia 2 luồng ý kiến trái chiều ra sao (22-30 từ tiếng Việt)",
        "subtitle": "Dân mạng tranh luận 2 chiều",
        "stock_keywords": "people smartphone social media debate",
        "pace": "emphatic",
        "pause_after": 0.16,
        "sfx": "pop"
      },
      {
        "narration": "Góc nhìn thực tế / bài học đắt giá đằng sau cơn sốt này (20-28 từ tiếng Việt)",
        "subtitle": "Góc nhìn đáng suy ngẫm",
        "stock_keywords": "2-3 English keywords matching lesson of this story",
        "pace": "normal",
        "pause_after": 0.16,
        "sfx": "whoosh"
      },
      {
        "narration": "Đặt câu hỏi bình chọn 1 hay 2 cực gọn + BẮT BUỘC chốt bằng giọng đọc kêu gọi Follow rõ ràng: 'Bấm Theo dõi Điểm Tin Viral ngay để ${nextSlot} không bỏ lỡ tin nóng tiếp theo nhé!' (22-30 từ)",
        "subtitle": "Bạn đứng về phe nào?",
        "stock_keywords": "2-3 English keywords matching this story",
        "pace": "emphatic",
        "pause_after": 0.22,
        "sfx": "ding"
      }
    ]
  }
}`;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const cfg = loadChannelConfig(opts.channel);
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) throw new Error('Thiếu GEMINI_API_KEY.');

  const runKey = resolveRunKey(opts.channel, opts.date, opts.slot);
  const dayDir = path.join(ROOT_DIR, 'output', runKey);
  const assetsDir = path.join(dayDir, 'assets');
  fs.mkdirSync(assetsDir, { recursive: true });

  const histPath = resolveHistoryPath(cfg);
  const hist = fs.existsSync(histPath) ? JSON.parse(fs.readFileSync(histPath, 'utf8')) : { posts: [] };
  const recentTitles = (Array.isArray(hist.posts) ? hist.posts : [])
    .slice(-50)
    .map((p) => p.story_title || p.title || '')
    .filter(Boolean);

  console.log(`🔥 [1/3] Đang quét chủ đề đang gây sốt MXH Việt Nam & tải ảnh thật gốc (${runKey})...`);
  const story = await fetchTrendingViralStory({ recentTitles, assetsDir });
  console.log(`  ✅ Đã chọn tin viral: ${story.title}`);
  console.log(`     Nguồn: ${story.source_name} | Tải được ${story.exact_photos.length} ảnh THẬT chính xác của sự việc!`);

  console.log(`🧠 [2/3] Đang biên tập sáng tạo (Thẻ Ảnh Tin Nóng + Reels bình luận 2 chiều)...`);
  const dateDisplay = opts.date.split('-').reverse().join('/');
  const aiPlan = await callGeminiJson(
    buildViralPrompt({ dateVN: dateDisplay, slot: opts.slot, story, contentConfig: cfg }),
    apiKey
  );

  // Gán 100% ảnh THẬT CHÍNH XÁC của sự việc vào các cảnh Reels trước; nếu bài gốc < 5 ảnh mới bù thêm ảnh đúng ngữ cảnh!
  console.log(`🖼️ [3/3] Đang phân bổ ảnh chính xác cho 5 cảnh Reels...`);
  const scenes = Array.isArray(aiPlan.reel?.scenes) ? aiPlan.reel.scenes : [];
  const exactPhotos = story.exact_photos || [];
  const imgState = {};

  for (let i = 0; i < scenes.length; i++) {
    if (i < exactPhotos.length) {
      scenes[i].image_path = exactPhotos[i].relPath;
      scenes[i].image_source = `ExactStoryPhoto/${exactPhotos[i].fileName}`;
      console.log(`   [Cảnh ${i + 1}/${scenes.length}] ✅ Ảnh gốc chính xác: ${exactPhotos[i].fileName} (${exactPhotos[i].kb}KB)`);
    } else if (i === scenes.length - 1 && exactPhotos.length > 0) {
      // Cảnh chốt lặp lại ảnh chính đắt giá nhất của sự việc (nhưng đổi hướng camera Ken Burns!)
      scenes[i].image_path = exactPhotos[0].relPath;
      scenes[i].image_source = `ExactStoryHero/${exactPhotos[0].fileName}`;
      console.log(`   [Cảnh ${i + 1}/${scenes.length}] ✅ Ảnh gốc chính (góc camera khác): ${exactPhotos[0].fileName}`);
    } else {
      const motionClip = await resolveStockMotionVideo({
        channelId: opts.channel,
        sceneIndex: i,
        stockKeywords: scenes[i].stock_keywords,
        destMp4Path: path.join(assetsDir, `vid-${i}.mp4`),
        state: imgState,
      });
      if (motionClip) {
        scenes[i].video_path = `assets/${motionClip.fileName}`;
        scenes[i].image_source = motionClip.source;
        console.log(`   [Cảnh ${i + 1}/${scenes.length}] 🎬 Video chuyển động thật bổ trợ: ${motionClip.source} (${motionClip.mb}MB)`);
        continue;
      }
      const ctxImg = await resolveContextualImage({
        channelId: opts.channel,
        sceneIndex: i,
        stockKeywords: scenes[i].stock_keywords,
        imagePrompt: scenes[i].subtitle,
        destBasePath: path.join(assetsDir, `ctx-${i}`),
        preferLandscape: false,
        state: imgState,
      });
      if (ctxImg) {
        scenes[i].image_path = `assets/${ctxImg.fileName}`;
        scenes[i].image_source = ctxImg.source;
        console.log(`   [Cảnh ${i + 1}/${scenes.length}] 🖼️ Ảnh ngữ cảnh bổ trợ: ${ctxImg.source} (${ctxImg.kb}KB)`);
      } else if (exactPhotos.length > 0) {
        const pick = exactPhotos[i % exactPhotos.length];
        scenes[i].image_path = pick.relPath;
        scenes[i].image_source = `ExactStoryFallback/${pick.fileName}`;
      }
    }
  }

  // Lưu cả viral.json (cho Thẻ Ảnh 1080x1080 + đăng bài) và script.json (tương thích thẳng với render-video.mjs bản Pro CapCut!)
  const viralData = {
    channel: opts.channel,
    page_name: cfg.page_name,
    date: opts.date,
    date_display: dateDisplay,
    slot: opts.slot,
    run_key: runKey,
    story,
    hero_photo: exactPhotos[0]?.relPath || '',
    badge_tag: aiPlan.badge_tag || 'TIN NÓNG MXH | ĐANG GÂY SỐT',
    card_headline: aiPlan.card_headline || story.title,
    card_subtext: aiPlan.card_subtext || '',
    source_label: aiPlan.source_label || `Tổng hợp nguồn: ${story.source_name}`,
    card_caption: aiPlan.card_caption || '',
    reel: { ...(aiPlan.reel || {}), scenes },
  };

  const scriptCompat = {
    channel: opts.channel,
    topic: story.title,
    title: aiPlan.reel?.title || `ĐIỂM TIN VIRAL: ${story.title}`,
    badge_title: aiPlan.badge_tag || 'ĐIỂM TIN VIRAL',
    caption: aiPlan.reel?.caption || aiPlan.card_caption || story.title,
    first_comment: aiPlan.reel?.first_comment || cfg.first_comment_fallback,
    cta_banner: aiPlan.reel?.cta_banner || 'BẠN CHỌN PHE NÀO? BÌNH LUẬN NGAY!',
    voice: cfg.voice,
    speech_rate: cfg.speech_rate,
    scenes,
  };

  fs.writeFileSync(path.join(dayDir, 'viral.json'), JSON.stringify(viralData, null, 2), 'utf8');
  fs.writeFileSync(path.join(dayDir, 'script.json'), JSON.stringify(scriptCompat, null, 2), 'utf8');
  console.log(`✅ Đã biên tập xong Điểm Tin Viral: output/${runKey}/viral.json & script.json!`);
}

main().catch((err) => {
  console.error('❌ Lỗi biên tập Điểm Tin Viral:', err.message);
  process.exit(1);
});
