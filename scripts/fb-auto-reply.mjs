/**
 * Bot Tự Động Trả Lời Bình Luận Thông Minh & Chốt Đơn Affiliate Cho Toàn Bộ 12 Fanpage Facebook:
 *  - Quét các bài viết & Reels gần nhất của cả 12 Fanpage (dùng quyền pages_read_user_content + pages_manage_engagement)
 *  - Tự động lọc bình luận của khán giả thật (bỏ qua bình luận của chính Page & bình luận đã trả lời)
 *  - Phân loại thông minh 2 nhóm:
 *      1. Ý định mua hàng / hỏi link ("xin link", "mua ở đâu", "giá bao nhiêu", "shopee", "tư vấn"...):
 *         Trả lời thân thiện ngay lập tức + gửi ĐÚNG link Shopee Affiliate & link so giá Tiki/CellphoneS/Lazada
 *         (riêng kênh Góc Đồ Tiện Ích 24/7 khớp chính xác 1-1 sản phẩm trong video đó!) + báo nóng qua Telegram!
 *      2. Bình luận tương tác / bình chọn 1 vs 2 / góp ý / tâm sự:
 *         Dùng Gemini AI (kèm mẫu dự phòng tự nhiên theo chất giọng từng kênh) trả lời ấm áp, ngắn gọn 1-2 câu
 *         để kéo người xem quay lại tương tác lần 2, nhân đôi bình luận & kích hoạt thuật toán đẩy Reach!
 *
 * Cách dùng:
 *  node scripts/fb-auto-reply.mjs
 *  node scripts/fb-auto-reply.mjs --dry-run
 */

import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { ROOT_DIR, loadChannelConfig } from './channel-utils.mjs';
import { resolveShopeeOffer } from './shopee-utils.mjs';

dotenv.config({ path: path.join(ROOT_DIR, '.env') });

const REPLIED_HISTORY_PATH = path.join(ROOT_DIR, 'output', 'replied-comments.json');
const GADGET_CATALOG_PATH = path.join(ROOT_DIR, 'config', 'gadget-catalog.json');
const GADGET_HISTORY_PATH = path.join(ROOT_DIR, 'output', 'history-review-do-hay.json');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const ALL_12_CHANNELS = [
  { id: 'review-do-hay', name: 'Góc Đồ Tiện Ích 24/7', tone: 'nhiệt tình, thân thiện như người bạn hay săn đồ ngon bổ rẻ' },
  { id: 'trung-quoc-viral', name: 'Trạm Vietsub 24/7', tone: 'dí dỏm, hài hước, trẻ trung' },
  { id: 'tin-viral', name: 'Điểm Tin Viral 24/7', tone: 'khách quan, nhanh nhạy, gợi mở tranh luận văn minh' },
  { id: 'chong-lua-dao', name: 'Cảnh Giác Lừa Đảo 24/7', tone: 'tận tâm, trách nhiệm, nhắc nhở bảo vệ gia đình' },
  { id: 'am-thuc', name: 'Bếp Ngon Mỗi Ngày 24/7', tone: 'ấm áp, gần gũi như chị em yêu bếp chia sẻ bí quyết' },
  { id: 'bong-da', name: 'Nhận Định Bóng Đá 24/7', tone: 'sôi nổi, đam mê bóng đá như anh em bình luận viên' },
  { id: 'ky-uc-8x', name: 'Ký Ức 8X - Radio Tâm Sự Đêm Khuya', tone: 'trầm ấm, hoài niệm, chân thành cùng thế hệ 8X' },
  { id: 'truyen-ma', name: 'Đêm Khuya Kể Chuyện Ma', tone: 'bí ẩn nhẹ nhàng, thân thiện với hội nghe truyện đêm khuya' },
  { id: 'vf3', name: 'VF3 VietNam', tone: 'thân thiện, thực tế như anh em trong cộng đồng chủ xe VF3' },
  { id: 'luat-doi-song', name: 'Luật & Đời Sống', tone: 'lịch sự, chuẩn mực, khách quan tôn trọng pháp luật' },
  { id: 'phat-giao', name: 'Tĩnh Tâm - Lời Phật Dạy', tone: 'nhẹ nhàng, an yên, từ bi chúc bình an' },
  { id: 'meo-ai', name: 'Mẹo AI Mỗi Ngày', tone: 'năng động, súc tích, hỗ trợ thực chiến công việc' },
];

const BUY_INTENT_RE =
  /(xin\s*link|link\s*(đâu|dau|mua|sp|sản phẩm|san pham|shopee|lazada|tiki|nào|nao)|mua\s*(ở đâu|o dau|chỗ nào|cho nao|sao|thế nào|the nao|link)|giá\s*(bao nhiêu|bn|sao|nhiêu|nhieu)|bao\s*nhiêu|ib\s*giá|tư\s*vấn|tu\s*van|đặt\s*hàng|dat\s*hang|cho\s*xin\s*link|gửi\s*link|gui\s*link|sản\s*phẩm\s*nào|san\s*pham\s*nao|mua\s*giúp|shop\s*nào)/i;

const SPAM_SKIP_RE = /(http:\/\/|https:\/\/|www\.|zalo\.me|t\.me|vay tiền|lãi suất thấp|tuyển ctv|lô đề|cá độ|fb\.com)/i;

function parseArgs(argv) {
  return {
    dryRun: argv.includes('--dry-run'),
    maxReplies: 18,
  };
}

function loadRepliedState() {
  if (!fs.existsSync(REPLIED_HISTORY_PATH)) return { replied_ids: [], updated_at: '' };
  try {
    const d = JSON.parse(fs.readFileSync(REPLIED_HISTORY_PATH, 'utf8'));
    return { replied_ids: Array.isArray(d.replied_ids) ? d.replied_ids : [], updated_at: d.updated_at || '' };
  } catch {
    return { replied_ids: [], updated_at: '' };
  }
}

function saveRepliedState(state) {
  fs.mkdirSync(path.dirname(REPLIED_HISTORY_PATH), { recursive: true });
  // Giữ 1.500 comment ID gần nhất để file nhẹ mãi mãi
  const trimmed = {
    replied_ids: [...new Set(state.replied_ids)].slice(-1500),
    updated_at: new Date().toISOString(),
  };
  fs.writeFileSync(REPLIED_HISTORY_PATH, JSON.stringify(trimmed, null, 2) + '\n', 'utf8');
}

function resolveExactProductForPost({ channelId, postText, videoId }) {
  // Với kênh Góc Đồ Tiện Ích 24/7: ưu tiên tìm ĐÚNG sản phẩm 1-1 đã đăng cho video đó!
  if (channelId === 'review-do-hay') {
    try {
      const catalog = fs.existsSync(GADGET_CATALOG_PATH)
        ? JSON.parse(fs.readFileSync(GADGET_CATALOG_PATH, 'utf8')).products || []
        : [];
      const hist = fs.existsSync(GADGET_HISTORY_PATH)
        ? JSON.parse(fs.readFileSync(GADGET_HISTORY_PATH, 'utf8')).posts || []
        : [];
      if (videoId) {
        const hitPost = hist.find((p) => String(p.fb_reel_url || '').includes(String(videoId)));
        if (hitPost?.product_id) {
          const prod = catalog.find((x) => x.id === hitPost.product_id);
          if (prod?.shopee_url) {
            return {
              label: prod.short_name || prod.name,
              url: prod.shopee_url,
              secondary: prod.secondary_url
                ? { store: prod.secondary_store || 'Tiki/CellphoneS', label: prod.short_name, url: prod.secondary_url }
                : null,
            };
          }
        }
      }
      const lowerPost = String(postText || '').toLowerCase();
      const matched = catalog.find((p) =>
        String(p.short_name || '')
          .toLowerCase()
          .split(/\s+/)
          .filter((w) => w.length >= 3)
          .slice(0, 3)
          .every((w) => lowerPost.includes(w))
      );
      if (matched?.shopee_url) {
        return {
          label: matched.short_name || matched.name,
          url: matched.shopee_url,
          secondary: matched.secondary_url
            ? { store: matched.secondary_store || 'Tiki/CellphoneS', label: matched.short_name, url: matched.secondary_url }
            : null,
        };
      }
    } catch {}
  }

  return resolveShopeeOffer({
    channelId,
    title: postText || '',
    topic: postText || '',
    text: postText || '',
  });
}

function buildBuyIntentReply({ commentAuthor, offer, channelName }) {
  const greet = commentAuthor ? `Chào ${commentAuthor}, ` : 'Chào bạn, ';
  if (!offer?.url) {
    return `${greet}cảm ơn bạn đã quan tâm bài viết của ${channelName}! Bạn bấm Theo dõi trang để cập nhật thêm nhiều chia sẻ hữu ích mỗi ngày nhé!`;
  }
  const lines = [
    `${greet}mình gửi bạn link sản phẩm chính hãng đang có ưu đãi tốt đây ạ:`,
    `🛒 Shopee (${offer.label}): ${offer.url}`,
  ];
  if (offer.secondary?.url) {
    const st = offer.secondary.store || 'Tiki/CellphoneS';
    lines.push(`💙 Tham khảo thêm tại ${st}: ${offer.secondary.url}`);
  }
  lines.push('Bạn bấm vào link để xem giá ưu đãi mới nhất hôm nay nhé!');
  return lines.join('\n');
}

async function generateFriendlyAiReply({ channelMeta, postText, userComment, commentAuthor, apiKey }) {
  const fallbackByChannel = {
    'phat-giao': 'Cảm ơn bạn đã lắng nghe và để lại lời chia sẻ thật an lành. Chúc bạn và gia đình luôn mạnh khỏe, bình an mỗi ngày!',
    'ky-uc-8x': 'Cảm ơn người bạn cùng thế hệ 8X đã ghé nghe và chia sẻ kỷ niệm! Hẹn gặp lại bạn ở số Radio 20h tối nay nhé!',
    'bong-da': 'Cảm ơn anh em đã tham gia dự đoán sôi nổi! Nhớ theo dõi bản tin 17h chiều mai xem tỷ số mình dự đoán chuẩn không nhé!',
    'chong-lua-dao': 'Cảm ơn bạn đã quan tâm và chung tay cảnh giác! Nhớ chia sẻ cho người thân cùng biết để tránh sập bẫy nhé!',
  };

  if (!apiKey) {
    return (
      fallbackByChannel[channelMeta.id] ||
      `Cảm ơn ${commentAuthor || 'bạn'} đã bình luận ủng hộ ${channelMeta.name}! Nhớ bấm Theo dõi trang để đón xem tập mới mỗi ngày nhé!`
    );
  }

  const prompt = `Bạn là quản trị viên của Fanpage "${channelMeta.name}" (phong cách: ${channelMeta.tone}).
Nội dung bài đăng tóm tắt: "${String(postText || '').slice(0, 220)}"
Khán giả (${commentAuthor || 'bạn đọc'}) vừa bình luận: "${String(userComment || '').slice(0, 260)}"

Hãy viết ĐÚNG 1 câu trả lời ngắn gọn (18–35 từ tiếng Việt có dấu đầy đủ), thân thiện, đúng chủ đề bình luận của khán giả, tạo cảm giác được trân trọng và nhẹ nhàng nhắc đón xem tập mới.
TUYỆT ĐỐI KHÔNG đưa số điện thoại, KHÔNG bịa thông tin, KHÔNG dùng markdown, chỉ trả về đúng nội dung câu trả lời thuần túy.`;

  for (const model of ['gemini-flash-lite-latest', 'gemini-flash-latest']) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(20000),
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.75, maxOutputTokens: 120 },
          }),
        }
      );
      const data = await res.json();
      const txt = String(data.candidates?.[0]?.content?.parts?.[0]?.text || '')
        .replace(/^["'\s]+|["'\s]+$/g, '')
        .replace(/[*#`_]/g, '')
        .trim();
      if (res.ok && txt.length >= 10 && txt.length <= 320) return txt;
    } catch {}
  }

  return (
    fallbackByChannel[channelMeta.id] ||
    `Cảm ơn ${commentAuthor || 'bạn'} đã để lại bình luận cùng ${channelMeta.name}! Đừng quên bấm Theo dõi để đón xem tập mới mỗi ngày nhé!`
  );
}

async function fetchRecentCommentsForPage({ graphVersion, pageId, token }) {
  const found = [];
  const seenCommentIds = new Set();

  // Quét cả bài đăng mới nhất (published_posts) lẫn video/Reels mới nhất (videos)
  const endpoints = [
    `https://graph.facebook.com/${graphVersion}/${pageId}/published_posts?fields=id,message,permalink_url,comments.limit(12){id,from,message,created_time,comments.limit(5){id,from}}&limit=6&access_token=${encodeURIComponent(token)}`,
    `https://graph.facebook.com/${graphVersion}/${pageId}/videos?fields=id,description,permalink_url,comments.limit(12){id,from,message,created_time,comments.limit(5){id,from}}&limit=6&access_token=${encodeURIComponent(token)}`,
  ];

  for (const url of endpoints) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
      const data = await res.json();
      if (!res.ok || !Array.isArray(data.data)) continue;
      for (const item of data.data) {
        const postText = item.message || item.description || '';
        const permalink = item.permalink_url || '';
        const videoIdMatch = String(permalink).match(/\/(?:reel|videos)\/(\d+)/) || [null, item.id];
        const videoId = videoIdMatch[1] || '';
        const comments = Array.isArray(item.comments?.data) ? item.comments.data : [];
        for (const c of comments) {
          if (!c?.id || seenCommentIds.has(c.id)) continue;
          seenCommentIds.add(c.id);
          // Bỏ qua bình luận của chính Fanpage
          if (String(c.from?.id || '') === String(pageId)) continue;
          // Bỏ qua bình luận mà Fanpage đã trả lời rồi
          const subReplies = Array.isArray(c.comments?.data) ? c.comments.data : [];
          if (subReplies.some((r) => String(r.from?.id || '') === String(pageId))) continue;
          // Chỉ xử lý bình luận trong 72 giờ gần nhất
          const ageHours = c.created_time ? (Date.now() - new Date(c.created_time).getTime()) / 3_600_000 : 0;
          if (ageHours > 72) continue;

          found.push({
            commentId: c.id,
            authorName: c.from?.name || '',
            message: String(c.message || '').trim(),
            postText,
            permalink,
            videoId,
          });
        }
      }
    } catch {}
  }

  return found;
}

async function postCommentReply({ graphVersion, commentId, token, message }) {
  const res = await fetch(`https://graph.facebook.com/${graphVersion}/${commentId}/comments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ access_token: token, message }),
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json();
  if (!res.ok || !data?.id) {
    throw new Error(JSON.stringify(data?.error || data));
  }
  return data.id;
}

async function notifyHotLeadTelegram(leads) {
  const botToken = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const chatId = (process.env.TELEGRAM_CHAT_ID || '').trim();
  if (!botToken || !chatId || leads.length === 0) return;

  const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const lines = [
    `🔥 <b>BOT CHỐT ĐƠN TỰ ĐỘNG — Vừa trả lời ${leads.length} khách hỏi link/mua hàng!</b>`,
    '',
    ...leads.map(
      (l, i) =>
        `${i + 1}. <b>${esc(l.channelName)}</b> — ${esc(l.author || 'Khách')} hỏi: "<i>${esc(l.comment.slice(0, 80))}</i>"\n   👉 Đã gửi link: ${esc(l.link)}`
    ),
  ];

  try {
    await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: lines.join('\n').slice(0, 3900), parse_mode: 'HTML' }),
      signal: AbortSignal.timeout(15000),
    });
  } catch {}
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const graphVersion = (process.env.FB_GRAPH_VERSION || 'v22.0').trim();
  const geminiKey = (process.env.GEMINI_API_KEY || '').trim();
  const state = loadRepliedState();
  const repliedSet = new Set(state.replied_ids);

  console.log(`🤖 Bắt đầu quét bình luận mới trên toàn bộ ${ALL_12_CHANNELS.length} Fanpage Facebook...`);

  let totalScanned = 0;
  let totalReplied = 0;
  const hotLeads = [];

  for (const chMeta of ALL_12_CHANNELS) {
    if (totalReplied >= opts.maxReplies) break;
    let cfg;
    try {
      cfg = loadChannelConfig(chMeta.id);
    } catch {
      continue;
    }
    const pageId = (process.env[cfg.fb_page_id_env || 'FB_PAGE_ID'] || '').trim();
    const token = (process.env[cfg.fb_token_env || 'FB_PAGE_ACCESS_TOKEN'] || '').trim();
    if (!pageId || !token) continue;

    const comments = await fetchRecentCommentsForPage({ graphVersion, pageId, token });
    totalScanned += comments.length;

    for (const c of comments) {
      if (totalReplied >= opts.maxReplies) break;
      if (repliedSet.has(c.commentId)) continue;
      if (!c.message || SPAM_SKIP_RE.test(c.message)) continue;

      const isBuyIntent = BUY_INTENT_RE.test(c.message);
      let replyText = '';
      let sentOfferUrl = '';

      if (isBuyIntent) {
        const offer = resolveExactProductForPost({
          channelId: chMeta.id,
          postText: c.postText,
          videoId: c.videoId,
        });
        replyText = buildBuyIntentReply({ commentAuthor: c.authorName, offer, channelName: chMeta.name });
        sentOfferUrl = offer?.url || '';
      } else {
        replyText = await generateFriendlyAiReply({
          channelMeta: chMeta,
          postText: c.postText,
          userComment: c.message,
          commentAuthor: c.authorName,
          apiKey: geminiKey,
        });
      }

      if (opts.dryRun) {
        console.log(`  [DRY-RUN][${chMeta.id}] (${isBuyIntent ? 'HỎI MUA' : 'TƯƠNG TÁC'}) "${c.message}" => "${replyText}"`);
        continue;
      }

      try {
        const replyId = await postCommentReply({
          graphVersion,
          commentId: c.commentId,
          token,
          message: replyText,
        });
        repliedSet.add(c.commentId);
        state.replied_ids.push(c.commentId);
        totalReplied++;
        console.log(
          `  💬 [${chMeta.id}] Đã trả lời ${isBuyIntent ? '🔥 KHÁCH HỎI MUA' : 'khán giả'} (${replyId}): "${c.message.slice(0, 45)}"`
        );
        if (isBuyIntent && sentOfferUrl) {
          hotLeads.push({
            channelName: chMeta.name,
            author: c.authorName,
            comment: c.message,
            link: sentOfferUrl,
          });
        }
        await sleep(900);
      } catch (err) {
        console.warn(`  ⚠️ [${chMeta.id}] Lỗi trả lời comment ${c.commentId}: ${err.message}`);
      }
    }
  }

  if (!opts.dryRun && totalReplied > 0) {
    saveRepliedState(state);
    await notifyHotLeadTelegram(hotLeads);
  }

  console.log(
    `✅ Hoàn tất quét 12 Fanpage: phát hiện ${totalScanned} bình luận chưa trả lời, đã tự động phản hồi ${totalReplied} bình luận (${hotLeads.length} khách hỏi link/mua hàng).`
  );
}

main().catch((err) => {
  console.error('❌ Lỗi Bot tự động trả lời bình luận:', err.message);
  process.exit(1);
});
