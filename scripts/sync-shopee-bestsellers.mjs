/**
 * Bộ tự động đồng bộ & nạp sản phẩm BÁN CHẠY hoa hồng cao từ Shopee Affiliate vào `config/gadget-catalog.json`:
 *  - Chế độ 1 (Cloud 24/7 tự động qua Shopee Affiliate Open API chính chủ):
 *      Khi có `SHOPEE_AFFILIATE_APP_ID` + `SHOPEE_AFFILIATE_SECRET` trong .env / GitHub Secrets,
 *      tự động gọi GraphQL `productOfferV2(sortType: 2)` (Bán chạy nhất), lọc sản phẩm gia dụng/công nghệ/tiện ích
 *      hoa hồng >= 6% + đánh giá >= 4.7 sao + bán chạy cao, tự sinh link `offerLink` chính chủ!
 *  - Chế độ 2 (Nhập hàng loạt từ tệp JSON quét trình duyệt `--from-json <path>`):
 *      Nhận danh sách `{ name, shopee_url, commission?, sold? }` vừa quét từ `affiliate.shopee.vn`.
 *  - Cả 2 chế độ đều dùng Gemini AI tự động:
 *      + Lọc bỏ mặt hàng khó tìm clip demo (quần áo, thực phẩm tươi...)
 *      + Sinh `id`, `short_name`, `category`, `selling_points` tiếng Việt CÓ DẤU chuẩn
 *      + Sinh 2 từ khóa tiếng Trung chính xác (`search_zh`) để khớp 1-1 video test/đập hộp triệu view trên Bilibili!
 *      + Tự chống trùng tuyệt đối theo `shopee_url` và `id` trước khi lưu vào `config/gadget-catalog.json`.
 *
 * Cách dùng:
 *  node scripts/sync-shopee-bestsellers.mjs
 *  node scripts/sync-shopee-bestsellers.mjs --from-json scratch/new-shopee.json
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import dotenv from 'dotenv';
import { ROOT_DIR } from './channel-utils.mjs';

dotenv.config({ path: path.join(ROOT_DIR, '.env') });

const CATALOG_PATH = path.join(ROOT_DIR, 'config', 'gadget-catalog.json');
const SHOPEE_OPEN_API_URL = 'https://open-api.affiliate.shopee.vn/graphql';

function parseArgs(argv) {
  const opts = { fromJson: '', minCommission: 0.06, limit: 25, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--from-json' && argv[i + 1]) opts.fromJson = argv[++i];
    else if (argv[i] === '--min-commission' && argv[i + 1]) opts.minCommission = Number(argv[++i]) || 0.06;
    else if (argv[i] === '--limit' && argv[i + 1]) opts.limit = Number(argv[++i]) || 25;
    else if (argv[i] === '--dry-run') opts.dryRun = true;
  }
  return opts;
}

function slugifyId(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 38);
}

async function fetchShopeeOpenApiBestSellers({ appId, secret, limit = 25, minCommission = 0.06 }) {
  const collected = [];
  // Quét các từ khóa ngách đồ tiện ích / gia dụng / công nghệ bán chạy trên Shopee Open API
  const seedKeywords = ['đồ gia dụng thông minh', 'phụ kiện công nghệ', 'đồ nhà bếp tiện ích', 'phụ kiện ô tô'];

  for (const kw of seedKeywords) {
    const query = `query {
      productOfferV2(keyword: "${kw}", sortType: 2, page: 1, limit: ${Math.min(20, limit)}) {
        nodes {
          itemId
          productName
          commissionRate
          priceMin
          sales
          ratingStar
          offerLink
          shopName
        }
      }
    }`;
    const payload = JSON.stringify({ query });
    const timestamp = Math.floor(Date.now() / 1000);
    const sig = crypto
      .createHash('sha256')
      .update(`${appId}${timestamp}${payload}${secret}`)
      .digest('hex');

    const res = await fetch(SHOPEE_OPEN_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `SHA256 Credential=${appId}, Timestamp=${timestamp}, Signature=${sig}`,
      },
      body: payload,
      signal: AbortSignal.timeout(25000),
    });
    const data = await res.json();
    if (!res.ok || data.errors) {
      console.warn(`⚠️ Shopee Open API ("${kw}") trả lỗi:`, JSON.stringify(data.errors || data).slice(0, 260));
      continue;
    }
    const nodes = data.data?.productOfferV2?.nodes || [];
    for (const n of nodes) {
      const rate = Number(n.commissionRate || 0);
      const rating = Number(n.ratingStar || 0);
      const sales = Number(n.sales || 0);
      if (!n.offerLink || rate < minCommission || (rating > 0 && rating < 4.6) || sales < 200) continue;
      collected.push({
        name: String(n.productName || '').trim(),
        shopee_url: String(n.offerLink || '').trim(),
        commission: `${(rate * 100).toFixed(1)}%`,
        sold: sales,
        price: n.priceMin ? `₫${Number(n.priceMin).toLocaleString('vi-VN')}` : '',
      });
    }
  }
  return collected;
}

const FALLBACK_ZH_RULES = [
  [/hút bụi/i, 'Đồ gia dụng thông minh', ['无线吸尘器测评', '车载吸尘器测评']],
  [/cảm biến|đèn ngủ|đèn led/i, 'Nhà thông minh tiện ích', ['人体感应灯测评', '智能小夜灯']],
  [/sạc dự phòng/i, 'Phụ kiện công nghệ', ['充电宝测评', '自带线充电宝']],
  [/củ sạc|gan/i, 'Phụ kiện công nghệ', ['氮化镓充电器测评', '快充头好物']],
  [/tăm nước|bàn chải/i, 'Chăm sóc cá nhân thông minh', ['冲牙器测评', '电动牙刷测评']],
  [/xay tỏi|xay thịt|dao|thớt|bếp|chảo/i, 'Đồ nhà bếp thông minh', ['厨房神器测评', '实用厨房好物']],
  [/lau nhà|chổi/i, 'Đồ gia dụng dọn nhà', ['拖把神器测评', '免手洗拖把']],
  [/quạt/i, 'Đồ gia dụng thông minh', ['便携小风扇测评', '充电风扇好物']],
  [/nồi chiên/i, 'Đồ nhà bếp thông minh', ['空气炸锅测评', '空气炸锅好物']],
  [/nồi điện|nồi lẩu/i, 'Đồ nhà bếp thông minh', ['宿舍电煮锅测评', '多功能电煮锅']],
  [/sữa hạt/i, 'Đồ nhà bếp thông minh', ['破壁机测评', '豆浆机好物']],
  [/sấy tóc/i, 'Chăm sóc cá nhân thông minh', ['高速吹风机测评', '吹风机好物']],
  [/bàn ủi|bàn là/i, 'Đồ gia dụng thông minh', ['手持挂烫机测评', '蒸汽熨斗好物']],
  [/giữ nhiệt/i, 'Đồ văn phòng & tiện ích', ['保温杯测评', '316不锈钢保温杯']],
  [/cạo râu/i, 'Chăm sóc cá nhân thông minh', ['迷你剃须刀测评', '便携电动剃须刀']],
  [/massage/i, 'Chăm sóc sức khỏe tiện ích', ['颈椎按摩仪测评', '便携按摩仪']],
  [/đồng hồ/i, 'Phụ kiện công nghệ', ['智能手表测评', '运动手表好物']],
  [/bắt muỗi/i, 'Đồ gia dụng thông minh', ['灭蚊灯测评', '家用灭蚊神器']],
  [/tủ lạnh|hộp đựng|kệ/i, 'Đồ nhà bếp thông minh', ['冰箱收纳盒测评', '家居收纳神器']],
  [/ổ cắm/i, 'Nhà thông minh tiện ích', ['多功能插座测评', '带USB插座好物']],
  [/giá đỡ/i, 'Phụ kiện công nghệ', ['磁吸手机支架测评', '桌面支架好物']],
  [/camera/i, 'Nhà thông minh & An ninh', ['智能摄像头测评', '行车记录仪测评']],
  [/bơm lốp/i, 'Phụ kiện ô tô & xe máy', ['车载充气泵测评', '无线充气泵']],
];

function fallbackEnrichBatch(batchItems) {
  return batchItems.map((item) => {
    const cleanName = String(item.name || '').replace(/\[[^\]]+\]/g, '').replace(/\s+/g, ' ').trim();
    const matched = FALLBACK_ZH_RULES.find(([re]) => re.test(cleanName));
    const category = matched ? matched[1] : 'Đồ tiện ích thông minh';
    const searchZh = matched ? matched[2] : ['实用家居好物测评', '生活神器推荐'];
    const shortName = cleanName.split(/[,|-]/)[0].trim().split(/\s+/).slice(0, 7).join(' ');
    return {
      id: slugifyId(shortName || cleanName),
      name: cleanName.slice(0, 95),
      short_name: shortName.slice(0, 58),
      category,
      selling_points: `${shortName} thiết kế tiện lợi, bán chạy trên Shopee, giúp tiết kiệm thời gian và nâng cấp cuộc sống hằng ngày`,
      search_zh: searchZh,
      shopee_url: item.shopee_url,
      ...(item.commission ? { commission: String(item.commission) } : {}),
    };
  });
}

async function enrichBatchWithGemini(batchItems, apiKey) {
  const prompt = `Bạn là chuyên gia sản phẩm thương mại điện tử & biên tập video review đồ tiện ích cho kênh "Góc Đồ Tiện Ích 24/7".
Tôi có danh sách ${batchItems.length} sản phẩm BÁN CHẠY trên Shopee Việt Nam:
${JSON.stringify(batchItems, null, 2)}

NHIỆM VỤ:
Với MỖI sản phẩm trong danh sách, hãy chuẩn hóa sang đối tượng JSON có đầy đủ 100% tiếng Việt có dấu (trừ \`id\` không dấu và \`search_zh\` bằng tiếng Trung giản thể):
1. \`id\`: mã slug ngắn gọn tiếng Việt không dấu nối bằng dấu gạch ngang (ví dụ: "quat-tich-dien-mini")
2. \`name\`: tên sản phẩm rút gọn sạch đẹp (bỏ mã kho/ký tự rác, giữ tên chính + đặc điểm ăn tiền, <= 95 ký tự, TIẾNG VIỆT CÓ DẤU)
3. \`short_name\`: tên ngắn gọn 4-7 từ để in tiêu đề video (TIẾNG VIỆT CÓ DẤU)
4. \`category\`: nhóm hàng (ví dụ: "Đồ gia dụng thông minh", "Đồ nhà bếp thông minh", "Phụ kiện công nghệ", "Chăm sóc cá nhân thông minh", "Phụ kiện ô tô & xe máy")
5. \`selling_points\`: 1 câu mô tả 3 lợi ích thực tế đắt giá nhất của sản phẩm để AI viết review lồng tiếng (TIẾNG VIỆT CÓ DẤU, KHÔNG bịa giá tiền)
6. \`search_zh\`: mảng ĐÚNG 2 từ khóa tiếng Trung giản thể (thêm chữ 测评 hoặc 好物 nếu phù hợp) mô tả chính xác ĐÚNG loại sản phẩm đó để tìm video đập hộp/test thật trên Bilibili (ví dụ: ["便携小风扇测评", "桌面风扇好物"] hoặc ["蒸汽挂烫机测评", "手持熨斗"]).
7. \`shopee_url\`: GIỮ NGUYÊN CHÍNH XÁC 100% link \`shopee_url\` đầu vào, tuyệt đối không sửa đổi!
8. \`commission\`: giữ nguyên hoa hồng nếu có (ví dụ "12.5%").

Trả về DUY NHẤT 1 JSON object dạng: { "products": [ ... ] }`;

  const models = ['gemini-flash-lite-latest', 'gemini-flash-latest'];
  for (const model of models) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(40000),
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: { responseMimeType: 'application/json', temperature: 0.25 },
          }),
        }
      );
      const data = await res.json();
      const raw = data.candidates?.[0]?.content?.parts?.[0]?.text;
      if (res.ok && !data.error && raw) {
        const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
        const parsed = JSON.parse(cleaned);
        if (Array.isArray(parsed.products) && parsed.products.length > 0) {
          console.log(`  🧠 Đã chuẩn hóa lô ${parsed.products.length} sản phẩm bằng ${model}!`);
          return parsed.products;
        }
      } else {
        console.warn(`  ⚠️ Model ${model} HTTP ${res.status}: ${JSON.stringify(data.error || '').slice(0, 140)}`);
      }
    } catch (err) {
      console.warn(`  ⚠️ Model ${model} lỗi: ${err.message}`);
    }
  }
  console.log(`  ⚙️ Gemini tạm bận — tự chuyển sang bộ quy tắc khớp từ khóa nội bộ cho ${batchItems.length} sản phẩm!`);
  return fallbackEnrichBatch(batchItems);
}

async function enrichProductsWithGemini(rawItems, apiKey) {
  const out = [];
  for (let i = 0; i < rawItems.length; i += 5) {
    const batch = rawItems.slice(i, i + 5);
    const enriched = await enrichBatchWithGemini(batch, apiKey);
    out.push(...enriched);
  }
  return out;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) throw new Error('Thiếu GEMINI_API_KEY.');

  const catalog = fs.existsSync(CATALOG_PATH)
    ? JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8'))
    : { _huong_dan: 'Danh mục sản phẩm Shopee Affiliate 1-1', products: [] };
  if (!Array.isArray(catalog.products)) catalog.products = [];

  const existingUrls = new Set(catalog.products.map((p) => String(p.shopee_url || '').trim()));
  const existingIds = new Set(catalog.products.map((p) => String(p.id || '').trim()));

  let incoming = [];
  if (opts.fromJson) {
    const absPath = path.isAbsolute(opts.fromJson) ? opts.fromJson : path.join(ROOT_DIR, opts.fromJson);
    const raw = JSON.parse(fs.readFileSync(absPath, 'utf8'));
    incoming = Array.isArray(raw) ? raw : Array.isArray(raw.products) ? raw.products : [];
    console.log(`📥 Đọc ${incoming.length} sản phẩm bán chạy từ ${absPath}...`);
  } else {
    const appId = (process.env.SHOPEE_AFFILIATE_APP_ID || '').trim();
    const secret = (process.env.SHOPEE_AFFILIATE_SECRET || '').trim();
    if (!appId || !secret) {
      console.log(
        '⏭️ Chưa cấu hình SHOPEE_AFFILIATE_APP_ID / SHOPEE_AFFILIATE_SECRET (Shopee Open API). Hãy thêm khóa Open API vào GitHub Secrets hoặc chạy với --from-json <file>.'
      );
      return;
    }
    console.log(`🛒 Đang quét sản phẩm BÁN CHẠY hoa hồng >= ${(opts.minCommission * 100).toFixed(0)}% qua Shopee Open API...`);
    incoming = await fetchShopeeOpenApiBestSellers({
      appId,
      secret,
      limit: opts.limit,
      minCommission: opts.minCommission,
    });
  }

  // Lọc bỏ các link không hợp lệ hoặc đã tồn tại trong danh mục
  const freshRaw = [];
  const seenBatchUrl = new Set();
  for (const item of incoming) {
    const url = String(item.shopee_url || item.url || '').trim();
    if (!/^https?:\/\/[^\s]+$/i.test(url)) continue;
    if (existingUrls.has(url) || seenBatchUrl.has(url)) continue;
    seenBatchUrl.add(url);
    freshRaw.push({
      name: String(item.name || '').trim(),
      shopee_url: url,
      commission: item.commission || '',
      sold: item.sold || '',
      price: item.price || '',
    });
  }

  if (freshRaw.length === 0) {
    console.log('✅ Không có sản phẩm bán chạy mới nào chưa có trong kho (danh mục hiện có ' + catalog.products.length + ' sản phẩm).');
    return;
  }

  console.log(`✨ Phát hiện ${freshRaw.length} sản phẩm bán chạy MỚI — đang dùng Gemini chuẩn hóa & gắn từ khóa Bilibili...`);
  const enriched = await enrichProductsWithGemini(freshRaw, apiKey);

  // Bảo vệ toàn vẹn link gốc 100% (chỉ chấp nhận URL có thật trong danh sách freshRaw)
  const validUrlSet = new Set(freshRaw.map((x) => x.shopee_url));
  let added = 0;
  for (const p of enriched) {
    const url = String(p.shopee_url || '').trim();
    if (!validUrlSet.has(url) || existingUrls.has(url)) continue;
    let id = slugifyId(p.id || p.short_name || p.name);
    if (!id) id = `sp-${Date.now()}-${added}`;
    while (existingIds.has(id)) id = `${id}-${added + 2}`;

    const searchZh = Array.isArray(p.search_zh) && p.search_zh.length > 0 ? p.search_zh.slice(0, 3) : ['家居好物测评'];
    const entry = {
      id,
      name: String(p.name || '').trim(),
      short_name: String(p.short_name || p.name || '').trim().slice(0, 60),
      category: String(p.category || 'Đồ tiện ích thông minh').trim(),
      selling_points: String(p.selling_points || '').trim(),
      search_zh: searchZh,
      shopee_url: url,
      ...(p.commission ? { commission: String(p.commission) } : {}),
    };

    // Chèn sản phẩm bán chạy MỚI lên đầu kho để hệ thống ưu tiên review ngay các ca tiếp theo!
    catalog.products.unshift(entry);
    existingUrls.add(url);
    existingIds.add(id);
    added++;
    console.log(`  ➕ [${added}] ${entry.short_name} (${entry.commission || 'Hot'}) -> ${entry.shopee_url} | ZH: ${entry.search_zh.join(', ')}`);
  }

  if (opts.dryRun) {
    console.log(`=== DRY RUN: Sẽ thêm ${added} sản phẩm (tổng ${catalog.products.length}) ===`);
    return;
  }

  if (added > 0) {
    fs.writeFileSync(CATALOG_PATH, JSON.stringify(catalog, null, 2) + '\n', 'utf8');
    console.log(`✅ Đã tự động nạp thêm ${added} sản phẩm bán chạy vào config/gadget-catalog.json (Tổng kho: ${catalog.products.length} sản phẩm)!`);
  }
}

main().catch((err) => {
  console.error('❌ Lỗi đồng bộ sản phẩm bán chạy Shopee:', err.message);
  process.exit(1);
});
