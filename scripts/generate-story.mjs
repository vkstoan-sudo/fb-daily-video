/**
 * Sinh kịch bản Truyện Ma Dài trọn vẹn (~10–15 phút nghe, 6 hồi liền mạch, ~2.200–2.800 từ)
 * bằng Gemini API (100% sáng tác mới dựa trên chất liệu dân gian Việt Nam, sạch bản quyền)
 * và tải ảnh minh họa ngang 16:9 u ám cho từng hồi + ảnh bìa Thumbnail.
 *
 * Cách dùng:
 *  node scripts/generate-story.mjs --channel truyen-ma --date 2026-12-26
 */

import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import {
  ROOT_DIR,
  getTodayVN,
  loadChannelConfig,
  resolveHistoryPath,
} from './channel-utils.mjs';

dotenv.config({ path: path.join(ROOT_DIR, '.env') });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseArgs(argv) {
  const opts = {
    channel: 'truyen-ma',
    date: getTodayVN(),
    slot: 'night',
  };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--channel' && argv[i + 1]) opts.channel = argv[++i];
    else if (argv[i] === '--date' && argv[i + 1]) opts.date = argv[++i];
    else if (argv[i] === '--slot' && argv[i + 1]) opts.slot = argv[++i];
  }
  return opts;
}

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

function parseModelJson(rawText) {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  return JSON.parse(cleaned);
}

async function callGemini({ prompt, apiKey, expectJson = false, temperature = 0.92 }) {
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
      console.warn(`  [Gemini] Thử lại vòng ${round}/2 sau 4 giây...`);
      await sleep(4000);
    }
    for (const model of candidates) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
      try {
        const generationConfig = { temperature };
        if (expectJson) generationConfig.responseMimeType = 'application/json';

        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(60000),
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig,
          }),
        });
        const data = await res.json();
        if (res.ok && !data.error) {
          const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text;
          if (rawText) {
            return { model, text: rawText };
          }
        }
        lastError = `Model ${model}: HTTP ${res.status} - ${JSON.stringify(data.error || data).slice(0, 260)}`;
        console.warn(`  [Gemini] Model ${model} không khả dụng (${res.status}), thử model kế tiếp...`);
      } catch (err) {
        lastError = `Model ${model}: ${err.message}`;
        console.warn(`  [Gemini] Model ${model} lỗi mạng/timeout (${err.message}), thử model kế tiếp...`);
      }
    }
  }
  throw new Error(`Lỗi Gemini API: ${lastError}`);
}

function buildOutlinePrompt({ episodeNumber, contentConfig, previousTopics }) {
  const chapterCount = contentConfig.chapter_count || 6;
  const epTag = `#${String(episodeNumber).padStart(2, '0')}`;
  const recentList =
    previousTopics.length > 0
      ? previousTopics.slice(-40).map((t, i) => `${i + 1}. ${t}`).join('\n')
      : '(Chưa có tập nào)';

  return `Bạn là nhà văn chuyên sáng tác truyện ma dân gian Việt Nam phát thanh đêm khuya (phong cách trầm ấm, rùng rợn, cuốn hút như radio kể chuyện đêm khuya).
Hãy lập dàn ý cho **Tập ${epTag}** của kênh **${contentConfig.page_name}** — một câu chuyện ma ĐỘC BẢN, TRỌN VẸN từ mở đầu đến kết thúc bất ngờ (thời lượng đọc ~12 phút với đúng ${chapterCount} hồi liền mạch).

Bối cảnh gợi ý đa dạng (tránh trùng lặp): làng quê miền Bắc/Trung/Nam xưa, bến đò khuya, ngôi nhà gỗ bỏ hoang, cây đa đầu làng, miếu cổ bên sông, đồi thông Đà Lạt, con đường đèo sương mù, căn trọ cũ cuối hẻm...

Các truyện ĐÃ PHÁT trước đây (TUYỆT ĐỐI không lặp chủ đề/nhân vật/bối cảnh):
${recentList}

Trả về DUY NHẤT một JSON object hợp lệ (không markdown):
{
  "story_name": "Tên truyện ma ngắn gọn, rùng rợn, ấn tượng (5-10 từ tiếng Việt)",
  "title": "TRUYỆN MA ĐÊM KHUYA ${epTag}: Tên truyện ma hấp dẫn (Full Trọn Bộ)",
  "topic": "Tóm tắt cốt truyện chính trong 1 câu tiếng Việt (15-25 từ)",
  "setting": "Bối cảnh không gian, thời gian và các nhân vật chính để giữ nhất quán xuyên suốt các hồi",
  "description": "Mô tả hấp dẫn đăng YouTube & Facebook (3-4 câu tiếng Việt gợi tò mò, KHÔNG spoil cái kết, kèm lời mời đeo tai nghe và nhắc đón nghe 21:00 mỗi tối + hashtags ${(contentConfig.default_hashtags || []).join(' ')})",
  "first_comment": "1 câu bình luận mở đầu ngắn bằng tiếng Việt để kéo người nghe kể trải nghiệm tâm linh của họ",
  "thumbnail_keywords": "3-4 English keywords for a dark eerie Vietnamese night scene photo",
  "chapters": [
    {
      "index": 1,
      "chapter_title": "Hồi 1: Tiêu đề ngắn gợi tò mò",
      "plot_summary": "Tóm tắt diễn biến hồi này (2-3 câu tiếng Việt)",
      "image_prompt": "Dark eerie 16:9 widescreen cinematic scene matching this chapter, moody moonlight fog, strictly no text",
      "stock_keywords": "2-3 simple English atmospheric night/fog/forest/house keywords"
    }
  ]
}
Mảng "chapters" phải có ĐÚNG ${chapterCount} phần tử liền mạch (Hồi 1: Dẫn nhập & điềm báo → Hồi 2-4: Hiện tượng kỳ bí tăng dần → Hồi 5: Cao trào kinh hoàng → Hồi 6: Sự thật rợn người & cái kết trọn vẹn + lời chào đêm khuya).`;
}

function buildChapterPrompt({ outline, chapter, totalChapters, previousSummary, contentConfig }) {
  const isFirst = chapter.index === 1;
  const isLast = chapter.index === totalChapters;

  return `Bạn đang viết lời kể tiếng Việt chi tiết cho **${chapter.chapter_title}** (Hồi ${chapter.index}/${totalChapters}) của truyện ma "${outline.story_name}".

Thông tin nhất quán của cả câu chuyện:
- Bối cảnh & nhân vật: ${outline.setting}
- Diễn biến hồi trước: ${previousSummary || '(Đây là hồi mở đầu)'}
- Nhiệm vụ của hồi này: ${chapter.plot_summary}

QUY TẮC BẮT BUỘC:
1. Độ dài: viết ĐỦ SÂU, ĐỦ CHI TIẾT khoảng **300 đến 360 từ tiếng Việt** (tổng cả 6 hồi ~2.000 từ tương đương 11–13 phút nghe trọn vẹn, chia thành 4–6 đoạn văn ngắn mượt mà, có miêu tả âm thanh, ánh sáng, cảm giác lạnh sống lưng và đối thoại tự nhiên).
2. ${
    isFirst
      ? `Mở đầu bằng 1 câu dẫn radio đêm khuya thật trầm ấm: "Chào mừng quý vị quay trở lại với Đêm Khuya Kể Chuyện Ma. Đêm nay, xin mời quý vị đeo tai nghe, tắt bớt ánh đèn, để cùng bước vào câu chuyện mang tên: ${outline.story_name}..." rồi đi thẳng vào truyện.`
      : 'Nối tiếp mạch truyện thật tự nhiên từ hồi trước, KHÔNG lặp lại tiêu đề hồi hay lời chào.'
  }
3. ${
    isLast
      ? `Khép lại trọn vẹn câu chuyện với cú ngoặt hoặc dư âm lạnh gáy, sau đó kết bằng 2 câu chào đêm khuya ngắn: "Câu chuyện ${outline.story_name} đến đây là khép lại. ${contentConfig.cta} Chúc quý vị một đêm an lành."`
      : 'Cuối hồi tạo một điểm dừng hồi hộp dẫn tự nhiên sang hồi tiếp theo (KHÔNG ghi chữ "Hết hồi" hay số chương).'
  }
4. Văn xuôi thuần túy để đọc thành tiếng (TTS): TUYỆT ĐỐI KHÔNG dùng ký tự markdown (dấu sao, dấu thăng, gạch đầu dòng), không dùng emoji, không chú thích trong ngoặc vuông. Chỉ trả về văn bản truyện thuần tiếng Việt.`;
}

async function fetchWikimediaWidePhoto(keywords, idx) {
  const query = `${keywords || 'misty dark forest night'} night fog`;
  const apiUrl =
    `https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*` +
    `&generator=search&gsrnamespace=6&gsrlimit=14&gsrsearch=${encodeURIComponent(query)}` +
    `&prop=imageinfo&iiprop=url|mime|size&iiurlwidth=1280`;
  const res = await fetch(apiUrl, {
    headers: { 'User-Agent': 'AutoStoryBot/1.0 (https://github.com/vkstoan-sudo)' },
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
    if ((info.width || 0) < 800 || (info.height || 0) < 450) continue;
    validUrls.push(info.thumburl || info.url);
  }
  if (validUrls.length === 0) return null;

  const chosenUrl = validUrls[idx % validUrls.length];
  const imgRes = await fetch(chosenUrl, {
    headers: { 'User-Agent': 'AutoStoryBot/1.0' },
    signal: AbortSignal.timeout(25000),
  });
  if (!imgRes.ok) return null;
  const buf = Buffer.from(await imgRes.arrayBuffer());
  const ext = detectImageExt(buf);
  return ext ? { buf, ext } : null;
}

async function fetchPicsumWidePhoto(seedText) {
  const seed = encodeURIComponent(seedText.replace(/[^a-zA-Z0-9]/g, '').slice(0, 24) || String(Date.now()));
  const res = await fetch(`https://picsum.photos/seed/${seed}/1280/720?grayscale`, {
    redirect: 'follow',
    signal: AbortSignal.timeout(25000),
  });
  if (!res.ok) return null;
  const buf = Buffer.from(await res.arrayBuffer());
  const ext = detectImageExt(buf);
  return ext ? { buf, ext } : null;
}

async function fetchChapterImage({ idx, imagePrompt, stockKeywords, dayDir, state }) {
  const baseName = `chapter-${idx}`;

  // Tầng 1: Pollinations AI 1280x720 (tự bỏ qua nếu 402/403)
  if (!state.pollinationsDisabled) {
    try {
      if (idx > 1) await sleep(3500);
      const seed = Math.floor(Math.random() * 900_000) + 100_000;
      const cleanPrompt = `${imagePrompt}, dark eerie Vietnamese night horror illustration, 16:9 widescreen, cinematic fog, no text`.slice(0, 320);
      const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(cleanPrompt)}?width=1280&height=720&nologo=true&seed=${seed}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(45000) });
      if (res.ok) {
        const buf = Buffer.from(await res.arrayBuffer());
        const ext = detectImageExt(buf);
        if (ext) {
          const fileName = `${baseName}.${ext}`;
          fs.writeFileSync(path.join(dayDir, fileName), buf);
          console.log(`  [Ảnh hồi ${idx}] OK từ Pollinations AI (${fileName})`);
          return fileName;
        }
      }
      if (res.status === 402 || res.status === 403) {
        state.pollinationsDisabled = true;
      }
    } catch {
      // Chuyển tầng dự phòng
    }
  }

  // Tầng 2: Ảnh thật HD từ Wikimedia Commons
  try {
    const wiki = await fetchWikimediaWidePhoto(stockKeywords, idx);
    if (wiki) {
      const fileName = `${baseName}.${wiki.ext}`;
      fs.writeFileSync(path.join(dayDir, fileName), wiki.buf);
      console.log(`  [Ảnh hồi ${idx}] OK từ Wikimedia HD (${fileName})`);
      return fileName;
    }
  } catch {
    // Chuyển tầng dự phòng
  }

  // Tầng 3: Picsum HD 1280x720 (grayscale ma mị)
  try {
    const picsum = await fetchPicsumWidePhoto(`horror${idx}${stockKeywords || ''}${Date.now()}`);
    if (picsum) {
      const fileName = `${baseName}.${picsum.ext}`;
      fs.writeFileSync(path.join(dayDir, fileName), picsum.buf);
      console.log(`  [Ảnh hồi ${idx}] OK từ Picsum HD (${fileName})`);
      return fileName;
    }
  } catch {
    // Bỏ qua
  }

  return null;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const contentConfig = loadChannelConfig(opts.channel);
  const runKey = `${opts.channel}-${opts.date}-${opts.slot}`;
  const geminiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!geminiKey) {
    throw new Error('Thiếu GEMINI_API_KEY trong biến môi trường / GitHub Secrets.');
  }

  const historyPath = resolveHistoryPath(contentConfig);
  const history = fs.existsSync(historyPath)
    ? JSON.parse(fs.readFileSync(historyPath, 'utf8'))
    : { posts: [] };
  const posts = Array.isArray(history.posts) ? history.posts : [];
  const previousTopics = posts.map((p) => p.story_name || p.topic).filter(Boolean);
  const episodeNumber = posts.length + 1;
  const epTag = `#${String(episodeNumber).padStart(2, '0')}`;

  console.log(`🕯️ [1/3] Đang lập dàn ý Truyện Ma Tập ${epTag} (${runKey})...`);
  const outlineRes = await callGemini({
    prompt: buildOutlinePrompt({ episodeNumber, contentConfig, previousTopics }),
    apiKey: geminiKey,
    expectJson: true,
    temperature: 0.95,
  });
  const outline = parseModelJson(outlineRes.text);
  console.log(`  ✅ Dàn ý xong (${outlineRes.model}): "${outline.story_name}" (${outline.chapters?.length || 0} hồi)`);

  if (!Array.isArray(outline.chapters) || outline.chapters.length === 0) {
    throw new Error('Dàn ý truyện ma không có mảng chapters hợp lệ.');
  }

  const dayDir = path.join(ROOT_DIR, 'output', runKey);
  fs.mkdirSync(dayDir, { recursive: true });

  const chaptersOut = [];
  const imgState = { pollinationsDisabled: false };
  let totalWords = 0;
  let prevSummary = '';

  console.log(`✍️ [2/3] Đang viết chi tiết ${outline.chapters.length} hồi trọn vẹn câu chuyện...`);
  for (let i = 0; i < outline.chapters.length; i++) {
    const ch = outline.chapters[i];
    const chIndex = i + 1;
    ch.index = chIndex;
    console.log(`  📖 Viết Hồi ${chIndex}/${outline.chapters.length}: ${ch.chapter_title}...`);

    const chRes = await callGemini({
      prompt: buildChapterPrompt({
        outline,
        chapter: ch,
        totalChapters: outline.chapters.length,
        previousSummary: prevSummary,
        contentConfig,
      }),
      apiKey: geminiKey,
      expectJson: false,
      temperature: 0.9,
    });

    const cleanNarration = chRes.text
      .replace(/```[\s\S]*?```/g, '')
      .replace(/[*#_`~]/g, '')
      .replace(/\s+\n/g, '\n')
      .trim();

    const words = cleanNarration.split(/\s+/).filter(Boolean).length;
    totalWords += words;
    console.log(`     → ${words} từ (${chRes.model})`);

    const imagePath = await fetchChapterImage({
      idx: chIndex,
      imagePrompt: ch.image_prompt || contentConfig.visual_style,
      stockKeywords: ch.stock_keywords || outline.thumbnail_keywords || 'dark night forest house',
      dayDir,
      state: imgState,
    });

    chaptersOut.push({
      index: chIndex,
      chapter_title: ch.chapter_title,
      plot_summary: ch.plot_summary,
      narration: cleanNarration,
      word_count: words,
      image_path: imagePath || '',
    });

    prevSummary = `${ch.chapter_title}: ${ch.plot_summary}`;
    await sleep(1500);
  }

  const storyData = {
    channel: opts.channel,
    page_name: contentConfig.page_name,
    date: opts.date,
    slot: opts.slot,
    run_key: runKey,
    episode: episodeNumber,
    badge_title: `${contentConfig.series_prefix || 'TRUYỆN MA ĐÊM KHUYA'} ${epTag}`,
    story_name: outline.story_name,
    title: outline.title || `${contentConfig.series_prefix} ${epTag}: ${outline.story_name}`,
    topic: outline.topic || outline.story_name,
    setting: outline.setting || '',
    description: outline.description || outline.topic,
    first_comment: outline.first_comment || contentConfig.first_comment_fallback || '',
    voice: contentConfig.voice || 'vi-VN-NamMinhNeural',
    speech_rate: contentConfig.speech_rate || '-12%',
    speech_pitch: contentConfig.speech_pitch || '-8Hz',
    total_words: totalWords,
    chapters: chaptersOut,
  };

  fs.writeFileSync(path.join(dayDir, 'story.json'), JSON.stringify(storyData, null, 2), 'utf8');
  console.log(
    `✅ [3/3] Hoàn tất kịch bản "${storyData.story_name}" (${totalWords} từ, ${chaptersOut.length} hồi, ước tính ~${Math.round(totalWords / 195)} phút nghe)!`
  );
}

main().catch((err) => {
  console.error('❌ Lỗi khi sinh Truyện Ma Dài:', err.message);
  process.exit(1);
});
