/**
 * Bộ tự động đồng bộ & tạo link tiếp thị liên kết ĐA SÀN (CellphoneS, NXB Kim Đồng, Lazada, Tiki...)
 * qua API chính thức của AccessTrade Vietnam (`https://api.accesstrade.vn/v1`):
 *  1. Tự quét các chiến dịch TMĐT đã duyệt (`GET /v1/campaigns?approval=successful`)
 *  2. BẮT BUỘC KIỂM TRA SỐNG END-TO-END (Live Gateway Probe):
 *     - Bám theo toàn bộ chuỗi chuyển hướng HTTP 3xx + `<meta http-equiv="refresh" content="0;url=...">`
 *     - Chặn 100% các chiến dịch bị lỗi gateway (như lỗi `go.isclix.com` trả HTTP 500 / 404 Page not found của Tiki)
 *     - Chỉ giữ lại các đường link đích thực sự trả về HTTP 200 và KHÔNG có dấu hiệu 404 / Không tìm thấy trang!
 *  3. Lưu vào `config/accesstrade-links.json` (tự động ghép song song với Shopee trên các kênh phù hợp)
 *  4. Xóa sạch link lỗi cũ và chỉ gắn link so giá 1-1 đã xác thực sống 100% (`secondary_url`) vào `config/gadget-catalog.json`!
 *
 * Cách dùng:
 *  node scripts/sync-accesstrade-offers.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { ROOT_DIR } from './channel-utils.mjs';

dotenv.config({ path: path.join(ROOT_DIR, '.env') });

const API_BASE = 'https://api.accesstrade.vn/v1';
const AT_LINKS_PATH = path.join(ROOT_DIR, 'config', 'accesstrade-links.json');
const GADGET_CATALOG_PATH = path.join(ROOT_DIR, 'config', 'gadget-catalog.json');
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function atFetch(endpoint, apiKey, options = {}) {
  const res = await fetch(`${API_BASE}${endpoint}`, {
    ...options,
    headers: {
      Authorization: `Token ${apiKey}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    signal: AbortSignal.timeout(25000),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text.slice(0, 300) };
  }
  return { ok: res.ok, status: res.status, data: json };
}

/**
 * Kiểm tra sống END-TO-END một đường link rút gọn `shorten.asia/...`:
 *  - Đi qua toàn bộ HTTP 301/302/307/308
 *  - Nếu gặp trang trung gian `click.accesstrade.vn/adv.php` chứa `<meta http-equiv='refresh' content='0;url=...'>`,
 *    tiếp tục theo chân đến thẳng trang đích cuối cùng (CellphoneS / NXB Kim Đồng / Lazada / Tiki)
 *  - Chỉ xác nhận `ok: true` khi gateway KHÔNG lỗi 4xx/5xx và trang đích thực sự trả về HTTP 200 hợp lệ!
 */
export async function verifyAffiliateLinkLive(startUrl) {
  let cur = String(startUrl || '').trim();
  if (!/^https?:\/\//i.test(cur)) return { ok: false, reason: 'URL không hợp lệ' };

  try {
    for (let hop = 0; hop < 8; hop++) {
      const res = await fetch(cur, {
        redirect: 'manual',
        headers: {
          'User-Agent': BROWSER_UA,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'vi-VN,vi;q=0.9',
        },
        signal: AbortSignal.timeout(15000),
      });

      const loc = res.headers.get('location');
      if (res.status >= 300 && res.status < 400 && loc) {
        cur = new URL(loc, cur).toString();
        continue;
      }

      if (res.status !== 200) {
        return { ok: false, status: res.status, finalUrl: cur, reason: `HTTP ${res.status}` };
      }

      const html = await res.text();
      // AccessTrade adv.php dùng meta refresh 0 giây để chuyển sang trang sàn TMĐT
      const metaMatch = html.match(/http-equiv=['"]refresh['"][^>]*content=['"]\d+;\s*url=([^'"]+)['"]/i);
      if (metaMatch && metaMatch[1]) {
        const nextUrl = metaMatch[1].replace(/&amp;/g, '&').trim();
        if (nextUrl && nextUrl !== cur) {
          cur = new URL(nextUrl, cur).toString();
          continue;
        }
      }

      const title = ((html.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1] || '').trim();
      const headSample = `${title} ${html.slice(0, 2200)}`;
      if (
        /^404\b/i.test(title) ||
        /404\s*(page\s*not\s*found|không tìm thấy)/i.test(headSample) ||
        /cool 404 page|page not found/i.test(headSample) ||
        /trang bạn yêu cầu không tồn tại/i.test(headSample)
      ) {
        return { ok: false, status: res.status, finalUrl: cur, title, reason: `Trang báo 404 (${title || 'not found'})` };
      }

      return { ok: true, status: res.status, finalUrl: cur, title: title.slice(0, 90) };
    }
    return { ok: false, reason: 'Quá nhiều vòng redirect' };
  } catch (err) {
    return { ok: false, finalUrl: cur, reason: err.message };
  }
}

async function createShortLinksBatch({ apiKey, campaignId, targetUrls, utmCampaign }) {
  const resultMap = new Map();
  if (!campaignId || !Array.isArray(targetUrls) || targetUrls.length === 0) return resultMap;
  const uniqueUrls = [...new Set(targetUrls.filter(Boolean))];
  for (let i = 0; i < uniqueUrls.length; i += 8) {
    const chunk = uniqueUrls.slice(i, i + 8);
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const res = await atFetch('/product_link/create', apiKey, {
          method: 'POST',
          body: JSON.stringify({
            campaign_id: String(campaignId),
            urls: chunk,
            utm_source: 'fb_yt_auto12',
            utm_medium: 'social_comment',
            utm_campaign: String(utmCampaign || 'auto12').slice(0, 42),
          }),
        });
        if (res.status === 429) {
          await sleep(2500 * attempt);
          continue;
        }
        const okList = Array.isArray(res.data?.data?.success_link) ? res.data.data.success_link : [];
        for (const item of okList) {
          const orig = String(item?.url_origin || '').trim();
          const link = String(item?.short_link || item?.aff_link || '').trim();
          if (orig && link) resultMap.set(orig, link);
        }
        if (okList.length > 0) break;
      } catch {}
      await sleep(1500 * attempt);
    }
    await sleep(1600);
  }
  return resultMap;
}

// Tạo URL trang chuyên mục thật (100% HTTP 200) theo các sàn ĐÃ XÁC THỰC SỐNG trên AccessTrade
function buildStoreTarget({ stores, queryVi, cellphonesPath = '', kimDongPath = '' }) {
  // Ưu tiên CellphoneS cho đồ công nghệ / gia dụng thông minh với slug thật đã xác thực 200 OK
  if (cellphonesPath && stores.has('cellphones')) {
    return {
      storeKey: 'cellphones',
      storeName: 'CellphoneS',
      campaignId: stores.get('cellphones').id,
      url: `https://cellphones.com.vn/${cellphonesPath.replace(/^\//, '')}`,
    };
  }
  // Ưu tiên NXB Kim Đồng cho nhóm sách văn học / ký ức tuổi thơ nếu có đường dẫn thật
  if (kimDongPath && stores.has('nxbkimdong')) {
    return {
      storeKey: 'nxbkimdong',
      storeName: 'NXB Kim Đồng',
      campaignId: stores.get('nxbkimdong').id,
      url: `https://nxbkimdong.com.vn/${kimDongPath.replace(/^\//, '')}`,
    };
  }
  // Ưu tiên Lazada nếu đã được duyệt & gateway sống
  if (stores.has('lazada')) {
    return {
      storeKey: 'lazada',
      storeName: 'Lazada',
      campaignId: stores.get('lazada').id,
      url: `https://www.lazada.vn/catalog/?q=${encodeURIComponent(queryVi)}&sort=popularity`,
    };
  }
  // Tiki Chính Hãng (chỉ tự động bật lại khi gateway go.isclix.com của AccessTrade hoạt động bình thường!)
  if (stores.has('tiki')) {
    return {
      storeKey: 'tiki',
      storeName: 'Tiki',
      campaignId: stores.get('tiki').id,
      url: `https://tiki.vn/search?q=${encodeURIComponent(queryVi)}&sort=top_seller`,
    };
  }
  return null;
}

// Danh sách bộ chuyên mục thật 100% HTTP 200 cho từng kênh trong 12 kênh
const CHANNEL_BLUEPRINTS = {
  'meo-ai': [
    {
      label: 'Phụ kiện Laptop, Chuột & Bàn phím văn phòng chính hãng',
      queryVi: 'giá đỡ laptop tản nhiệt',
      cellphonesPath: 'phu-kien/may-tinh-laptop.html',
      keywords: ['laptop', 'văn phòng', 'excel', 'word', 'làm việc', 'năng suất', 'máy tính'],
    },
    {
      label: 'Micro thu âm không dây lọc ồn làm video & họp online',
      queryVi: 'micro thu âm cài áo không dây',
      cellphonesPath: 'thiet-bi-am-thanh/micro-thu-am.html',
      keywords: ['video', 'tiktok', 'reels', 'content', 'giọng nói', 'thu âm', 'ai'],
    },
  ],
  'phat-giao': [
    {
      label: 'Đèn LED thông minh ánh sáng dịu thư giãn & tĩnh tâm',
      queryVi: 'sách hiểu về trái tim minh niệm',
      cellphonesPath: 'nha-thong-minh/den-thong-minh.html',
      keywords: ['tĩnh tâm', 'thiền', 'buông bỏ', 'bình an', 'an yên', 'ngủ ngon', 'thư giãn'],
    },
    {
      label: 'Loa Bluetooth âm thanh êm dịu nghe pháp thoại & nhạc thiền',
      queryVi: 'nụ trầm hương tự nhiên',
      cellphonesPath: 'thiet-bi-am-thanh/loa/loa-bluetooth.html',
      keywords: ['nhân quả', 'nghiệp', 'tu tâm', 'gia đình', 'cha mẹ', 'trái tim', 'yêu thương'],
    },
  ],
  'luat-doi-song': [
    {
      label: 'Camera hành trình ô tô, xe máy 4K chính hãng lưu bằng chứng',
      queryVi: 'camera hành trình 70mai',
      cellphonesPath: 'phu-kien/camera/hanh-trinh.html',
      keywords: ['giao thông', 'phạt nguội', 'csgt', 'nồng độ cồn', 'tai nạn', 'ô tô', 'xe máy'],
    },
    {
      label: 'Camera an ninh WiFi 360 bảo vệ gia đình & tài sản chính hãng',
      queryVi: 'sách bộ luật dân sự đất đai',
      cellphonesPath: 'phu-kien/camera/an-ninh.html',
      keywords: ['đất đai', 'sổ đỏ', 'hợp đồng', 'thừa kế', 'lương', 'bảo hiểm', 'ly hôn', 'hình sự', 'dữ liệu'],
    },
  ],
  vf3: [
    {
      label: 'Phụ kiện ô tô & Đồ chơi xe hơi chính hãng cho VF3',
      queryVi: 'máy bơm lốp ô tô mini không dây',
      cellphonesPath: 'phu-kien/o-to.html',
      keywords: ['lốp', 'bơm', 'phụ kiện', 'sạc', 'pin', 'đường xa', 'bảo dưỡng', 'vf3', 'nội thất'],
    },
    {
      label: 'Camera hành trình ô tô nét 4K chính hãng bảo hành uy tín',
      queryVi: 'camera hành trình ô tô',
      cellphonesPath: 'phu-kien/camera/hanh-trinh.html',
      keywords: ['camera', 'hành trình', 'đỗ xe', 'an toàn', 'giao thông', 'độ xe'],
    },
  ],
  'truyen-ma': [
    {
      label: 'Tai nghe Bluetooth đeo ngủ siêu êm chính hãng',
      queryVi: 'tai nghe bluetooth nhỏ gọn đeo ngủ',
      cellphonesPath: 'thiet-bi-am-thanh/tai-nghe/tai-nghe-bluetooth.html',
      keywords: ['tai nghe', 'đêm khuya', 'ma', 'rùng rợn', 'thì thầm'],
    },
    {
      label: 'Đèn ngủ cảm biến ánh sáng vàng ấm bảo vệ mắt',
      queryVi: 'đèn ngủ cảm ứng ánh sáng vàng',
      cellphonesPath: 'nha-thong-minh/den-thong-minh.html',
      keywords: ['mất ngủ', 'đèn ngủ', 'bóng tối', 'giấc mơ', 'căn phòng'],
    },
  ],
  'ky-uc-8x': [
    {
      label: 'Loa Bluetooth âm ấm nghe Radio tâm sự đêm khuya',
      queryVi: 'loa bluetooth retro cổ điển',
      cellphonesPath: 'thiet-bi-am-thanh/loa/loa-bluetooth.html',
      keywords: ['radio', 'cassette', 'nhạc xưa', 'tâm sự', 'đêm khuya', 'hoài niệm', '8x'],
    },
    {
      label: 'Tủ sách Văn học Việt Nam & Ký ức tuổi thơ (NXB Kim Đồng)',
      queryVi: 'sách tản văn ký ức tuổi thơ nguyễn nhật ánh',
      kimDongPath: 'collections/van-hoc-viet-nam',
      keywords: ['tuổi thơ', 'lưu bút', 'trường cũ', 'mối tình đầu', 'cơm mẹ', 'quê nhà', 'sách'],
    },
  ],
  'bong-da': [
    {
      label: 'Đồng hồ thông minh Smartwatch theo dõi vận động thể thao',
      queryVi: 'đồng hồ thông minh thể thao',
      cellphonesPath: 'do-choi-cong-nghe.html',
      keywords: ['ngoại hạng anh', 'champions league', 'bóng đá', 'world cup', 'thể thao', 'cầu thủ'],
    },
  ],
  'am-thuc': [
    {
      label: 'Nồi chiên không dầu chính hãng tiết kiệm điện cho gian bếp',
      queryVi: 'chảo chống dính sâu lòng đáy từ',
      cellphonesPath: 'do-gia-dung/noi-chien-khong-dau.html',
      keywords: ['chiên', 'rán', 'giòn', 'chảo', 'xào', 'nướng', 'bếp'],
    },
    {
      label: 'Đồ gia dụng nhà bếp thông minh (Bếp từ, Nồi lẩu, Máy xay)',
      queryVi: 'bộ dao nhà bếp cao cấp',
      cellphonesPath: 'do-gia-dung.html',
      keywords: ['kho', 'rim', 'sốt', 'thái', 'sơ chế', 'canh', 'bún', 'phở', 'lẩu'],
    },
  ],
  'chong-lua-dao': [
    {
      label: 'Camera WiFi giám sát trong nhà xoay 360 chính hãng bảo vệ gia đình',
      queryVi: 'camera wifi ezviz 360',
      cellphonesPath: 'phu-kien/camera/an-ninh.html',
      keywords: ['gia đình', 'cha mẹ', 'nhà', 'an ninh', 'trộm', 'shipper', 'camera', 'lừa đảo'],
    },
    {
      label: 'Thiết bị mạng WiFi bảo mật & Phụ kiện tiện ích chính hãng',
      queryVi: 'sách đọc vị bất kỳ ai',
      cellphonesPath: 'phu-kien/phu-kien-tien-ich.html',
      keywords: ['tâm lý', 'thao túng', 'otp', 'ngân hàng', 'đầu tư', 'sàn ảo', 'mạng'],
    },
  ],
  'tin-viral': [
    {
      label: 'Pin sạc dự phòng dung lượng cao & Sạc nhanh chính hãng',
      queryVi: 'pin sạc dự phòng sạc nhanh',
      cellphonesPath: 'phu-kien/pin-du-phong.html',
      keywords: ['điện thoại', 'công nghệ', 'mạng xã hội', 'tiktok', 'ai', 'review'],
    },
  ],
  'trung-quoc-viral': [
    {
      label: 'Đồ gia dụng thông minh & Thiết bị nhà thông minh hot trend',
      queryVi: 'đồ gia dụng thông minh tiện ích',
      cellphonesPath: 'do-gia-dung.html',
      keywords: ['hài', 'độc lạ', 'ẩm thực', 'đời sống', 'gia dụng', 'clip', 'mẹo'],
    },
  ],
  'review-do-hay': [
    {
      label: 'Top đồ gia dụng & thiết bị nhà thông minh bán chạy chính hãng',
      queryVi: 'đồ gia dụng thông minh bán chạy',
      cellphonesPath: 'nha-thong-minh.html',
      keywords: ['gia dụng', 'thông minh', 'tiện ích', 'công nghệ', 'review'],
    },
  ],
};

// Map sản phẩm 1-1 sang đúng chuyên mục THẬT HTTP 200 của CellphoneS (chỉ ghép khi CellphoneS thực sự bán!)
function guessCellphonesPath(prod) {
  const s = `${prod.name || ''} ${prod.short_name || ''} ${prod.category || ''}`.toLowerCase();
  if (/hút bụi/.test(s)) return 'nha-thong-minh/may-hut-bui/may-hut-bui-cam-tay.html';
  if (/sạc dự phòng/.test(s)) return 'phu-kien/pin-du-phong.html';
  if (/củ sạc|gan/.test(s)) return 'phu-kien/sac-dien-thoai.html';
  if (/đồng hồ thông minh/.test(s)) return 'do-choi-cong-nghe.html';
  if (/tai nghe/.test(s)) return 'thiet-bi-am-thanh/tai-nghe/tai-nghe-bluetooth.html';
  if (/loa bluetooth/.test(s)) return 'thiet-bi-am-thanh/loa/loa-bluetooth.html';
  if (/camera wifi|ezviz/.test(s)) return 'phu-kien/camera/an-ninh.html';
  if (/camera hành trình/.test(s)) return 'phu-kien/camera/hanh-trinh.html';
  if (/micro/.test(s)) return 'thiet-bi-am-thanh/micro-thu-am.html';
  if (/giá đỡ laptop/.test(s)) return 'phu-kien/may-tinh-laptop.html';
  if (/giá đỡ điện thoại|ổ cắm điện/.test(s)) return 'phu-kien/phu-kien-tien-ich.html';
  if (/kính cường lực|chống nhìn trộm/.test(s)) return 'phu-kien/dan-man-hinh.html';
  if (/bơm lốp|ô tô/.test(s)) return 'phu-kien/o-to.html';
  if (/tăm nước/.test(s)) return 'nha-thong-minh/suc-khoe-lam-dep/may-tam-nuoc.html';
  if (/máy sấy tóc/.test(s)) return 'nha-thong-minh/suc-khoe-lam-dep/may-say-toc.html';
  if (/cạo râu/.test(s)) return 'nha-thong-minh/suc-khoe-lam-dep.html';
  if (/massage/.test(s)) return 'nha-thong-minh/suc-khoe-lam-dep/may-massage.html';
  if (/nồi chiên/.test(s)) return 'do-gia-dung/noi-chien-khong-dau.html';
  if (/sữa hạt/.test(s)) return 'do-gia-dung/may-lam-sua-hat.html';
  if (/nồi lẩu/.test(s)) return 'do-gia-dung/noi-lau-dien.html';
  if (/máy xay/.test(s)) return 'do-gia-dung/may-xay-sinh-to.html';
  if (/quạt/.test(s)) return 'do-gia-dung/quat.html';
  if (/bàn ủi|bàn là/.test(s)) return 'do-gia-dung/ban-ui.html';
  if (/đèn ngủ|đèn led|cảm biến/.test(s)) return 'nha-thong-minh/den-thong-minh.html';
  if (/bắt muỗi/.test(s)) return 'do-gia-dung.html';
  return '';
}

async function probeStoreHealth(apiKey, store) {
  try {
    const map = await createShortLinksBatch({
      apiKey,
      campaignId: store.id,
      targetUrls: [store.probeUrl],
      utmCampaign: 'health_probe',
    });
    const shortUrl = map.get(store.probeUrl);
    if (!shortUrl) return { ok: false, reason: 'API không tạo được short_link' };
    const check = await verifyAffiliateLinkLive(shortUrl);
    return check;
  } catch (err) {
    return { ok: false, reason: err.message };
  }
}

async function main() {
  const apiKey = (process.env.ACCESSTRADE_API_KEY || '').trim();
  if (!apiKey) {
    console.log('⏭️ Chưa cấu hình ACCESSTRADE_API_KEY — bỏ qua đồng bộ AccessTrade.');
    return;
  }

  console.log('🌐 [1/4] Đang kết nối AccessTrade Vietnam API (api.accesstrade.vn/v1/campaigns)...');
  const campRes = await atFetch('/campaigns?approval=successful', apiKey);
  if (!campRes.ok) {
    throw new Error(`AccessTrade API lỗi (HTTP ${campRes.status}): ${JSON.stringify(campRes.data).slice(0, 260)}`);
  }

  const campaigns = Array.isArray(campRes.data?.data) ? campRes.data.data : [];
  const candidateStores = new Map();
  for (const c of campaigns) {
    if (Number(c.status) !== 1) continue;
    const raw = `${c.name || ''} ${c.merchant || ''} ${c.url || ''}`.toLowerCase();
    if (raw.includes('cellphones') && !candidateStores.has('cellphones')) {
      candidateStores.set('cellphones', {
        id: String(c.id),
        name: 'CellphoneS',
        probeUrl: 'https://cellphones.com.vn/do-gia-dung.html',
      });
    } else if (raw.includes('nxbkimdong') && !candidateStores.has('nxbkimdong')) {
      candidateStores.set('nxbkimdong', {
        id: String(c.id),
        name: 'NXB Kim Đồng',
        probeUrl: 'https://nxbkimdong.com.vn/collections/van-hoc-viet-nam',
      });
    } else if (raw.includes('lazada') && raw.includes('vn') && !candidateStores.has('lazada')) {
      candidateStores.set('lazada', {
        id: String(c.id),
        name: 'Lazada',
        probeUrl: 'https://www.lazada.vn/',
      });
    } else if (raw.includes('tiki') && !candidateStores.has('tiki')) {
      candidateStores.set('tiki', {
        id: String(c.id),
        name: 'Tiki',
        probeUrl: 'https://tiki.vn/',
      });
    }
  }

  console.log('🩺 [2/4] Đang kiểm tra sống gateway chuyển hướng từng sàn (chặn 100% link 404/500)...');
  const stores = new Map();
  for (const [key, st] of candidateStores.entries()) {
    const health = await probeStoreHealth(apiKey, st);
    if (health.ok) {
      stores.set(key, st);
      console.log(`  ✅ ${st.name} (${st.id}): SỐNG 200 OK -> ${health.title || health.finalUrl}`);
    } else {
      console.warn(`  ⚠️ Tạm bỏ qua ${st.name} (${st.id}) vì lỗi gateway/link: ${health.reason}`);
    }
  }

  if (stores.size === 0) {
    throw new Error('Không có sàn AccessTrade nào vượt qua kiểm tra sống 200 OK!');
  }

  // Gom toàn bộ URL theo từng campaign để gọi batch (tránh tuyệt đối rate-limit 429!)
  const urlsByCampaign = new Map();
  const addUrlToCampaign = (campId, url) => {
    if (!urlsByCampaign.has(campId)) urlsByCampaign.set(campId, []);
    urlsByCampaign.get(campId).push(url);
  };

  const channelTargets = {};
  for (const [channelId, specs] of Object.entries(CHANNEL_BLUEPRINTS)) {
    channelTargets[channelId] = specs
      .map((sp) => {
        const target = buildStoreTarget({
          stores,
          queryVi: sp.queryVi,
          cellphonesPath: sp.cellphonesPath || '',
          kimDongPath: sp.kimDongPath || '',
        });
        if (!target) return null;
        addUrlToCampaign(target.campaignId, target.url);
        return { sp, target };
      })
      .filter(Boolean);
  }

  const catalog = fs.existsSync(GADGET_CATALOG_PATH) ? JSON.parse(fs.readFileSync(GADGET_CATALOG_PATH, 'utf8')) : null;
  const gadgetTargets = new Map();
  for (const prod of catalog?.products || []) {
    const target = buildStoreTarget({
      stores,
      queryVi: prod.short_name || prod.name,
      cellphonesPath: guessCellphonesPath(prod),
    });
    if (!target) continue;
    gadgetTargets.set(prod.id, target);
    addUrlToCampaign(target.campaignId, target.url);
  }

  console.log('🔗 [3/4] Đang tạo & XÁC THỰC SỐNG 100% từng link rút gọn (shorten.asia) cho cả 12 kênh & kho sản phẩm...');
  const rawShortMap = new Map();
  for (const [campId, urlList] of urlsByCampaign.entries()) {
    const m = await createShortLinksBatch({ apiKey, campaignId: campId, targetUrls: urlList, utmCampaign: 'auto12' });
    for (const [k, v] of m.entries()) rawShortMap.set(k, v);
  }

  // Xác thực sống TỪNG URL rút gọn trước khi lưu!
  const verifiedShortMap = new Map();
  let passCount = 0;
  let failCount = 0;
  for (const [origUrl, shortUrl] of rawShortMap.entries()) {
    const check = await verifyAffiliateLinkLive(shortUrl);
    if (check.ok) {
      verifiedShortMap.set(origUrl, shortUrl);
      passCount++;
    } else {
      failCount++;
      console.warn(`  ❌ Loại bỏ link lỗi: ${shortUrl} (${origUrl}) -> ${check.reason}`);
    }
    await sleep(180);
  }
  console.log(`  🔎 Kết quả xác thực end-to-end: ${passCount} link SỐNG 200 OK | ${failCount} link bị loại bỏ.`);

  const outChannels = {};
  for (const [channelId, list] of Object.entries(channelTargets)) {
    const items = [];
    for (const { sp, target } of list) {
      const shortUrl = verifiedShortMap.get(target.url) || '';
      if (!shortUrl) continue;
      items.push({
        store: target.storeName,
        label: sp.label,
        keywords: sp.keywords,
        url: shortUrl,
      });
    }
    if (items.length > 0) {
      outChannels[channelId] = {
        enabled: true,
        default_item: { store: items[0].store, label: items[0].label, url: items[0].url },
        items,
      };
      console.log(`  ✅ [${channelId}]: ${items.map((x) => `${x.store} (${x.url})`).join(' | ')}`);
    }
  }
  outChannels['ky-uc-8x-radio'] = { enabled: true, alias_of: 'ky-uc-8x' };

  const outJson = {
    _huong_dan:
      'Kho link đa sàn AccessTrade Vietnam (CellphoneS, NXB Kim Đồng, Lazada...) tự động tạo và XÁC THỰC SỐNG 200 OK end-to-end bằng api.accesstrade.vn/v1/product_link/create.',
    updated_at: new Date().toISOString(),
    approved_stores: [...stores.values()].map((s) => s.name),
    channels: outChannels,
  };
  fs.writeFileSync(AT_LINKS_PATH, JSON.stringify(outJson, null, 2) + '\n', 'utf8');
  console.log(`✅ Đã lưu config/accesstrade-links.json cho ${Object.keys(outChannels).length} cấu hình kênh (100% đã kiểm tra sống)!`);

  // Bước 4: Làm sạch toàn bộ link lỗi cũ và chỉ gắn link so giá 1-1 đã xác thực sống vào config/gadget-catalog.json
  if (catalog) {
    console.log('🛒 [4/4] Đang làm sạch link lỗi cũ & gắn link so giá 1-1 đã xác thực 200 OK cho kho Góc Đồ Tiện Ích...');
    let totalLinked = 0;
    let clearedCount = 0;
    for (const prod of catalog.products || []) {
      const target = gadgetTargets.get(prod.id);
      const shortUrl = target ? verifiedShortMap.get(target.url) || '' : '';
      if (target && shortUrl) {
        prod.secondary_store = target.storeName;
        prod.secondary_url = shortUrl;
        totalLinked++;
      } else {
        if (prod.secondary_url) clearedCount++;
        delete prod.secondary_store;
        delete prod.secondary_url;
      }
    }
    fs.writeFileSync(GADGET_CATALOG_PATH, JSON.stringify(catalog, null, 2) + '\n', 'utf8');
    console.log(
      `✅ Kho Góc Đồ Tiện Ích: ${totalLinked}/${(catalog.products || []).length} sản phẩm gắn link so giá 200 OK (đã gỡ sạch ${clearedCount} link Tiki lỗi cũ, giữ nguyên 100% link Shopee 1-1)!`
    );
  }
}

main().catch((err) => {
  console.error('❌ Lỗi đồng bộ AccessTrade:', err.message);
  process.exit(1);
});
