import type { EditorPosition } from "obsidian";

export type RefinementTargetSource = "selection" | "paragraph";

export interface RefinementTarget {
	text: string;
	from: EditorPosition;
	to: EditorPosition;
	source: RefinementTargetSource;
}

export interface ExplicitSelection {
	text: string;
	from: EditorPosition;
	to: EditorPosition;
}

export type NoRefinementTargetReason = "blank-line" | "unsupported";

export type RefinementTargetResolution =
	| { target: RefinementTarget; reason?: never }
	| { target: null; reason: NoRefinementTargetReason };

interface LineRange {
	fromLine: number;
	toLine: number;
}

interface ListMarker {
	indent: number;
}

interface FenceMarker {
	character: "`" | "~";
	length: number;
	remainder: string;
}

/**
 * Resolves the exact text range to refine. An explicit non-empty selection is
 * always returned unchanged, including inside Markdown regions that automatic
 * targeting deliberately rejects.
 */
export function resolveRefinementTarget(
	lines: string[],
	cursor: EditorPosition,
	selection?: ExplicitSelection | null,
): RefinementTargetResolution {
	if (selection?.text.length) {
		return {
			target: {
				text: selection.text,
				from: clonePosition(selection.from),
				to: clonePosition(selection.to),
				source: "selection",
			},
		};
	}

	if (lines.length === 0) {
		return { target: null, reason: "blank-line" };
	}

	const cursorLine = clamp(cursor.line, 0, lines.length - 1);
	const currentLine = lines[cursorLine] ?? "";
	if (currentLine.trim().length === 0) {
		return { target: null, reason: "blank-line" };
	}

	if (isInsideFrontmatter(lines, cursorLine) || isInsideFencedCode(lines, cursorLine)) {
		return { target: null, reason: "unsupported" };
	}

	const range = resolveSupportedRange(lines, cursorLine);
	if (!range) {
		return { target: null, reason: "unsupported" };
	}

	return {
		target: {
			text: lines.slice(range.fromLine, range.toLine + 1).join("\n"),
			from: { line: range.fromLine, ch: 0 },
			to: { line: range.toLine, ch: (lines[range.toLine] ?? "").length },
			source: "paragraph",
		},
	};
}

function resolveSupportedRange(lines: string[], cursorLine: number): LineRange | null {
	const setextHeading = resolveSetextHeading(lines, cursorLine);
	if (setextHeading) {
		return setextHeading;
	}

	const line = lines[cursorLine] ?? "";
	if (isAtxHeading(line)) {
		return { fromLine: cursorLine, toLine: cursorLine };
	}
	if (isUnsupportedStructuralLine(line)) {
		return null;
	}

	const quoteContent = getBlockquoteContent(line);
	if (quoteContent !== null) {
		return resolveBlockquoteRange(lines, cursorLine, quoteContent);
	}

	const listStart = findContainingListItemStart(lines, cursorLine);
	if (listStart !== null) {
		return resolveListItemRange(lines, listStart);
	}

	return resolveProseRange(lines, cursorLine);
}

function resolveProseRange(lines: string[], cursorLine: number): LineRange {
	let fromLine = cursorLine;
	while (fromLine > 0 && isProseContinuation(lines[fromLine - 1] ?? "")) {
		fromLine -= 1;
	}

	let toLine = cursorLine;
	while (toLine < lines.length - 1 && isProseContinuation(lines[toLine + 1] ?? "")) {
		toLine += 1;
	}

	return { fromLine, toLine };
}

function resolveBlockquoteRange(lines: string[], cursorLine: number, currentContent: string): LineRange | null {
	if (currentContent.trim().length === 0 || isUnsupportedStructuralLine(currentContent)) {
		return null;
	}

	if (isAtxHeading(currentContent) || parseListMarker(currentContent)) {
		return { fromLine: cursorLine, toLine: cursorLine };
	}

	let fromLine = cursorLine;
	while (fromLine > 0 && isQuotedProseLine(lines[fromLine - 1] ?? "")) {
		fromLine -= 1;
	}

	let toLine = cursorLine;
	while (toLine < lines.length - 1 && isQuotedProseLine(lines[toLine + 1] ?? "")) {
		toLine += 1;
	}

	return { fromLine, toLine };
}

function isQuotedProseLine(line: string): boolean {
	const content = getBlockquoteContent(line);
	return content !== null
		&& content.trim().length > 0
		&& !isAtxHeading(content)
		&& !parseListMarker(content)
		&& !isUnsupportedStructuralLine(content);
}

function findContainingListItemStart(lines: string[], cursorLine: number): number | null {
	for (let lineIndex = cursorLine; lineIndex >= 0; lineIndex -= 1) {
		const line = lines[lineIndex] ?? "";
		const marker = parseListMarker(line);
		if (marker) {
			return lineIndex;
		}

		if (line.trim().length === 0 || isHardBlockBoundary(line)) {
			return null;
		}
	}

	return null;
}

function resolveListItemRange(lines: string[], fromLine: number): LineRange {
	const marker = parseListMarker(lines[fromLine] ?? "");
	if (!marker) {
		return { fromLine, toLine: fromLine };
	}

	let toLine = fromLine;
	for (let lineIndex = fromLine + 1; lineIndex < lines.length; lineIndex += 1) {
		const line = lines[lineIndex] ?? "";
		if (line.trim().length === 0 || isNonListBlockBoundary(line) || isUnsupportedStructuralLine(line)) {
			break;
		}

		const nextMarker = parseListMarker(line);
		if (nextMarker && nextMarker.indent <= marker.indent) {
			break;
		}
		toLine = lineIndex;
	}

	return { fromLine, toLine };
}

function resolveSetextHeading(lines: string[], cursorLine: number): LineRange | null {
	const current = lines[cursorLine] ?? "";
	if (isSetextUnderline(current) && cursorLine > 0) {
		const previous = lines[cursorLine - 1] ?? "";
		if (isSetextHeadingText(previous)) {
			return { fromLine: cursorLine - 1, toLine: cursorLine };
		}
	}

	const next = lines[cursorLine + 1];
	if (next !== undefined && isSetextUnderline(next) && isSetextHeadingText(current)) {
		return { fromLine: cursorLine, toLine: cursorLine + 1 };
	}

	return null;
}

function isSetextHeadingText(line: string): boolean {
	return line.trim().length > 0
		&& !isHardBlockBoundary(line)
		&& !isUnsupportedStructuralLine(line);
}

function isProseContinuation(line: string): boolean {
	return line.trim().length > 0
		&& !isHardBlockBoundary(line)
		&& !isUnsupportedStructuralLine(line)
		&& !isSetextUnderline(line);
}

function isHardBlockBoundary(line: string): boolean {
	return isNonListBlockBoundary(line) || parseListMarker(line) !== null;
}

function isNonListBlockBoundary(line: string): boolean {
	return isAtxHeading(line)
		|| getBlockquoteContent(line) !== null
		|| parseFenceMarker(line) !== null;
}

function isUnsupportedStructuralLine(line: string): boolean {
	const trimmed = line.trim();
	return isThematicBreak(trimmed)
		|| /^\|?(?:\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?$/.test(trimmed)
		|| /^%%/.test(trimmed)
		|| /^\[![^\]]+\]/.test(trimmed);
}

function isInsideFrontmatter(lines: string[], cursorLine: number): boolean {
	if ((lines[0] ?? "").trim() !== "---") {
		return false;
	}

	for (let lineIndex = 1; lineIndex < lines.length; lineIndex += 1) {
		if (/^(?:---|\.\.\.)\s*$/.test((lines[lineIndex] ?? "").trim())) {
			return cursorLine <= lineIndex;
		}
	}

	// An unclosed properties block is unsafe all the way to the end of the note.
	return true;
}

function isInsideFencedCode(lines: string[], cursorLine: number): boolean {
	let openFence: FenceMarker | null = null;
	for (let lineIndex = 0; lineIndex <= cursorLine; lineIndex += 1) {
		const marker = parseFenceMarker(lines[lineIndex] ?? "");
		if (marker) {
			if (openFence && isClosingFence(marker, openFence)) {
				if (lineIndex === cursorLine) {
					return true;
				}
				openFence = null;
			} else if (!openFence) {
				openFence = marker;
			}
		}

		if (lineIndex === cursorLine) {
			return openFence !== null;
		}
	}

	return false;
}

function parseFenceMarker(line: string): FenceMarker | null {
	// Container prefixes are allowed so fenced code nested in blockquotes or list
	// items is rejected just as conservatively as a top-level fence.
	const match = /^[ \t]*(?:>[ \t]*)*(`{3,}|~{3,})(.*)$/.exec(line);
	const marker = match?.[1];
	if (!marker) {
		return null;
	}

	const character = marker[0];
	if (character !== "`" && character !== "~") {
		return null;
	}

	return {
		character,
		length: marker.length,
		remainder: match?.[2] ?? "",
	};
}

function isClosingFence(candidate: FenceMarker, openFence: FenceMarker): boolean {
	return candidate.character === openFence.character
		&& candidate.length >= openFence.length
		&& candidate.remainder.trim().length === 0;
}

function parseListMarker(line: string): ListMarker | null {
	const match = /^([ \t]*)(?:[-+*]|\d+[.)])(?:[ \t]+|$)/.exec(line);
	if (!match) {
		return null;
	}

	return { indent: countIndent(match[1] ?? "") };
}

function countIndent(value: string): number {
	let indent = 0;
	for (const character of value) {
		indent += character === "\t" ? 4 : 1;
	}
	return indent;
}

function getBlockquoteContent(line: string): string | null {
	const match = /^\s{0,3}>[ \t]?(.*)$/.exec(line);
	return match ? (match[1] ?? "") : null;
}

function isAtxHeading(line: string): boolean {
	return /^\s{0,3}#{1,6}(?:[ \t]+|$)/.test(line);
}

function isSetextUnderline(line: string): boolean {
	return /^\s{0,3}(?:=+|-+)\s*$/.test(line);
}

function isThematicBreak(trimmedLine: string): boolean {
	return /^(?:\*\s*){3,}$/.test(trimmedLine)
		|| /^(?:-\s*){3,}$/.test(trimmedLine)
		|| /^(?:_\s*){3,}$/.test(trimmedLine);
}

function clonePosition(position: EditorPosition): EditorPosition {
	return { line: position.line, ch: position.ch };
}

function clamp(value: number, minimum: number, maximum: number): number {
	return Math.max(minimum, Math.min(value, maximum));
}
