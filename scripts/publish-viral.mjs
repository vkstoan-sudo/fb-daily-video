/**
 * Đăng trọn bộ Điểm Tin Viral 24/7 (09:30 sáng & 20:30 tối VN):
 *  1. Thẻ Ảnh Tin Nóng 1080x1080 (kèm ảnh thật chính xác sự việc) -> Facebook Page Photo (+ First Comment + Shopee)
 *  2. Video Reels 9:16 (phụ đề nhảy cụm CapCut + Hook 3s) -> Facebook Reels (+ First Comment + Shopee)
 *  3. YouTube Shorts (chạy ca tối trên Google Project #2 YT_CLIENT_ID_2 để giữ tròn 6/6 video/ngày)
 *  4. Gửi Thẻ Ảnh Tin Nóng + đủ bộ link lên Telegram (@Aiauto888_bot) & lưu output/history-tin-viral.json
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
import {
  resolveShopeeOffer,
  appendShopeeToFirstComment,
  appendShopeeToYouTubeDesc,
} from './shopee-utils.mjs';
import { postFbFirstComment } from './fb-comment-utils.mjs';

dotenv.config({ path: path.join(ROOT_DIR, '.env') });

function parseArgs(argv) {
  const opts = { channel: 'tin-viral', date: getTodayVN(), slot: getDefaultSlotVN(), dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--channel' && argv[i + 1]) opts.channel = argv[++i];
    else if (argv[i] === '--date' && argv[i + 1]) opts.date = argv[++i];
    else if (argv[i] === '--slot' && argv[i + 1]) opts.slot = argv[++i];
    else if (argv[i] === '--dry-run') opts.dryRun = true;
  }
  return opts;
}

async function postFbPhoto({ pageId, token, graphVersion, photoPath, caption, firstComment, delaySec = 0 }) {
  const buildForm = (useSchedule) => {
    const form = new FormData();
    form.append('access_token', token);
    form.append('caption', caption);
    if (useSchedule && delaySec >= 600) {
      form.append('published', 'false');
      form.append('scheduled_publish_time', String(Math.floor(Date.now() / 1000) + delaySec));
    } else {
      form.append('published', 'true');
    }
    form.append('source', new Blob([fs.readFileSync(photoPath)], { type: 'image/png' }), 'diem-tin-viral.png');
    return form;
  };
  let isScheduled = delaySec >= 600;
  let res = await fetch(`https://graph.facebook.com/${graphVersion}/${pageId}/photos`, { method: 'POST', body: buildForm(isScheduled) });
  let data = await res.json();
  if (isScheduled && (!res.ok || data.error || !data.id)) {
    isScheduled = false;
    res = await fetch(`https://graph.facebook.com/${graphVersion}/${pageId}/photos`, { method: 'POST', body: buildForm(false) });
    data = await res.json();
  }
  if (!res.ok || data.error || !data.id) throw new Error(`FB Photo lỗi: ${JSON.stringify(data)}`);
  const postId = data.post_id || data.id;
  if (firstComment && !isScheduled) {
    await postFbFirstComment({
      graphVersion,
      pageId,
      postId,
      accessToken: token,
      message: firstComment,
      isPhoto: true,
      label: 'FB Thẻ Tin Viral',
    });
  }
  return { post_id: postId, scheduled: isScheduled, url: `https://www.facebook.com/${postId}` };
}

async function postFbReel({ pageId, token, graphVersion, videoPath, description, firstComment }) {
  const stRes = await fetch(`https://graph.facebook.com/${graphVersion}/${pageId}/video_reels`, {
    method: 'POST',
    body: new URLSearchParams({ upload_phase: 'start', access_token: token }),
  });
  const stData = await stRes.json();
  if (!stRes.ok || stData.error || !stData.video_id) throw new Error(`FB Reel start lỗi: ${JSON.stringify(stData)}`);

  const buf = fs.readFileSync(videoPath);
  const upUrl = stData.upload_url || `https://rupload.facebook.com/video-upload/${graphVersion}/${stData.video_id}`;
  const upRes = await fetch(upUrl, {
    method: 'POST',
    headers: {
      Authorization: `OAuth ${token}`,
      offset: '0',
      file_size: String(buf.length),
      'Content-Type': 'application/octet-stream',
    },
    body: buf,
  });
  const upData = await upRes.json();
  if (!upRes.ok || upData.error) throw new Error(`FB Reel upload lỗi: ${JSON.stringify(upData)}`);

  const finRes = await fetch(`https://graph.facebook.com/${graphVersion}/${pageId}/video_reels`, {
    method: 'POST',
    body: new URLSearchParams({
      upload_phase: 'finish',
      video_id: stData.video_id,
      video_state: 'PUBLISHED',
      description,
      access_token: token,
    }),
  });
  const finData = await finRes.json();
  if (!finRes.ok || finData.error || !finData.success) throw new Error(`FB Reel finish lỗi: ${JSON.stringify(finData)}`);

  if (firstComment) {
    await postFbFirstComment({
      graphVersion,
      pageId,
      postId: finData.post_id || '',
      videoId: stData.video_id,
      accessToken: token,
      message: firstComment,
      label: 'FB Reels Tin Viral',
    });
  }
  return { video_id: stData.video_id, url: `https://www.facebook.com/reel/${stData.video_id}` };
}

async function getGoogleToken({ clientId, clientSecret, refreshToken }) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  });
  const data = await res.json();
  if (!res.ok || !data.access_token) throw new Error(`Google token lỗi: ${JSON.stringify(data)}`);
  return data.access_token;
}

async function uploadYouTubeShort({ accessToken, videoPath, title, description, tags, categoryId, privacyStatus }) {
  const buf = fs.readFileSync(videoPath);
  const initRes = await fetch('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Length': String(buf.length),
      'X-Upload-Content-Type': 'video/mp4',
    },
    body: JSON.stringify({
      snippet: {
        title: `${title} #Shorts`.slice(0, 100),
        description: description.slice(0, 4900),
        tags: [...tags.slice(0, 14), 'Shorts'],
        categoryId: String(categoryId || '24'),
        defaultLanguage: 'vi',
        defaultAudioLanguage: 'vi',
      },
      status: { privacyStatus: privacyStatus || 'public', selfDeclaredMadeForKids: false },
    }),
  });
  if (!initRes.ok) throw new Error(`YT init lỗi (${initRes.status}): ${await initRes.text()}`);
  const uploadUrl = initRes.headers.get('location');
  const putRes = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Length': String(buf.length), 'Content-Type': 'video/mp4' },
    body: buf,
  });
  const data = await putRes.json();
  if (!putRes.ok || data.error || !data.id) throw new Error(`YT upload lỗi: ${JSON.stringify(data)}`);
  return { video_id: data.id, url: `https://youtube.com/shorts/${data.id}` };
}

function escapeHtml(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const cfg = loadChannelConfig(opts.channel);
  const runKey = resolveRunKey(opts.channel, opts.date, opts.slot);
  const dayDir = path.join(ROOT_DIR, 'output', runKey);
  const viral = JSON.parse(fs.readFileSync(path.join(dayDir, 'viral.json'), 'utf8'));

  const cardPath = path.join(dayDir, 'viral-card.png');
  const reelPath = path.join(dayDir, 'reel.mp4');

  if (opts.dryRun) {
    console.log(`=== VIRAL DRY RUN [${runKey}] ===`);
    console.log(`Tin viral : ${viral.story?.title}`);
    console.log(`Nguồn     : ${viral.story?.source_name}`);
    console.log(`Tiêu đề   : ${viral.reel?.title}`);
    return;
  }

  const graphVersion = (process.env.FB_GRAPH_VERSION || 'v22.0').trim();
  const fbPageId = (process.env[cfg.fb_page_id_env || 'FB_PAGE_ID_VIRAL'] || '').trim();
  const fbToken = (process.env[cfg.fb_token_env || 'FB_PAGE_TOKEN_VIRAL'] || '').trim();
  const ytClientId = (process.env[cfg.yt_client_id_env || 'YT_CLIENT_ID_2'] || process.env.YT_CLIENT_ID || '').trim();
  const ytClientSecret = (process.env[cfg.yt_client_secret_env || 'YT_CLIENT_SECRET_2'] || process.env.YT_CLIENT_SECRET || '').trim();
  const ytRefresh = (process.env[cfg.yt_refresh_token_env || 'YT_REFRESH_TOKEN_VIRAL'] || '').trim();
  const ytPrivacy = (process.env.YT_PRIVACY_STATUS || 'public').trim().toLowerCase();

  const shopeeOffer = resolveShopeeOffer({
    channelId: opts.channel,
    title: viral.reel?.title || '',
    topic: viral.story?.title || '',
    text: viral.card_caption || '',
  });

  const firstComment = appendShopeeToFirstComment(
    viral.reel?.first_comment || cfg.first_comment_fallback,
    shopeeOffer
  );

  let fbCard = null;
  let fbReel = null;
  let ytShort = null;

  // 1. Facebook Page GIÃN LỊCH: Reels 9:16 đăng NGAY (hút reach mạnh nhất), Thẻ Ảnh Tin Nóng hẹn +45 phút!
  if (fbPageId && fbToken) {
    if (fs.existsSync(reelPath)) {
      fbReel = await postFbReel({
        pageId: fbPageId,
        token: fbToken,
        graphVersion,
        videoPath: reelPath,
        description: viral.reel?.caption || viral.card_caption || '',
        firstComment,
      });
      console.log(`✅ Facebook Reels Viral (Đăng ngay): ${fbReel.url}`);
    }
    if (fs.existsSync(cardPath)) {
      fbCard = await postFbPhoto({
        pageId: fbPageId,
        token: fbToken,
        graphVersion,
        photoPath: cardPath,
        caption: viral.card_caption || viral.card_headline || viral.story?.title || '',
        firstComment,
        delaySec: 2700,
      });
      console.log(`✅ Facebook Thẻ Ảnh Tin Nóng (${fbCard.scheduled ? 'Hẹn +45p' : 'Đăng ngay'}): ${fbCard.url}`);
    }
  } else {
    console.log('⏭️ Bỏ qua Facebook vì chưa cấu hình FB_PAGE_ID_VIRAL / FB_PAGE_TOKEN_VIRAL.');
  }

  // 2. YouTube Shorts (chạy theo yt_slots hoặc khi chạy thủ công YT_FORCE_UPLOAD=true)
  const ytSlots = Array.isArray(cfg.yt_slots) ? cfg.yt_slots : ['evening'];
  const allowYt = ytSlots.includes(opts.slot) || process.env.YT_FORCE_UPLOAD === 'true';
  if (allowYt && ytClientId && ytClientSecret && ytRefresh && fs.existsSync(reelPath)) {
    try {
      const accessToken = await getGoogleToken({ clientId: ytClientId, clientSecret: ytClientSecret, refreshToken: ytRefresh });
      ytShort = await uploadYouTubeShort({
        accessToken,
        videoPath: reelPath,
        title: viral.reel?.title || viral.card_headline || 'Điểm Tin Viral Hôm Nay',
        description: appendShopeeToYouTubeDesc(`${viral.reel?.caption || ''}\n\n#Shorts`, shopeeOffer),
        tags: cfg.yt_default_tags || [],
        categoryId: cfg.yt_category_id || '24',
        privacyStatus: ytPrivacy,
      });
      console.log(`✅ YouTube Shorts Viral: ${ytShort.url}`);
    } catch (err) {
      console.warn(`⚠️ Lỗi YouTube Viral (không ảnh hưởng Facebook): ${err.message}`);
    }
  } else {
    console.log(`⏭️ Bỏ qua YouTube ở ca "${opts.slot}" (ca YouTube cấu hình: ${ytSlots.join(', ')}).`);
  }

  // 3. Lưu lịch sử
  const histPath = resolveHistoryPath(cfg);
  const hist = fs.existsSync(histPath) ? JSON.parse(fs.readFileSync(histPath, 'utf8')) : { posts: [] };
  if (!Array.isArray(hist.posts)) hist.posts = [];
  hist.posts.push({
    date: opts.date,
    slot: opts.slot,
    story_title: viral.story?.title || '',
    source_name: viral.story?.source_name || '',
    title: viral.reel?.title || '',
    fb_card_url: fbCard?.url || '',
    fb_reel_url: fbReel?.url || '',
    yt_short_url: ytShort?.url || '',
    published_at: new Date().toISOString(),
  });
  fs.writeFileSync(histPath, JSON.stringify(hist, null, 2), 'utf8');

  // 4. Báo cáo Telegram kèm Thẻ Ảnh Tin Nóng 1080x1080
  const tgToken = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const tgChat = (process.env.TELEGRAM_CHAT_ID || '').trim();
  if (tgToken && tgChat && fs.existsSync(cardPath)) {
    const lines = [
      `🔥 <b>${escapeHtml(cfg.page_name)}</b> (${opts.slot === 'morning' ? '09:30 sáng' : '20:30 tối'})`,
      `📰 <b>${escapeHtml(viral.card_headline || viral.story?.title || '')}</b>`,
      `<i>${escapeHtml(viral.source_label || '')}</i>`,
    ];
    if (fbCard?.url) lines.push(`🖼️ FB Thẻ Ảnh Tin Nóng: ${fbCard.url}`);
    if (fbReel?.url) lines.push(`🎬 FB Reels Viral: ${fbReel.url}`);
    if (ytShort?.url) lines.push(`⚡ YT Shorts Viral: ${ytShort.url}`);

    const form = new FormData();
    form.append('chat_id', tgChat);
    form.append('caption', lines.join('\n').slice(0, 1020));
    form.append('parse_mode', 'HTML');
    form.append('photo', new Blob([fs.readFileSync(cardPath)], { type: 'image/png' }), 'diem-tin-viral.png');
    await fetch(`https://api.telegram.org/bot${tgToken}/sendPhoto`, { method: 'POST', body: form });
    console.log('✅ Đã gửi Thẻ Ảnh & bộ link Điểm Tin Viral lên Telegram!');
  }
}

main().catch((err) => {
  console.error('❌ Lỗi đăng Điểm Tin Viral:', err.message);
  process.exit(1);
});
