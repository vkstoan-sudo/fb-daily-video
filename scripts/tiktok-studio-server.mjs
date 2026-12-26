/**
 * Giao diện Web Studio cục bộ cho Auto Shorts Publisher — tuân thủ đầy đủ
 * TikTok Content Sharing & Direct Post UX Guidelines (dùng để xem trước,
 * chọn quyền riêng tư thủ công, bật/tắt Comment/Duet/Stitch, xác nhận Music Usage,
 * đăng trực tiếp lên TikTok Sandbox/Production và quay Demo nộp duyệt Audit).
 *
 * Chạy: node scripts/tiktok-studio-server.mjs
 * Mở trình duyệt: http://127.0.0.1:53684
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import dotenv from 'dotenv';
import { ROOT_DIR, loadChannelConfig } from './channel-utils.mjs';

const ENV_PATH = path.join(ROOT_DIR, '.env');
const TOKEN_STORE_PATH = path.join(ROOT_DIR, 'output', 'tiktok-tokens.enc.json');
dotenv.config({ path: ENV_PATH });

const PORT = 53684;
const REDIRECT_URI =
  process.env.TIKTOK_REDIRECT_URI ||
  'https://vkstoan-sudo.github.io/auto-shorts-publisher/tiktok-callback.html';

function sha256Hex(text) {
  return crypto.createHash('sha256').update(String(text || '')).digest('hex');
}

function deriveKey(clientSecret) {
  return crypto.createHash('sha256').update(`tiktok-token-store:${clientSecret}`).digest();
}

function encryptPayload(obj, clientSecret) {
  const key = deriveKey(clientSecret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(Buffer.from(JSON.stringify(obj), 'utf8')), cipher.final()]);
  return {
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: encrypted.toString('base64'),
  };
}

function decryptPayload(blob, clientSecret) {
  if (!blob?.iv || !blob?.tag || !blob?.data) return null;
  try {
    const key = deriveKey(clientSecret);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(blob.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(blob.tag, 'base64'));
    const decrypted = Buffer.concat([decipher.update(Buffer.from(blob.data, 'base64')), decipher.final()]);
    return JSON.parse(decrypted.toString('utf8'));
  } catch {
    return null;
  }
}

function getLatestRefreshToken(channel) {
  const cfg = loadChannelConfig(channel);
  const envKey = cfg.tiktok_refresh_token_env || 'TIKTOK_REFRESH_TOKEN_VF3';
  const envVal = (process.env[envKey] || '').trim();
  const clientSecret = (process.env.TIKTOK_CLIENT_SECRET || '').trim();
  const seedHash = sha256Hex(envVal).slice(0, 16);

  if (fs.existsSync(TOKEN_STORE_PATH) && clientSecret) {
    try {
      const store = JSON.parse(fs.readFileSync(TOKEN_STORE_PATH, 'utf8'));
      const decoded = decryptPayload(store?.channels?.[channel], clientSecret);
      if (decoded?.seed_hash === seedHash && decoded?.refresh_token) {
        return { refreshToken: decoded.refresh_token, seedHash, envKey };
      }
    } catch {
      // Fallback sang .env
    }
  }
  return { refreshToken: envVal, seedHash, envKey };
}

function saveRotatedToken({ channel, newRefreshToken, seedHash, envKey }) {
  const clientSecret = (process.env.TIKTOK_CLIENT_SECRET || '').trim();
  if (!newRefreshToken || !clientSecret) return;
  let store = { version: 1, channels: {} };
  if (fs.existsSync(TOKEN_STORE_PATH)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(TOKEN_STORE_PATH, 'utf8'));
      store = { version: 1, channels: parsed.channels || {} };
    } catch {
      // Tạo mới
    }
  }
  store.channels[channel] = {
    ...encryptPayload({ seed_hash: seedHash, refresh_token: newRefreshToken, updated_at: new Date().toISOString() }, clientSecret),
    updated_at: new Date().toISOString(),
  };
  fs.writeFileSync(TOKEN_STORE_PATH, JSON.stringify(store, null, 2), 'utf8');

  if (envKey && fs.existsSync(ENV_PATH)) {
    let envText = fs.readFileSync(ENV_PATH, 'utf8');
    const rx = new RegExp(`^${envKey}=.*$`, 'm');
    if (rx.test(envText)) {
      envText = envText.replace(rx, `${envKey}=${newRefreshToken}`);
      fs.writeFileSync(ENV_PATH, envText, 'utf8');
      process.env[envKey] = newRefreshToken;
    }
  }
}

const tokenCache = new Map();

async function getAccessToken(channel) {
  const cached = tokenCache.get(channel);
  if (cached && Date.now() < cached.expiresAt - 60_000) {
    return cached.accessToken;
  }
  const clientKey = (process.env.TIKTOK_CLIENT_KEY || '').trim();
  const clientSecret = (process.env.TIKTOK_CLIENT_SECRET || '').trim();
  const { refreshToken, seedHash, envKey } = getLatestRefreshToken(channel);
  if (!clientKey || !clientSecret || !refreshToken) {
    throw new Error(`Chưa cấu hình TikTok token cho kênh ${channel}`);
  }

  const res = await fetch('https://open.tiktokapis.com/v2/oauth/token/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Cache-Control': 'no-cache' },
    body: new URLSearchParams({
      client_key: clientKey,
      client_secret: clientSecret,
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    }),
  });
  const data = await res.json();
  if (!res.ok || data.error || !data.access_token) {
    throw new Error(`Không làm mới được token TikTok: ${JSON.stringify(data)}`);
  }

  const newRefresh = data.refresh_token || refreshToken;
  saveRotatedToken({ channel, newRefreshToken: newRefresh, seedHash, envKey });
  tokenCache.set(channel, {
    accessToken: data.access_token,
    expiresAt: Date.now() + (Number(data.expires_in) || 7200) * 1000,
  });
  return data.access_token;
}

function listAvailableVideos() {
  const outRoot = path.join(ROOT_DIR, 'output');
  if (!fs.existsSync(outRoot)) return [];
  const dirs = fs.readdirSync(outRoot, { withFileTypes: true }).filter((d) => d.isDirectory());
  const videos = [];
  for (const d of dirs) {
    const mp4 = path.join(outRoot, d.name, 'reel.mp4');
    const scriptPath = path.join(outRoot, d.name, 'script.json');
    if (fs.existsSync(mp4) && fs.existsSync(scriptPath)) {
      const script = JSON.parse(fs.readFileSync(scriptPath, 'utf8'));
      videos.push({
        run_key: d.name,
        channel: script.channel || 'vf3',
        title: script.title || d.name,
        caption: script.caption || '',
        size_mb: (fs.statSync(mp4).size / (1024 * 1024)).toFixed(2),
      });
    }
  }
  return videos.reverse();
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

function renderHtml() {
  const clientKey = (process.env.TIKTOK_CLIENT_KEY || '').trim();
  const state = crypto.randomBytes(12).toString('hex');
  const oauthUrl = new URL('https://www.tiktok.com/v2/auth/authorize/');
  oauthUrl.searchParams.set('client_key', clientKey);
  oauthUrl.searchParams.set('scope', 'user.info.basic,video.publish,video.upload');
  oauthUrl.searchParams.set('response_type', 'code');
  oauthUrl.searchParams.set('redirect_uri', REDIRECT_URI);
  oauthUrl.searchParams.set('state', state);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Auto Shorts Publisher — TikTok Creator Studio</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #0f172a; color: #f8fafc; }
    header { background: #111827; border-bottom: 1px solid #1e293b; padding: 14px 28px; display: flex; align-items: center; justify-content: space-between; }
    .brand { display: flex; align-items: center; gap: 12px; font-weight: 700; font-size: 18px; }
    .badge { background: #0ea5e9; color: #0f172a; padding: 3px 9px; border-radius: 999px; font-size: 12px; font-weight: 700; }
    .creator-pill { display: flex; align-items: center; gap: 10px; background: #1e293b; border: 1px solid #334155; padding: 7px 14px; border-radius: 999px; font-size: 13px; }
    .dot { width: 9px; height: 9px; border-radius: 50%; background: #22c55e; }
    main { max-width: 1120px; margin: 22px auto; padding: 0 20px; display: grid; grid-template-columns: 330px 1fr; gap: 24px; }
    .card { background: #1e293b; border: 1px solid #334155; border-radius: 14px; padding: 20px; }
    h2 { margin: 0 0 14px; font-size: 16px; color: #38bdf8; }
    video { width: 100%; border-radius: 12px; background: #000; aspect-ratio: 9/16; max-height: 520px; object-fit: cover; }
    label.field { display: block; margin-bottom: 14px; font-size: 13px; color: #cbd5e1; }
    label.field span.lbl { display: block; margin-bottom: 6px; font-weight: 600; color: #f1f5f9; }
    select, textarea, input[type="text"] { width: 100%; background: #0f172a; border: 1px solid #475569; color: #f8fafc; border-radius: 8px; padding: 10px 12px; font-size: 14px; font-family: inherit; }
    textarea { min-height: 96px; resize: vertical; }
    .checks { display: flex; gap: 18px; flex-wrap: wrap; margin-top: 6px; }
    .check-item { display: flex; align-items: center; gap: 8px; font-size: 14px; cursor: pointer; }
    .check-item input:disabled + span { color: #64748b; }
    .toggle-box { background: #0f172a; border: 1px solid #334155; border-radius: 10px; padding: 12px 14px; margin-bottom: 14px; }
    .disclosure-opts { margin-top: 10px; padding-left: 20px; display: none; gap: 10px; flex-direction: column; }
    .disclosure-opts.show { display: flex; }
    .consent { font-size: 12.5px; color: #94a3b8; background: #0f172a; border-left: 3px solid #38bdf8; padding: 10px 12px; border-radius: 6px; margin: 14px 0; }
    .consent a { color: #38bdf8; }
    .actions { display: flex; gap: 12px; align-items: center; margin-top: 14px; }
    button { border: none; border-radius: 9px; padding: 11px 18px; font-size: 14px; font-weight: 700; cursor: pointer; }
    .btn-primary { background: #fe2c55; color: #fff; }
    .btn-primary:disabled { background: #475569; color: #94a3b8; cursor: not-allowed; }
    .btn-secondary { background: #334155; color: #f8fafc; text-decoration: none; padding: 9px 14px; border-radius: 8px; font-size: 13px; font-weight: 600; }
    .status-box { margin-top: 16px; background: #0f172a; border: 1px solid #334155; border-radius: 10px; padding: 12px 14px; font-family: ui-monospace, Consolas, monospace; font-size: 12.5px; white-space: pre-wrap; color: #a7f3d0; min-height: 74px; }
    .meta-row { display: flex; justify-content: space-between; font-size: 12px; color: #94a3b8; margin-top: 6px; }
  </style>
</head>
<body>
  <header>
    <div class="brand">
      <span>Auto Shorts Publisher</span>
      <span class="badge">TikTok Content Posting API v2</span>
    </div>
    <div style="display:flex;align-items:center;gap:12px;">
      <div class="creator-pill" id="creatorPill">
        <span class="dot"></span>
        <span id="creatorName">Loading TikTok Creator Info...</span>
      </div>
      <a class="btn-secondary" href="${oauthUrl.toString()}" target="_blank" rel="noopener">Connect TikTok (Login Kit)</a>
    </div>
  </header>

  <main>
    <section class="card">
      <h2>1. Video Preview (9:16 MP4)</h2>
      <label class="field">
        <span class="lbl">Select Rendered Video</span>
        <select id="videoSelect"></select>
      </label>
      <video id="videoPreview" controls muted playsinline></video>
      <div class="meta-row">
        <span id="videoSize">Size: --</span>
        <span id="maxDuration">Max allowed: --</span>
      </div>
    </section>

    <section class="card">
      <h2>2. TikTok Direct Post Settings (Creator Info Synced)</h2>

      <label class="field">
        <span class="lbl">Caption &amp; Hashtags</span>
        <textarea id="captionInput" maxlength="2200" placeholder="Enter your TikTok caption..."></textarea>
      </label>

      <label class="field">
        <span class="lbl">Who can view this video (Privacy Level) *</span>
        <select id="privacySelect">
          <option value="">-- Select privacy level (required) --</option>
        </select>
      </label>

      <div class="field">
        <span class="lbl">Allow users to (Interactions — unchecked by default)</span>
        <div class="checks">
          <label class="check-item"><input type="checkbox" id="allowComment" /><span>Comment</span></label>
          <label class="check-item"><input type="checkbox" id="allowDuet" /><span>Duet</span></label>
          <label class="check-item"><input type="checkbox" id="allowStitch" /><span>Stitch</span></label>
        </div>
      </div>

      <div class="toggle-box">
        <label class="check-item">
          <input type="checkbox" id="discloseToggle" />
          <span><strong>Disclose video content</strong> (Turn on if promoting yourself or a third party)</span>
        </label>
        <div class="disclosure-opts" id="disclosureOpts">
          <label class="check-item"><input type="checkbox" id="yourBrand" /><span>Your brand (Promotional content)</span></label>
          <label class="check-item"><input type="checkbox" id="brandedContent" /><span>Branded content (Paid partnership)</span></label>
        </div>
      </div>

      <div class="consent" id="consentText">
        By posting, you agree to TikTok's <a href="https://www.tiktok.com/legal/page/global/music-usage-confirmation/en" target="_blank" rel="noopener">Music Usage Confirmation</a>. Your video will be published directly to your authorized TikTok account (<strong id="consentCreator">--</strong>) and may take a few minutes to process.
      </div>

      <div class="actions">
        <button id="publishBtn" class="btn-primary" disabled>Post to TikTok (Direct Post)</button>
        <span id="btnHint" style="font-size:12.5px;color:#fbbf24;">Select a privacy level above to enable posting</span>
      </div>

      <div class="status-box" id="statusBox">Ready — Creator info will be queried via /v2/post/publish/creator_info/query/</div>
    </section>
  </main>

  <script>
    let videos = [];
    let creatorInfo = null;
    const PRIVACY_LABELS = {
      PUBLIC_TO_EVERYONE: 'Public (Everyone)',
      MUTUAL_FOLLOW_FRIENDS: 'Friends (Mutual followers)',
      FOLLOWER_OF_CREATOR: 'Followers',
      SELF_ONLY: 'Only me (Private / Sandbox)',
    };

    const videoSelect = document.getElementById('videoSelect');
    const videoPreview = document.getElementById('videoPreview');
    const captionInput = document.getElementById('captionInput');
    const privacySelect = document.getElementById('privacySelect');
    const allowComment = document.getElementById('allowComment');
    const allowDuet = document.getElementById('allowDuet');
    const allowStitch = document.getElementById('allowStitch');
    const discloseToggle = document.getElementById('discloseToggle');
    const disclosureOpts = document.getElementById('disclosureOpts');
    const yourBrand = document.getElementById('yourBrand');
    const brandedContent = document.getElementById('brandedContent');
    const publishBtn = document.getElementById('publishBtn');
    const btnHint = document.getElementById('btnHint');
    const statusBox = document.getElementById('statusBox');

    function updatePublishEligibility() {
      const hasPrivacy = Boolean(privacySelect.value);
      const discloseValid = !discloseToggle.checked || yourBrand.checked || brandedContent.checked;
      publishBtn.disabled = !(hasPrivacy && discloseValid);
      if (!hasPrivacy) {
        btnHint.textContent = 'Select a privacy level above to enable posting';
      } else if (!discloseValid) {
        btnHint.textContent = 'Select Your brand or Branded content to continue';
      } else {
        btnHint.textContent = 'Ready to publish via TikTok Direct Post API v2';
        btnHint.style.color = '#4ade80';
      }
    }

    privacySelect.addEventListener('change', updatePublishEligibility);
    discloseToggle.addEventListener('change', () => {
      disclosureOpts.classList.toggle('show', discloseToggle.checked);
      updatePublishEligibility();
    });
    yourBrand.addEventListener('change', updatePublishEligibility);
    brandedContent.addEventListener('change', updatePublishEligibility);

    videoSelect.addEventListener('change', () => {
      const v = videos.find((x) => x.run_key === videoSelect.value);
      if (!v) return;
      videoPreview.src = '/api/video/' + encodeURIComponent(v.run_key);
      captionInput.value = v.caption;
      document.getElementById('videoSize').textContent = 'Size: ' + v.size_mb + ' MB';
    });

    async function init() {
      const vRes = await fetch('/api/videos');
      videos = await vRes.json();
      for (const v of videos) {
        const opt = document.createElement('option');
        opt.value = v.run_key;
        opt.textContent = v.title + ' (' + v.run_key + ')';
        videoSelect.appendChild(opt);
      }
      if (videos.length > 0) {
        videoSelect.value = videos[0].run_key;
        videoSelect.dispatchEvent(new Event('change'));
      }

      statusBox.textContent = 'Querying POST /v2/post/publish/creator_info/query/ ...';
      const cRes = await fetch('/api/creator-info?channel=vf3');
      const cData = await cRes.json();
      if (!cRes.ok || cData.error) {
        statusBox.textContent = 'Creator Info Error: ' + JSON.stringify(cData);
        return;
      }
      creatorInfo = cData.creator_info || {};
      const nickname = creatorInfo.creator_nickname || creatorInfo.creator_username || '@toan1239999';
      const uname = creatorInfo.creator_username ? '@' + creatorInfo.creator_username : '@toan1239999';
      document.getElementById('creatorName').textContent = nickname + ' (' + uname + ')';
      document.getElementById('consentCreator').textContent = uname;
      document.getElementById('maxDuration').textContent = 'Max allowed: ' + (creatorInfo.max_video_post_duration_sec || 600) + 's';

      // Populate privacy dropdown dynamically — NEVER pre-selected
      const options = creatorInfo.privacy_level_options || ['SELF_ONLY'];
      for (const optVal of options) {
        const opt = document.createElement('option');
        opt.value = optVal;
        opt.textContent = PRIVACY_LABELS[optVal] || optVal;
        privacySelect.appendChild(opt);
      }

      // Respect creator disabled settings while keeping all boxes UNCHECKED by default
      allowComment.checked = false;
      allowDuet.checked = false;
      allowStitch.checked = false;
      allowComment.disabled = Boolean(creatorInfo.comment_disabled);
      allowDuet.disabled = Boolean(creatorInfo.duet_disabled);
      allowStitch.disabled = Boolean(creatorInfo.stitch_disabled);

      statusBox.textContent =
        '✅ Loaded creator_info for ' + uname + '\\n' +
        '• Allowed privacy options: ' + options.join(', ') + '\\n' +
        '• Max video duration: ' + (creatorInfo.max_video_post_duration_sec || 600) + 's\\n' +
        '• Select a privacy level and click "Post to TikTok (Direct Post)" to publish.';
    }

    publishBtn.addEventListener('click', async () => {
      publishBtn.disabled = true;
      statusBox.textContent = '[1/3] Calling POST /v2/post/publish/video/init/ (FILE_UPLOAD)...';
      try {
        const res = await fetch('/api/publish', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            channel: 'vf3',
            run_key: videoSelect.value,
            title: captionInput.value,
            privacy_level: privacySelect.value,
            disable_comment: !allowComment.checked,
            disable_duet: !allowDuet.checked,
            disable_stitch: !allowStitch.checked,
            brand_organic_toggle: discloseToggle.checked && yourBrand.checked,
            brand_content_toggle: discloseToggle.checked && brandedContent.checked,
          }),
        });
        const data = await res.json();
        if (!res.ok || data.error) {
          statusBox.textContent = '❌ Publish error: ' + JSON.stringify(data, null, 2);
          updatePublishEligibility();
          return;
        }
        const publishId = data.publish_id;
        statusBox.textContent =
          '[2/3] Uploaded MP4 binary to TikTok upload_url!\\n' +
          '• publish_id: ' + publishId + '\\n' +
          '[3/3] Polling POST /v2/post/publish/status/fetch/ ...';

        for (let i = 1; i <= 18; i++) {
          await new Promise((r) => setTimeout(r, 3000));
          const sRes = await fetch('/api/status?channel=vf3&publish_id=' + encodeURIComponent(publishId));
          const sData = await sRes.json();
          const st = sData.status || 'PROCESSING_UPLOAD';
          statusBox.textContent =
            '[3/3] Polling /v2/post/publish/status/fetch/ (attempt ' + i + ')\\n' +
            '• publish_id: ' + publishId + '\\n' +
            '• status: ' + st;
          if (st === 'PUBLISH_COMPLETE') {
            statusBox.textContent =
              '✅ PUBLISH_COMPLETE! Video successfully posted to TikTok!\\n' +
              '• publish_id: ' + publishId + '\\n' +
              '• privacy_level: ' + privacySelect.value + '\\n' +
              '• Verify on profile: https://www.tiktok.com/@toan1239999';
            break;
          }
          if (st === 'FAILED') {
            statusBox.textContent = '❌ FAILED: ' + JSON.stringify(sData);
            break;
          }
        }
      } catch (err) {
        statusBox.textContent = '❌ Error: ' + err.message;
      } finally {
        updatePublishEligibility();
      }
    });

    init();
  </script>
</body>
</html>`;
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://127.0.0.1:${PORT}`);

    if (url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(renderHtml());
      return;
    }

    if (url.pathname === '/api/videos') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(listAvailableVideos()));
      return;
    }

    if (url.pathname.startsWith('/api/video/')) {
      const runKey = path.basename(decodeURIComponent(url.pathname.slice('/api/video/'.length)));
      const filePath = path.join(ROOT_DIR, 'output', runKey, 'reel.mp4');
      if (!fs.existsSync(filePath)) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const stat = fs.statSync(filePath);
      res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': stat.size });
      fs.createReadStream(filePath).pipe(res);
      return;
    }

    if (url.pathname === '/api/creator-info') {
      const channel = url.searchParams.get('channel') || 'vf3';
      const accessToken = await getAccessToken(channel);
      const ciRes = await fetch('https://open.tiktokapis.com/v2/post/publish/creator_info/query/', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json; charset=UTF-8',
        },
        body: JSON.stringify({}),
      });
      const ciData = await ciRes.json();
      res.writeHead(ciRes.ok ? 200 : 400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ creator_info: ciData.data || null, error: ciData.error?.code !== 'ok' ? ciData.error : null }));
      return;
    }

    if (url.pathname === '/api/publish' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const channel = body.channel || 'vf3';
      const runKey = path.basename(String(body.run_key || ''));
      const videoPath = path.join(ROOT_DIR, 'output', runKey, 'reel.mp4');
      if (!fs.existsSync(videoPath)) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Video file not found' }));
        return;
      }

      const accessToken = await getAccessToken(channel);
      const fileBuffer = fs.readFileSync(videoPath);
      const fileSize = fileBuffer.length;

      const initRes = await fetch('https://open.tiktokapis.com/v2/post/publish/video/init/', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json; charset=UTF-8',
        },
        body: JSON.stringify({
          post_info: {
            title: String(body.title || '').slice(0, 2200),
            privacy_level: body.privacy_level,
            disable_comment: Boolean(body.disable_comment),
            disable_duet: Boolean(body.disable_duet),
            disable_stitch: Boolean(body.disable_stitch),
            brand_organic_toggle: Boolean(body.brand_organic_toggle),
            brand_content_toggle: Boolean(body.brand_content_toggle),
            video_cover_timestamp_ms: 1000,
          },
          source_info: {
            source: 'FILE_UPLOAD',
            video_size: fileSize,
            chunk_size: fileSize,
            total_chunk_count: 1,
          },
        }),
      });
      const initData = await initRes.json();
      if (!initRes.ok || initData.error?.code !== 'ok' || !initData.data?.upload_url) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: initData }));
        return;
      }

      const putRes = await fetch(initData.data.upload_url, {
        method: 'PUT',
        headers: {
          'Content-Type': 'video/mp4',
          'Content-Length': String(fileSize),
          'Content-Range': `bytes 0-${fileSize - 1}/${fileSize}`,
        },
        body: fileBuffer,
      });
      if (!putRes.ok && putRes.status !== 201 && putRes.status !== 206) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: `Upload failed HTTP ${putRes.status}` }));
        return;
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ publish_id: initData.data.publish_id }));
      return;
    }

    if (url.pathname === '/api/status') {
      const channel = url.searchParams.get('channel') || 'vf3';
      const publishId = url.searchParams.get('publish_id') || '';
      const accessToken = await getAccessToken(channel);
      const stRes = await fetch('https://open.tiktokapis.com/v2/post/publish/status/fetch/', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json; charset=UTF-8',
        },
        body: JSON.stringify({ publish_id: publishId }),
      });
      const stData = await stRes.json();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: stData?.data?.status || 'UNKNOWN', data: stData?.data || null }));
      return;
    }

    res.writeHead(404);
    res.end('Not found');
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: err.message }));
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`🎬 TikTok Creator Studio đang chạy tại http://127.0.0.1:${PORT}`);
});
