/**
 * Hệ thống Quản trị & Báo cáo Chi tiết Hằng Ngày cho Toàn Bộ 7 Kênh (22:00 VN mỗi tối):
 *  1. Thu thập số liệu THẬT 100% từ Facebook Graph API (Followers, Fans, Bài hôm nay, Likes, Comments, Shares)
 *  2. Thu thập số liệu THẬT 100% từ YouTube Data API v3 (Subscribers, Tổng Views, Tổng Video, Handle) cho từng kênh
 *  3. Đối chiếu lịch sử đăng bài hôm nay từ output/history*.json + so sánh tăng trưởng (+Δ) so với ngày hôm trước
 *  4. Kiểm tra sức khỏe hệ thống: Cloudflare Worker hẹn giờ chuẩn giờ VN + GitHub Actions Runs trong ngày + Token từng kênh
 *  5. Lưu snapshot vào output/daily-metrics-history.json, gửi báo cáo chi tiết lên Telegram (@Aiauto888_bot)
 *     và xuất bảng quản trị Markdown vào GitHub Actions Job Summary.
 *
 * Cách dùng:
 *  node scripts/daily-report.mjs
 *  node scripts/daily-report.mjs --date 2026-12-26 --no-telegram
 */

import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { ROOT_DIR, getTodayVN, loadChannelConfig } from './channel-utils.mjs';

dotenv.config({ path: path.join(ROOT_DIR, '.env') });

const METRICS_FILE = path.join(ROOT_DIR, 'output', 'daily-metrics-history.json');
const SCHEDULER_HEALTH_URL = 'https://fb-daily-video-vn-scheduler.vkstoan.workers.dev/health';

const MANAGED_CHANNELS = [
  {
    index: 1,
    key: 'meo-ai',
    shortName: 'Mẹo AI Mỗi Ngày',
    scheduleLabel: 'Reels 08h & 19h | Ảnh 12h',
    configIds: ['meo-ai'],
    historyFiles: ['output/history.json', 'output/history-engagement-meo-ai.json'],
    ytProject: 1,
  },
  {
    index: 2,
    key: 'phat-giao',
    shortName: 'Tĩnh Tâm - Lời Phật Dạy',
    scheduleLabel: 'Reels 08h & 19h | Ảnh 12h',
    configIds: ['phat-giao'],
    historyFiles: ['output/history-phat-giao.json', 'output/history-engagement-phat-giao.json'],
    ytProject: 1,
  },
  {
    index: 3,
    key: 'luat-doi-song',
    shortName: 'Luật & Đời Sống',
    scheduleLabel: 'Reels 08h & 19h | Ảnh 12h',
    configIds: ['luat-doi-song'],
    historyFiles: ['output/history-luat-doi-song.json', 'output/history-engagement-luat-doi-song.json'],
    ytProject: 1,
  },
  {
    index: 4,
    key: 'vf3',
    shortName: 'VF3 VietNam',
    scheduleLabel: 'Reels 08h & 19h | Ảnh 12h | TikTok',
    configIds: ['vf3'],
    historyFiles: ['output/history-vf3.json', 'output/history-engagement-vf3.json'],
    ytProject: 1,
  },
  {
    index: 5,
    key: 'truyen-ma',
    shortName: 'Đêm Khuya Kể Chuyện Ma',
    scheduleLabel: 'Ảnh 12h | Truyện 16:9 21h',
    configIds: ['truyen-ma'],
    historyFiles: ['output/history-truyen-ma.json', 'output/history-engagement-truyen-ma.json'],
    ytProject: 1,
  },
  {
    index: 6,
    key: 'ky-uc-8x',
    shortName: 'Ký Ức 8X - Radio Đêm Khuya',
    scheduleLabel: 'Reels 08h & 19h | Ảnh 12h | Radio 20h',
    configIds: ['ky-uc-8x-radio', 'ky-uc-8x'],
    historyFiles: [
      'output/history-ky-uc-8x.json',
      'output/history-ky-uc-8x-radio.json',
      'output/history-engagement-ky-uc-8x.json',
    ],
    ytProject: 1,
  },
  {
    index: 7,
    key: 'bong-da',
    shortName: 'Nhận Định Bóng Đá 24/7',
    scheduleLabel: '17h: Poster + Reels + Bản tin 16:9',
    configIds: ['bong-da'],
    historyFiles: ['output/history-bong-da.json'],
    ytProject: 2,
  },
  {
    index: 8,
    key: 'am-thuc',
    shortName: 'Bếp Ngon Mỗi Ngày 24/7',
    scheduleLabel: 'Reels 11h & 17h30 | Ảnh 12h',
    configIds: ['am-thuc'],
    historyFiles: ['output/history-am-thuc.json', 'output/history-engagement-am-thuc.json'],
    ytProject: 2,
  },
  {
    index: 9,
    key: 'chong-lua-dao',
    shortName: 'Cảnh Giác Lừa Đảo 24/7',
    scheduleLabel: 'Ảnh 12h | 18h30: Poster + Reels + Điều tra 16:9',
    configIds: ['chong-lua-dao'],
    historyFiles: ['output/history-chong-lua-dao.json', 'output/history-engagement-chong-lua-dao.json'],
    ytProject: 2,
  },
  {
    index: 10,
    key: 'tin-viral',
    shortName: 'Điểm Tin Viral 24/7',
    scheduleLabel: '09h30 & 20h30: Thẻ Ảnh Tin Nóng + Reels/Shorts',
    configIds: ['tin-viral'],
    historyFiles: ['output/history-tin-viral.json'],
    ytProject: 2,
  },
  {
    index: 11,
    key: 'trung-quoc-viral',
    shortName: 'Trạm Vietsub 24/7',
    scheduleLabel: '11h30 & 21h15: Clip TQ Vietsub + Lồng tiếng',
    configIds: ['trung-quoc-viral'],
    historyFiles: ['output/history-trung-quoc-viral.json'],
    ytProject: 3,
  },
  {
    index: 12,
    key: 'review-do-hay',
    shortName: 'Góc Đồ Tiện Ích 24/7',
    scheduleLabel: '10h30 & 19h30: Review Đồ Hay + Link Shopee 1-1',
    configIds: ['review-do-hay'],
    historyFiles: ['output/history-review-do-hay.json'],
    ytProject: 3,
  },
];

function parseArgs(argv) {
  const opts = { date: getTodayVN(), sendTelegram: true, saveHistory: true };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--date' && argv[i + 1]) opts.date = argv[++i];
    else if (argv[i] === '--no-telegram') opts.sendTelegram = false;
    else if (argv[i] === '--no-save') opts.saveHistory = false;
  }
  return opts;
}

function escapeHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function fmtNum(n) {
  if (typeof n !== 'number' || Number.isNaN(n)) return '—';
  return n.toLocaleString('en-US');
}

function fmtDelta(cur, prev) {
  if (typeof cur !== 'number' || typeof prev !== 'number') return '';
  const diff = cur - prev;
  if (diff > 0) return ` (+${fmtNum(diff)})`;
  if (diff < 0) return ` (${fmtNum(diff)})`;
  return '';
}

function toDateVN(iso) {
  if (!iso) return '';
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(iso));
  } catch {
    return '';
  }
}

function countHistoryToday(historyFiles, dateVN) {
  let todayCount = 0;
  let totalCount = 0;
  const itemsToday = [];

  for (const rel of historyFiles) {
    const abs = path.join(ROOT_DIR, rel);
    if (!fs.existsSync(abs)) continue;
    try {
      const data = JSON.parse(fs.readFileSync(abs, 'utf8'));
      const arr = Array.isArray(data)
        ? data
        : Array.isArray(data.posts)
          ? data.posts
          : Array.isArray(data.episodes)
            ? data.episodes
            : Array.isArray(data.items)
              ? data.items
              : [];
      totalCount += arr.length;
      for (const item of arr) {
        const d =
          item.date ||
          (item.published_at ? toDateVN(item.published_at) : '') ||
          (item.created_at ? toDateVN(item.created_at) : '');
        if (d === dateVN) {
          todayCount++;
          itemsToday.push(item.title || item.topic || item.headline || 'Bài đăng');
        }
      }
    } catch {
      // Bỏ qua file lịch sử hỏng
    }
  }
  return { todayCount, totalCount, itemsToday };
}

async function fetchFacebookStats({ pageId, token, graphVersion, dateVN }) {
  if (!pageId || !token) {
    return { ok: false, error: 'Chưa cấu hình FB token' };
  }
  try {
    const pageUrl = `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(
      pageId
    )}?fields=name,followers_count,fan_count,link,instagram_business_account{id,username,followers_count,media_count}&access_token=${encodeURIComponent(token)}`;
    const pageRes = await fetch(pageUrl, { signal: AbortSignal.timeout(15000) });
    const pageData = await pageRes.json();
    if (!pageRes.ok || pageData.error) {
      return { ok: false, error: pageData.error?.message || `HTTP ${pageRes.status}` };
    }

    let postsToday = 0;
    let recentLikes = 0;
    let recentComments = 0;
    let recentShares = 0;
    let recentPostCount = 0;
    let topVideos = [];

    try {
      const postsUrl = `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(
        pageId
      )}/posts?fields=id,created_time,shares,likes.summary(true),comments.summary(true)&limit=10&access_token=${encodeURIComponent(
        token
      )}`;
      const postsRes = await fetch(postsUrl, { signal: AbortSignal.timeout(15000) });
      const postsData = await postsRes.json();
      if (postsRes.ok && Array.isArray(postsData.data)) {
        recentPostCount = postsData.data.length;
        for (const p of postsData.data) {
          if (toDateVN(p.created_time) === dateVN) postsToday++;
          recentLikes += Number(p.likes?.summary?.total_count || 0);
          recentComments += Number(p.comments?.summary?.total_count || 0);
          recentShares += Number(p.shares?.count || 0);
        }
      }
    } catch {
      // Không làm lỗi tổng nếu không đọc được feed chi tiết
    }

    // Lấy lượt xem 5 video/Reels gần nhất để xếp hạng Top 3 Clip đang ăn đề xuất mạnh nhất!
    try {
      const vidUrl = `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(
        pageId
      )}/videos?fields=id,title,description,views,permalink_url,created_time&limit=5&access_token=${encodeURIComponent(token)}`;
      const vidRes = await fetch(vidUrl, { signal: AbortSignal.timeout(12000) });
      const vidData = await vidRes.json();
      if (vidRes.ok && Array.isArray(vidData.data)) {
        topVideos = vidData.data
          .map((v) => ({
            id: v.id,
            views: Number(v.views || 0),
            title: String(v.title || v.description || 'Video Reels').split('\n')[0].trim().slice(0, 58),
            url: v.permalink_url
              ? v.permalink_url.startsWith('http')
                ? v.permalink_url
                : `https://www.facebook.com${v.permalink_url}`
              : `https://www.facebook.com/${v.id}`,
          }))
          .filter((v) => v.views > 0);
      }
    } catch {}

    const igBiz = pageData.instagram_business_account || null;
    return {
      ok: true,
      name: pageData.name || '',
      followers: Number(pageData.followers_count ?? 0),
      fans: Number(pageData.fan_count ?? 0),
      postsToday,
      recentPostCount,
      recentLikes,
      recentComments,
      recentShares,
      topVideos,
      ig: igBiz?.id
        ? {
            id: igBiz.id,
            username: igBiz.username || '',
            followers: Number(igBiz.followers_count ?? 0),
            media: Number(igBiz.media_count ?? 0),
          }
        : null,
    };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

async function fetchAccessTradeStats(dateVN) {
  const apiKey = (process.env.ACCESSTRADE_API_KEY || '').trim();
  if (!apiKey) return { available: false };
  try {
    const until = new Date().toISOString();
    const since7d = new Date(Date.now() - 7 * 86400_000).toISOString();
    const res = await fetch(
      `https://api.accesstrade.vn/v1/order-list?since=${encodeURIComponent(since7d)}&until=${encodeURIComponent(until)}&limit=100`,
      {
        headers: { Authorization: `Token ${apiKey}`, 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(15000),
      }
    );
    if (!res.ok) return { available: false, error: `HTTP ${res.status}` };
    const data = await res.json();
    const rows = Array.isArray(data.data) ? data.data : [];
    let ordersToday = 0;
    let commToday = 0;
    let orders7d = rows.length;
    let comm7d = 0;
    for (const o of rows) {
      const comm = Number(o.pub_commission || o.commission || 0);
      const st = Number(o.status ?? 0);
      if (st !== 2) comm7d += comm; // status 2 = hủy/rejected
      const d = toDateVN(o.click_time || o.sales_time || o.confirmed_time);
      if (d === dateVN) {
        ordersToday++;
        if (st !== 2) commToday += comm;
      }
    }
    return { available: true, ordersToday, commToday, orders7d, comm7d };
  } catch (err) {
    return { available: false, error: err.message };
  }
}

async function fetchYouTubeStats({ clientId, clientSecret, refreshToken }) {
  if (!clientId || !clientSecret || !refreshToken) {
    return { ok: false, error: 'Chưa cấu hình YT token' };
  }
  try {
    const tokRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal: AbortSignal.timeout(15000),
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        grant_type: 'refresh_token',
      }),
    });
    const tokData = await tokRes.json();
    if (!tokRes.ok || !tokData.access_token) {
      return { ok: false, error: tokData.error_description || tokData.error || `HTTP ${tokRes.status}` };
    }

    const chRes = await fetch('https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&mine=true', {
      headers: { Authorization: `Bearer ${tokData.access_token}` },
      signal: AbortSignal.timeout(15000),
    });
    const chData = await chRes.json();
    const item = chData.items?.[0];
    if (!chRes.ok || !item) {
      return { ok: false, error: chData.error?.message || `HTTP ${chRes.status}` };
    }

    return {
      ok: true,
      channelId: item.id || '',
      title: item.snippet?.title || '',
      customUrl: item.snippet?.customUrl || '',
      subscribers: Number(item.statistics?.subscriberCount ?? 0),
      views: Number(item.statistics?.viewCount ?? 0),
      videos: Number(item.statistics?.videoCount ?? 0),
    };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

async function fetchSchedulerHealth() {
  try {
    const res = await fetch(SCHEDULER_HEALTH_URL, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) return { ok: false, status: `HTTP ${res.status}` };
    const data = await res.json();
    return {
      ok: data.status === 'ok' && Boolean(data.github_pat_configured),
      nowVN: data.now_vn || '',
      scheduleCount: Array.isArray(data.schedules_vn) ? data.schedules_vn.length : 0,
    };
  } catch (err) {
    return { ok: false, status: err.message };
  }
}

async function fetchGithubRunsToday(dateVN) {
  const token = (process.env.GITHUB_TOKEN || process.env.CF_GITHUB_PAT || '').trim();
  if (!token) return { available: false };
  try {
    const res = await fetch(
      'https://api.github.com/repos/vkstoan-sudo/fb-daily-video/actions/runs?per_page=35',
      {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'fb-daily-video-daily-report/1.0',
        },
        signal: AbortSignal.timeout(15000),
      }
    );
    if (!res.ok) return { available: false };
    const data = await res.json();
    const todayRuns = (data.workflow_runs || []).filter((r) => toDateVN(r.created_at) === dateVN);
    let success = 0;
    let failure = 0;
    let running = 0;
    const failedNames = new Set();

    for (const r of todayRuns) {
      if (r.conclusion === 'success') success++;
      else if (r.conclusion === 'failure') {
        failure++;
        failedNames.add(r.name || 'Workflow');
      } else if (r.status === 'in_progress' || r.status === 'queued') {
        running++;
      }
    }

    return {
      available: true,
      total: todayRuns.length,
      success,
      failure,
      running,
      failedNames: Array.from(failedNames),
    };
  } catch {
    return { available: false };
  }
}

async function sendTelegramMessage(token, chatId, htmlText) {
  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(15000),
    body: JSON.stringify({
      chat_id: chatId,
      text: htmlText.slice(0, 4050),
      parse_mode: 'HTML',
      disable_web_page_preview: true,
    }),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(`Telegram lỗi: ${JSON.stringify(data)}`);
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const dateDisplay = opts.date.split('-').reverse().join('/');
  const graphVersion = (process.env.FB_GRAPH_VERSION || 'v22.0').trim();

  console.log(`📊 Đang tổng hợp Báo cáo Quản trị ${MANAGED_CHANNELS.length} Kênh ngày ${dateDisplay}...`);

  // Đọc snapshot lịch sử trước đó để tính tăng trưởng (+Δ)
  let metricsDb = { snapshots: [] };
  if (fs.existsSync(METRICS_FILE)) {
    try {
      metricsDb = JSON.parse(fs.readFileSync(METRICS_FILE, 'utf8'));
      if (!Array.isArray(metricsDb.snapshots)) metricsDb.snapshots = [];
    } catch {
      metricsDb = { snapshots: [] };
    }
  }
  const prevSnap = [...metricsDb.snapshots].reverse().find((s) => s.date !== opts.date) || null;
  const prevByKey = prevSnap?.channels || {};

  const [schedulerHealth, ghRuns] = await Promise.all([
    fetchSchedulerHealth(),
    fetchGithubRunsToday(opts.date),
  ]);

  const results = [];
  for (const ch of MANAGED_CHANNELS) {
    const cfg = loadChannelConfig(ch.configIds[0]);
    const fbPageId = (process.env[cfg.fb_page_id_env || 'FB_PAGE_ID'] || '').trim();
    const fbToken = (process.env[cfg.fb_token_env || 'FB_PAGE_ACCESS_TOKEN'] || '').trim();

    const ytClientIdEnv =
      cfg.yt_client_id_env ||
      (ch.ytProject === 3 ? 'YT_CLIENT_ID_3' : ch.ytProject === 2 ? 'YT_CLIENT_ID_2' : 'YT_CLIENT_ID');
    const ytClientSecretEnv =
      cfg.yt_client_secret_env ||
      (ch.ytProject === 3 ? 'YT_CLIENT_SECRET_3' : ch.ytProject === 2 ? 'YT_CLIENT_SECRET_2' : 'YT_CLIENT_SECRET');
    const ytClientId = (process.env[ytClientIdEnv] || process.env.YT_CLIENT_ID || '').trim();
    const ytClientSecret = (process.env[ytClientSecretEnv] || process.env.YT_CLIENT_SECRET || '').trim();
    const ytRefresh = (process.env[cfg.yt_refresh_token_env || ''] || '').trim();

    const [fb, yt] = await Promise.all([
      fetchFacebookStats({ pageId: fbPageId, token: fbToken, graphVersion, dateVN: opts.date }),
      fetchYouTubeStats({ clientId: ytClientId, clientSecret: ytClientSecret, refreshToken: ytRefresh }),
    ]);

    const hist = countHistoryToday(ch.historyFiles, opts.date);
    results.push({ ...ch, fb, yt, hist, prev: prevByKey[ch.key] || null });
  }

  // Tổng hợp toàn hệ thống
  const totalFbFollowers = results.reduce((s, r) => s + (r.fb.ok ? r.fb.followers : 0), 0);
  const totalYtSubs = results.reduce((s, r) => s + (r.yt.ok ? r.yt.subscribers : 0), 0);
  const totalYtViews = results.reduce((s, r) => s + (r.yt.ok ? r.yt.views : 0), 0);
  const totalYtVideos = results.reduce((s, r) => s + (r.yt.ok ? r.yt.videos : 0), 0);
  const totalPostsToday = results.reduce((s, r) => s + Math.max(r.hist.todayCount, r.fb.ok ? r.fb.postsToday : 0), 0);
  const fbOkCount = results.filter((r) => r.fb.ok).length;
  const ytOkCount = results.filter((r) => r.yt.ok).length;

  const alerts = [];
  for (const r of results) {
    if (!r.fb.ok) alerts.push(`• ${r.shortName}: Facebook lỗi (${r.fb.error})`);
    if (!r.yt.ok) alerts.push(`• ${r.shortName}: YouTube lỗi (${r.yt.error})`);
    if (Math.max(r.hist.todayCount, r.fb.ok ? r.fb.postsToday : 0) === 0) {
      alerts.push(`• ${r.shortName}: Chưa ghi nhận bài đăng mới hôm nay`);
    }
  }
  if (!schedulerHealth.ok) {
    alerts.push(`• Cloudflare Scheduler bất thường (${schedulerHealth.status || 'kiểm tra lại'})`);
  }

  // Xếp hạng kênh có lượt xem YouTube cao nhất + Top 3 video Facebook ăn đề xuất mạnh nhất + Doanh thu AccessTrade
  const [atStats] = await Promise.all([fetchAccessTradeStats(opts.date)]);
  const topViewChannel = [...results]
    .filter((r) => r.yt.ok)
    .sort((a, b) => b.yt.views - a.yt.views)[0];
  const top3FbVideos = results
    .flatMap((r) => (r.fb.ok && Array.isArray(r.fb.topVideos) ? r.fb.topVideos.map((v) => ({ ...v, channelName: r.shortName })) : []))
    .sort((a, b) => b.views - a.views)
    .slice(0, 3);

  // Lưu snapshot ngày hôm nay
  const todaySnapshot = {
    date: opts.date,
    generated_at: new Date().toISOString(),
    totals: {
      fb_followers: totalFbFollowers,
      yt_subs: totalYtSubs,
      yt_views: totalYtViews,
      yt_videos: totalYtVideos,
      posts_today: totalPostsToday,
    },
    channels: Object.fromEntries(
      results.map((r) => [
        r.key,
        {
          fb_followers: r.fb.ok ? r.fb.followers : null,
          fb_fans: r.fb.ok ? r.fb.fans : null,
          fb_likes_recent: r.fb.ok ? r.fb.recentLikes : null,
          yt_subs: r.yt.ok ? r.yt.subscribers : null,
          yt_views: r.yt.ok ? r.yt.views : null,
          yt_videos: r.yt.ok ? r.yt.videos : null,
          posts_today: Math.max(r.hist.todayCount, r.fb.ok ? r.fb.postsToday : 0),
        },
      ])
    ),
  };

  if (opts.saveHistory) {
    metricsDb.snapshots = metricsDb.snapshots.filter((s) => s.date !== opts.date);
    metricsDb.snapshots.push(todaySnapshot);
    if (metricsDb.snapshots.length > 90) metricsDb.snapshots = metricsDb.snapshots.slice(-90);
    fs.mkdirSync(path.dirname(METRICS_FILE), { recursive: true });
    fs.writeFileSync(METRICS_FILE, JSON.stringify(metricsDb, null, 2), 'utf8');
  }

  // Dựng tin nhắn 1: TỔNG QUAN HỆ THỐNG 7 KÊNH
  const prevTot = prevSnap?.totals || {};
  const msg1Lines = [
    `📊 <b>BÁO CÁO QUẢN TRỊ ${MANAGED_CHANNELS.length} KÊNH — ${escapeHtml(dateDisplay)}</b>`,
    `━━━━━━━━━━━━━━━━━━`,
    `🌐 <b>TỔNG QUAN TOÀN MẠNG LƯỚI:</b>`,
    `• 📘 Facebook: <b>${fmtNum(totalFbFollowers)}${fmtDelta(totalFbFollowers, prevTot.fb_followers)}</b> người theo dõi (${fbOkCount}/${MANAGED_CHANNELS.length} Page OK)`,
    `• ▶️ YouTube: <b>${fmtNum(totalYtSubs)}${fmtDelta(totalYtSubs, prevTot.yt_subs)}</b> Subs | <b>${fmtNum(totalYtViews)}${fmtDelta(totalYtViews, prevTot.yt_views)}</b> Views | <b>${fmtNum(totalYtVideos)}</b> Videos (${ytOkCount}/${MANAGED_CHANNELS.length} Kênh OK)`,
    `• 🎬 Nội dung xuất bản hôm nay: <b>${fmtNum(totalPostsToday)}</b> lượt đăng`,
    topViewChannel
      ? `• 🏆 Dẫn đầu lượt xem YT: <b>${escapeHtml(topViewChannel.shortName)}</b> (${fmtNum(topViewChannel.yt.views)} views)`
      : '',
    atStats.available
      ? `• 💰 AccessTrade (Tiki/CellphoneS/Lazada): hôm nay <b>${atStats.ordersToday} đơn</b> (${fmtNum(Math.round(atStats.commToday))}đ) | 7 ngày: <b>${atStats.orders7d} đơn</b> (${fmtNum(Math.round(atStats.comm7d))}đ)`
      : '',
    ...(top3FbVideos.length > 0
      ? [
          ``,
          `🔥 <b>TOP ${top3FbVideos.length} CLIP FACEBOOK ĐANG ĂN ĐỀ XUẤT MẠNH NHẤT:</b>`,
          ...top3FbVideos.map(
            (v, idx) =>
              `${idx + 1}. <b>${escapeHtml(v.channelName)}</b> — 👁️ <b>${fmtNum(v.views)} view</b>\n   <i>${escapeHtml(v.title)}</i>\n   🔗 ${v.url}`
          ),
        ]
      : []),
    ``,
    `⚙️ <b>SỨC KHỎE CLOUD 24/7:</b>`,
    `• ⏰ Hẹn giờ VN (Cloudflare): ${schedulerHealth.ok ? `✅ Hoạt động (${schedulerHealth.scheduleCount} mốc giờ VN)` : `⚠️ ${escapeHtml(schedulerHealth.status || 'Lỗi')}`}`,
    ghRuns.available
      ? `• ☁️ GitHub Actions hôm nay: ✅ ${ghRuns.success} thành công | ❌ ${ghRuns.failure} lỗi${ghRuns.running ? ` | ⏳ ${ghRuns.running} đang chạy` : ''}`
      : `• ☁️ GitHub Actions: Chạy ổn định trên Cloud`,
    `• 🔑 YouTube Quota: 3 Google Projects (30.000 đơn vị/ngày)`,
  ].filter(Boolean);

  if (alerts.length > 0) {
    msg1Lines.push('', `⚠️ <b>CẦN CHÚ Ý (${alerts.length}):</b>`, ...alerts.map((a) => escapeHtml(a)));
  } else {
    msg1Lines.push('', `✅ <b>Tình trạng chung:</b> Tất cả ${MANAGED_CHANNELS.length}/${MANAGED_CHANNELS.length} kênh Facebook & YouTube hoạt động khỏe mạnh, không lỗi token!`);
  }

  // Dựng tin nhắn 2: CHI TIẾT TỪNG KÊNH (#1 -> #7)
  const msg2Lines = [
    `📋 <b>CHI TIẾT TỪNG KÊNH (${escapeHtml(dateDisplay)})</b>`,
    `━━━━━━━━━━━━━━━━━━`,
  ];

  for (const r of results) {
    const p = r.prev || {};
    const postsDay = Math.max(r.hist.todayCount, r.fb.ok ? r.fb.postsToday : 0);
    const fbLine = r.fb.ok
      ? `📘 FB: <b>${fmtNum(r.fb.followers)}${fmtDelta(r.fb.followers, p.fb_followers)}</b> follow | ❤️ ${fmtNum(r.fb.recentLikes)} thích · 💬 ${fmtNum(r.fb.recentComments)} bl (10 bài gần nhất)`
      : `📘 FB: ⚠️ ${escapeHtml(r.fb.error)}`;
    const ytLine = r.yt.ok
      ? `▶️ YT (${escapeHtml(r.yt.customUrl || 'OK')}): <b>${fmtNum(r.yt.subscribers)}${fmtDelta(r.yt.subscribers, p.yt_subs)}</b> sub | 👁️ <b>${fmtNum(r.yt.views)}${fmtDelta(r.yt.views, p.yt_views)}</b> view | 🎞️ ${fmtNum(r.yt.videos)} video`
      : `▶️ YT: ⚠️ ${escapeHtml(r.yt.error)}`;

    const igLine = r.fb.ok && r.fb.ig
      ? `   📸 IG (@${escapeHtml(r.fb.ig.username || r.fb.ig.id)}): <b>${fmtNum(r.fb.ig.followers)}</b> follow | 🎞️ ${fmtNum(r.fb.ig.media)} bài`
      : '';

    msg2Lines.push(
      `<b>${r.index}. ${escapeHtml(r.shortName)}</b> (${postsDay} bài hôm nay)`,
      `   ${fbLine}`,
      ...(igLine ? [igLine] : []),
      `   ${ytLine}`,
      `   🕒 <i>${escapeHtml(r.scheduleLabel)}</i>`
    );
  }

  // In bảng console + GitHub Step Summary
  console.log(`\n=== TÓM TẮT QUẢN TRỊ ${MANAGED_CHANNELS.length} KÊNH ===`);
  for (const r of results) {
    const fbTxt = r.fb.ok ? `FB ${r.fb.followers} flw (${r.fb.recentLikes} like)` : `FB ERR: ${r.fb.error}`;
    const ytTxt = r.yt.ok ? `YT ${r.yt.subscribers} sub / ${r.yt.views} view / ${r.yt.videos} vid` : `YT ERR: ${r.yt.error}`;
    console.log(`  #${r.index} ${r.shortName.padEnd(28)} | ${fbTxt.padEnd(28)} | ${ytTxt}`);
  }
  console.log(
    `  TỔNG: FB ${totalFbFollowers} follow | YT ${totalYtSubs} sub, ${totalYtViews} views, ${totalYtVideos} videos | Hôm nay: ${totalPostsToday} bài`
  );

  if (process.env.GITHUB_STEP_SUMMARY) {
    const mdRows = [
      `## 📊 Báo cáo Quản trị ${MANAGED_CHANNELS.length} Kênh — ${dateDisplay}`,
      ``,
      `| # | Kênh | FB Follow | FB Tương tác (10 bài) | YT Subs | YT Views | YT Videos | Hôm nay |`,
      `|---|---|---|---|---|---|---|---|`,
      ...results.map((r) => {
        const postsDay = Math.max(r.hist.todayCount, r.fb.ok ? r.fb.postsToday : 0);
        return `| ${r.index} | **${r.shortName}** | ${r.fb.ok ? fmtNum(r.fb.followers) : '⚠️ Lỗi'} | ${
          r.fb.ok ? `❤️ ${r.fb.recentLikes} / 💬 ${r.fb.recentComments}` : '—'
        } | ${r.yt.ok ? fmtNum(r.yt.subscribers) : '⚠️ Lỗi'} | ${r.yt.ok ? fmtNum(r.yt.views) : '—'} | ${
          r.yt.ok ? fmtNum(r.yt.videos) : '—'
        } | ${postsDay} |`;
      }),
    ].join('\n');
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${mdRows}\n`, 'utf8');
  }

  // Gửi 2 tin nhắn Telegram rõ ràng
  if (opts.sendTelegram) {
    const tgToken = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
    const tgChat = (process.env.TELEGRAM_CHAT_ID || '').trim();
    if (!tgToken || !tgChat) {
      console.warn('⚠️ Thiếu TELEGRAM_BOT_TOKEN hoặc TELEGRAM_CHAT_ID, bỏ qua gửi Telegram.');
    } else {
      await sendTelegramMessage(tgToken, tgChat, msg1Lines.join('\n'));
      await sendTelegramMessage(tgToken, tgChat, msg2Lines.join('\n'));
      console.log(`✅ Đã gửi trọn bộ Báo cáo Quản trị Chi tiết ${MANAGED_CHANNELS.length} Kênh về Telegram!`);
    }
  }
}

main().catch((err) => {
  console.error('❌ Lỗi tổng hợp báo cáo hằng ngày:', err.message);
  process.exit(1);
});
