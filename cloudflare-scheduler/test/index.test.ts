import { exports } from "cloudflare:workers";
import { expect, it } from "vite-plus/test";

it("returns Vietnamese schedule health status on /health", async () => {
	const response = await exports.default.fetch("https://example.com/health");
	expect(response.status).toBe(200);
	const body = (await response.json()) as {
		service: string;
		status: string;
		schedules_vn: Array<{ trigger_vn: string; workflow: string }>;
	};
	expect(body.service).toBe("fb-daily-video-vn-scheduler");
	expect(body.status).toBe("ok");
	expect(body.schedules_vn).toHaveLength(7);
});
