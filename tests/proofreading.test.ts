import { describe, expect, it, vi } from "vitest";
import type { Editor } from "obsidian";
import { createTranslator } from "../src/i18n";
import { RefineSelectionService } from "../src/services/RefineSelectionService";
import { DEFAULT_SETTINGS, mergeSettings } from "../src/settings/defaults";

describe("RefineSelectionService.proofread", () => {
	it("uses the configured grammar prompt, automatic submission, and preview mode", async () => {
		const settings = mergeSettings({
			...DEFAULT_SETTINGS,
			resultMode: "replace",
			quickPrompts: {
				custom: [],
				hiddenBuiltInIds: ["fix-grammar"],
				builtInOverrides: [{
					id: "fix-grammar",
					label: "Proofread",
					instruction: "Make only necessary corrections.",
					providerId: "ollama-local",
					model: "qwen",
				}],
			},
		});
		const service = new RefineSelectionService(
			() => settings,
			() => createTranslator("en"),
			() => "en-US",
		);
		const run = vi.spyOn(service, "run").mockResolvedValue();
		const editor = {} as Editor;

		await service.proofread(editor, "command");

		expect(run).toHaveBeenCalledWith(editor, "command", "selection-or-paragraph", {
			initialPrompt: {
				id: "fix-grammar",
				label: "Proofread",
				instruction: "Make only necessary corrections.",
				providerId: "ollama-local",
				model: "qwen",
			},
			resultMode: "preview",
			submitImmediately: true,
			workflow: "proofread",
		});
	});
});
