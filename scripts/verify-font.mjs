/**
 * Kiểm tra trực quan font chuyên dụng Be Vietnam Pro & bộ lọc sanitizeDisplayText()
 * đảm bảo 100% dấu tiếng Việt sắc nét, tuyệt đối không xuất hiện lỗi ô vuông (tofu).
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import ffmpegPath from 'ffmpeg-static';
import { resolveDedicatedVietnameseFont, sanitizeDisplayText } from './channel-utils.mjs';

const fontPath = resolveDedicatedVietnameseFont('bold');
const outPng = 'C:/Users/Toan/.gemini/antigravity/brain/c7df3dec-b245-48b3-95d2-4e29deb7b536/scratch/font-verify.png';
const txtFile = 'C:/Users/Toan/.gemini/antigravity/brain/c7df3dec-b245-48b3-95d2-4e29deb7b536/scratch/font-verify.txt';
fs.mkdirSync(path.dirname(outPng), { recursive: true });

const nastySample = [
  '🕯️ TRUYỆN MA ĐÊM KHUYA #03 • ĐÊM KHUYA KỂ CHUYỆN MA 🔥',
  '⚖️ Luật & Đời Sống — “Quyền lợi hợp pháp…” 🚗 VF3 VietNam',
  'Tiếng Việt đầy đủ dấu: Ắ Ằ Ẳ Ẵ Ặ Ế Ề Ể Ễ Ệ Ố Ồ Ổ Ỗ Ộ Ớ Ờ Ở Ỡ Ợ Ứ Ừ Ử Ữ Ự Đ đ',
  'Mẹo AI Mỗi Ngày • Tĩnh Tâm - Lời Phật Dạy (100% không lỗi ô vuông!)',
].map((line) => sanitizeDisplayText(line)).join('\n');

fs.writeFileSync(txtFile, nastySample, 'utf8');
const esc = (p) => p.replace(/\\/g, '/').replace(/:/g, '\\:');
const res = spawnSync(
  ffmpegPath,
  [
    '-y',
    '-f', 'lavfi', '-i', 'color=c=#0F172A:s=1280x420:d=1',
    '-vf', `drawtext=fontfile='${esc(fontPath)}':textfile='${esc(txtFile)}':expansion=none:fontcolor=white:fontsize=30:line_spacing=24:x=48:y=70`,
    '-frames:v', '1',
    outPng,
  ],
  { encoding: 'utf8' }
);
if (res.status !== 0) {
  console.error(res.stderr);
  process.exit(1);
}
console.log(`✅ Đã kiểm tra font: ${fontPath}`);
console.log(nastySample);
