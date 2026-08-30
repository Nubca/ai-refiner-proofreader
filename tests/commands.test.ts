import { describe, expect, it, vi } from "vitest";
import type { Editor, Plugin } from "obsidian";
import type { Translator } from "../src/i18n";
import { registerCommands } from "../src/commands/registerCommands";
import type { RefineSelectionService } from "../src/services/RefineSelectionService";

interface CapturedCommand {
	id: string;
	editorCallback?: (editor: Editor) => Promise<void>;
}

const t: Translator = ((key: string) => key) as Translator;

describe("registerCommands", () => {
	it("registers selection, semantic refine, and direct proofreading workflows", async () => {
		const commands: CapturedCommand[] = [];
		const plugin = {
			addCommand: (command: CapturedCommand) => commands.push(command),
		};
		const service = {
			run: vi.fn(async () => undefined),
			proofread: vi.fn(async () => undefined),
		};
		const editor = {} as Editor;

		registerCommands(
			plugin as unknown as Plugin,
			service as unknown as RefineSelectionService,
			t,
		);

		expect(commands.map((command) => command.id)).toEqual([
			"refine-selection",
			"refine-selection-or-current-paragraph",
			"proofread-current-paragraph",
		]);

		await commands[0]?.editorCallback?.(editor);
		await commands[1]?.editorCallback?.(editor);
		await commands[2]?.editorCallback?.(editor);

		expect(service.run).toHaveBeenNthCalledWith(1, editor, "command");
		expect(service.run).toHaveBeenNthCalledWith(2, editor, "command", "selection-or-paragraph");
		expect(service.proofread).toHaveBeenCalledWith(editor, "command");
	});
});
