/**
 * Script chạy tự động trên Cloud (GitHub Actions) để:
 *  1. Đọc config/content.json và output/history.json (tính số tập Series tự động + tránh trùng chủ đề)
 *  2. Gọi Gemini API (hoặc OpenAI API) viết kịch bản Viral Reels 5 cảnh (~30s):
 *     - Cảnh 1: Scroll-stopper Hook 3 giây đầu (không chào hỏi dài dòng)
 *     - Cảnh 2-4: 3 ý thực chiến nhanh, dễ áp dụng ngay
 *     - Cảnh 5: Câu hỏi kéo bình luận + CTA Follow đón xem Tập kế tiếp
 *  3. Tự động tạo ảnh minh họa dọc 9:16 cho từng cảnh
 *  4. Lưu vào output/<YYYY-MM-DD>-<slot>/script.json
 *
 * Cách dùng:
 *  node scripts/generate-daily.mjs --date 2026-12-22 --slot evening
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

dotenv.config({ path: path.join(ROOT_DIR, '.env') });

function getTodayVN() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function getDefaultSlotVN() {
  const hourStr = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    hour12: false,
  }).format(new Date());
  const hour = parseInt(hourStr, 10);
  return hour < 14 ? 'morning' : 'evening';
}

function parseArgs(argv) {
  const opts = {
    date: getTodayVN(),
    slot: getDefaultSlotVN(),
  };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--date' && argv[i + 1]) {
      opts.date = argv[++i];
    } else if (argv[i] === '--slot' && argv[i + 1]) {
      opts.slot = argv[++i];
    }
  }
  return opts;
}

function resolveRunKey(date, slot) {
  return slot && slot !== 'none' ? `${date}-${slot}` : date;
}

// Tạo prompt chuẩn viral Reels tiếng Việt để tăng tỷ lệ xem hết, bình luận và theo dõi (Follow)
function buildScriptPrompt({ date, slot, episodeNumber, contentConfig, previousTopics }) {
  const sceneCount = contentConfig.scene_count || 5;
  const seriesPrefix = contentConfig.series_prefix || 'MẸO AI';
  const epTag = `#${String(episodeNumber).padStart(2, '0')}`;
  const nextEpTag = `#${String(episodeNumber + 1).padStart(2, '0')}`;
  const nextSlotText = slot === 'morning' ? '19:00 tối nay' : '08:00 sáng mai';
  const hashtags = (contentConfig.default_hashtags || []).join(' ');
  const recentList =
    previousTopics.length > 0
      ? previousTopics.slice(-50).map((t, i) => `${i + 1}. ${t}`).join('\n')
      : '(Chưa có bài nào)';

  return `Bạn là chuyên gia sáng tạo nội dung Facebook Reels viral bằng tiếng Việt chuyên kéo Follow tự nhiên.
Hãy viết kịch bản cho tập Series **${seriesPrefix} ${epTag}** (ngày ${date}, khung giờ ${slot === 'morning' ? '08:00 sáng' : '19:00 tối'}):

Thông tin kênh:
- Ngách nội dung: ${contentConfig.niche}
- Đối tượng khán giả: ${contentConfig.target_audience}
- Phong cách: ${contentConfig.tone}
- Thời lượng mục tiêu: ~${contentConfig.duration_target_seconds || 30} giây với đúng ${sceneCount} cảnh cắt nhanh (mỗi cảnh 5-6 giây để giữ nhịp cao, tăng tỷ lệ xem hết)
- CTA chuẩn: ${contentConfig.cta}
- Hashtags mặc định: ${hashtags}
- Phong cách ảnh minh họa: ${contentConfig.visual_style}

Các chủ đề ĐÃ ĐĂNG trước đây (tuyệt đối KHÔNG lặp lại ý tưởng):
${recentList}

QUY TẮC VIRAL REELS BẮT BUỘC:
1. Cảnh 1 (Hook 3 giây đầu): TUYỆT ĐỐI KHÔNG nói "Xin chào", "Hôm nay mình sẽ...". Vào thẳng một câu gây sốc/tò mò hoặc đánh đúng nỗi đau công việc (10-14 từ tiếng Việt). Ví dụ kiểu: "90% người dùng AI đang lãng phí 2 tiếng mỗi ngày vì bỏ qua mẹo này!"
2. Cảnh 2 đến Cảnh ${sceneCount - 1}: Đưa ra giải pháp CỤ THỂ, có tên công cụ / mẫu câu prompt / con số rõ ràng để người xem muốn LƯU LẠI (Save) hoặc XEM LẠI (Rewatch). Mỗi cảnh ngắn gọn 14-19 từ.
3. Cảnh ${sceneCount} (CTA kéo Comment & Follow): Đặt 1 câu hỏi cực ngắn để kích thích bình luận + nhắc lưu video và bấm Theo dõi để xem tập **${seriesPrefix} ${nextEpTag}** vào **${nextSlotText}**!
4. Caption Facebook:
   - Dòng 1 là câu hook giật tít ngắn gọn + emoji.
   - 3 gạch đầu dòng tóm tắt giá trị cốt lõi.
   - 1 câu hỏi mở dễ trả lời để kéo bình luận (ví dụ: "Bạn đang dùng công cụ AI nào nhiều nhất? Comment bên dưới nhé 👇").
   - Dòng kêu gọi Follow cho tập ${nextEpTag} lúc ${nextSlotText} + hashtags mặc định.

Trả về DUY NHẤT một JSON object hợp lệ (không bọc markdown):
{
  "topic": "Chủ đề ngắn gọn (10-15 từ tiếng Việt)",
  "title": "${seriesPrefix} ${epTag}: Tiêu đề hấp dẫn ngắn gọn",
  "badge_title": "${seriesPrefix} ${epTag}",
  "caption": "Caption đăng Facebook Reels cuốn hút theo đúng quy tắc trên",
  "scenes": [
    {
      "narration": "Lời đọc tiếng Việt dứt khoát, tự nhiên, tốc độ nhanh cho cảnh này",
      "subtitle": "Phụ đề nổi bật trên màn hình (tối đa 10 từ tiếng Việt, súc tích, dễ đọc lướt)",
      "image_prompt": "Detailed English visual prompt matching visual_style, vertical 9:16 portrait, high contrast, strictly NO text or letters anywhere in the image"
    }
  ]
}
Mảng "scenes" phải có ĐÚNG ${sceneCount} phần tử.`;
}

// Gọi Gemini REST API (ưu tiên gemini-flash-latest đã xác thực ổn định)
async function generateScriptWithGemini(prompt, apiKey) {
  const candidates = [
    process.env.GEMINI_TEXT_MODEL,
    'gemini-flash-latest',
    'gemini-flash-lite-latest',
    'gemini-3.5-flash-lite',
    'gemini-3.5-flash',
  ].filter(Boolean);

  let lastError = null;
  for (const model of candidates) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.95,
        },
      }),
    });
    const data = await res.json();
    if (res.ok && !data.error) {
      const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text;
      if (rawText) {
        console.log(`  [Gemini Text] Dùng model: ${model}`);
        return JSON.parse(rawText);
      }
    }
    lastError = `Model ${model}: ${JSON.stringify(data.error || data)}`;
    console.warn(`  [Gemini Text] Model ${model} không khả dụng (${res.status}), thử model kế tiếp...`);
  }

  throw new Error(`Lỗi Gemini Text API: ${lastError}`);
}

// Dự phòng OpenAI Chat Completions API nếu dùng OPENAI_API_KEY
async function generateScriptWithOpenAI(prompt, apiKey) {
  const model = process.env.OPENAI_TEXT_MODEL || 'gpt-4o-mini';
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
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
  if (!res.ok || data.error) {
    throw new Error(`Lỗi OpenAI Text API: ${JSON.stringify(data.error || data)}`);
  }

  const rawText = data.choices?.[0]?.message?.content;
  if (!rawText) {
    throw new Error('OpenAI không trả về nội dung kịch bản.');
  }
  return JSON.parse(rawText);
}

// Sinh ảnh minh họa dọc 9:16 (Gemini Image -> OpenAI Image -> Pollinations miễn phí -> fallback nền gradient)
async function generateSceneImage({ imagePrompt, outputPath, geminiKey, openaiKey }) {
  if (geminiKey) {
    const imgModels = [
      process.env.GEMINI_IMAGE_MODEL,
      'gemini-3.1-flash-image',
      'gemini-3.1-flash-lite-image',
      'gemini-nano-banana-3',
    ].filter(Boolean);

    for (const imgModel of imgModels) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${imgModel}:generateContent?key=${encodeURIComponent(geminiKey)}`;
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: `${imagePrompt}. Aspect ratio 9:16 vertical portrait, strictly no text.` }] }],
            generationConfig: { responseModalities: ['IMAGE'] },
          }),
        });
        const data = await res.json();
        const parts = data.candidates?.[0]?.content?.parts || [];
        const imgPart = parts.find((p) => p.inlineData?.data);
        if (res.ok && imgPart?.inlineData?.data) {
          fs.writeFileSync(outputPath, Buffer.from(imgPart.inlineData.data, 'base64'));
          return outputPath;
        }
      } catch {
        // Thử nguồn tiếp theo
      }
    }
  }

  if (openaiKey) {
    try {
      const res = await fetch('https://api.openai.com/v1/images/generations', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${openaiKey}`,
        },
        body: JSON.stringify({
          model: process.env.OPENAI_IMAGE_MODEL || 'gpt-image-1',
          prompt: `${imagePrompt}. Vertical 9:16 portrait composition, strictly no text.`,
          size: '1024x1536',
        }),
      });
      const data = await res.json();
      const b64 = data.data?.[0]?.b64_json;
      if (res.ok && b64) {
        fs.writeFileSync(outputPath, Buffer.from(b64, 'base64'));
        return outputPath;
      }
    } catch {
      // Thử nguồn tiếp theo
    }
  }

  // Nguồn miễn phí Pollinations.ai (không cần API key)
  try {
    const seed = Math.floor(Math.random() * 1_000_000);
    const pollPrompt = `${imagePrompt}, vertical 9:16 composition, vibrant high contrast 3d illustration, no text`;
    const pollUrl = `https://image.pollinations.ai/prompt/${encodeURIComponent(pollPrompt)}?width=1080&height=1920&nologo=true&seed=${seed}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 35000);
    const res = await fetch(pollUrl, { signal: controller.signal });
    clearTimeout(timer);
    const ct = res.headers.get('content-type') || '';
    if (res.ok && ct.startsWith('image/')) {
      const arrBuf = await res.arrayBuffer();
      if (arrBuf.byteLength > 10000) {
        fs.writeFileSync(outputPath, Buffer.from(arrBuf));
        return outputPath;
      }
    }
  } catch (err) {
    console.warn(`  [Ảnh/Pollinations] Bỏ qua lỗi tạo ảnh: ${err.message}`);
  }

  return null;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const runKey = resolveRunKey(opts.date, opts.slot);
  const geminiKey = (process.env.GEMINI_API_KEY || '').trim();
  const openaiKey = (process.env.OPENAI_API_KEY || '').trim();

  if (!geminiKey && !openaiKey) {
    throw new Error(
      'Thiếu GEMINI_API_KEY hoặc OPENAI_API_KEY trong biến môi trường / GitHub Secrets.'
    );
  }

  const contentConfigPath = path.join(ROOT_DIR, 'config', 'content.json');
  const historyPath = path.join(ROOT_DIR, 'output', 'history.json');
  const contentConfig = JSON.parse(fs.readFileSync(contentConfigPath, 'utf8'));
  const history = fs.existsSync(historyPath)
    ? JSON.parse(fs.readFileSync(historyPath, 'utf8'))
    : { posts: [] };
  const posts = Array.isArray(history.posts) ? history.posts : [];
  const previousTopics = posts.map((p) => p.topic).filter(Boolean);
  const episodeNumber = posts.length + 1;

  const prompt = buildScriptPrompt({
    date: opts.date,
    slot: opts.slot,
    episodeNumber,
    contentConfig,
    previousTopics,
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

  for (let i = 0; i < generated.scenes.length; i++) {
    const scene = generated.scenes[i];
    const idx = i + 1;
    const imgFileName = `scene-${idx}.png`;
    const imgFullPath = path.join(dayDir, imgFileName);

    if (scene.image_prompt) {
      console.log(`🎨 [${idx}/${generated.scenes.length}] Đang tạo ảnh minh họa 9:16...`);
      const saved = await generateSceneImage({
        imagePrompt: scene.image_prompt,
        outputPath: imgFullPath,
        geminiKey,
        openaiKey,
      });
      if (saved) {
        scene.image_path = imgFileName;
      }
    }
  }

  const seriesPrefix = contentConfig.series_prefix || 'MẸO AI';
  const epTag = `#${String(episodeNumber).padStart(2, '0')}`;
  const scriptData = {
    date: opts.date,
    slot: opts.slot,
    run_key: runKey,
    episode: episodeNumber,
    topic: generated.topic,
    title: generated.title,
    badge_title: generated.badge_title || `${seriesPrefix} ${epTag}`,
    voice: contentConfig.voice || 'vi-VN-HoaiMyNeural',
    speech_rate: contentConfig.speech_rate || '+10%',
    caption: generated.caption,
    scenes: generated.scenes,
  };

  const scriptPath = path.join(dayDir, 'script.json');
  fs.writeFileSync(scriptPath, JSON.stringify(scriptData, null, 2), 'utf8');
  console.log(`✅ Đã tạo kịch bản ${scriptData.badge_title} (${runKey}): "${scriptData.topic}"`);
  console.log(`   - File: ${scriptPath}`);
}

main().catch((err) => {
  console.error('❌ Lỗi khi sinh nội dung hằng ngày:', err.message);
  process.exit(1);
});
