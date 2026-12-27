/**
 * Lõi tạo bảng nút đỏ "BẤM THEO DÕI / ĐĂNG KÝ KÊNH NGAY!" nổi bật ở 3.6 giây cuối video
 * (dùng chung cho cả 12 kênh Reels 9:16, Shorts 9:16 và Video dài 16:9):
 *  - Đặt ở vùng an toàn phía trên giữa (y=310..446 trên 9:16), hoàn toàn không che mặt chính giữa,
 *    không đè phụ đề CapCut phía dưới, không đè nút Thích/Bình luận bên phải Reels/Shorts.
 *  - Hiệu ứng nhấp nháy viền Vàng-Trắng nhịp 2Hz tự nhiên kéo ánh mắt ngay lúc giọng đọc kêu gọi Follow!
 *  - Dùng 100% font Be Vietnam Pro ExtraBold + sanitizeDisplayText() + expansion=none (0% lỗi ô vuông).
 */

import fs from 'node:fs';
import path from 'node:path';
import { sanitizeDisplayText } from './channel-utils.mjs';

function esc(p) {
  return String(p || '').replace(/\\/g, '/').replace(/:/g, '\\:');
}

export function buildFollowCtaFilters({
  workDir,
  prefix = 'fcta',
  fontPath,
  totalDurationSec,
  showLastSec = 3.6,
  isLandscape = false,
  headline = 'BẤM THEO DÕI / ĐĂNG KÝ NGAY!',
  subline = 'ĐÓN XEM TẬP MỚI MỖI NGÀY',
}) {
  const dur = Math.max(1, Number(totalDurationSec) || 10);
  const start = Math.max(0.2, dur - Math.min(showLastSec, dur * 0.45));
  const en = `between(t,${start.toFixed(2)},${dur.toFixed(2)})`;
  const pulseEn = `between(t,${start.toFixed(2)},${dur.toFixed(2)})*lt(mod(t,0.7),0.35)`;

  const hPath = path.join(workDir, `${prefix}-follow-h.txt`);
  const sPath = path.join(workDir, `${prefix}-follow-s.txt`);
  fs.writeFileSync(hPath, sanitizeDisplayText(headline), 'utf8');
  fs.writeFileSync(sPath, sanitizeDisplayText(subline), 'utf8');

  const escFont = esc(fontPath);

  if (isLandscape) {
    // 1280x720 (Video dài 16:9): bảng đỏ nổi bật ngay trên thanh chân trang ở 8-10 giây cuối
    return [
      `drawbox=x=180:y=498:w=920:h=98:color=#DC2626@0.96:t=fill:enable='${en}'`,
      `drawbox=x=180:y=498:w=920:h=98:color=#FACC15:t=5:enable='${en}'`,
      `drawbox=x=175:y=493:w=930:h=108:color=white@0.92:t=4:enable='${pulseEn}'`,
      `drawtext=fontfile='${escFont}':textfile='${esc(hPath)}':expansion=none:fontcolor=#FEF08A:fontsize=34:x=(w-text_w)/2:y=512:borderw=2:bordercolor=black:enable='${en}'`,
      `drawtext=fontfile='${escFont}':textfile='${esc(sPath)}':expansion=none:fontcolor=white:fontsize=24:x=(w-text_w)/2:y=556:enable='${en}'`,
    ];
  }

  // 1080x1920 (Facebook Reels & YouTube Shorts 9:16): bảng nút đỏ bắt mắt ở y=315..451 trong 3.6 giây cuối
  return [
    `drawbox=x=92:y=315:w=896:h=138:color=#DC2626@0.96:t=fill:enable='${en}'`,
    `drawbox=x=92:y=315:w=896:h=138:color=#FACC15:t=6:enable='${en}'`,
    `drawbox=x=84:y=307:w=912:h=154:color=white@0.90:t=4:enable='${pulseEn}'`,
    `drawtext=fontfile='${escFont}':textfile='${esc(hPath)}':expansion=none:fontcolor=#FEF08A:fontsize=40:x=(w-text_w)/2:y=336:borderw=3:bordercolor=black:enable='${en}'`,
    `drawtext=fontfile='${escFont}':textfile='${esc(sPath)}':expansion=none:fontcolor=white:fontsize=29:x=(w-text_w)/2:y=396:borderw=2:bordercolor=black:enable='${en}'`,
  ];
}
