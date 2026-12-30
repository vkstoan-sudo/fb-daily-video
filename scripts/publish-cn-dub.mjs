/**
 * Đăng video Trung Quốc Viral Vietsub + Lồng tiếng lên:
 *  1. Facebook Reels (+ First Comment + Shopee Affiliate)
 *  2. YouTube Shorts (dùng Google Cloud Project #3 YT_CLIENT_ID_3)
 *  3. Gửi video + link lên Telegram (@Aiauto888_bot) & lưu output/history-trung-quoc-viral.json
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
  const opts = { channel: 'trung-quoc-viral', date: getTodayVN(), slot: getDefaultSlotVN(), dryRun: false };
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
      label: 'FB Reels Trạm Vietsub',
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
  const dub = JSON.parse(fs.readFileSync(path.join(dayDir, 'dub.json'), 'utf8'));
  const reelPath = path.join(dayDir, 'reel.mp4');

  if (opts.dryRun) {
    console.log(`=== CN VIRAL DUB DRY RUN [${runKey}] ===`);
    console.log(`BVID     : ${dub.source?.bvid} (${dub.source?.views} views)`);
    console.log(`Tiêu đề  : ${dub.vi_title}`);
    return;
  }

  const graphVersion = (process.env.FB_GRAPH_VERSION || 'v22.0').trim();
  const fbPageId = (process.env[cfg.fb_page_id_env || 'FB_PAGE_ID_TQ_VIRAL'] || '').trim();
  const fbToken = (process.env[cfg.fb_token_env || 'FB_PAGE_TOKEN_TQ_VIRAL'] || '').trim();
  const ytClientId = (process.env[cfg.yt_client_id_env || 'YT_CLIENT_ID_3'] || process.env.YT_CLIENT_ID_2 || '').trim();
  const ytClientSecret = (process.env[cfg.yt_client_secret_env || 'YT_CLIENT_SECRET_3'] || process.env.YT_CLIENT_SECRET_2 || '').trim();
  const ytRefresh = (process.env[cfg.yt_refresh_token_env || 'YT_REFRESH_TOKEN_TQ_VIRAL'] || '').trim();
  const ytPrivacy = (process.env.YT_PRIVACY_STATUS || 'public').trim().toLowerCase();

  const shopeeOffer = resolveShopeeOffer({
    channelId: opts.channel,
    title: dub.vi_title || '',
    topic: `${dub.top_banner || ''} ${dub.source?.vn_theme?.shopeeHint || ''} ${dub.source?.category || ''}`,
    text: dub.caption || '',
  });
  const firstComment = appendShopeeToFirstComment(dub.first_comment || cfg.first_comment_fallback, shopeeOffer);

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
    console.log(`✅ Facebook Reels Trạm Vietsub: ${fbReel.url}`);
  } else {
    console.log('⏭️ Bỏ qua Facebook vì chưa cấu hình FB_PAGE_ID_TQ_VIRAL / FB_PAGE_TOKEN_TQ_VIRAL.');
  }

  if (ytClientId && ytClientSecret && ytRefresh && fs.existsSync(reelPath)) {
    try {
      const accessToken = await getGoogleToken({ clientId: ytClientId, clientSecret: ytClientSecret, refreshToken: ytRefresh });
      ytShort = await uploadYouTubeShort({
        accessToken,
        videoPath: reelPath,
        title: dub.vi_title || 'Trạm Vietsub 24/7 - Clip Trung Quốc Lồng Tiếng',
        description: appendShopeeToYouTubeDesc(`${dub.caption || ''}\n\n#Shorts`, shopeeOffer),
        tags: cfg.yt_default_tags || [],
        categoryId: cfg.yt_category_id || '24',
        privacyStatus: ytPrivacy,
      });
      console.log(`✅ YouTube Shorts Trạm Vietsub: ${ytShort.url}`);
    } catch (err) {
      console.warn(`⚠️ Lỗi YouTube Trạm Vietsub (không ảnh hưởng Facebook): ${err.message}`);
    }
  } else {
    console.log('⏭️ Bỏ qua YouTube vì chưa cấu hình YT_REFRESH_TOKEN_TQ_VIRAL.');
  }

  const histPath = resolveHistoryPath(cfg);
  const hist = fs.existsSync(histPath) ? JSON.parse(fs.readFileSync(histPath, 'utf8')) : { posts: [] };
  if (!Array.isArray(hist.posts)) hist.posts = [];
  hist.posts.push({
    date: opts.date,
    slot: opts.slot,
    vn_theme_id: dub.source?.vn_theme?.id || '',
    vn_theme_label: dub.source?.vn_theme?.labelVi || '',
    source_platform: dub.source?.platform || 'bilibili-open',
    audit_score: dub.source?.audit?.relevance_score || null,
    bvid: dub.source?.bvid || '',
    zh_title: dub.source?.zh_title || '',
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
    const scoreTag = dub.source?.audit?.relevance_score ? ` | Kiểm định: ${dub.source.audit.relevance_score}/10 (Bản quyền: low)` : '';
    const lines = [
      `🇨🇳➡️🇻🇳 <b>${escapeHtml(cfg.page_name)}</b> (${opts.slot === 'morning' ? '11:30 trưa' : '21:15 tối'})`,
      dub.source?.vn_theme?.labelVi ? `🎯 Gu Việt Nam: <b>${escapeHtml(dub.source.vn_theme.labelVi)}</b>` : '',
      `🎙️ <b>${escapeHtml(dub.vi_title || '')}</b>`,
      `🛡️ Nguồn sạch [${escapeHtml(srcTag)}]: ${escapeHtml(dub.source?.bvid || '')}${escapeHtml(scoreTag)}`,
    ].filter(Boolean);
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
        form.append('video', new Blob([buf], { type: 'video/mp4' }), 'tram-vietsub-247.mp4');
        const tgRes = await fetch(`https://api.telegram.org/bot${tgToken}/sendVideo`, {
          method: 'POST',
          body: form,
          signal: AbortSignal.timeout(45000),
        });
        if (!tgRes.ok) throw new Error(`Telegram sendVideo HTTP ${tgRes.status}`);
      } else {
        throw new Error('Video lớn hơn 45MB');
      }
      console.log('✅ Đã gửi video Vietsub + Lồng tiếng lên Telegram!');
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
  console.error('❌ Lỗi đăng Trạm Vietsub 24/7:', err.message);
  process.exit(1);
});
