export const FLOATING_TRACK_INTERVAL_MS = 120;
export const FLOATING_MIN_WIDTH = 280;
export const FLOATING_MAX_WIDTH = 520;
export const FLOATING_MIN_HEIGHT = 190;
export const FLOATING_EDGE_PADDING = 8;
export const FLOATING_ANCHOR_OFFSET = 10;

export interface FloatingAnchor {
	left: number;
	top: number;
	bottom: number;
}

export interface FloatingBounds {
	left: number;
	right: number;
	top: number;
	bottom: number;
}

export interface PanelPlacement {
	left: number;
	top: number;
	width: number;
	maxHeight: number;
}

export interface PanelRect {
	left: number;
	top: number;
	width: number;
	height: number;
}

export interface PanelDelta {
	x: number;
	y: number;
}

// Pure placement math: prefers sitting above the anchor, flips below when there is
// no room, and clamps into the bounds with edge padding on every side.
export function computePanelPlacement(
	anchor: FloatingAnchor,
	bounds: FloatingBounds,
	panelSize: { width: number; height: number },
): PanelPlacement {
	const maxWidth = Math.max(0, bounds.right - bounds.left - (FLOATING_EDGE_PADDING * 2));
	const maxHeight = Math.max(0, bounds.bottom - bounds.top - (FLOATING_EDGE_PADDING * 2));
	const width = Math.round(Math.min(FLOATING_MAX_WIDTH, maxWidth));

	const panelWidth = panelSize.width > 0 ? Math.min(panelSize.width, width) : width;
	const panelHeight = panelSize.height > 0 ? Math.min(panelSize.height, maxHeight) : Math.min(220, maxHeight);

	const minLeft = bounds.left + FLOATING_EDGE_PADDING;
	const maxLeft = bounds.right - panelWidth - FLOATING_EDGE_PADDING;
	const left = clamp(anchor.left, minLeft, Math.max(minLeft, maxLeft));

	const minTop = bounds.top + FLOATING_EDGE_PADDING;
	const maxTop = bounds.bottom - panelHeight - FLOATING_EDGE_PADDING;
	let top = anchor.top - panelHeight - FLOATING_ANCHOR_OFFSET;
	if (top < minTop) {
		top = anchor.bottom + FLOATING_ANCHOR_OFFSET;
	}
	top = clamp(top, minTop, Math.max(minTop, maxTop));

	return {
		left: Math.round(left),
		top: Math.round(top),
		width,
		maxHeight: Math.round(maxHeight),
	};
}

// Keeps a manually positioned panel reachable, shrinking it only when the
// available bounds cannot accommodate its current dimensions.
export function constrainPanelRect(rect: PanelRect, bounds: FloatingBounds): PanelRect {
	const limits = getPanelSizeLimits(bounds);
	const width = clamp(rect.width, limits.minWidth, limits.maxWidth);
	const height = clamp(rect.height, limits.minHeight, limits.maxHeight);
	const minLeft = bounds.left + FLOATING_EDGE_PADDING;
	const minTop = bounds.top + FLOATING_EDGE_PADDING;

	return {
		left: clamp(rect.left, minLeft, Math.max(minLeft, bounds.right - FLOATING_EDGE_PADDING - width)),
		top: clamp(rect.top, minTop, Math.max(minTop, bounds.bottom - FLOATING_EDGE_PADDING - height)),
		width,
		height,
	};
}

export function movePanelRect(rect: PanelRect, delta: PanelDelta, bounds: FloatingBounds): PanelRect {
	return constrainPanelRect({
		...rect,
		left: rect.left + delta.x,
		top: rect.top + delta.y,
	}, bounds);
}

// Resizing uses the lower-right corner, so the top-left remains fixed and the
// new size is limited by the remaining room to the right and bottom.
export function resizePanelRect(rect: PanelRect, delta: PanelDelta, bounds: FloatingBounds): PanelRect {
	const start = constrainPanelRect(rect, bounds);
	const limits = getPanelSizeLimits(bounds);
	const maxWidthAtPosition = Math.max(
		limits.minWidth,
		bounds.right - FLOATING_EDGE_PADDING - start.left,
	);
	const maxHeightAtPosition = Math.max(
		limits.minHeight,
		bounds.bottom - FLOATING_EDGE_PADDING - start.top,
	);

	return {
		left: start.left,
		top: start.top,
		width: clamp(start.width + delta.x, limits.minWidth, maxWidthAtPosition),
		height: clamp(start.height + delta.y, limits.minHeight, maxHeightAtPosition),
	};
}

export function toMountCoordinates(mountEl: HTMLElement, bounds: FloatingBounds): FloatingBounds;
export function toMountCoordinates(mountEl: HTMLElement, anchor: FloatingAnchor): FloatingAnchor;
export function toMountCoordinates(
	mountEl: HTMLElement,
	value: FloatingBounds | FloatingAnchor,
): FloatingBounds | FloatingAnchor {
	if (mountEl === activeDocument.body) {
		return value;
	}

	const mountRect = mountEl.getBoundingClientRect();
	const mountLeft = mountRect.left + window.scrollX;
	const mountTop = mountRect.top + window.scrollY;

	if ("right" in value) {
		return {
			left: value.left - mountLeft,
			right: value.right - mountLeft,
			top: value.top - mountTop,
			bottom: value.bottom - mountTop,
		};
	}

	return {
		left: value.left - mountLeft,
		top: value.top - mountTop,
		bottom: value.bottom - mountTop,
	};
}

export function getViewportBounds(): FloatingBounds {
	return {
		left: window.scrollX,
		right: window.scrollX + window.innerWidth,
		top: window.scrollY,
		bottom: window.scrollY + window.innerHeight,
	};
}

function getPanelSizeLimits(bounds: FloatingBounds): {
	minWidth: number;
	maxWidth: number;
	minHeight: number;
	maxHeight: number;
} {
	const maxWidth = Math.max(0, bounds.right - bounds.left - (FLOATING_EDGE_PADDING * 2));
	const maxHeight = Math.max(0, bounds.bottom - bounds.top - (FLOATING_EDGE_PADDING * 2));
	return {
		minWidth: Math.min(FLOATING_MIN_WIDTH, maxWidth),
		maxWidth,
		minHeight: Math.min(FLOATING_MIN_HEIGHT, maxHeight),
		maxHeight,
	};
}

function clamp(value: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, value));
}
