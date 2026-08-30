import { Notice } from "obsidian";
import type { Translator } from "../i18n";
import type { QuickPromptItem, ResultMode } from "../settings/types";
import type { ContextScope } from "../utils/context";
import { getErrorMessage, isAbortError } from "./floating/errors";
import { panelWindow } from "./floating/dom";
import {
	FLOATING_EDGE_PADDING,
	FLOATING_MIN_HEIGHT,
	FLOATING_MIN_WIDTH,
	FLOATING_TRACK_INTERVAL_MS,
	computePanelPlacement,
	constrainPanelRect,
	getViewportBounds,
	movePanelRect,
	resizePanelRect,
	toMountCoordinates,
	type FloatingAnchor,
	type FloatingBounds,
	type PanelRect,
} from "./floating/positioning";
import { ResultPane } from "./floating/ResultPane";
import { VoicePanelIntegration, type VoiceInputOptions } from "./floating/VoicePanelIntegration";

export type { FloatingAnchor, FloatingBounds } from "./floating/positioning";

interface FloatingInputOptions {
	anchor: FloatingAnchor;
	anchorResolver?: () => FloatingAnchor | null;
	boundsResolver?: () => FloatingBounds | null;
	mountEl?: HTMLElement;
	t: Translator;
	voiceInput?: VoiceInputOptions;
	presets?: QuickPromptItem[];
	resultMode: ResultMode;
	// Dedicated commands can prefill and immediately submit an instruction while
	// retaining the same cancellable panel and result preview.
	initialInstruction?: string;
	submitImmediately?: boolean;
	// The snapshotted selection, used to render the preview diff.
	originalText: string;
	// Initial context scope; changes are reported (and persisted) via the callback.
	contextScope: ContextScope;
	onContextScopeChange?: (scope: ContextScope) => void;
	// Produces the refined text; MUST NOT touch the editor. onChunk (when passed)
	// receives incremental output for the live preview.
	onSubmit: (instruction: string, signal: AbortSignal, onChunk?: (delta: string) => void) => Promise<string>;
	// Writes the refined text into the editor; throws (e.g. selection changed)
	// without closing the panel, so the result is never silently lost.
	onApply: (refinedText: string) => void;
	onClose?: () => void;
}

type PanelInteractionKind = "drag" | "resize";

interface ActivePanelInteraction {
	kind: PanelInteractionKind;
	pointerId: number;
	captureEl: HTMLElement;
	startClientX: number;
	startClientY: number;
	startRect: PanelRect;
}

// Presentation + submit state for the floating prompt. Placement math lives in
// floating/positioning.ts and everything voice in floating/VoicePanelIntegration.ts.
export class FloatingInput {
	private readonly containerEl: HTMLDivElement;
	private readonly mountEl: HTMLElement;
	private readonly inputEl: HTMLTextAreaElement;
	private readonly runButtonEl: HTMLButtonElement;
	private readonly cancelButtonEl: HTMLButtonElement;
	private readonly voice: VoicePanelIntegration | null;
	private readonly resultPane: ResultPane;
	private readonly presetButtons = new Map<string, HTMLButtonElement>();
	private readonly presets: QuickPromptItem[];
	private readonly promptsDisclosureEl: HTMLDetailsElement;
	private readonly promptsSummaryEl: HTMLElement;
	private currentAnchor: FloatingAnchor;
	private manualRect: PanelRect | null = null;
	private hasManualSize = false;
	private activePanelInteraction: ActivePanelInteraction | null = null;
	private activePresetId: string | null = null;
	private trackIntervalId: number | null = null;
	private isOpen = false;
	private isSubmitting = false;
	private patchedMountClass = false;
	private activeSubmitAbortController: AbortController | null = null;
	private pendingResult: string | null = null;

	private readonly handlePositionChange = (): void => {
		if (!this.isOpen) {
			return;
		}
		this.position();
	};

	private readonly handleOutsideClick = (event: MouseEvent): void => {
		const target = event.target;
		if (target instanceof Node && this.containerEl.contains(target)) {
			return;
		}
		this.close();
	};

	private readonly handleFocusChange = (event: FocusEvent): void => {
		const target = event.target;
		if (!(target instanceof Node)) {
			return;
		}

		if (this.containerEl.contains(target) || this.mountEl.contains(target)) {
			return;
		}

		this.close();
	};

	private readonly handleInputKeyDown = (event: KeyboardEvent): void => {
		if (event.key === "Enter" && !event.shiftKey) {
			event.preventDefault();
			void this.submit();
		}
	};

	private readonly handleHeaderPointerDown = (event: PointerEvent): void => {
		const target = event.target as Element | null;
		if (target?.closest("button, input, textarea, select, a, summary")) {
			return;
		}
		this.beginPanelInteraction("drag", event);
	};

	private readonly handleResizePointerDown = (event: PointerEvent): void => {
		this.beginPanelInteraction("resize", event);
	};

	private readonly handlePanelPointerMove = (event: PointerEvent): void => {
		const interaction = this.activePanelInteraction;
		if (!interaction || event.pointerId !== interaction.pointerId) {
			return;
		}

		const bounds = this.resolveBounds();
		if (!bounds) {
			this.endPanelInteraction();
			this.close();
			return;
		}

		const delta = {
			x: event.clientX - interaction.startClientX,
			y: event.clientY - interaction.startClientY,
		};
		this.manualRect = interaction.kind === "drag"
			? movePanelRect(interaction.startRect, delta, bounds)
			: resizePanelRect(interaction.startRect, delta, bounds);
		this.applyManualRect(bounds);
		event.preventDefault();
	};

	private readonly handlePanelPointerEnd = (event: PointerEvent): void => {
		if (event.pointerId !== this.activePanelInteraction?.pointerId) {
			return;
		}
		this.endPanelInteraction();
	};

	private readonly handleHeaderKeyDown = (event: KeyboardEvent): void => {
		if (event.target !== event.currentTarget) {
			return;
		}
		const delta = getArrowDelta(event, event.shiftKey ? 48 : 16);
		if (!delta) {
			return;
		}

		const bounds = this.resolveBounds();
		if (!bounds) {
			return;
		}
		this.manualRect = movePanelRect(this.readPanelRect(), delta, bounds);
		this.applyManualRect(bounds);
		event.preventDefault();
		event.stopPropagation();
	};

	private readonly handleResizeKeyDown = (event: KeyboardEvent): void => {
		const delta = getArrowDelta(event, event.shiftKey ? 48 : 16);
		if (!delta) {
			return;
		}

		const bounds = this.resolveBounds();
		if (!bounds) {
			return;
		}
		this.hasManualSize = true;
		this.containerEl.classList.add("is-manually-resized");
		this.manualRect = resizePanelRect(this.readPanelRect(), delta, bounds);
		this.applyManualRect(bounds);
		event.preventDefault();
		event.stopPropagation();
	};

	// Registered on activeDocument because the textarea is disabled (and unfocused)
	// while a request is running, so its own keydown handler cannot fire.
	private readonly handleGlobalKeyDown = (event: KeyboardEvent): void => {
		if (event.key !== "Escape") {
			return;
		}

		// Obsidian modals stacked above the floating input keep their own Escape.
		const target = event.target;
		if (target instanceof HTMLElement && target.closest(".modal-container")) {
			return;
		}

		event.preventDefault();
		event.stopPropagation();
		if (this.isSubmitting) {
			this.cancelActiveSubmit();
			return;
		}
		if (this.voice?.handleEscape()) {
			return;
		}
		this.close();
	};

	constructor(private readonly options: FloatingInputOptions) {
		const t = options.t;
		const win = panelWindow();
		this.currentAnchor = options.anchor;
		this.mountEl = options.mountEl ?? activeDocument.body;
		this.presets = sanitizePresets(options.presets ?? []);

		this.containerEl = win.createDiv();
		this.containerEl.className = "ai-refiner-floating-input";
		if (this.mountEl !== activeDocument.body) {
			this.containerEl.classList.add("ai-refiner-floating-input--scoped");
		}

		const headerEl = win.createDiv();
		headerEl.className = "ai-refiner-floating-input__header";
		headerEl.tabIndex = 0;
		headerEl.title = t("floating.dragHandle");
		headerEl.setAttribute("aria-label", t("floating.dragHandle"));
		headerEl.addEventListener("pointerdown", this.handleHeaderPointerDown);
		headerEl.addEventListener("keydown", this.handleHeaderKeyDown);

		const titleEl = win.createDiv();
		titleEl.className = "ai-refiner-floating-input__title";
		titleEl.textContent = t("floating.title");

		const headerMetaEl = win.createDiv();
		headerMetaEl.className = "ai-refiner-floating-input__meta";

		const hintEl = win.createDiv();
		hintEl.className = "ai-refiner-floating-input__hint";
		hintEl.textContent = t("floating.hint");
		headerMetaEl.appendChild(hintEl);

		this.voice = options.voiceInput?.enabled
			? new VoicePanelIntegration(
				{
					t,
					isPanelOpen: () => this.isOpen,
					isSubmitting: () => this.isSubmitting,
					appendTranscript: (transcript) => this.appendTranscript(transcript),
				},
				options.voiceInput,
			)
			: null;
		if (this.voice) {
			headerMetaEl.appendChild(this.voice.buttonEl);
		}

		headerEl.append(titleEl, headerMetaEl);

		const bodyEl = win.createDiv();
		bodyEl.className = "ai-refiner-floating-input__body";

		this.promptsDisclosureEl = win.createEl("details");
		this.promptsDisclosureEl.className = "ai-refiner-floating-input__prompt-disclosure";

		this.promptsSummaryEl = win.createEl("summary");
		this.promptsSummaryEl.className = "ai-refiner-floating-input__prompt-summary";
		const promptsLabelEl = win.createSpan();
		promptsLabelEl.className = "ai-refiner-floating-input__prompt-label";
		promptsLabelEl.textContent = t("floating.quickPrompts");

		const promptContentEl = win.createDiv();
		promptContentEl.className = "ai-refiner-floating-input__prompt-content";

		if (this.presets.length > 0) {
			const presetWrapEl = win.createDiv();
			presetWrapEl.className = "ai-refiner-floating-input__preset-wrap";
			for (const preset of this.presets) {
				const presetButton = win.createEl("button");
				presetButton.type = "button";
				presetButton.className = "ai-refiner-floating-input__preset";
				presetButton.textContent = preset.label;
				presetButton.addEventListener("click", () => {
					this.applyPreset(preset);
				});
				this.presetButtons.set(preset.id, presetButton);
				presetWrapEl.appendChild(presetButton);
			}
			promptContentEl.appendChild(presetWrapEl);
		}

		this.inputEl = win.createEl("textarea");
		this.inputEl.className = "ai-refiner-floating-input__instruction";
		this.inputEl.placeholder = t("floating.placeholder");
		this.inputEl.rows = 3;
		this.inputEl.value = options.initialInstruction?.trim() ?? "";
		this.inputEl.addEventListener("keydown", this.handleInputKeyDown);

		const contextRowEl = win.createDiv();
		contextRowEl.className = "ai-refiner-floating-input__context";
		const contextLabelEl = win.createSpan();
		contextLabelEl.className = "ai-refiner-floating-input__context-label";
		contextLabelEl.textContent = t("floating.context.label");
		const contextSelectEl = win.createEl("select");
		contextSelectEl.className = "dropdown ai-refiner-floating-input__context-select";
		const scopeOptions: Array<[ContextScope, string]> = [
			["selection", t("floating.context.selection")],
			["paragraph", t("floating.context.paragraph")],
			["note", t("floating.context.note")],
		];
		for (const [scope, label] of scopeOptions) {
			const optionEl = win.createEl("option");
			optionEl.value = scope;
			optionEl.textContent = label;
			contextSelectEl.appendChild(optionEl);
		}
		contextSelectEl.value = options.contextScope;
		contextSelectEl.addEventListener("change", () => {
			const value = contextSelectEl.value;
			if (value === "selection" || value === "paragraph" || value === "note") {
				options.onContextScopeChange?.(value);
			}
		});
		contextRowEl.append(contextLabelEl, contextSelectEl);
		contextRowEl.addEventListener("click", (event) => event.stopPropagation());
		contextRowEl.addEventListener("keydown", (event) => event.stopPropagation());

		this.promptsSummaryEl.append(promptsLabelEl, contextRowEl);
		promptContentEl.appendChild(this.inputEl);
		this.promptsDisclosureEl.append(this.promptsSummaryEl, promptContentEl);
		this.promptsDisclosureEl.addEventListener("toggle", () => {
			if (!this.isOpen) {
				return;
			}
			this.position();
			if (this.promptsDisclosureEl.open && !this.isSubmitting) {
				window.requestAnimationFrame(() => this.inputEl.focus());
			}
		});
		bodyEl.appendChild(this.promptsDisclosureEl);

		const actionsEl = win.createDiv();
		actionsEl.className = "ai-refiner-floating-input__actions";

		this.cancelButtonEl = win.createEl("button");
		this.cancelButtonEl.type = "button";
		this.cancelButtonEl.className = "ai-refiner-floating-input__button ai-refiner-floating-input__button--ghost";
		this.cancelButtonEl.textContent = t("floating.cancel");
		this.cancelButtonEl.addEventListener("click", () => {
			if (this.isSubmitting) {
				this.cancelActiveSubmit();
				return;
			}
			this.close();
		});

		this.runButtonEl = win.createEl("button");
		this.runButtonEl.type = "button";
		this.runButtonEl.className = "ai-refiner-floating-input__button ai-refiner-floating-input__button--primary";
		this.runButtonEl.textContent = t("floating.run");
		this.runButtonEl.addEventListener("click", () => {
			void this.submit();
		});

		actionsEl.append(this.cancelButtonEl, this.runButtonEl);
		this.resultPane = new ResultPane(t, {
			onApply: () => this.applyPendingResult(),
			onRetry: () => {
				this.resultPane.hide();
				this.pendingResult = null;
				void this.submit();
			},
			onCopy: () => {
				void this.copyPendingResult();
			},
			onDiscard: () => this.close(),
		});
		bodyEl.append(actionsEl, this.resultPane.containerEl);

		const resizeHandleEl = win.createEl("button");
		resizeHandleEl.type = "button";
		resizeHandleEl.className = "ai-refiner-floating-input__resize-handle";
		resizeHandleEl.title = t("floating.resizeHandle");
		resizeHandleEl.setAttribute("aria-label", t("floating.resizeHandle"));
		resizeHandleEl.addEventListener("pointerdown", this.handleResizePointerDown);
		resizeHandleEl.addEventListener("keydown", this.handleResizeKeyDown);

		this.containerEl.append(headerEl, bodyEl, resizeHandleEl);
	}

	open(): void {
		if (this.isOpen) {
			return;
		}

		this.isOpen = true;
		this.prepareMountElement();
		this.mountEl.appendChild(this.containerEl);
		this.position();
		window.requestAnimationFrame(() => this.position());

		window.addEventListener("resize", this.handlePositionChange);
		window.addEventListener("scroll", this.handlePositionChange, true);
		activeDocument.addEventListener("mousedown", this.handleOutsideClick, true);
		activeDocument.addEventListener("focusin", this.handleFocusChange, true);
		activeDocument.addEventListener("keydown", this.handleGlobalKeyDown, true);

		this.trackIntervalId = window.setInterval(() => this.position(), FLOATING_TRACK_INTERVAL_MS);

		if (this.options.submitImmediately) {
			void this.submit();
		} else {
			this.promptsSummaryEl.focus();
		}
	}

	close(options: { force?: boolean } = {}): void {
		if (!this.isOpen) {
			return;
		}
		if (this.isSubmitting && !options.force) {
			return;
		}

		if (this.isSubmitting && options.force) {
			this.cancelActiveSubmit();
		}

		this.isOpen = false;
		this.endPanelInteraction();
		window.removeEventListener("resize", this.handlePositionChange);
		window.removeEventListener("scroll", this.handlePositionChange, true);
		activeDocument.removeEventListener("mousedown", this.handleOutsideClick, true);
		activeDocument.removeEventListener("focusin", this.handleFocusChange, true);
		activeDocument.removeEventListener("keydown", this.handleGlobalKeyDown, true);
		if (this.trackIntervalId !== null) {
			window.clearInterval(this.trackIntervalId);
			this.trackIntervalId = null;
		}

		// Stops recording, aborts an in-flight transcription (so its late resolution
		// can't write into a detached textarea), and releases the microphone.
		this.voice?.dispose();
		this.containerEl.remove();
		this.restoreMountElement();
		this.options.onClose?.();
	}

	forceClose(): void {
		this.close({ force: true });
	}

	isSubmittingRequest(): boolean {
		return this.isSubmitting;
	}

	private async submit(): Promise<void> {
		if (this.isSubmitting) {
			return;
		}

		const instruction = this.inputEl.value.trim();
		if (!instruction) {
			new Notice(this.options.t("notice.enterInstruction"));
			this.promptsDisclosureEl.open = true;
			this.inputEl.focus();
			return;
		}

		this.setSubmittingState(true);
		const abortController = new AbortController();
		this.activeSubmitAbortController = abortController;
		let refinedText: string | null = null;

		// Live streaming preview: only meaningful in preview mode, where the result
		// pane exists to show it. Chunks arriving after abort/close are ignored.
		let streamedText = "";
		const onChunk = this.options.resultMode === "preview"
			? (delta: string): void => {
				if (abortController.signal.aborted || !this.isOpen) {
					return;
				}
				streamedText += delta;
				this.resultPane.setStreamingText(streamedText);
				this.resultPane.show();
			}
			: undefined;

		try {
			const result = await this.options.onSubmit(instruction, abortController.signal, onChunk);
			if (!abortController.signal.aborted) {
				refinedText = result;
			}
		} catch (error: unknown) {
			if (!isAbortError(error)) {
				new Notice(getErrorMessage(error, this.options.t));
			}
		} finally {
			if (this.activeSubmitAbortController === abortController) {
				this.activeSubmitAbortController = null;
			}
			if (this.isOpen) {
				this.setSubmittingState(false);
				if (refinedText === null) {
					// Failed/cancelled: drop any partial streamed output.
					this.resultPane.hide();
					this.inputEl.focus();
				}
			}
		}

		if (refinedText === null || !this.isOpen) {
			return;
		}

		if (this.options.resultMode === "replace") {
			this.pendingResult = refinedText;
			this.applyPendingResult();
			return;
		}

		this.showResult(refinedText);
	}

	private showResult(refinedText: string): void {
		this.pendingResult = refinedText;
		this.resultPane.setContent(this.options.originalText, refinedText);
		this.resultPane.show();
		this.position();
	}

	// Apply may fail (the document changed while previewing); the panel stays open
	// so the result can still be copied instead of being lost.
	private applyPendingResult(): void {
		const refinedText = this.pendingResult;
		if (refinedText === null) {
			return;
		}

		try {
			this.options.onApply(refinedText);
		} catch (error: unknown) {
			new Notice(getErrorMessage(error, this.options.t));
			return;
		}
		this.close({ force: true });
	}

	private async copyPendingResult(): Promise<void> {
		if (this.pendingResult === null) {
			return;
		}

		try {
			await navigator.clipboard.writeText(this.pendingResult);
			new Notice(this.options.t("notice.copiedToClipboard"));
		} catch {
			new Notice(this.options.t("error.refineRequestFailedFallback"));
		}
	}

	private position(): void {
		if (!this.mountEl.isConnected) {
			this.close();
			return;
		}

		const bounds = this.resolveBounds();
		if (!bounds) {
			this.close();
			return;
		}
		this.applyBoundsConstraints(bounds);

		if (this.manualRect) {
			this.applyManualRect(bounds);
			return;
		}

		const anchor = this.resolveAnchor();
		const rect = this.containerEl.getBoundingClientRect();
		const placement = computePanelPlacement(anchor, bounds, { width: rect.width, height: rect.height });

		this.containerEl.style.width = `${placement.width}px`;
		this.containerEl.style.removeProperty("height");
		this.containerEl.style.maxHeight = `${placement.maxHeight}px`;
		this.containerEl.style.left = `${placement.left}px`;
		this.containerEl.style.top = `${placement.top}px`;
	}

	private beginPanelInteraction(kind: PanelInteractionKind, event: PointerEvent): void {
		if (!this.isOpen || event.button !== 0 || this.activePanelInteraction) {
			return;
		}

		const bounds = this.resolveBounds();
		if (!bounds) {
			return;
		}

		const startRect = constrainPanelRect(this.readPanelRect(), bounds);
		const captureEl = event.currentTarget as HTMLElement;
		captureEl.setPointerCapture(event.pointerId);
		this.manualRect = startRect;
		if (kind === "resize") {
			this.hasManualSize = true;
			this.containerEl.classList.add("is-manually-resized");
		}
		this.activePanelInteraction = {
			kind,
			pointerId: event.pointerId,
			captureEl,
			startClientX: event.clientX,
			startClientY: event.clientY,
			startRect,
		};
		this.containerEl.classList.add(kind === "drag" ? "is-dragging" : "is-resizing");
		activeDocument.addEventListener("pointermove", this.handlePanelPointerMove, true);
		activeDocument.addEventListener("pointerup", this.handlePanelPointerEnd, true);
		activeDocument.addEventListener("pointercancel", this.handlePanelPointerEnd, true);
		event.preventDefault();
		event.stopPropagation();
	}

	private endPanelInteraction(): void {
		const interaction = this.activePanelInteraction;
		if (!interaction) {
			return;
		}
		if (interaction.captureEl.hasPointerCapture(interaction.pointerId)) {
			interaction.captureEl.releasePointerCapture(interaction.pointerId);
		}
		this.activePanelInteraction = null;
		this.containerEl.classList.remove("is-dragging", "is-resizing");
		activeDocument.removeEventListener("pointermove", this.handlePanelPointerMove, true);
		activeDocument.removeEventListener("pointerup", this.handlePanelPointerEnd, true);
		activeDocument.removeEventListener("pointercancel", this.handlePanelPointerEnd, true);
	}

	private readPanelRect(): PanelRect {
		const rect = this.containerEl.getBoundingClientRect();
		const styleLeft = Number.parseFloat(this.containerEl.style.left);
		const styleTop = Number.parseFloat(this.containerEl.style.top);
		return {
			left: Number.isFinite(styleLeft) ? styleLeft : 0,
			top: Number.isFinite(styleTop) ? styleTop : 0,
			width: rect.width,
			height: rect.height,
		};
	}

	private applyManualRect(bounds: FloatingBounds): void {
		if (!this.manualRect) {
			return;
		}

		const measured = this.containerEl.getBoundingClientRect();
		const nextRect = constrainPanelRect({
			left: this.manualRect.left,
			top: this.manualRect.top,
			width: this.hasManualSize ? this.manualRect.width : measured.width,
			height: this.hasManualSize ? this.manualRect.height : measured.height,
		}, bounds);
		this.manualRect = nextRect;
		this.containerEl.style.left = `${Math.round(nextRect.left)}px`;
		this.containerEl.style.top = `${Math.round(nextRect.top)}px`;
		this.containerEl.style.width = `${Math.round(nextRect.width)}px`;
		if (this.hasManualSize) {
			this.containerEl.style.height = `${Math.round(nextRect.height)}px`;
		}
	}

	private applyBoundsConstraints(bounds: FloatingBounds): void {
		const availableWidth = Math.max(0, bounds.right - bounds.left - (FLOATING_EDGE_PADDING * 2));
		const availableHeight = Math.max(0, bounds.bottom - bounds.top - (FLOATING_EDGE_PADDING * 2));
		this.containerEl.style.minWidth = `${Math.min(FLOATING_MIN_WIDTH, availableWidth)}px`;
		this.containerEl.style.maxWidth = `${availableWidth}px`;
		this.containerEl.style.minHeight = `${Math.min(FLOATING_MIN_HEIGHT, availableHeight)}px`;
		this.containerEl.style.maxHeight = `${availableHeight}px`;
	}

	private resolveAnchor(): FloatingAnchor {
		const nextAnchor = this.options.anchorResolver?.();
		if (nextAnchor) {
			this.currentAnchor = nextAnchor;
		}
		return toMountCoordinates(this.mountEl, this.currentAnchor);
	}

	private resolveBounds(): FloatingBounds | null {
		const bounds = this.options.boundsResolver?.();
		if (bounds) {
			return toMountCoordinates(this.mountEl, bounds);
		}
		if (this.options.boundsResolver) {
			return null;
		}

		return toMountCoordinates(this.mountEl, getViewportBounds());
	}

	private setSubmittingState(value: boolean): void {
		this.isSubmitting = value;
		this.inputEl.disabled = value;
		this.cancelButtonEl.disabled = false;
		this.runButtonEl.disabled = value;
		this.voice?.setDisabled(value);
		this.resultPane.setDisabled(value);
		for (const presetButton of this.presetButtons.values()) {
			presetButton.disabled = value;
		}
		this.runButtonEl.textContent = value ? this.options.t("floating.running") : this.options.t("floating.run");
		this.cancelButtonEl.textContent = value ? this.options.t("floating.cancelRunning") : this.options.t("floating.cancel");
	}

	private cancelActiveSubmit(): void {
		const controller = this.activeSubmitAbortController;
		if (!controller || controller.signal.aborted) {
			return;
		}
		controller.abort();
	}

	private applyPreset(preset: QuickPromptItem): void {
		this.inputEl.value = preset.instruction;
		this.activePresetId = preset.id;
		this.syncPresetUi();
		this.promptsDisclosureEl.open = false;
		this.runButtonEl.focus();
	}

	private syncPresetUi(): void {
		for (const [id, element] of this.presetButtons.entries()) {
			element.classList.toggle("is-active", id === this.activePresetId);
		}
	}

	private appendTranscript(transcript: string): void {
		const cleanTranscript = transcript.trim();
		if (!cleanTranscript) {
			return;
		}

		const current = this.inputEl.value;
		if (!current.trim()) {
			this.inputEl.value = cleanTranscript;
		} else {
			const separator = /[\s\n]$/.test(current) ? "" : " ";
			this.inputEl.value = `${current}${separator}${cleanTranscript}`;
		}
		this.promptsDisclosureEl.open = true;
		this.inputEl.focus();
		this.inputEl.setSelectionRange(this.inputEl.value.length, this.inputEl.value.length);
	}

	private prepareMountElement(): void {
		if (this.mountEl === activeDocument.body) {
			return;
		}

		const computedPosition = window.getComputedStyle(this.mountEl).position;
		if (computedPosition === "static") {
			this.mountEl.classList.add("ai-refiner-floating-mount");
			this.patchedMountClass = true;
		}
	}

	private restoreMountElement(): void {
		if (!this.patchedMountClass) {
			return;
		}

		this.mountEl.classList.remove("ai-refiner-floating-mount");
		this.patchedMountClass = false;
	}
}

function getArrowDelta(event: KeyboardEvent, amount: number): { x: number; y: number } | null {
	switch (event.key) {
		case "ArrowLeft":
			return { x: -amount, y: 0 };
		case "ArrowRight":
			return { x: amount, y: 0 };
		case "ArrowUp":
			return { x: 0, y: -amount };
		case "ArrowDown":
			return { x: 0, y: amount };
		default:
			return null;
	}
}

function sanitizePresets(presets: QuickPromptItem[]): QuickPromptItem[] {
	const result: QuickPromptItem[] = [];
	const seen = new Set<string>();
	for (const preset of presets) {
		const id = preset.id.trim();
		const label = preset.label.trim();
		const instruction = preset.instruction.trim();
		if (!id || !label || !instruction || seen.has(id)) {
			continue;
		}

		seen.add(id);
		result.push({
			id,
			label,
			instruction,
		});
	}
	return result;
}
