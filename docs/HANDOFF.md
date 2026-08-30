# Handoff: Obsidian Paragraph Proofreader Based on AI Refiner + Harper

## Objective

Create a low-friction proofreading workflow in Obsidian built around two complementary tools:

1. **Harper** remains the passive, always-on grammar/spelling checker.
2. A customized fork of **AI Refiner** becomes the deliberate AI proofreading/refinement tool.

The primary user experience should ultimately be:

> Place the cursor anywhere inside a paragraph → press one hotkey → immediately receive a conservative grammar/wording review in AI Refiner's existing diff preview → Apply, Retry, Copy, or Discard.

The user should **not need to manually select the paragraph** and should **not need to type "fix grammar" every time**.

The emphasis is extremely low friction while preserving user control over every AI-generated change.

---

# Environment

Target environment:

- NixOS
- Sway / Wayland
- Fish shell
- Obsidian desktop
- Codex CLI is already part of the user's development workflow.

Use native Obsidian APIs wherever possible. Do not implement this using simulated keyboard events, clipboard manipulation, `ydotool`, `wtype`, or other system-level automation for the Obsidian version.

This should be an Obsidian-native solution.

---

# Upstream Project

Use the GitHub repository:

`surdeddd/ai-refiner`

Do not rewrite AI Refiner from scratch.

Clone and inspect the current upstream repository and architecture before changing anything.

AI Refiner already provides valuable functionality we should preserve:

- floating UI
- word-level result diff
- Apply
- Retry
- Copy
- Discard
- streaming
- cancellation
- stale-result protection
- quick prompt presets
- surrounding-context support
- API providers
- local-model providers
- Codex CLI provider
- Gemini CLI provider
- settings
- tests
- lint/build infrastructure

Our goal is a **small, maintainable extension of upstream**, not a competing implementation.

Set the repository up so future upstream changes can reasonably be merged into our customized version.

Keep an `upstream` Git remote or otherwise establish an equivalent clean upstream-sync workflow.

---

# First Step: Inspect Before Modifying

Before implementing anything:

1. Clone the current AI Refiner repository.
2. Read:
   - README
   - manifest
   - package scripts
   - command registration
   - selection/range handling
   - refinement service
   - floating panel/result preview
   - quick-prompt handling
   - context extraction
   - safe replacement/staleness logic
   - tests
3. Trace the complete execution path from:
   `Obsidian command → selected text → refinement request → diff → Apply`
4. Identify the smallest architectural change that allows an arbitrary editor range to be refined instead of requiring an explicit user selection.
5. Check whether any paragraph/context utility already exists that should be reused rather than duplicated.

Do not make broad architectural changes unless there is a concrete technical reason.

After understanding the code, proceed with implementation rather than stopping merely to give me a plan.

---

# Core Design Principle

Separate **text targeting** from **text refinement**.

AI Refiner should not fundamentally care whether its target came from:

- a manual selection
- the paragraph containing the cursor
- eventually some other semantic unit

Ideally there should be a clean internal concept equivalent to:

`RefinementTarget`

containing information such as:

- source text
- start editor position
- end editor position
- document/version information necessary for stale-result protection
- optional target/source type

Do not introduce this abstraction merely for architectural aesthetics if the existing code already provides an equivalent clean mechanism.

The important requirement is that paragraph targeting should integrate into the existing refinement pipeline rather than duplicating it.

---

# Preserve Existing Behavior

Existing AI Refiner behavior must continue working.

If the user explicitly selects text:

**the exact explicit selection always wins.**

Never silently expand a non-empty selection to paragraph boundaries.

Existing API/local/CLI provider functionality must continue working.

Existing preview and replacement safety behavior must continue working.

---

# New Command 1

Add a command approximately named:

`AI Refiner: Refine selection or current paragraph`

Behavior:

### If a non-empty selection exists

Use the exact selection.

### If there is no selection

Determine the Markdown paragraph/block containing the cursor and use that as the refinement target.

Then open the normal AI Refiner floating prompt.

From there the user can:

- type an arbitrary instruction
- select Make clearer
- Shorten
- Formal tone
- Translate
- Grammar
- another custom preset

This becomes the general-purpose semantic-target command.

---

# New Command 2 — Primary Workflow

Add a separate command approximately named:

`AI Refiner: Proofread current paragraph`

This is the important command.

The user will bind this to a convenient Obsidian hotkey.

Its behavior should be:

1. Determine the target.
2. If text is explicitly selected, use the selection.
3. Otherwise obtain the paragraph containing the cursor.
4. Automatically invoke the proofreading preset.
5. Do NOT require the user to type an instruction.
6. Do NOT require a second click on "Fix grammar."
7. Send the request immediately.
8. Open AI Refiner's existing result-preview/diff UI.
9. Leave the actual note untouched until the user chooses Apply.

Desired interaction:

`cursor in paragraph → hotkey → diff appears`

That should be the entire proofreading invocation.

No unnecessary intermediate dialog.

---

# Result UX

Keep AI Refiner's existing preview/diff design rather than creating a new UI unless necessary.

The proofreading workflow should clearly allow the user to understand:

- what the original text was
- what the model proposes
- exactly what changed

Retain:

- word-level diff
- Apply
- Retry
- Copy
- Discard
- Escape/cancel
- streaming where supported

The document itself must remain unchanged until Apply is chosen.

Applying the result must replace **only the original refinement target**.

Retain AI Refiner's stale-document protections so an old AI response can never overwrite unrelated text after the note has changed.

---

# Proofreading Preset

Create or refine a preset named approximately:

`Grammar & wording`

Its model instruction should strongly favor conservative editing.

Use this intent:

> Correct grammar, spelling, punctuation, syntax, awkward wording, and obvious redundancy. Improve clarity where appropriate, but preserve the author's meaning, voice, tone, terminology, emphasis, and Markdown structure. Prefer the smallest effective edit. Do not add facts, ideas, arguments, examples, or substantive content. Do not unnecessarily rewrite sentences that are already clear. Return only the revised target text.

Pay particular attention to the phrase:

**Prefer the smallest effective edit.**

This feature is intended primarily as an intelligent proofreader, not an automatic ghostwriter.

The resulting diff should normally be sparse enough that the writer can quickly understand every proposed change.

---

# Paragraph Detection

Implement paragraph detection against the Obsidian editor/document model, not the rendered DOM and not keyboard simulation.

The basic concept is:

`cursor position → semantic Markdown block/paragraph → editor range`

At minimum handle ordinary prose paragraphs reliably.

An ordinary prose paragraph may span multiple source lines and is normally bounded by blank lines or Markdown block boundaries.

Avoid accidentally selecting neighboring unrelated blocks.

Account reasonably for common Markdown constructs such as:

- normal paragraphs
- headings
- list items
- blockquotes
- manually line-broken prose

Be careful with lists.

For example:

- Item one
- Item two
- Item three

Putting the cursor in Item Two should not automatically send all three list items merely because there is no blank line between them.

Treat individual list items as sensible semantic units when practical.

Likewise, don't merge a heading with the paragraph below it merely because of unusual source formatting.

Do not overengineer a full Markdown parser if Obsidian/CodeMirror already exposes appropriate syntax information or if a smaller reliable approach exists.

Prefer existing Obsidian/CodeMirror abstractions over custom parsing.

---

# Protected / Non-Prose Regions

Avoid automatic proofreading when the cursor is inside content where paragraph rewriting would be unsafe or nonsensical.

Examples include:

- fenced code blocks
- YAML/properties/frontmatter
- other clearly non-prose structural regions

If the cursor is in such an unsupported location and there is no explicit selection, fail gracefully with a small Obsidian notice such as:

`No prose paragraph found at the cursor.`

An explicit manual selection may retain existing AI Refiner behavior unless doing so would violate an existing safety assumption.

Inline code inside a prose paragraph should be preserved.

The proofreading prompt should tell the model not to alter Markdown syntax or code unnecessarily.

---

# Cursor on Blank Line

If the cursor is sitting on an empty/blank line with no selection, do not guess which neighboring paragraph the user means.

Show a brief notice such as:

`Place the cursor inside a paragraph to proofread it.`

This is safer and more predictable than choosing the previous or next paragraph.

---

# Selection Priority

The targeting hierarchy should be deterministic:

1. Non-empty explicit user selection
2. Current semantic paragraph/block
3. Graceful no-target notice

There should be no surprising text expansion.

---

# Hotkeys

Register the new functionality as normal Obsidian commands so the user can assign hotkeys through Obsidian's standard Hotkeys settings.

Do not hard-code a system-wide Sway keybinding in this phase.

A likely user binding is something like:

`Ctrl+Alt+G`

but leave the actual choice configurable.

The key functional requirement is that **one command invocation is sufficient to start the paragraph proofreading request**.

---

# Harper Integration

Harper should remain a separate plugin.

Do NOT fork Harper.

Do NOT merge Harper's grammar engine into AI Refiner during this phase.

Do NOT try to recreate Harper diagnostics inside AI Refiner.

The intended division of responsibility is:

### Harper

Passive, instantaneous, local grammar/spelling feedback while typing.

### Custom AI Refiner

Deliberate, deeper AI-assisted paragraph review invoked by hotkey.

The two should coexist without interfering with one another.

Harper is already installed, leave it untouched.

If it is not installed, document the simple Obsidian Community Plugin installation/configuration process, but keep any Harper changes outside this codebase.

---

# Model / Provider Architecture

Do not hardwire this feature to one AI provider.

The proofreading command should use AI Refiner's existing provider abstraction.

It should therefore continue to work with whichever compatible provider the user configures, including:

- Codex CLI
- local models
- OpenAI-compatible APIs
- existing supported cloud APIs
- other existing AI Refiner providers

If quick prompts already support provider/model pinning, preserve that capability.

It should be possible for `Grammar & wording` eventually to use a fast/cheap/local model while more demanding refinement requests use a different model.

Do not compromise that flexibility.

---

# Codex CLI Provider

Pay special attention to the existing Codex CLI integration because it is a likely initial backend on this machine.

Do not rewrite it unnecessarily.

Verify:

- executable discovery
- configurable executable path
- stdin/request handling
- cancellation
- timeout handling
- returned-text parsing
- error reporting

Since Obsidian launched graphically may not inherit the interactive Fish shell PATH, make sure the existing executable-path setting remains usable.

Do not embed machine-specific paths into source code.

---

# Settings

Reuse the existing settings system.

Add settings only when they provide clear value.

Useful configuration may include:

### Proofreading preset

Allow the instruction used by `Proofread current paragraph` to remain editable.

### Proofreading provider/model

If AI Refiner's existing quick-prompt pinning already handles this, reuse it rather than adding duplicate configuration.

### Result mode

For the dedicated proofreading command, the desired default behavior is:

**Preview/diff before replacement.**

Do not default this workflow to immediate replacement.

If the existing global setting technically permits immediate replacement, consider whether this dedicated proofreading command should enforce preview mode or have its own setting.

Favor safety/user review.

---

# Maintainability

This is intended to remain maintainable as upstream AI Refiner changes.

Therefore:

- minimize divergence
- avoid copying large upstream modules
- reuse existing services
- isolate paragraph-target logic cleanly
- add tests for new pure logic
- retain upstream coding conventions
- avoid gratuitous renaming/refactoring
- keep commits logically separated

If changing the plugin ID/name is advisable to prevent normal Obsidian updates from overwriting the custom version, assess that explicitly.

Prefer a solution that lets this custom fork coexist safely with Obsidian's plugin-update mechanism while still making future upstream merges practical.

If changing the plugin ID creates substantial problems, explain the tradeoff and choose the most maintainable solution.

---

# Testing Requirements

Add automated tests wherever the logic can reasonably be tested outside Obsidian.

At minimum test paragraph/range detection cases such as:

### Ordinary paragraph

Cursor in middle of paragraph returns exactly that paragraph.

### First paragraph

Works at beginning of file.

### Last paragraph

Works at end of file.

### Multi-line paragraph

Returns all lines belonging to that paragraph.

### Blank-line boundaries

Does not include adjacent paragraphs.

### Explicit selection

Selection takes precedence over paragraph extraction.

### List items

Cursor in one list item does not unintentionally select adjacent independent list items.

### Heading

Does not unintentionally consume unrelated paragraph content.

### Blockquote

Handles ordinary quoted prose sensibly.

### Fenced code

Automatic paragraph proofreading is rejected/skipped.

### Frontmatter

Automatic paragraph proofreading is rejected/skipped.

### Blank line

Returns no target rather than guessing.

### Document changed during request

Existing stale-result protection still prevents unsafe replacement.

Also run the entire upstream test suite to detect regressions.

---

# Manual Testing

After implementation, build and manually test in an Obsidian development/test vault if one is available.

Verify this exact flow:

1. Type a normal paragraph.
2. Leave the cursor in the middle of it.
3. Do not select anything.
4. Trigger `Proofread current paragraph`.
5. Confirm the request begins immediately.
6. Confirm the correct paragraph is used.
7. Confirm neighboring paragraphs are not included.
8. Confirm the note is not modified yet.
9. Confirm the diff preview appears.
10. Confirm Apply replaces exactly the target paragraph.
11. Confirm Discard leaves the note unchanged.
12. Confirm Retry works.
13. Modify the paragraph while a request is running and verify the stale result cannot overwrite the edited text.
14. Select arbitrary text manually and confirm explicit-selection behavior still works.
15. Verify Harper can remain enabled simultaneously without obvious conflicts.

---

# Build Quality Gate

Before considering this phase complete, run the repository's appropriate:

- install/dependency setup
- tests
- lint
- type checking
- production build

Use the project's existing package manager and scripts rather than introducing another tooling stack unnecessarily.

Fix regressions caused by our changes.

Do not suppress legitimate warnings simply to make the build green.

---

# Documentation

Update the README or create a concise local customization document explaining:

## What changed from upstream

- automatic current-paragraph targeting
- selection-or-paragraph command
- direct proofreading command
- conservative proofreading preset

## User workflow

### Passive checking
Harper runs continuously.

### Deep proofreading
Put cursor in paragraph → proofreading hotkey → inspect diff → Apply/Discard.

## Build

Document exact build commands.

## Development

Document how to run/watch the plugin during development.

## Deploy

Document how to install/deploy the custom build into an Obsidian vault.

## Upstream updates

Document the exact Git workflow for fetching and merging/rebasing future AI Refiner upstream changes into this customized fork.

---

# Git / Change Management

Use Git throughout.

Before changing source:

- verify repository status
- establish the upstream relationship
- create an appropriate feature branch

Make logical commits rather than one enormous indiscriminate commit.

A sensible structure might be:

1. paragraph targeting utility + tests
2. selection-or-paragraph integration
3. direct proofreading command
4. settings/preset adjustments
5. documentation

Adapt this if the actual architecture suggests a cleaner grouping.

Do not commit build artifacts unless upstream intentionally tracks them.

---

# Avoid Scope Creep

Do NOT initially build:

- a system-wide Sway grammar checker
- arbitrary browser text-field support
- clipboard automation
- OCR
- voice dictation changes
- a new grammar engine
- a replacement for Harper
- a standalone desktop application
- large UI redesigns
- a generic AI-agent framework

Those are potential later phases.

Phase 1 is specifically:

**Make AI Refiner exceptionally efficient for current-paragraph proofreading inside Obsidian.**

---

# Possible Future Phases

Structure the code so these could be added later, but do not implement them unless they naturally fall out of the current work.

### Phase 2 — Sentence targeting

Optional command:

`Proofread current sentence`

### Phase 3 — Markdown-block targeting

Smarter semantic handling of:

- list item
- blockquote
- callout
- table cell
- heading
- paragraph

### Phase 4 — Multiple proofreading profiles

Examples:

- Grammar only
- Grammar + clarity
- Concise
- Professional
- Preserve conversational voice
- Technical writing

### Phase 5 — Local low-latency proofreading model

Benchmark a small local model specifically for grammar/wording so the hotkey response is nearly instantaneous and has zero per-request API cost.

### Phase 6 — System-wide Linux version

Potential Sway/Wayland helper for proofreading selected text in arbitrary applications.

This should be a separate project because Wayland/application text-access constraints make it architecturally different from an Obsidian-native plugin.

---

# Definition of Done for Phase 1

The phase is complete when I can:

1. Open Obsidian.
2. Write normally while Harper provides passive grammar feedback.
3. Put the cursor anywhere inside a prose paragraph.
4. Press one configured hotkey.
5. Have AI Refiner automatically determine the paragraph.
6. Have the Grammar & Wording instruction execute without another interaction.
7. See a word-level proposed-change diff.
8. Apply, retry, copy, discard, or cancel.
9. Know that the original note cannot be overwritten by a stale result.
10. Still manually select arbitrary text and use the broader AI Refiner functionality normally.

The subjective standard is:

**Proofreading a paragraph should become almost effortless without giving AI permission to silently rewrite my writing.**

---

# Final Deliverable From This Codex Session

Do not finish with only "implemented."

At the end provide me with:

1. A concise architecture summary.
2. Files changed and why.
3. Commands/features added.
4. Important design decisions.
5. Test/lint/build results.
6. Any edge cases still unresolved.
7. Exact instructions to install/deploy into my Obsidian vault.
8. Exact instructions to assign the proofreading hotkey.
9. Recommended initial AI Refiner provider/configuration.
10. Exact Git procedure for pulling future upstream AI Refiner improvements without losing this customization.
11. Any logical next step you recommend, clearly separated from Phase 1.

Proceed conservatively, inspect existing implementations before adding new ones, reuse upstream infrastructure aggressively, and optimize for reliability, maintainability, and very low friction in actual writing.
