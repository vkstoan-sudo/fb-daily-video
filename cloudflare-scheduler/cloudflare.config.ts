import { bindings, defineConfig, triggers } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	accountId: "0def213ed52116cd428644b57f84e789",
	worker: {
		name: "fb-daily-video-vn-scheduler",
		compatibilityDate: "2026-12-26",
		compatibilityFlags: ["nodejs_compat"],
		entrypoint,
		workersDev: true,
		triggers: [triggers.scheduled({ schedule: "*/5 * * * *" })],
		observability: {
			enabled: true,
			logs: { enabled: true },
			traces: { enabled: true, headSamplingRate: 0.05 },
			issues: { enabled: true },
		},
		env: {
			GITHUB_OWNER: bindings.text("vkstoan-sudo"),
			GITHUB_REPO: bindings.text("fb-daily-video"),
			GITHUB_REF: bindings.text("main"),
			GITHUB_PAT: bindings.secret(),
			TELEGRAM_BOT_TOKEN: bindings.secret(),
			TELEGRAM_CHAT_ID: bindings.secret(),
		},
	},
});
