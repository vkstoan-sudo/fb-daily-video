/**
 * Dựng video Trung Quốc Viral -> Vietsub + Lồng tiếng Việt chuẩn 9:16 Reels/Shorts (1080x1920):
 *  - Thu âm lồng tiếng từng phân đoạn (Gemini 3.8 TTS giọng Puck duyên dáng / Python edge-tts)
 *  - Tự động khớp thời gian chính xác theo video gốc (tăng tốc nhẹ atempo tối đa 1.28x nếu câu dịch hơi dài,
 *    đảm bảo lời lồng tiếng KHÔNG BAO GIỜ chồng đè nhau hay lệch hành động!)
 *  - Hạ nhẹ tiếng gốc Trung Quốc còn 8% (giữ tiếng cười/âm thanh môi trường) + trộn nhạc nền CC0 sạch bản quyền
 *  - Tự nhận diện video gốc Ngang (16:9 -> đặt sắc nét giữa khung 9:16 kèm nền mờ sang trọng + tiêu đề trên + Vietsub dưới)
 *    hoặc Dọc (9:16 -> tràn viền sắc nét + dải che phụ đề chữ Trung cũ + Vietsub nhảy cụm CapCut nổi bật!)
 *
 * Cách dùng:
 *  node scripts/render-cn-dub.mjs --channel trung-quoc-viral --date 2026-12-27 --slot evening
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import dotenv from 'dotenv';
import ffmpegPath from 'ffmpeg-static';
import {
  ROOT_DIR,
  getTodayVN,
  getDefaultSlotVN,
  loadChannelConfig,
  resolveRunKey,
  resolveDedicatedVietnameseFont,
  sanitizeDisplayText,
} from './channel-utils.mjs';
import { synthesizeNaturalSpeech } from './tts-engine.mjs';
import { buildSyncedCaptionFilters } from './caption-utils.mjs';
import { buildFollowCtaFilters } from './follow-cta-utils.mjs';

dotenv.config({ path: path.join(ROOT_DIR, '.env') });

const FFMPEG_BIN =
  process.env.FFMPEG_BIN ||
  (process.platform === 'linux' && fs.existsSync('/usr/bin/ffmpeg') ? '/usr/bin/ffmpeg' : ffmpegPath);

function parseArgs(argv) {
  const opts = { channel: 'trung-quoc-viral', date: getTodayVN(), slot: getDefaultSlotVN() };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--channel' && argv[i + 1]) opts.channel = argv[++i];
    else if (argv[i] === '--date' && argv[i + 1]) opts.date = argv[++i];
    else if (argv[i] === '--slot' && argv[i + 1]) opts.slot = argv[++i];
  }
  return opts;
}

function runFfmpeg(args, label) {
  const res = spawnSync(FFMPEG_BIN, args, { encoding: 'utf8', maxBuffer: 60 * 1024 * 1024 });
  if (res.status !== 0) throw new Error(`FFmpeg lỗi (${label}): ${(res.stderr || '').slice(-1000)}`);
}

function getAudioDurationSec(filePath) {
  const res = spawnSync(FFMPEG_BIN, ['-i', filePath], { encoding: 'utf8' });
  const m = (res.stderr || '').match(/Duration:\s*(\d+):(\d+):(\d+\.\d+)/);
  if (!m) return 2;
  return parseInt(m[1], 10) * 3600 + parseInt(m[2], 10) * 60 + parseFloat(m[3]);
}

function esc(p) {
  return String(p || '').replace(/\\/g, '/').replace(/:/g, '\\:');
}

function wrapLines(text, maxChars, maxLines) {
  const words = sanitizeDisplayText(text).replace(/\s+/g, ' ').trim().split(/\s+/).filter(Boolean);
  const lines = [];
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
  return lines.slice(0, maxLines).join('\n');
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const cfg = loadChannelConfig(opts.channel);
  const runKey = resolveRunKey(opts.channel, opts.date, opts.slot);
  const dayDir = path.join(ROOT_DIR, 'output', runKey);
  const dubPath = path.join(dayDir, 'dub.json');
  const sourcePath = path.join(dayDir, 'source.mp4');
  if (!fs.existsSync(dubPath) || !fs.existsSync(sourcePath)) {
    throw new Error(`Thiếu dub.json hoặc source.mp4 trong ${dayDir}`);
  }

  const dub = JSON.parse(fs.readFileSync(dubPath, 'utf8'));
  const workDir = path.join(dayDir, 'dub-work');
  fs.mkdirSync(workDir, { recursive: true });

  const extraFont = resolveDedicatedVietnameseFont('extrabold');
  const boldFont = resolveDedicatedVietnameseFont('bold');
  const voice = cfg.voice || 'vi-VN-NamMinhNeural';
  const rate = cfg.speech_rate || '+10%';
  const bgmFile = path.join(ROOT_DIR, cfg.bgm_file || 'assets/bgm-ambient.mp3');
  const bgmVol = Number(cfg.bgm_volume ?? 0.10);

  const videoDur = Number(dub.effective_duration || dub.source?.video_meta?.duration || 30);
  const isPortrait = Boolean(dub.source?.video_meta?.isPortrait);
  const segments = Array.isArray(dub.segments) ? dub.segments : [];

  console.log(`🎙️ [1/3] Đang thu âm lồng tiếng Việt khớp thời gian cho ${segments.length} phân đoạn...`);

  const fittedSegs = [];
  let prevEndSec = 0;

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const nextStart = i < segments.length - 1 ? segments[i + 1].start_sec : videoDur;
    const rawWav = path.join(workDir, `seg-raw-${i}.wav`);

    const ttsRes = await synthesizeNaturalSpeech({
      text: seg.vi_dub,
      channelId: opts.channel,
      pace: seg.pace || (i === 0 ? 'hook' : 'normal'),
      voice,
      rate,
      pitch: '+0Hz',
      outPath: rawWav,
    });

    const rawDur = getAudioDurationSec(rawWav);
    const startSec = Math.max(prevEndSec + 0.05, Number(seg.start_sec) || 0);
    // Khoảng trống tối đa cho đoạn này trước khi sang đoạn tiếp theo (hoặc hết clip)
    const maxSlot = Math.max(1.2, Math.min(videoDur - startSec, Math.max(seg.end_sec, nextStart - 0.08) - startSec));

    let finalWav = rawWav;
    let finalDur = rawDur;

    // Nếu giọng đọc dịch hơi dài hơn khung hình, tự đẩy nhẹ tốc độ đọc (tối đa 1.30x vẫn cực tự nhiên!)
    if (rawDur > maxSlot && maxSlot > 0.8) {
      const tempo = Math.min(1.30, Math.max(1.03, rawDur / maxSlot));
      const spedWav = path.join(workDir, `seg-fit-${i}.wav`);
      runFfmpeg(
        [
          '-y', '-i', rawWav,
          '-af', `atempo=${tempo.toFixed(3)},alimiter=limit=0.95`,
          '-ar', '44100', '-ac', '2', '-c:a', 'pcm_s16le',
          spedWav,
        ],
        `fit-seg-${i}`
      );
      finalWav = spedWav;
      finalDur = getAudioDurationSec(spedWav);
    }

    const actualEnd = Math.min(videoDur, startSec + finalDur);
    prevEndSec = actualEnd;
    fittedSegs.push({
      ...seg,
      wavPath: finalWav,
      actualStart: startSec,
      actualDur: finalDur,
      actualEnd,
    });
    console.log(
      `   [${i + 1}/${segments.length}] ${startSec.toFixed(1)}s -> ${actualEnd.toFixed(1)}s (${ttsRes.engine}/${ttsRes.voice}): "${seg.vi_sub.slice(0, 48)}"`
    );
  }

  // Tổng thời lượng video cuối cùng (giữ nguyên videoDur hoặc nới thêm tối đa 1.5s nếu câu chốt hơi dài)
  const finalDur = Math.min(64, Math.max(videoDur, prevEndSec + 0.35));

  // Bước 2: Trộn track âm thanh tổng (Giọng lồng tiếng Việt 100% + tiếng gốc Trung Quốc hạ 8% + nhạc CC0 sạch bản quyền)
  console.log(`🎧 [2/3] Đang trộn lồng tiếng Việt chuẩn phòng thu + nhạc nền sạch bản quyền CC0...`);
  const dubTrackWav = path.join(workDir, 'dub-track.wav');
  const dubInputs = [];
  const dubFilters = [];
  const dubLabels = [];

  // Tạo nền im lặng độ dài finalDur để neo chuẩn mọi câu lồng tiếng
  dubInputs.push('-f', 'lavfi', '-i', `anullsrc=r=44100:cl=stereo:d=${finalDur.toFixed(2)}`);
  dubLabels.push('[0:a]');

  fittedSegs.forEach((s, idx) => {
    const inIdx = idx + 1;
    const delayMs = Math.max(0, Math.round(s.actualStart * 1000));
    dubInputs.push('-i', s.wavPath);
    dubFilters.push(
      `[${inIdx}:a]aresample=44100,aformat=channel_layouts=stereo,adelay=${delayMs}|${delayMs}[d${idx}]`
    );
    dubLabels.push(`[d${idx}]`);
  });

  dubFilters.push(
    `${dubLabels.join('')}amix=inputs=${dubLabels.length}:duration=first:normalize=0,` +
      `highpass=f=68,lowpass=f=12000,equalizer=f=160:t=q:w=1.2:g=1.3,equalizer=f=3000:t=q:w=1.2:g=1.0,alimiter=limit=0.95,volume=1.12[dubout]`
  );

  runFfmpeg(
    [
      '-y', ...dubInputs,
      '-filter_complex', dubFilters.join(';'),
      '-map', '[dubout]', '-t', finalDur.toFixed(2),
      '-ar', '44100', '-ac', '2', '-c:a', 'pcm_s16le',
      dubTrackWav,
    ],
    'build-dub-track'
  );

  // Bước 3: Dựng khung hình 9:16 (1080x1920) + Vietsub nhảy từng cụm CapCut + Tiêu đề Hook + Thanh tiến độ
  console.log(`🎬 [3/3] Đang xuất video Vietsub + Lồng tiếng 1080x1920 (${isPortrait ? 'Nguồn Dọc 9:16' : 'Nguồn Ngang 16:9'})...`);

  const writeTxt = (k, v) => {
    const p = path.join(workDir, `${k}.txt`);
    fs.writeFileSync(p, sanitizeDisplayText(v), 'utf8');
    return p;
  };

  const badgeText = cfg.badge_text || 'TRẠM VIETSUB 24/7 | LỒNG TIẾNG';
  const badgeBg = cfg.badge_bg && String(cfg.badge_bg).startsWith('#') ? cfg.badge_bg : '#DC2626';
  const creditText = cfg.cta_bar_text
    ? cfg.cta_bar_text
    : `Nguồn: Bilibili (${dub.source?.bvid || 'CN'}) | THÍCH & BÌNH LUẬN NGAY!`;

  const badgeFile = writeTxt('badge', badgeText);
  const hookFile = writeTxt('hook', wrapLines(dub.top_banner || dub.vi_title, 20, 2));
  const creditFile = writeTxt('credit', creditText);

  // Tạo chuỗi Vietsub nhảy từng cụm từ chuẩn CapCut cho toàn bộ thời lượng video
  const subY = isPortrait ? '1325' : '1215';
  const allCapFilters = [];
  for (let i = 0; i < fittedSegs.length; i++) {
    const s = fittedSegs[i];
    const segCaps = buildSyncedCaptionFilters({
      narration: s.vi_sub || s.vi_dub,
      fallbackSubtitle: s.vi_sub,
      speechStartSec: s.actualStart,
      speechDurationSec: Math.max(0.6, s.actualDur),
      totalClipSec: s.actualEnd,
      fontPath: extraFont,
      workDir,
      prefix: `cn-s${i}`,
      yExpr: subY,
      fontSize: isPortrait ? 54 : 54,
      highlightColor: '#FACC15',
      baseColor: '#FFFFFF',
      boxColor: isPortrait ? 'black@0.0' : '#020617@0.88',
      maxWordsPerChunk: 5,
      maxCharsPerLine: 20,
    });
    // buildSyncedCaptionFilters gán cụm đầu từ 0 -> đổi lại đúng mốc actualStart của phân đoạn này!
    for (const f of segCaps) {
      allCapFilters.push(f.replace(`enable='between(t,0.000,`, `enable='between(t,${s.actualStart.toFixed(3)},`));
    }
  }

  const hasOrigAudio = Boolean(dub.source?.video_meta?.hasAudio);
  const hasBgm = fs.existsSync(bgmFile);

  const finalInputs = ['-i', sourcePath, '-i', dubTrackWav];
  let bgmInputIdx = -1;
  if (hasBgm) {
    finalInputs.push('-stream_loop', '-1', '-i', bgmFile);
    bgmInputIdx = 2;
  }

  // Bảng nút đỏ nhấp nháy kêu gọi bấm Theo dõi / Đăng ký nổi bật ở 4 giây cuối video!
  const followCtaFilters = buildFollowCtaFilters({
    workDir,
    prefix: 'cn-fcta',
    fontPath: extraFont,
    totalDurationSec: finalDur,
    showLastSec: 4.0,
    isLandscape: false,
    headline: 'BẤM THEO DÕI / ĐĂNG KÝ NGAY!',
    subline:
      opts.channel === 'review-do-hay'
        ? 'SĂN ĐỒ TIỆN ÍCH GIÁ HỜI MỖI NGÀY'
        : 'ĐÓN XEM CLIP HOT VIETSUB MỖI NGÀY',
  });

  // Video filter graph: giữ sắc nét tối đa cho cả video gốc Ngang và Dọc
  const vFilters = [];
  if (isPortrait) {
    // Video dọc: phủ đầy 1080x1920 + thanh rạp hát che sạch phụ đề chữ Trung cũ + tiêu đề Hook 4s phía trên + CTA Follow 4s cuối
    vFilters.push(
      `[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1,tpad=stop_mode=clone:stop_duration=2,` +
        `drawbox=x=0:y=0:w=1080:h=240:color=#020617@0.48:t=fill,` +
        `drawbox=x=32:y=1265:w=1016:h=265:color=#020617@0.90:t=fill,` +
        `drawbox=x=32:y=1265:w=1016:h=5:color=#F59E0B@0.92:t=fill,` +
        `drawbox=x=0:y=0:w=iw:h=14:color=white@0.25:t=fill,` +
        `drawbox=x=0:y=0:w='iw*min(1,t/${finalDur.toFixed(3)})':h=14:color=#F59E0B@0.98:t=fill,` +
        `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(badgeFile)}':expansion=none:fontcolor=white:fontsize=34:x=(w-text_w)/2:y=140:box=1:boxcolor=${badgeBg}@0.95:boxborderw=18,` +
        `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(hookFile)}':expansion=none:fontcolor=#FEF08A:fontsize=50:line_spacing=12:x=(w-text_w)/2:y=245:box=1:boxcolor=#0F172A@0.88:boxborderw=20:borderw=4:bordercolor=black:enable='between(t,0,4.0)',` +
        `drawtext=fontfile='${esc(boldFont)}':textfile='${esc(creditFile)}':expansion=none:fontcolor=#FDE68A:fontsize=25:x=(w-text_w)/2:y=1565:box=1:boxcolor=#0F172A@0.86:boxborderw=12,` +
        `${allCapFilters.join(',')},${followCtaFilters.join(',')}[vout]`
    );
  } else {
    // Video ngang 16:9: nền mờ tối từ chính video + khung video gốc 1080x610 sắc nét ở giữa (không mất mặt nhân vật!)
    // + tiêu đề lớn đỏ/vàng phía trên + Vietsub CapCut khổng lồ ngay dưới khung hình + CTA Follow 4s cuối!
    vFilters.push(
      `[0:v]tpad=stop_mode=clone:stop_duration=2,split=2[bgraw][fgraw]`,
      `[bgraw]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=18:3,eq=brightness=-0.28:contrast=1.08[vbg]`,
      `[fgraw]scale=1080:610:force_original_aspect_ratio=decrease:flags=lanczos,unsharp=5:5:0.35:3:3:0.0[vfg]`,
      `[vbg][vfg]overlay=x=(W-w)/2:y=520+(610-h)/2[vcomp]`,
      `[vcomp]` +
        `drawbox=x=0:y=516:w=1080:h=6:color=#F59E0B:t=fill,` +
        `drawbox=x=0:y=1130:w=1080:h=6:color=#F59E0B:t=fill,` +
        `drawbox=x=0:y=0:w=iw:h=14:color=white@0.25:t=fill,` +
        `drawbox=x=0:y=0:w='iw*min(1,t/${finalDur.toFixed(3)})':h=14:color=#F59E0B@0.98:t=fill,` +
        `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(badgeFile)}':expansion=none:fontcolor=white:fontsize=34:x=(w-text_w)/2:y=155:box=1:boxcolor=${badgeBg}@0.95:boxborderw=18,` +
        `drawtext=fontfile='${esc(extraFont)}':textfile='${esc(hookFile)}':expansion=none:fontcolor=#FEF08A:fontsize=54:line_spacing=14:x=(w-text_w)/2:y=275:borderw=4:bordercolor=black:shadowcolor=black@0.85:shadowx=3:shadowy=3:enable='lt(t,${Math.max(4, finalDur - 4.1).toFixed(2)})',` +
        `drawtext=fontfile='${esc(boldFont)}':textfile='${esc(creditFile)}':expansion=none:fontcolor=#FDE68A:fontsize=25:x=(w-text_w)/2:y=1555:box=1:boxcolor=#0F172A@0.85:boxborderw=14,` +
        `${allCapFilters.join(',')},${followCtaFilters.join(',')}[vout]`
    );
  }

  // Audio mix: Lồng tiếng Việt (chính) + tiếng gốc 8% (giữ không khí) + nhạc nền CC0 auto-ducking (sạch bản quyền)
  const aFilters = [];
  const mixInputs = ['[vmain]'];
  aFilters.push(`[1:a]asplit=2[vmain][vsc]`);
  if (hasOrigAudio) {
    aFilters.push(`[0:a]aresample=44100,aformat=channel_layouts=stereo,highpass=f=250,volume=0.08[orig]`);
    mixInputs.push('[orig]');
  }
  if (bgmInputIdx >= 0) {
    aFilters.push(
      `[${bgmInputIdx}:a]aresample=44100,aformat=channel_layouts=stereo,volume=${bgmVol}[bgmraw]`,
      `[bgmraw][vsc]sidechaincompress=threshold=0.03:ratio=4:attack=25:release=350[bgm]`
    );
    mixInputs.push('[bgm]');
  }
  aFilters.push(
    `${mixInputs.join('')}amix=inputs=${mixInputs.length}:duration=first:dropout_transition=2:normalize=0,alimiter=limit=0.95[aout]`
  );

  const outMp4 = path.join(dayDir, 'reel.mp4');
  runFfmpeg(
    [
      '-y', ...finalInputs,
      '-filter_complex', [...vFilters, ...aFilters].join(';'),
      '-map', '[vout]', '-map', '[aout]',
      '-t', finalDur.toFixed(2),
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22', '-pix_fmt', 'yuv420p', '-r', '30',
      '-c:a', 'aac', '-b:a', '160k', '-ar', '44100', '-ac', '2',
      '-movflags', '+faststart',
      outMp4,
    ],
    'render-cn-dub-final'
  );

  fs.rmSync(workDir, { recursive: true, force: true });
  const mb = (fs.statSync(outMp4).size / (1024 * 1024)).toFixed(2);
  console.log(`✅ Dựng xong Video Trung Quốc Vietsub + Lồng tiếng: ${outMp4} (${finalDur.toFixed(1)}s, ${mb} MB)!`);
}

main().catch((err) => {
  console.error('❌ Lỗi dựng video Vietsub/Lồng tiếng Trung Quốc:', err.message);
  process.exit(1);
});
