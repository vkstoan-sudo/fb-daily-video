import { env } from "cloudflare:workers";

/**
 * Cloudflare Worker hẹn giờ chuẩn xác theo múi giờ Việt Nam (UTC+7).
 * Gọi trực tiếp GitHub Actions API `workflow_dispatch` (chạy ngay trong ~3 giây,
 * khắc phục triệt để tình trạng hàng đợi cron GitHub Actions miễn phí bị trễ 5-6 tiếng).
 */

interface ScheduleEntry {
	hourVN: number;
	minuteVN: number;
	label: string;
	workflow: string;
	inputs: Record<string, string>;
}

const VN_SCHEDULES: readonly ScheduleEntry[] = [
	{
		hourVN: 7,
		minuteVN: 0,
		label: "Báo Cáo Quản Trị Chi Tiết 12 Kênh Hằng Ngày (07:00 sáng VN)",
		workflow: "daily-report.yml",
		inputs: {},
	},
	{
		hourVN: 7,
		minuteVN: 45,
		label: "Reels Sáng 5 kênh (đăng ~08:00 VN)",
		workflow: "daily-fb-reels.yml",
		inputs: { channel: "all", dry_run: "false", slot: "morning" },
	},
	{
		hourVN: 9,
		minuteVN: 15,
		label: "Điểm Tin Viral 24/7 - Ca Sáng (đăng ~09:30 VN)",
		workflow: "daily-tin-viral.yml",
		inputs: { slot: "morning", dry_run: "false" },
	},
	{
		hourVN: 10,
		minuteVN: 15,
		label: "Góc Đồ Tiện Ích 24/7 - Ca Sáng (đăng ~10:30 VN)",
		workflow: "daily-review-do-hay.yml",
		inputs: { slot: "morning", dry_run: "false" },
	},
	{
		hourVN: 10,
		minuteVN: 45,
		label: "Bếp Ngon Mỗi Ngày - Ca Trưa (đăng ~11:00 VN)",
		workflow: "daily-fb-reels.yml",
		inputs: { channel: "am-thuc", dry_run: "false", slot: "morning" },
	},
	{
		hourVN: 11,
		minuteVN: 15,
		label: "Trạm Vietsub 24/7 - Ca Trưa (đăng ~11:30 VN)",
		workflow: "daily-trung-quoc-viral.yml",
		inputs: { slot: "morning", dry_run: "false" },
	},
	{
		hourVN: 11,
		minuteVN: 50,
		label: "Bài Ảnh Tương Tác Trưa (đăng ~12:00 VN)",
		workflow: "daily-fb-engagement.yml",
		inputs: { channel: "all", dry_run: "false" },
	},
	{
		hourVN: 16,
		minuteVN: 40,
		label: "Lịch Bóng Đá & Nhận Định Chuyên Sâu (đăng ~17:00 VN)",
		workflow: "daily-bong-da.yml",
		inputs: { dry_run: "false" },
	},
	{
		hourVN: 17,
		minuteVN: 15,
		label: "Bếp Ngon Mỗi Ngày - Ca Chiều Đi Chợ (đăng ~17:30 VN)",
		workflow: "daily-fb-reels.yml",
		inputs: { channel: "am-thuc", dry_run: "false", slot: "evening" },
	},
	{
		hourVN: 18,
		minuteVN: 10,
		label: "Cảnh Giác Lừa Đảo 24/7 - Bóc Tách Vụ Án Thật (đăng ~18:30 VN)",
		workflow: "daily-chong-lua-dao.yml",
		inputs: { dry_run: "false" },
	},
	{
		hourVN: 18,
		minuteVN: 35,
		label: "Mẹo AI Mỗi Ngày - Hướng Dẫn AI Thực Chiến Chuyên Sâu 2026 (đăng ~19:00 VN)",
		workflow: "daily-meo-ai-chuyen-sau.yml",
		inputs: { dry_run: "false" },
	},
	{
		hourVN: 18,
		minuteVN: 45,
		label: "Reels Tối 3 kênh (đăng ~19:00 VN)",
		workflow: "daily-fb-reels.yml",
		inputs: { channel: "all", dry_run: "false", slot: "evening" },
	},
	{
		hourVN: 19,
		minuteVN: 5,
		label: "Luật & Đời Sống - Phân Tích Pháp Lý Chuyên Sâu 2026 (đăng ~19:30 VN)",
		workflow: "daily-luat-chuyen-sau.yml",
		inputs: { dry_run: "false" },
	},
	{
		hourVN: 19,
		minuteVN: 15,
		label: "Góc Đồ Tiện Ích 24/7 - Ca Tối (đăng ~19:30 VN)",
		workflow: "daily-review-do-hay.yml",
		inputs: { slot: "evening", dry_run: "false" },
	},
	{
		hourVN: 19,
		minuteVN: 40,
		label: "Radio Tâm Sự 8X (đăng ~20:00 VN)",
		workflow: "daily-ky-uc-8x-radio.yml",
		inputs: { dry_run: "false" },
	},
	{
		hourVN: 20,
		minuteVN: 10,
		label: "Điểm Tin Viral 24/7 - Ca Tối (đăng ~20:30 VN)",
		workflow: "daily-tin-viral.yml",
		inputs: { slot: "evening", dry_run: "false" },
	},
	{
		hourVN: 20,
		minuteVN: 40,
		label: "Truyện Ma Đêm Khuya (đăng ~21:00 VN)",
		workflow: "daily-truyen-ma.yml",
		inputs: { dry_run: "false" },
	},
	{
		hourVN: 21,
		minuteVN: 10,
		label: "Trạm Vietsub 24/7 - Ca Tối (đăng ~21:25 VN)",
		workflow: "daily-trung-quoc-viral.yml",
		inputs: { slot: "evening", dry_run: "false" },
	},
];

function getVnClock(timestampMs: number, snapToFiveMin = false) {
	// Cloudflare Cron `*/5 * * * *` có thể chạy ở giây :30-:59 của phút chẵn 5 (ví dụ 20:40:38),
	// nên khi kiểm tra lịch cron phải làm tròn XUỐNG về khối 5 phút (300_000ms) để không bao giờ bị nhảy sang phút :41.
	const baseMs = snapToFiveMin
		? Math.floor(timestampMs / 300_000) * 300_000
		: timestampMs;
	const vnDate = new Date(baseMs + 7 * 3_600_000);
	const year = vnDate.getUTCFullYear();
	const month = String(vnDate.getUTCMonth() + 1).padStart(2, "0");
	const day = String(vnDate.getUTCDate()).padStart(2, "0");
	const hour = vnDate.getUTCHours();
	const minute = vnDate.getUTCMinutes();
	return {
		dateStr: `${year}-${month}-${day}`,
		hour,
		minute,
		clockStr: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")} VN`,
	};
}

async function notifyTelegramError(text: string): Promise<void> {
	if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return;
	try {
		const res = await fetch(
			`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`,
			{
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					chat_id: env.TELEGRAM_CHAT_ID,
					text,
				}),
			},
		);
		await res.body?.cancel();
	} catch (err) {
		console.error(
			JSON.stringify({
				event: "telegram_alert_failed",
				error: err instanceof Error ? err.message : String(err),
			}),
		);
	}
}

async function dispatchGithubWorkflow(
	job: ScheduleEntry,
	dateStr: string,
): Promise<{ ok: boolean; status: number }> {
	if (!env.GITHUB_PAT) {
		console.error(
			JSON.stringify({ event: "missing_github_pat", workflow: job.workflow }),
		);
		return { ok: false, status: 500 };
	}

	const url = `https://api.github.com/repos/${env.GITHUB_OWNER}/${env.GITHUB_REPO}/actions/workflows/${encodeURIComponent(
		job.workflow,
	)}/dispatches`;

	const res = await fetch(url, {
		method: "POST",
		headers: {
			Authorization: `Bearer ${env.GITHUB_PAT}`,
			Accept: "application/vnd.github+json",
			"X-GitHub-Api-Version": "2022-11-28",
			"User-Agent": "fb-daily-video-vn-scheduler/1.0",
			"Content-Type": "application/json",
		},
		body: JSON.stringify({
			ref: env.GITHUB_REF,
			inputs: job.inputs,
		}),
	});

	if (res.status === 204) {
		console.log(
			JSON.stringify({
				event: "workflow_dispatched",
				workflow: job.workflow,
				label: job.label,
				dateVN: dateStr,
				status: 204,
			}),
		);
		return { ok: true, status: 204 };
	}

	const errBody = (await res.text()).slice(0, 400);
	console.error(
		JSON.stringify({
			event: "workflow_dispatch_failed",
			workflow: job.workflow,
			label: job.label,
			dateVN: dateStr,
			status: res.status,
			body: errBody,
		}),
	);
	await notifyTelegramError(
		`⚠️ Cloudflare Scheduler không kích hoạt được ${job.workflow} (${job.label}): HTTP ${res.status}`,
	);
	return { ok: false, status: res.status };
}

export default {
	fetch(request: Request): Response {
		const url = new URL(request.url);
		const nowVN = getVnClock(Date.now());

		if (url.pathname === "/" || url.pathname === "/health") {
			return Response.json({
				service: "fb-daily-video-vn-scheduler",
				status: "ok",
				now_vn: `${nowVN.dateStr} ${nowVN.clockStr}`,
				repo: `${env.GITHUB_OWNER}/${env.GITHUB_REPO}@${env.GITHUB_REF}`,
				github_pat_configured: Boolean(env.GITHUB_PAT),
				schedules_vn: VN_SCHEDULES.map((s) => ({
					trigger_vn: `${String(s.hourVN).padStart(2, "0")}:${String(s.minuteVN).padStart(2, "0")}`,
					label: s.label,
					workflow: s.workflow,
				})),
			});
		}

		return new Response("Not Found", { status: 404 });
	},

	scheduled(
		controller: ScheduledController,
		_env: unknown,
		ctx: ExecutionContext,
	): void {
		const clock = getVnClock(controller.scheduledTime, true);
		const dueJobs = VN_SCHEDULES.filter(
			(s) => s.hourVN === clock.hour && s.minuteVN === clock.minute,
		);

		if (dueJobs.length === 0) {
			return;
		}

		console.log(
			JSON.stringify({
				event: "cron_matched_vn_slot",
				cron: controller.cron,
				vn_time: `${clock.dateStr} ${clock.clockStr}`,
				matched_count: dueJobs.length,
			}),
		);

		ctx.waitUntil(
			Promise.all(
				dueJobs.map((job) => dispatchGithubWorkflow(job, clock.dateStr)),
			),
		);
	},
} satisfies ExportedHandler;
