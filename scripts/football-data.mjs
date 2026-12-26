/**
 * Bộ thu thập dữ liệu bóng đá THỜI GIAN THỰC từ ESPN Public Sports API (miễn phí 100%, không cần API key):
 *  - Quét lịch thi đấu thật hôm nay + 36 giờ tới (giờ Việt Nam UTC+7) trên các giải hàng đầu:
 *    Ngoại Hạng Anh, UEFA Champions League, La Liga, Serie A, Bundesliga, Europa League, Ligue 1, AFF/AFC
 *  - Chấm điểm độ nóng để tự động chọn Trận Cầu Tâm Điểm & Top 4 trận đinh đáng xem nhất
 *  - Lấy dữ liệu chuyên sâu từng trận (summary): BXH thực tế, 5 trận gần nhất (đối thủ & tỷ số),
 *    chân sút chủ lực (kèm ảnh chân dung thật), sân vận động, màu áo thật và LOGO CLB CHÍNH CHỦ 500x500 PNG!
 */

import fs from 'node:fs';
import path from 'node:path';

export const LEAGUES = [
  { slug: 'uefa.champions', nameVi: 'UEFA Champions League (C1)', priority: 100 },
  { slug: 'eng.1', nameVi: 'Ngoại Hạng Anh', priority: 95 },
  { slug: 'esp.1', nameVi: 'La Liga', priority: 88 },
  { slug: 'ita.1', nameVi: 'Serie A', priority: 84 },
  { slug: 'ger.1', nameVi: 'Bundesliga', priority: 82 },
  { slug: 'uefa.europa', nameVi: 'UEFA Europa League (C2)', priority: 78 },
  { slug: 'fra.1', nameVi: 'Ligue 1', priority: 72 },
  { slug: 'aff.championship', nameVi: 'ASEAN Championship', priority: 92 },
  { slug: 'fifa.worldq.afc', nameVi: 'Vòng loại World Cup Châu Á', priority: 94 },
];

const BIG_CLUB_KEYWORDS = [
  'manchester', 'liverpool', 'arsenal', 'chelsea', 'tottenham', 'aston villa', 'newcastle',
  'real madrid', 'barcelona', 'atletico', 'bayern', 'dortmund', 'leverkusen',
  'inter', 'milan', 'juventus', 'napoli', 'roma', 'atalanta',
  'paris saint-germain', 'psg', 'marseille', 'vietnam', 'thailand', 'indonesia', 'japan', 'korea',
];

function formatDateYMD(dateObj) {
  const y = dateObj.getUTCFullYear();
  const m = String(dateObj.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getUTCDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

export function formatKickoffVN(isoDate) {
  const dt = new Date(isoDate);
  const timeStr = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(dt);
  const dayStr = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
  }).format(dt);
  return { timeStr, dayStr, label: `${timeStr} (${dayStr})` };
}

function normalizeHex(raw, fallback) {
  const clean = String(raw || '').replace(/[^0-9a-fA-F]/g, '');
  if (clean.length === 6) {
    // Tránh màu quá trắng làm chìm chữ trắng trên nền
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (r > 215 && g > 215 && b > 215) return fallback;
    return `#${clean}`;
  }
  return fallback;
}

function scoreFixturePrestige(leaguePriority, homeName, awayName) {
  let score = leaguePriority;
  const hLow = homeName.toLowerCase();
  const aLow = awayName.toLowerCase();
  let bigCount = 0;
  for (const kw of BIG_CLUB_KEYWORDS) {
    if (hLow.includes(kw)) bigCount++;
    if (aLow.includes(kw)) bigCount++;
  }
  score += bigCount * 18;
  return score;
}

export async function fetchUpcomingMatches({ daysAhead = 3 } = {}) {
  const now = new Date();
  const minMs = now.getTime() - 2 * 3600 * 1000; // gồm cả trận sắp/đang đá
  const maxMs = now.getTime() + daysAhead * 24 * 3600 * 1000;

  // ESPN Soccer API trả lỗi 400 với chuỗi khoảng ngày (YYYYMMDD-YYYYMMDD) trên nhiều giải,
  // nên ta gọi theo từng ngày đơn lẻ (YYYYMMDD) + fallback endpoint mặc định của giải.
  const dateParams = [];
  for (let d = 0; d <= Math.min(daysAhead, 6); d++) {
    dateParams.push(formatDateYMD(new Date(now.getTime() + d * 24 * 3600 * 1000)));
  }

  const allMatches = [];
  const seenIds = new Set();

  const ingestEvents = (league, events) => {
    for (const ev of events || []) {
      if (!ev?.id || seenIds.has(ev.id)) continue;
      const comp = ev.competitions?.[0];
      if (!comp || !Array.isArray(comp.competitors) || comp.competitors.length < 2) continue;
      const statusState = ev.status?.type?.state || '';
      // Ưu tiên trận chưa đá hoặc đang đá (pre / in)
      if (statusState === 'post') continue;

      const matchDateMs = new Date(ev.date).getTime();
      if (Number.isNaN(matchDateMs) || matchDateMs < minMs || matchDateMs > maxMs) continue;

      seenIds.add(ev.id);
      const home = comp.competitors.find((c) => c.homeAway === 'home') || comp.competitors[0];
      const away = comp.competitors.find((c) => c.homeAway === 'away') || comp.competitors[1];
      const homeName = home.team?.displayName || home.team?.name || 'Home';
      const awayName = away.team?.displayName || away.team?.name || 'Away';
      const kickoff = formatKickoffVN(ev.date);

      const isWithin36h = matchDateMs <= now.getTime() + 36 * 3600 * 1000;
      const prestige = scoreFixturePrestige(league.priority, homeName, awayName) + (isWithin36h ? 25 : 0);

      allMatches.push({
        eventId: ev.id,
        leagueSlug: league.slug,
        leagueNameVi: league.nameVi,
        dateIso: ev.date,
        kickoffTimeVN: kickoff.timeStr,
        kickoffDayVN: kickoff.dayStr,
        kickoffLabelVN: kickoff.label,
        venue: comp.venue?.fullName || '',
        prestige,
        home: {
          id: home.team?.id || '',
          name: homeName,
          shortName: home.team?.shortDisplayName || homeName,
          abbr: home.team?.abbreviation || homeName.slice(0, 3).toUpperCase(),
          logo: home.team?.logo || '',
          color: normalizeHex(home.team?.color, '#1E3A8A'),
          form: home.form || '',
          record: home.records?.[0]?.summary || '',
        },
        away: {
          id: away.team?.id || '',
          name: awayName,
          shortName: away.team?.shortDisplayName || awayName,
          abbr: away.team?.abbreviation || awayName.slice(0, 3).toUpperCase(),
          logo: away.team?.logo || '',
          color: normalizeHex(away.team?.color, '#991B1B'),
          form: away.form || '',
          record: away.records?.[0]?.summary || '',
        },
      });
    }
  };

  await Promise.all(
    LEAGUES.map(async (league) => {
      const urls = [
        `https://site.api.espn.com/apis/site/v2/sports/soccer/${league.slug}/scoreboard`,
        ...dateParams.map(
          (ymd) => `https://site.api.espn.com/apis/site/v2/sports/soccer/${league.slug}/scoreboard?dates=${ymd}`
        ),
      ];
      for (const url of urls) {
        try {
          const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
          if (!res.ok) continue;
          const data = await res.json();
          ingestEvents(league, data.events);
        } catch {
          // Bỏ qua nếu giải không có lịch ngày đó hoặc timeout
        }
      }
    })
  );

  // Sắp xếp theo độ nóng + thời gian sớm nhất
  allMatches.sort((a, b) => b.prestige - a.prestige || new Date(a.dateIso) - new Date(b.dateIso));
  return allMatches;
}

// Lấy thông số chuyên sâu của 1 trận (BXH, 5 trận gần nhất, cầu thủ chủ lực + ảnh chân dung)
export async function enrichMatchSummary(match) {
  const enriched = { ...match, standingsInfo: {}, lastFive: { home: [], away: [] }, keyPlayers: { home: [], away: [] } };
  try {
    const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/${match.leagueSlug}/summary?event=${encodeURIComponent(match.eventId)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) return enriched;
    const data = await res.json();

    // 1. Bảng xếp hạng (Standings)
    const groups = data.standings?.groups || [];
    for (const g of groups) {
      const entries = g.standings?.entries || [];
      for (const e of entries) {
        const tid = String(e.team?.id || '');
        const statsMap = {};
        for (const st of e.stats || []) {
          statsMap[st.name || st.abbreviation] = st.displayValue ?? st.value;
        }
        if (tid === String(match.home.id)) {
          enriched.standingsInfo.home = {
            rank: statsMap.rank || '',
            points: statsMap.points || '',
            played: statsMap.gamesPlayed || '',
            goalDiff: statsMap.pointDifferential || '',
            goalsFor: statsMap.pointsFor || '',
            goalsAgainst: statsMap.pointsAgainst || '',
          };
        } else if (tid === String(match.away.id)) {
          enriched.standingsInfo.away = {
            rank: statsMap.rank || '',
            points: statsMap.points || '',
            played: statsMap.gamesPlayed || '',
            goalDiff: statsMap.pointDifferential || '',
            goalsFor: statsMap.pointsFor || '',
            goalsAgainst: statsMap.pointsAgainst || '',
          };
        }
      }
    }

    // 2. 5 trận gần nhất chi tiết
    for (const teamBlock of data.lastFiveGames || []) {
      const tid = String(teamBlock.team?.id || '');
      const side = tid === String(match.home.id) ? 'home' : tid === String(match.away.id) ? 'away' : null;
      if (!side) continue;
      enriched.lastFive[side] = (teamBlock.events || []).slice(0, 5).map((ev) => ({
        opponent: ev.opponent?.displayName || ev.opponent?.abbreviation || '',
        score: ev.score || '',
        result: ev.gameResult || '',
        atVs: ev.atVs || '',
      }));
    }

    // 3. Cầu thủ nổi bật (Top scorers / assisters kèm ảnh chân dung thật từ ESPN)
    for (const leaderTeam of data.leaders || []) {
      const tid = String(leaderTeam.team?.id || '');
      const side = tid === String(match.home.id) ? 'home' : tid === String(match.away.id) ? 'away' : null;
      if (!side) continue;
      for (const cat of leaderTeam.leaders || []) {
        const top = cat.leaders?.[0];
        if (!top?.athlete?.displayName) continue;
        enriched.keyPlayers[side].push({
          category: cat.shortDisplayName || cat.displayName || 'Stats',
          name: top.athlete.displayName,
          value: top.displayValue || String(top.value || ''),
          headshot: top.athlete.headshot?.href || '',
        });
      }
    }
  } catch {
    // Giữ nguyên dữ liệu cơ bản nếu summary lỗi
  }
  return enriched;
}

// Tải file ảnh PNG/JPG thật (Logo CLB chính chủ / ảnh cầu thủ / ảnh SVĐ)
export async function downloadAsset(url, destPath) {
  if (!url) return '';
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; FootballBot/1.0)' },
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) return '';
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 1000) return '';
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.writeFileSync(destPath, buf);
    return destPath;
  } catch {
    return '';
  }
}

// Tìm ảnh thật của Sân vận động hoặc CLB trên Openverse + Wikimedia Commons làm nền chân thực
export async function fetchStadiumPhoto(venueName, homeTeamName, destPath) {
  const ua = 'Mozilla/5.0 (compatible; FootballBroadcastBot/1.0; +https://github.com/vkstoan-sudo)';
  const queries = [venueName, `${homeTeamName} stadium`, 'football stadium night lights'].filter(Boolean);

  // Tầng 1: Openverse API (nhanh, không bị 403, ảnh sân vận động thật chất lượng cao)
  for (const q of queries) {
    try {
      const ovUrl = `https://api.openverse.org/v1/images/?q=${encodeURIComponent(q)}&page_size=8`;
      const res = await fetch(ovUrl, { headers: { 'User-Agent': ua }, signal: AbortSignal.timeout(14000) });
      if (!res.ok) continue;
      const data = await res.json();
      for (const it of data.results || []) {
        if ((it.width || 0) < 800 || (it.height || 0) < 450) continue;
        const saved = await downloadAsset(it.thumbnail || it.url, destPath);
        if (saved) return saved;
      }
    } catch {}
  }

  // Tầng 2: Wikimedia Commons
  for (const q of queries) {
    try {
      const apiUrl =
        `https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*` +
        `&generator=search&gsrnamespace=6&gsrlimit=8&gsrsearch=${encodeURIComponent(q)}` +
        `&prop=imageinfo&iiprop=url|mime|size&iiurlwidth=1280`;
      const res = await fetch(apiUrl, {
        headers: { 'User-Agent': ua },
        signal: AbortSignal.timeout(18000),
      });
      if (!res.ok) continue;
      const data = await res.json();
      const pages = Object.values(data.query?.pages || {});
      for (const p of pages) {
        const info = p.imageinfo?.[0];
        if (!info) continue;
        const mime = info.mime || '';
        if (!mime.startsWith('image/jpeg') && !mime.startsWith('image/png')) continue;
        if ((info.width || 0) < 800 || (info.height || 0) < 450) continue;
        const saved = await downloadAsset(info.thumburl || info.url, destPath);
        if (saved) return saved;
      }
    } catch {
      // Thử truy vấn tiếp theo
    }
  }
  return '';
}
