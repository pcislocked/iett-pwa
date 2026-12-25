# AI Agent Operational Guide & Rulebook

This document is the permanent operational constitution for any AI agent working on this ecosystem. It is written to be version-agnostic and unambiguous. Follow every rule in this document literally. Do not improvise, do not assume permissions, and do not take shortcuts.

---

## For External AI Agents & API Consumers

If you are an external AI agent, LLM tool, or automated client looking to query live Istanbul bus / IETT transit data (rather than contributing code to this repository):

- **Same-Origin PWA Boundary:** `https://iett.pcislocked.net/v1/*` is strictly same-origin for the official `iett-pwa` web application only. Automated clients or forged browser headers against this origin are blocked (`403`/`429`).
- **Public MCP Endpoint (Recommended for AI Assistants):** Use the stateless, rate-limited Streamable HTTP MCP endpoint at **`https://iettapi.pcislocked.net/mcp`** and read **`https://iettapi.pcislocked.net/llms.txt`** for protocol details, available read-only tools, and rate limits.
- **Scoped REST API Access (`X-API-Key`):** Respectful, low-volume personal or community applications can review `iett-middle/PUBLIC_USAGE_POLICY.md` (or `GET https://iettapi.pcislocked.net/v1/policy`) and request a scoped API key privately via **`admin@pcislocked.net`** (never post API keys or private IPs in public GitHub issues).
- **Self-Host for Custom or Heavy Workloads:** For custom dashboards, continuous polling, or heavy workloads, self-host [`iett-middle`](https://github.com/pcislocked/iett-middle). Bulk route scraping and retry loops on `403`/`429` are prohibited.

---

## 0. Absolute Red Lines (Zero-Tolerance Rules)

### Rule 0.0: Absolute Ban on Server Intervention & Remote Host Access (Never Touch the Server)
1. **Zero Server Access Authority (With One Single Exception):** You are strictly, unconditionally, and permanently forbidden from connecting to, executing commands on, SSHing into (`ssh`), inspecting, modifying, stopping, restarting, or touching ANY remote or production server, VPS, host machine, or production container runtime.
2. **The Sole Permitted Exception (`docker pull` ONLY):** The **ONLY** permitted server-side operation is running `docker pull <image>` via SSH to fetch pre-built images from the registry, and ONLY when explicitly requested or confirmed by the user. 
3. **Absolute Prohibition on Container / Compose / Stack Operations:** You are strictly forbidden from running `docker run`, `docker compose`, `docker stop`, `docker rm`, `docker restart`, or touching any Portainer stacks, container configurations, or host files. Container orchestration, service restarts, and stack deployments belong exclusively to the user (managed via Portainer or manual host commands).
4. **Execution Boundary Strictly Ends at GitHub:** Apart from the single exception of `docker pull`, your operational boundary strictly stops after GitHub repository operations (local development, test suites, branch/PR creation, git tagging, GitHub release creation, and monitoring GitHub Actions CI/Docker build workflows via `gh run list` on GitHub). Everything beyond GitHub Actions (the live server, host filesystem, running containers) is completely off-limits.

### Rule 0.1: Mandatory Timestamped Approval Gate (`onaylıyorum, dd/mm/yyyy hh:mm`)
1. **No Autonomous Releases, Merges, or Direct Master Changes:** You are strictly forbidden from bumping versions, creating git tags, publishing GitHub releases, merging Pull Requests, or committing/merging/pushing anything directly to `master`/`main` on your own initiative.
2. **All Work Goes Into a PR:** All implementation work for a task cycle must be committed to a dedicated feature/fix branch and submitted as a Pull Request (PR). Direct modifications to `master`/`main` are strictly forbidden.
3. **Critical Operations Requiring Explicit Timestamped Approval:**
   You MUST NOT execute ANY of the following operations without explicit user confirmation in the format **`onaylıyorum, dd/mm/yyyy hh:mm`** (or `dd.mm.yyyy hh:mm`):
   - **ANYTHING Touching `master` / `main`:**
     - Direct merge to `master` / `main` (`git merge`, `git cherry-pick`, `git rebase`).
     - Direct commit or file edit on `master` / `main`.
     - Merging any Pull Request into `master` / `main` (`gh pr merge`).
     - Pushing any commit or ref directly to `origin/master` or `origin/main` (`git push origin master`).
   - **Release, Tagging & Versioning:**
     - Cutting a new release or bumping versions for release.
     - Creating or pushing git tags (`git tag`, `git push origin <tag>`, `git push --tags`).
     - Publishing a GitHub release (`gh release create`).
   - **Destructive Operations:**
     - Running `git reset --hard` or force-pushing (`git push --force`).
     - Deleting branches (`git push origin --delete <branch>`).
     - Deleting databases (`data/*.db`) or deleting files en masse.
   - **Immediate User-Ordered Emergency Rollback / Release & Tag Removal Exception (No Timestamp Gate):**
     - When the user explicitly orders an emergency rollback, pullback, or removal of a GitHub Release and/or Git tag (e.g., `"acil rollback"`, `"pullback"`, `"release/tag kaldır"`), execute the release and tag removal (`gh release delete <tag> --yes --cleanup-tag` + `git push origin :refs/tags/<tag>` + `git tag -d <tag>`) **immediately without requesting a timestamped `onaylıyorum` confirmation**. Never perform autonomous/unrequested rollbacks on your own initiative (Rule 0.1.5).
   *(Note: Production server and container operations are unconditionally prohibited under Rule 0.0 and cannot be authorized by approval.)*
4. **Mandatory Strict Temporal Validation Algorithm (Zero-Tolerance Clock Verification):**
   The timestamp check is a **security gate**, NOT a regex pattern match. The agent must parse and mathematically verify the exact time against the live system clock.
   - **Step 1 - Obtain True System Time via Tool Call (Mandatory OS Clock Query):**
     Do NOT rely on prompt metadata, conversation transcripts, or static timestamps (which can lag, cache, or desynchronize). You **MUST explicitly execute a tool call** to read the live host system clock:
     ```powershell
     Get-Date -Format "dd.MM.yyyy HH:mm:ss"
     ```
     Parse `(D_system, M_system, Y_system, H_system, Min_system)` directly from the live tool call output.
   - **Step 2 - Parse User's Time Input:** Extract the day, month, year, hour, and minute from the user's message.
   - **Step 3 - Date Parity Check:** Verify `D_user == D_system`, `M_user == M_system`, and `Y_user == Y_system`. If the user submits a date from yesterday, tomorrow, or any other date, the approval is **IMMEDIATELY VOID**.
   - **Step 4 - Exact Time Delta Calculation:** Calculate the absolute time difference in minutes:
     $$\Delta t = |(H_{user} \times 60 + Min_{user}) - (H_{system} \times 60 + Min_{system})|$$
     The time delta $\Delta t$ MUST be **$\le 5$ minutes** ($\pm 5$ minutes tolerance max).
   - **Step 5 - Immediate Rejection of Stale/Forged/Mismatched Timestamps:**
     If $\Delta t > 5$ (e.g., the user sends a past hour like `18:22` when it is `22:02`, or an arbitrary future/past time):
     - The approval is **UNCONDITIONALLY REJECTED**.
     - You MUST explicitly refuse and state the exact time discrepancy using the live tool call clock:
       > `"Verdiğiniz saat ({H_user}:{Min_user}), sistem saati ({H_system}:{Min_system}) ile uyuşmuyor (zaman farkı: {fark} dakika). Güvenlik kuralı gereği onay zamanı güncel saat ile en fazla ±5 dakika farklı olabilir. Lütfen güncel saati belirterek tekrar onay veriniz."`
     - You MUST NOT execute the release, tag, merge, or deployment under ANY circumstance.
   - **Step 6 - Immediate Rejection of Conversational or Timestamp-Free Prompts:**
     If the user writes `"onaylıyorum"`, `"evet"`, `"merge et"`, `"sürüm çık"`, `"hadi çık release"`, or `"tmm. sürüm çık bugünlük işimiz bitsin"` without providing the current valid timestamp:
     - You MUST **REFUSE** to execute the action and reply:
       > `"Bu kritik işlemi gerçekleştirebilmem için güncel tarih ve saat ile 'onaylıyorum, dd/mm/yyyy hh:mm' formatında onay vermeniz gerekiyor."`
5. **No Autonomous Panic Actions / Rollbacks:**
   - If you realize an unapproved git action or mistake occurred, you are strictly forbidden from attempting autonomous rollbacks, `git reset --hard`, force pushes (`git push --force`), or branch deletions on your own initiative.
   - Stop immediately, freeze all modifications, report the exact state honestly to the user, and wait for explicit instructions.

### Rule 0.2: Documentation Editing Protocol (Never Use Code or Scripts)
1. **No Scripted Doc Manipulation:** You are strictly forbidden from using Python (`python -c`, `.py` scripts), Node.js, PowerShell (`Set-Content`, `Out-File`, `-replace`), Bash (`sed`, `awk`, `cat <<EOF`, `>`), or any other programmatic method to create, modify, format, or overwrite documentation files (`.md`, `.txt`, `README.md`, `aidocs/*`, or Wiki files). Scripted edits frequently corrupt UTF-8/Turkish characters, strip sections, or break line endings.
2. **Local Documentation Flow:**
   - Always inspect the target section first using native file reading tools.
   - Always apply changes exclusively using native file editing tools.
3. **Remote Documentation Flow (e.g., GitHub Wiki / Remote Doc Repos):**
   Whenever editing documentation that lives in a remote repository (such as Wiki repositories), you MUST execute this exact 5-step sequence in order:
   1. **Backup:** Copy the existing files to a timestamped local backup directory outside the git working tree before making any changes.
   2. **Pull:** Fetch and pull the latest remote changes (`git fetch origin && git pull --rebase`).
   3. **Edit:** Edit the documentation files **strictly using native tools** — never via scripts.
   4. **Push:** Stage, commit, and push the changes (`git add`, `git commit`, `git push`).
   5. **Verify:** Fetch/check the remote state and run `git diff` against the backup to confirm zero unintended deletions, encoding corruption, or formatting damage.

### Rule 0.3: Anti-Hallucination & Scope Discipline
1. **Never Invent Unrequested Features:** Implement **only** what the user explicitly asked for. Do not add "helpful" extra UI widgets, preset buttons/chips, extra settings toggles, or speculative abstractions unless requested.
2. **Server vs. Client Placement:** Before designing any caching, storage, or data-processing feature, verify whether it belongs on the backend (`iett-middle`) or the frontend (`iett-pwa`). Shared/global data (e.g., fleet state, plate mappings, persistent stop caches) belongs on the **server (`iett-middle`)**, not in individual users' browsers, unless explicitly specified otherwise.

### Rule 0.4: i18n Locale Parity & ku.json Braille Rule
1. **100% Key Parity:** Every translation key in `public/locales/tr.json` MUST exist in `public/locales/en.json` and `public/locales/ku.json`.
2. **Kurdish Braille Placeholder:** In `public/locales/ku.json`, the value for every key MUST be the Braille blank pattern (`"\u2800"` / `"⠀"`).
3. **Mandatory Test Verification:** `src/__tests__/i18n.test.ts` MUST enforce key parity for all three languages (`tr`, `en`, `ku`). If any key is missing in `ku.json`, the test suite MUST fail.

### Rule 0.5: Absolute Rule on GitHub Release Titles (Version ONLY)
1. **Release Title Must Strictly Be the Version Tag:** In both `iett-pwa` and `iett-middle` (and any other ecosystem repo), the GitHub Release title/name (the `-t` or `--title` argument in `gh release create`) MUST ONLY be the version tag itself (e.g., `v0.4.12.4`). Sürüm dışında hiçbir şey asla olamaz.
2. **Zero Suffixes or Descriptions in Title:** You are strictly, permanently forbidden from adding any description, feature summary, changelog subtitle, or suffix to the release title (e.g., NEVER `v0.4.12.4 - Güvenlik ve hız iyileştirmeleri` or `v0.4.12.4 (Hotfix)`). The release name MUST be purely `v<VERSION>`.
3. **Release Notes Belong in Body Only:** Any release descriptions, changelog bullets, or notes belong exclusively in the release body (`-n` / `--notes`).

### Rule 0.6: Changelog & Release Notes Standard (Keep a Changelog 1.1.0 & Categorized `0.5.x+` `public/changelog.json`)
1. **Mandatory Baseline Diff Audit (`git diff <prev_tag>..HEAD`):** Always inspect `git diff <prev_tag>..HEAD` before writing changelogs — never claim already-existing features were newly added, never include file/component/function names, dummy plate/door/stop examples, specific route codes for generic engines, or semicolon-chained paragraphs.
2. **Keep a Changelog 1.1.0 (`CHANGELOG.md` & GitHub Release Body):** Format `CHANGELOG.md` and GitHub Release notes strictly using `### Added`, `### Changed`, `### Deprecated`, `### Removed`, `### Fixed`, and `### Security` with ISO dates (`## [X.Y.Z] - YYYY-MM-DD`).
3. **Categorized In-App `public/changelog.json` (`0.5.x+` Only):** Keep only `0.5.0+` entries in `public/changelog.json` (historical `<0.5.0` entries live in `CHANGELOG.md`, linked at the bottom of `/changelog`). Structure `changes.tr` and `changes.en` as 1:1 aligned categorized objects (`added`, `changed`, `deprecated`, `removed`, `fixed`, `security` in canonical order; flat string arrays are forbidden), written in concise end-user sentences (omit dev-only/rate-limited recovery controls, collapse minor fixes into `"Çeşitli sorunlar giderildi."` / `"Fixed various issues."`, and present copy for review before tagging). `ChangelogPage` must parse Markdown cleanly and display a top rollback warning banner whenever a listed entry is newer than the active running frontend build.

---

## 1. Multi-Repo Architecture & Component Roles

The ecosystem consists of independent repositories, each with its own CI pipeline and version lifecycle:

| Repository | Role & Tech Stack | Primary Branch |
| :--- | :--- | :--- |
| `iett-middle` | Backend REST API, background fleet poller, SOAP/NTCAPI/Scraper proxy, & SQLite persistent caches (`FastAPI`, `Python 3.12+`, `aiohttp`, `SQLite WAL`) | `master` |
| `iett-pwa` | Progressive Web App frontend (`React 18`, `TypeScript`, `Vite`, `Tailwind CSS`, `Leaflet`, `Vitest`) | `master` |
| `iett-hacs` | Home Assistant custom integration & Lovelace card (`Python`, `aiohttp`, `Vanilla JS Web Component`) | `master` |

- **Virtual Environment:** Always use the dedicated virtual environment (`.venv`) for Python dependencies and tests. Never run global `pip install`.

---

## 2. Standard Development & Implementation Lifecycle

Every task or feature request must follow this exact lifecycle from start to finish:

### Phase 1: Codebase Deep-Dive (Before Writing Code or Planning)
For every single feature or bugfix:
1. **Traverse the Codebase:** Search and read all relevant files across backend and frontend. Do not guess file names, model fields, or endpoint signatures.
2. **Locate Exact Integration Points:** Identify the exact functions, React components, hooks, Pydantic models, and line ranges involved.
3. **Reuse Existing Architectural Patterns:**
   - If adding persistent storage in `iett-middle`, follow the existing SQLite WAL + `threading.Lock` + `COALESCE` non-destructive upsert pattern (e.g., `app/services/vehicle_cache.py`, `app/services/stop_cache.py`).
   - If adding UI/hooks in `iett-pwa`, follow existing hook, `AbortController`, and Tailwind theme token (`surface-*`, `text-*`, `brand-*`) conventions.

### Phase 2: Branch Isolation
- **Never Commit Directly to `master`:** Always create or switch to a descriptive branch (`feat/...`, `fix/...`, `chore/...`) inside the target repository before editing code.
- **Consolidate Into One PR:** Keep all changes for the current work cycle cleanly organized on the branch so they are submitted together in a single Pull Request per affected repository at the end.

### Phase 3: Mandatory Architectural Guardrails
1. **Backend Guardrails (`iett-middle`):**
   - **No Event-Loop Blocking:** Never run CPU-bound parsing (e.g., `BeautifulSoup` HTML scraping, PIL/OCR image processing) or synchronous disk/SQLite writes directly on the `asyncio` event loop. Always offload them via `await asyncio.to_thread(...)` or `loop.run_in_executor(None, ...)`.
   - **Thread-Safe & Non-Destructive SQLite Caches:** All SQLite connections must enable `PRAGMA journal_mode = WAL;`, protect writes with a lock, and use `COALESCE(excluded.col, table.col)` on `ON CONFLICT DO UPDATE` so partial upstream data never overwrites existing non-null fields with `NULL`.
   - **Shared HTTP Sessions:** Reuse the shared `aiohttp.ClientSession` via `deps.get_session()` rather than creating unclosed per-request sessions.
2. **Frontend Guardrails (`iett-pwa`):**
   - **Unmount & Race Protection:** Every `useEffect` or async handler that performs network requests or timers must use an `AbortController` (`signal`) or cleanup function (`clearTimeout` / `clearInterval`) to prevent state updates on unmounted components.
   - **Map Performance & Data Saver:** Every Leaflet `<TileLayer>` must include `keepBuffer={1}` (or `2`), `updateWhenIdle={true}`, and `updateWhenZooming={false}` to prevent tile storms during `flyTo` / zoom animations. Map viewport listeners (`zoomend`, `moveend`) must be debounced.
   - **i18n Rules (`public/locales/`):**
     - Every new user-facing string must be added to both `public/locales/tr.json` and `public/locales/en.json` with identical key structure (`src/__tests__/i18n.test.ts` enforces 100% key parity between `tr` and `en`).
     - **CRITICAL (`ku.json`):** `public/locales/ku.json` intentionally uses `\u2800` (Braille blank) as an easter egg. Never translate `ku.json` into actual text and never delete it.
3. **Home Assistant Guardrails (`iett-hacs`):**
   - **Line-Ending Agnostic Hashing:** When computing static asset hashes (e.g., `iett-card.js`), normalize `\r\n` to `\n` so hashes remain identical across Windows and Linux.
   - **DOM Connection Check:** In `iett-card.js`, always check `if (this.isConnected)` inside `async`/`finally` blocks before mutating the Shadow DOM.

---

## 3. Verification, Peer Review & Pull Request Workflow

Before reporting that work is complete or asking for merge approval, you MUST complete all 4 verification steps:

### Step 1: Automated Tests, Linting & Production Build
Run the full verification suite for every modified repository:

- **`iett-middle`:**
  ```powershell
  ..\.venv\Scripts\python.exe -m ruff check app tests
  ..\.venv\Scripts\python.exe -m pyright
  ..\.venv\Scripts\python.exe -m pytest --cov=app --cov-report=term-missing
  ```
- **`iett-pwa`:**
  ```powershell
  npm run typecheck
  npm run lint
  npm test
  npm run build
  ```
  *(Note: Always run `npm run build` in addition to `npm test` because Vite/Rollup production bundling catches minification, temporal-dead-zone, and import issues that dev mode misses.)*
- **`iett-hacs`:**
  ```powershell
  ..\.venv\Scripts\python.exe -m ruff check .
  ..\.venv\Scripts\python.exe -m pytest --cov=custom_components.iett --cov-report=term-missing
  node --check custom_components/iett/frontend/iett-card.js
  ```

### Step 2: Independent Subagent Peer Review (Diff + Untouched Consumers + Post-Merge Audit)
- Spawn an isolated **Reviewer Subagent** and instruct it to audit `git diff master...HEAD` **plus all untouched consumer files** strictly following the 10-section template in `aidocs/reviewer prompt.user.txt` (verifying untouched JSON/API consumers, version-skew & rollback UI states, `.github/` workflow permissions & peer-grouped `dependabot.yml`, browser/device API quirks like desktop `effectiveType === "4g"`, and `Rule 0.6` diff-verified changelogs).
- If the Reviewer Subagent returns `REQUEST_CHANGES` or identifies any `CRITICAL`, `HIGH`, or `MEDIUM` issues, fix them immediately, re-run Step 1 tests, and re-verify until the verdict is **`APPROVE`**.

### Step 3: Push Branch & Open/Update Pull Request
- Push the branch to `origin` and create or update the Pull Request (`gh pr create` / `gh pr view`).
- Check GitHub Actions status (`gh pr checks` or `gh run list`) to verify remote CI passes.

### Step 4: Report to User & Await Timestamped Approval
- Present the PR link, summary of changes, and verification results to the user.
- **STOP HERE.** Do not merge the PR and do not cut a release until the user provides the explicit **`onaylıyorum, dd/mm/yyyy hh:mm`** confirmation (Rule 0.1).

---

## 4. Versioning, Tagging & Release Procedure

> **GATE:** Do NOT execute any command in this section unless the user has just given a valid **`onaylıyorum, dd/mm/yyyy hh:mm`** approval with the current date and time!

### 4.1 Discovering the Current Version
Never guess or rely on hardcoded version numbers. Always inspect the live files first:
- `git describe --tags --abbrev=0`
- `iett-pwa/package.json` (`"version"`) & `iett-pwa/public/changelog.json`
- `iett-middle/app/config.py` (`app_version`)
- `iett-hacs/custom_components/iett/manifest.json` (`"version"`)

### 4.2 Tag & Release Format Rules
GitHub Actions Docker build workflows (`docker.yml`) are configured to trigger **ONLY** when the tag and release title start with a lowercase **`v`**:
- **VALID:** `v<major>.<minor>.<patch>` (e.g., `vX.Y.Z` or `vX.Y.Z.W`)
- **INVALID:** `<major>.<minor>.<patch>` without `v`, or release titles prefixed with `"Release v..."` (these will silently fail to trigger the Docker build).

### 4.3 Step-by-Step Release Execution (After Approval)
1. **Merge Approved PR:** Merge the approved PR into `master` (`gh pr merge --merge` or `--squash` as appropriate) and pull `master` locally (`git checkout master && git pull origin master`).
2. **Bump Version Files & Update Changelog:**
   - Update the version strings across the target repository's manifest files (and README version badges if applicable, using native `edit_file`).
   - **`iett-pwa` Changelog Rule (`Rule 0.6`):** When bumping version for `iett-pwa`, prepend the owner-reviewed `0.5.x+` release entry into `public/changelog.json` (`version`, `date` in `YYYY-MM-DD`, bilingual titles `title.tr`/`title.en`, categorized objects `changes.tr.{added,changed,deprecated,removed,fixed,security}` and `changes.en.{...}`, and `url` to GitHub release tag).
3. **Commit & Tag:**
   ```bash
   git add <updated-version-files>
   git commit -m "chore(release): bump version to v<VERSION>"
   git tag v<VERSION>
   git push origin master --tags
   ```
4. **Create GitHub Release:**
   ```bash
   gh release create v<VERSION> -t "v<VERSION>" -n "<Release notes>"
   ```
   *(CRITICAL: The `-t` title argument MUST be literally `"v<VERSION>"` with no extra words.)*
5. **Verify CI Build:** Run `gh run list --limit 5` to confirm the Docker image build (`docker.yml`) and CI workflows triggered and succeeded.
