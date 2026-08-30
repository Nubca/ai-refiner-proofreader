# AI Refiner Proofreader Customization

This repository is a maintainable fork of
[surdeddd/ai-refiner](https://github.com/surdeddd/ai-refiner) for deliberate,
low-friction proofreading in Obsidian. Harper remains a separate passive checker;
this plugin provides deeper AI review with an explicit diff and Apply step.

## Differences from upstream

- The custom Obsidian plugin id is `ai-refiner-proofreader`, preventing Community
  Plugin updates for upstream AI Refiner from overwriting this build.
- An empty selection can resolve to the Markdown paragraph or block containing the
  cursor.
- `Refine selection or current paragraph` opens the normal instruction panel for
  that semantic target.
- `Proofread current paragraph` runs the editable `Grammar & wording` preset
  immediately and always shows the preview/diff before replacement.
- The floating panel can be dragged by its header and resized from its lower-right
  corner while remaining constrained to the editor/viewport bounds.
- The instruction field and quick-prompt chips live in a collapsed **Prompts**
  disclosure; the context selector stays visible on the right side of the same row.
- Automatic targeting rejects blank lines, frontmatter, fenced code, and other
  clearly structural regions. Exact explicit selections retain upstream behavior.

The provider abstraction, streaming, cancellation, diff, Retry, Copy, Discard,
and stale-target replacement guard remain upstream infrastructure.

## Commands

| Command | Target | Behavior |
| --- | --- | --- |
| `AI refine selection` | Exact selection only | Opens the normal prompt. This is upstream behavior. |
| `Refine selection or current paragraph` | Exact selection, otherwise current semantic block | Opens the normal prompt and quick presets. |
| `Proofread current paragraph` | Exact selection, otherwise current semantic block | Runs `Grammar & wording` immediately and forces diff preview. |

For the two semantic commands, a non-empty selection always wins. Automatic
targeting never expands an explicit selection.

## Writing workflow

### Passive checking with Harper

Install **Harper** independently from **Settings → Community plugins → Browse**.
Enable it and choose its language/dialect preferences. Harper remains the local,
always-on spelling and grammar layer; this repository does not fork or configure it.

### Deliberate proofreading

1. Put the cursor inside a prose paragraph or select exact text.
2. Run `Proofread current paragraph` using its assigned hotkey.
3. Wait for the streaming result and review the word-level diff.
4. Choose **Apply**, **Retry**, **Copy**, or **Discard**.

The note is unchanged until **Apply**. If the original target no longer matches
the captured text, Apply is rejected and the generated result remains available to
copy.

The floating panel resets its size and position for each request. Drag the header or
use its arrow keys to move it; use the lower-right grip or its arrow keys to resize.
Shift+Arrow uses a larger step. Manual placement is clamped so the full panel stays
reachable after an Obsidian window resize.

## Dependency setup

Node and npm may be installed system-wide, but project dependencies should remain
local. npm shares downloaded archives through its cache while `node_modules` keeps
this repository's TypeScript, ESLint, Vitest, and Obsidian versions isolated.

The current upstream lockfile needs legacy peer auto-installation disabled with
modern npm:

```bash
npm ci --legacy-peer-deps
```

Do not globally install this repository's TypeScript, ESLint, Vitest, or Obsidian
packages.

## Build and development

Production build:

```bash
npm ci --legacy-peer-deps
npm run build
```

Watch build during development:

```bash
npm run dev
```

Quality checks:

```bash
npm test
npm run lint
npm run build
npm run release-check
```

The production artifacts are `main.js`, `manifest.json`, and `styles.css`.
`main.js` is intentionally ignored by Git.

## Install or deploy to a vault

Build and deploy with the repository helper, replacing the example vault path with
an absolute path:

```bash
npm run build
env OBSIDIAN_PLUGIN_DIR="/absolute/path/to/Vault/.obsidian/plugins/ai-refiner-proofreader" npm run deploy
```

Alternatively, create that plugin directory and copy these files into it:

- `main.js`
- `manifest.json`
- `styles.css`

Then:

1. Open **Obsidian → Settings → Community plugins**.
2. Reload Obsidian or use its plugin reload mechanism.
3. Enable **AI Refiner Proofreader**.
4. Disable upstream **AI Refiner** unless simultaneous testing is intentional;
   both plugin ids can coexist, but they expose overlapping UI and commands.

The custom keychain namespace is independent. On first load it copies any existing
upstream AI Refiner API/voice secrets without deleting the upstream entries.

## Assign the proofreading hotkey

1. Open **Obsidian → Settings → Hotkeys**.
2. Search for `Proofread current paragraph`.
3. Select the command belonging to **AI Refiner Proofreader**.
4. Assign a convenient unused binding, such as `Ctrl+Alt+G`.
5. Put the cursor in prose and test the complete hotkey-to-diff flow.

The plugin does not hard-code a Sway or system-wide shortcut.

## Recommended initial provider

Codex CLI is a practical initial backend on this workstation because it is already
installed and part of the development workflow. Authenticate it first if necessary.
In **AI Refiner Proofreader → Provider**, choose **Codex command line** and configure:

- **Path to executable:** paste the absolute output of `command -v codex`. This is
  important because a graphical Obsidian process may not inherit the Fish login
  shell's PATH.
- **Arguments:**

  ```json
  ["exec", "--skip-git-repo-check", "--sandbox", "read-only", "--ephemeral", "--color", "never"]
  ```

- **Timeout:** start with `60000` ms; increase to `120000` only if valid requests
  regularly time out.
- **Model:** initially leave model selection to the authenticated Codex CLI
  configuration. A model can later be added to the arguments with `--model` after
  latency and proofreading quality are evaluated.

The read-only sandbox prevents model-generated shell commands from changing files,
and ephemeral mode avoids retaining a Codex session for each paragraph. These flags
are documented in the official
[Codex CLI command reference](https://developers.openai.com/codex/cli/reference/).

The dedicated proofreading command honors a provider/model pin configured on the
`Grammar & wording` quick prompt. A fast local or inexpensive API model can replace
Codex CLI later without changing the command or targeting pipeline.

## Customize the proofreading instruction

Open **AI Refiner Proofreader settings → Quick prompts → Grammar & wording**. Edit
the instruction or pin a provider/model there. The dedicated command uses this
configured built-in even if its quick-prompt chip is hidden.

Keep the instruction conservative. Its central policy should remain:

> Prefer the smallest effective edit.

## Upstream synchronization

The `master` branch is the complete proofreader product and tracks `origin/master` on
the public fork. The original AI Refiner repository remains available as
`upstream/master`; it does not need a separate pristine local branch.

Expected remotes:

```bash
origin   git@github.com:Nubca/ai-refiner-proofreader.git
upstream https://github.com/surdeddd/ai-refiner.git
```

Do not point `origin` at the upstream repository unless you have push authority and
intend to contribute there.

Develop each coherent change on a short-lived branch created from product `master`,
then merge it back after verification. For future upstream updates, merge
`upstream/master` into product `master` so published customization history is not
rewritten:

```bash
git status --short
git fetch upstream
git switch master
git pull --ff-only origin master
git merge upstream/master
npm ci --legacy-peer-deps
npm test
npm run lint
npm run build
git push origin master
```

Resolve conflicts by preserving the custom manifest id, semantic commands,
proofreading preset, and stale-target guard. Review upstream changes to selection
capture, `RefineSelectionService`, `FloatingInput`, quick prompts, or provider output
parsing especially carefully.

## Current automatic-target boundaries

Supported targets include ordinary single- or multiline prose, ATX and Setext
headings, individual list items, nested list content, and ordinary blockquotes.

Automatic targeting deliberately returns no target for:

- blank lines;
- YAML/properties frontmatter;
- fenced code, including quoted fences;
- thematic breaks, table delimiter rows, comments, and callout markers.

An explicit selection remains available for unusual Markdown structures. Tables,
callouts, and more advanced nested block semantics are candidates for a later phase,
not Phase 1.

## Manual acceptance checklist

Before deploying a new build for daily use, verify:

1. Cursor-only proofreading starts immediately on the intended paragraph.
2. Neighboring paragraphs and list items are excluded.
3. The note remains unchanged until Apply.
4. Apply replaces only the captured target.
5. Discard and Copy leave the note unchanged.
6. Retry repeats the request.
7. Editing the target before Apply causes safe rejection.
8. An explicit selection is used exactly.
9. Blank lines, frontmatter, and fenced code show a no-target notice.
10. Harper remains enabled without an obvious command or editor conflict.
11. The header drags the panel while interactive header controls remain clickable.
12. The lower-right grip resizes the panel without moving it outside the viewport.
13. Prompts starts collapsed, contains the instruction and preset chips, and collapses
    after choosing a preset; the Context dropdown remains usable without toggling it.
