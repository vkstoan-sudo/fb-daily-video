# Cloudflare Worker Hẹn Giờ Chuẩn Giờ Việt Nam (`fb-daily-video-vn-scheduler`)

Worker này chạy trên gói **Cloudflare Workers Free** (1 Cron Trigger duy nhất `*/5 * * * *`, 288 lượt/ngày trên hạn mức 100.000 lượt/ngày miễn phí) để gọi thẳng GitHub Actions API `workflow_dispatch` đúng từng phút giờ Việt Nam (`UTC+7`), loại bỏ hoàn toàn tình trạng hàng đợi `schedule` của GitHub Actions bị trễ 5–6 tiếng.

## Lịch kích hoạt hằng ngày (giờ Việt Nam UTC+7)
- **07:00 VN** → `daily-report.yml` — tổng hợp & gửi Báo cáo Quản trị Chi tiết 8 Kênh lên Telegram (tổng kết trọn ngày hôm qua + số liệu mới nhất sáng nay)
- **07:45 VN** → `daily-fb-reels.yml` (`slot=morning`) — đăng Reels sáng 5 kênh lúc ~08:00 VN
- **10:45 VN** → `daily-fb-reels.yml` (`channel=am-thuc`, `slot=morning`) — đăng Bếp Ngon Mỗi Ngày ca trưa lúc ~11:00 VN
- **11:50 VN** → `daily-fb-engagement.yml` — đăng Bài ảnh tương tác 12:00 trưa VN (7 Page)
- **16:40 VN** → `daily-bong-da.yml` — đăng Poster Lịch + Reels + Bản tin Bóng đá 17:00 chiều VN
- **17:15 VN** → `daily-fb-reels.yml` (`channel=am-thuc`, `slot=evening`) — đăng Bếp Ngon Mỗi Ngày ca đi chợ chiều lúc ~17:30 VN
- **18:45 VN** → `daily-fb-reels.yml` (`slot=evening`) — đăng Reels tối 5 kênh lúc ~19:00 VN
- **19:40 VN** → `daily-ky-uc-8x-radio.yml` — đăng Radio Tâm Sự 8X 20:00 tối VN
- **20:40 VN** → `daily-truyen-ma.yml` — đăng Truyện Ma Đêm Khuya 21:00 tối VN
