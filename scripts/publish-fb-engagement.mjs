/**
 * Tự động tạo & đăng Bài Tương Tác Dạng Ảnh 1080x1080 lúc 12:00 trưa trên Facebook Page
 * (câu hỏi bình chọn 1 vs 2 / câu nói chữa lành / tình huống tranh luận) để kéo Lượt Thích
 * & Bình luận tự nhiên, làm nóng thuật toán giúp các video Reels/Shorts đạt Reach cao gấp nhiều lần.
 *
 * Dùng font chuyên dụng Be Vietnam Pro + sanitizeDisplayText() + expansion=none (0% lỗi ô vuông).
 *
 * Cách dùng:
 *  node scripts/publish-fb-engagement.mjs --channel meo-ai
 *  node scripts/publish-fb-engagement.mjs --channel vf3 --dry-run
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import dotenv from 'dotenv';
import ffmpegPath from 'ffmpeg-static';
import {
  ROOT_DIR,
  getTodayVN,
  loadChannelConfig,
  resolveDedicatedVietnameseFont,
  sanitizeDisplayText,
} from './channel-utils.mjs';
import { resolveShopeeOffer, appendShopeeToFirstComment } from './shopee-utils.mjs';
import { postFbFirstComment } from './fb-comment-utils.mjs';

dotenv.config({ path: path.join(ROOT_DIR, '.env') });

const FFMPEG_BIN =
  process.platform === 'linux' && fs.existsSync('/usr/bin/ffmpeg')
    ? '/usr/bin/ffmpeg'
    : ffmpegPath;

function resolveEngagementHistoryPath(channelId) {
  return path.join(ROOT_DIR, 'output', `history-engagement-${channelId}.json`);
}

const CHANNEL_THEMES = {
  'meo-ai': {
    bg: '#0F172A',
    card: '#1E293B',
    accent: '#FACC15',
    badgeText: '#0F172A',
    header: 'MẸO AI MỖI NGÀY | HỎI NHANH TRƯA NAY',
    footer: 'BẤM THÍCH & BÌNH LUẬN Ý KIẾN CỦA BẠN BÊN DƯỚI!',
    styleHint: '1 câu hỏi bình chọn 1 vs 2 hoặc mẹo AI siêu ngắn gây tò mò cho dân văn phòng / freelancer Việt Nam',
  },
  'phat-giao': {
    bg: '#1C140D',
    card: '#291D12',
    accent: '#F59E0B',
    badgeText: '#1C140D',
    header: 'TĨNH TÂM | LỜI PHẬT DẠY BUỔI TRƯA',
    footer: 'THẢ TIM GỬI LỜI CHÚC BÌNH AN CHO GIA ĐÌNH NHÉ!',
    styleHint: '1 câu chiêm nghiệm Phật pháp ngắn gọn sâu sắc chữa lành tâm an (rất dễ khiến người đọc bấm Thích và Chia sẻ)',
  },
  'luat-doi-song': {
    bg: '#0F172A',
    card: '#1E1B2E',
    accent: '#EF4444',
    badgeText: '#FFFFFF',
    header: 'LUẬT & ĐỜI SỐNG | TRANH LUẬN TRƯA NAY',
    footer: 'BẠN CHỌN 1 HAY 2? THÍCH & BÌNH LUẬN QUAN ĐIỂM!',
    styleHint: '1 tình huống pháp luật đời sống thực tế ngắn gọn dạng Đúng hay Sai / Chọn 1 hay 2 để kéo tranh luận văn minh (KHÔNG bịa số điều luật)',
  },
  vf3: {
    bg: '#082F49',
    card: '#0C4A6E',
    accent: '#38BDF8',
    badgeText: '#082F49',
    header: 'VF3 VIETNAM | GÓC ANH EM CHỦ XE',
    footer: 'CHỦ XE VF3 THẢ TIM & BÌNH LUẬN TRẢI NGHIỆM NHÉ!',
    styleHint: '1 câu hỏi bình chọn 1 vs 2 hoặc khảo sát thực tế cho cộng đồng chủ xe và người sắp mua VinFast VF3 tại Việt Nam',
  },
  'truyen-ma': {
    bg: '#09090B',
    card: '#18181B',
    accent: '#DC2626',
    badgeText: '#FFFFFF',
    header: 'ĐÊM KHUYA KỂ CHUYỆN MA | GÓC TÂM LINH',
    footer: 'BẤM THÍCH ĐIỂM DANH | HẸN 21H TỐI NAY NGHE TRUYỆN FULL!',
    styleHint: '1 câu hỏi gợi tò mò về chuyện tâm linh dân gian / thói quen nghe truyện ma đêm khuya (nhẹ nhàng, bí ẩn, không bạo lực)',
  },
  'ky-uc-8x': {
    bg: '#1C140D',
    card: '#2B1F14',
    accent: '#D97706',
    badgeText: '#FFFFFF',
    header: 'KÝ ỨC 8X | GÓC HOÀI NIỆM BUỔI TRƯA',
    footer: 'THẾ HỆ 8X THẢ TIM ĐIỂM DANH & KỂ CHUYỆN XƯA BÊN DƯỚI!',
    styleHint: '1 câu hỏi gợi ký ức tuổi thơ 8X (mùa hè mất điện, lưu bút, băng cassette, quán nét, món ăn vặt xưa) hoặc dòng tâm sự cực thấm của tuổi 35-45 khiến người 8X muốn bấm Thích và bình luận kể chuyện của mình ngay',
  },
  'am-thuc': {
    bg: '#431407',
    card: '#7C2D12',
    accent: '#FACC15',
    badgeText: '#431407',
    header: 'BẾP NGON MỖI NGÀY | HÔM NAY ĂN GÌ?',
    footer: 'BẠN CHỌN MÓN NÀO? BẤM THÍCH & BÌNH LUẬN CÔNG THỨC YÊU THÍCH!',
    styleHint: '1 câu hỏi bình chọn 1 vs 2 về món cơm nhà Việt Nam siêu đưa cơm hoặc mẹo nấu ăn nhanh gọn khiến hội yêu bếp muốn bấm Thích và bình luận ngay (ví dụ: Thịt kho tàu hay Cá kho tộ? Sườn xào chua ngọt hay Cánh gà chiên mắm?)',
  },
  'chong-lua-dao': {
    bg: '#090D16',
    card: '#111827',
    accent: '#DC2626',
    badgeText: '#FFFFFF',
    header: 'CẢNH GIÁC LỪA ĐẢO 24/7 | THỬ TÀI NHẬN DIỆN',
    footer: 'BẠN XỬ LÝ THẾ NÀO? BẤM THÍCH & BÌNH LUẬN ĐỂ CÙNG CẢNH GIÁC!',
    styleHint: '1 câu đố tình huống nhận diện bẫy lừa đảo trực tuyến cực thực tế tại Việt Nam (ví dụ cuộc gọi giả danh shipper, tin nhắn khóa tài khoản, việc nhẹ lương cao, mã QR lạ) với 2 phương án xử lý 1 vs 2 để mọi người tranh luận và chia sẻ cho cha mẹ, gia đình',
  },
};

function parseArgs(argv) {
  const opts = { channel: 'meo-ai', date: getTodayVN(), dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--channel' && argv[i + 1]) opts.channel = argv[++i];
    else if (argv[i] === '--date' && argv[i + 1]) opts.date = argv[++i];
    else if (argv[i] === '--dry-run') opts.dryRun = true;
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

function wrapLines(text, maxChars, maxLines) {
  const paragraphs = sanitizeDisplayText(text)
    .replace(/\s+\/\s+/g, '\n')
    .split('\n')
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const lines = [];
  for (const para of paragraphs) {
    const words = para.split(/\s+/);
    let cur = '';
    for (const w of words) {
      if (!cur) cur = w;
      else if ((cur + ' ' + w).length <= maxChars) cur += ' ' + w;
      else {
        lines.push(cur);
        cur = w;
      }
    }
    if (cur) lines.push(cur);
  }
  return lines.slice(0, maxLines).join('\n');
}

function escapeFilterPath(p) {
  return p.replace(/\\/g, '/').replace(/:/g, '\\:');
}

async function generateEngagementPost({ channelId, contentConfig, theme, previousTopics, apiKey }) {
  const recent = previousTopics.length > 0 ? previousTopics.slice(-30).map((t, i) => `${i + 1}. ${t}`).join('\n') : '(Chưa có)';
  const prompt = `Bạn là chuyên gia tăng tương tác tự nhiên cho Facebook Page "${contentConfig.page_name}".
Hãy tạo 1 bài đăng tương tác buổi trưa (12:00) theo phong cách: ${theme.styleHint}.

Chủ đề đã đăng gần đây (KHÔNG lặp lại):
${recent}

Trả về DUY NHẤT 1 JSON object hợp lệ:
{
  "topic": "Tóm tắt ngắn chủ đề (8-14 từ)",
  "card_headline": "Câu hỏi / Câu nói chính in cực to trên ảnh 1080x1080 (tối đa 16 từ tiếng Việt, KHÔNG dùng emoji)",
  "card_subtext": "2 lựa chọn ngắn (ví dụ: '1. ... / 2. ...') hoặc 1 câu ý nghĩa bổ sung in dưới câu chính (tối đa 22 từ tiếng Việt, KHÔNG emoji)",
  "caption": "Caption đăng kèm ảnh trên Facebook (3-4 câu tiếng Việt tự nhiên, mời người xem bấm Thích & để lại bình luận + hashtags ${(contentConfig.default_hashtags || []).join(' ')})"
}`;

  const candidates = [
    process.env.GEMINI_TEXT_MODEL,
    'gemini-flash-lite-latest',
    'gemini-3.5-flash-lite',
    'gemini-flash-latest',
    'gemini-3.5-flash',
  ].filter(Boolean);

  let lastErr = null;
  for (let round = 1; round <= 2; round++) {
    if (round > 1) await new Promise((r) => setTimeout(r, 3500));
    for (const model of candidates) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(55000),
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: { responseMimeType: 'application/json', temperature: 0.92, thinkingConfig: { thinkingLevel: 'minimal' } },
          }),
        });
        const data = await res.json();
        const raw = data.candidates?.[0]?.content?.parts?.find((p) => p.text)?.text;
        if (res.ok && !data.error && raw) {
          return parseModelJson(raw);
        }
        lastErr = `Model ${model}: HTTP ${res.status}`;
      } catch (err) {
        lastErr = `Model ${model}: ${err.message}`;
      }
    }
  }
  throw new Error(`Không tạo được bài tương tác bằng Gemini: ${lastErr}`);
}

// Dựng ảnh thẻ tương tác 1080x1080 sắc nét bằng font chuyên dụng Be Vietnam Pro (0% lỗi ô vuông)
function renderEngagementCard({ theme, headline, subtext, outPng, workDir }) {
  const boldFont = resolveDedicatedVietnameseFont('bold');
  const extraFont = resolveDedicatedVietnameseFont('extrabold');

  const headerFile = path.join(workDir, 'card-header.txt');
  const headlineFile = path.join(workDir, 'card-headline.txt');
  const subFile = path.join(workDir, 'card-sub.txt');
  const footerFile = path.join(workDir, 'card-footer.txt');

  fs.writeFileSync(headerFile, sanitizeDisplayText(theme.header), 'utf8');
  fs.writeFileSync(headlineFile, wrapLines(headline, 21, 4), 'utf8');
  fs.writeFileSync(subFile, wrapLines(subtext, 30, 4), 'utf8');
  fs.writeFileSync(footerFile, sanitizeDisplayText(theme.footer), 'utf8');

  const vf = [
    `drawbox=x=54:y=54:w=972:h=972:color=${theme.card}:t=fill`,
    `drawbox=x=54:y=54:w=972:h=972:color=${theme.accent}@0.85:t=8`,
    `drawbox=x=110:y=115:w=860:h=74:color=${theme.accent}:t=fill`,
    `drawbox=x=110:y=870:w=860:h=86:color=black@0.45:t=fill`,
    `drawbox=x=110:y=870:w=860:h=4:color=${theme.accent}:t=fill`,
    `drawtext=fontfile='${escapeFilterPath(extraFont)}':textfile='${escapeFilterPath(headerFile)}':expansion=none:fontcolor=${theme.badgeText}:fontsize=28:x=(w-text_w)/2:y=137`,
    `drawtext=fontfile='${escapeFilterPath(extraFont)}':textfile='${escapeFilterPath(headlineFile)}':expansion=none:fontcolor=white:fontsize=56:line_spacing=18:x=(w-text_w)/2:y=280`,
    `drawtext=fontfile='${escapeFilterPath(boldFont)}':textfile='${escapeFilterPath(subFile)}':expansion=none:fontcolor=#E2E8F0:fontsize=34:line_spacing=16:x=(w-text_w)/2:y=630`,
    `drawtext=fontfile='${escapeFilterPath(boldFont)}':textfile='${escapeFilterPath(footerFile)}':expansion=none:fontcolor=${theme.accent}:fontsize=24:x=(w-text_w)/2:y=902`,
  ].join(',');

  const res = spawnSync(
    FFMPEG_BIN,
    ['-y', '-f', 'lavfi', '-i', `color=c=${theme.bg}:s=1080x1080:d=1`, '-vf', vf, '-frames:v', '1', outPng],
    { encoding: 'utf8' }
  );
  if (res.status !== 0) {
    throw new Error(`FFmpeg dựng thẻ tương tác lỗi: ${(res.stderr || '').slice(-600)}`);
  }
}

async function publishPhotoToFacebook({ pageId, accessToken, graphVersion, photoPath, caption }) {
  const form = new FormData();
  form.append('access_token', accessToken);
  form.append('caption', caption);
  form.append('published', 'true');
  form.append('source', new Blob([fs.readFileSync(photoPath)], { type: 'image/png' }), 'engagement-card.png');

  const res = await fetch(`https://graph.facebook.com/${graphVersion}/${pageId}/photos`, {
    method: 'POST',
    body: form,
  });
  const data = await res.json();
  if (!res.ok || data.error || !data.id) {
    throw new Error(`Đăng ảnh tương tác Facebook lỗi: ${JSON.stringify(data)}`);
  }
  return { photo_id: data.id, post_id: data.post_id || data.id };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const contentConfig = loadChannelConfig(opts.channel);
  const theme = CHANNEL_THEMES[opts.channel] || CHANNEL_THEMES['meo-ai'];
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) throw new Error('Thiếu GEMINI_API_KEY.');

  const historyPath = resolveEngagementHistoryPath(opts.channel);
  const history = fs.existsSync(historyPath) ? JSON.parse(fs.readFileSync(historyPath, 'utf8')) : { posts: [] };
  const posts = Array.isArray(history.posts) ? history.posts : [];
  const prevTopics = posts.map((p) => p.topic).filter(Boolean);

  console.log(`💬 [${opts.channel}] Đang tạo Bài Tương Tác 12:00 trưa (${contentConfig.page_name})...`);
  const generated = await generateEngagementPost({
    channelId: opts.channel,
    contentConfig,
    theme,
    previousTopics: prevTopics,
    apiKey,
  });

  const workDir = path.join(ROOT_DIR, 'output', `engagement-${opts.channel}-${opts.date}`);
  fs.mkdirSync(workDir, { recursive: true });
  const outPng = path.join(workDir, 'card.png');
  renderEngagementCard({
    theme,
    headline: generated.card_headline || generated.topic,
    subtext: generated.card_subtext || '',
    outPng,
    workDir,
  });
  console.log(`  🖼️ Đã dựng thẻ ảnh 1080x1080: ${outPng}`);

  if (opts.dryRun) {
    console.log(`=== ENGAGEMENT DRY RUN [${opts.channel}] ===`);
    console.log(`Headline : ${generated.card_headline}`);
    console.log(`Subtext  : ${generated.card_subtext}`);
    console.log(`Caption  : ${generated.caption}`);
    return;
  }

  const pageId = (process.env[contentConfig.fb_page_id_env || 'FB_PAGE_ID'] || '').trim();
  const token = (process.env[contentConfig.fb_token_env || 'FB_PAGE_ACCESS_TOKEN'] || '').trim();
  const graphVersion = (process.env.FB_GRAPH_VERSION || 'v22.0').trim();

  if (!pageId || !token) {
    console.log(`⏭️ Bỏ qua [${opts.channel}] vì chưa cấu hình Page ID / Token.`);
    return;
  }

  const fbRes = await publishPhotoToFacebook({
    pageId,
    accessToken: token,
    graphVersion,
    photoPath: outPng,
    caption: generated.caption,
  });

  const shopeeOffer = resolveShopeeOffer({
    channelId: opts.channel,
    title: generated.card_headline || generated.topic || '',
    topic: generated.topic || '',
    text: generated.caption || '',
  });
  const engComment = appendShopeeToFirstComment(contentConfig.first_comment_fallback || '', shopeeOffer);
  if (engComment) {
    await postFbFirstComment({
      graphVersion,
      pageId,
      postId: fbRes.post_id,
      accessToken: token,
      message: engComment,
      isPhoto: true,
      label: `FB Tương Tác ${opts.channel}`,
    });
  }

  posts.push({
    channel: opts.channel,
    date: opts.date,
    topic: generated.topic,
    headline: generated.card_headline,
    post_id: fbRes.post_id,
    published_at: new Date().toISOString(),
  });
  fs.writeFileSync(historyPath, JSON.stringify({ posts }, null, 2), 'utf8');

  console.log(`✅ Đã đăng Bài Tương Tác 12:00 trưa cho [${opts.channel}]! Post ID: ${fbRes.post_id}`);
}

main().catch((err) => {
  console.error('❌ Lỗi đăng Bài Tương Tác:', err.message);
  process.exit(1);
});
