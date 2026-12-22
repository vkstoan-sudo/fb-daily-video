/**
 * Script chạy tự động trên Cloud (GitHub Actions) để:
 *  1. Đọc config/content.json và output/history.json (tránh trùng chủ đề)
 *  2. Gọi Gemini API (GEMINI_API_KEY - khuyên dùng, có gói miễn phí)
 *     hoặc OpenAI API (OPENAI_API_KEY) để viết kịch bản video Reels 9:16 tiếng Việt
 *  3. Tự động tạo 4 ảnh minh họa 9:16 (Gemini Image / OpenAI / fallback an toàn)
 *  4. Lưu vào output/<YYYY-MM-DD>/script.json sẵn sàng cho render-video.mjs
 *
 * Cách dùng:
 *  node scripts/generate-daily.mjs --date 2026-12-23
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

function parseArgs(argv) {
  const opts = { date: getTodayVN() };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--date' && argv[i + 1]) {
      opts.date = argv[++i];
    }
  }
  return opts;
}

// Tạo prompt chuẩn để AI xuất JSON kịch bản Facebook Reels tiếng Việt
function buildScriptPrompt({ date, contentConfig, previousTopics }) {
  const sceneCount = contentConfig.scene_count || 4;
  const hashtags = (contentConfig.default_hashtags || []).join(' ');
  const recentList = previousTopics.length > 0
    ? previousTopics.slice(-40).map((t, i) => `${i + 1}. ${t}`).join('\n')
    : '(Chưa có bài nào)';

  return `Bạn là chuyên gia sáng tạo nội dung Facebook Reels tiếng Việt.
Hãy tạo 1 kịch bản video ngắn cho ngày ${date} theo cấu hình sau:
- Ngách nội dung (niche): ${contentConfig.niche || 'Mẹo AI và công nghệ'}
- Đối tượng khán giả: ${contentConfig.target_audience || 'Người đi làm tại Việt Nam'}
- Phong cách: ${contentConfig.tone || 'Súc tích, dễ hiểu, hook mạnh trong 3 giây đầu'}
- Thời lượng mục tiêu: khoảng ${contentConfig.duration_target_seconds || 35} giây (${sceneCount} cảnh)
- CTA cuối bài: ${contentConfig.cta || 'Theo dõi trang để nhận thêm mẹo hay mỗi sáng lúc 08:00 nhé!'}
- Hashtags mặc định: ${hashtags}
- Phong cách ảnh minh họa (visual_style): ${contentConfig.visual_style || 'Modern vibrant minimalist 3D digital illustration, vertical 9:16 portrait composition, clean lighting, no text inside the image'}

Các chủ đề ĐÃ ĐĂNG trước đây (tuyệt đối KHÔNG trùng lặp):
${recentList}

Hãy trả về DUY NHẤT một JSON object hợp lệ (không bọc markdown) đúng cấu trúc sau:
{
  "topic": "Chủ đề ngắn gọn (10-15 từ, tiếng Việt)",
  "title": "Tiêu đề hấp dẫn cho video (tiếng Việt)",
  "badge_title": "NHÃN NGẮN 3-5 TỪ IN HOA",
  "caption": "Caption đăng Facebook Reels cuốn hút bằng tiếng Việt, có xuống dòng thoáng mắt, 2-4 emoji, kèm CTA và hashtags mặc định ở cuối",
  "scenes": [
    {
      "narration": "Lời đọc tiếng Việt tự nhiên cho cảnh này (khoảng 18-26 từ, khoảng 7-9 giây khi đọc)",
      "subtitle": "Phụ đề ngắn gọn nổi bật hiển thị trên màn hình (tối đa 12 từ tiếng Việt)",
      "image_prompt": "Detailed English visual prompt matching visual_style, vertical 9:16 portrait, NO text or letters anywhere in the image"
    }
  ]
}
Lưu ý: Mảng "scenes" phải có đúng ${sceneCount} phần tử. Cảnh 1 là Hook mạnh, cảnh 2-${sceneCount - 1} là giá trị cốt lõi cụ thể, cảnh ${sceneCount} là chốt ý + kêu gọi theo dõi.`;
}

// Gọi Gemini REST API (tự động thử lần lượt các model mới đang hoạt động) để sinh JSON kịch bản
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
          temperature: 0.9,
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

// Gọi OpenAI Chat Completions API (dự phòng nếu dùng OPENAI_API_KEY)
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
      temperature: 0.9,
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

// Sinh ảnh 9:16 bằng Gemini Image API (nếu có quyền), fallback sang OpenAI Image nếu có
async function generateSceneImage({ imagePrompt, outputPath, geminiKey, openaiKey }) {
  // Ưu tiên 1: Gemini native image generation (tự động thử các model ảnh mới đang hỗ trợ)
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
            generationConfig: {
              responseModalities: ['IMAGE'],
            },
          }),
        });
        const data = await res.json();
        const parts = data.candidates?.[0]?.content?.parts || [];
        const imgPart = parts.find((p) => p.inlineData?.data);
        if (res.ok && imgPart?.inlineData?.data) {
          fs.writeFileSync(outputPath, Buffer.from(imgPart.inlineData.data, 'base64'));
          return outputPath;
        }
      } catch (err) {
        console.warn(`  [Ảnh/Gemini ${imgModel}] Bỏ qua lỗi tạo ảnh: ${err.message}`);
      }
    }
  }

  // Ưu tiên 2: OpenAI Images API (nếu có OPENAI_API_KEY)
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
    } catch (err) {
      console.warn(`  [Ảnh/OpenAI] Bỏ qua lỗi tạo ảnh: ${err.message}`);
    }
  }

  // Ưu tiên 3: Pollinations.ai (miễn phí, không cần API key) cho ảnh minh họa dọc 9:16
  try {
    const seed = Math.floor(Math.random() * 1_000_000);
    const pollPrompt = `${imagePrompt}, vertical 9:16 composition, vibrant high quality 3d illustration, no text`;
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

  // Fallback an toàn: trả về null để render-video.mjs dùng nền gradient hiện đại
  return null;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const geminiKey = (process.env.GEMINI_API_KEY || '').trim();
  const openaiKey = (process.env.OPENAI_API_KEY || '').trim();

  if (!geminiKey && !openaiKey) {
    throw new Error(
      'Thiếu GEMINI_API_KEY (khuyên dùng, miễn phí tại aistudio.google.com) hoặc OPENAI_API_KEY trong biến môi trường / GitHub Secrets.'
    );
  }

  const contentConfigPath = path.join(ROOT_DIR, 'config', 'content.json');
  const historyPath = path.join(ROOT_DIR, 'output', 'history.json');
  const contentConfig = JSON.parse(fs.readFileSync(contentConfigPath, 'utf8'));
  const history = fs.existsSync(historyPath)
    ? JSON.parse(fs.readFileSync(historyPath, 'utf8'))
    : { posts: [] };
  const previousTopics = (history.posts || []).map((p) => p.topic).filter(Boolean);

  const prompt = buildScriptPrompt({ date: opts.date, contentConfig, previousTopics });

  console.log(`🧠 Đang tạo kịch bản Reels cho ngày ${opts.date} (${geminiKey ? 'Gemini API' : 'OpenAI API'})...`);
  const generated = geminiKey
    ? await generateScriptWithGemini(prompt, geminiKey)
    : await generateScriptWithOpenAI(prompt, openaiKey);

  if (!Array.isArray(generated.scenes) || generated.scenes.length === 0) {
    throw new Error('Kịch bản AI trả về không có mảng scenes hợp lệ.');
  }

  const dayDir = path.join(ROOT_DIR, 'output', opts.date);
  fs.mkdirSync(dayDir, { recursive: true });

  // Tạo ảnh minh họa cho từng cảnh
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

  const scriptData = {
    date: opts.date,
    topic: generated.topic,
    title: generated.title,
    badge_title: generated.badge_title || 'MẸO HAY MỖI NGÀY',
    voice: contentConfig.voice || 'vi-VN-HoaiMyNeural',
    speech_rate: contentConfig.speech_rate || '+5%',
    caption: generated.caption,
    scenes: generated.scenes,
  };

  const scriptPath = path.join(dayDir, 'script.json');
  fs.writeFileSync(scriptPath, JSON.stringify(scriptData, null, 2), 'utf8');
  console.log(`✅ Đã tạo kịch bản ngày ${opts.date}: "${scriptData.topic}"`);
  console.log(`   - File: ${scriptPath}`);
}

main().catch((err) => {
  console.error('❌ Lỗi khi sinh nội dung hằng ngày:', err.message);
  process.exit(1);
});
