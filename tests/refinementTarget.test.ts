import { describe, expect, it } from "vitest";
import {
	resolveRefinementTarget,
	type RefinementTarget,
} from "../src/utils/refinementTarget";

function noteLines(note: string): string[] {
	return note.split("\n");
}

function targetFor(note: string, line: number, ch = 0): RefinementTarget | null {
	return resolveRefinementTarget(noteLines(note), { line, ch }).target;
}

describe("resolveRefinementTarget", () => {
	it("returns an ordinary paragraph containing the cursor", () => {
		const target = targetFor("Before.\n\nTarget paragraph.\n\nAfter.", 2, 7);

		expect(target).toEqual({
			text: "Target paragraph.",
			from: { line: 2, ch: 0 },
			to: { line: 2, ch: "Target paragraph.".length },
			source: "paragraph",
		});
	});

	it("handles the first and last paragraphs at document edges", () => {
		expect(targetFor("First.\n\nLast.", 0)?.text).toBe("First.");
		expect(targetFor("First.\n\nLast.", 2)?.text).toBe("Last.");
	});

	it("returns every source line in a manually wrapped paragraph", () => {
		const target = targetFor("Line one  \nline two\nline three.\n\nNext.", 1);

		expect(target?.text).toBe("Line one  \nline two\nline three.");
		expect(target?.from).toEqual({ line: 0, ch: 0 });
		expect(target?.to).toEqual({ line: 2, ch: "line three.".length });
	});

	it("does not cross blank-line paragraph boundaries", () => {
		expect(targetFor("One.\n\nTwo.\n\nThree.", 2)?.text).toBe("Two.");
	});

	it("gives an explicit selection exact priority over automatic targeting", () => {
		const resolution = resolveRefinementTarget(
			noteLines("```ts\nconst unsafe = true;\n```"),
			{ line: 1, ch: 3 },
			{
				text: "unsafe",
				from: { line: 1, ch: 6 },
				to: { line: 1, ch: 12 },
			},
		);

		expect(resolution.target).toEqual({
			text: "unsafe",
			from: { line: 1, ch: 6 },
			to: { line: 1, ch: 12 },
			source: "selection",
		});
	});

	it("targets one list item without adjacent items", () => {
		const note = "- Item one\n- Item two\n  continuation\n- Item three";

		expect(targetFor(note, 1)?.text).toBe("- Item two\n  continuation");
		expect(targetFor(note, 2)?.text).toBe("- Item two\n  continuation");
	});

	it("keeps nested list content with its containing item", () => {
		const note = "- Parent\n  - Nested one\n  - Nested two\n- Sibling";

		expect(targetFor(note, 0)?.text).toBe("- Parent\n  - Nested one\n  - Nested two");
		expect(targetFor(note, 1)?.text).toBe("  - Nested one");
	});

	it("targets an ATX heading without consuming following prose", () => {
		const note = "# Heading\nParagraph without an intervening blank line.";

		expect(targetFor(note, 0)?.text).toBe("# Heading");
		expect(targetFor(note, 1)?.text).toBe("Paragraph without an intervening blank line.");
	});

	it("treats both lines of a Setext heading as one block", () => {
		const note = "Heading\n=======\nFollowing prose.";

		expect(targetFor(note, 0)?.text).toBe("Heading\n=======");
		expect(targetFor(note, 1)?.text).toBe("Heading\n=======");
	});

	it("targets ordinary blockquoted prose without neighboring blocks", () => {
		const note = "> Quoted line one.\n> Quoted line two.\n>\n> Next quoted paragraph.";

		expect(targetFor(note, 1)?.text).toBe("> Quoted line one.\n> Quoted line two.");
		expect(targetFor(note, 3)?.text).toBe("> Next quoted paragraph.");
	});

	it("rejects fenced code for backtick and tilde fences", () => {
		for (const note of ["```ts\nconst x = 1;\n```", "~~~sh\necho hi\n~~~"]) {
			expect(resolveRefinementTarget(noteLines(note), { line: 1, ch: 1 })).toEqual({
				target: null,
				reason: "unsupported",
			});
		}
	});

	it("rejects fenced code nested in a blockquote", () => {
		const note = "> ```ts\n> const x = 1;\n> ```";

		expect(resolveRefinementTarget(noteLines(note), { line: 1, ch: 3 }).reason).toBe("unsupported");
	});

	it("rejects frontmatter, including an unclosed properties block", () => {
		const closed = "---\ntitle: Example\n---\nBody.";
		const unclosed = "---\ntitle: Example\nBody.";

		expect(resolveRefinementTarget(noteLines(closed), { line: 1, ch: 2 }).reason).toBe("unsupported");
		expect(targetFor(closed, 3)?.text).toBe("Body.");
		expect(resolveRefinementTarget(noteLines(unclosed), { line: 2, ch: 2 }).reason).toBe("unsupported");
	});

	it("returns no target on a blank line instead of guessing", () => {
		expect(resolveRefinementTarget(noteLines("Before.\n  \nAfter."), { line: 1, ch: 1 })).toEqual({
			target: null,
			reason: "blank-line",
		});
	});

	it("preserves inline code as part of prose", () => {
		expect(targetFor("Use `npm test` before committing.", 0)?.text).toBe(
			"Use `npm test` before committing.",
		);
	});
});
