import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parsePhaseLine, discoverSplashModels } from "./index.ts";

test("parsePhaseLine matches Splash server status lines", () => {
	assert.deepEqual(parsePhaseLine("00:00:01 Stopping · running requests get up to 5 s to finish"), {
		phase: "stopping",
	});
	assert.deepEqual(parsePhaseLine("00:00:02 Loading · unsloth/Qwen4-35B-A3B-GGUF:UD-Q4_K_M"), {
		phase: "loading",
		model: "unsloth/Qwen4-35B-A3B-GGUF:UD-Q4_K_M",
	});
	assert.deepEqual(parsePhaseLine("00:00:03 Warming up · 2 of 5 steps"), {
		phase: "warming",
		stepsDone: 2,
		steps: 5,
	});
	assert.deepEqual(parsePhaseLine("00:00:04 Ready · unsloth/Qwen4-35B-A3B-GGUF:UD-Q4_K_M · context 1048576 · http://127.0.0.1:8000"), {
		phase: "ready",
		model: "unsloth/Qwen4-35B-A3B-GGUF:UD-Q4_K_M",
	});
});

test("parsePhaseLine ignores normal traffic and error lines", () => {
	assert.equal(parsePhaseLine("00:06:34 Started · request 10 · input 14,582 · cached 14,496"), null);
	assert.equal(parsePhaseLine("00:06:35 Done · request 10 · output 228 · 0 errors"), null);
	assert.equal(parsePhaseLine("00:06:36 Error · POST /v1/chat/completions 500 · server.py:1"), null);
});

test("discoverSplashModels reads model folders", async () => {
	const dir = await mkdtemp(join(tmpdir(), "splash-models-"));
	try {
		const leaf = join(dir, "unsloth", "Qwen4-35B-A3B-GGUF:UD-Q4_K_M");
		await mkdir(leaf, { recursive: true });
		await writeFile(
			join(leaf, "config.json"),
			JSON.stringify({ text_config: { max_position_embeddings: 1048576 } })
		);
		await writeFile(
			join(leaf, "model.json"),
			JSON.stringify({ reasoning: { thinks: true }, vision_format: "gguf" })
		);
		await mkdir(join(dir, ".metadata"), { recursive: true });
		await mkdir(join(dir, "broken", "NoFiles"), { recursive: true });

		assert.deepEqual(await discoverSplashModels(dir), [
			{
				id: "unsloth/Qwen4-35B-A3B-GGUF:UD-Q4_K_M",
				reasoning: true,
				vision: true,
				contextWindow: 1048576,
			},
		]);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});

test("discoverSplashModels returns empty for a missing directory", async () => {
	assert.deepEqual(await discoverSplashModels("/nonexistent/splash/models"), []);
});