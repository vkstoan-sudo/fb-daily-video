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
import { resolveContextualImage } from './visual-engine.mjs';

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
    'gemini-flash-lite-latest',
    'gemini-3.5-flash-lite',
    'gemini-flash-latest',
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
        const generationConfig = { temperature, thinkingConfig: { thinkingLevel: 'minimal' } };
        if (expectJson) generationConfig.responseMimeType = 'application/json';

        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(85000),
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

function pickForumHorrorStory(posts) {
  const bankPath = path.join(ROOT_DIR, 'config', 'horror-forum-stories.json');
  if (!fs.existsSync(bankPath)) return null;
  try {
    const bank = JSON.parse(fs.readFileSync(bankPath, 'utf8'));
    const stories = Array.isArray(bank.stories) ? bank.stories : [];
    if (stories.length === 0) return null;
    const usedIds = new Set(posts.map((p) => String(p.story_dossier_id || '').trim()).filter(Boolean));
    const usedNames = posts.map((p) => String(p.story_name || p.topic || '').toLowerCase());
    const unused = stories.filter((s) => {
      if (usedIds.has(s.id)) return false;
      const key = String(s.story_title || '').toLowerCase().slice(0, 26);
      return !usedNames.some((n) => key && n.includes(key));
    });
    const pool = unused.length > 0 ? unused : stories;
    return pool[0];
  } catch {
    return null;
  }
}

function buildOutlinePrompt({ episodeNumber, contentConfig, previousTopics, forumDossier = null }) {
  const chapterCount = contentConfig.chapter_count || 6;
  const epTag = `#${String(episodeNumber).padStart(2, '0')}`;
  const recentList =
    previousTopics.length > 0
      ? previousTopics.slice(-40).map((t, i) => `${i + 1}. ${t}`).join('\n')
      : '(Chưa có tập nào)';

  if (contentConfig.story_mode === 'nostalgia_8x') {
    return `Bạn là người dẫn chương trình radio tâm sự đêm khuya sâu lắng dành riêng cho thế hệ 8X Việt Nam (35-48 tuổi).
Hãy lập dàn ý cho **Tập ${epTag}** của kênh **${contentConfig.page_name}** — một câu chuyện tâm sự / hồi ức thế hệ 8X ĐỘC BẢN, chân thật, xúc động, kể trọn vẹn từ mở đầu đến đoạn kết ấm áp lắng đọng (~10-12 phút nghe với đúng ${chapterCount} phần liền mạch).

Chủ đề đa dạng: mùa hè mất điện năm 1998, chiếc băng cassette cũ, bức thư tay chưa kịp gửi, nỗi lòng tuổi 40 khi thấy tóc bố mẹ bạc trắng, cuộc gặp lại người bạn cùng bàn sau 20 năm, quán cà phê mưa nhớ mối tình đầu, bài học đi qua những năm tháng chênh vênh...

Các số ĐÃ PHÁT trước đây (TUYỆT ĐỐI không lặp):
${recentList}

Trả về DUY NHẤT một JSON object hợp lệ (không markdown):
{
  "story_name": "Tên số radio tâm sự 8X ngắn gọn, chạm cảm xúc (6-11 từ tiếng Việt)",
  "title": "RADIO TÂM SỰ 8X ${epTag}: Tên câu chuyện sâu lắng (Full Đêm Khuya)",
  "topic": "Tóm tắt nội dung câu chuyện trong 1 câu tiếng Việt (15-25 từ)",
  "setting": "Bối cảnh, nhân vật và mạch cảm xúc xuyên suốt để giữ nhất quán các phần",
  "description": "Mô tả ấm áp đăng YouTube & Facebook (3-4 câu tiếng Việt gợi hoài niệm 8X, mời nghe buổi tối lúc 20:00 + hashtags ${(contentConfig.default_hashtags || []).join(' ')})",
  "first_comment": "1 câu bình luận mở đầu dạng điểm danh thế hệ 8X / gợi chia sẻ kỷ niệm bằng tiếng Việt (ví dụ: 'Bạn sinh năm 8 mấy? Bấm Thích điểm danh và kể lại 1 kỷ niệm khiến bạn nhớ mãi bên dưới nhé!')",
  "thumbnail_keywords": "3-4 English keywords for a warm nostalgic 1990s Vietnamese sunset or vintage desk scene",
  "chapters": [
    {
      "index": 1,
      "chapter_title": "Phần 1: Tiêu đề gợi hoài niệm",
      "plot_summary": "Tóm tắt mạch tâm sự phần này (2-3 câu tiếng Việt)",
      "image_prompt": "Warm nostalgic 1990s Vietnam 35mm vintage film scene matching this chapter, golden amber light, strictly no text",
      "stock_keywords": "2-4 specific 1990s Vietnam scene keywords matching this chapter (choose from: hanoi street bicycle, saigon cyclo market, school ao dai friends, village countryside rice, kitchen mother meal, bus station farewell, river ferry boat, banh mi street food)"
    }
  ]
}
Mảng "chapters" phải có ĐÚNG ${chapterCount} phần tử liền mạch (Phần 1: Gợi mở ký ức → Phần 2-3: Câu chuyện đời thực chi tiết → Phần 4: Khoảnh khắc lắng đọng/chiêm nghiệm tuổi trung niên → Phần 5: Lời nhắn nhủ ấm áp & chúc ngủ ngon).`;
  }

  if (forumDossier) {
    return `Bạn là đạo diễn & nhà biên kịch truyện ma phát thanh đêm khuya triệu view hàng đầu Việt Nam (phong cách cuốn hút, rợn gáy, chân thực từng chi tiết như MC Đình Soạn, Đất Đồng Radio, Hẻm Truyện Ma & The Ghost Radio).
Hãy lập dàn ý cho **Tập ${epTag}** của kênh **${contentConfig.page_name}** dựa trên **HỒ SƠ TRUYỆN MA DIỄN ĐÀN CÓ THẬT** dưới đây (biên tập lại trọn vẹn 100% độc bản, kể bằng **ngôi thứ nhất "Tôi"** chân thực đến lạnh người, dài ~12-14 phút với đúng ${chapterCount} hồi liền mạch):

HỒ SƠ NGUỒN DIỄN ĐÀN ĐÊM NAY:
- Quốc gia / Nguồn diễn đàn: ${forumDossier.region} — ${forumDossier.source_badge}
- Lời giới thiệu nguồn: ${forumDossier.source_intro}
- Tên truyện gợi ý: ${forumDossier.story_title}
- Bối cảnh mở đầu: ${forumDossier.premise}
- 3 đợt leo thang kinh hoàng: ${(forumDossier.escalation_beats || []).join(' || ')}
- Cú lật kèo rợn gáy phút cuối (Final Twist): ${forumDossier.final_twist}
- Gợi ý từ khóa hình ảnh u ám: ${(forumDossier.visual_keywords || []).join(', ')}

QUY TẮC TẠO SỨC HÚT TRIỆU VIEW:
- Phải nêu rõ nguồn diễn đàn & quốc gia (${forumDossier.region}) ngay trong tiêu đề, mô tả và hồi mở đầu để tăng độ chân thực ám ảnh.
- Chia đúng ${chapterCount} hồi có nhịp leo thang rõ rệt:
  * Hồi 1: Cold Open 15 giây cắt từ khoảnh khắc kinh hoàng nhất -> giới thiệu nguồn diễn đàn -> nhân vật "Tôi" bước vào bối cảnh đời thường & nhận lời cảnh báo kỳ lạ.
  * Hồi 2: Đợt rợn gáy thứ 1 (dấu hiệu dị thường lúc nửa đêm, mùi lạ, nhiệt độ tụt, âm thanh nhỏ bất thường).
  * Hồi 3: Đợt rợn gáy thứ 2 (câu chuyện quá khứ đáng sợ của địa điểm qua lời nhân chứng bản địa / người gác đêm).
  * Hồi 4: Đợt rợn gáy thứ 3 (mắc kẹt lúc 2-3 giờ sáng, tiếng gõ cửa/bước chân/hộp nhạc tiến sát ngay bên ngoài).
  * Hồi 5: Cao trào đối mặt trực diện kinh hoàng nhất khiến tim đập loạn nhịp.
  * Hồi 6: Tưởng đã thoát nạn -> CÚ TWIST LẠNH SỐNG LƯNG PHÚT CUỐI (${forumDossier.final_twist}) + lời nhắc nhẹ đây là truyện tâm linh sưu tầm diễn đàn mang tính giải trí & lời chào đêm khuya.

Trả về DUY NHẤT một JSON object hợp lệ (không markdown):
{
  "story_name": "${forumDossier.story_title.replace(/"/g, "'")}",
  "title": "TRUYỆN MA ${forumDossier.region.toUpperCase()} ${epTag}: Tên truyện ngắn gọn cực rợn (Nguồn Diễn Đàn - Full)",
  "topic": "Tóm tắt cốt truyện chính trong 1 câu rợn người (15-25 từ tiếng Việt)",
  "setting": "Bối cảnh không gian, thời gian, nhân vật 'Tôi' và mạch sự kiện xuyên suốt cả 6 hồi để giữ nhất quán 100%",
  "description": "Mô tả ám ảnh đăng YouTube & Facebook (nêu rõ nguồn ${forumDossier.source_intro}, gợi tò mò tuyệt đối KHÔNG spoil cú twist cuối, khuyên đeo tai nghe, lưu ý truyện tâm linh sưu tầm giải trí + hashtags ${(contentConfig.default_hashtags || []).join(' ')})",
  "first_comment": "1 bình luận mở đầu cực cuốn (hỏi khán giả nghe tới hồi mấy thì nổi da gà và bình chọn tối mai kể tiếp truyện Thái Lan [1], Trung Quốc [2] hay Voz Việt Nam [3]!)",
  "thumbnail_keywords": "${(forumDossier.visual_keywords || ['dark abandoned corridor night'])[0]}",
  "chapters": [
    {
      "index": 1,
      "chapter_title": "Hồi 1: Tiêu đề ngắn gợi rợn gáy",
      "plot_summary": "Tóm tắt diễn biến chi tiết hồi này (2-3 câu tiếng Việt)",
      "image_prompt": "Dark eerie 16:9 cinematic Asian horror photography matching this chapter, moody mist, strictly no text",
      "stock_keywords": "2-3 simple English atmospheric horror keywords"
    }
  ]
}
Mảng "chapters" phải có ĐÚNG ${chapterCount} phần tử.`;
  }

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
  "first_comment": "1 câu bình luận mở đầu dạng điểm danh thả tim / bình chọn cực dễ tương tác bằng tiếng Việt (ví dụ: 'Nghe tới hồi mấy bạn nổi da gà? Bấm Thích điểm danh hội nghe truyện đêm khuya và bình luận số hồi bên dưới nhé!')",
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

  if (contentConfig.story_mode === 'nostalgia_8x') {
    return `Bạn là biên tập viên radio tâm sự đêm khuya giàu cảm xúc cho thế hệ 8X Việt Nam (giọng thủ thỉ trầm ấm, có nhịp ngắt hơi tự nhiên).
Hãy viết chi tiết **${chapter.chapter_title}** (Phần ${chapter.index}/${totalChapters}) của số radio "${outline.story_name}".

Thông tin nhất quán:
- Bối cảnh & mạch cảm xúc: ${outline.setting}
- Phần trước: ${previousSummary || '(Đây là phần mở đầu)'}
- Nhiệm vụ phần này: ${chapter.plot_summary}

QUY TẮC BẮT BUỘC:
1. Chia phần này thành ĐÚNG **6 phân đoạn (beats)** liên tiếp. Mỗi beat dài **55–70 từ tiếng Việt** (tổng cả phần **330–400 từ** — KHÔNG được dưới 280 từ).
2. ${
      isFirst
        ? `Beat đầu tiên áp dụng kỹ thuật MỞ ĐẦU CHẠM TIM NGAY (Cold Open 15 giây): mở bằng 1 câu hỏi/hình ảnh ký ức 8X cực thấm chạm ngay nỗi lòng tuổi 35-45, sau đó nối gọn lời dẫn: "...Mời bạn pha tách trà nóng cùng Ký Ức 8X lắng nghe câu chuyện: ${outline.story_name}." (pace: "slow", sfx: "cassette", pause_after: 1.2), rồi từ beat 2 đi thẳng vào mạch tâm sự.`
        : 'Beat đầu nối tiếp thật mềm mại từ phần trước, KHÔNG lặp lại lời chào hay tiêu đề phần.'
    }
3. ${
      isLast
        ? `Beat áp chót gửi gắm một lời chiêm nghiệm ấm lòng cho tuổi 35-45, beat cuối là lời chúc ngủ ngon (pace: "slow", sfx: "piano-chime"): "Số radio ${outline.story_name} xin khép lại tại đây. ${contentConfig.cta} Chúc bạn một đêm thật bình yên."`
        : 'Beat cuối để lại một câu lắng đọng kèm vòng lặp mở (Open Loop) gợi tò mò về ký ức ở phần kế tiếp (pause_after: 1.1, sfx: "piano-chime").'
    }
4. Văn xuôi thuần túy để đọc thành tiếng: KHÔNG markdown, KHÔNG emoji, KHÔNG chú thích ngoặc vuông. Chèn dấu phẩy và dấu ba chấm tự nhiên.
5. Chọn nhịp đọc ("pace") và SFX phù hợp (dùng tiết chế 1-2 SFX/phần, còn lại để "none"):
   - pace: "slow" (chậm lắng đọng), "normal" (thủ thỉ trầm ấm), "tense" (dạt dào cao trào cảm xúc), "whisper" (nhỏ nhẹ tâm tình).
   - sfx: "none" | "cassette" (băng cassette xưa) | "piano-chime" (hợp âm piano ấm) | "wind" (gió đêm dịu).
   - pause_after: số giây lặng sau beat (0.6 đến 1.6).

Trả về DUY NHẤT một JSON object hợp lệ:
{
  "beats": [
    {
      "text": "Đoạn tâm sự tiếng Việt giàu hình ảnh ký ức 8X...",
      "pace": "normal",
      "pause_after": 1.0,
      "sfx": "none"
    }
  ]
}`;
  }

  const sourceLine = outline.source_intro
    ? `- Nguồn diễn đàn cần nhắc tự nhiên ở Hồi 1: ${outline.source_intro} (${outline.region || ''})\n`
    : '';
  const preferredSfxHint =
    Array.isArray(outline.preferred_sfx) && outline.preferred_sfx.length > 0
      ? outline.preferred_sfx.join(', ')
      : 'knock, footsteps, clock, musicbox, whisper-ghost, violin-screech, creak, thunder, wind, bell, heartbeat, stinger';

  return `Bạn là bậc thầy kể chuyện ma phát thanh đêm khuya triệu view Việt Nam (phong cách chậm rãi, trầm sâu, rùng rợn tận xương tủy như MC Đình Soạn / Đất Đồng Radio / The Ghost Radio).
Hãy viết chi tiết **${chapter.chapter_title}** (Hồi ${chapter.index}/${totalChapters}) của truyện ma "${outline.story_name}" bằng **NGÔI THỨ NHẤT ("Tôi")** chân thực như người trong cuộc đang kể lại lúc 2 giờ sáng.

Thông tin nhất quán của cả câu chuyện:
${sourceLine}- Bối cảnh & nhân vật: ${outline.setting}
- Diễn biến hồi trước: ${previousSummary || '(Đây là hồi mở đầu)'}
- Nhiệm vụ của hồi này: ${chapter.plot_summary}

QUY TẮC KỂ CHUYỆN MA TRIỆU VIEW BẮT BUỘC:
1. Chia hồi này thành ĐÚNG **6 đến 7 phân đoạn (beats)** liên tiếp. Mỗi beat dài **52–68 từ tiếng Việt** (tổng cả hồi **340–420 từ** — KHÔNG được viết qua loa dưới 290 từ).
2. Tả cực sâu **giác quan rùng rợn** (nhiệt độ đột ngột lạnh buốt, mùi ẩm mốc/mùi nhang tàn/mùi bùn đất, ánh đèn huỳnh quang nhấp nháy, cảm giác có ánh mắt sau gáy, hơi thở lạnh sát tai, tiếng gõ cửa 3 nhịp chậm rãi, thoại nhân vật ngắn lạnh người). Dùng dấu ba chấm "..." trước các chi tiết gây sốc để giọng đọc ngắt hơi căng như dây đàn!
3. ${
    isFirst
      ? `Beat đầu tiên áp dụng kỹ thuật COLD OPEN 15 GIÂY RỢN GÁY: TUYỆT ĐỐI KHÔNG chào hỏi sáo rỗng trước! Thả thẳng người nghe vào 1 câu thoại/khoảnh khắc kinh hoàng nhất của truyện, dừng lặng rồi mới hạ giọng giới thiệu nguồn diễn đàn thật cuốn: "...Đó là lời kể có thật từ ${outline.source_intro || 'một thành viên ẩn danh trên diễn đàn tâm linh'}. Mời quý vị đeo tai nghe, tắt bớt đèn và lắng nghe câu chuyện: ${outline.story_name}." (pace: "slow", sfx: "bell", pause_after: 1.5), rồi từ beat 2 đi thẳng vào mạch truyện ngôi thứ nhất.`
      : 'Beat đầu nối tiếp mạch truyện mượt mà từ hồi trước, KHÔNG lặp lại tiêu đề hồi hay lời chào.'
  }
4. ${
    isLast
      ? `Beat áp chót tung ra CÚ TWIST LẠNH SỐNG LƯNG PHÚT CUỐI thật sắc bén và bất ngờ (pace: "whisper" hoặc "climax", sfx: "violin-screech", pause_after: 1.8). Beat cuối hạ giọng trầm lắng (pace: "slow", sfx: "bell"): "Câu chuyện tâm linh sưu tầm diễn đàn ${outline.story_name} đến đây khép lại, mang tính giải trí thư giãn đêm khuya. ${contentConfig.cta} Chúc quý vị một đêm thật bình an."`
      : 'Beat cuối tạo cú dừng hồi hộp nghẹt thở (Cliffhanger) khiến người nghe không thể bấm tắt (pause_after: 1.3, sfx: "stinger" hoặc "violin-screech").'
  }
5. Văn xuôi thuần túy để đọc thành tiếng: KHÔNG dùng markdown, KHÔNG emoji, KHÔNG chú thích ngoặc vuông.
6. Phối hợp ĐA DẠNG 3–4 hiệu ứng âm thanh KINH DỊ mỗi hồi (ưu tiên: ${preferredSfxHint}) khớp ĐÚNG giây tình tiết xảy ra, các beat còn lại để "none":
   - pace: "slow" (chậm rợn gáy), "normal" (kể trầm sâu), "tense" (dồn dập nghẹt thở), "whisper" (thì thầm sát tai lạnh buốt), "climax" (cao trào sốc/cú twist).
   - sfx: "none" | "knock" (3 tiếng gõ cửa 3h sáng) | "footsteps" (tiếng bước chân hành lang) | "clock" (đồng hồ tích-tắc nửa đêm) | "musicbox" (hộp nhạc ma ám lạc tông) | "whisper-ghost" (tiếng thở thì thầm trái-phải) | "violin-screech" (vĩ cầm rít lạnh sống lưng) | "creak" (cửa gỗ kẽo kẹt) | "thunder" (sấm sét) | "wind" (gió rít) | "bell" (chuông đồng) | "heartbeat" (tim đập dồn dập) | "stinger" (rùng mình chuyển hồi).
   - pause_after: số giây lặng sau beat (từ 0.7 đến 1.9).

Trả về DUY NHẤT một JSON object hợp lệ:
{
  "beats": [
    {
      "text": "Đoạn văn kể chuyện ngôi thứ nhất 52-68 từ giàu cảm giác rùng rợn...",
      "pace": "slow",
      "pause_after": 1.3,
      "sfx": "knock"
    }
  ]
}`;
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

async function fetchChapterImage({ channelId, idx, imagePrompt, stockKeywords, dayDir, state }) {
  const baseName = `chapter-${idx}`;

  // Tầng 0 (Kênh Ký Ức 8X): Ưu tiên 100% ảnh chụp tư liệu THẬT thời kỳ 1989–1999 Việt Nam
  // (bỏ qua hoàn toàn ảnh AI vẽ giả để giữ trọn sự chân thật, chạm đúng ký ức thế hệ 8X!)
  if (channelId === 'ky-uc-8x-radio' || channelId === 'ky-uc-8x') {
    try {
      const real8x = await resolveContextualImage({
        channelId,
        sceneIndex: idx - 1,
        stockKeywords,
        imagePrompt,
        destBasePath: path.join(dayDir, baseName),
        preferLandscape: true,
        state,
      });
      if (real8x) {
        console.log(`  [Ảnh hồi ${idx}] OK ảnh tư liệu 19xx thật từ ${real8x.source} (${real8x.fileName}, ${real8x.kb} KB)`);
        return real8x.fileName;
      }
    } catch (err) {
      console.warn(`  [Ảnh hồi ${idx}/8X] Lỗi: ${err.message}`);
    }
  }

  // Tầng 1: Pollinations AI 1280x720 (tự bỏ qua nếu 402/403)
  if (!state.pollinationsDisabled) {
    try {
      if (idx > 1) await sleep(3500);
      const seed = Math.floor(Math.random() * 900_000) + 100_000;
      const cleanPrompt = `${imagePrompt}, 16:9 widescreen cinematic atmospheric scene, strictly no text`.slice(0, 320);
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

  // Tầng 2: Lõi tìm ảnh ngang 16:9 ĐÚNG NGỮ CẢNH (Openverse + Wikimedia — bỏ hoàn toàn Picsum ngẫu nhiên!)
  try {
    const res = await resolveContextualImage({
      channelId,
      sceneIndex: idx - 1,
      stockKeywords,
      imagePrompt,
      destBasePath: path.join(dayDir, baseName),
      preferLandscape: true,
      state,
    });
    if (res) {
      console.log(`  [Ảnh hồi ${idx}] OK đúng ngữ cảnh từ ${res.source} (${res.fileName}, ${res.kb} KB)`);
      return res.fileName;
    }
  } catch (err) {
    console.warn(`  [Ảnh hồi ${idx}] Lỗi VisualEngine: ${err.message}`);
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

  const forumDossier = contentConfig.story_mode === 'nostalgia_8x' ? null : pickForumHorrorStory(posts);
  if (forumDossier) {
    console.log(`👻 Chọn hồ sơ Truyện Ma Diễn Đàn [${forumDossier.region}]: ${forumDossier.id} — ${forumDossier.story_title}`);
  }

  console.log(`🕯️ [1/3] Đang lập dàn ý Truyện Ma Tập ${epTag} (${runKey})...`);
  const outlineRes = await callGemini({
    prompt: buildOutlinePrompt({ episodeNumber, contentConfig, previousTopics, forumDossier }),
    apiKey: geminiKey,
    expectJson: true,
    temperature: 0.92,
  });
  const outline = parseModelJson(outlineRes.text);
  if (forumDossier) {
    outline.source_badge = forumDossier.source_badge;
    outline.source_intro = forumDossier.source_intro;
    outline.region = forumDossier.region;
    outline.preferred_sfx = forumDossier.preferred_sfx;
  }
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

  const VALID_PACES = new Set(['slow', 'normal', 'tense', 'whisper', 'climax']);
  const VALID_SFX = new Set([
    'none',
    'thunder',
    'creak',
    'wind',
    'bell',
    'heartbeat',
    'stinger',
    'knock',
    'footsteps',
    'clock',
    'violin-screech',
    'musicbox',
    'whisper-ghost',
    'cassette',
    'piano-chime',
  ]);

  console.log(`✍️ [2/3] Đang viết chi tiết ${outline.chapters.length} hồi có nhịp đọc & hiệu ứng SFX...`);
  for (let i = 0; i < outline.chapters.length; i++) {
    const ch = outline.chapters[i];
    const chIndex = i + 1;
    ch.index = chIndex;
    console.log(`  📖 Viết Hồi ${chIndex}/${outline.chapters.length}: ${ch.chapter_title}...`);

    let beats = [];
    let words = 0;
    let usedModel = '';

    // Chống hồi bị viết quá ngắn (< 200 từ): tự động gọi lại 1 lần nếu thiếu độ dài
    for (let chTry = 1; chTry <= 2; chTry++) {
      const chRes = await callGemini({
        prompt: buildChapterPrompt({
          outline,
          chapter: ch,
          totalChapters: outline.chapters.length,
          previousSummary: prevSummary,
          contentConfig,
        }),
        apiKey: geminiKey,
        expectJson: true,
        temperature: 0.9,
      });
      usedModel = chRes.model;
      const parsed = parseModelJson(chRes.text);
      const rawBeats = Array.isArray(parsed?.beats) ? parsed.beats : [];
      const cleanedBeats = rawBeats
        .map((b) => {
          const text = String(b?.text || '')
            .replace(/[*#_`~]/g, '')
            .replace(/\[[^\]]*\]/g, '')
            .replace(/\s+/g, ' ')
            .trim();
          const pace = VALID_PACES.has(String(b?.pace || '').toLowerCase())
            ? String(b.pace).toLowerCase()
            : 'normal';
          const sfx = VALID_SFX.has(String(b?.sfx || '').toLowerCase())
            ? String(b.sfx).toLowerCase()
            : 'none';
          const pauseAfter = Math.max(0.5, Math.min(2.0, Number(b?.pause_after) || 0.9));
          return { text, pace, pause_after: pauseAfter, sfx };
        })
        .filter((b) => b.text.length > 5);

      const candidateWords = cleanedBeats.reduce((sum, b) => sum + b.text.split(/\s+/).filter(Boolean).length, 0);
      if (candidateWords >= words) {
        beats = cleanedBeats;
        words = candidateWords;
      }
      if (words >= 220) break;
      console.warn(`     ⚠️ Hồi ${chIndex} hơi ngắn (${words} từ), đang viết lại đầy đủ hơn...`);
      await sleep(1500);
    }

    const cleanNarration = beats.map((b) => b.text).join('\n\n');
    const sfxCount = beats.filter((b) => b.sfx !== 'none').length;
    totalWords += words;
    console.log(`     → ${words} từ, ${beats.length} nhịp đọc, ${sfxCount} hiệu ứng SFX (${usedModel})`);

    const imagePath = await fetchChapterImage({
      channelId: opts.channel,
      idx: chIndex,
      imagePrompt: `${ch.chapter_title || ''} ${ch.plot_summary || ''} ${ch.image_prompt || contentConfig.visual_style}`,
      stockKeywords: ch.stock_keywords || outline.thumbnail_keywords || 'Vietnam 1990s street bicycle',
      dayDir,
      state: imgState,
    });

    chaptersOut.push({
      index: chIndex,
      chapter_title: ch.chapter_title,
      plot_summary: ch.plot_summary,
      narration: cleanNarration,
      beats,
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
    story_dossier_id: forumDossier?.id || '',
    region: forumDossier?.region || '',
    source_badge: forumDossier?.source_badge || '',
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
