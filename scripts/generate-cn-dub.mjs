/**
 * Tải video Trung Quốc viral (Bilibili Popular) & cho Gemini Multimodal XEM + NGHE TRỰC TIẾP VIDEO GỐC
 * để dịch chuẩn tiếng Trung -> kịch bản Lồng tiếng Việt + Vietsub khớp từng giây (output/.../dub.json):
 *  1. Quét & tải video MP4 HD 720p (14-85s, hoặc cắt trích đoạn đắt giá nhất 58s nếu clip gốc > 72s)
 *  2. Nén bản xem trước nhẹ (~1-3 MB) gửi lên Gemini File API để Gemini xem toàn bộ hình + nghe giọng Trung gốc
 *  3. Sinh JSON khớp mốc thời gian (start_sec -> end_sec) gồm lời lồng tiếng Việt duyên dáng + Vietsub chuẩn dấu
 *
 * Cách dùng:
 *  node scripts/generate-cn-dub.mjs --channel trung-quoc-viral --date 2026-12-27 --slot evening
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
import { fetchTrendingChineseVideo, probeVideoFile } from './cn-viral-data.mjs';

dotenv.config({ path: path.join(ROOT_DIR, '.env') });

const FFMPEG_BIN =
  process.env.FFMPEG_BIN ||
  (process.platform === 'linux' && fs.existsSync('/usr/bin/ffmpeg') ? '/usr/bin/ffmpeg' : ffmpegPath);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MAX_CLIP_SEC = 46; // Chuẩn vàng <= 46s kéo tỷ lệ xem hết 95-115% cho Facebook Reels & YouTube Shorts!

function parseArgs(argv) {
  const opts = { channel: 'trung-quoc-viral', date: getTodayVN(), slot: getDefaultSlotVN() };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--channel' && argv[i + 1]) opts.channel = argv[++i];
    else if (argv[i] === '--date' && argv[i + 1]) opts.date = argv[++i];
    else if (argv[i] === '--slot' && argv[i + 1]) opts.slot = argv[++i];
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
  if (!uploadUrl) throw new Error('Thiếu x-goog-upload-url từ Gemini File API');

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
  if (!upRes.ok || !fileObj?.uri || !fileObj?.name) {
    throw new Error(`Gemini File upload lỗi: ${JSON.stringify(upData).slice(0, 400)}`);
  }

  // Chờ Gemini xử lý xong file video (ACTIVE)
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

const VI_ACCENT_RE = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/gi;

function isProperVietnameseText(text) {
  const s = String(text || '').trim();
  const letters = (s.match(/[a-zàáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/gi) || []).length;
  if (letters < 8) return true;
  const accents = (s.match(VI_ACCENT_RE) || []).length;
  return accents >= 2 && accents / letters >= 0.08;
}

function isDubPlanProperVietnamese(plan) {
  if (!plan || !Array.isArray(plan.segments) || plan.segments.length === 0) return false;
  if (!isProperVietnameseText(plan.top_banner)) return false;
  if (!isProperVietnameseText(plan.vi_title)) return false;
  const badSegs = plan.segments.filter(
    (s) => !isProperVietnameseText(s.vi_sub || '') || !isProperVietnameseText(s.vi_dub || '')
  );
  return badSegs.length === 0;
}

async function restoreVietnameseDiacritics(plan, apiKey) {
  const fixPrompt = `JSON dưới đây bị thiếu dấu tiếng Việt (hoặc sót chữ Trung Quốc). Hãy KHÔI PHỤC ĐẦY ĐỦ 100% DẤU TIẾNG VIỆT CHUẨN (ă, â, đ, ê, ô, ơ, ư, sắc, huyền, hỏi, ngã, nặng) cho toàn bộ các trường văn bản tiếng Việt (\`vi_title\`, \`top_banner\`, \`caption\`, \`first_comment\`, \`cta_banner\`, \`vi_dub\`, \`vi_sub\`), giữ nguyên cấu trúc JSON, giữ nguyên start_sec, end_sec, pace, và KHÔNG để sót bất kỳ chữ Hán nào. Trả về DUY NHẤT JSON hợp lệ:\n${JSON.stringify(plan)}`;
  const models = ['gemini-flash-lite-latest', 'gemini-3.5-flash-lite', 'gemini-flash-latest', 'gemini-3.5-flash'];
  for (const model of models) {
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
          console.log(`  ✅ [Kiểm định dấu tiếng Việt] Đã tự khôi phục đầy đủ dấu tiếng Việt bằng ${model}!`);
          return fixed;
        }
      }
    } catch {}
  }
  return plan;
}

async function analyzeAndDubWithGemini({ fileUri, sourceMeta, effectiveDur, contentConfig, apiKey }) {
  const viewStr =
    sourceMeta.views >= 1_000_000
      ? `${(sourceMeta.views / 1_000_000).toFixed(1)} triệu`
      : `${Math.round(sourceMeta.views / 1000)} nghìn`;

  const vnTheme = sourceMeta.vn_theme || null;
  const themeBlock = vnTheme
    ? `- **GU NỘI DUNG VIỆT NAM ĐÃ CHỌN**: ${vnTheme.labelVi}\n- **PHONG CÁCH LỒNG TIẾNG BẮT BUỘC**: ${vnTheme.dubbingToneVi}\n`
    : '';
  const extraTags = vnTheme?.hashtags ? [...new Set([...(contentConfig.default_hashtags || []), ...vnTheme.hashtags])] : contentConfig.default_hashtags || [];
  const sourceCreditLabel =
    sourceMeta.platform === 'pixabay-cc0'
      ? 'Nguồn hình ảnh: Pixabay CC0 (Sạch bản quyền)'
      : sourceMeta.platform === 'acfun-ugc'
        ? `Nguồn video: AcFun @${sourceMeta.author}`
        : `Nguồn video: Bilibili @${sourceMeta.author}`;

  const prompt = `Bạn là biên dịch viên & đạo diễn lồng tiếng Việt chuyên nghiệp hàng đầu cho kênh **${contentConfig.page_name}** (chuyên Việt hóa, Vietsub & lồng tiếng CỰC ĐÚNG THỊ HIẾU NGƯỜI VIỆT NAM các video viral Trung Quốc & mẹo vặt đời sống).

THÔNG TIN VIDEO GỐC (ĐÃ QUA KIỂM ĐỊNH HÌNH ẢNH & BẢN QUYỀN):
${themeBlock}- Nền tảng nguồn: ${sourceMeta.platform || 'bilibili-open'} | Ghi nguồn: ${sourceCreditLabel}
- Tiêu đề gốc: ${sourceMeta.zh_title}
- Mô tả gốc: ${sourceMeta.zh_desc || '(Không có)'}
- Nhận xét kiểm định hình ảnh: ${sourceMeta.audit?.reason_vi || 'Hình ảnh rõ nét, đúng chủ đề'}
- Chủ đề: ${sourceMeta.category} | Lượt xem: ${viewStr} view | Tác giả gốc: @${sourceMeta.author}
- Tổng thời lượng video: ${effectiveDur.toFixed(1)} giây

NHIỆM VỤ CỦA BẠN (HÃY XEM KỸ TỪNG GIÂY HÌNH ẢNH TRONG VIDEO):
1. Bám sát 100% diễn biến THẬT đang hiện trên từng giây hình ảnh trong video! TUYỆT ĐỐI không bịa chuyện không có trên hình và TUYỆT ĐỐI không dùng ngôn ngữ thô tục/chợ búa (cấm "bố mày", "mày tao chửi bậy", "lũ rắn", v.v. — luôn giữ giọng văn minh, hài hước, duyên dáng kiểu "các bác", "hội chị em", "anh chồng", "con sen" để Facebook/YouTube đẩy đề xuất tối đa!).
2. Viết kịch bản **LỒNG TIẾNG VIỆT + VIETSUB** chia thành 5 đến 10 đoạn liên tiếp (segments) bám sát từng mốc thời gian (start_sec đến end_sec, phủ từ 0.0 đến ${Math.max(5, effectiveDur - 0.5).toFixed(1)} giây):
   - Áp dụng triệt để **PHONG CÁCH LỒNG TIẾNG** ở trên cho đúng gu khán giả Việt Nam!
   - Nếu nhân vật trong video đang nói tiếng Trung -> dịch thoát ý thật tự nhiên, đời thường như người Việt đang nói chuyện!
   - Nếu là đoạn hành động / biểu cảm / phục chế / thú cưng / ẩm thực không có lời thoại -> viết lời bình luận hoặc đọc suy nghĩ cực cuốn bám sát từng giây hình ảnh!
   - **QUY TẮC VÀNG ĐỒNG BỘ TỐC ĐỘ**: Mỗi đoạn vi_dub dài tối đa khoảng **3.4 từ tiếng Việt cho mỗi giây** của đoạn đó (ví dụ đoạn dài 5 giây chỉ viết 12-17 từ tiếng Việt) để giọng lồng tiếng khớp mượt với hình ảnh, không bao giờ nói quá dài bị tràn sang cảnh sau!
   - Đoạn đầu (0.0s) mở thẳng bằng câu Hook cực cuốn (KHÔNG chào "Xin chào các bạn..."). **Đoạn cuối BẮT BUỘC chốt bằng 1 câu lồng tiếng kêu gọi Follow tự nhiên**, ví dụ: "Quá đỉnh luôn! Bấm Theo dõi Trạm Vietsub ngay để mỗi ngày xem clip hot mới nhé!" để chuyển người xem thành người theo dõi thật!
3. **QUY TẮC BẮT BUỘC 100% TIẾNG VIỆT CÓ DẤU THANH ĐIỆU ĐẦY ĐỦ**:
   - MỌI trường (\`vi_title\`, \`top_banner\`, \`caption\`, \`first_comment\`, \`cta_banner\`, \`vi_dub\`, \`vi_sub\`) PHẢI viết tiếng Việt có đầy đủ dấu thanh điệu (sắc, huyền, hỏi, ngã, nặng, ă, â, đ, ê, ô, ơ, ư).
   - VÍ DỤ ĐÚNG: "Ăn vào là nghẹn ứ họng không thở nổi!"
   - VÍ DỤ SAI (TUYỆT ĐỐI CẤM): "An vao la nghen u hong khong tho noi!"
   - TUYỆT ĐỐI KHÔNG ĐỂ SÓT BẤT KỲ CHỮ HÁN / CHỮ TRUNG QUỐC NÀO (như 红, 苕, 哈哈...) trong \`vi_title\`, \`top_banner\`, \`vi_dub\`, \`vi_sub\`, \`first_comment\`, \`cta_banner\`! Mọi tên món ăn/địa danh Trung Quốc PHẢI dịch sang tiếng Việt có dấu (ví dụ: khoai lang, củ từ, Tứ Xuyên, Trùng Khánh). KHÔNG dùng emoji trong \`top_banner\`, \`vi_sub\`, \`cta_banner\`.

Trả về DUY NHẤT 1 JSON object hợp lệ:
{
  "vi_title": "Tiêu đề tiếng Việt hấp dẫn, tự nhiên đúng gu Việt cho YouTube Shorts & Facebook Reels (tối đa 85 ký tự)",
  "top_banner": "Tiêu đề Hook siêu ngắn in cực to phía trên video (tối đa 9 từ tiếng Việt CÓ DẤU, KHÔNG emoji)",
  "caption": "Caption tiếng Việt cuốn hút đăng Facebook Reels & YouTube Shorts (2-3 câu + câu hỏi kéo bình luận + ghi '${sourceCreditLabel}' + hashtags ${extraTags.join(' ')})",
  "first_comment": "Câu hỏi kéo bình luận cực hài hước/gợi tranh luận (1-2 câu tiếng Việt)",
  "cta_banner": "THÍCH & THEO DÕI XEM CLIP MỚI MỖI NGÀY!",
  "segments": [
    {
      "start_sec": 0.0,
      "end_sec": 5.2,
      "vi_dub": "Lời lồng tiếng Việt tự nhiên, dí dỏm khớp đúng cảnh từ 0.0s đến 5.2s",
      "vi_sub": "Phụ đề Vietsub hiển thị khớp lời lồng tiếng đoạn này (tiếng Việt CÓ DẤU, KHÔNG emoji)",
      "pace": "hook"
    }
  ]
}
Các giá trị pace hợp lệ: "hook", "normal", "emphatic", "tense", "calm". Mảng segments phải sắp xếp tăng dần theo start_sec, không chồng lấn nhau.`;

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
            contents: [
              {
                role: 'user',
                parts: [
                  { fileData: { mimeType: 'video/mp4', fileUri } },
                  { text: prompt },
                ],
              },
            ],
            generationConfig: { responseMimeType: 'application/json', temperature: 0.72, thinkingConfig: { thinkingLevel: 'minimal' } },
          }),
        });
        const data = await res.json();
        const raw = data.candidates?.[0]?.content?.parts?.find((p) => p.text)?.text;
        if (res.ok && !data.error && raw) {
          let parsed = parseModelJson(raw);
          if (!isDubPlanProperVietnamese(parsed)) {
            console.warn(`  ⚠️ Model ${model} trả về tiếng Việt thiếu dấu — đang tự động khôi phục 100% dấu tiếng Việt...`);
            parsed = await restoreVietnameseDiacritics(parsed, apiKey);
          }
          if (isDubPlanProperVietnamese(parsed)) {
            console.log(`  [Gemini Multimodal Video] Đã xem & dịch chuẩn tiếng Việt có dấu bằng model: ${model}`);
            return parsed;
          }
          lastErr = `Model ${model} trả về văn bản tiếng Việt thiếu dấu ngay cả sau khi khôi phục`;
          continue;
        }
        lastErr = `Model ${model}: HTTP ${res.status} - ${JSON.stringify(data.error || '').slice(0, 200)}`;
      } catch (err) {
        lastErr = `Model ${model}: ${err.message}`;
      }
    }
  }
  throw new Error(`Gemini Multimodal Video lỗi: ${lastErr}`);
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
  const postsArr = Array.isArray(hist.posts) ? hist.posts : [];
  const recentBvids = postsArr.slice(-120).map((p) => p.bvid).filter(Boolean);
  const recentThemeIds = postsArr.slice(-24).map((p) => p.vn_theme_id).filter(Boolean);

  console.log(`🇨🇳➡️🇻🇳 [1/3] Đang săn video sạch bản quyền đúng Bộ Lọc 6 Gu Việt Nam (${runKey})...`);
  const rawSourcePath = path.join(dayDir, 'source-raw.mp4');
  const sourceMeta = await fetchTrendingChineseVideo({
    recentBvids,
    recentThemeIds,
    slot: opts.slot,
    outMp4Path: rawSourcePath,
    workDir: dayDir,
    geminiApiKey: apiKey,
    pixabayApiKey: (process.env.PIXABAY_API_KEY || '').trim(),
  });
  console.log(
    `  ✅ Đã chọn [${sourceMeta.platform || 'bilibili-open'} | ${sourceMeta.vn_theme?.labelVi || 'Viral'}]: ${sourceMeta.bvid} (${sourceMeta.video_meta.duration.toFixed(1)}s, ${sourceMeta.video_meta.width}x${sourceMeta.video_meta.height}, điểm khớp ${sourceMeta.audit?.relevance_score || '-'}/10)`
  );
  console.log(`     Tiêu đề gốc: ${sourceMeta.zh_title}`);

  // Cắt đúng đoạn cao trào vàng do Gemini Vision chọn (<= 58s, bỏ mở đầu thừa / outro logo)
  const sourcePath = path.join(dayDir, 'source.mp4');
  const rawDur = sourceMeta.video_meta.duration;
  const trimStart = Math.max(0, Number(sourceMeta.recommended_start_sec || 0));
  const trimEnd = Math.min(rawDur, Number(sourceMeta.recommended_end_sec || Math.min(rawDur, MAX_CLIP_SEC)));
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
      'trim-source-golden-window'
    );
    fs.unlinkSync(rawSourcePath);
    effectiveDur = probeVideoFile(sourcePath)?.duration || trimLen;
  } else {
    fs.renameSync(rawSourcePath, sourcePath);
  }

  // Tạo bản xem trước siêu nhẹ (~1-2MB) gửi Gemini xem hình & nghe tiếng Trung cực nhanh
  console.log(`🧠 [2/3] Đang gửi video sang Gemini Multimodal xem hình, nghe thoại Trung & biên dịch Vietsub/Lồng tiếng...`);
  const previewPath = path.join(dayDir, 'preview-ai.mp4');
  runFfmpeg(
    [
      '-y', '-i', sourcePath,
      '-vf', 'scale=426:-2,fps=4',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '32',
      '-c:a', 'aac', '-b:a', '48k', '-ac', '1',
      previewPath,
    ],
    'make-ai-preview'
  );

  let uploaded = null;
  let dubPlan = null;
  try {
    uploaded = await uploadVideoToGeminiFileApi(previewPath, apiKey);
    dubPlan = await analyzeAndDubWithGemini({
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

  // Chuẩn hóa danh sách segments an toàn thời gian & lọc sạch tuyệt đối ký tự chữ Hán/CJK sót lại
  const stripCjk = (str) =>
    String(str || '')
      .replace(/[\u3000-\u303F\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/g, '')
      .replace(/\s{2,}/g, ' ')
      .trim();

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

  if (cleanSegs.length === 0) {
    throw new Error('Gemini không trả về đoạn lồng tiếng nào hợp lệ.');
  }

  const dubData = {
    channel: opts.channel,
    page_name: cfg.page_name,
    date: opts.date,
    slot: opts.slot,
    run_key: runKey,
    effective_duration: effectiveDur,
    source: sourceMeta,
    vi_title: stripCjk(dubPlan.vi_title) || `Trạm Vietsub: ${sourceMeta.bvid}`,
    top_banner: stripCjk(dubPlan.top_banner) || 'TRẠM VIETSUB | XEM LÀ CƯỜI XỈU!',
    caption: dubPlan.caption || '',
    first_comment: stripCjk(dubPlan.first_comment) || cfg.first_comment_fallback,
    cta_banner: stripCjk(dubPlan.cta_banner) || 'THÍCH & THEO DÕI XEM CLIP MỚI MỖI NGÀY!',
    segments: cleanSegs,
  };

  fs.writeFileSync(path.join(dayDir, 'dub.json'), JSON.stringify(dubData, null, 2), 'utf8');
  console.log(`✅ [3/3] Đã biên dịch xong ${cleanSegs.length} đoạn Vietsub & Lồng tiếng: output/${runKey}/dub.json!`);
}

main().catch((err) => {
  console.error('❌ Lỗi tạo kịch bản Vietsub/Lồng tiếng Trung Quốc:', err.message);
  process.exit(1);
});
