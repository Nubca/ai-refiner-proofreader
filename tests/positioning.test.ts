import { describe, expect, it } from "vitest";
import {
	computePanelPlacement,
	constrainPanelRect,
	movePanelRect,
	resizePanelRect,
	type FloatingBounds,
} from "../src/ui/floating/positioning";

const BOUNDS: FloatingBounds = {
	left: 0,
	right: 1000,
	top: 0,
	bottom: 800,
};

describe("manual floating panel geometry", () => {
	it("fits automatic placement inside bounds smaller than normal minimums", () => {
		expect(computePanelPlacement(
			{ left: 20, top: 30, bottom: 40 },
			{ left: 10, right: 210, top: 20, bottom: 150 },
			{ width: 520, height: 220 },
		)).toEqual({
			left: 18,
			top: 28,
			width: 184,
			maxHeight: 114,
		});
	});

	it("keeps the complete panel reachable inside its bounds", () => {
		expect(constrainPanelRect({
			left: 900,
			top: 700,
			width: 300,
			height: 200,
		}, BOUNDS)).toEqual({
			left: 692,
			top: 592,
			width: 300,
			height: 200,
		});
	});

	it("shrinks below normal minimums only when the bounds require it", () => {
		expect(constrainPanelRect({
			left: -100,
			top: -100,
			width: 500,
			height: 500,
		}, {
			left: 10,
			right: 210,
			top: 20,
			bottom: 150,
		})).toEqual({
			left: 18,
			top: 28,
			width: 184,
			height: 114,
		});
	});

	it("clamps drag movement without changing panel size", () => {
		expect(movePanelRect({
			left: 100,
			top: 100,
			width: 300,
			height: 200,
		}, { x: -500, y: 1000 }, BOUNDS)).toEqual({
			left: 8,
			top: 592,
			width: 300,
			height: 200,
		});
	});

	it("resizes from the lower-right corner within available space", () => {
		expect(resizePanelRect({
			left: 100,
			top: 100,
			width: 400,
			height: 300,
		}, { x: 700, y: 700 }, BOUNDS)).toEqual({
			left: 100,
			top: 100,
			width: 892,
			height: 692,
		});
	});

	it("enforces normal minimum dimensions while resizing", () => {
		expect(resizePanelRect({
			left: 100,
			top: 100,
			width: 400,
			height: 300,
		}, { x: -1000, y: -1000 }, BOUNDS)).toEqual({
			left: 100,
			top: 100,
			width: 280,
			height: 190,
		});
	});
});
