/**
 * Tạo kịch bản Review Đồ Gia Dụng Thông Minh & Đồ Tiện Ích khớp 1-1 với sản phẩm Shopee Affiliate:
 *  1. Chọn sản phẩm tiếp theo từ config/gadget-catalog.json -> tải clip đập hộp/test thật từ Bilibili
 *  2. Cắt đoạn demo đắt giá nhất (<= 58s) -> gửi Gemini Multimodal XEM TRỰC TIẾP VIDEO
 *  3. Sinh kịch bản Review lồng tiếng Việt + Vietsub 100% có dấu (có kiểm định tự động chặn không dấu & chữ Hán)
 *     kèm lời dẫn tự nhiên hướng khán giả bấm link Shopee chính hãng ở Bình luận đầu tiên!
 *
 * Cách dùng:
 *  node scripts/generate-gadget-review.mjs --channel review-do-hay --date 2026-12-27 --slot evening
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import dotenv from 'dotenv';
import ffmpegPath from 'ffmpeg-static';
import {
  ROOT_DIR,
  getTodayVN,
  getDefaultSlotVN,
  loadChannelConfig,
  resolveHistoryPath,
  resolveRunKey,
} from './channel-utils.mjs';
import { fetchMatchingGadgetVideo, probeVideoFile } from './gadget-review-data.mjs';

dotenv.config({ path: path.join(ROOT_DIR, '.env') });

const FFMPEG_BIN =
  process.env.FFMPEG_BIN ||
  (process.platform === 'linux' && fs.existsSync('/usr/bin/ffmpeg') ? '/usr/bin/ffmpeg' : ffmpegPath);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MAX_CLIP_SEC = 44; // Chuẩn vàng <= 44s cho Review sản phẩm Reels & Shorts cắn đề xuất mạnh nhất!

const VI_ACCENT_RE = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/gi;

function parseArgs(argv) {
  const opts = { channel: 'review-do-hay', date: getTodayVN(), slot: getDefaultSlotVN(), product: '' };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--channel' && argv[i + 1]) opts.channel = argv[++i];
    else if (argv[i] === '--date' && argv[i + 1]) opts.date = argv[++i];
    else if (argv[i] === '--slot' && argv[i + 1]) opts.slot = argv[++i];
    else if (argv[i] === '--product' && argv[i + 1]) opts.product = argv[++i];
  }
  return opts;
}

function runFfmpeg(args, label) {
  const res = spawnSync(FFMPEG_BIN, args, { encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 });
  if (res.status !== 0) throw new Error(`FFmpeg lỗi (${label}): ${(res.stderr || '').slice(-800)}`);
}

function parseModelJson(rawText) {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  return JSON.parse(cleaned);
}

function stripCjk(str) {
  return String(str || '')
    .replace(/[\u3000-\u303F\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function isProperVietnameseText(text) {
  const s = String(text || '').trim();
  const letters = (
    s.match(/[a-zàáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/gi) || []
  ).length;
  if (letters < 8) return true;
  const accents = (s.match(VI_ACCENT_RE) || []).length;
  return accents >= 2 && accents / letters >= 0.08;
}

function isDubPlanProperVietnamese(plan) {
  if (!plan || !Array.isArray(plan.segments) || plan.segments.length === 0) return false;
  if (!isProperVietnameseText(plan.top_banner)) return false;
  if (!isProperVietnameseText(plan.vi_title)) return false;
  return plan.segments.every((s) => isProperVietnameseText(s.vi_sub || '') && isProperVietnameseText(s.vi_dub || ''));
}

async function restoreVietnameseDiacritics(plan, apiKey) {
  const fixPrompt = `JSON dưới đây bị thiếu dấu tiếng Việt (hoặc sót chữ Trung Quốc). Hãy KHÔI PHỤC ĐẦY ĐỦ 100% DẤU TIẾNG VIỆT CHUẨN (ă, â, đ, ê, ô, ơ, ư, sắc, huyền, hỏi, ngã, nặng) cho toàn bộ trường văn bản (\`vi_title\`, \`top_banner\`, \`caption\`, \`first_comment\`, \`cta_banner\`, \`vi_dub\`, \`vi_sub\`), giữ nguyên cấu trúc JSON, giữ nguyên start_sec, end_sec, pace, tuyệt đối KHÔNG để sót chữ Hán. Trả về DUY NHẤT JSON hợp lệ:\n${JSON.stringify(plan)}`;
  for (const model of ['gemini-flash-lite-latest', 'gemini-3.5-flash-lite', 'gemini-flash-latest', 'gemini-3.5-flash']) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(65000),
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: fixPrompt }] }],
            generationConfig: { responseMimeType: 'application/json', temperature: 0.2, thinkingConfig: { thinkingLevel: 'minimal' } },
          }),
        }
      );
      const data = await res.json();
      const raw = data.candidates?.[0]?.content?.parts?.find((p) => p.text)?.text;
      if (res.ok && !data.error && raw) {
        const fixed = parseModelJson(raw);
        if (isDubPlanProperVietnamese(fixed)) {
          console.log(`  ✅ [Kiểm định dấu tiếng Việt] Đã tự khôi phục 100% dấu tiếng Việt bằng ${model}!`);
          return fixed;
        }
      }
    } catch {}
  }
  return plan;
}

async function uploadVideoToGeminiFileApi(filePath, apiKey) {
  const buf = fs.readFileSync(filePath);
  const startRes = await fetch(
    `https://generativelanguage.googleapis.com/upload/v1beta/files?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: {
        'X-Goog-Upload-Protocol': 'resumable',
        'X-Goog-Upload-Command': 'start',
        'X-Goog-Upload-Header-Content-Length': String(buf.length),
        'X-Goog-Upload-Header-Content-Type': 'video/mp4',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ file: { display_name: path.basename(filePath) } }),
      signal: AbortSignal.timeout(25000),
    }
  );
  if (!startRes.ok) throw new Error(`Gemini File start lỗi (${startRes.status}): ${await startRes.text()}`);
  const uploadUrl = startRes.headers.get('x-goog-upload-url');
  const upRes = await fetch(uploadUrl, {
    method: 'POST',
    headers: {
      'Content-Length': String(buf.length),
      'X-Goog-Upload-Offset': '0',
      'X-Goog-Upload-Command': 'upload, finalize',
    },
    body: buf,
    signal: AbortSignal.timeout(60000),
  });
  const upData = await upRes.json();
  const fileObj = upData.file || upData;
  if (!upRes.ok || !fileObj?.uri || !fileObj?.name) throw new Error(`Gemini File upload lỗi`);

  for (let i = 0; i < 24; i++) {
    const checkRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/${fileObj.name}?key=${encodeURIComponent(apiKey)}`,
      { signal: AbortSignal.timeout(15000) }
    );
    const st = await checkRes.json();
    if (st.state === 'ACTIVE') return { uri: st.uri, name: st.name };
    if (st.state === 'FAILED') throw new Error('Gemini xử lý file video thất bại');
    await sleep(2500);
  }
  throw new Error('Quá thời gian chờ Gemini xử lý file video');
}

async function deleteGeminiFile(fileName, apiKey) {
  if (!fileName) return;
  try {
    await fetch(`https://generativelanguage.googleapis.com/v1beta/${fileName}?key=${encodeURIComponent(apiKey)}`, {
      method: 'DELETE',
      signal: AbortSignal.timeout(10000),
    });
  } catch {}
}

async function generateReviewDub({ fileUri, sourceMeta, effectiveDur, contentConfig, apiKey }) {
  const prod = sourceMeta.product;
  const sourceCreditLabel =
    sourceMeta.platform === 'pixabay-cc0'
      ? 'Nguồn hình ảnh minh họa: Pixabay CC0'
      : sourceMeta.platform === 'acfun-ugc'
        ? `Nguồn clip demo: AcFun @${sourceMeta.author}`
        : `Nguồn clip demo: Bilibili @${sourceMeta.author}`;

  const prompt = `Bạn là KOL Reviewer đồ gia dụng & công nghệ triệu view cho kênh **${contentConfig.page_name}** (chuyên review chân thật, súc tích, dễ chốt đơn các món đồ gia dụng thông minh & đồ tiện ích hot trên Shopee).

SẢN PHẨM CHÍNH ĐANG REVIEW (KHỚP 100% VỚI LINK SHOPEE GẮN Ở BÌNH LUẬN ĐẦU TIÊN):
- Tên sản phẩm: ${prod.name}
- Tên gọi ngắn: ${prod.short_name}
- Nhóm hàng: ${prod.category}
- Điểm ăn tiền nổi bật: ${prod.selling_points}
- Video minh họa/demo dài: ${effectiveDur.toFixed(1)} giây (${sourceCreditLabel} | Kiểm định hình ảnh: ${sourceMeta.audit?.reason_vi || 'Rõ nét'})

NHIỆM VỤ CỦA BẠN (XEM KỸ TỪNG CẢNH TRONG VIDEO):
1. Viết kịch bản **REVIEW LỒNG TIẾNG VIỆT + VIETSUB** gồm 5 đến 9 phân đoạn liên tiếp (segments) phủ từ 0.0s đến ${Math.max(5, effectiveDur - 0.5).toFixed(1)}s:
   - Đoạn 1 (0.0s): Mở bằng câu **Hook chốt sự chú ý trong 2 giây đầu** (KHÔNG chào "Xin chào các bạn..."). Ví dụ: "Bảo sao món đồ này đang cháy hàng trên Shopee..." hoặc "Nhà ai hay gặp cảnh này thì sắm ngay em này!".
   - Các đoạn giữa: Bám sát đúng hình ảnh đang chạy trên từng giây video, nêu rõ **3 lợi ích thực tế** của **${prod.short_name}** + nhận xét công tâm như người dùng thật (tuyệt đối KHÔNG bịa giá tiền cụ thể, KHÔNG đọc tên thương hiệu lạ không liên quan nếu có trong clip).
   - Đoạn cuối: Kết gọn cực tự nhiên **kết hợp cả 2 lời kêu gọi bấm link Shopee + bấm Theo dõi kênh**: **"Link săn sale chính hãng mình ghim ngay dưới bình luận đầu tiên, nhớ bấm Theo dõi kênh để mỗi ngày săn thêm món đồ hay giá hời nhé!"**
   - **QUY TẮC TỐC ĐỘ**: Mỗi đoạn \`vi_dub\` dài tối đa **3.4 từ/giây** để giọng đọc khớp mượt khung hình, không bao giờ bị tràn.
2. **BẮT BUỘC 100% TIẾNG VIỆT CÓ ĐẦY ĐỦ DẤU THANH ĐIỆU**:
   - ĐÚNG: "Nhỏ gọn mà hút sạch bong bụi mịn trong kẽ ghế ô tô!"
   - SAI (TUYỆT ĐỐI CẤM): "Nho gon ma hut sach bong bui min trong ke ghe o to!"
   - TUYỆT ĐỐI KHÔNG ĐỂ SÓT BẤT KỲ CHỮ HÁN / CHỮ TRUNG QUỐC NÀO trong mọi trường văn bản! KHÔNG dùng emoji trong \`top_banner\`, \`vi_sub\`, \`cta_banner\`.

Trả về DUY NHẤT 1 JSON hợp lệ:
{
  "vi_title": "Tiêu đề tiếng Việt có dấu hấp dẫn về ${prod.short_name} (tối đa 85 ký tự)",
  "top_banner": "Tiêu đề Hook siêu ngắn in cực to trên video (tối đa 8 từ tiếng Việt CÓ DẤU, KHÔNG emoji)",
  "caption": "Caption review 2-3 câu tự nhiên cho Facebook Reels & YouTube Shorts (KHÔNG chèn URL trong caption để an toàn Reach, nhắc nhẹ xem link ở bình luận đầu tiên) + ghi '${sourceCreditLabel}' + hashtags ${(contentConfig.default_hashtags || []).join(' ')}",
  "first_comment": "Câu hỏi kéo tương tác ngắn về ${prod.short_name} (1 câu tiếng Việt có dấu)",
  "cta_banner": "LINK SĂN SALE SHOPEE CHÍNH HÃNG Ở BÌNH LUẬN ĐẦU TIÊN!",
  "segments": [
    {
      "start_sec": 0.0,
      "end_sec": 5.5,
      "vi_dub": "Lời review lồng tiếng Việt có dấu tự nhiên khớp đúng cảnh từ 0.0s đến 5.5s",
      "vi_sub": "Phụ đề Vietsub có dấu khớp lời review đoạn này (KHÔNG emoji)",
      "pace": "hook"
    }
  ]
}
Các giá trị pace hợp lệ: "hook", "normal", "emphatic", "tense", "calm".`;

  const candidates = [
    process.env.GEMINI_VIDEO_MODEL,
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
          signal: AbortSignal.timeout(120000),
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ fileData: { mimeType: 'video/mp4', fileUri } }, { text: prompt }] }],
            generationConfig: { responseMimeType: 'application/json', temperature: 0.7, thinkingConfig: { thinkingLevel: 'minimal' } },
          }),
        });
        const data = await res.json();
        const raw = data.candidates?.[0]?.content?.parts?.find((p) => p.text)?.text;
        if (res.ok && !data.error && raw) {
          let parsed = parseModelJson(raw);
          if (!isDubPlanProperVietnamese(parsed)) {
            console.warn(`  ⚠️ Model ${model} trả về tiếng Việt thiếu dấu — đang tự khôi phục 100% dấu tiếng Việt...`);
            parsed = await restoreVietnameseDiacritics(parsed, apiKey);
          }
          if (isDubPlanProperVietnamese(parsed)) {
            console.log(`  [Gemini Multimodal Review] Đã xem clip & viết review có dấu chuẩn bằng model: ${model}`);
            return parsed;
          }
          lastErr = `Model ${model} vẫn thiếu dấu sau khi khôi phục`;
          continue;
        }
        lastErr = `Model ${model}: HTTP ${res.status} - ${JSON.stringify(data.error || '').slice(0, 200)}`;
      } catch (err) {
        lastErr = `Model ${model}: ${err.message}`;
      }
    }
  }
  throw new Error(`Gemini Multimodal Review lỗi: ${lastErr}`);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const cfg = loadChannelConfig(opts.channel);
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) throw new Error('Thiếu GEMINI_API_KEY.');

  const runKey = resolveRunKey(opts.channel, opts.date, opts.slot);
  const dayDir = path.join(ROOT_DIR, 'output', runKey);
  fs.mkdirSync(dayDir, { recursive: true });

  const histPath = resolveHistoryPath(cfg);
  const hist = fs.existsSync(histPath) ? JSON.parse(fs.readFileSync(histPath, 'utf8')) : { posts: [] };
  const posts = Array.isArray(hist.posts) ? hist.posts : [];
  const recentBvids = posts.slice(-150).map((p) => p.bvid).filter(Boolean);
  const recentProductIds = posts.map((p) => p.product_id).filter(Boolean);

  console.log(`🛒 [1/3] Đang chọn sản phẩm Shopee Affiliate & săn clip sạch bản quyền có kiểm định hình thật (${runKey})...`);
  const rawSourcePath = path.join(dayDir, 'source-raw.mp4');
  const sourceMeta = await fetchMatchingGadgetVideo({
    recentBvids,
    recentProductIds,
    forcedProductId: opts.product,
    outMp4Path: rawSourcePath,
    workDir: dayDir,
    geminiApiKey: apiKey,
    pixabayApiKey: (process.env.PIXABAY_API_KEY || '').trim(),
  });
  console.log(`  ✅ Sản phẩm khớp 1-1: ${sourceMeta.product.name} (${sourceMeta.product.shopee_url})`);
  console.log(
    `  ✅ Đã chọn nguồn [${sourceMeta.platform || 'bilibili-open'}]: ${sourceMeta.bvid} (${sourceMeta.video_meta.duration.toFixed(1)}s, ${sourceMeta.video_meta.width}x${sourceMeta.video_meta.height}, khớp ${sourceMeta.audit?.relevance_score || '-'}/10)`
  );

  // Cắt đúng đoạn demo đắt giá do Gemini Vision chọn (<= 56s, bỏ sạch mở đầu dài / outro logo)
  const sourcePath = path.join(dayDir, 'source.mp4');
  const rawDur = sourceMeta.video_meta.duration;
  const trimStart = Math.max(0, Number(sourceMeta.recommended_start_sec || (rawDur > 75 ? 4 : 0)));
  const trimEnd = Math.min(rawDur, Number(sourceMeta.recommended_end_sec || Math.min(rawDur, trimStart + MAX_CLIP_SEC)));
  const trimLen = Math.min(MAX_CLIP_SEC, Math.max(16, trimEnd - trimStart));

  let effectiveDur = rawDur;
  if (trimStart > 0.5 || rawDur > trimLen + 1.0) {
    runFfmpeg(
      [
        '-y',
        '-ss', trimStart.toFixed(2),
        '-i', rawSourcePath,
        '-t', trimLen.toFixed(2),
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '96k',
        '-movflags', '+faststart',
        sourcePath,
      ],
      'trim-gadget-golden-window'
    );
    fs.unlinkSync(rawSourcePath);
    effectiveDur = probeVideoFile(sourcePath)?.duration || trimLen;
  } else {
    fs.renameSync(rawSourcePath, sourcePath);
  }

  console.log(`🧠 [2/3] Đang gửi video demo sang Gemini Multimodal xem hình & viết kịch bản Review lồng tiếng...`);
  const previewPath = path.join(dayDir, 'preview-ai.mp4');
  runFfmpeg(
    [
      '-y', '-i', sourcePath,
      '-vf', 'scale=426:-2,fps=4',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '32',
      '-c:a', 'aac', '-b:a', '48k', '-ac', '1',
      previewPath,
    ],
    'make-gadget-preview'
  );

  let uploaded = null;
  let dubPlan = null;
  try {
    uploaded = await uploadVideoToGeminiFileApi(previewPath, apiKey);
    dubPlan = await generateReviewDub({
      fileUri: uploaded.uri,
      sourceMeta,
      effectiveDur,
      contentConfig: cfg,
      apiKey,
    });
  } finally {
    if (uploaded?.name) await deleteGeminiFile(uploaded.name, apiKey);
    if (fs.existsSync(previewPath)) fs.unlinkSync(previewPath);
  }

  const rawSegs = Array.isArray(dubPlan.segments) ? dubPlan.segments : [];
  const cleanSegs = rawSegs
    .map((s) => ({
      start_sec: Math.max(0, Math.min(effectiveDur - 0.8, Number(s.start_sec) || 0)),
      end_sec: Math.max(0.8, Math.min(effectiveDur, Number(s.end_sec) || effectiveDur)),
      vi_dub: stripCjk(s.vi_dub || s.vi_sub),
      vi_sub: stripCjk(s.vi_sub || s.vi_dub),
      pace: s.pace || 'normal',
    }))
    .filter((s) => s.vi_dub.length > 0 && s.end_sec > s.start_sec + 0.4)
    .sort((a, b) => a.start_sec - b.start_sec);

  if (cleanSegs.length === 0) throw new Error('Gemini không trả về phân đoạn review hợp lệ.');

  const dubData = {
    channel: opts.channel,
    page_name: cfg.page_name,
    date: opts.date,
    slot: opts.slot,
    run_key: runKey,
    effective_duration: effectiveDur,
    product: sourceMeta.product,
    source: sourceMeta,
    vi_title: stripCjk(dubPlan.vi_title) || `Review ${sourceMeta.product.short_name} Cực Tiện Ích!`,
    top_banner: stripCjk(dubPlan.top_banner) || `REVIEW ${sourceMeta.product.short_name.toUpperCase()}`,
    caption: dubPlan.caption || '',
    first_comment: stripCjk(dubPlan.first_comment) || cfg.first_comment_fallback,
    cta_banner: stripCjk(dubPlan.cta_banner) || cfg.cta_bar_text,
    segments: cleanSegs,
  };

  fs.writeFileSync(path.join(dayDir, 'dub.json'), JSON.stringify(dubData, null, 2), 'utf8');
  console.log(`✅ [3/3] Đã tạo kịch bản Review & Vietsub (${cleanSegs.length} đoạn): output/${runKey}/dub.json!`);
}

main().catch((err) => {
  console.error('❌ Lỗi tạo kịch bản Review Đồ Tiện Ích:', err.message);
  process.exit(1);
});
