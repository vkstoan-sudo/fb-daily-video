/**
 * Đăng video Review Đồ Gia Dụng Thông Minh & Đồ Tiện Ích (khớp 1-1 link Shopee Affiliate) lên:
 *  1. Facebook Reels (+ Bình luận đầu tiên gắn CHÍNH XÁC link Shopee của sản phẩm trong video!)
 *  2. YouTube Shorts (dùng Google Cloud Project #3 YT_CLIENT_ID_3 + link Shopee chính xác trong Mô tả)
 *  3. Gửi video + link Shopee + link bài đăng lên Telegram (@Aiauto888_bot) & lưu lịch sử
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
import { resolveShopeeOffer, appendShopeeToFirstComment, appendShopeeToYouTubeDesc } from './shopee-utils.mjs';
import { postFbFirstComment } from './fb-comment-utils.mjs';

dotenv.config({ path: path.join(ROOT_DIR, '.env') });

function parseArgs(argv) {
  const opts = { channel: 'review-do-hay', date: getTodayVN(), slot: getDefaultSlotVN(), dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--channel' && argv[i + 1]) opts.channel = argv[++i];
    else if (argv[i] === '--date' && argv[i + 1]) opts.date = argv[++i];
    else if (argv[i] === '--slot' && argv[i + 1]) opts.slot = argv[++i];
    else if (argv[i] === '--dry-run') opts.dryRun = true;
  }
  return opts;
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
      label: 'FB Reels Đồ Tiện Ích',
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
        categoryId: String(categoryId || '28'),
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
  const dub = JSON.parse(fs.readFileSync(path.join(dayDir, 'dub.json'), 'utf8'));
  const reelPath = path.join(dayDir, 'reel.mp4');

  // Khớp chính xác 1-1 link Shopee Affiliate + tự ghép link so giá đa sàn Lazada/Tiki (AccessTrade) nếu có!
  const fallbackSecondary = resolveShopeeOffer({
    channelId: opts.channel,
    title: dub.product?.name || dub.vi_title || '',
    topic: dub.product?.category || '',
    text: dub.caption || '',
  })?.secondary;
  const secondaryOffer = dub.product?.secondary_url
    ? {
        store: dub.product.secondary_store || 'Lazada/Tiki',
        label: `${dub.product.short_name || dub.product.name} (${dub.product.secondary_store || 'Lazada/Tiki'})`,
        url: dub.product.secondary_url,
      }
    : fallbackSecondary || null;

  const exactShopeeOffer = dub.product?.shopee_url
    ? {
        channelId: opts.channel,
        label: `${dub.product.name} (Săn deal chính hãng Shopee)`,
        url: dub.product.shopee_url,
        matchedKeyword: dub.product.id,
        ...(secondaryOffer ? { secondary: secondaryOffer } : {}),
      }
    : secondaryOffer
      ? { ...secondaryOffer, channelId: opts.channel }
      : null;

  if (opts.dryRun) {
    console.log(`=== GADGET REVIEW DRY RUN [${runKey}] ===`);
    console.log(`Sản phẩm : ${dub.product?.name}`);
    console.log(`Shopee   : ${dub.product?.shopee_url}`);
    console.log(`BVID     : ${dub.source?.bvid}`);
    console.log(`Tiêu đề  : ${dub.vi_title}`);
    return;
  }

  const graphVersion = (process.env.FB_GRAPH_VERSION || 'v22.0').trim();
  const fbPageId = (process.env[cfg.fb_page_id_env || 'FB_PAGE_ID_DO_TIEN_ICH'] || '').trim();
  const fbToken = (process.env[cfg.fb_token_env || 'FB_PAGE_TOKEN_DO_TIEN_ICH'] || '').trim();
  const ytClientId = (process.env[cfg.yt_client_id_env || 'YT_CLIENT_ID_3'] || '').trim();
  const ytClientSecret = (process.env[cfg.yt_client_secret_env || 'YT_CLIENT_SECRET_3'] || '').trim();
  const ytRefresh = (process.env[cfg.yt_refresh_token_env || 'YT_REFRESH_TOKEN_DO_TIEN_ICH'] || '').trim();
  const ytPrivacy = (process.env.YT_PRIVACY_STATUS || 'public').trim().toLowerCase();

  const firstComment = appendShopeeToFirstComment(dub.first_comment || cfg.first_comment_fallback, exactShopeeOffer, {
    channelId: opts.channel,
  });

  let fbReel = null;
  let ytShort = null;

  if (fbPageId && fbToken && fs.existsSync(reelPath)) {
    fbReel = await postFbReel({
      pageId: fbPageId,
      token: fbToken,
      graphVersion,
      videoPath: reelPath,
      description: dub.caption || dub.vi_title || '',
      firstComment,
    });
    console.log(`✅ Facebook Reels Góc Đồ Tiện Ích: ${fbReel.url}`);
  } else {
    console.log('⏭️ Bỏ qua Facebook vì chưa cấu hình FB_PAGE_ID_DO_TIEN_ICH / FB_PAGE_TOKEN_DO_TIEN_ICH.');
  }

  if (ytClientId && ytClientSecret && ytRefresh && fs.existsSync(reelPath)) {
    try {
      const accessToken = await getGoogleToken({ clientId: ytClientId, clientSecret: ytClientSecret, refreshToken: ytRefresh });
      ytShort = await uploadYouTubeShort({
        accessToken,
        videoPath: reelPath,
        title: dub.vi_title || `Review ${dub.product?.short_name || 'Đồ Tiện Ích'}`,
        description: appendShopeeToYouTubeDesc(`${dub.caption || ''}\n\n#Shorts`, exactShopeeOffer, {
          channelId: opts.channel,
        }),
        tags: cfg.yt_default_tags || [],
        categoryId: cfg.yt_category_id || '28',
        privacyStatus: ytPrivacy,
      });
      console.log(`✅ YouTube Shorts Góc Đồ Tiện Ích: ${ytShort.url}`);
    } catch (err) {
      console.warn(`⚠️ Lỗi YouTube Góc Đồ Tiện Ích (không ảnh hưởng Facebook): ${err.message}`);
    }
  } else {
    console.log('⏭️ Bỏ qua YouTube vì chưa cấu hình YT_REFRESH_TOKEN_DO_TIEN_ICH.');
  }

  const histPath = resolveHistoryPath(cfg);
  const hist = fs.existsSync(histPath) ? JSON.parse(fs.readFileSync(histPath, 'utf8')) : { posts: [] };
  if (!Array.isArray(hist.posts)) hist.posts = [];
  hist.posts.push({
    date: opts.date,
    slot: opts.slot,
    product_id: dub.product?.id || '',
    product_name: dub.product?.name || '',
    shopee_url: dub.product?.shopee_url || '',
    source_platform: dub.source?.platform || 'bilibili-open',
    audit_score: dub.source?.audit?.relevance_score || null,
    bvid: dub.source?.bvid || '',
    title: dub.vi_title || '',
    fb_reel_url: fbReel?.url || '',
    yt_short_url: ytShort?.url || '',
    published_at: new Date().toISOString(),
  });
  fs.writeFileSync(histPath, JSON.stringify(hist, null, 2), 'utf8');

  const tgToken = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const tgChat = (process.env.TELEGRAM_CHAT_ID || '').trim();
  if (tgToken && tgChat && fs.existsSync(reelPath)) {
    const srcTag = dub.source?.platform || 'bilibili-open';
    const scoreTag = dub.source?.audit?.relevance_score ? ` | Khớp: ${dub.source.audit.relevance_score}/10` : '';
    const lines = [
      `🛒 <b>${escapeHtml(cfg.page_name)}</b> (${opts.slot === 'morning' ? '10:30 sáng' : '19:30 tối'})`,
      `📦 <b>${escapeHtml(dub.product?.short_name || dub.vi_title || '')}</b>`,
      `🛡️ Nguồn sạch [${escapeHtml(srcTag)}]: ${escapeHtml(dub.source?.bvid || '')}${escapeHtml(scoreTag)}`,
      `🔗 Link Shopee khớp 1-1: ${escapeHtml(dub.product?.shopee_url || '')}`,
    ];
    if (fbReel?.url) lines.push(`🎬 FB Reels: ${fbReel.url}`);
    if (ytShort?.url) lines.push(`⚡ YT Shorts: ${ytShort.url}`);

    try {
      const buf = fs.readFileSync(reelPath);
      if (buf.length <= 45 * 1024 * 1024) {
        const form = new FormData();
        form.append('chat_id', tgChat);
        form.append('caption', lines.join('\n').slice(0, 1020));
        form.append('parse_mode', 'HTML');
        form.append('supports_streaming', 'true');
        form.append('video', new Blob([buf], { type: 'video/mp4' }), 'goc-do-tien-ich.mp4');
        const tgRes = await fetch(`https://api.telegram.org/bot${tgToken}/sendVideo`, {
          method: 'POST',
          body: form,
          signal: AbortSignal.timeout(45000),
        });
        if (!tgRes.ok) throw new Error(`Telegram sendVideo HTTP ${tgRes.status}`);
      } else {
        throw new Error('Video lớn hơn 45MB');
      }
      console.log('✅ Đã gửi video Review Đồ Tiện Ích lên Telegram!');
    } catch (tgErr) {
      console.warn(`⚠️ Lỗi gửi file video Telegram (${tgErr.message}), chuyển sang gửi tin nhắn link...`);
      try {
        await fetch(`https://api.telegram.org/bot${tgToken}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ chat_id: tgChat, text: lines.join('\n'), parse_mode: 'HTML' }),
          signal: AbortSignal.timeout(20000),
        });
      } catch {}
    }
  }
}

main().catch((err) => {
  console.error('❌ Lỗi đăng Góc Đồ Tiện Ích 24/7:', err.message);
  process.exit(1);
});
