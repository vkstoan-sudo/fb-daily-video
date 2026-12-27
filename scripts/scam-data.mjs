/**
 * Thu thập vụ án & cảnh báo lừa đảo CÓ THẬT tại Việt Nam từ báo chí chính thống
 * (VnExpress Pháp Luật, Tuổi Trẻ Pháp Luật, Thanh Niên, Google News VN lọc báo chính thống)
 * kèm kho hồ sơ vụ án điển hình đã được cơ quan Công an cảnh báo công khai (dự phòng khi RSS gián đoạn).
 *
 * Nguyên tắc vàng:
 *  - Chỉ trích xuất tin thật từ báo chí uy tín Việt Nam, KHÔNG bịa vụ án, KHÔNG nêu đích danh nạn nhân thường dân.
 *  - Tự động loại trừ các vụ án/chủ đề đã phân tích gần đây trong output/history-chong-lua-dao.json.
 */

const UA = 'Mozilla/5.0 (compatible; AntiScamResearchBot/1.0; +https://github.com/vkstoan-sudo)';

const TRUSTED_SOURCE_PATTERN =
  /vnexpress|tuổi trẻ|tuoitre|thanh niên|thanhnien|công an nhân dân|cand|dân trí|dantri|vietnamnet|lao động|laodong|vtv|chính phủ|baochinhphu|bộ công an|bocongan|người lao động|nld|tiền phong|tienphong|sài gòn giải phóng|sggp|pháp luật|plo|vietnamplus|nhân dân|nhandan|kinh tế đô thị|vtc/i;

const SCAM_KEYWORD_PATTERN =
  /lừa đảo|chiếm đoạt|mạo danh|giả danh|bẫy lừa|thủ đoạn|cài app|file apk|deepfake|otp|mã độc|tuyển cộng tác viên|việc nhẹ lương cao|sàn ảo|tiền ảo|tín dụng|khóa sim|vneid|shipper|lấy lại tiền|trạm bts|quét mã qr|bắt cóc online/i;

const RSS_FEEDS = [
  {
    name: 'Google News VN - Lừa đảo mạng & Công nghệ cao',
    url: 'https://news.google.com/rss/search?q=%22l%E1%BB%ABa+%C4%91%E1%BA%A3o%22+%28%22tr%E1%BB%B1c+tuy%E1%BA%BFn%22+OR+%22qua+m%E1%BA%A1ng%22+OR+%22c%C3%B4ng+ngh%E1%BB%87+cao%22+OR+%22c%C3%A0i+app%22+OR+%22chi%E1%BA%BFm+%C4%91o%E1%BA%A1t%22%29+when:14d&hl=vi&gl=VN&ceid=VN:vi',
    isGoogleNews: true,
  },
  {
    name: 'VnExpress Pháp Luật',
    url: 'https://vnexpress.net/rss/phap-luat.rss',
    isGoogleNews: false,
  },
  {
    name: 'VnExpress Số Hóa',
    url: 'https://vnexpress.net/rss/so-hoa.rss',
    isGoogleNews: false,
  },
  {
    name: 'Tuổi Trẻ Pháp Luật',
    url: 'https://tuoitre.vn/rss/phap-luat.rss',
    isGoogleNews: false,
  },
  {
    name: 'Dân Trí Pháp Luật',
    url: 'https://dantri.com.vn/rss/phap-luat.rss',
    isGoogleNews: false,
  },
  {
    name: 'Dân Trí Sức Mạnh Số',
    url: 'https://dantri.com.vn/rss/suc-manh-so.rss',
    isGoogleNews: false,
  },
  {
    name: 'Thanh Niên Pháp Luật',
    url: 'https://thanhnien.vn/rss/thoi-su/phap-luat.rss',
    isGoogleNews: false,
  },
];

// Kho hồ sơ các vụ án/thủ đoạn lừa đảo có thật điển hình tại Việt Nam (Bộ Công An & Cục ATTT đã nhiều lần phát cảnh báo chính thức)
export const VERIFIED_VN_SCAM_CASES = [
  {
    case_key: 'gia-danh-cong-an-app-vneid-apk',
    title: 'Thủ đoạn giả danh Công an yêu cầu cập nhật VNeID qua file APK chiếm quyền điều khiển điện thoại',
    source_name: 'Cảnh báo Cục An toàn thông tin & Bộ Công an',
    tactic_category: 'Giả danh cơ quan chức năng & Mã độc APK',
    real_facts:
      'Nhiều nạn nhân tại Hà Nội, TP.HCM và các tỉnh bị đối tượng gọi điện tự xưng Công an phường/Cục Cảnh sát thông báo sai lệch dữ liệu định danh điện tử mức 2, yêu cầu cài ứng dụng Dịch vụ công hoặc VNeID giả qua đường link ngoài CH Play (đuôi .apk). Ngay khi nạn nhân cấp quyền Trợ năng (Accessibility) và xác thực khuôn mặt, kẻ gian khóa màn hình từ xa, đọc trộm mã OTP và rút sạch hàng trăm triệu đến hàng tỷ đồng trong tài khoản ngân hàng.',
  },
  {
    case_key: 'bay-cong-tac-vien-lam-nhiem-vu-tang-dan',
    title: 'Bẫy tuyển cộng tác viên làm nhiệm vụ online: trả thưởng thật 3 đơn đầu, nuốt trọn tiền tỷ ở đơn VIP',
    source_name: 'Tổng hợp hồ sơ cảnh báo Công an các tỉnh thành',
    tactic_category: 'Lừa đảo việc nhẹ lương cao & Nhiệm vụ nạp tiền',
    real_facts:
      'Kẻ lừa đảo nhắn tin mời làm cộng tác viên nghe nhạc, nhấn thích video hoặc tăng tương tác đơn hàng thương mại điện tử với hoa hồng 10-20%. Ba nhiệm vụ đầu chỉ cần vài trăm nghìn và được hoàn gốc kèm lãi thật trong 5 phút để tạo niềm tin tuyệt đối. Khi nạn nhân vào nhóm Telegram toàn "chim mồi" và nâng cấp gói nhiệm vụ hàng chục đến hàng trăm triệu, kẻ gian báo "sai cú pháp", "lỗi hệ thống" ép nạp thêm liên tục để gỡ vốn khiến nhiều người mất trắng tiền tỷ.',
  },
  {
    case_key: 'gia-danh-shipper-huy-goi-hoi-vien',
    title: 'Chiêu trò giả danh shipper giao đơn hàng 0 đồng rồi dẫn dụ bấm link "hủy gói hội viên trừ 3,5 triệu/tháng"',
    source_name: 'Cảnh báo báo chí chính thống & Công an Hà Nội',
    tactic_category: 'Giả danh nhân viên giao hàng & Lừa đảo tâm lý hoảng loạn',
    real_facts:
      'Đối tượng nắm chính xác tên, địa chỉ, số điện thoại nạn nhân, gọi báo giao đơn hàng khi nạn nhân không ở nhà và bảo chuyển khoản mấy chục nghìn tiền cước. Ngay khi nạn nhân chuyển xong, chúng lập tức báo "chuyển nhầm sang tài khoản đăng ký hội viên giao hàng VIP, mỗi tháng tự trừ 3,5 triệu đồng", rồi gửi link Facebook/Zalo giả trung tâm hỗ trợ để "hủy gói" và dụ nạn nhân chia sẻ màn hình hoặc đọc mã OTP nhằm rút sạch tiền trong tài khoản.',
  },
  {
    case_key: 'gia-danh-luat-su-lay-lai-tien-bi-lua',
    title: 'Cạm bẫy "luật sư, cục an ninh mạng hỗ trợ thu hồi tiền bị lừa đảo": Nạn nhân sập bẫy chồng bẫy lần 2',
    source_name: 'Cảnh báo Bộ Công an & Cục An ninh mạng (A05)',
    tactic_category: 'Lừa đảo thứ cấp (Recovery Scam)',
    real_facts:
      'Đánh trúng tâm lý hoảng loạn và tuyệt vọng của người vừa mất tiền online, hàng loạt fanpage chạy quảng cáo mạo danh văn phòng luật sư, Cục A05 hoặc hacker mũ trắng cam kết "thu hồi 100% tiền treo trong hệ thống trong 24 giờ". Sau khi nạn nhân cung cấp biên lai chuyển khoản cũ, chúng gửi ảnh chụp màn hình giả mạo cho thấy số tiền đã được khoanh giữ nhưng yêu cầu đóng "phí xác minh", "thuế chống rửa tiền" hoặc làm thêm "nhiệm vụ giải ngân", khiến nạn nhân tiếp tục mất thêm hàng trăm triệu đồng.',
  },
  {
    case_key: 'bay-bat-coc-online-sinh-vien',
    title: 'Thủ đoạn "bắt cóc online" nhắm vào học sinh, sinh viên: Ép tự cách ly trong nhà nghỉ để tống tiền gia đình',
    source_name: 'Cảnh báo khẩn Công an TP.HCM & Hà Nội',
    tactic_category: 'Khủng bố tâm lý & Tống tiền từ xa',
    real_facts:
      'Nhóm tội phạm gọi video mặc sắc phục Công an giả, dàn dựng "lệnh bắt khẩn cấp" cáo buộc sinh viên liên quan đường dây rửa tiền hoặc ma túy. Chúng yêu cầu nạn nhân giữ bí mật tuyệt đối, tự tắt liên lạc với gia đình, vào khách sạn/nhà nghỉ một mình và bật Zoom/Zalo giám sát 24/24 để "chứng minh vô tội" bằng cách bảo gia đình chuyển tiền chuộc hoặc tiền "tài khoản bảo lãnh" hàng trăm triệu đồng.',
  },
  {
    case_key: 'gia-danh-dien-luc-evn-doa-cat-dien',
    title: 'Mạo danh nhân viên Điện lực EVN dọa cắt điện sau 2 giờ để dụ cài ứng dụng chăm sóc khách hàng giả',
    source_name: 'Cảnh báo EVN & Công an các địa phương',
    tactic_category: 'Giả danh dịch vụ thiết yếu & Đánh cắp quyền điện thoại',
    real_facts:
      'Kẻ gian gọi điện thông báo hộ gia đình chưa thanh toán tiền điện tháng này và sẽ bị cắt điện sau 2 tiếng dù chủ nhà đã đóng tiền. Khi nạn nhân lo lắng, chúng kết bạn Zalo gửi hóa đơn giả có tên tuổi thật rồi hướng dẫn tải app "EVN CSKH" ngoài kho ứng dụng chính thức để đối chiếu. Thực chất đó là phần mềm gián điệp chứa mã độc chiếm quyền điều khiển điện thoại và lấy cắp toàn bộ số dư ngân hàng.',
  },
  {
    case_key: 'bay-tinh-dau-tu-san-vang-forex-ao',
    title: 'Kịch bản "mổ lợn" (Pig Butchering): Làm quen qua mạng xã hội, nuôi lòng tin nhiều tuần rồi kéo vào sàn đầu tư ảo',
    source_name: 'Tổng hợp hồ sơ các chuyên án lừa đảo xuyên quốc gia',
    tactic_category: 'Lừa đảo tình cảm kết hợp đầu tư tài chính ảo',
    real_facts:
      'Đối tượng tạo hồ sơ doanh nhân thành đạt, lịch thiệp kết bạn qua Facebook, Tinder hoặc Zalo, kiên nhẫn trò chuyện quan tâm suốt 2-4 tuần mà không hề nhắc đến tiền. Khi nạn nhân đã tin tưởng, chúng vô tình khoe lợi nhuận từ "sàn vàng quốc tế / tiền số / ngoại hối nội bộ" và rủ chơi thử số vốn nhỏ rồi cho rút lãi suôn sẻ. Khi nạn nhân dồn hết tiền tiết kiệm thậm chí vay mượn nạp hàng tỷ đồng, sàn đột ngột đóng băng đòi đóng 20-30% thuế thu nhập cá nhân mới cho rút.',
  },
  {
    case_key: 'deepfake-video-call-nguoi-than-muon-tien',
    title: 'Thủ đoạn hack Facebook kết hợp AI Deepfake gọi video giả mặt người thân mượn tiền cấp cứu trong 5 giây',
    source_name: 'Cảnh báo Cục An toàn thông tin (Bộ TT&TT)',
    tactic_category: 'Công nghệ Deepfake AI & Chiếm đoạt tài khoản MXH',
    real_facts:
      'Sau khi chiếm quyền tài khoản Facebook hoặc Zalo, kẻ gian thu thập các clip có mặt và giọng nói thật của chủ tài khoản rồi dùng công nghệ AI Deepfake ghép mặt. Chúng nhắn tin hỏi mượn tiền gấp, và để xóa nghi ngờ còn gọi video call chớp nhoáng 3-5 giây với tín hiệu cố tình mờ, giật lag, âm thanh ngắt quãng rồi cúp máy bảo "mạng yếu, chuyển gấp vào tài khoản bạn anh/chị đứng tên hộ".',
  },
  {
    case_key: 'gia-danh-ngan-hang-nang-han-muc-the',
    title: 'Chiêu trò giả nhân viên ngân hàng mời nâng hạn mức thẻ tín dụng, miễn phí thường niên để đánh cắp mã CVV và OTP',
    source_name: 'Cảnh báo các ngân hàng thương mại & Công an',
    tactic_category: 'Đánh cắp dữ liệu thẻ tín dụng (Phishing)',
    real_facts:
      'Kẻ lừa đảo gọi điện tự xưng bộ phận chăm sóc khách hàng thẻ tín dụng, nắm rõ đầu số thẻ và tên chủ thẻ, mời nâng hạn mức hoặc hoàn phí thường niên miễn phí. Chúng gửi đường link website giống hệt giao diện ngân hàng yêu cầu nhập 16 số thẻ, ngày hết hạn, 3 số bảo mật CVV mặt sau và mã OTP xác thực. Chỉ 30 giây sau khi nạn nhân nhập xong, hàng loạt giao dịch thanh toán quốc tế quét sạch toàn bộ hạn mức thẻ.',
  },
  {
    case_key: 'tin-nhan-sms-brandname-tram-bts-gia',
    title: 'Bẫy tin nhắn SMS Brandname giả mạo ngân hàng phát từ trạm BTS lưu động nằm chung luồng tin thật',
    source_name: 'Cảnh báo Bộ Công an & Cục Tần số vô tuyến điện',
    tactic_category: 'Kỹ thuật trạm phát sóng BTS giả (IMSI Catcher)',
    real_facts:
      'Tội phạm công nghệ cao đặt thiết bị phát sóng trạm BTS giả trên ô tô chạy qua khu vực đông dân cư, phát tán tin nhắn mang tên thương hiệu ngân hàng thật (nằm lẫn chung hộp thoại với tin nhắn thông báo số dư trước đó). Nội dung báo "tài khoản sắp bị khóa" hoặc "điểm thưởng sắp hết hạn" kèm đường link miền lạ na ná tên ngân hàng để đánh cắp mật khẩu đăng nhập và Smart OTP.',
  },
  {
    case_key: 'lua-dao-combo-du-lich-fanpage-tich-xanh-gia',
    title: 'Sập bẫy đặt phòng resort, vé máy bay giá rẻ qua fanpage tích xanh giả mạo bị đổi tên hàng loạt',
    source_name: 'Cảnh báo Cục Du lịch Quốc gia & Công an',
    tactic_category: 'Lừa đảo thương mại điện tử & Fanpage giả mạo',
    real_facts:
      'Kẻ gian mua lại các fanpage có sẵn tích xanh hoặc chạy quảng cáo rầm rộ combo nghỉ dưỡng 5 sao rẻ hơn 40-50% so với thị trường, đăng hàng nghìn bình luận seeding giả. Sau khi nạn nhân chuyển 50% tiền cọc, chúng báo "chuyển sai nội dung chuyển khoản, kế toán không ghi nhận được" rồi dụ nạn nhân chuyển lại lần 2 để "hệ thống hoàn tự động" và chặn liên lạc ngay khi gom đủ tiền.',
  },
  {
    case_key: 'gia-danh-co-quan-thue-doanh-nghiep',
    title: 'Mạo danh cán bộ Chi cục Thuế gọi kế toán & hộ kinh doanh yêu cầu cài app kê khai điện tử giả',
    source_name: 'Cảnh báo Tổng cục Thuế & Công an',
    tactic_category: 'Giả danh cơ quan Thuế & Mã độc chiếm đoạt',
    real_facts:
      'Dựa vào dữ liệu đăng ký kinh doanh công khai (tên công ty, mã số thuế, người đại diện), kẻ gian gọi điện tự xưng cán bộ Thuế yêu cầu nộp bổ sung hồ sơ hoàn thuế/giảm thuế VAT ngay trong ngày nếu không sẽ bị phạt hành chính. Chúng kết bạn Zalo gửi file đường link giả mạo cổng dịch vụ công Tổng cục Thuế (đuôi .apk) để cài mã độc vào máy điện thoại có cài app ngân hàng của chủ hộ kinh doanh.',
  },
];

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseRssItems(xml, feedMeta) {
  const items = [];
  const itemMatches = xml.match(/<item\b[\s\S]*?<\/item>/gi) || [];
  for (const block of itemMatches) {
    const getTag = (tag) => {
      const m = block.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
      return m ? decodeHtmlEntities(m[1]) : '';
    };
    let title = getTag('title');
    const link = getTag('link');
    const description = getTag('description');
    const pubDate = getTag('pubDate');
    let sourceName = getTag('source') || feedMeta.name;

    if (feedMeta.isGoogleNews && title.includes(' - ')) {
      const parts = title.split(' - ');
      const trailingSource = parts.pop();
      if (trailingSource && trailingSource.length <= 45) {
        sourceName = trailingSource.trim();
        title = parts.join(' - ').trim();
      }
    }

    if (!title || title.length < 18) continue;
    items.push({
      title,
      link,
      description,
      pubDate,
      source_name: sourceName,
      feed_name: feedMeta.name,
      isGoogleNews: feedMeta.isGoogleNews,
    });
  }
  return items;
}

function normalizeForMatch(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenOverlapRatio(a, b) {
  const ta = new Set(normalizeForMatch(a).split(' ').filter((w) => w.length >= 3));
  const tb = new Set(normalizeForMatch(b).split(' ').filter((w) => w.length >= 3));
  if (ta.size === 0 || tb.size === 0) return 0;
  let shared = 0;
  for (const w of ta) if (tb.has(w)) shared++;
  return shared / Math.min(ta.size, tb.size);
}

function scoreArticle(item) {
  const full = `${item.title} ${item.description}`;
  if (!SCAM_KEYWORD_PATTERN.test(full)) return -1;

  let score = 10;
  if (TRUSTED_SOURCE_PATTERN.test(`${item.source_name} ${item.link}`)) score += 20;
  if (!item.isGoogleNews) score += 35; // Ưu tiên mạnh báo trực tiếp (đọc được nội dung đầy đủ, có diễn biến thật)
  if (/qua mạng|trực tuyến|online|công nghệ cao|cài app|file apk|deepfake|otp|mã độc|vneid|shipper|ngân hàng|sàn ảo|tiền ảo|cộng tác viên|việc nhẹ|bắt cóc online|trạm bts|tài khoản|zalo|facebook|telegram/i.test(full)) {
    score += 28; // Ưu tiên cao các vụ lừa đảo qua mạng & công nghệ cao có tính cảnh báo cộng đồng rộng
  }
  if (/\d+\s*(tỷ|triệu|nghìn tỷ)/i.test(full)) score += 16; // Có con số thiệt hại cụ thể
  if (/thủ đoạn|kịch bản|chiêu trò|cảnh báo|bóc mẽ|mạo danh|giả danh/i.test(full)) {
    score += 14;
  }
  if (/công an|cảnh sát|cục an toàn|a05|khởi tố|bắt giữ|triệt phá/i.test(full)) score += 10;
  if (item.description && item.description.length > 90) score += 10;
  return score;
}

async function fetchArticleExcerpt(url) {
  if (!url || /news\.google\.com/i.test(url)) return '';
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': UA,
        Accept: 'text/html,application/xhtml+xml',
      },
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) return '';
    const html = await res.text();
    // Trích các đoạn <p> có ý nghĩa từ bài báo (loại script/style/header ngắn)
    const cleaned = html
      .replace(/<script\b[\s\S]*?<\/script>/gi, '')
      .replace(/<style\b[\s\S]*?<\/style>/gi, '');
    const pMatches = cleaned.match(/<p\b[^>]*>[\s\S]*?<\/p>/gi) || [];
    const paras = [];
    for (const p of pMatches) {
      const txt = decodeHtmlEntities(p);
      if (txt.length >= 55 && !/cookie|bản quyền|đăng nhập|theo dõi chúng tôi|quảng cáo/i.test(txt)) {
        paras.push(txt);
      }
      if (paras.join(' ').length >= 1600) break;
    }
    return paras.join('\n').slice(0, 1800);
  } catch {
    return '';
  }
}

/**
 * Tìm 1 vụ án/thủ đoạn lừa đảo CÓ THẬT nổi bật & chưa trùng lịch sử đã đăng.
 */
export async function fetchRealScamCase({ recentTitles = [], recentKeys = [] } = {}) {
  const collected = [];

  await Promise.all(
    RSS_FEEDS.map(async (feed) => {
      try {
        const res = await fetch(feed.url, {
          headers: { 'User-Agent': UA },
          signal: AbortSignal.timeout(14000),
        });
        if (!res.ok) return;
        const xml = await res.text();
        const items = parseRssItems(xml, feed);
        for (const it of items) {
          const score = scoreArticle(it);
          if (score > 0) collected.push({ ...it, score });
        }
      } catch {
        // Bỏ qua nguồn tạm lỗi
      }
    })
  );

  // Sắp xếp theo độ giàu thông tin vụ án thật & lọc trùng lịch sử
  collected.sort((a, b) => b.score - a.score);

  const isDuplicate = (title, key = '') => {
    if (key && recentKeys.includes(key)) return true;
    return recentTitles.some((prev) => tokenOverlapRatio(title, prev) >= 0.48);
  };

  for (const item of collected.slice(0, 25)) {
    if (isDuplicate(item.title)) continue;
    const excerpt = await fetchArticleExcerpt(item.link);
    // Nếu là link Google News chỉ có mỗi tiêu đề ngắn (không đọc được thân bài chi tiết) và không rõ thủ đoạn mạng, bỏ qua để chọn bài trực tiếp giàu chi tiết hoặc kho hồ sơ Bộ Công an!
    if (item.isGoogleNews && !excerpt && item.score < 70) continue;
    const factParts = [
      `Tiêu đề bài báo thật: ${item.title}`,
      `Tên tờ báo đưa tin (KHÔNG phải tên địa danh!): ${item.source_name}`,
      item.pubDate ? `Thời gian đăng tải: ${item.pubDate}` : '',
      item.description ? `Tóm tắt vụ việc: ${item.description}` : '',
      excerpt ? `Chi tiết trích từ bài báo:\n${excerpt}` : '',
    ].filter(Boolean);

    return {
      mode: 'live_news',
      case_key: normalizeForMatch(item.title).split(' ').slice(0, 8).join('-'),
      title: item.title,
      source_name: item.source_name,
      source_url: item.link || '',
      pub_date: item.pubDate || '',
      real_facts: factParts.join('\n'),
    };
  }

  // Dự phòng an toàn 100% có thật từ kho hồ sơ cảnh báo chính thức của Bộ Công an & Cục ATTT
  const unusedBank = VERIFIED_VN_SCAM_CASES.filter((c) => !isDuplicate(c.title, c.case_key));
  const pool = unusedBank.length > 0 ? unusedBank : VERIFIED_VN_SCAM_CASES;
  const pick = pool[Math.floor(Math.random() * pool.length)];

  return {
    mode: 'verified_archive',
    case_key: pick.case_key,
    title: pick.title,
    source_name: pick.source_name,
    source_url: '',
    pub_date: '',
    real_facts: `Vụ án / Thủ đoạn điển hình: ${pick.title}\nPhân loại: ${pick.tactic_category}\nNguồn: ${pick.source_name}\nDiễn biến thực tế: ${pick.real_facts}`,
  };
}
