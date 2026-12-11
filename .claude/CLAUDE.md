# Project rules (SAREC website) — change only what was asked

These rules apply to every coding session in this repo (instruction 157, 2026-12-08). Highest priority.

- **Before starting any task, read the "允许改动" (allowed changes) list in the instruction.** Each entry is a frozen-item ID (WEB-00 … WEB-31; WEB-00 = global styles / navigation / header / footer) plus the owner's own words. The ID list and baseline screenshots live in the operator's local freeze list (`~/WeChatProjects/SAREC_冻结清单.md`, `~/WeChatProjects/冻结基准/官网/`). No list in the instruction → do not start; ask for the list.
- **Before touching any file or page outside the list, stop.** Report which file / page, why, and what happens if it is left alone; wait for the owner's approval relayed by the command window. No "while I'm here" changes to shared styles (`app/globals.css`, `tailwind.config.ts`, root layouts, `components/layout|ui|shared|site`), the navigation, or other pages. Never bring mini-program styles or components into public pages.
- **Run the freeze gate before every release, in comparison mode** (before merging a PR): "before" = a preview deployment of the current main code, "after" = the PR preview — both must use the same database (or two local ports on the same database). Never compare a preview against the production baseline: preview data differs from production, so that always reports changes.
  ```
  python3 ~/WeChatProjects/scripts/冻结门禁.py 官网 --对照 <before URL> <after URL> --允许 <allowed-list.txt> --仓库 <this repo> --改前提交 <main commit>
  ```
  It screenshots every frozen page on both sides (desktop 1440 / mobile 390, first screen + middle); any frozen item not on the allowed list must show zero change. It also lists changed files that belong to frozen items. Exit code ≠ 0 → do not merge, do not prepare a release file; put the report path in the receipt and the PR description.
- After release (optional) and in full regression: baseline mode compares the production site with the approved baseline screenshots (`冻结门禁.py 官网 https://sinoamericanrec.org --允许 <list>`).
- Baselines are re-shot only after the owner approves the new look and it is live (`--更新基准 --只 <ID>`).
- Pull requests that change public pages must include before/after screenshots (desktop + mobile). The top navigation must stay visible while scrolling on every page.
