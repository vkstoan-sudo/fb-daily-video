/**
 * Lõi giọng đọc AI tự nhiên chuẩn phòng thu dùng chung cho toàn bộ 8 kênh:
 *  - Tầng 1 (Chính — 98% người thật, có nhịp thở & cảm xúc diễn xuất riêng từng kênh):
 *    Google Gemini 3.8 Native Audio TTS (gemini-3.8-flash-lite-tts -> gemini-3.8-flash-tts -> gemini-2.5-flash-preview-tts)
 *    chạy trực tiếp bằng GEMINI_API_KEY hiện có.
 *  - Tầng 2a (Dự phòng Microsoft Neural cực ổn định): Python `edge-tts` CLI (không bị đứt stream như Node WebSocket)
 *  - Tầng 2b (Dự phòng Node): `msedge-tts`
 *  - Tầng 3 (Cứu hộ khẩn cấp): Google Translate TTS (chỉ chạy khi cả 3 tầng trên đều gián đoạn)
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import ffmpegPath from 'ffmpeg-static';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';

const FFMPEG_BIN =
  process.env.FFMPEG_BIN ||
  (process.platform === 'linux' && fs.existsSync('/usr/bin/ffmpeg') ? '/usr/bin/ffmpeg' : ffmpegPath);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const GEMINI_TTS_MODELS = [
  process.env.GEMINI_TTS_MODEL,
  'gemini-3.8-flash-lite-tts',
  'gemini-3.8-flash-tts',
  'gemini-2.5-flash-preview-tts',
].filter(Boolean);

// Cấu hình chất giọng + thẻ biểu cảm chuẩn inline [...] của Gemini 3.8 TTS cho từng kênh trong 8 kênh
export const CHANNEL_VOICE_PROFILES = {
  'meo-ai': {
    geminiVoice: 'Puck',
    edgeVoice: 'vi-VN-NamMinhNeural',
    tag: 'energetic, clear, engaging',
  },
  'phat-giao': {
    geminiVoice: 'Enceladus',
    edgeVoice: 'vi-VN-HoaiMyNeural',
    tag: 'calm, serene, gentle, unhurried',
  },
  'luat-doi-song': {
    geminiVoice: 'Orus',
    edgeVoice: 'vi-VN-NamMinhNeural',
    tag: 'authoritative, clear, confident',
  },
  vf3: {
    geminiVoice: 'Fenrir',
    edgeVoice: 'vi-VN-NamMinhNeural',
    tag: 'enthusiastic, friendly, confident',
  },
  'truyen-ma': {
    geminiVoice: 'Charon',
    edgeVoice: 'vi-VN-NamMinhNeural',
    tag: 'deep warm resonant baritone, Vietnamese late-night horror radio storyteller, haunting slow suspense, dramatic hushed pauses',
  },
  'ky-uc-8x': {
    geminiVoice: 'Orus',
    edgeVoice: 'vi-VN-NamMinhNeural',
    tag: 'warm, nostalgic, gentle, heartfelt',
  },
  'ky-uc-8x-radio': {
    geminiVoice: 'Orus',
    edgeVoice: 'vi-VN-NamMinhNeural',
    tag: 'warm, nostalgic, gentle, unhurried, heartfelt',
  },
  'bong-da': {
    geminiVoice: 'Fenrir',
    edgeVoice: 'vi-VN-NamMinhNeural',
    tag: 'excited, dynamic, passionate',
  },
  'am-thuc': {
    geminiVoice: 'Aoede',
    edgeVoice: 'vi-VN-HoaiMyNeural',
    tag: 'warmly, cheerfully, friendly',
  },
  'chong-lua-dao': {
    geminiVoice: 'Orus',
    edgeVoice: 'vi-VN-NamMinhNeural',
    tag: 'serious, investigative, authoritative, clear',
  },
  'tin-viral': {
    geminiVoice: 'Puck',
    edgeVoice: 'vi-VN-NamMinhNeural',
    tag: 'energetic, lively, engaging, crisp',
  },
  'trung-quoc-viral': {
    geminiVoice: 'Puck',
    edgeVoice: 'vi-VN-NamMinhNeural',
    tag: 'expressive, witty, lively, conversational',
  },
  'review-do-hay': {
    geminiVoice: 'Puck',
    edgeVoice: 'vi-VN-NamMinhNeural',
    tag: 'enthusiastic, friendly, trustworthy, crisp',
  },
};

const PACE_TAGS = {
  hook: 'engaging, punchy',
  normal: 'natural, steady storytelling',
  slow: 'hauntingly slow, ominous, cold solemn pause',
  emphatic: 'emphatic, clear',
  calm: 'calm, gentle',
  whisper: 'bone-chilling soft whisper, eerie, close to microphone, hushed dread',
  tense: 'breathless, urgent, creeping terror, racing pulse',
  climax: 'intense chilling shock, sudden dread, dramatic gravity',
  reflective: 'softly, reflective, heartfelt',
};

// Trạng thái theo dõi quota Gemini TTS theo TỪNG MODEL trong cùng 1 phiên chạy
// (khi 1 model hết RPD, chỉ tạm tắt riêng model đó và vẫn dùng tiếp 2 model còn lại!)
const runtimeState = {
  disabledModels: new Set(),
  model429Count: new Map(),
  lastGeminiCallAt: 0,
  pythonCmdChecked: false,
  pythonEdgeCmd: null,
};

function runFfmpeg(args, label) {
  const res = spawnSync(FFMPEG_BIN, args, { encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 });
  if (res.status !== 0) {
    throw new Error(`FFmpeg lỗi (${label}): ${(res.stderr || '').slice(-600)}`);
  }
}

export function cleanSpeechText(text) {
  return String(text || '')
    .replace(/&/g, ' và ')
    .replace(/\bvs\.?\b/gi, ' gặp ')
    .replace(/#(\d+)/g, ' số $1')
    .replace(/[<>{}\[\]_*#`~]/g, ' ')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function detectPythonEdgeCmd() {
  if (runtimeState.pythonCmdChecked) return runtimeState.pythonEdgeCmd;
  runtimeState.pythonCmdChecked = true;
  const candidates = process.platform === 'win32' ? ['python', 'py', 'python3'] : ['python3', 'python'];
  for (const cmd of candidates) {
    try {
      const r = spawnSync(cmd, ['-m', 'edge_tts', '--version'], { encoding: 'utf8', timeout: 6000 });
      if (r.status === 0) {
        runtimeState.pythonEdgeCmd = cmd;
        return cmd;
      }
    } catch {
      // Thử lệnh kế tiếp
    }
  }
  return null;
}

function convertAudioOutput(inFile, outPath, { isPcm24k = false, postFilter = '' } = {}) {
  const isWav = outPath.toLowerCase().endsWith('.wav');
  const baseInput = isPcm24k ? ['-f', 's16le', '-ar', '24000', '-ac', '1', '-i', inFile] : ['-i', inFile];
  const args = ['-y', ...baseInput];
  if (postFilter) args.push('-af', postFilter);
  if (isWav) {
    args.push('-ar', '44100', '-ac', '2', '-c:a', 'pcm_s16le', outPath);
  } else {
    args.push('-ar', '44100', '-ac', '2', '-c:a', 'libmp3lame', '-b:a', '192k', outPath);
  }
  runFfmpeg(args, isPcm24k ? 'pcm-to-audio' : 'audio-normalize');
}

// Cắt sạch xung nhiễu/tiếng rẹt cố định (~175-200ms cuối) của Gemini 3.8 TTS raw PCM 24kHz mono s16le
// đồng thời áp dụng fade-in 12ms và fade-out 50ms để đầu/cuối mỗi câu trong veo, tuyệt đối không có tiếng rẹt/tách!
function cleanGeminiPcmBuffer(pcmBuf) {
  const sampleRate = 24000;
  const totalSamples = Math.floor(pcmBuf.length / 2);
  if (totalSamples < sampleRate * 0.4) return pcmBuf;

  const getRms = (startIdx, count) => {
    const s = Math.max(0, startIdx);
    const e = Math.min(totalSamples, s + count);
    if (e <= s) return 0;
    let sum = 0;
    for (let i = s; i < e; i++) {
      const v = pcmBuf.readInt16LE(i * 2);
      sum += v * v;
    }
    return Math.sqrt(sum / (e - s));
  };

  let cutSample = totalSamples;
  const tail75Rms = getRms(totalSamples - Math.floor(sampleRate * 0.075), Math.floor(sampleRate * 0.075));
  const tail160Rms = getRms(totalSamples - Math.floor(sampleRate * 0.16), Math.floor(sampleRate * 0.16));

  // Phát hiện chữ ký xung rẹt cuối buffer của Gemini 3.8 (RMS cuối nhảy vọt > 3200)
  if (tail75Rms > 3200 || tail160Rms > 3200) {
    // Quét ngược tìm đáy lặng (valley) trong khoảng -160ms..-320ms ngay trước khi xung rẹt bùng lên
    const win = Math.floor(sampleRate * 0.02); // 20ms
    const scanStart = Math.max(0, totalSamples - Math.floor(sampleRate * 0.34));
    const scanEnd = Math.max(scanStart, totalSamples - Math.floor(sampleRate * 0.16));
    let minRms = Infinity;
    let bestPos = totalSamples - Math.floor(sampleRate * 0.2);

    for (let pos = scanStart; pos <= scanEnd; pos += Math.floor(sampleRate * 0.01)) {
      const r = getRms(pos, win);
      if (r < minRms) {
        minRms = r;
        bestPos = pos + Math.floor(win / 2);
      }
    }
    cutSample = Math.max(Math.floor(sampleRate * 0.25), bestPos);
  } else {
    // Nếu không có xung lớn, vẫn cắt bỏ nhẹ 25ms rìa cuối để tránh click kết luồng
    cutSample = Math.max(Math.floor(sampleRate * 0.25), totalSamples - Math.floor(sampleRate * 0.025));
  }

  const out = Buffer.from(pcmBuf.subarray(0, cutSample * 2));
  const outSamples = Math.floor(out.length / 2);

  // Fade-in mượt 12ms & fade-out mượt 50ms (đường cong cosine chống click tuyệt đối)
  const fadeInLen = Math.min(Math.floor(sampleRate * 0.012), Math.floor(outSamples / 4));
  const fadeOutLen = Math.min(Math.floor(sampleRate * 0.05), Math.floor(outSamples / 3));

  for (let i = 0; i < fadeInLen; i++) {
    const gain = 0.5 * (1 - Math.cos((Math.PI * i) / fadeInLen));
    const v = Math.round(out.readInt16LE(i * 2) * gain);
    out.writeInt16LE(Math.max(-32768, Math.min(32767, v)), i * 2);
  }
  for (let i = 0; i < fadeOutLen; i++) {
    const idx = outSamples - fadeOutLen + i;
    const gain = 0.5 * (1 + Math.cos((Math.PI * i) / fadeOutLen));
    const v = Math.round(out.readInt16LE(idx * 2) * gain);
    out.writeInt16LE(Math.max(-32768, Math.min(32767, v)), idx * 2);
  }

  return out;
}

async function tryGeminiNativeTts({ text, channelId, pace, outPath }) {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || process.env.DISABLE_GEMINI_TTS === '1') {
    return null;
  }

  const activeModels = GEMINI_TTS_MODELS.filter((m) => !runtimeState.disabledModels.has(m));
  if (activeModels.length === 0) return null;

  const profile = CHANNEL_VOICE_PROFILES[channelId] || CHANNEL_VOICE_PROFILES['meo-ai'];
  const paceTag = PACE_TAGS[pace] || '';
  const inlineTag = paceTag ? `[${profile.tag}, ${paceTag}]` : `[${profile.tag}]`;

  // Giữ nhịp gọi nhẹ để không đụng giới hạn RPM của Gemini Free Tier
  const elapsed = Date.now() - runtimeState.lastGeminiCallAt;
  if (elapsed < 900) await sleep(900 - elapsed);

  for (const model of activeModels) {
    // Gemini 3.x hỗ trợ chuẩn thẻ biểu cảm nội tuyến [...] mà tuyệt đối không đọc thành tiếng;
    // với model 2.5 cũ gửi nguyên văn văn bản sạch để không bao giờ đọc nhầm chỉ dẫn.
    const payloadText = model.includes('gemini-3') ? `${inlineTag} ${text}` : text;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        runtimeState.lastGeminiCallAt = Date.now();
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
          apiKey
        )}`;
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(45000),
          body: JSON.stringify({
            contents: [{ parts: [{ text: payloadText }] }],
            generationConfig: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: profile.geminiVoice },
                },
              },
            },
          }),
        });

        if (res.status === 429) {
          const hits = (runtimeState.model429Count.get(model) || 0) + 1;
          runtimeState.model429Count.set(model, hits);
          if (attempt === 1) {
            await sleep(2200);
            continue;
          }
          if (hits >= 2) {
            runtimeState.disabledModels.add(model);
            console.warn(`  [TTS/Gemini] Model ${model} tạm hết hạn mức, tự chuyển sang model kế tiếp.`);
          }
          break;
        }

        if (!res.ok) {
          if (attempt === 1 && res.status >= 500) {
            await sleep(1500);
            continue;
          }
          break;
        }

        const data = await res.json();
        const part = data.candidates?.[0]?.content?.parts?.[0]?.inlineData;
        if (!part?.data || part.data.length < 1500) break;

        runtimeState.model429Count.set(model, 0);
        const rawPcm = Buffer.from(part.data, 'base64');
        const cleanedPcm = cleanGeminiPcmBuffer(rawPcm);
        const pcmPath = `${outPath}.gemini.pcm`;
        fs.writeFileSync(pcmPath, cleanedPcm);
        try {
          // Giữ âm sắc tự nhiên nguyên bản của Gemini, chỉ cắt tạp âm cực thấp và tránh rè đỉnh
          convertAudioOutput(pcmPath, outPath, {
            isPcm24k: true,
            postFilter: 'highpass=f=65,alimiter=limit=0.95',
          });
        } finally {
          if (fs.existsSync(pcmPath)) fs.unlinkSync(pcmPath);
        }
        return { engine: `gemini:${model}`, voice: profile.geminiVoice };
      } catch {
        if (attempt === 1) await sleep(1200);
      }
    }
  }
  return null;
}

async function tryPythonEdgeTts({ text, voice, rate, pitch, outPath }) {
  const py = detectPythonEdgeCmd();
  if (!py) return null;
  const tmpMp3 = `${outPath}.pyedge.mp3`;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const args = ['-m', 'edge_tts', '--voice', voice, '--text', text, '--write-media', tmpMp3];
      if (rate && rate !== '+0%') args.push(`--rate=${rate}`);
      if (pitch && pitch !== '+0Hz') args.push(`--pitch=${pitch}`);
      const r = spawnSync(py, args, { encoding: 'utf8', timeout: 30000 });
      if (r.status === 0 && fs.existsSync(tmpMp3) && fs.statSync(tmpMp3).size > 800) {
        convertAudioOutput(tmpMp3, outPath);
        fs.unlinkSync(tmpMp3);
        return { engine: 'python-edge-tts', voice };
      }
    } catch {
      // Thử lại
    } finally {
      if (fs.existsSync(tmpMp3)) {
        try { fs.unlinkSync(tmpMp3); } catch {}
      }
    }
    if (attempt === 1) await sleep(1000);
  }
  return null;
}

async function tryNodeEdgeTts({ text, voice, rate, pitch, outPath }) {
  const tmpMp3 = `${outPath}.nedge.mp3`;
  for (let attempt = 1; attempt <= 3; attempt++) {
    if (attempt > 1) await sleep(attempt * 700);
    try {
      const tts = new MsEdgeTTS();
      await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
      const { audioStream } = tts.toStream(text, { rate: rate || '+0%', pitch: pitch || '+0Hz' });
      await new Promise((resolve, reject) => {
        let settled = false;
        const chunks = [];
        const cleanup = () => {
          try { audioStream.destroy(); } catch {}
          try { tts.close(); } catch {}
        };
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(new Error('Edge TTS timeout'));
        }, 14000);
        audioStream.on('data', (d) => {
          if (!settled) chunks.push(d);
        });
        audioStream.on('end', () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          const buf = Buffer.concat(chunks);
          if (buf.length < 500) {
            cleanup();
            return reject(new Error('Audio quá ngắn'));
          }
          fs.writeFileSync(tmpMp3, buf);
          cleanup();
          resolve();
        });
        audioStream.on('error', (err) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          cleanup();
          reject(err);
        });
      });
      convertAudioOutput(tmpMp3, outPath);
      if (fs.existsSync(tmpMp3)) fs.unlinkSync(tmpMp3);
      return { engine: 'node-edge-tts', voice };
    } catch {
      if (fs.existsSync(tmpMp3)) {
        try { fs.unlinkSync(tmpMp3); } catch {}
      }
    }
  }
  return null;
}

async function googleEmergencyFallback({ text, outPath, rate }) {
  const sentences = text.split(/(?<=[.!?…])\s+/).filter(Boolean);
  const parts = [];
  let cur = '';
  for (const s of sentences) {
    if ((cur + ' ' + s).trim().length <= 170) cur = (cur + ' ' + s).trim();
    else {
      if (cur) parts.push(cur);
      cur = s.slice(0, 170);
    }
  }
  if (cur) parts.push(cur);

  const bufs = [];
  for (const p of parts) {
    const res = await fetch(
      `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=vi&q=${encodeURIComponent(p)}`,
      { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(18000) }
    );
    if (!res.ok) throw new Error(`Google TTS HTTP ${res.status}`);
    bufs.push(Buffer.from(await res.arrayBuffer()));
  }
  const tmpMp3 = `${outPath}.g.mp3`;
  fs.writeFileSync(tmpMp3, Buffer.concat(bufs));
  const pct = parseFloat(String(rate || '+0%').replace('%', '')) || 0;
  const tempo = Math.max(0.88, Math.min(1.18, 1 + pct / 100));
  convertAudioOutput(tmpMp3, outPath, { postFilter: `atempo=${tempo.toFixed(2)}` });
  fs.unlinkSync(tmpMp3);
  return { engine: 'google-emergency', voice: 'vi' };
}

/**
 * Thu âm giọng đọc tiếng Việt tự nhiên chất lượng cao cho bất kỳ kênh nào.
 * Hỗ trợ xuất trực tiếp `.wav` (44.1kHz stereo PCM) hoặc `.mp3` (192kbps).
 */
export async function synthesizeNaturalSpeech({
  text,
  channelId = 'meo-ai',
  pace = 'normal',
  voice = '',
  rate = '+0%',
  pitch = '+0Hz',
  outPath,
}) {
  const clean = cleanSpeechText(text);
  if (!clean) throw new Error('Nội dung đọc TTS đang rỗng.');

  const profile = CHANNEL_VOICE_PROFILES[channelId] || CHANNEL_VOICE_PROFILES['meo-ai'];
  const edgeVoice = voice || profile.edgeVoice;

  // Tầng 1: Gemini 3.8 Native Audio TTS (tự nhiên 98% người thật, diễn xuất theo kênh)
  const gRes = await tryGeminiNativeTts({ text: clean, channelId, pace, outPath });
  if (gRes) return gRes;

  // Tầng 2a: Python edge-tts (Microsoft Neural cực ổn định)
  const pyRes = await tryPythonEdgeTts({ text: clean, voice: edgeVoice, rate, pitch, outPath });
  if (pyRes) return pyRes;

  // Tầng 2b: Node msedge-tts
  const nRes = await tryNodeEdgeTts({ text: clean, voice: edgeVoice, rate, pitch, outPath });
  if (nRes) return nRes;

  // Tầng 3: Cứu hộ khẩn cấp
  return await googleEmergencyFallback({ text: clean, outPath, rate });
}
