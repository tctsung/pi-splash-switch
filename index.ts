/**
 * Auto-switch the local Splash server when the selected model changes.
 * Shows a live progress bar while the server loads/warms the new model.
 */

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { execFileSync, spawn } from "node:child_process";
import { open, readFile, readdir, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";

const SPLASH_DATA =
	process.env.SPLASH_DATA_DIR ??
	join(homedir(), "Library/Application Support/Splash");
const SWITCH_SCRIPT = join(
	dirname(fileURLToPath(import.meta.url)),
	"splash-switch.sh"
);
const SPLASH_MODELS_DIR = join(SPLASH_DATA, "models");
const SPLASH_LOG = join(homedir(), "Library/Logs/Splash/launchd.stdout.log");

type Phase = { phase: string; model?: string; stepsDone?: number; steps?: number };

export function parsePhaseLine(line: string): Phase | null {
	const warm = line.match(/Warming up · (\d+) of (\d+) steps/);
	if (warm)
		return {
			phase: "warming",
			stepsDone: Number(warm[1]),
			steps: Number(warm[2]),
		};
	const ready = line.match(/Ready · (.+?) · context/);
	if (ready) return { phase: "ready", model: ready[1] };
	const loading = line.match(/Loading · (.+)$/);
	if (loading) return { phase: "loading", model: loading[1] };
	if (line.includes("Stopping ·")) return { phase: "stopping" };
	return null;
}

async function readPhase(offset: number): Promise<{ offset: number; phase: Phase | null }> {
	let file;
	try {
		file = await open(SPLASH_LOG, "r");
		const size = (await file.stat()).size;
		const start = size < offset ? 0 : offset;
		const buffer = Buffer.alloc(size - start);
		const { bytesRead } = await file.read(buffer, 0, buffer.length, start);
		const text = buffer.subarray(0, bytesRead).toString("utf8");
		const completeText = text.slice(0, text.lastIndexOf("\n") + 1);
		const nextOffset = start + Buffer.byteLength(completeText);
		const lines = completeText.trim().split("\n").reverse();
		for (const line of lines) {
			const phase = parsePhaseLine(line);
			if (phase) return { offset: nextOffset, phase };
		}
		return { offset: nextOffset, phase: null };
	} catch {
		return { offset, phase: null };
	} finally {
		await file?.close();
	}
}

type SplashModel = {
	id: string;
	reasoning: boolean;
	vision: boolean;
	contextWindow: number;
};

export async function discoverSplashModels(dir: string): Promise<SplashModel[]> {
	const models: SplashModel[] = [];
	let orgs: string[];
	try {
		orgs = (await readdir(dir, { withFileTypes: true }))
			.filter((e) => e.isDirectory() && !e.name.startsWith("."))
			.map((e) => e.name);
	} catch {
		return models;
	}
	for (const org of orgs) {
		for (const name of await readdir(join(dir, org)).catch(() => [])) {
			const base = join(dir, org, name);
			try {
				const [config, record] = await Promise.all([
					readFile(join(base, "config.json"), "utf8").then(JSON.parse),
					readFile(join(base, "model.json"), "utf8").then(JSON.parse),
				]);
				const contextWindow: number =
					config.text_config?.max_position_embeddings ??
					config.max_position_embeddings ??
					131072;
				models.push({
					id: `${org}/${name}`,
					reasoning: record.reasoning?.thinks === true,
					vision: typeof record.vision_format === "string",
					contextWindow,
				});
			} catch {}
		}
	}
	return models;
}

function splashApiKey(): Promise<string> {
	if (process.env.SPLASH_API_KEY) return Promise.resolve(process.env.SPLASH_API_KEY);
	return readFile(join(SPLASH_DATA, "api-key.env"), "utf8")
		.then((text) => text.match(/^(?:export\s+)?SPLASH_API_KEY=(.+)$/m)?.[1] ?? "splash")
		.catch(() => "splash");
}

function progressBar(done: number, total: number, width = 24): string {
	const filled = total > 0 ? Math.round((done / total) * width) : 0;
	const empty = width - filled;
	return "▕" + "█".repeat(filled) + "░".repeat(empty) + "▏";
}

function statusLine(phase: Phase | null): string {
	if (!phase) return "⏳ splash: switching…";
	switch (phase.phase) {
		case "stopping":
			return "⏹ splash: stopping current model…";
		case "loading":
			return "⏳ splash: loading model…";
		case "warming": {
			const done = phase.stepsDone ?? 0;
			const total = phase.steps ?? 1;
			const bar = progressBar(done, total);
			return `🔥 splash: warming up ${bar} ${done}/${total}`;
		}
		case "ready":
			return "✅ splash: ready";
		default:
			return "⏳ splash: switching…";
	}
}

async function waitForSwitch(
	target: string,
	ctx: ExtensionContext,
	finished: Promise<boolean>,
	logOffset: number
): Promise<boolean> {
	const start = Date.now();
	const timeoutMs = 11 * 60 * 1000;
	let offset = logOffset;
	let phase: Phase | null = null;
	let switchResult: boolean | undefined;
	void finished.then((ok) => (switchResult = ok));

	while (Date.now() - start < timeoutMs) {
		const update = await readPhase(offset);
		offset = update.offset;
		if (update.phase) phase = update.phase;
		ctx.ui.setWidget("splash-switch", [statusLine(phase)]);
		ctx.ui.setStatus("splash", statusLine(phase));

		if (switchResult === false) return false;
		if (switchResult === true && phase?.phase === "ready" && phase.model === target)
			return true;
		await new Promise((resolve) => setTimeout(resolve, 1000));
	}
	return false;
}

export default async function (pi: ExtensionAPI) {
	const models = await discoverSplashModels(SPLASH_MODELS_DIR);
	if (models.length > 0)
		pi.registerProvider("splash", {
			baseUrl: "http://127.0.0.1:8000/v1",
			apiKey: await splashApiKey(),
			api: "openai-completions",
			models: models.map((model) => ({
				id: model.id,
				name: model.id,
				reasoning: model.reasoning,
				thinkingLevelMap: model.reasoning ? { off: "none" } : undefined,
				input: model.vision ? (["text", "image"] as const) : (["text"] as const),
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
				contextWindow: model.contextWindow,
				maxTokens: 32768,
			})),
		});

	let switchingModel: string | undefined;
	let switchTask: Promise<boolean> | undefined;
	let queuedModel: { target: string; ctx: ExtensionContext } | undefined;
	let switchProc: ReturnType<typeof spawn> | undefined;
	let stopRequested = false;
	const stopSplash = async (ctx: ExtensionContext) => {
		stopRequested = true;
		switchProc?.kill("SIGTERM");
		// Wait for the script to die before unloading, or its launchctl load can land after ours.
		const proc = switchProc;
		if (proc && proc.exitCode === null)
			await new Promise((resolve) => proc.once("close", resolve));
		try {
			execFileSync(SWITCH_SCRIPT, ["stop"], { encoding: "utf8" });
			ctx.ui.notify("Splash server stopped to free memory.", "info");
		} catch (error) {
			ctx.ui.notify(`Could not stop Splash: ${error}`, "error");
		}
	};
	const unloadOllama = async (ctx: ExtensionContext) => {
		let names: string[];
		try {
			const ps = (await fetch("http://127.0.0.1:11434/api/ps").then((r) => r.json())) as {
				models?: { name: string }[];
			};
			names = (ps.models ?? []).map((model) => model.name);
		} catch {
			return;
		}
		for (const name of names) {
			try {
				execFileSync("ollama", ["stop", name], { encoding: "utf8", timeout: 60_000 });
			} catch {}
		}
		if (names.length > 0)
			ctx.ui.notify(`Unloaded ${names.length} Ollama model(s) to free memory.`, "info");
	};
	const switchOne = async (target: string, ctx: ExtensionContext) => {
		stopRequested = false;
		try {
			if (
				execFileSync(SWITCH_SCRIPT, ["status"], { encoding: "utf8" }).trim() ===
				`loaded: ${target}`
			)
				return true;
		} catch {}

		await unloadOllama(ctx);
		ctx.ui.notify(`Switching Splash to ${target}… this takes 1–2 minutes.`, "info");
		try {
			const logOffset = await stat(SPLASH_LOG).then((file) => file.size, () => 0);
			const proc = spawn(SWITCH_SCRIPT, [target], { stdio: "ignore" });
			switchProc = proc;
			const finished = new Promise<boolean>((resolve) => {
				proc.once("error", () => resolve(false));
				proc.once("close", (code) => resolve(code === 0));
			});
			const ok = await waitForSwitch(target, ctx, finished, logOffset);
			if (stopRequested) return false;
			ctx.ui.notify(
				ok
					? `Splash ready: ${target}`
					: `Splash switch to ${target} did not finish successfully. Check ~/Library/Logs/Splash.`,
				ok ? "success" : "error"
			);
			return ok;
		} catch (error) {
			ctx.ui.notify(`Splash switch failed: ${error}`, "error");
			return false;
		}
	};
	const switchTo = async (target: string, ctx: ExtensionContext) => {
		if (switchTask) {
			if (switchingModel !== target) queuedModel = { target, ctx };
			return switchTask;
		}
		const task = (async () => {
			let next: { target: string; ctx: ExtensionContext } | undefined = { target, ctx };
			let ok = true;
			while (next) {
				switchingModel = next.target;
				ok = await switchOne(next.target, next.ctx);
				next = queuedModel;
				queuedModel = undefined;
			}
			return ok;
		})();
		switchTask = task;
		try {
			return await task;
		} finally {
			if (switchTask === task) {
				switchTask = undefined;
				switchingModel = undefined;
				queuedModel = undefined;
				ctx.ui.setWidget("splash-switch", undefined);
				ctx.ui.setStatus("splash", undefined);
			}
		}
	};

	pi.on("before_provider_request", async (event) => {
		const model = (event.payload as { model?: unknown } | null)?.model;
		if (switchTask && (model === switchingModel || model === queuedModel?.target))
			await switchTask;
	});

	pi.on("session_start", (_event, ctx) => {
		if (models.length === 0)
			ctx.ui.notify(
				`No Splash models found at ${SPLASH_MODELS_DIR}. Pull one (see the pi-splash-switch README), then restart Pi.`,
				"warning"
			);
		if (ctx.model?.provider === "splash") void switchTo(ctx.model.id, ctx);
		else if (ctx.model) void stopSplash(ctx);
	});

	pi.on("model_select", async (event, ctx) => {
		if (event.model.provider === "splash") {
			await switchTo(event.model.id, ctx);
			return;
		}
		await stopSplash(ctx);
	});

	pi.registerCommand("splash", {
		description: "Show the Splash model currently loaded and installed models",
		handler: async (_args, ctx) => {
			let loaded: string;
			try {
				loaded = execFileSync(SWITCH_SCRIPT, ["status"], {
					encoding: "utf8",
				}).trim();
			} catch (e) {
				ctx.ui.notify(`splash-switch status failed: ${e}`, "error");
				return;
			}
			const splash = ctx.modelRegistry
				.getAvailable()
				.filter((model) => model.provider === "splash")
				.map((model) => model.id);
			const lines = [loaded];
			for (const id of splash)
				lines.push(`${loaded === `loaded: ${id}` ? "▶" : " "} ${id}`);
			ctx.ui.notify(lines.join("\n"), "info");
		},
	});
}