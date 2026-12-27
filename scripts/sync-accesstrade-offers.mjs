/**
 * Bộ tự động đồng bộ & tạo link tiếp thị liên kết ĐA SÀN (Tiki, CellphoneS, Lazada...)
 * qua API chính thức của AccessTrade Vietnam (`https://api.accesstrade.vn/v1`):
 *  1. Tự quét các chiến dịch TMĐT đã duyệt (`GET /v1/campaigns?approval=successful`)
 *  2. Tự gọi `POST /v1/product_link/create` tạo link rút gọn tracking chính chủ (`https://shorten.asia/...`)
 *     cho các trang sản phẩm bán chạy/chuyên mục sát đúng từng kênh trong 12 kênh (không bao giờ lỗi hết hàng!)
 *  3. Lưu vào `config/accesstrade-links.json` (tự động ghép song song với Shopee trên toàn bộ 12 kênh)
 *  4. Tự gắn thêm link so giá 1-1 (`secondary_url` Tiki/Lazada/CellphoneS) cho TOÀN BỘ sản phẩm trong `config/gadget-catalog.json`!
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

async function createShortLink({ apiKey, campaignId, targetUrl, utmCampaign }) {
  if (!campaignId || !targetUrl) return '';
  try {
    const res = await atFetch('/product_link/create', apiKey, {
      method: 'POST',
      body: JSON.stringify({
        campaign_id: String(campaignId),
        urls: [targetUrl],
        utm_source: 'fb_yt_auto12',
        utm_medium: 'social_comment',
        utm_campaign: String(utmCampaign || 'general').slice(0, 42),
      }),
    });
    const item = res.data?.data?.success_link?.[0];
    return String(item?.short_link || item?.aff_link || '').trim();
  } catch {
    return '';
  }
}

// Tạo URL tìm kiếm bán chạy nhất (không bao giờ chết link/hết hàng!) theo sàn đã được duyệt
function buildStoreTarget({ stores, queryVi, cellphonesPath = '' }) {
  // Ưu tiên CellphoneS cho đồ công nghệ nếu có đường dẫn chuyên mục chính xác
  if (cellphonesPath && stores.has('cellphones')) {
    return {
      storeKey: 'cellphones',
      storeName: 'CellphoneS',
      campaignId: stores.get('cellphones').id,
      url: `https://cellphones.com.vn/${cellphonesPath.replace(/^\//, '')}`,
    };
  }
  // Ưu tiên Lazada nếu đã được duyệt
  if (stores.has('lazada')) {
    return {
      storeKey: 'lazada',
      storeName: 'Lazada',
      campaignId: stores.get('lazada').id,
      url: `https://www.lazada.vn/catalog/?q=${encodeURIComponent(queryVi)}&sort=popularity`,
    };
  }
  // Tiki Chính Hãng (luôn hoạt động mượt, uy tín cao với sách + gia dụng + công nghệ)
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

// Danh sách bộ từ khóa đa sàn sát chủ đề cho từng kênh trong 12 kênh
const CHANNEL_BLUEPRINTS = {
  'meo-ai': [
    {
      label: 'Phụ kiện Laptop & Giá đỡ tản nhiệt bán chạy',
      queryVi: 'giá đỡ laptop tản nhiệt',
      cellphonesPath: 'phu-kien/gia-do-laptop.html',
      keywords: ['laptop', 'văn phòng', 'excel', 'word', 'làm việc', 'năng suất', 'máy tính'],
    },
    {
      label: 'Micro thu âm không dây làm video & họp online',
      queryVi: 'micro thu âm cài áo không dây',
      cellphonesPath: 'phu-kien/micro-thu-am.html',
      keywords: ['video', 'tiktok', 'reels', 'content', 'giọng nói', 'thu âm', 'ai'],
    },
  ],
  'phat-giao': [
    {
      label: 'Sách Hiểu Về Trái Tim & Sách Phật Pháp chữa lành (Tiki Trading)',
      queryVi: 'sách hiểu về trái tim minh niệm',
      keywords: ['nhân quả', 'nghiệp', 'tu tâm', 'gia đình', 'cha mẹ', 'trái tim', 'yêu thương'],
    },
    {
      label: 'Nụ trầm hương tự nhiên thư giãn tĩnh tâm',
      queryVi: 'nụ trầm hương tự nhiên',
      keywords: ['tĩnh tâm', 'thiền', 'buông bỏ', 'bình an', 'an yên', 'ngủ ngon', 'thư giãn'],
    },
  ],
  'luat-doi-song': [
    {
      label: 'Camera hành trình ô tô 2K chính hãng',
      queryVi: 'camera hành trình 70mai',
      cellphonesPath: 'phu-kien/camera-hanh-trinh.html',
      keywords: ['giao thông', 'phạt nguội', 'csgt', 'nồng độ cồn', 'tai nạn', 'ô tô', 'xe máy'],
    },
    {
      label: 'Sách Bộ Luật Dân Sự & Pháp Luật Đời Sống (Tiki Chính Hãng)',
      queryVi: 'sách bộ luật dân sự đất đai',
      keywords: ['đất đai', 'sổ đỏ', 'hợp đồng', 'thừa kế', 'lương', 'bảo hiểm', 'ly hôn', 'dân sự'],
    },
  ],
  vf3: [
    {
      label: 'Máy bơm lốp ô tô mini không dây & Phụ kiện xe hơi',
      queryVi: 'máy bơm lốp ô tô mini không dây',
      cellphonesPath: 'phu-kien/phu-kien-o-to.html',
      keywords: ['lốp', 'bơm', 'phụ kiện', 'sạc', 'pin', 'đường xa', 'bảo dưỡng', 'vf3'],
    },
    {
      label: 'Thảm lót sàn & Phụ kiện nội thất ô tô',
      queryVi: 'phụ kiện nội thất ô tô vinfast',
      keywords: ['nội thất', 'thảm', 'sàn', 'ghế', 'vô lăng', 'màn hình', 'độ xe'],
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
      label: 'Đèn ngủ ánh sáng vàng ấm bảo vệ mắt',
      queryVi: 'đèn ngủ cảm ứng ánh sáng vàng',
      keywords: ['mất ngủ', 'đèn ngủ', 'bóng tối', 'giấc mơ', 'căn phòng'],
    },
  ],
  'ky-uc-8x': [
    {
      label: 'Loa Bluetooth phong cách Retro cổ điển nghe radio',
      queryVi: 'loa bluetooth retro cổ điển',
      cellphonesPath: 'thiet-bi-am-thanh/loa/loa-bluetooth.html',
      keywords: ['radio', 'cassette', 'nhạc xưa', 'tâm sự', 'đêm khuya', 'hoài niệm', '8x'],
    },
    {
      label: 'Sách tản văn & Ký ức tuổi thơ thế hệ 8X (Tiki Chính Hãng)',
      queryVi: 'sách tản văn ký ức tuổi thơ nguyễn nhật ánh',
      keywords: ['tuổi thơ', 'lưu bút', 'trường cũ', 'mối tình đầu', 'cơm mẹ', 'quê nhà'],
    },
  ],
  'bong-da': [
    {
      label: 'Phụ kiện thể thao & Đồng hồ thông minh theo dõi vận động',
      queryVi: 'đồng hồ thông minh thể thao',
      cellphonesPath: 'thiet-bi-thong-minh/dong-ho-thong-minh.html',
      keywords: ['ngoại hạng anh', 'champions league', 'bóng đá', 'world cup', 'thể thao', 'cầu thủ'],
    },
  ],
  'am-thuc': [
    {
      label: 'Chảo chống dính sâu lòng & Nồi chiên không dầu chính hãng',
      queryVi: 'chảo chống dính sâu lòng đáy từ',
      keywords: ['chiên', 'rán', 'giòn', 'chảo', 'xào', 'nướng', 'bếp'],
    },
    {
      label: 'Bộ dao thớt nhà bếp & Gia vị nấu ăn ngon',
      queryVi: 'bộ dao nhà bếp cao cấp',
      keywords: ['kho', 'rim', 'sốt', 'thái', 'sơ chế', 'canh', 'bún', 'phở'],
    },
  ],
  'chong-lua-dao': [
    {
      label: 'Camera WiFi trong nhà xoay 360 EZVIZ chính hãng bảo vệ gia đình',
      queryVi: 'camera wifi ezviz 360',
      cellphonesPath: 'nha-thong-minh/camera-an-ninh.html',
      keywords: ['gia đình', 'cha mẹ', 'nhà', 'an ninh', 'trộm', 'shipper', 'camera'],
    },
    {
      label: 'Sách Đọc Vị Bất Kỳ Ai & Kỹ Năng Chống Thao Túng Tâm Lý (Tiki)',
      queryVi: 'sách đọc vị bất kỳ ai',
      keywords: ['tâm lý', 'thao túng', 'lừa đảo', 'otp', 'ngân hàng', 'đầu tư', 'sàn ảo'],
    },
  ],
  'tin-viral': [
    {
      label: 'Pin sạc dự phòng & Phụ kiện điện thoại bán chạy',
      queryVi: 'pin sạc dự phòng sạc nhanh',
      cellphonesPath: 'phu-kien/pin-du-phong.html',
      keywords: ['điện thoại', 'công nghệ', 'mạng xã hội', 'tiktok', 'ai', 'review'],
    },
  ],
  'trung-quoc-viral': [
    {
      label: 'Đồ gia dụng thông minh & Phụ kiện công nghệ hot trend',
      queryVi: 'đồ gia dụng thông minh tiện ích',
      cellphonesPath: 'nha-thong-minh.html',
      keywords: ['hài', 'độc lạ', 'ẩm thực', 'đời sống', 'gia dụng', 'clip'],
    },
  ],
  'review-do-hay': [
    {
      label: 'Top đồ gia dụng thông minh & thiết bị nhà thông minh bán chạy',
      queryVi: 'đồ gia dụng thông minh bán chạy',
      cellphonesPath: 'nha-thong-minh.html',
      keywords: ['gia dụng', 'thông minh', 'tiện ích', 'công nghệ', 'review'],
    },
  ],
};

function guessCellphonesPath(prod) {
  const s = `${prod.name || ''} ${prod.category || ''}`.toLowerCase();
  if (/hút bụi/.test(s)) return 'nha-thong-minh/may-hut-bui/may-hut-bui-cam-tay.html';
  if (/sạc dự phòng/.test(s)) return 'phu-kien/pin-du-phong.html';
  if (/củ sạc|gan/.test(s)) return 'phu-kien/sac-dien-thoai.html';
  if (/đồng hồ thông minh/.test(s)) return 'thiet-bi-thong-minh/dong-ho-thong-minh.html';
  if (/tai nghe/.test(s)) return 'thiet-bi-am-thanh/tai-nghe/tai-nghe-bluetooth.html';
  if (/loa bluetooth/.test(s)) return 'thiet-bi-am-thanh/loa/loa-bluetooth.html';
  if (/camera wifi|ezviz/.test(s)) return 'nha-thong-minh/camera-an-ninh.html';
  if (/camera hành trình/.test(s)) return 'phu-kien/camera-hanh-trinh.html';
  if (/micro/.test(s)) return 'phu-kien/micro-thu-am.html';
  if (/giá đỡ laptop/.test(s)) return 'phu-kien/gia-do-laptop.html';
  if (/tăm nước/.test(s)) return 'nha-thong-minh/cham-soc-suc-khoe/may-tam-nuoc.html';
  if (/máy sấy tóc/.test(s)) return 'nha-thong-minh/cham-soc-suc-khoe/may-say-toc.html';
  if (/nồi chiên/.test(s)) return 'nha-thong-minh/gia-dung-nha-bep/noi-chien-khong-dau.html';
  if (/quạt/.test(s)) return 'nha-thong-minh/quat.html';
  if (/bàn ủi|bàn là/.test(s)) return 'nha-thong-minh/ban-ui.html';
  if (/cạo râu/.test(s)) return 'nha-thong-minh/cham-soc-suc-khoe/may-cao-rau.html';
  if (/massage/.test(s)) return 'nha-thong-minh/cham-soc-suc-khoe/may-massage.html';
  return '';
}

async function main() {
  const apiKey = (process.env.ACCESSTRADE_API_KEY || '').trim();
  if (!apiKey) {
    console.log('⏭️ Chưa cấu hình ACCESSTRADE_API_KEY — bỏ qua đồng bộ AccessTrade.');
    return;
  }

  console.log('🌐 [1/3] Đang kết nối AccessTrade Vietnam API (api.accesstrade.vn/v1/campaigns)...');
  const campRes = await atFetch('/campaigns?approval=successful', apiKey);
  if (!campRes.ok) {
    throw new Error(`AccessTrade API lỗi (HTTP ${campRes.status}): ${JSON.stringify(campRes.data).slice(0, 260)}`);
  }

  const campaigns = Array.isArray(campRes.data?.data) ? campRes.data.data : [];
  const stores = new Map();
  for (const c of campaigns) {
    const raw = `${c.name || ''} ${c.merchant || ''} ${c.url || ''}`.toLowerCase();
    if (raw.includes('tiki') && !stores.has('tiki')) stores.set('tiki', { id: String(c.id), name: 'Tiki' });
    else if (raw.includes('lazada') && !stores.has('lazada')) stores.set('lazada', { id: String(c.id), name: 'Lazada' });
    else if (raw.includes('cellphones') && !stores.has('cellphones')) stores.set('cellphones', { id: String(c.id), name: 'CellphoneS' });
    else if (raw.includes('fptshop') && !stores.has('fptshop')) stores.set('fptshop', { id: String(c.id), name: 'FPT Shop' });
  }

  console.log(
    `  ✅ Đã duyệt ${stores.size} sàn TMĐT trên AccessTrade: ${
      stores.size > 0 ? [...stores.values()].map((s) => `${s.name} (${s.id})`).join(', ') : 'Chưa có'
    }`
  );
  if (stores.size === 0) return;

  // Bước 2: Tạo link rút gọn shorten.asia cho toàn bộ 12 kênh trong config/accesstrade-links.json
  console.log('🔗 [2/3] Đang tạo link rút gọn đa sàn (shorten.asia) cho toàn bộ 12 kênh...');
  const outChannels = {};
  for (const [channelId, specs] of Object.entries(CHANNEL_BLUEPRINTS)) {
    const items = [];
    for (const sp of specs) {
      const target = buildStoreTarget({
        stores,
        queryVi: sp.queryVi,
        cellphonesPath: sp.cellphonesPath || '',
      });
      if (!target) continue;
      const shortUrl = await createShortLink({
        apiKey,
        campaignId: target.campaignId,
        targetUrl: target.url,
        utmCampaign: channelId,
      });
      if (!shortUrl) continue;
      items.push({
        store: target.storeName,
        label: sp.label,
        keywords: sp.keywords,
        url: shortUrl,
      });
      await sleep(150);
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
      'Kho link đa sàn AccessTrade Vietnam (Tiki, CellphoneS, Lazada...) tự động tạo bằng API chính thức api.accesstrade.vn/v1/product_link/create. Tự động ghép song song với Shopee trên toàn bộ 12 kênh.',
    updated_at: new Date().toISOString(),
    approved_stores: [...stores.values()].map((s) => s.name),
    channels: outChannels,
  };
  fs.writeFileSync(AT_LINKS_PATH, JSON.stringify(outJson, null, 2) + '\n', 'utf8');
  console.log(`✅ Đã lưu config/accesstrade-links.json cho ${Object.keys(outChannels).length} cấu hình kênh!`);

  // Bước 3: Gắn link so giá đa sàn 1-1 (secondary_url) cho toàn bộ 32 sản phẩm trong config/gadget-catalog.json
  if (fs.existsSync(GADGET_CATALOG_PATH)) {
    console.log('🛒 [3/3] Đang gắn link so giá 1-1 (Tiki / CellphoneS / Lazada) cho kho 32 sản phẩm Góc Đồ Tiện Ích...');
    const catalog = JSON.parse(fs.readFileSync(GADGET_CATALOG_PATH, 'utf8'));
    let updatedCount = 0;
    for (const prod of catalog.products || []) {
      // Nếu Lazada mới được duyệt mà link cũ đang là Tiki/trống thì cập nhật; nếu đã có link đúng sàn ưu tiên thì bỏ qua
      const target = buildStoreTarget({
        stores,
        queryVi: prod.short_name || prod.name,
        cellphonesPath: guessCellphonesPath(prod),
      });
      if (!target) continue;
      if (prod.secondary_url && prod.secondary_store === target.storeName) continue;
      const shortUrl = await createShortLink({
        apiKey,
        campaignId: target.campaignId,
        targetUrl: target.url,
        utmCampaign: `gd_${prod.id}`,
      });
      if (shortUrl) {
        prod.secondary_store = target.storeName;
        prod.secondary_url = shortUrl;
        updatedCount++;
      }
      await sleep(140);
    }
    if (updatedCount > 0) {
      fs.writeFileSync(GADGET_CATALOG_PATH, JSON.stringify(catalog, null, 2) + '\n', 'utf8');
      console.log(`✅ Đã gắn link so giá đa sàn cho ${updatedCount}/${(catalog.products || []).length} sản phẩm trong config/gadget-catalog.json!`);
    }
  }
}

main().catch((err) => {
  console.error('❌ Lỗi đồng bộ AccessTrade:', err.message);
  process.exit(1);
});
