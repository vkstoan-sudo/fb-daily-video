/**
 * Đăng video Truyện Ma Dài 16:9 (~10-15 phút) lên:
 *  1. Facebook Page Video dài (/{page-id}/videos — Resumable Upload 3 bước hỗ trợ video hàng trăm MB + Auto First Comment)
 *  2. YouTube Video dài 16:9 (videos.insert Resumable Upload + tự động cài Thumbnail 16:9 thumbnail.jpg)
 *  3. Gửi báo cáo + ảnh Thumbnail + link Facebook & YouTube về Telegram (@Aiauto888_bot)
 *  4. Ghi lịch sử chống trùng vào output/history-truyen-ma.json
 *
 * Cách dùng:
 *  node scripts/publish-story.mjs --channel truyen-ma --date 2026-12-26
 *  node scripts/publish-story.mjs --channel truyen-ma --date 2026-12-26 --dry-run
 */

import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { ROOT_DIR, getTodayVN, loadChannelConfig, resolveHistoryPath, cleanViralTitle } from './channel-utils.mjs';
import {
  resolveShopeeOffer,
  appendShopeeToFirstComment,
  appendShopeeToYouTubeDesc,
  isChannelReadyForLinks,
} from './shopee-utils.mjs';
import { postFbFirstComment } from './fb-comment-utils.mjs';

dotenv.config({ path: path.join(ROOT_DIR, '.env') });

function parseArgs(argv) {
  const opts = {
    channel: 'truyen-ma',
    date: getTodayVN(),
    slot: 'night',
    dryRun: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--channel' && argv[i + 1]) opts.channel = argv[++i];
    else if (a === '--date' && argv[i + 1]) opts.date = argv[++i];
    else if (a === '--slot' && argv[i + 1]) opts.slot = argv[++i];
    else if (a === '--dry-run') opts.dryRun = true;
  }
  return opts;
}

// --- 1. Facebook Page Long Video Resumable Upload (/{page-id}/videos) ---
async function publishFacebookLongVideo({ pageId, accessToken, graphVersion, videoPath, title, description, firstComment, ytUrl, delaySec = 0 }) {
  const baseUrl = `https://graph-video.facebook.com/${graphVersion}/${pageId}/videos`;
  const fileSize = fs.statSync(videoPath).size;

  console.log(`[Facebook Video 1/3] Khởi tạo Resumable Upload (${(fileSize / (1024 * 1024)).toFixed(2)} MB)...`);
  const startForm = new URLSearchParams({
    upload_phase: 'start',
    file_size: String(fileSize),
    access_token: accessToken,
  });
  const startRes = await fetch(baseUrl, { method: 'POST', body: startForm });
  const startData = await startRes.json();
  if (!startRes.ok || startData.error || !startData.upload_session_id) {
    throw new Error(`FB Video start lỗi: ${JSON.stringify(startData)}`);
  }

  const sessionId = startData.upload_session_id;
  const videoId = startData.video_id;
  let startOffset = Number(startData.start_offset || 0);
  let endOffset = Number(startData.end_offset || fileSize);

  const fd = fs.openSync(videoPath, 'r');
  try {
    let chunkNo = 1;
    while (startOffset < fileSize) {
      const length = Math.min(endOffset - startOffset, fileSize - startOffset);
      const chunkBuf = Buffer.alloc(length);
      fs.readSync(fd, chunkBuf, 0, length, startOffset);

      console.log(`[Facebook Video 2/3] Tải phần #${chunkNo} (${startOffset}..${startOffset + length}/${fileSize})...`);
      const form = new FormData();
      form.append('upload_phase', 'transfer');
      form.append('upload_session_id', sessionId);
      form.append('start_offset', String(startOffset));
      form.append('access_token', accessToken);
      form.append('video_file_chunk', new Blob([chunkBuf], { type: 'video/mp4' }), `chunk-${chunkNo}.mp4`);

      const trRes = await fetch(baseUrl, { method: 'POST', body: form });
      const trData = await trRes.json();
      if (!trRes.ok || trData.error) {
        throw new Error(`FB Video transfer lỗi: ${JSON.stringify(trData)}`);
      }
      startOffset = Number(trData.start_offset);
      endOffset = Number(trData.end_offset);
      chunkNo++;
      if (startOffset === endOffset) break;
    }
  } finally {
    fs.closeSync(fd);
  }

  let isScheduled = delaySec >= 600;
  console.log(`[Facebook Video 3/3] Hoàn tất & ${isScheduled ? 'hẹn giờ (+2h)' : 'xuất bản ngay'} Video dài lên Facebook Page...`);
  const finParams = {
    upload_phase: 'finish',
    upload_session_id: sessionId,
    title: cleanViralTitle(title).slice(0, 250),
    description: description.slice(0, 5000),
    published: isScheduled ? 'false' : 'true',
    ...(isScheduled ? { scheduled_publish_time: String(Math.floor(Date.now() / 1000) + delaySec) } : {}),
    access_token: accessToken,
  };
  let finRes = await fetch(baseUrl, { method: 'POST', body: new URLSearchParams(finParams) });
  let finData = await finRes.json();
  if (isScheduled && (!finRes.ok || finData.error || !finData.success)) {
    isScheduled = false;
    delete finParams.scheduled_publish_time;
    finParams.published = 'true';
    finRes = await fetch(baseUrl, { method: 'POST', body: new URLSearchParams(finParams) });
    finData = await finRes.json();
  }
  if (!finRes.ok || finData.error || !finData.success) {
    throw new Error(`FB Video finish lỗi: ${JSON.stringify(finData)}`);
  }

  // Tự động bình luận mở đầu kéo tương tác
  if (firstComment && !isScheduled) {
    const commentText = ytUrl
      ? `${firstComment}\n\n▶️ Nghe bản HD trên YouTube để tắt màn hình nghe dễ ngủ: ${ytUrl}`
      : firstComment;
    await postFbFirstComment({
      graphVersion,
      pageId,
      postId: finData.post_id || '',
      videoId,
      accessToken,
      message: commentText,
      label: 'FB Video Dài',
    });
  }

  return {
    video_id: videoId,
    scheduled: isScheduled,
    url: `https://www.facebook.com/${pageId}/videos/${videoId}`,
  };
}

// --- 2. YouTube Long Video Resumable Upload + Thumbnail ---
async function refreshGoogleAccessToken({ clientId, clientSecret, refreshToken }) {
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
  if (!res.ok || data.error || !data.access_token) {
    throw new Error(`Không đổi được Google Access Token: ${JSON.stringify(data)}`);
  }
  return data.access_token;
}

async function publishYouTubeLongVideo({ accessToken, videoPath, thumbPath, title, description, tags, categoryId, privacyStatus, publishAtIso = '' }) {
  const fileBuffer = fs.readFileSync(videoPath);
  const fileSize = fileBuffer.length;

  const statusObj = publishAtIso
    ? { privacyStatus: 'private', publishAt: publishAtIso, selfDeclaredMadeForKids: false }
    : { privacyStatus: privacyStatus || 'public', selfDeclaredMadeForKids: false };

  console.log(`[YouTube 1/3] Khởi tạo upload Video (${publishAtIso ? `Hẹn ${publishAtIso}` : privacyStatus}, ${(fileSize / (1024 * 1024)).toFixed(2)} MB)...`);
  const initRes = await fetch(
    'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Length': String(fileSize),
        'X-Upload-Content-Type': 'video/mp4',
      },
      body: JSON.stringify({
        snippet: {
          title: cleanViralTitle(title).slice(0, 100),
          description: description.slice(0, 4900),
          tags: tags.slice(0, 15),
          categoryId: String(categoryId || '24'),
          defaultLanguage: 'vi',
          defaultAudioLanguage: 'vi',
        },
        status: statusObj,
      }),
    }
  );
  if (!initRes.ok) {
    throw new Error(`YouTube init lỗi (${initRes.status}): ${await initRes.text()}`);
  }
  const uploadUrl = initRes.headers.get('location');
  if (!uploadUrl) throw new Error('YouTube không trả về Location header.');

  console.log(`[YouTube 2/3] Đang tải file MP4 dài lên YouTube...`);
  const putRes = await fetch(uploadUrl, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Length': String(fileSize),
      'Content-Type': 'video/mp4',
    },
    body: fileBuffer,
  });
  const ytData = await putRes.json();
  if (!putRes.ok || ytData.error || !ytData.id) {
    throw new Error(`YouTube upload lỗi (${putRes.status}): ${JSON.stringify(ytData)}`);
  }

  // Cài ảnh bìa Thumbnail 16:9 (nếu kênh đã mở quyền custom thumbnail; không chặn nếu chưa xác minh sđt)
  if (thumbPath && fs.existsSync(thumbPath)) {
    try {
      console.log(`[YouTube 3/3] Đang cài ảnh bìa Thumbnail 16:9...`);
      const thumbBuf = fs.readFileSync(thumbPath);
      const thRes = await fetch(
        `https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${encodeURIComponent(ytData.id)}&uploadType=media`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'image/jpeg',
            'Content-Length': String(thumbBuf.length),
          },
          body: thumbBuf,
        }
      );
      if (!thRes.ok) {
        console.warn(`  ⚠️ Kênh YouTube chưa bật Custom Thumbnail (HTTP ${thRes.status}), YouTube sẽ dùng frame đầu của video.`);
      }
    } catch {
      // Không chặn luồng chính
    }
  }

  return {
    video_id: ytData.id,
    url: `https://www.youtube.com/watch?v=${ytData.id}`,
    privacy_status: ytData.status?.privacyStatus || privacyStatus,
  };
}

// --- 2b. Đăng Teaser 35s (9:16) lên Facebook Reels kéo người xem sang bản Full ---
async function publishFacebookTeaserReel({ pageId, accessToken, graphVersion, teaserPath, story, contentConfig, fullFbUrl, fullYtUrl, shopeeOffer }) {
  const is8x = contentConfig?.story_mode === 'nostalgia_8x';
  const startRes = await fetch(`https://graph.facebook.com/${graphVersion}/${pageId}/video_reels`, {
    method: 'POST',
    body: new URLSearchParams({ upload_phase: 'start', access_token: accessToken }),
  });
  const startData = await startRes.json();
  if (!startRes.ok || startData.error || !startData.video_id) {
    throw new Error(`FB Teaser Reel start lỗi: ${JSON.stringify(startData)}`);
  }

  const videoBuf = fs.readFileSync(teaserPath);
  const uploadUrl = startData.upload_url || `https://rupload.facebook.com/video-upload/${graphVersion}/${startData.video_id}`;
  const upRes = await fetch(uploadUrl, {
    method: 'POST',
    headers: {
      Authorization: `OAuth ${accessToken}`,
      offset: '0',
      file_size: String(videoBuf.length),
      'Content-Type': 'application/octet-stream',
    },
    body: videoBuf,
  });
  const upData = await upRes.json();
  if (!upRes.ok || upData.error) {
    throw new Error(`FB Teaser Reel upload lỗi: ${JSON.stringify(upData)}`);
  }

  const reelDesc = is8x
    ? `📻 [RADIO TÂM SỰ 8X] ${story.story_name}\nBấm THÍCH điểm danh thế hệ 8X & nghe bản FULL trọn vẹn ở link bình luận nhé!\n#KyUc8X #RadioTamSuDemKhuya #TheHe8X #ReelsVietNam`
    : `🕯️ [TRÍCH ĐOẠN RÙNG RỢN] ${story.story_name}\nBấm THÍCH & xem bản FULL trọn bộ ngay dưới phần bình luận nhé!\n#DemKhuyaKeChuyenMa #TruyenMaDemKhuya #ReelsVietNam`;

  const finRes = await fetch(`https://graph.facebook.com/${graphVersion}/${pageId}/video_reels`, {
    method: 'POST',
    body: new URLSearchParams({
      upload_phase: 'finish',
      video_id: startData.video_id,
      video_state: 'PUBLISHED',
      description: reelDesc,
      access_token: accessToken,
    }),
  });
  const finData = await finRes.json();
  if (!finRes.ok || finData.error || !finData.success) {
    throw new Error(`FB Teaser Reel finish lỗi: ${JSON.stringify(finData)}`);
  }

  const fbLinksOk = isChannelReadyForLinks(contentConfig?.channel_id || '', 'fb');
  const commentLines = [];
  if (fbLinksOk) {
    commentLines.push(
      is8x
        ? '📻 Link nghe TRỌN BỘ FULL số Radio Tâm Sự 8X tối nay:'
        : '🕯️ Link nghe TRỌN BỘ FULL câu chuyện đêm nay (đeo tai nghe mới phê!):'
    );
    if (fullFbUrl) commentLines.push(`📘 Xem bản Full trên Facebook: ${fullFbUrl}`);
    if (fullYtUrl) commentLines.push(`▶️ Nghe bản Full trên YouTube (tắt màn hình dễ ngủ): ${fullYtUrl}`);
    commentLines.push('');
  }
  commentLines.push(
    is8x
      ? '📻 Gõ "8X" điểm danh thế hệ thanh xuân và để lại đôi dòng tâm sự nhé! Bản FULL trọn vẹn sẽ tự lên sóng ngay trên trang tối nay!'
      : '🕯️ Bạn có dám nghe một mình lúc nửa đêm không? Gõ 1 (Dám) hoặc 2 (Sợ lắm) bên dưới nhé! Bản FULL trọn bộ sẽ tự lên sóng trên trang tối nay!'
  );
  const teaserComment = appendShopeeToFirstComment(commentLines.join('\n'), shopeeOffer, {
    channelId: contentConfig?.channel_id || '',
  });
  await postFbFirstComment({
    graphVersion,
    pageId,
    postId: finData.post_id || '',
    videoId: startData.video_id,
    accessToken,
    message: teaserComment,
    label: 'FB Teaser Reel',
  });

  return { video_id: startData.video_id, url: `https://www.facebook.com/reel/${startData.video_id}` };
}

// --- 3. Báo cáo Telegram (gửi ảnh Thumbnail + link Facebook & YouTube) ---
async function notifyTelegram({ botToken, chatId, thumbPath, captionHtml }) {
  if (!botToken || !chatId) return;
  if (thumbPath && fs.existsSync(thumbPath)) {
    const form = new FormData();
    form.append('chat_id', chatId);
    form.append('caption', captionHtml.slice(0, 1020));
    form.append('parse_mode', 'HTML');
    form.append('photo', new Blob([fs.readFileSync(thumbPath)], { type: 'image/jpeg' }), 'thumbnail.jpg');
    await fetch(`https://api.telegram.org/bot${botToken}/sendPhoto`, { method: 'POST', body: form });
  } else {
    await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: captionHtml.slice(0, 4096), parse_mode: 'HTML' }),
    });
  }
}

function escapeHtml(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const contentConfig = loadChannelConfig(opts.channel);
  const runKey = `${opts.channel}-${opts.date}-${opts.slot}`;
  const dayDir = path.join(ROOT_DIR, 'output', runKey);
  const storyPath = path.join(dayDir, 'story.json');
  const videoPath = path.join(dayDir, 'story.mp4');
  const teaserPath = path.join(dayDir, 'teaser.mp4');
  const thumbPath = path.join(dayDir, 'thumbnail.jpg');

  if (!fs.existsSync(storyPath) || !fs.existsSync(videoPath)) {
    throw new Error(`Thiếu story.json hoặc story.mp4 trong ${dayDir}`);
  }

  const story = JSON.parse(fs.readFileSync(storyPath, 'utf8'));
  const graphVersion = (process.env.FB_GRAPH_VERSION || 'v22.0').trim();
  const fbPageId = (process.env[contentConfig.fb_page_id_env || 'FB_PAGE_ID_TRUYEN_MA'] || '').trim();
  const fbToken = (process.env[contentConfig.fb_token_env || 'FB_PAGE_TOKEN_TRUYEN_MA'] || '').trim();
  const ytClientIdEnv = contentConfig.yt_client_id_env || 'YT_CLIENT_ID';
  const ytClientSecretEnv = contentConfig.yt_client_secret_env || 'YT_CLIENT_SECRET';
  const ytClientId = (process.env[ytClientIdEnv] || process.env.YT_CLIENT_ID || '').trim();
  const ytClientSecret = (process.env[ytClientSecretEnv] || process.env.YT_CLIENT_SECRET || '').trim();
  const ytRefresh = (process.env[contentConfig.yt_refresh_token_env || 'YT_REFRESH_TOKEN_TRUYEN_MA'] || '').trim();
  const ytPrivacy = (process.env.YT_PRIVACY_STATUS || 'public').trim().toLowerCase();

  if (opts.dryRun) {
    console.log(`=== TRUYỆN MA DÀI DRY RUN [${opts.channel}] ===`);
    console.log(`Tiêu đề : ${story.title}`);
    console.log(`File    : ${videoPath} (${(fs.statSync(videoPath).size / (1024 * 1024)).toFixed(2)} MB)`);
    return;
  }

  let fbResult = null;
  let ytResult = null;
  let ytShortResult = null;
  let fbTeaserResult = null;
  let ytAccessToken = '';

  const shopeeOffer = resolveShopeeOffer({
    channelId: opts.channel,
    title: story.title || story.story_name,
    topic: story.story_name,
    text: story.description,
  });

  const ytLinksOk = isChannelReadyForLinks(opts.channel, 'yt');
  const fbLinksOk = isChannelReadyForLinks(opts.channel, 'fb');
  const hasTeaser = fs.existsSync(teaserPath);
  const skipYtTeaser = String(process.env.SKIP_YT_TEASER || '').trim().toLowerCase() === 'true';
  const publishAt2h = new Date(Date.now() + 2 * 3600 * 1000).toISOString();

  // Đăng YouTube GIÃN LỊCH +2 GIỜ (nếu có đăng kèm Teaser Shorts -> Teaser lên Public NGAY, Bản Full 16:9 hẹn +2h!)
  if (ytClientId && ytClientSecret && ytRefresh) {
    const baseYtDesc = [
      story.description,
      '',
      '📖 CÁC HỒI TRONG TRUYỆN:',
      ...(story.chapters || []).map((c) => `• ${c.chapter_title}`),
      ytLinksOk && contentConfig.facebook_page_url ? `\n📘 Theo dõi Facebook Page ${contentConfig.page_name || ''}: ${contentConfig.facebook_page_url}` : '',
    ].filter(Boolean).join('\n');
    const ytDesc = appendShopeeToYouTubeDesc(baseYtDesc, shopeeOffer, { channelId: opts.channel });

    ytAccessToken = await refreshGoogleAccessToken({
      clientId: ytClientId,
      clientSecret: ytClientSecret,
      refreshToken: ytRefresh,
    });
    ytResult = await publishYouTubeLongVideo({
      accessToken: ytAccessToken,
      videoPath,
      thumbPath,
      title: cleanViralTitle(story.title),
      description: ytDesc,
      tags: [...(contentConfig.yt_default_tags || []), 'Truyện ma full', 'Radio đêm khuya'],
      categoryId: contentConfig.yt_category_id || '24',
      privacyStatus: ytPrivacy,
      publishAtIso: hasTeaser && !skipYtTeaser && ytPrivacy === 'public' ? publishAt2h : '',
    });
    console.log(`✅ YouTube Video dài thành công${hasTeaser && !skipYtTeaser ? ' (Hẹn +2h)' : ''}: ${ytResult.url}`);
  } else {
    console.log('⏭️ Bỏ qua YouTube vì chưa cấu hình YT_REFRESH_TOKEN_TRUYEN_MA.');
  }

  // Đăng Facebook GIÃN LỊCH: Teaser Reels 35s đăng NGAY, Video dài 16:9 hẹn +2 giờ chống tự bóp Reach!
  if (fbPageId && fbToken) {
    fbResult = await publishFacebookLongVideo({
      pageId: fbPageId,
      accessToken: fbToken,
      graphVersion,
      videoPath,
      title: cleanViralTitle(story.title),
      description: story.description,
      firstComment: appendShopeeToFirstComment(story.first_comment, shopeeOffer, { channelId: opts.channel }),
      ytUrl: fbLinksOk ? (ytResult?.url || contentConfig.youtube_channel_url || '') : '',
      delaySec: hasTeaser ? 7200 : 0,
    });
    console.log(`✅ Facebook Video dài (${fbResult.scheduled ? 'Hẹn +2h' : 'Đăng ngay'}): ${fbResult.url}`);
  } else {
    console.log('⏭️ Bỏ qua Facebook vì chưa cấu hình FB_PAGE_ID_TRUYEN_MA / FB_PAGE_TOKEN_TRUYEN_MA.');
  }

  // Đăng thêm Clip Teaser 35s (9:16) lên Facebook Reels (và YouTube Shorts nếu không tắt) — Public NGAY để kéo sóng đầu!
  const is8x = contentConfig.story_mode === 'nostalgia_8x';
  if (hasTeaser) {
    if (ytAccessToken && !skipYtTeaser) {
      try {
        const shortTitle = `${cleanViralTitle(story.story_name)} - ${is8x ? 'Radio Tâm Sự 8X' : 'Trích đoạn rùng rợn'} #Shorts`.slice(0, 100);
        const shortDesc = appendShopeeToYouTubeDesc(
          [
            story.first_comment || contentConfig.cta || '',
            is8x ? '#Shorts #KyUc8X #RadioTamSuDemKhuya' : '#Shorts #TruyenMaDemKhuya #DemKhuyaKeChuyenMa',
          ].join('\n'),
          shopeeOffer,
          { channelId: opts.channel }
        );
        ytShortResult = await publishYouTubeLongVideo({
          accessToken: ytAccessToken,
          videoPath: teaserPath,
          thumbPath: '',
          title: shortTitle,
          description: shortDesc,
          tags: [...(contentConfig.yt_default_tags || []), 'Shorts'],
          categoryId: contentConfig.yt_category_id || '24',
          privacyStatus: ytPrivacy,
        });
        ytShortResult.url = `https://youtube.com/shorts/${ytShortResult.video_id}`;
        console.log(`✅ YouTube Shorts Teaser 35s (Public ngay): ${ytShortResult.url}`);
      } catch (err) {
        console.warn(`⚠️ Đăng YouTube Shorts Teaser gặp lỗi (không ảnh hưởng bản Full): ${err.message}`);
      }
    } else if (skipYtTeaser) {
      console.log('⏭️ Giữ quota YouTube 6 video/ngày: chỉ đăng Teaser 35s lên Facebook Reels (bản Full đã đăng đủ YouTube & Facebook).');
    }

    if (fbPageId && fbToken) {
      try {
        fbTeaserResult = await publishFacebookTeaserReel({
          pageId: fbPageId,
          accessToken: fbToken,
          graphVersion,
          teaserPath,
          story,
          contentConfig,
          fullFbUrl: fbResult?.url || '',
          fullYtUrl: ytResult?.url || '',
          shopeeOffer,
        });
        console.log(`✅ Facebook Reels Teaser 35s thành công: ${fbTeaserResult.url}`);
      } catch (err) {
        console.warn(`⚠️ Đăng Facebook Reels Teaser gặp lỗi (không ảnh hưởng bản Full): ${err.message}`);
      }
    }
  }

  // Ghi lịch sử chống trùng
  const historyPath = resolveHistoryPath(contentConfig);
  const history = fs.existsSync(historyPath) ? JSON.parse(fs.readFileSync(historyPath, 'utf8')) : { posts: [] };
  if (!Array.isArray(history.posts)) history.posts = [];
  history.posts.push({
    channel: opts.channel,
    run_key: runKey,
    date: opts.date,
    episode: story.episode,
    ...(story.story_dossier_id ? { story_dossier_id: story.story_dossier_id } : {}),
    ...(story.region ? { region: story.region } : {}),
    story_name: story.story_name,
    title: story.title,
    topic: story.topic,
    total_words: story.total_words,
    fb_video_id: fbResult?.video_id || '',
    fb_url: fbResult?.url || '',
    youtube_video_id: ytResult?.video_id || '',
    youtube_url: ytResult?.url || '',
    published_at: new Date().toISOString(),
  });
  fs.writeFileSync(historyPath, JSON.stringify(history, null, 2), 'utf8');

  // Báo cáo Telegram
  const tgToken = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const tgChat = (process.env.TELEGRAM_CHAT_ID || '').trim();
  if (tgToken && tgChat) {
    const lines = [
      `🕯️ <b>${escapeHtml(contentConfig.page_name)}</b> (Tập #${String(story.episode).padStart(2, '0')})`,
      ...(story.source_badge ? [`🌍 <b>${escapeHtml(story.source_badge)}</b>`] : []),
      `🎬 <b>${escapeHtml(story.title)}</b>`,
      `📖 Độ dài: ${story.total_words} từ (~${Math.round(story.total_words / 195)} phút nghe trọn bộ)`,
    ];
    if (fbResult?.url) lines.push(`📘 Facebook Video Full: ${fbResult.url}`);
    if (ytResult?.url) lines.push(`▶️ YouTube Full: ${ytResult.url}`);
    if (fbTeaserResult?.url) lines.push(`🎬 FB Reels Teaser 35s: ${fbTeaserResult.url}`);
    if (ytShortResult?.url) lines.push(`⚡ YT Shorts Teaser 35s: ${ytShortResult.url}`);
    await notifyTelegram({ botToken: tgToken, chatId: tgChat, thumbPath, captionHtml: lines.join('\n') });
    console.log('✅ Đã gửi báo cáo Truyện Ma Dài lên Telegram!');
  }
}

main().catch((err) => {
  console.error('❌ Lỗi khi đăng Truyện Ma Dài:', err.message);
  process.exit(1);
});
