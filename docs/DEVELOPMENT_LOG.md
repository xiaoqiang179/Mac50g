# Mac50g development log

Append one entry per change, in the same commit as the affected source, tests, resources,
build configuration, scripts, or documentation. Use consecutive numbers and include the date,
phase or area, purpose, affected files, behavior and design decisions, checks and results,
and any remaining limitation or next step. Write new entries in English.

Preserve historical records unless the user explicitly requests a full language conversion.
Append corrections with a clear reference to the original claim. See the
[archive](archive/README.md) for entries 0001–0601, including the
[previous volume](archive/DEVELOPMENT_LOG_0432-0601.md).

## 2026-12-26 — 0602 — Adopt English for engineering work

- To let contributors follow decisions without translating the repository, aligned
  `AGENTS.md` and `PROJECT_CONVENTIONS.md` on English engineering documents, comments,
  test names, CLI help, and developer diagnostics. Retained bilingual product content,
  original evidence, protocol values, and the existing review and verification rules.
- Started this volume and indexed entries 0432–0601 under `archive/`. Kept the historical
  text and numbering, adjusting relative link paths for the move.
- Compared the rules and the moved records with their predecessors and checked local paths
  and whitespace. This policy change leaves application behavior untouched. The contributor
  documentation and source annotations follow in separate commits.

## 2026-12-26 — 0603 — Give contributors an English starting point

- Added `CONTRIBUTING.md`, issue and pull request templates, and a direct link from the
  English README. Updated the plan, documentation index, and search note in `docs/.ignore`.
  The guide traces subsystem boundaries, isolated testing, and safe evidence sharing.
- Checked links and fragments, reviewed the commands against the Swift package, workspace
  scripts and test inputs, and checked the diff. No release or website change.

## 2026-12-26 — 0604 — Document input and state verification in English

- Translated the keyboard, debug CLI, differential trace and calculator document guides in
  `docs/emulator/`. Preserved file-format constraints, input order, and reset warnings.
- Checked the JSON and shell examples against the originals, parsed the JSON, and verified
  table structure, relative links, heading fragments, and whitespace. No runtime changes.

## 2026-12-26 — 0605 — Explain the assistant and its external interface

- Reworked the assistant, agent, and MCP READMEs in English. Documented all twelve bridge
  tools, HP 50g scope, manual and automatic approvals, and the distinction between
  original excerpts and separate summary and page queries.
- Corrected the old count of 27 chapters to 29 after comparing tracked chapters and
  SQLite documents. Checked local links and old anchors, parsed example JSON, syntax-checked
  shell examples, and reviewed the diff. No service, database, or prompt changes.

## 2026-12-26 — 0606 — Make release instructions and credits readable in English

- Translated the project-authored `NOTICE.md`, release guide, and third-party source matrix.
  Kept upstream license texts, source attribution, and release verification limits intact.
- Compared URLs, commit IDs, digests, and inventory rows with the previous files and checked
  links and whitespace. Both license collection tests passed. No signing or distribution.

## 2026-12-26 — 0607 — Explain the emulator roadmap and compatibility limits

- Translated the emulator plan, migration audit, and model expansion plan. Updated the
  document format and CLI links and retained legacy fragment targets for existing readers.
- Checked phase numbering, model and ROM identifiers, numeric details, table structure,
  examples, links, and whitespace. No new model support or acceptance result is claimed.

## 2026-12-26 — 0608 — Make the current agent design accessible in English

- Translated `AI_AGENT_ARCHITECTURE.md` and redirected references to records in the
  previous log volume. Clarified the empty retrieval result when the original database
  is absent. Standalone summary and page queries remain separate.
- Compared headings, checklist items, inline identifiers, tables, and JSON examples.
  Checked old targets, local links against the committed guides, and the diff. Existing
  evaluation results retain their original scope. No model calls or device operations.

## 2026-12-26 — 0609 — Document the ROM and SD evidence in English

- Translated the two HP 50g ROM and SD BUSCC research notes in `docs/emulator/`.
  Preserved distinctions between hardware and emulator images, unresolved interpretations,
  and the limitations of the measurements.
- Compared command bodies, numeric values, table structure, and identifiers. Checked
  references, heading targets, and the diff. No firmware, traces, or binary artifacts added.

## 2026-12-26 — 0610 — Translate the HP 50g reference notes

- Translated all three guides in `docs/reference/`. Corrected an outdated decoder
  limitation in the RPL notes. The shared parser handles real and complex BCD and
  reads standalone lists, while list operands inside formulas remain unsupported.
- Compared all 51 key legends, hex values, addresses, digests, table lengths, and external
  URLs with the original documents. Reviewed current `rpl-object.ts` branches, checked
  local links, and ran the whitespace check. No new ROM observations are claimed.

## 2026-12-26 — 0611 — Explain which reference inputs are local

- Translated `reference/README.md`, keeping the original file identities, distribution
  notes, and distinction between local HP manuals and tracked Saturn references.
- Compared hashes and source URLs with the prior version. All three tracked reference
  files match the documented SHA-256 values. Checked links and whitespace.

## 2026-12-26 — 0612 — Explain how to verify and publish the existing bilingual site

- Translated website setup and the dated visual review, workflow labels, source comments,
  license diagnostics, and test names. Kept the manual trigger, URLs, translations,
  images, and deployment permissions unchanged.
- Built the site with `npm run build` and ran `npm test` in `website/`. All four tests
  passed. Checked local links and whitespace and ran CodeGraph sync. No deployment ran.

## 2026-12-26 — 0613 — Make the evaluation evidence reproducible for contributors

- Translated the eight evaluation guides, including the baseline tables, replay
  criteria, environment, scoring, probe and ROM checks. Kept the test inputs and
  evidence intact. Explain why a frozen plan needs its exact scorer revision.
- Checked the document structure and examples, shell syntax and JSON samples.
  Resolved all 125 local links in the eight guides, including 27 fragments, and
  ran the whitespace checks. No evaluation data or grading rules changed.

## 2026-12-26 — 0614 — Make the assistant runtime and command line easier to inspect

- Translated internal comments across the agent, MCP bridge and shared packages,
  along with help, CLI validation, log-write errors and the corresponding checks.
  Preserved model prompts, tool descriptions, protocol fields and localized messages.
- Checked TypeScript syntax tokens against the previous sources, built the agent and
  dependencies, and ran the CLI and run-control suites. All 15 tests passed with
  loopback access. Ran CodeGraph sync and the whitespace checks.

## 2026-12-26 — 0615 — Explain local control and analysis commands

- Translated the ignore-list notes, line counter, control client and Ghidra report
  comments. Corrected two control examples to use the supported hold and soft-key
  syntax. No changes to JSON-RPC or report extraction.
- Ran the line counter on the localization target, checked shell syntax and both
  help screens, and parsed all nine client examples without connecting to a
  calculator. Ran CodeGraph sync and whitespace checks. Did not run Ghidra.

## 2026-12-26 — 0616 — Document native code invariants and extraction errors

- Translated comments in the package manifest, native app, host, emulator and
  assistant bridge. Updated font extractor diagnostics and its generated Swift
  header together. Left localized strings, device markers and glyphs intact.
- Compared changed lines with the original, then ran Swift tests serially with
  local 50g and 48GX ROMs and a Calypso skin. No failures. The Real 48GX KML and
  two opt-in harnesses were skipped. Regenerated the font JSON and Swift source
  from 2.15 in a temporary directory. Both matched byte for byte. Ran CodeGraph
  sync and whitespace checks.

## 2026-12-26 — 0617 — Keep keyboard legend credits reproducible

- Translated the drawing notes, two input errors and the generated SVG credit.
  The XML elements and paths are unchanged.
- Ran the Swift generator with the local TeX Live fonts and indicator sources in
  a temporary tree. Its SVG matched the tracked sheet byte for byte. Checked the
  XML structure and whitespace and ran CodeGraph sync.

## 2026-12-26 — 0618 — Use English headings and errors in offline license collection

- Translated the collection notes, headings, package-level notice label and
  diagnostics. Added an assertion for the generated heading and updated the two
  negative cases. Original upstream notices and package selection are preserved.
- Both Python tests passed. Compared fresh output with the previous collector on
  this workspace. All 58 frontend and 104 backend package entries retained the
  same license text. Checked whitespace and ran CodeGraph sync.

## 2026-12-26 — 0619 — Correct the unknown option diagnostic

- Fixed a mixed-language string on the line counter's invalid option path.
- Confirmed the help path succeeds and an unknown option prints the expected
  English diagnostic and exits with status 2. Checked Bash syntax and whitespace
  and ran CodeGraph sync.

## 2026-12-26 — 0620 — Keep source manifest generation and verification in sync

- Updated the source and DMG packaging help, validation messages and build output.
  The source manifest and its two mounted-volume checks now use the same English
  commit and SHA-256 labels. Signing, notarization and archive selection are unchanged.
- Ran Bash syntax checks, both help paths and invalid version checks. Exercised the
  manifest writer and reader in isolation. The matching manifest passed, and changing
  either the commit or checksum failed. Ran CodeGraph sync and whitespace checks.
  No publication, notarization or upload was performed.

## 2026-12-26 — 0621 — Explain approval, streaming and localization boundaries in the assistant UI

- Translated the web client notes on per-turn approval, stop requests, receipts,
  reasoning, local credentials, rendering and language selection. Confirmed that
  all 59 changed source lines are comments. No translation values changed.
- Ran the web type check, all 58 web tests and the production Vite build.
  All passed. Ran CodeGraph sync and whitespace checks.

## 2026-12-26 — 0622 — Make web test names readable in English

- Updated 56 test names, two test comments and one failure message. Kept
  localization expectations, user inputs, rendered content and mock events intact.
- All 58 web tests passed after the changes. Checked whitespace and ran CodeGraph sync.

## 2026-12-26 — 0623 — Clarify offline probes, preflight checks and device fixtures

- Updated probe names, fixture comments, private diagnostics and their checks.
  Preserved the 16 fixed question IDs and texts, their digest, the scripted
  actions and calculator responses.
- Ran all 35 strict probes and the associated preflight, review and trial checks.
  The offline evaluation suite passed on local loopback. Checked Python and Node
  syntax, ran CodeGraph sync and checked whitespace.

## 2026-12-26 — 0624 — Keep the documented replay examples executable

- Translated sequence baseline, replay and scoring notes and diagnostics. Updated
  the replay reader to locate the English input protocol and progress headings.
  Compared both extracted Q14 examples with the prior guide. Their JSON matches.
- All four replay checks passed, including the documented examples. All 21 tests
  in the combined sequence baseline, replay, scoring, preflight, review and trial
  run passed. Checked whitespace and ran CodeGraph sync.

## 2026-12-26 — 0625 — Clarify manual indexing and embedding failures

- Translated contributor-facing comments and messages in the summary, PDF and
  query embedding tools and a simulated test failure. Preserved the model prompts,
  extraction rules, embedding protocol and bilingual input fixtures.
- All eight PDF indexing tests passed. Checked the PDF help, JavaScript syntax,
  invalid embedding arguments, empty batch and nonlocal server rejection. Ran
  CodeGraph sync and whitespace checks. No weights, online models or index rebuild
  were required.

## 2026-12-26 — 0626 — Separate manual segmentation reports from stored values

- Translated the CLI, CSV and Markdown review labels, preserving the original
  JSON vocabulary, cache identities, prompts and request bodies. Added checks for
  the human-readable labels and unchanged machine-readable data.
- Nine tests passed. A read-only run with the two local PDFs and cached answers
  reproduced 2,681 candidates, 3,464 segments and 138 review items in a temporary
  directory. The segments JSON matched byte for byte. Ran CodeGraph sync and
  whitespace checks. No model requests or local corpus edits.

## 2026-12-26 — 0627 — Verify translated replay diagnostics against the 2.15 ROM

- Translated notes, error messages, progress and option text for the JavaScript
  validator, C probe and Python replay tool. Preserved the stored setup values,
  expected frames, input order and comparison logic.
- The validator checked 100 cases, 281 checkpoints and 1,120 key presses. The
  full local replay matched LCD, RPL objects and printer paper at all 281 checkpoints.
  Checked C syntax with both core include paths, Python help and whitespace.
  Ran CodeGraph sync.

## 2026-12-26 — 0628 — Make local search modes and retrieval tests easier to inspect

- Translated query help, terminal labels, developer errors, search comments,
  viewer maintenance notes and test names. Kept field names, stored Chinese
  categories, bilingual search terms, cancellation behavior and viewer UI intact.
- All 11 retrieval tests passed with the local bilingual database. A text query
  for "random matrix" still returned C491 with byte-identical JSON. Verified
  invalid mode, count, database and port errors, syntax, CodeGraph and whitespace.

## 2026-12-26 — 0629 — Make handbook evaluation reports readable in English

- Updated report labels, script diagnostics and test names. Left recorded questions,
  evidence, result keys, lookup fields and score calculations intact.
- Six unit tests passed. Replayed both 48-question language sets from cached
  rankings into temporary output and compared the complete score JSON with the
  previous summary. They matched. Checked 96 report filter combinations and ran
  CodeGraph sync and whitespace checks. No live model was used.

## 2026-12-26 — 0630 — Make ROM smoke scenarios discoverable by name

- Translated names, comments and diagnostics across the two sets of smoke
  scripts. Updated the documented test-name filter in the same change. Kept
  caller inputs, model fixtures, calculator assertions and reference values.
- Syntax-checked all twelve scripts. All 20 tests in the six-file eval:smoke
  suite passed using an isolated host, local ROM and scripted models. This run
  excludes the separate extended sequence scripts and paid models. Checked the
  links and whitespace and ran CodeGraph sync.

## 2026-12-26 — 0631 — Translate offline runner messages and budget checks

- Updated the host and agent runner guidance, debugger diagnostics, metrics,
  usage checks and test titles. Adjusted the rollout assertion for the translated
  insufficient-budget error. Preserved provider and web error fixtures.
- Checked agent help, 37 dataset, usage, runner, device-disabled and entry tests,
  and 11 rollout tests. All passed offline. Checked whitespace and ran CodeGraph
  sync. No live provider or billable requests were used.

## 2026-12-26 — 0632 — Connect current guidance without breaking historical anchors

- Linked the Chinese overview to the same contributor guide and serial test
  command. Added direct links to current work, acceptance criteria, the printer,
  the request lifecycle and debugger. Documented both optional KML inputs.
- Updated active cross-references to use English fragments. Retained 70 explicit
  anchors for links from earlier revisions. Resolved all 515 local links and
  123 fragments in 42 checked documents. All four documented replay tests passed
  after the architecture link edits. Ran the whitespace checks.

## 2026-12-26 — 0633 — Translate test reports across the agent, MCP and shared libraries

- Updated 351 test titles, four dynamic labels and developer comments and
  diagnostics. Checked the syntax tree and 129 regular expressions against the
  previous revision. No input fixture, protocol field or response expectation
  was translated. Checked for external selectors using the former titles.
- All 369 package tests passed with local loopback (324 agent, 17 MCP and 28
  shared). The workspace type check passed. Ran CodeGraph sync and checked
  whitespace.

## 2026-12-26 — 0634 — Make native regression output actionable in English

- Translated 123 test comment lines and 16 failure or skip diagnostics across the
  native tests. Kept test predicates, localized expected values, device markers
  and multilingual fixtures unchanged.
- The serial Swift run had no failures with local 50g and 48GX firmware and a
  Calypso skin. The Real 48GX KML was unavailable. The two opt-in entry points
  were exercised separately by eval:smoke and eval:debugger. The latter verified
  the SDK fixture, AppKit menu and WebKit route. Ran CodeGraph sync and checked
  whitespace.

## 2026-12-26 — 0635 — Align the summary search CLI with its error checks

- Translated the summary search usage line and missing-database message. Updated
  the two assertions that check this error at the library and command boundary.
  Search terms, file handling and JSON output are unchanged.
- Rebuilt the agent and shared dependencies and checked --help. All eight manual
  search tests passed with local fixtures. Ran CodeGraph sync and whitespace checks.

## 2026-12-26 — 0636 — Make rollout audits and missing-evidence checks readable

- Translated audit messages, test descriptions and comments while retaining
  the stored grade values used to reassess historical results.
- All 14 audit and coverage-gap checks passed offline. Ran CodeGraph sync and
  whitespace checks. No grading conditions or evaluation inputs changed.

## 2026-12-26 — 0637 — Explain how the app is built and verified locally

- Translated comments and diagnostics in the development launcher and the SDK,
  package, icon, localization and handbook runtime checks. Kept all build flags,
  signing boundaries, resource paths and launch modes intact.
- Ran Bash syntax checks and the project build_and_run.sh --verify path. The
  development bundle built, launched in isolation and produced a nonempty LCD
  dump. Checked the app contents, icon and localization files. Installed and
  verified the handbook runtime separately in a temporary directory. Ran
  CodeGraph sync and whitespace checks.

## 2026-12-26 — 0638 — Keep saved scores stable across the rollout language change

- Mapped 21 stored error values to English for console output. Translated runner
  notes, test labels and editorial messages. Documented why resuming a frozen
  batch still requires its original source revision, including unchanged comments.
- All 26 rollout checks passed. Compared suites and both policy structures with
  the previous definitions. The values matched and report formatting left the
  source records unchanged. Checked local links, CodeGraph and whitespace.

## 2026-12-26 — 0639 — Translate the independent scorer while preserving version checks

- Updated usage, diagnostics and matching tests without changing review records,
  scoring rules or the digest check. A frozen plan includes the full scorer file
  digest. Use the original revision to recompute older plans.
- Thirty offline tests passed. An isolated comparison confirmed that the new
  scorer rejects an old plan, scores its own and changes no other plan fields.
  Restoring the old scorer reproduced the previous JSON exactly. Checked the
  smoke assertion, ran CodeGraph sync and checked whitespace.

## 2026-12-26 — 0640 — Keep the release note next to the website data in English

- Translated the remaining maintenance comment alongside the website release
  fields. Both languages, download URLs, release tag and routes are unchanged.
- Rebuilt the production website and ran all four tests successfully. Checked
  whitespace and ran CodeGraph sync. No deployment was performed.

## 2026-12-26 — 0641 — Distinguish the maintenance index from the runtime manuals

- Updated the contributor-only index with direct links to all numbered sources,
  including printing and BEEP. Distinguished the summary builder, original manual
  lookup and low-level device checks. Left the 29 source chapters and database
  untouched. The builder excludes the index by filename.
- Opened the database read-only. All 29 paths and SHA-256 values matched the
  files on disk, and SQLite integrity passed. Checked 556 links, including 131
  fragments across 43 documents, and checked whitespace.

## 2026-12-26 — 0642 — Translate offline review reports and their checks

- Updated offline HTML headings, categories, provenance labels and diagnostics.
  Kept stored fields, the allowlist of reportable data and grading logic intact.
  Adjusted the report expectations for simulated, real and device-disabled runs.
- All 30 related tests passed. A temporary review fixture matched both the pending
  review and simulated-model/isolated-ROM expectations used by the smoke suite.
  Checked report help, whitespace and CodeGraph. No real model calls were made.

## 2026-12-26 — 0643 — Restore the original viewer labels after the CLI translation

- Corrected the earlier local retrieval entry. Three ranking labels shared
  text with the CLI and had changed in the viewer as well. Restored all three
  localized labels, leaving the translated comments in place.
- Compared the complete viewer file with the pre-migration revision. The only
  remaining differences are four comment lines. All 11 handbook retrieval
  tests passed. Checked Node syntax, whitespace and CodeGraph.

## 2026-12-26 — 0644 — Verify the contributor steps without existing build products

- Clarified that the full development build or pnpm --dir tools build must run
  before the first workspace type check. Installation alone leaves the shared
  package declarations unavailable to the MCP and agent packages.
- Generated two byte-identical source archives, checked their hashes and resolved
  the local guide links after extraction. Installed 207 locked dependencies from
  cache with no downloads. Reproduced the missing declarations, then followed the
  documented build sequence. The app built and all four type checks and 564 tools
  tests passed. The Swift build still warns about an existing non-Sendable capture
  in CalculatorControlService. Checked whitespace. No DMG or release was published.

## 2026-12-26 — 0645 — Clarify failures specific to the in-process evaluation harness

- Translated guard messages for missing injected clients, incomplete test wiring,
  incompatible approval hooks and real providers in a sequence trial. Updated
  the corresponding checks in the agent and web entry tests. No change to the
  conditions, permission checks, localized replies or model instructions.
- Rebuilt and type-checked the tools in an isolated copy. All 40 loop, review
  and entry-parity tests passed, including rejection of missing fixtures and real
  providers. Checked whitespace and ran CodeGraph sync.

## 2026-12-26 — 0646 — Check both reviewer configuration failures independently

- The full tools suite exposed a shared Chinese error pattern outside the
  targeted trial tests. Translated the missing-reviewer diagnostic. The tests
  now distinguish a missing reviewer from a forged confirmation flag and still
  assert zero calls to the manual, model and calculator.
- All five direct assistant checks, the four workspace type checks and all 564
  tools tests passed in a clean unpacked source tree with the final files applied.
  The guard conditions and authorization boundaries are unchanged. Ran CodeGraph
  sync and whitespace checks.

## 2026-12-26 — 0647 — Pair the quick evaluation with English prompts

- Added English cards for the same 20 cases and 22 turns, including setup, allowed
  effects, and independent checks. Kept the two angle questions identical and the
  two limit questions distinct. Left Chinese cases, device paths, and grants intact.
- Compared the translations with the original cards. All six dataset tests passed,
  including ID, budget, and turn alignment. No model or ROM was used. The runner
  will select this dataset in a separate change.

## 2026-12-26 — 0648 — Use English labels for original manual excerpts

- Generated citations from stable book IDs and labeled standalone figures in English.
  Preserved original passages, page references, bilingual debug fields, and the
  read-only database. Documented the change to frozen rollout material hashes.
- Six handbook tests passed in an isolated build. Three local keyword searches
  verified 15 passages and their labels, including the G277 figure for “random
  matrix”. No vector rebuild or live model call was needed.

## 2026-12-26 — 0649 — Refresh open debugger views after a language change

- Retained call and retry numbers for pinned comparisons. Refreshed the baseline
  tooltip, preview controls, empty timeline, and footer notices on a language change.
  Preserved the selected image zoom and trace contents.
- All 17 targeted AppKit, preview, and comparison tests passed, including missing-link
  and failed-read cases. Used synthetic traces without launching the calculator app.

## 2026-12-26 — 0650 — Localize local controls and both recap routes

- Added typed English and Simplified Chinese message catalogs for local controls.
  Both /recap and read_recap render the current conversation's accepted keys,
  receipt states, and warnings in the requested language. Kept the original intent,
  stack values, and device text verbatim. Stored receipt failures by reason so a
  later recap can switch languages without changing the earlier model context.
- TypeScript compiled and all 40 targeted assistant, checkpoint, context, loop,
  and lifecycle tests passed. Verified legacy Chinese fallback and both English
  recap paths without granting device access or exposing unverified input.

## 2026-12-26 — 0651 — Localize the independent clear-stack workflow

- Added localized responses for preconditions, declining, expiry, changed objects,
  empty stacks, and verified clearing. Preserved the manual approval and full stack
  recheck. After a CLEAR attempt, a lost receipt tells the user to check the
  calculator without resending. Raw transport exceptions stay out of the answer.
- All 24 clearing, checkpoint, and run-control tests passed using simulated devices.
  The HTTP test needed loopback permission outside the sandbox. Verified one CLEAR
  after approval, none on refusal or mismatch, and no replay after a lost receipt.

## 2026-12-26 — 0652 — Display localized sequence failures in the debugger

- The debugger selects the current language from optional errorText on paired and
  standalone records. For older local sequence failures it retains the code, step,
  and send state and points to the original JSON. External diagnostics remain intact.
  Localized exact empty and unrecognized soft-key markers without changing the LCD,
  slot positions, model text, or redacted export.
- All 33 trace tests and four localization tests passed using synthetic records.
  Both Localizable.strings tables passed plutil. The agent will emit errorText in
  a separate change.

## 2026-12-26 — 0653 — Separate the web assistant language resources

- Split the bilingual arrays into a typed English catalog and a matching Simplified
  Chinese catalog. Kept host language selection and live template interpolation.
  Linked both web and local reply resources from the contribution guide.
- Compared all 149 entries in both languages with the previous source. Keys and
  values matched exactly. The Vue type check, all 58 web tests, and the production
  build passed, including placeholder and language-switch coverage.

## 2026-12-26 — 0654 — Run and score the English quick suite independently

- Bound the runner, local reviewer, and report to one frozen language and case
  selection. The English suite shares 229 reference keypresses, budgets, and
  per-turn grants with the original quick suite. Reports reject mismatched language,
  prompts, evidence, or missing turns. Documented the separate run and score paths.
- All 42 targeted offline tests passed. A scripted provider received all 22 English
  turns with device access disabled. On an isolated HP 50g ROM, scripted basic-02
  produced seven key presses and releases after one approval, an unchanged bottom
  level, [408, 73] on the stack, and no print. This does not measure live planning
  accuracy. No paid model or historical batch was used.

## 2026-12-26 — 0655 — Publish English MCP help without changing tool signatures

- Translated descriptions for all 12 tools and their 15 parameter occurrences,
  and the closed-connection diagnostic. Kept both literal host soft-key markers
  alongside English explanations so clients can interpret them correctly.
- Compared listTools over an in-memory transport before and after translation.
  Removing descriptions produced identical results including constraints and
  defaults. The MCP type check and all 17 tests passed without a calculator.

## 2026-12-26 — 0656 — Translate sequence details when switching languages

- Tool cards select a localized explanation from optional errorText and fall back
  to the original message for older streams. The original receipt and input status
  remain unchanged. Recognize exact protocol markers only within six soft-key slots.
- The web type check, 60 tests, and production build passed. Covered English and
  Chinese cards, switching back, legacy messages, and literal markers in LCD text.

## 2026-12-26 — 0657 — Use English for decoder and socket diagnostics

- Translated local RPL decoder and socket diagnostics while preserving decoded
  objects, command IDs, operand counts, and the host's own error codes and messages.
  Added malformed-object and mock socket tests including empty, invalid, and late replies.
- The shared package type check and 30 tests passed with permission for temporary
  Unix sockets. A TypeScript syntax comparison verified that the two production
  files differed only in string literals and template text.

## 2026-12-26 — 0658 — Offer English and Chinese controls in the local manual viewer

- Defaulted the viewer to English. Separated interface language from content
  selection, preserved query links and original passages, and localized status,
  errors, and CLI labels. Kept databases read-only and selected at launch.
- All 16 query and viewer tests passed. Browser checks on both database editions
  at 320–1440 px covered keyword results, images, draft and selection retention,
  labels, invalid input, and simulated vector failures. The local server returned
  PNGs, both PDF byte ranges, and localized 416 errors. No live model or index
  rebuild was involved.

## 2026-12-26 — 0659 — Localize preflight and review failures from their specific causes

- Added typed English and Simplified Chinese diagnostics for malformed input,
  object encoding, permissions, review, power-on, and preflight. Kept localized
  display pairs out of the tool result. Retained original codes, relative step
  positions, input receipts, caller language defaults, and untagged recordings.
- TypeScript compiled. Two focused runs passed 65 and 29 checks respectively.
  They covered five distinct invalid-input causes, unchanged delivery to the
  model and page, no keys after denial in either language, and recovery checks.

## 2026-12-26 — 0660 — Report incomplete input and readback in the selected language

- Carried typed causes through partial and missing receipts, stack checks, tape
  verification, readback limits, and unlock failures. Shared the receipt summary
  for ON and task steps. Preserved unknown input as null and refused replay.
- TypeScript compiled. Focused runs passed 57 and 49 checks. Lost and partial
  receipts each sent one batch in scripted English and Chinese sessions. A
  mismatched stack returned the observed 3, never the requested 2.

## 2026-12-26 — 0661 — Keep verification and stop notices in the request language

- Separated host replies from model instructions. Localized matching, missing,
  and conflicting evidence, readback failures, and interrupted tasks. Preserved
  model answers, display values, and acknowledged keys. Kept raw abort causes
  in logs instead of exposing them in the stop notice.
- All 81 loop, review, readback, and control checks passed with local loopback
  enabled. A focused 39-test run included new language and timeout assertions.

## 2026-12-26 — 0662 — Carry host stop reasons into the trace in both languages

- Attached optional reasonText pairs to local verdicts and final decisions.
  Kept the original reason, free-form model text, tool exchanges, and returned
  answers intact. The debugger can now switch both the failed tool and its
  final reason, including after an unconfirmed write.
- Passed 59 loop and recovery tests and 34 focused trace and language tests.
  A simulated review streamed through the web renderer switched English to
  Chinese and back with zero keys sent and all six soft-key positions intact.

## 2026-12-26 — 0663 — Distinguish power-on from task input in localized reports

- Rendered the selected host reason in the native timeline and report without
  duplicating the same explanation. Kept untagged traces, provider text, raw
  records, and original answers intact. Reported ON separately from task keys.
- All 40 trace and localization tests passed. Fixtures cover current preflight,
  wake, receipt, tool, and final-decision fields and unconfirmed ON delivery.

## 2026-12-26 — 0664 — Select request and model diagnostics at the HTTP boundary

- Centralized host response strings and preserved the language of valid
  requests. Used English when the request cannot be decoded. Kept HTTP status
  and stable error codes, and required the same local execution and approval
  checks before any provider or calculator access.
- All 52 HTTP, model, CLI, and loop checks passed with local test doubles.
  Assertions cover invalid bodies, rejected client approval settings, model
  list failures, truncation, and malformed tool calls.

## 2026-12-26 — 0665 — Use English for internal session and validation diagnostics

- Updated host-generated lock, checkpoint, client, readback-schema, and
  cancellation diagnostics. Preserved host-supplied MCP errors, model tool
  descriptions, manual instructions, and the literal OCR markers.
- TypeScript compiled and all 84 targeted session, command, sequence, manual,
  trace, and localization tests passed. No live model was used.

## 2026-12-26 — 0666 — Keep offline usage checks independent of Chinese diagnostics

- The full suite exposed two remaining assertions on Chinese SDK errors.
  Checked the stable error codes and English diagnostics for truncation and
  malformed tool calls. No changes to accounting, callbacks, or provider calls.
- All four offline metering tests passed with scripted responses. The separate
  SDK-to-AppKit check also passed via the menu and WebKit message routes.

## 2026-12-26 — 0667 — Describe manual references in English at the model boundary

- Translated the instruction attached only when manual text or figures are
  present. Kept the user request and manual excerpts separate. Examples still
  grant no authority and cannot supply inputs or device observations.
- The agent built and all 29 focused tests passed. These covered the three
  SDK adapters with intercepted requests, repeated attachments, empty results
  and bilingual retrieval. No index rebuild or live model was involved.

## 2026-12-26 — 0668 — Separate English model instructions from the requested response language

- Rewrote the calculator and proposal review instructions in English. The
  language setting selects the default answer and clarification language.
  Explicit user requests still take priority. An omitted setting retains
  Simplified Chinese. Kept the command groups and CAS filtering intact.
- All 58 focused tests passed with local loopback, including review, passive
  reads, power-on, approvals, recovery and language selection. These checks
  exercise scripted responses and do not assess live interpretation.

## 2026-12-26 — 0669 — Translate model tool descriptions and evidence references

- Translated all seven dialogue tools, nested parameter descriptions, remaining
  step budgets and the verified action summary. Kept reference syntax, the
  separation of timing and output order, and the limit on supplemental steps.
- All 56 focused tests passed. Compared 601 generated tool lists with 5a12feb.
  Removing descriptions left identical tool names, order and input schemas.
  The command groups also matched with CAS enabled, disabled or unspecified.
  No model supplied any proposals in the comparison.

## 2026-12-26 — 0670 — Label conversation history and verified state in English

- Translated history labels, new-task and resume guidance, and the compact
  execution summary. Kept message content, receipts, signature replay and
  calculator observations in their original form.
- All 54 history, checkpoint, trace and loop tests passed. A partial key
  receipt produced an English explanation while the literal LCD marker and
  the accepted key prefix survived compression. No device was required.

## 2026-12-26 — 0671 — Keep correction requests in English across interface languages

- Centralized instructions for incomplete declarations, missing goals and
  supplements. On a failed check the model receives the English verification
  reason. The host retains its localized verdict, raw receipts and trace.
  Clarified the evidence requirement for met items and intermediate levels.
- All 60 targeted tests passed. Covered both answer languages, missing claims,
  bad references, mismatches, supplemental review and no duplicate input.
  Retry counts, permissions and tool selection are unchanged.

## 2026-12-26 — 0672 — Check the model instructions after SDK serialization

- Added offline coverage for OpenAI, DeepSeek and Claude. Intercept the
  encoded request at fetch, compare both answer languages, and preserve
  the original history, question and synthetic manual excerpt verbatim.
- All 14 SDK, message and trace tests passed. A separate before-and-after
  comparison captured 74 scripted requests per revision across the three
  adapters, including both quick suites and reference corrections. Apart
  from instruction and description text, the payloads matched 5a12feb.
  The checks cover request construction only.

## 2026-12-26 — 0673 — Compare paired prompts without combining evaluation results

- Sent all 22 turns of quick and 22 turns of quick-en through separate
  scripted trials. Checked every complete user message, including the previous
  question and answer on follow-ups. The two suites share English instructions
  and tool definitions after accounting for the requested answer language.
- All 11 quick, no-device and trial tests passed. The provider paused every
  request by design. This check supplies no model success rate.

## 2026-12-26 — 0674 — Document the language of instructions, answers and receipts

- Linked the source of each part of the model request and the tests for
  provider serialization and paired questions. Documented the fallback
  language and the distinction between correction prompts and tool data.
- Checked 17 local link targets and fragments on the changed lines. The
  strict probes passed all 35 checks. An isolated replay matched the LCD,
  stack objects and paper at 281 checkpoints over 100 cases. This replay
  uses reference key paths and does not involve a model.

## 2026-12-26 — 0675 — Serve the English website at the project root

- Moved Simplified Chinese to `zh/` and retained the static `en/` entry for
  previously shared links. The switch follows each document's alternate link.
  Canonical URLs, localized metadata, images and guide links agree at both depths.
- The production build and all five tests passed. In an offline browser, loaded
  and refreshed all three entries under `/Mac50g/` at 320, 390, 988 and 1280 px.
  Checked language round trips, workspace images, mobile navigation and download
  targets. No installation, push or Pages deployment took place.

## 2026-12-26 — 0676 — Pair all main and fault evaluation cards in English

- Added 100 English ROM cases and 14 simulation-only fault cases. Kept
  prompts separate from setup, permitted effects and review criteria. Preserved
  original cards and the frozen English quick sample.
- All 13 dataset and quick tests passed. Matched all 131 turns for IDs, order,
  numeric inputs, lane and budget. Checked minimal pairs for payment timing,
  variance and confirmation separately. This verifies fixtures only.

## 2026-12-26 — 0677 — Select and score each English suite independently

- Extended the suite selector to English development, holdout, stratified,
  full and simulation groups. Each language binds its own prompts, default
  answer language and review records to the existing paths and grant limits.
  The live runner rejects both fault suites before preparing a device.
- All 40 focused tests passed, including the full 115 turns in each language
  with scripted pauses and no device. Initialized and rescored blank plans for
  all 12 selectors. Previously frozen reviews still need their original scorer.
  No live model results are implied.

## 2026-12-26 — 0678 — English summaries for calculator basics through matrices

- Add chapter 1–10 companions in `tools/ai-assistant/skills/en/`. Keep the original
  file names, line positions, 113 headings, seven fenced examples and inline
  command tokens aligned with the indexed sources. Leave all source digests intact.
- Check RND and TRNC against C527 and C674 and replay the examples on an isolated
  HP 50g 2.15 ROM. Read 1.46 and 1.45 respectively. For (3.5,−1.2) read magnitude
  3.7 and ARG −0.330297354829 in RAD. Verify the two different signs in the vector
  example with stable LCD reads, yielding final components 0 and −6. Document
  the differences with the source at the point of use.

## 2026-12-26 — 0679 — English summaries for mathematical operations

- Pair the linear algebra, graphics, calculus, differential equations, probability
  and statistics chapters with their English companions. Preserve formula syntax,
  examples, key names and the source line positions used for navigation.
- Compare all 107 headings and nine fenced blocks against the eight source files.
  Check the embedded command literals and confirm the original SHA-256 digests
  still match the bundled summary database.

## 2026-12-26 — 0680 — English summaries for programming and device operations

- Add English companions for chapters 19–29. Compare 107 headings and ten
  fenced examples. Across all 29 files the line layouts and nonlocalized inline
  literals agree with the sources and all original database digests still match.
- Verify the programming notes against advanced reference entries C148, C222,
  C605 and C715. Read back a DO loop returning 2 and START loops executing once
  for equal and descending bounds on an isolated 2.15 ROM. Confirm the displayed
  length of `"GOODJOB"` is 7 and the stack holds a real 7. Identify the source
  discrepancies without modifying indexed text or the original-search pipeline.

## 2026-12-26 — 0681 — Bilingual chapter navigation and offline lookups

- Link each English chapter to its indexed source from the maintenance table.
  Add a dependency-free phrase lookup in either language with English output,
  both paths and the matching line range. Keep the model's tools unchanged.
- Share the existing section parser with the summary builder and reject mismatched
  chapter names or section boundaries. Verify the complete 309-section mapping
  and every source digest against the unchanged read-only SQLite database.
- Run all 20 chapter, query and viewer checks. Both language queries for random
  matrix resolve to the same passage in chapter 11 from outside the repository.

## 2026-12-26 — 0682 — English Q01–Q16 sequence trials

- Freeze English queries separately from the prototype, with the same stack,
  device, entry and paper requirements. Bind the permit, revision, language and
  scripted verification to the selected edition. Test both mismatched grants.
- Pass 25 offline checks and all 16 English scripted trials on an isolated
  HP 50g 2.15 ROM. Observe 16 vector retrievals, 33 scripted responses, 76 steps,
  205 level reads, 878 in-task transitions and seven prints. Q12 completes only
  the missing steps. This verifies the harness and ROM, without a live model.

## 2026-12-26 — 0683 — Independent English rollout and evidence audit

- Add a final `--english` selector for 20 ROM trials and eight device-disabled
  decisions. Keep H02 and H06 as written. Bind each question, language and trial
  to the selected plan and isolate its records, manifest, budget and resumption.
- Apply the same thresholds to each edition. Reject mixed records during read-only
  reporting and evidence audits, even when a question has identical text.
- Pass 31 offline rollout checks. Recompute the 56 original paired records and
  compare both reports byte for byte with the earlier output. The audit remains
  consistent and the historical gate remains unmet. No new paid requests.

## 2026-12-26 — 0684 — English reviewer notes for every reference path

- Pair 114 sets of English annotations with 131 original turns and 327 steps.
  Let reviewers inspect an English card and its checkpoints by ID. Only the
  original paths supply setup and segment keys, bounds and counts. Preserve
  zero-key checks and keep simulated faults free of device operations.
- Pass all 22 path, dataset, request and scoring tests, including numeric tokens,
  literal steps, malformed pairs and attempts to replace device data. Replay
  1,120 keys on a separate ROM and compare the LCD, raw stack and printer at all
  281 stored checkpoints. Leave the scoring files and historical records intact.

## 2026-12-26 — 0685 — Offline checks for documentation links

- Validate local links, images and heading fragments in active Markdown, using
  tracked file names in a checkout and a filtered tree in a source archive.
  Recognize historical anchors, duplicate and Unicode headings, and skip example
  code, third-party originals, archived source notes and external URLs.
- Pass six regression checks and inspect 594 local targets including 132 fragments
  across 99 documents. The checker needs only Python's standard library.

## 2026-12-26 — 0686 — Targeted English copy checks

- Check active engineering prose, code comments, test labels, common diagnostic
  calls and the English model and resource files for accidental Chinese text.
  Preserve localized copies, quoted requests, explicit anchor IDs, source fixtures,
  protocol markers and the language menu's native name.
- Run the checker and five regression tests with Python 3.9 and 3.14. Exercise
  negative fixtures including multiline diagnostics and untranslated tool help.
  All 11 language and link tests pass. The static check targets Chinese text,
  leaving actual placeholder matching and reply behavior to the runtime suites.

## 2026-12-26 — 0687 — Run segmentation report checks without importing a PDF reader

- Defer the PyMuPDF import until the evaluation actually extracts PDF pages.
  Document the separate synthetic check and the full local experiment. Preserve
  the edition checks, segmentation algorithm and model request format.
- Run all nine offline segmentation and English report tests on Python 3.9 and
  3.14 without PyMuPDF. The tests mock the model and use temporary files only.

## 2026-12-26 — 0688 — Read-only language checks on pushes and pull requests

- Add a workflow for English copy and links, native and web localization,
  host replies, model and MCP definitions, the manual indexes and bilingual
  cases. Reuse the site's pinned checkout and Node actions with read-only
  permissions. Do not publish the website or use a ROM or provider.
- Validate the workflow structure and shell syntax, then run the commands
  locally on macOS against an extracted tree with Node 24.21 and pnpm 10.13.1.
  Pass all 610 tools tests, 28 Python checks, 17 offline handbook checks, five
  website tests and 15 native tests. Three additional database-dependent
  handbook checks pass in the equipped checkout. Hosted CI has not run.

## 2026-12-26 — 0689 — Pair reviewed language trials at a fixed revision

- Add a read-only comparison for all six Chinese and English suite pairs.
  Keep independent scores and list outcomes by case and repetition. Validate
  both locks with the unchanged scorer. Check generated batch metadata and
  distinguish standalone reviews without provider information.
- Pass 23 offline scorer, dataset, comparison and request tests on Node 24.
  Cover reordered records, incompatible runs, shared evidence, planning-only
  sheets and pending judgments. Check the updated links and language rules.

## 2026-12-26 — 0690 — Check new assistant and MCP modules by default

- Cover new TypeScript and JavaScript modules even when a tool or prompt moves
  to a new path. Preserve translated resources, explicit control aliases, search
  terms, display markers and test inputs. Continue checking comments and
  diagnostics in the input modules.
- Pass 12 language and link tests on Python 3.9 and 3.14. Scan 672 files
  and 599 local links with no findings.

## 2026-12-26 — 0691 — Record the bilingual prompt and device comparison

- Compare the assistant at 5a12feb and 4176aa6 using separate text-only
  Codex contexts and the same public questions. Record all four configurations,
  limitations, source links and independent ways to repeat the checks. No paid
  provider ran and no prompts or approval rules changed during this study.
- The updated Quick runs agreed on all 20 initial tools. Each configuration
  verified 19/20 tasks on the isolated HP 50g ROM, including two English
  read-first follow-ups across the four configurations. Q13 sent zero keys.
  Each passed eight disconnected decisions and five independent answer checks.
- Check the 48 original queries per language and 38 additional pairs. Recheck
  21 integration tests and the full Swift suite on an exported tree. Swift
  passed 647 tests, with two fixture-dependent tests exercised separately and
  one optional Real 48GX skin test skipped. Validate 614 links and 139 fragments.

## 2026-12-26 — 0692 — Plan a separate calculator for agent exploration

- Record the [dual-instance sandbox](AI_AGENT_ARCHITECTURE.md#dual-instance-sandbox)
  design for HP 50g ROM 2.15. Separate background key and UserRPL experiments,
  checkpoints and evidence from authorized operations on the user's calculator.
  Cover manual lookups, screen observations, debugger preview and document handoff.
- Correct the foreground `keys` description. The earlier table implied free
  menu navigation, but preflight requires a recognized object or command.
- Define [seven pending stages](AI_AGENT_ARCHITECTURE.md#sandbox-implementation-plan)
  with acceptance checks and rollback. Keep the existing sequence evaluation
  results separate from future live exploration tests.
- Pass all 12 language and link checker tests and both repository scans.
  This change covers documentation only. No ROM or model ran. Begin S1 by
  verifying concurrent use and private routing in an independent helper process.

## 2026-12-26 — 0693 — Run two HP 50g instances in separate processes

- Complete [sandbox S1](AI_AGENT_ARCHITECTURE.md#sandbox-implementation-plan).
  Emu48+ keeps the chipset and ROM global. Keep the C core unchanged and start
  the same app executable in a headless mode before AppKit. Share the fresh,
  silent, nonpersisting session setup with `AgentEvaluationHostTests`. The
  app sends only the verified 2.15 ROM through a private Unix socket pair.
  The helper gets no document, card, provider environment or foreground socket.
- Add `CalculatorSandbox`, `SandboxChannel` and `SandboxHelper`. Bind each reply
  and operation to the role, launch, ROM session, conversation and task revision.
  Reject overlapping commands until verification finishes. Park the idle worker
  after two seconds. A read leaves it paused. Stop on cancellation, replacement,
  socket loss, timeout or exit. Keep the existing foreground protocol intact.
- [Run both ROMs](../Tests/Mac50gAppTests/SandboxConcurrencyTests.swift) with
  native foreground input and private helper taps. Match all 52 foreground and
  48 helper matrix transitions, raw stack objects, LCD text, six menu slots and
  separate paper IDs. PR1 produced exactly `73\r\n` and `17\r\n`. Inspect all
  five frame dumps. While the helper's cycle count stayed fixed, the foreground
  reached 75. The helper resumed to 20. After killing the helper, a stale tap
  failed and the foreground reached 76 with the original roll and session.
- Pass six [lifecycle tests](../Tests/Mac50gAppTests/SandboxLifecycleTests.swift)
  in Debug and Release. Cover disabled and read-only access, invalid ROMs,
  missing sockets, wrong identities on both ends, disconnect, a blocked read,
  explicit stop and automatic timeout. The offline agent tests also made zero
  client opens with device access disabled.
- Build the app with `script/build_and_run.sh --build`. Run the
  [two-display check](emulator/DEBUG_CLI.md#check-both-hp-50g-displays).
  Foreground F6 reached Memory Clear while the helper still offered memory
  recovery. Verify helper exit after normal quit and after killing only the
  isolated debug parent. A separate Release helper matched all 10,480 pixels
  in both frames before and after its own F6 and confirmed one completed tap.
- Pass 655 Swift tests with `--no-parallel`. Exercise both opt-in tests
  separately with the debugger fixture and 16 isolated ROM cases (76 steps,
  205 stack levels, seven prints, 930 matrix transitions). The optional
  Real 48GX skin was unavailable. Parallel UI tests raced over the shared
  language preference. Reproduce the debugger assertions on parent `9db17f0`.
  Pass all 614 tools tests, 12 checker tests and the repository language and
  documentation scans. No model ran. S2 still owns continuation, authorized
  copies and checkpoints. Agent access to the helper remains disabled.

## 2026-12-26 — 0694 — Preserve the virtual printer across sandbox restores

- Prepare S2 by cloning the existing HP 82240B core through the C ABI. The
  reference printer separates clearing the roll from resetting the decoder.
  Replaying paper bytes alone loses power, print modes and partially received
  graphics or escape sequences. Each restore clones the saved printer again.
- Add in-memory checkpoints to `HP82240PrinterPipeline`. Reject incomplete
  infrared frames, pending commands and transport data. Restore diagnostics,
  invalidate abandoned commands and publish the restored roll under a new ID.
  Allow private sessions to suppress hex and text payloads in system logs.
- Pass 73 focused printer, serial and infrared tests on an isolated export
  of the staged Swift package, including four new cases that cover repeated
  restores, equal-length rolls with different bytes, cross-instance restore,
  power and decoder state, transport errors and counters after a machine reset.
  The sandbox still needs to capture the printer and machine together.

## 2026-12-26 — 0695 — Copy the foreground and restore private sandbox checkpoints

- Implement the native state operations in [sandbox S2](AI_AGENT_ARCHITECTURE.md#sandbox-implementation-plan).
  Emu48+ saves the chipset and internal ports together. Use Mac50g's v3
  machine snapshot and ROM-bound envelope. Hold the main actor and existing
  control gate for one worker query. Reject busy, locked, held-key and mounted
  card states without cancelling user input. Consume a local, single-use
  approval for the foreground session and task before launching a paused copy.
- Extend `CalculatorSandbox`, `SandboxChannel` and `SandboxHelper`. Bound the
  boot frame at 8 MiB for the Base64 ROM and snapshot. Verify the re-exported
  machine byte for byte and compare the source LCD, stack, modifiers and status.
  Start with blank private paper. Keep up to eight machine and printer
  checkpoints in the helper. Restore to a new ROM session, revision and paper
  ID. Check the printer bytes directly. Retire later checkpoints, keep rollback
  metadata and reject obsolete routes. Continuation requires the same owner
  conversation and a newer task revision with no increase in access.
- In [two real ROMs](../Tests/Mac50gAppTests/SandboxConcurrencyTests.swift),
  copy RAD, stack `73` and HOME variable `A = 19`. Print `73` privately, save,
  store `42`, switch to DEG, recall and print. Restore RAD, the original stack
  and exactly `73\r\n` in place of `73\r\n42\r\n`. Recall `19` again.
  Verify the original foreground session, matrix events, LCD, raw objects
  and paper. Add on the foreground to get `92`. A second restore leaves
  that result intact. Neither a clean boot and tap nor a read-only copy
  wakes the powered-off foreground. Manual ON recovers `92`.
- Pass both dual-ROM cases and all 13 [lifecycle tests](../Tests/Mac50gAppTests/SandboxLifecycleTests.swift)
  in an isolated Debug build of the staged package. Pass the lifecycle tests
  in Release. Reject wrong-ROM, damaged and truncated snapshots, interrupted
  copies, stale checkpoints and replies across conversations. Restore twice
  in a Release helper and match the two AppKit dumps around F6 on all 10,480
  pixels with no dependency on Debug matrix tracing. The AppKit copy command
  and stage acceptance record follow separately. No agent tool changed.

## 2026-12-26 — 0696 — Verify sandbox copy and recovery in the app

- Complete [sandbox S2](AI_AGENT_ARCHITECTURE.md#sandbox-implementation-plan).
  Add [explicit diagnostic options](emulator/DEBUG_CLI.md#check-a-copy-and-restore-a-checkpoint)
  to `AppDelegate` and `Mac50gDebugOptions` with parser tests. Use only an
  isolated AppKit session with no saved machine or control service. Copy
  after foreground input settles. A checkpoint key grants one diagnostic
  tap in the helper. Verify release and two matching idle frames, then
  restore and compare the status, stack and LCD before dumping.
- Build with `script/build_and_run.sh --build`. Verify all three paths
  in the packaged app on HP 50g ROM 2.15. The default pair showed Memory
  Clear and the recovery prompt independently. A read-only copy preserved
  the recovery prompt. After foreground F6, copy, private F6 and restore,
  both displays showed Memory Clear with F6 labeled OK. Compare all pixels,
  display power, contrast and annunciators. Confirm all three helpers exited.
- Pass 669 Swift tests with `--no-parallel`. Run the two opt-in tests
  separately using the AppKit debugger fixture and 16 isolated ROM cases
  (76 steps, 205 stack levels, seven prints and 930 matrix transitions).
  The optional Real 48GX skin was unavailable. Pass all 614 offline tools
  tests, 12 checker tests and repository language and link scans. No user
  document or provider was involved. S3 covers retrieval and observation.
  The model and MCP still have no access to the helper.

## 2026-12-26 — 0697 — Keep graph soft keys when a glyph reaches the bottom row

- During S3 probing, the HP 50g 2.15 GRAPH and PICTURE dumps showed a
  descender on the comma in F2 `(X,Y)`. The required solid bottom line
  hid all six slots. Let `HP50gGlyphMatcher` accept a gap only in an exact
  inverted MiniFont match. Keep the top borders, separators and empty
  slots strict. The foreground response schema is unchanged.
- Add a regression with the seven real menu rows and a damaged border.
  Pass 25 glyph and screen recognition tests. Compare both dumps against
  the decoded slots. GRAPH shows ZOOM, (X,Y), TRACE, FCN, EDIT and CANCL.
  PICTURE retains blank F1, F3 and F4. The plot body still needs handling
  as graphics in the sandbox observation layer.

## 2026-12-26 — 0698 — Share physical key legends with the sandbox

- Extract the existing AppKit keyboard layout from `HP50gKeyboardPanel`
  without changing any of its 51 key definitions. `SandboxKeyLegends`
  exposes normal, left Shift, right Shift and Alpha markings in canonical
  key order without opening a window or contacting a calculator. F1–F6
  point to live LCD slots. Missing printed legends encode as empty strings.
- Compare the original definitions and pass three catalog tests covering
  JSON, the six LCD mappings, Alpha A–Z and every rendered AppKit keycap.
  Reading a printed legend grants no input access.

## 2026-12-26 — 0699 — Follow manual references during a sandbox task

- Add a read-only task lookup for repeated searches, adjacent passages in
  PDF reading order and cited page regions from the original library. Pin
  document SHA-256 values, share text and image limits, and discard canceled
  or obsolete results. Preserve text when a figure is missing. Keep the
  foreground loader and the initial five-hit search in place.
- Pass all 617 offline tools tests including the new SQLite fixtures.
  With the installed local Qwen embedding model, search for Calculator
  Modes and then Equation Writer in the same lookup. Read G031 on PDF 41
  and C179 on PDF 195, then G032 and C180 respectively. Confirm explicit
  keyword fallback with vectors unavailable. No model provider was called.

## 2026-12-26 — 0700 — Observe screens and soft-key changes outside the main stack

- Match two consecutive released, idle observations of the same private
  session. Read the LCD off the main actor and recheck the route and
  sequence before returning it. Preserve the bitmap, text, focus when
  clear, modifiers and all six slots. Distinguish blank, unreadable and
  absent slots. Compare their pixels even when text is inconclusive.
  Return complete objects only for a reliable main stack. Report new
  paper only across a shared roll and byte prefix in the same revision.
- Pass three screen tests including 29 dumps from a live ROM 2.15 helper.
  Compare the dumps with labels and text through Algebraic and RPN, a
  picker, Std focus, input, a Too Few Arguments dialog over 73, two
  Equation Writer menus, PICTURE, a graph and power-off. Check the
  tall parentheses in COS(7) and the SIN(X) draft, the accepted function
  and the plotted curve. Verify level one returns to 73 and PR1 adds
  only 73 plus CRLF. Confirm zero foreground key events and unchanged
  foreground pixels, stack and paper. Reject damaged glyphs, overlays,
  old frames and tape from another revision. Complex two-dimensional
  math still requires inspecting the LCD image.

## 2026-12-26 — 0701 — Check manual lookups during live sandbox navigation

- Pause a deterministic ROM test at CALCULATOR MODES, the EQW key
  legend and the graph menu. Check the original library while both ROMs
  stay alive. Compare stack readback, tape, input count, display and
  labels on return. A long lookup exposed a blinking cursor. Accept only
  an exact single cursor difference in the blank editor. Fix a separate
  false parenthesis match across the hidden cursor gap and test both phases.
- Pass the local vector and keyword runs. The vector run returned G031,
  G066, a 43,928-byte region on PDF 85 and G067. Verify that NXT reveals
  CMDS, HELP and four blanks as described on the page. The keyword run
  returned G031, C179, a 54,734-byte region on PDF 195 and C180. Confirm
  missing media leaves the citation and text intact. TRACE initially
  ranked matrix trace first in both runs. Add neighboring labels from
  the live menu and verify G438, PDF 443–444, discusses all four graphics
  controls. Check the packaged handbook runtime separately. The fixture
  supplies the decisions and contacts no provider.

## 2026-12-26 — 0702 — Verify S3 observations in the packaged app

- Use the stable reader for cold boots, authorized copies and restored
  checkpoints. Add sandbox-only JSON dumps of the visible display and
  all 51 printed key legends. Exclude route IDs, machine objects and
  tape. The foreground dump formats and result schema stay unchanged.
- Build and launch the debug app with an isolated ROM. Compare every
  TXT and PBM pixel with each other and the JSON with independent ROM
  observations at boot, Memory Clear, modes, the RPN picker, the accepted
  function and the graph. Recover copies of the form and sine curve
  after a private key and restore. Check all 11 helper PIDs exited.
- Allow recovery to settle between the first two F6 taps. With temporary
  host key code 2 for SIN, the app twice displayed Y1(X)=X, even with a
  longer delay. With code 8, verify Y1(X)=SIN(X) and the curve. The
  direct sandbox matrix test had no such miss. Keep this host binding
  issue separate from screen recognition. No preference changes.
- Pass the Swift suite with 676 cases and three skips. Run the debugger
  and isolated evaluation host separately. Only the optional Real 48GX
  skin check remains unrun. Pass both foreground stress checks and 16
  ROM cases covering 76 steps, 205 stack levels, seven prints and 930
  key transitions. Together with the manual and LCD evidence in 0697–0701,
  this completes S3. Model-directed exploration remains in S5.

## 2026-12-26 — 0703 — Verify bounded sandbox gestures on ROM 2.15

- Add taps, 50–1,500 ms holds and two- or three-key chords to the private
  helper. Check distinct matrix targets on both sides. Use the existing
  Emu48 keyboard path, wait for each accepted edge, release in reverse
  order and check the mailbox, matrix rows and ON line after release.
- Serialize a cancellation for the pending gesture on its own connection.
  Require the actual released prefix before returning. Keep the checkpoint
  when the helper responds and retire the route on a missing receipt.
- Verify both Shift+ENTER mode changes, left Shift+SPC yielding symbolic
  pi, the displayed fraction pi/2 and exact integer 1 after SIN. Cancel a
  1,500 ms hold after 200 ms, reject a concurrent key and restore on the
  same helper. The foreground still displayed 73 with identical pixels,
  raw stack, tape and input trace.
- Pass 85 gesture, lifecycle, input pipeline and foreground control tests
  and all 617 tools tests including foreground rejections. Next, bound
  running programs and add guarded input segments for S4.

## 2026-12-26 — 0704 — Bound private ROM execution and printing

- Give only the sandbox worker an instruction and wall-time ceiling.
  Stop on its own queue, including a busy ROM after key-up. Cap IR and
  serial bytes before the virtual printer grows the tape. Keep foreground
  execution and printing unrestricted by these limits.
- Carry cumulative keys, instructions and paper across checkpoint restores
  and clean restarts. Return the stop reason and released edges. Block
  further input and saves until recovery. Keep a stopped frame out of
  normal stable observations.
- Test an actual WHILE loop at three million instructions and continuous
  PR1 at a lower nine-byte test cap. Both stopped without requests from
  the host. Verify frozen cycles, three complete lines of 7 on the private
  roll, rejected writes, two restores, a working 7 ENTER and an unchanged
  foreground 73. A separate probe reached the default four million
  instructions. Check the time ceiling with a deterministic clock.
- Pass 27 budget, printer and lifecycle tests and the gesture regression.
  Next, check screen-dependent sequences and program correction.

## 2026-12-26 — 0705 — Guard dependent keys and report the released prefix

- Validate up to eight segments, 64 physical presses and 12 seconds of
  scheduled holds and chord spacing before sending any prefix. Reserve
  the route during readback and stop after a ROM error or unexpected
  prompt. Keep the proposed count, submissions, actual matrix edges,
  fully released gestures and resulting screen separate.
- Check the first key against the screen type, modifier bits, selected
  item or labeled slot required by that segment. Repeat the check in the
  helper. An initial rerun stopped at an empty equation editor. Allow
  up to 300 ms for the ROM to become idle before checking, without
  waiting for a mismatched label to return or retrying input.
- Pass both batch tests four consecutive times after the change. Verify
  NXT changed F1 from EDIT to CMDS. Neither F1 nor the trailing digit
  reached the matrix. Check a changed menu focus, the accepted formula
  Y1(X)=SIN(X), the actual sine curve, return to 42, underflow before
  a suffix and cancellation with both chord keys down. Verify identical
  foreground 73 readbacks and no extra native edges.
- Next, exercise UserRPL entry, editing and recovery through this path.

## 2026-12-26 — 0706 — Enter, correct and run UserRPL on the sandbox ROM

- Spell program bodies and edits with Alpha and numeric legends, spaces,
  arithmetic keys and line breaks. Leave name resolution and compilation
  to the ROM. Reject unmapped characters before sending input. Keep raw
  physical gestures available. Check the PRG header before typing and
  DOCOL at level one before the program edit and EVAL shortcuts.
- Recognize wrapped programs with indented continuation lines and closing
  delimiters. Distinguish the syntax prompt from the program editor and
  a runtime error from its hidden stack. On Invalid Syntax, acknowledge
  the visible OK, complete IF 1 THEN 7 END in place and verify integer 7.
- Run « 2 + » on the empty stack. Verify Too Few Arguments and a hidden
  2. Restore the program, open its editor, insert 3 and rerun to get 5.
  Run « DEPTH PR1 » and verify the real 1. over integer 5 and exactly
  one private line. Reject DEPTH in the foreground encoder. Also cancel
  WHILE during EVAL and confirm the following key was never sent.
- Pass ten program, budget, screen and batch tests plus 617 tools tests.
  Check the release helper independently with 102 actual matrix edges,
  four restores and 13 LCD dumps identical to the debug test frames.
  Next, finish plot geometry, packaged app and full regression checks.

## 2026-12-26 — 0707 — Compare the sandbox graph with its actual plot window

- Hold left Shift and tap F2 to inspect WIN on the private calculator.
  In a separate probe, two sequential taps left the stack on screen.
  Verify the displayed horizontal range of −6.5 to 6.5 and vertical
  range of −3.9 to 4. Compare the rendered sine trace within one pixel
  at all 98 columns clear of the axis and ticks. Pass both batch tests.
- Build the app bundle. Run its private helper independently and confirm
  102 matrix edges and four restores. Match all 13 selected key, program
  and error displays to the debug tests and release run.
- Launch the isolated AppKit debug app twice. Compare all 10,480 pixels
  per display with the independent captures, the PBM with the text
  dump, and the JSON with all six slots. Verify independent recovery
  and Memory Clear prompts, then matching Memory Clear frames after
  a private F6 and restore. Verify all four helper processes exited.
  Finish the complete foreground and Swift regressions before S4 signoff.

## 2026-12-26 — 0708 — Keep UserRPL assignments and printing inside a live copy

- Start from a foreground 73, with A stored as 73 in HOME and one line
  of 73 on paper. Authorize a local copy and compare its pixels and
  stack. Use manual quote keys within program entry in the copy and
  continue the foreground calculation to 74 during the experiment.
- Compile and run « 19 'A' STO A PR1 » in the helper. Verify 19 above
  the copied 73, one line of 19 on a different roll and another 19
  after recalling A. Recall A on the foreground to verify 73 above 74.
  Compare raw objects, LCD dumps, exact foreground input edges, session
  identity and unchanged paper. Pass the isolated two-ROM regression.
- Next, include this case in the complete suite and publish the S4
  evidence in the agent architecture.

## 2026-12-26 — 0709 — Verify S4 sandbox execution and foreground isolation

- Mark S4 complete and document the native input, recovery and execution
  limits. Provide a focused Swift test command and identify the LCD dumps
  for chords, dependent keys, program repair and copied variables.
  Rerun all ten focused tests in a fresh output directory. Pass all ten
  and match all 46 PNGs byte for byte with the earlier captures.
- Check three overlapping keys in the release helper. Verify all six
  matrix edges, a late cancellation that leaves ENTER usable, and 123
  on the LCD. Cancel another chord with all three keys down. Verify
  three releases, restore the empty stack and confirm integer 2.
- Pass 521 XCTest and 166 Swift Testing cases with three default skips.
  Run the isolated device host and the AppKit debugger separately. Both
  pass. The optional Real 48GX KML is unavailable. The release build
  retains an existing Sendable capture warning in CalculatorControlService.
- Pass all 617 tools tests. Check 16 isolated foreground scenarios with
  76 steps, 205 stack levels, seven prints and 930 matrix transitions.
  Pass two stress tests and five rejection and interruption tests covering
  lost receipts, cancellation, partial input, dialogs, shutdown and lock
  changes. Keep the existing foreground command checks.
- These runs used deterministic inputs on HP 50g ROM 2.15. S5 still owns
  model-directed exploration, disclosure checks and the passive preview.

## 2026-12-27 — 0710 — Give the assistant a private, cancellable MCP connection

- Add an optional native sandbox device to the sidecar launcher. Transfer
  one duplex socket as stdin. Keep stdout for the server URL and preserve
  the existing parent pipe when the app supplies no sandbox.
- Expose one private MCP tool. Reject other tools, repeated request IDs
  and concurrent writes. Scope cancellation to the pending request and
  retire the private device on disconnect. The TypeScript client checks
  the peer before any operation and has no foreground fallback.
- Pass five native launcher and transport tests and two TypeScript tests.
  The first short RPC timed out with a blocking FileHandle read. Read
  partial socket frames with recv and verify split messages. Connect the
  SDK in a real Node child to a Swift test peer. Verify a 400,000-character
  reply, cancellation, the next response and clean shutdown.
- The launcher still needs the native device and the agent tools before
  it can offer exploration.

## 2026-12-27 — 0711 — Show sandbox-only execution and private evidence in chat

- Offer a third conversation mode only when the local host advertises
  a sandbox. Capture the restriction on submit, reject any foreground
  confirmation in this mode and reset the selector on a new conversation.
- Display verified sandbox frames, attempt number, virtual tape and
  confirmed key groups separately from foreground receipts. Keep image,
  printer and tool data out of the next turn's chat history.
- Pass 66 web tests, Vue type checking and the production build. Exercise
  the app with simulated server events and render both languages. Check
  that a standalone page omits the mode and an invalid image cannot load
  an external URL. Host enforcement and live model checks follow.

## 2026-12-27 — 0712 — Bind private calculator evidence to one attempt

- Added strict tool schemas for physical gestures, UserRPL, observations, manual lookups, checkpoints and final claims. The conversation owns the device identity. Only local checkpoint aliases and attempt receipts reach the model.
- Validate the private role, owner, session lineage, matrix transitions, six soft keys, main-stack objects, LCD and paper prefix. Restore and restart retire old references. An uncertain write invalidates the last observation. Require the latest receipt, exact declared values, actual new tape and evidence for every met requirement.
- Built the agent and ran all six sandbox transport and session tests. Synthetic frames covered invalid owners, malformed and missing readback, stale checkpoints and claims, repeated displays, inspection-only access, restart and continuation. These are boundary tests with no provider or ROM.
- Next, pair the native receipts with the existing model loop and expose the validated observations to the debugger.

## 2026-12-27 — 0713 — Serve clean HP 50g observations over the private link

- Added the main-actor sandbox adapter and strict native request decoder. Only the original ROM crosses from the foreground. A new owner starts clean. Hold one reservation through execution, recognition and encoding. Return the stable LCD, full RPN stack when available, tape, costs, matrix transitions and key legends. Save the checkpoint and its evidence together.
- Ran four adapter and three screen tests with ROM 2.15. The foreground kept A = 7391, stack, tape and input history. The helper saw a cold-boot prompt and an absent A. After restore, it evaluated a program and read 5 from both the stack and private printer. Tests also covered a held-key cancellation, busy rejection, expired checkpoints, continuation, restart and malformed requests.
- The adapter has no import or foreground execution operation. The next integration check will drive it from the agent over the private descriptor.

## 2026-12-27 — 0714 — Follow private calculator attempts in the Agent Debugger

- Added a read-only AppKit sandbox tab. Follow the latest recorded LCD or select a past event. Show physical keys, confirmed matrix transitions, focus, six soft keys, stack, virtual tape, UserRPL source, manual references and budgets. Keep historical attempts visible after restore and count foreground input separately.
- Mark abandoned attempts, failed actions and missing readback. Preserve pinned child selections during localization. Export only closed event categories for sandbox steps, excluding private content and identities.
- Ran 42 debugger and four localization cases, including replay with a synthetic trace in an isolated directory. Repeated the normal suite with the opt-in recording case skipped. No device access is required for the preview. Real ROM and provider trace replay follows integration.

## 2026-12-27 — 0715 — Renew emulator limits only at a validated task boundary

- A continuing sandbox could inherit an exhausted budget and reject every subsequent request. Stop the old worker, check key release and renew limits only after the host advances the task revision and verifies any required checkpoint. An interrupted, exhausted or still-running machine stays blocked until explicit recovery.
- Same-task starts, restores and clean restarts retain their accumulated usage. A failed task transition preserves the previous budget.
- Ran the adapter, lifecycle and budget suites on the isolated HP 50g ROM. All 20 tests passed. Reran both affected cases after adding cancellation coverage. The exhaustion fixture starts with 1,024 charged key contacts and confirms zero new matrix edges until recovery.

## 2026-12-27 — 0716 — Let one model explore a private calculator and review its evidence

- Added a one-way target choice to the existing sequence loop. Private turns expose bounded manual lookup, guarded key batches, UserRPL, checkpoints, observation and a separate finish claim. A rejected group of parallel proposals sends no input. A claim repair cannot operate the calculator.
- Retain recent whole exchanges, the latest private LCD, prior source pages and fault diagnostics. A verified recovery receipt can attest to the preceding error. Success still requires the current attempt, current values, actual recovery counts and private printer deltas. The host cannot verify every statement in model prose.
- Passed 37 transport, session, loop and handbook cases, including two successive recoveries, invalid evidence, missing frames, cancellation, disabled device access, stalled screens and run limits. These scripted responses test control flow. Record live model outcomes separately.

## 2026-12-27 — 0717 — Connect the app and web session to the private calculator

- Launch the app-owned MCP connection over the inherited descriptor. A server-generated owner keeps one machine across requests, closes it on conversation switch or shutdown and rejects client-supplied routing or copy privileges. Sandbox-only requests never construct a foreground client. Standalone launches retain their original behavior.
- Passed the real sidecar startup test against a loopback model stub and a synthetic device frame, with a fail-on-connect foreground sentinel. The separate AppKit menu and WebKit debugger routing test passed. The release product built with one existing sendability warning in CalculatorControlService.
- All 645 pnpm tests passed. Repeated 31 sandbox and web cases plus sidecar startup after making the synthetic frame generator compatible with older Node 20 builds. These checks did not contact a remote provider.

## 2026-12-27 — 0718 — Exercise model-selected actions on an isolated ROM and replay both live traces

- Added an opt-in host, a fixed synthetic UserRPL debugging request and separate scripted and paid peers. The final harness checks a local-only copy, freezes the test foreground, verifies the clean route and checks outgoing requests, logs, matrix contacts, stack, paper and process exit. Replayed the recordings through the actual AppKit run list, sandbox inspector and redacted export.
- Across five evolving DeepSeek Flash runs, the first three stopped partial. The fourth returned verified after 48 model requests, 16 follow-up manual lookups, 44 key presses, two ROM errors and one restore. It compiled the repair, read 21 and printed 21 privately. Its prose overstated the restore count. The fifth used 26 requests, six lookups and 39 key presses. It reached the same result but marked the earlier error uncertain after restoring. The foreground stayed unchanged.
- Bound recovery counts to host observations and attached historical diagnostics to the current recovery receipt. Replaying the last 25 actions on a new ROM confirmed the diagnostic and result, but the last remote review request failed before a response. The strengthened offline run passed. Keep this separate from autonomous success on the final revision. The unreported call retains its budget reservation. No further paid retries.
- The full Swift suite passed with the optional GX skin check and five opt-in tests skipped. Ran the four S5-related opt-in checks separately. The development app passed package checks and a nonpersisting launch. See the [reproduction steps](../tools/evals/README.md#sandbox-model-exploration).

## 2026-12-27 — 0719 — Document S5 routing, recovery evidence and debugger use

- Updated the current architecture and assistant guide with target selection, the private link, manual retrieval during exploration, checkpoint boundaries, budgets and read-only AppKit inspection.
- Recorded the live and partial runs separately. The working delivery path ends at a labeled private result. Foreground application, document transfer and release measurements remain in S6 and S7.
- Checked the instructions against the built UI, both live traces and the local reproduction commands. Ran the language and document-link tests and checked staged files.

## 2026-12-27 — 0720 — Check the live debugger while the isolated ROM is executing

- Open the AppKit sandbox inspector against an empty private log directory before launching the scripted peer. Require it to follow at least two different LCD events before the run ends, then verify the final selection, historical error, manual step, zero foreground keys, stack and private paper.
- The opt-in test passed in 30 seconds with the real HP 50g ROM and no remote calls. The debugger read the growing JSONL while the worker ran. A reused directory skips the observer to avoid attaching to an unrelated recording.

## 2026-12-27 — 0721 — Derive reviewable operations from a verified sandbox attempt

- Capture a host-only source and typed proposal after a complete private answer with confirmed input. Rebuild numeric entries and commands from their canonical paths, including split entries. Translate a legible straight-line UserRPL body only after compilation and evaluation.
- Keep the protected raw stack suffix, reject old-level dependencies, unsupported effects, unaccounted printing and incomplete claims. A restore or restart discards the earlier candidate. Candidate data and native document availability stay out of the provider and answer.
- TypeScript compiled. All 50 targeted sandbox, source, review and compilation tests passed, including new cases for active attempts, unknown gestures, opaque programs, old levels and private printing.

## 2026-12-27 — 0722 — Freeze and detach a stable sandbox as a calculator document

- Recheck the exact writable route and sequence against two stable observations and a fresh read. Reject pending input, active programs, changed readback, stopped machines and stale handles. Source checks leave the receipt usable.
- Freeze and reopen the snapshot on the disposable core. Return a new document only after verifying the ROM, machine and empty tape. Revoke the helper under the same reservation, including cancellation or loss of the response.
- Passed 27 HP 50g ROM tests for handoff, agent, lifetime, budgets and screens. The four new tests include held input, WAIT, cancellation during export, repeated source checks and a separate peer reopening level 1 as 5 without the private paper. The foreground retained 73.

## 2026-12-27 — 0723 — Save a separate sandbox document and protect the current calculator

- Use an AppKit save panel before detaching the worker. Publish a private file under a new name with exclusive atomic rename, verify its contents and enter the standard save and switch flow. Guard against destination aliases, concurrent changes and a second Save As targeting the incoming document.
- Panel cancellation leaves the sandbox available. A later cancelled switch keeps the verified file and original work. Exercise failed saves, activation rollback, recovery copies, untitled work and reopening both calculators.
- Passed 29 document, session and localization tests, including eight new cases. With scripted dialog choices and the actual window controller, HP 50g ROM 2.15 reopened at 73 with an empty roll, returned to the original recovery prompt and reopened again at 73.

## 2026-12-27 — 0724 — Bind native handoff requests to the current private receipt

- Allow only the trusted local session to recheck or detach its exact owner, instance, session, state revision and sequence. Keep the destination, document and native authorization off the agent channel. No model tools expose either action.
- Connect document-capable windows to the native chooser. Keep the reservation across panel reentrancy, retire the source after detaching and fence an ambiguous response before any further experiment.
- Passed 17 isolated Swift tests on HP 50g ROM 2.15 and 14 Node tests. Coverage includes repeated passive verification, forged destinations, disabled access, same-session staleness, cancellation before and after freezing, malformed replies and loss of the transfer acknowledgment.

## 2026-12-27 — 0725 — Apply a sandbox proposal through fresh foreground review

- Run the typed proposal once through the existing foreground controller, with only model metadata and a new revision. Recheck the private source before connecting and again after approval. Exclude old stack rights, unrelated prior results and different angle settings, including on wake.
- Verify the foreground result types, values, protected suffix and actual object prints from the execution ledger. A changed result reports the foreground measurement. No unverified handoff saves a resumable suffix.
- Passed 35 simulated host tests for application, review, wake and localized diagnostics. Scenarios include refusal, same-value reentry, stale source, angle mismatch, a changed answer and a lost print receipt after acceptance.

## 2026-12-27 — 0726 — Offer one-time handoff actions in the current chat

- Show a separate foreground review or native document action on the latest eligible private result. Keep the opaque ticket out of messages, history, storage and traces. Expire prior offers on a new turn or conversation and claim each before any asynchronous work.
- Accept only the chat, ticket, action, language and debugger opt-in. Reject automatic approval, arbitrary operation fields and duplicate confirmations on this route. Run handoff locally, with no model request or provider credentials. Keep handoff messages out of subsequent model history.
- All 44 targeted Node tests and 72 Vue tests passed. Exercised real loopback streams with simulated devices and planner, strict manual review, replay, forged inputs, document-only results and disconnection. Web type checking and production build passed.

## 2026-12-27 — 0727 — Reject redirected original documents during automatic saving

- Reproduced an externally replaced original path redirecting an in-place save to another document while leaving for the sandbox. Refuse that transition before writing and keep explicit Save As available at a different location.
- The regression first demonstrated an unrelated 12-byte test file being overwritten. All 16 sandbox and conventional document coordinator tests passed after the fix, preserving the active session, moved original, unrelated target and newly published sandbox file.

## 2026-12-27 — 0728 — Preserve the terminal document receipt across a window switch

- Retire the old control service immediately. During successful sandbox activation, seal the private link to new work and allow only the outstanding document response to complete. Release the detached panel on EOF after the log flush, or after five seconds if its peer stops responding.
- Retire the old web run gate on success and on ambiguous document delivery. Ordinary switches retain their previous cancellation behavior. A failed activation keeps the current panel and native error path available.
- Passed 19 native document and private-link tests and 15 Node transport tests, including an outstanding reply, queued stale work, disconnection, a missing document acknowledgment and refusal of new chats on a retired sidecar.

## 2026-12-27 — 0729 — Verify private print copies and omit abandoned calculations

- Reproduced a proposal with two PR1 commands and only one virtual print. Match every trailing copy against raw bytes and wrapped text for the observed object. Keep exchanges with unverifiable intermediate print targets private.
- Drop an unprinted prefix that returns to the original stack. Do not propose remaining destructive stack edits. A PUSH, DROP and fresh PUSH now offers only the surviving input.
- Passed 40 application, session, ledger and paper tests, including missing, excess and wrong copies, discarded experiments and uncertain foreground print delivery.

## 2026-12-27 — 0730 — Block foreground actions on remapped HP user keyboards

- Require the standard keyboard on both sides of the transfer. Check the directory status row for one-shot and locked user assignments, while retaining read-only display evidence. Directory names, stack strings and soft-key captions cannot impersonate a mode indicator.
- Inspected the ROM 2.15 LCD and observed 1US and USR. Assigned the physical 2 key to 9 in an isolated calculator. Foreground proposals were rejected without review or writes in either user mode. A manual 2 produced 9. Exiting USER restored normal entry with levels 2 and 9.
- Passed the isolated keyboard smoke test and 26 application, stable readback and wake tests.

## 2026-12-27 — 0731 — Reserve foreground input while switching documents

- Refuse a sandbox document switch while a controller owns input or a key or batch is pending. Invalidate queued requests and block new writers through the original save and replacement without holding the control gate across a panel.
- Keep reads available and release only the matching reservation on cancellation. Report contention in English and Simplified Chinese.
- Passed the control, document and link suites with the opt-in peer test skipped. The new test covers contention, held keys, cancellation, stale releases and subsequent writes.

## 2026-12-27 — 0732 — Exercise both delivery paths on isolated HP 50g instances

- Run the real web, private channel, MCP, helper, document coordinator and two ROMs with a fixed offline planner, scripted review decisions and temporary save destinations. Require a new private directory for traces, matrix edges, LCDs and receipts.
- Verified that a refusal and a same-value re-entry sent zero assistant taps. Automatic confirmation and duplicate tickets failed. The approved run issued exactly 12 taps after discarding a trial, kept 73 under 21 and added a single 21 line to the foreground roll.
- Opened the other sandbox as a new document with 42, reopened the original with 21 over 73, and reopened the copy with 42. Verified distinct identities, separate printer state, eight terminal traces and retirement of the old connection. Wait for EOF independently of process exit.

## 2026-12-27 — 0733 — Preserve repeated digits when applying steps at reduced speed

- Reproduced a lost digit on the 0.1× foreground. Two complete 1 key cycles followed by Enter left 1 above 73 on the LCD. Readback caught the mismatch and stopped before the next operand or print.
- Keep the release gap in calculator time for tracked batches below 1×. Query the actual worker speed between taps. Preserve the interruptible wait, ordinary MCP wall intervals and all timing at 1× or faster. No ROM or keyboard matrix changes.
- Passed 56 control tests, including interval checks at four speeds. The two-ROM test now switches only the foreground to 0.1×. The approved 11 plus 10 used 13 taps including PR1, preserved 73 and printed 21 once. The independent file still opened and reopened with 42.

## 2026-12-27 — 0734 — Clarify the English foreground receipt

- Report stack order and distinguish no printing, one print and multiple prints. Keep the count tied to the verified foreground result.
- Checked the built English messages for zero, one and two prints. All four TypeScript projects passed type checking and all 668 pnpm tests passed.

## 2026-12-27 — 0735 — Document S6 delivery and the two-ROM regression

- Mark S6 implemented. Explain one-time review, independent document activation, unknown outcomes and the limits of the checked operations. Add reproduction steps and distinguish offline handoff verification from S7 live exploration.
- The full serial Swift run reported 542 XCTest cases and 181 Swift Testing cases, with seven skips and no failures. Separately passed the opt-in handoff twice at reduced speed, the built sidecar test and the AppKit debugger replay of the last corrected run. The optional Real 48GX skin and three other opt-in fixtures were outside this run.
- Verified the 13 foreground taps against all 26 matrix edges and read all four post-step stacks. Inspected the LCDs and debugger preview. The developer app passed package validation and isolated launch with LCD export. The existing Sendable capture warning in the control connection callback remains.

## 2026-12-27 — 0736 — Isolate the S7 foreground comparison

- Use the production sequence controller and a fresh local HP 50g 2.15 test host. Start on the ready RPN stack, bind approval to the current proposal and ROM session and check actual matrix edges against approved batches.
- Retain preflight, LCD, stack, printer and failure evidence outside the model context. This path has no sandbox tools or personal document access.
- Both opt-in offline tests passed with the isolated ROM and scripted planner. A rejected clear preceded one correct calculation and print. A separate interrupted request left the observed input on its own device. Live planning is scored separately.

## 2026-12-27 — 0737 — Run independent live sandbox and foreground trials

- Freeze the two S7 regressions, the original UserRPL recovery task and two new requests. Each of three repetitions starts with a new conversation and instance. No solution, scoring rule or earlier response enters the request.
- Reuse the private socket, synthetic foreground and pre-send isolation checks. Share one metered Flash ledger across both arms with a CNY 16 reservation ceiling. Refuse duplicate trial identifiers and retain incomplete model outcomes alongside HTTP statuses and input evidence.
- The offline ROM peer, case and isolation tests passed. On the frozen production revision the first live runs reached both the private helper and the ordinary test controller. A passing host test establishes isolation, independent of task success.

## 2026-12-27 — 0738 — Check the live plot against independent ROM window readback

- Audit the current attempt's function editor and actual grayscale LCD. Sample the expected curve off the axes using the observed bounds. Keep missing and ambiguous evidence for review.
- If a cold run did not visit the window form, replay only its confirmed gestures in a separate ROM. Capture the graph before the local window probe. Accept the probe only if the recorded batches and every graph pixel match. Never send these extra actions or screens to the model.
- Six offline tests passed. The three live plot runs used two distinct input paths and produced Y1(X)=SIN(X). All three independent replays matched. Read horizontal bounds of −6.5 to 6.5 and vertical bounds of −3.9 to 4.0. All 98 sampled columns matched on each live LCD. Inspected the graph and window dumps.

## 2026-12-27 — 0739 — Serialize competing Flash evaluation charges

- Two concurrent S7 processes encountered an exclusive ledger lock, one before sending and the other during settlement. Preserve both failed attempts and the outstanding reservation. Wait up to 100 short intervals only for a competing writer, then fail closed without resending a request or reclaiming a lock.
- All five offline Flash tests passed, including contention during both reservation and settlement with exactly one transport call.

## 2026-12-27 — 0740 — Recognize the HP 50g gradian status indicator

- Three S7 traces reached the requested angle setting but the screen classifier lost the main display. Accept the ROM's GRD status label, preserve the visible text and expose the existing GRAD unit to sequence checks. Keep ALG separate from a readable RPN stack.
- The new HP 50g ROM test failed before the change, then passed in ALG and RPN. All 387 agent tests passed, including header parsing and absence of mode inference from an incomplete header. The frozen live scores predate this fix.

## 2026-12-27 — 0741 — Match starting conditions and replay observed inputs

- Add a separate ready sandbox arm. Use real keys to reach the isolated foreground fixture's empty RPN stack, RAD, DEC and empty printer before starting a fresh model task. Keep the original cold trials separate. Handle clean restarts during offline graph replay.
- Allow opt-in prefix inspection through the packaged helper on a clean ROM. Replayed five matching frames around a disputed debug result. An empty-stack EVAL produced the observed argument error. The claimed original program was absent.
- Seven plot tests and five selected Swift screen and replay tests passed. The packaged graph and window text matched the earlier probe. All fifteen completed ready trials matched the foreground's initial display text, stack depth and tape length.

## 2026-12-27 — 0742 — Audit manual delivery and recovery from live traces

- Match each autonomous lookup to an original passage sent back to the planner. Bind each reported ROM fault to the receipt, display text and LCD on the next outbound call. Track further confirmed input separately.
- Require a run-bound review to score completion. Check the native host result, initial material and paired startup state, report unsupported claims, and reconcile interrupted attempts with the same ledger. Keep incomplete planner outcomes in the denominator.
- Six offline audit tests passed. The audit read all 45 full trials and two interruptions. It matched 48 of 51 lookup events and all 14 ROM error screens to subsequent requests. Thirteen errors were followed by additional confirmed input.

## 2026-12-27 — 0743 — Record repeated live sandbox measurements and block release

- On the frozen c6e82f6 production code, run five real DeepSeek V4 Flash tasks three times on each of three isolated paths. From matching ready RPN states the sandbox completed 8/15 and the foreground 1/15. The cold sandbox completed 6/15. The two unsupported cold claims were an unrelated EVAL fault and missing proof of an empty stack. Keep S7 acceptance open.
- Document all rounds, device evidence, latency, manual retrieval, first-pass and final scores, and both interrupted launches. All 30 completed sandbox trials preserved the test foreground. Across 444 calls, trace usage implies CNY 7.589114 at peak rates. The ledger retained one reservation and bounded spending at CNY 9.905614.
- Verified the app package, type checking, the tools suite, 181 evaluation tests including both scripted foreground controls, 35 probes, 21 smoke tests and 281 ROM checkpoints across 100 cases. The read-only AppKit debugger replay and redaction test passed. Local original-text retrieval matched existing rankings in both languages. Repeated offline audit output matched byte for byte. Full live packaged acceptance and the broader live release suites remain pending.

## 2026-12-27 — 0744 — Freeze a paired sandbox follow-up

- Reserve five previously unused inputs and a starting state for each before running either revision. Use disjoint trial identifiers for three repetitions on each build. Keep the original trial names for separate regression checks.
- Record a digest of the active agent JavaScript and share the existing spending ceiling across both arms. The frozen 6bbabb6 baseline built separately. Three offline case tests and the driver syntax check passed. No live result is implied.

## 2026-12-27 — 0745 — Let the sandbox revise unexecuted tool proposals

- Distinguish an invalid proposal received in full from an aborted, truncated or failed exchange. Report the available tools without replaying malformed arguments or provider history. Reject all members of a parallel group before requesting a single action.
- Allow two consecutive corrections and six total per private task under the original call and token budgets. Preserve claim-only correction and stop on stale ownership or uncertain effects. Foreground execution keeps its previous rules.
- All 35 targeted SDK and sandbox loop tests passed, including six recovery tests with local HTTP fixtures. Live accuracy remains unmeasured on this revision.

## 2026-12-27 — 0746 — Compare matched sandbox trials and cosine curves

- Require all thirty paired slots, matched fixtures and retrieval order, distinct build digests and the same spending ledger. Score later regression probes separately. Track rejected model proposals and resumed input independently from task success.
- Check cosine plots against measured bounds and sampled LCD columns. Keep the endpoint and independent review separate. All 19 offline S7 tests passed. Reprocessing the archived local S7 batch reproduced its report byte for byte.

## 2026-12-27 — 0747 — Reject partial matches in the ALG evaluation rubric

- Require the exact result token on the LCD and contiguous digits for the standard expression path. Alternate paths still require independent evidence. The audit tests passed, including a decimal suffix that previously matched the target integer.

## 2026-12-27 — 0748 — Capture pre-EVAL operands and submitted ALG scalars

- At the confirmed physical EVAL boundary record the visible compiled DOCOL body, gesture position and depth beneath the operand. The ROM test ruled out empty EVAL and distinguished a clean program from one above a retained program. Task-level enforcement follows separately.
- Accept one exact visible ALG scalar only after a pending expression is submitted and the right-aligned glyphs and display text agree. Preserve it only across an unchanged observation or save. Leave RPN stack data absent and keep ALG out of foreground applications.
- The ALG ROM regression reproduced all three previous cold sine screens byte for byte, read 1 and rejected duplicate ENTER, drafts and ambiguous shapes. All 48 sandbox TypeScript tests passed.

## 2026-12-27 — 0749 — Bind program completion to the witnessed execution

- Have the model declare a run or repair goal, original source and stack or recovery requirements at startup. Keep this interpretation outside native actions. Match the compiled operand and actual starting depth at EVAL, any original ROM fault, the pre-fault checkpoint and the final raw result stack. Discard result evidence on recovery. A later print may preserve the same objects.
- Added five regressions covering the S7 empty EVAL and retained-program cases, substituted sources, stale and repeated restores, batch suffixes and invalid receipts. The model remains responsible for interpreting the request and judging the corrected algorithm.
- All 402 agent tests passed. The scripted sandbox, isolated two-ROM handoff, native operand and ALG regressions passed. Recheck on the frozen new tasks with the real provider.

## 2026-12-27 — 0750 — Distinguish optional saves from required recovery

- All three new repair trials without a requested restore nevertheless declared it mandatory. Two reached a repeated state and stopped. Keep the frozen comparison intact and clarify the difference between a user requirement and an exploration choice in the tool schema.
- Expose eligible task checkpoints and distinguish missing pre-fault snapshots, missing original errors and pending recovery. Exclude late, pruned or evicted aliases. A repair without a restore constraint can still experiment with checkpoints.
- All 403 agent tests passed, including the optional save and ninth-checkpoint eviction regression. Measure subsequent changes separately.

## 2026-12-27 — 0751 — Explain unbound value placeholders during claim correction

- The cold GRD regression reached the requested header and cited real pages. Both finishes put a value placeholder in the answer despite the empty values array. The receipt could not supply a number.
- Explain value indexing in the finish tool and identify the absent measurement during a correction. Keep the check strict and expose only the finish tool. All 404 agent tests passed, including the mode-only correction with no second key.

## 2026-12-27 — 0752 — Preserve the read-only finish correction after lookup failures

- In the follow-up on 46be430 the model omitted unnecessary restore requirements on three trials and reached the right answer on each. Two finished. The third had two invalid page references, a successful lookup and a malformed value placeholder. Counting the finish as a third rejected operation prematurely stopped the correction.
- Keep the single claim correction separate from invalid operations. Preserve the overall budgets and the ban on further input. Give the exact placeholder syntax in the tool and rejection message. All 405 agent tests passed, including a replay of the two invalid references, successful lookup and corrected answer.

## 2026-12-27 — 0753 — Record the paired sandbox comparison and focused reruns

- On five frozen new tasks repeated three times per revision, 6bbabb6 completed 10/15 and fce95ba completed 11/15. Both had 2/15 first-pass successes and zero unsupported completions. Median agent time rose from 34.27 to 41.90 seconds. Both live cosine graphs matched 100/100 sampled columns with identical full-screen replays for the window. Repeating the offline audit gave byte-identical output.
- Keep six original cases and seven later diagnostic checks separate. On d027cb6 the menu and prior empty EVAL cases passed. The new repair reached 19 but was rejected because the model declared a run of the failing original. Repeatability and live packaged acceptance remain open. See the [follow-up](../tools/evals/S7_FOLLOWUP.md).
- All 43 live sessions passed isolation checks. The ledger settled all 652 requests at an estimated CNY 11.934140 without cache savings. The separate blocked menu launch sent no requests. The debugger replay of a live recovery and print passed.
- The tools suite passed 707 tests. Both opt-in foreground ROM tests passed separately. Type checking and the application package verification passed. Keep private traces, screenshots, ROMs, credentials and build products outside Git.

## 2026-12-28 — 0754 — Plan natural answers and model-directed exploration

- Document the [model-directed loop](AI_AGENT_ARCHITECTURE.md#model-directed-agent-loop) for foreground and sandbox turns. A complete text response can end the conversation turn. The host retains device evidence, authorization, recovery state and independent handoff checks.
- Define [A1–A3](AI_AGENT_ARCHITECTURE.md#three-stage-implementation-plan) for retiring mandatory closing calls and startup goals, enabling on-demand lookup and recovery, and comparing live behavior against the current baseline. Keep the earlier S7 results and release checks.
- Documentation only. All three stages remain pending. The running agent still requires structured closing calls. All 12 documentation checker tests, the language and local link checks, and `git diff --check` passed.

## 2026-12-28 — 0755 — Require a normal provider stop for text delivery

- Reject tool-only termination without a valid call, including a stream that already emitted prose. Keep narration provisional when a tool arrives. Fail closed on provider abort even if the caller did not initiate it.
- All 18 SDK tests passed on the isolated baseline plus this change. The new HTTP fixture covers normal text, mixed output, blank text, an empty tool response and a disconnect. The agent loop still requires the previous closing tools at this point.

## 2026-12-28 — 0756 — Separate model answers and device observations in both clients

- Prepare the Web UI and AppKit debugger to show the final answer, device status, actual EVAL operand, stack depth and paper changes independently. Keep earlier trace assessments readable. Export only the delivery flag in addition to the existing redacted diagnostics.
- Ignore provisional answer fragments and late confirmation requests after a terminal event. Report a disconnected stream without inventing a final reply.
- All 74 Web tests, Web type checking and 36 isolated native debugger tests passed. The runtime transition follows separately.

## 2026-12-28 — 0757 — Deliver natural answers on both calculator paths

- Implement [A1](AI_AGENT_ARCHITECTURE.md#three-stage-implementation-plan). Retire both closing tools and the sandbox program declaration. Deliver a normal nonempty text response once. Bind device status, observed values, print counts, actual EVAL operands and recovery history to local measurements. The model can revise its plan without changing the evidence.
- Keep one separately reviewed foreground supplement under the cumulative budget. Preserve interrupted suffixes and unrelated pending questions across resume. Require a live sandbox candidate and confirmed device activity before offering a handoff. A program proposed for application needs a matching compiled operand and depth.
- Migrated the affected scripted providers, sidecar, Web parity and recovery tests. All 410 agent tests passed. The isolated sidecar, private ROM, two-ROM handoff, ALG and program operand checks passed. Eleven opt-in ROM regressions passed, including a deliberately incorrect natural answer alongside the correct device value, lost receipts, stack protection and five prints after power-on.
- Four real DeepSeek V4 Flash runs used the same compiled agent in disposable test hosts. All 44 requests omitted both closing tools. Direct answers matched the recorded final text. The three sandbox runs opened with empty arguments and reached 19, GRD and a single print of 42. Both faults reached the model with their LCDs. The foreground sin(π/2) run reached 1. Its answer omitted the first approved ATAN route. Both approvals and all 14 presses remain recorded. Estimated CNY 0.636720 before cache savings. These selected trials do not measure general accuracy.

## 2026-12-28 — 0758 — Audit delivered answers independently of device verification

- Match each A1 answer to the last model response. Require an independent reading of natural text before counting a completion claim in the sandbox audit. The rollout report keeps device performance and delivery separate and leaves semantic review pending. Preserve the prior rules for historical traces.
- The previous 36-run S7 report reproduced byte for byte. The four A1 trials reconciled against the request ledger, final text, LCDs, approvals and operation records. The AppKit debugger replayed the private print and passed redacted export checks. Full comparative evaluation remains in A3.
- Type checks, 718 default tool tests and application package verification passed. Both optional foreground tests also passed on isolated ROMs. No release decision follows from this pilot.

## 2026-12-28 — 0759 — Define isolated probes for model-selected retrieval

- Reserve five A2 prompts outside the historical and paired S7 sets. Exercise a direct calculation, a menu, a debugging task with pages, an open choice of method and a longer experiment with a discarded random observation.
- The model receives only the user request. No solution, search order or expected value is injected. Check device routing before provider access. The four case and isolation tests passed.

## 2026-12-28 — 0760 — Show model-selected manual searches and private history reads

- Recognize manual results before or after device selection, including adjacent blocks and page references. Keep earlier automatic and private trace records readable. Show page counts for history without replacing the latest measured LCD or granting device access.
- All 76 Web tests, Web type checking and the native trace suites passed. Replaying the long-task trace also exercised the redacted export.

## 2026-12-28 — 0761 — Make manual lookup optional and preserve exploration evidence

- Implement [A2](AI_AGENT_ARCHITECTURE.md#three-stage-implementation-plan). Send the request without attached manual passages. A shared search tool handles references, budgets, cancellation and summaries. It remains available before device selection and after operations. No search can authorize a write or switch the selected calculator.
- Preserve the original request, linked clarifications and confirmed operations across compaction. Keep a bounded private history and expose six observations per page. Mark previous attempts as historical. Reuse a previous turn summary only after a fresh observation confirms the same private device. Keep provider replay pairs intact and live authority local.
- Return specific feedback on rejected groups, argument errors, confirmed ROM errors and uncertain effects. No grouped proposal runs. Preserve the hard stop on combined foreground controls and writes. The tests include cancelled queries, lost print receipts, duplicate calls, stale state, long tasks and a pending clarification.
- All 419 agent tests passed. The isolated debugger fixture reached the AppKit window through WebKit. The sidecar, scripted exploration, two-ROM approval and separate-document checks passed. Foreground checks covered a lookup between two approvals and a resume without reprinting. The independent 16-case ROM script passed all cases with 49 scripted replies and 16 explicit lookups.

## 2026-12-28 — 0762 — Audit on-demand sources, request retention and recovery in A2

- Link each manual call to a returned block and the next outbound tool message, including reads before a device is selected. Count a lookup once even when the host also records a sandbox observation. The [pilot audit](../tools/evals/README.md#a2-exploration-probes) lists every started trial and reconciles the shared ledger without awarding a task score.
- Five first-build trials delivered three answers. Repeated parallel calls stopped one trial before the sandbox started and another after calculating 11. Six trials following improved serial feedback delivered six answers. A later local restriction on retries involving foreground controls was checked separately. Keep these targeted samples out of A3.
- All 112 DeepSeek V4 Flash requests retained the original task. The opening requests had no attached passages. In the 24- and 16-request tasks, the earlier device value disappeared for ten and nine requests respectively before history retrieval brought it back. Each task executed RAND once and printed 61 once. The fresh ROMs produced the same initial random reading. The result is evidence of history use, not independent random sampling.
- The ledger settled 724,097 input and 20,327 output tokens at an estimated CNY 1.610810 before cache savings. Historical S7 and sequence reports reproduced byte for byte. Type checks, 732 default tests, optional foreground ROM checks, debugger routing, a replay of the 24-request trace, and application package verification passed.

## 2026-12-28 — 0763 — Freeze matched A3 tasks and scoring criteria

- Reserve eight fresh requests and two regressions for three repetitions per revision. Record the [protocol](../tools/evals/A3_PROTOCOL.md), builds, limits, expected observations and separate delivery criteria before calling the model. Keep the rubric out of the prompt.
- Built both archived agents and native hosts independently. All five selection tests passed. The two arms share the same local ROM and handbook database. Live results remain pending.

## 2026-12-28 — 0764 — Compare paired A3 outcomes and resource use

- Aggregate independently reviewed outcomes per task and repetition. Keep new questions separate from regression checks. Include failures in timing and token totals, and report matched successful pairs separately.
- Reject mismatched tasks, rounds, paths and contradictory judgments. Calculate repeatability and a two-sided sign-flip diagnostic by swapping all three observations of a task together. All five offline statistics tests passed.

## 2026-12-28 — 0765 — Reconcile legacy declarations and natural answers against live evidence

- Add the A3 audit. Bind review notes to the exact run, check both frozen builds, fresh state, tool selection, input ownership, actual answer delivery and settled usage. Accept old rendered placeholders only when the recorded closing tool was accepted. Keep new device badges separate from natural answers.
- Support a reviewer-selected graph frame before a crosshair and the alternative PLOT SETUP form. Check the original pixels, recorded input and independently measured window together.
- All 33 A3 and S7 offline tests passed. The prior S7 paired report and A2 pilot report reproduced byte for byte. The current measurements remain in progress.

## 2026-12-28 — 0766 — Record the matched A3 live comparison

- Complete [A3](../tools/evals/A3_RESULTS.md) with 60 isolated DeepSeek V4 Flash trials and 498 settled requests. Check the original LCDs, final replies, errors, manual references and paper. All six recorded cosine graphs matched independent replays and 100 sampled columns each.
- On eight new questions the old and new builds completed 18/24 and 22/24. Most of the gain came from delivering correct device results previously blocked at closing. Median time fell 36.1% and mean token use fell 34.6%. The sample does not establish broader generalization.
- Keep release acceptance pending. The new agent printed an extra value on a discarded branch and reported an unverified empty stack. Both builds reached all six regression targets, with 5/6 and 3/6 accurate answers. Two offline audits reproduced identical results. The evaluation suite passed 202 checks with three opt-in skips.

## 2026-12-28 — 0767 — Display Responses requests in the Agent Debugger

- Show Responses input, instructions, function outputs, attached images, limits and reasoning effort in request details and comparisons. Strip private replay before observers and redact reasoning items, encrypted fields and signatures on write and read.
- The isolated trace changes passed 22 Node tests and 16 targeted Swift tests. The serial Swift trace suite passed with one opt-in skip. Parallel execution exposed a shared-language assertion in TraceSandboxTests. These fixtures check decoding and rendering data without sending a model request.

## 2026-12-28 — 0768 — Use Responses for OpenAI and DeepSeek and discover models by protocol

- Resolve the service URL, wire protocol and exact model capabilities separately. Use the Vercel OpenAI adapter for first-party Responses, keep Claude Messages, and preserve Chat Completions for existing custom endpoints and the frozen Flash evaluation. Do not retry failed inference on another protocol.
- Replace the retired official OpenAI default with GPT-5.4 mini. Return eligible IDs and unavailable reasons separately, paginate without forwarding credentials to another URL, and bound discovery to 15 seconds with one transport retry per page. Abort abandoned requests. Report HTTP, format, network and timeout failures without provider payloads.
- Bind image results and private replay to accepted tool calls. Check completion, call identities, cancellation, capabilities and usage. Preserve the host's serial execution and authorization rules. Reject an incomplete second item even if the stream later reports completion.
- The workspace build, type checks, 433 agent tests, 47 shared and MCP tests, 202 offline evaluation tests (three skipped), Swift build and serial Swift suite passed. The isolated AppKit/WebKit debugger routing check and bundled license collection passed. HTTP fixtures exercised the actual SDK. No real provider completion or paid evaluation ran.

## 2026-12-28 — 0769 — Explain model eligibility and isolate provider settings

- Show selectable models and a separate expandable list of incompatible and unverified IDs. Distinguish empty catalogs, stale selections, HTTP errors, timeouts, network failures and malformed responses in both languages. Preserve explicit choices.
- Refresh on Done or explicit request after editing. Keep each provider's URL and model separate within the window and persist the last active configuration. Cancel superseded loads. A first send without a selection waits for discovery and retains the draft on failure or a settings change.
- All 80 web tests, the workspace type check and production build passed. Vue rendering tests used a simulated credential bridge and local HTTP fixtures. The full tools suite passed 762 tests with three opt-in skips. No live key or remote inference was used for verification.

## 2026-12-28 — 0770 — Add printer preferences and live paper colors

- Add a localized Printer tab with the original sage, white, yellow, blue and pink paper choices, a macOS color well and an independent HP 82240B dot-matrix sample. Persist the opaque sRGB color, display mode, line numbers and automatic scrolling. Keep the panel controls synchronized without reapplying calculator settings.
- Tint the roll and existing text-mode graphic previews in place. Use light ink on dark backgrounds. Keep the raw stream, original attachments, export and print paths monochrome.
- `swift test --no-parallel` passed with opt-in tests skipped. Tests exercised both directions of preference changes, persistence, rendered colors, language switching, text selection and original image and byte preservation. `bash script/build_and_run.sh --verify` built the bundle and completed an isolated HP 50g launch and LCD dump.
- Inspected offscreen AppKit renders of the bilingual controls, sample, white, yellow, sage and custom dark blue rolls, and graphics with and without line numbers. No physical print job was sent.

## 2026-12-28 — 0771 — Record the shared agent design constraint

- Apply the approved rule against hand-maintained allowlists and per-example behavior to both sets of contributor instructions. New devices and model IDs must not require new case tables.
- Checked the two instructions for agreement and verified local document links. Migration of existing gates is tracked separately from this policy change.

## 2026-12-28 — 0772 — Freeze interaction regressions before changing the executor

- Record the approved scope, original three queries and sanitized measurements. No key, device state, model transcript or ROM is included. The long expression reached invalid_input and unsafe_keys with zero task keys on de55902. Three sandbox recovery attempts stopped on the per-gesture instruction ceiling.
- Offline reference validation covered 100 cases and 281 checkpoints. Isolated ROM quick replay matched 57 checkpoints in 20 cases. The new interaction smoke test ran the square root and long-form arithmetic on the isolated ROM, checked final rounding and retained the old level. This measures calculator capability, not live planning. The multi-part cable request remains an end-to-end evaluation target.

## 2026-12-28 — 0773 — Present task scope, progress and takeover in the assistant

- Add a bilingual task review and replace provisional reasoning with public plan progress. Accept ordinary automatic approval only for an eligible host request. Keep high-impact approvals manual. Cancel deferred submissions and stale confirmations on native takeover.
- Retire the private-only mode and private result delivery controls from the composer. Keep sandbox activity separate from foreground evidence.
- The web package passed all 75 tests and its type check, including simulated native cancellation, approval boundaries and retired delivery controls. Host events are wired in the next stage.

## 2026-12-28 — 0774 — Revoke foreground tasks before returning the keyboard

- Bind each native task to a fresh host-only identity on the inherited channel. The MCP child supplies it when locking. Revoke it before draining the worker, reject late locks and writes, and keep human input blocked until held keys are released.
- Show an AppKit cover and takeover bar below the keyboard on actual input. Keep the LCD clear, support Escape and reduced motion, and retire the sidecar when Save As changes the document identity.
- Passed 59 targeted Swift checks, an isolated ROM takeover test with chord and queued taps, 18 MCP tests and two service task tests. Inspected the offscreen minimum-size default face. The first manual key was accepted after confirmed release. No paid provider was used.

## 2026-12-28 — 0775 — Discover model capabilities independently of calculator commands

- List all returned IDs and support manual selection, protocol choice, reasoning effort, non-streaming inference and explicit text-only requests. Persist only non-secret configuration. Verify eligibility from provider metadata or an explicitly approved synthetic challenge. Invalidate stale evidence when endpoint, key, protocol or deployment changes.
- Keep paid probes separate from discovery and ordinary operations. Preserve actual wire usage and guard reasoning, tool completion and provider replay. The independent provider work can ship before the task loop changes.
- The 448 agent checks in the integrated worktree, 81 web checks and eight native credential bridge checks passed, with intercepted HTTP and no real credential or external inference. The probe establishes protocol behavior only. Task-level budget enforcement follows separately.

## 2026-12-28 — 0776 — Restore the previous AI operation without overwriting manual edits

- Capture a local machine snapshot before the first accepted foreground input. Keep it across leases for the same task until an intervening manual edit. The Edit menu restores the latest eligible segment in memory, preserves the printer roll and invalidates old session receipts.
- Reject stale, busy or SD-backed restores and prevent AI input if a reversible snapshot cannot be made. A mounted external card cannot be rolled back with the machine.
- Two isolated HP 50g ROM takeover and undo tests plus 59 native control checks passed. The tests covered a manually entered value, multiple leases, printing and refusal after subsequent manual input.

## 2026-12-28 — 0777 — Store one conversation and exact observed values per document

- Introduce a private local archive with atomic publication, an explicit provider boundary and paired tool context. Search retained observations by turn, device or stack level. A restored conversation grants no control.
- Restore visible dialogue in the native page and ask about provider changes. Standalone pages keep no document archive. Server routing follows separately.
- Seven archive and context tests plus 85 page tests passed offline, including stale updates, credential stripping, older values and interrupted replies.

## 2026-12-28 — 0778 — Bind private calculator copies to the live native task

- Add fresh, copied and continuing exploration with retained failed attempts. Require a matching control task and a stable machine at copy time. A takeover supersedes pending reads. Block legacy object and document handoff on the native task channel.
- Return only historical observations and a request for new foreground evidence. No private result is delivered to the real calculator.
- Three native copy checks and 61 offline sandbox tests passed. The interactive loop will request copy and disclosure consent before entering this route.

## 2026-12-28 — 0779 — Wait for active ROM work after releasing input

- Allow bounded settling while the CPU is advancing and every key has been released. Keep explicit limits, aggregate work, paper and batch deadlines intact. Do not reissue input to advance a slow screen.
- Seven isolated device tests passed including a nonterminating program, print limits, task ownership and memory recovery. Original and candidate LCD dumps showed the recovery screen and then the main algebraic screen respectively, after one accepted gesture.

## 2026-12-28 — 0780 — Authenticate native assistant requests per window

- Give only the matching loopback main frame a fresh window token. Keep the document identity and token out of child process environments, model requests, redirects and error text. Check origin and headers before reading any private API body.
- The native bridge, real WebKit origin checks, 87 page tests, seven Node startup and authentication tests and the isolated native sidecar test passed. The intercepted provider did not receive the local token.

## 2026-12-28 — 0781 — Honor reported model context and output bounds

- Read explicit model capacities alongside versioned protocol evidence. Leave missing capacities unknown. Clamp individual outputs to the configured limit, reported model capacity and a local maximum of 262144 tokens. Keep the existing 16384 default.
- The isolated provider type check and 59 offline tests passed. Checks include version invalidation, missing metadata, reasoning budgets and serialization of bounded outputs.

## 2026-12-28 — 0782 — Derive input from the live keyboard and check device versions

- Resolve captions and ALPHA contacts from the real device. Encode literals without evaluating them. Allow physical gestures, holds and chords without looking up a command path. Preserve the six menu positions, focus and tokenless revision separately from ownership.
- Give each task a renewable allowance and use short input leases. Recheck the device after every approval, stop at a changed screen and suspend input on a lost receipt. An ordinary grant covers numeric entry and unshifted arithmetic on a plain RPN screen. Requests outside this provable scope require a separate explicit review of the proposed contacts.
- Type checks and 30 offline checks across input, interaction, budgets, document and startup paths passed in the integrated worktree. The new loop and isolated ROM exercise are committed separately.

## 2026-12-28 — 0783 — Drive one adaptive task across foreground and private observations

- Add task scope, incremental actions, progress, clarification, private exploration, separate copying and disclosure consent, and a mandatory fresh foreground read after returning. Renew allowances outside input leases. Keep the old command compiler, stall policy and export planner isolated from interactive actions.
- Verify device input independently of model text. Preserve confirmed prefixes, read back after lost receipts, and withhold private-only answers. A provider error or refusal cannot select a legacy executor.
- All 484 agent tests passed in the integrated tree. Four isolated ROM cases used scripted decisions and independent readback. Manually entered operands yielded 10, the radical yielded 13, and both the 27-step RPN path and original quoted expression yielded 24.81448852. The unrelated level, paper and complete contact edges matched. No live provider was used.

## 2026-12-28 — 0784 — Switch the local launcher to interactive document tasks

- Connect the authenticated document archive, service sharing boundary, reported context capacity and renewable task budget to the app and standalone entry. Require a typed request and reject extra controller fields before admission. Separate automatic ordinary grants from manual copy, disclosure, effect and spending decisions.
- Disable the private-only and handoff HTTP routes for the product. Retain previous sequence comparisons only for in-process fixtures. Include interaction and sandbox modules in the trace build fingerprint.
- All 33 targeted startup, web, approval and document tests passed. A native sidecar with a simulated provider and synthetic private display returned without foreground delivery, as required. No account or personal calculator was used.

## 2026-12-28 — 0785 — Show concrete task actions and delivery states

- Render proposed operations and actual contacts with hold durations and chords in the effect review. Preserve the complete raw scope and fall back to plain text if its structured suffix cannot be decoded.
- Distinguish waiting, partial execution, uncertain input, real readback and private exploration in both interface languages. A return from private exploration still requires foreground inspection.
- The page type check and all 91 web tests passed, including malformed proposals, untrusted text, late events and missing receipts.

## 2026-12-28 — 0786 — Distinguish rejected input from lost replies at dispatch

- Replace the error-name registry with a fact from the private device boundary. Only a rejection before dispatch can establish zero input. A missing receipt leaves both new input and checkpoint changes suspended until observation.
- Keep unknown effects distinct from rejections in historical attempts. Verified the same error text on opposite sides of the dispatch boundary in 86 passing TypeScript checks and five native checks.

## 2026-12-28 — 0787 — Share panel geometry and review structured contacts

- Use one native LCD interpretation for focus bounds, visible text, panel type and all six slot states. Do not treat a stack obscured by a dialog or a ROM error as a verified result. Keep pixels and interpretation from the same worker sample.
- Send the reviewed proposal and actual contacts in separate typed fields. Neither the purpose nor the LCD text can impersonate a step. Reject an invalid effect envelope before offering approval.
- All 60 control tests, 22 interaction tests and 93 web tests passed, including hidden levels, error panels, identical re-entry, interrupted gestures, raw scope escaping and malformed confirmation data.

## 2026-12-28 — 0788 — Carry unresolved input across document turns

- When an input receipt is lost, preserve the observed paper change, suspend writes, and retain the uncertainty in local history. Require a new live read and explicit review before accepting later input, including after a provider change. Keep sandbox failures separate.
- All 486 agent checks passed. The simulated disconnect produced one printer change, no retry in the same turn and no write after the next review was declined.

## 2026-12-28 — 0789 — Wait for first-use model evidence and keep unsent drafts

- Join the first catalog request for a restored model before submitting after launch. Preserve typed and tested IDs if listing fails. Recheck endpoint, credential, selected ID and options after waiting.
- Keep the user's draft and sharing choice when history admission fails. Do not advance the sharing boundary or resubmit automatically.
- All 95 page tests and the web type check passed offline.

## 2026-12-28 — 0790 — Compare explicit media policy and typed program receipts

- Set equivalent image permissions for both offline transports in the parity test. Check Swift reply fields using the decoded wire model, including optional program evaluation and algebraic evidence. The prior duplicate list omitted evaluation evidence.
- The evaluation suite passed 202 checks with three optional host cases skipped. The previously failing clean-machine isolation check passed against a separate HP 50g ROM build and confirmed the program evaluation depth.

## 2026-12-28 — 0791 — Keep provider doubles on the production loop by default

- Make the archived sequence comparison an explicit in-process test entry. A provider double alone cannot select the old planner. Keep native window and task credentials out of the fixture entry.
- Update only historical comparison callers to select the fixture. Document restoration, provider failures, cancellation and startup now exercise the same default route as the launcher.
- The tools type check and all 486 agent tests passed. Standalone and native launchers both retain interactive task admission.

## 2026-12-28 — 0792 — Document the production loop and its verification boundaries

- Describe task ownership, conditional disclosure, undo, observed objects, current limits, renewable budgets and the remaining work in the architecture and user guides. Keep the prior comparison record separate from current behavior.
- The final tools type check and all 834 tests passed, including the three optional foreground host evaluations. Four interactive ROM exercises passed. Two of those were rerun on an independent scratch build after the SwiftPM lock delayed startup.
- The default Swift suite and isolated built sidecar passed. The ROM-enabled serial run had one outdated receipt assertion and five optional fixture skips. The entire affected seven-test sandbox suite passed with the corrected wire assertion against ROM 2.15. The development app built and passed local package verification. No live model or user document was used.

## 2026-12-29 — 0793 — Prioritize interactive recovery and authorization

- Record R1–R4 acceptance criteria in the current architecture. Preserve all eight product decisions and separate later object and live-provider work.
- Reopen the progress, readback, approval and wake paths after the December 28 failures. A task budget alone did not prevent repeated inference. A partial recognition failure suppressed a complete device sample.
- Checked 104 documents, 797 local links and 201 fragments without errors.

## 2026-12-29 — 0794 — R1 stop unchanged model corrections before renewing spend

- Track rejected actions and the available tool contract in the current task. Feed back safe schema information and retain each failure. Stop automatic resubmission when nothing material changed. A new device observation or a different proposal can still make progress.
- Move renewal to the point of actual work. Discard transport identifiers and narration when comparing rejected actions. Keep the comparison key out of the model transcript and logs.
- An intercepted SDK transport reproduced the unavailable-tool failure on the matrix request. It stopped after the initial request and a distinct corrective request with no side effects or renewal prompt. All 67 targeted interaction, budget and provider tests passed offline.

## 2026-12-29 — 0795 — R2 preserve stable device observations independently of LCD visibility

- Decode a complete two-sample RPL capture even when LCD recognition is missing or obscured. Preserve the identities locally and expose provisional values separately from the confirmed user stack. Never use them to verify a result or populate confirmed level history.
- Use native panel geometry for visibility and keep user key remapping as a separate safety condition. An unknown frame cannot certify a completed operation.
- All 39 focused TypeScript checks passed, including unreadable pixels, a real panel classification, identical pixels with changed object bytes and invalid raw layers.

## 2026-12-29 — 0796 — R2 distinguish multiline objects from obscuring panels

- Determine stack geometry from the numbered gutter and the bounds between adjacent levels. Preserve blinking-entry, real popup and ambiguous obstruction checks. Remove the blanket unknown-stroke dimension test and the program-only continuation branch.
- Replayed five recent LCD frames locally and nine independent ROM captures. All were correctly recognized as main stacks, including a wrapped level one. Across 281 reference frames no prior main stack was lost. Reviewed the changed classifications and ran nine final ROM screen and synthetic layout tests successfully. No user snapshots or traces were added to the repository.

## 2026-12-29 — 0797 — R3 measure foreground effects before using a task grant

- Remove glyph and spelling based approval. The native host rehearses candidate data entries, direct contacts and navigation on a disposable local machine. No model can request a measurement or receive its machine, digests or speculative results. The grant describes the local check. The existing exploration session stays intact.
- Keep the keyboard unlocked during measurement. Check ownership and revision before and after, require matching real stack, LCD and paper evidence before continuing, and separately review destructive, contextual, executable and inconclusive actions. Missing preview support never grants automatic access.
- All 41 focused agent tests, 60 native control checks and three isolated ROM preview tests passed. A partly visible matrix remained in place while 12 × 34 reached 408 with one ordinary grant and seven real taps. Tests also checked stale ownership, independent navigation, print rejection and an existing private session.

## 2026-12-29 — 0798 — R4 reconcile wake receipts and discard stale proposals

- Separate no dispatch, one confirmed wake and an unconfirmed effect. Check the next revision, write identity, device and paper independently of the visible panel. Return the new state to the model without sending any of the proposed suffix. Manual intervention invalidates old input and a wake cannot clear an unresolved write.
- Allow a bounded read-only wait for pending release events before measuring. A changed revision or session aborts measurement. Recheck power and device state before showing a separate impact prompt.
- All 66 interaction and readback checks passed alongside 70 native control, takeover, layout and preview checks. The new isolated ROM exercise preserved an existing matrix, confirmed the product with one ordinary grant, woke once, entered a four-by-four matrix and verified rank 3 by independent elimination. All foreground edges and the real paper matched. Model decisions were scripted.

## 2026-12-29 — 0799 — Explain wake-only actions in foreground activity cards

- Show confirmed wake, no dispatch and uncertain receipt separately in both languages. A confirmed power transition leaves the planned work unfinished and describes the reread requirement. Hide provisional memory from the visible stack display.
- The web type check and all 98 web tests passed offline.

## 2026-12-29 — 0800 — Separate input transport and guard early manual wake

- Keep lease cleanup, tap receipts and chord edges in a transport module. Separate the reviewed batch from approval and power decisions so it cannot wait for a user under the keyboard lock.
- Treat a device that woke between a passive observation and a new proposal as changed. A late ON must not cancel a user's activity. Add regressions for that race and takeover during power dispatch.
- All 511 agent tests passed, including manual re-entry and the two new wake races.

## 2026-12-29 — 0801 — Exercise automatic scope through the live HTTP approval endpoint

- Use an isolated ROM and scripted provider with the regular web server. Assert the actual approval response, stack, contact edges, LCD and paper. Reject automatically confirming a separate print action, then decline it without sending keys.
- The scenario passed. One ordinary automatic decision produced 408 without a manual decision. The high-impact request returned HTTP 409 for automatic approval and the earlier result remained intact.

## 2026-12-29 — 0802 — Record R1 through R4 verification and remaining limits

- Describe the current proposal, display, local measurement, authorization and wake paths. Document how to repeat the two new end-to-end exercises. Keep variable-level validation, setting recovery and live model quality in R5–R7.
- The complete tools type check and 862 tests passed with the optional foreground scenarios enabled. The default Swift suite passed. Additional ROM checks covered screen geometry, preview, takeover and undo. All six interactive ROM scenarios and the isolated built sidecar passed.
- Rebuilt and verified the development app. No live model calls were made. Temporary copies add local latency. ALPHA names and unbounded effects still need a manual decision because a stack receipt alone cannot prove their persistent effects.

## 2026-12-29 — 0803 — Prioritize Auto-run, predictable batches and working context

- Pause R5–R7. Track execution efficiency and real device boundaries separately from model behavior. The live baseline used 33 requests and required 25 manual decisions despite automatic task approval.
- Require the interactive editor and menu path as well as whole-object entry in isolated tests. Keep deliberate side effects subject to explicit review and preserve takeover.
- Checked 104 documents, 804 local links and 201 fragments without errors.

## 2026-12-29 — 0804 — Compare protected device data at the worker boundary

- Capture an optional local digest of the validated 2.15 HOME memory, current directory pointers and system and user flags alongside the display and stack. Unknown mappings, incomplete objects and mounted cards cannot supply protection evidence. Avoid scanning user memory on routine display polling.
- Four isolated checks and 37 RPL checks passed. A copied program replaced a variable while leaving the stack and printer unchanged. The digest detected the replacement and the original machine retained its value. Ordinary editing and navigation preserved the digest.
- The digest is a local integrity check. It cannot enumerate variables or prove all external state. R5 remains paused.

## 2026-12-29 — 0805 — Carry task scope through measured edits and menu transitions

- Replace the main-stack and single-gesture gate with a chain of locally measured states. Check the protected digest, stack suffix, LCD, modifier state, keyboard edges and paper. A user-owned panel without task continuity, an unbounded change or missing evidence still requires review.
- Accept chords and inspect every gesture on a disposable copy. Require a matching version before a foreground suffix proceeds. Wait briefly for the already accepted contact to settle outside the lock gate. Never resend it. Record the verified prefix, preview duration, reason for review and confirmation category.
- Real ROM checks confirmed that a wrong intermediate stamp stops before the next key, an unchanged final depth cannot hide a protected store, and changing settings or printing needs review. Replayed the 75-contact interaction with one wake decision and no ordinary manual reviews. One earlier run had a conservative additional review. All 19 bridge and 51 interaction checks passed in the integrated tree.

## 2026-12-29 — 0806 — Offer complete objects and predictable action batches

- Describe whole-object keyboard entry and batching across predictable screens. Accept rectangular numeric data, preserving exact decimal text, and normalize individual physical gestures to the batch format. Keep the keyboard IDs supplied by the live device out of repeated schema enumerations.
- Clarify the distinction between a manual query and navigation to earlier results. No prompt includes a task-specific operation or answer.
- All 518 agent checks passed in the integrated tree. Added coverage for arbitrary rectangular inputs, invalid cells and dimensions, alternate gesture encodings and physical contact equality.

## 2026-12-29 — 0807 — Bound the working context without truncating local evidence

- Project messages against both the reported model window and the remaining task allowance. Retain complete SDK tool exchanges, goals, current observations, unsettled actions and paper evidence. Keep the original messages for audit. Replace recoverable older objects with provider-scoped history references.
- Compact repeated keyboard metadata and earlier tool payloads. Images are excluded before context selection when disabled. Tests cover partial replay, reduced budgets, cross-service sharing, long batches and unconfirmed data.
- Offline reconstruction of 33 logged requests reduced message JSON from 1681015 to 361038 UTF-8 bytes, with all latest results preserved. These are local message bytes, not a token bill. The integrated tools type check and 870 tests passed with optional ROM coverage enabled.

## 2026-12-29 — 0808 — Split large proposals at complete action boundaries

- Advertise the device preview capacity. Split longer proposals into local measurement windows, retaining a single ordinary task grant, global receipt positions and the exact remaining suffix. Each new window rechecks the live machine. Preserve indivisible chords and complete object entry.
- Reuse the first read of a frozen preview and take two stable reads for the foreground. Retain the 140 ms tap cadence after a shorter interval interrupted an editor exercise. An interrupted, positively identified prefix requires fresh observation and never replays automatically.
- All 521 agent tests passed. Native preview, takeover and control tests passed. Confirmed three measured editor batches and one whole-object batch without manual decisions on an isolated ROM.

## 2026-12-29 — 0809 — Check automatic approval across five isolated execution paths

- Exercise the original editor sequence, two alternative groupings and direct entry under manual and automatic approval through the production HTTP service. Use a scripted provider and the actual HP 50g ROM. Assert all physical contacts, retained object identities, final LCD, paper and the independently checked rank.
- All five scenarios passed under the default task budget in focused runs. The original 22 ordinary batches no longer triggered a separate manual review. Only the explicit wake required one. The three-batch path required five decisions and direct entry required three. An earlier manual-mode fixture startup timed out before the task began. Its isolated rerun passed.

## 2026-12-29 — 0810 — Document the measured execution path and its limits

- Record the observed performance of scripted interactive and direct execution, the distinction between message bytes and tokens, the protected-state scope and when separate consent remains necessary. R5–R7 are still paused.
- Tools checks passed across 521 agent, 98 web, 19 MCP, 30 shared and 205 evaluation tests. Default Swift tests and focused ROM tests covered the control service, protected data, takeover, preview and guarded prefixes. The rebuilt app passed package verification and the isolated native sidecar test.
- Checked 104 documents, 808 local links and 201 fragments. No user calculator or live model was used for execution tests.

## 2026-12-29 — 0811 — Route QWERTY characters through the manual keyboard pipeline

- Derive letter and symbol contacts from the 50g face in QWERTYInput. HP50gStroke, KeyboardInputPipeline and EmulatorSession resolve prefixes from fresh idle LCD annunciators, then send ordinary matrix edges. CalculatorReadback counts this as manual input. The control lock cancels queued user strokes without supplying control receipts.
- Checked the Emu48+ KML press and release path and the 2.15 ROM. Repeated contacts missed at 60 ms breaks in an isolated probe. Use 60 ms holds and 90 ms breaks in calculator time, with a bounded prefix count and a busy timeout.
- HP50gStrokeTests and KeyboardInputPipelineTests passed. QWERTYInputTests covered every key label and both cases. The isolated ROM test passed after waiting for the real DEC stack header instead of an absent RPN label. Confirmed paired matrix edges, the LCD and the stored string `QQw :_,#→=<>` after a pending ALPHA, a repeated letter and a deletion. The panel and focus integration follow separately.

## 2026-12-29 — 0812 — Dock the HP 50g QWERTY keyboard beside the native calculator

- Added a title-bar toggle, View menu item, bilingual RPL reference and six rows of accessible keys. CalculatorWorkspace places the extension between the calculator and assistant, remembers the divider and visibility, and skips the keyboard on the 48GX. The calculator's live status lamps follow the extension header when space permits.
- Route extension clicks through the manual-input gate in CalculatorKeyboardCoordinator. Reclaim calculator focus only on an allowed click and clear one-shot case on lock or detach. Documented the controls in KEYBOARD_SHORTCUTS.md.
- Both faces use CalculatorKeycap. Generated 69 additional Fira Sans SemiBold and Latin Modern Math outlines using draw_key_legends.swift. The 161 existing SVG elements are unchanged. SPC, ENTER and backspace reuse their original artwork and follow the native keys' scale.
- Default Swift suite and bundle verification passed. Focused tests covered both opening orders, width restore, lock and responder handling, key geometry, live language switching and shared artwork after independent resizes. Inspected English and Chinese offscreen AppKit renders and the isolated 2.15 LCD showing "QwERTY" entered through button actions. The native 48GX test passed, its optional KML test skipped without a skin. Link checks passed. The repository-wide language checker still flags 13 pre-existing lines in the agent's interaction modules, outside this change.

## 2026-12-29 — 0813 — Preserve input order across the two keyboards

- Reproduced a number key consuming the ALPHA prefix of an unfinished extension letter. HP50gStroke and KeyboardInputPipeline now keep following manual presses in order, including clicks released before dispatch. Held keys retain their own release source. ON and control holds remain immediate.
- HP50gStrokeTests cover order, held-key release and cancellation. QWERTYInputTests confirmed the literal string `QQw1 :_,#→=<>` on the isolated 2.15 LCD and in the raw stack after mixing a native digit with extension clicks. Focused AppKit and ROM tests, the default Swift suite and the development bundle build passed. Default tests skip optional hardware and integration fixtures unless configured.

## 2026-12-29 — 0814 — Clear QWERTY highlights on release

- QWERTYButton drew a persistent blue outline for every AppKit cell whose state advanced to on. In QWERTYPanelView, ordinary buttons now reset their cell on activation and draw only their momentary press. Only the one-shot Shift key can latch.
- QWERTYPanelViewTests reproduced the stale state and changed image on all 45 ordinary buttons before the fix. Each now shows press feedback, returns to its original rendered appearance and sends exactly one input. All 18 focused tests passed, including the isolated 50g ROM and Shift checks. The default Swift suite also passed with optional fixtures skipped.
- Verified the linked SDK and a separate development bundle using the rebuilt executable and unchanged resources. Left the running session and its bundle untouched.

## 2026-12-29 — 0815 — Export standalone legacy CPU observations

- Added a test-only trace executable and isolated build script under `tools/legacy-trace`. The probe steps synthetic HP 50g programs through the public C ABI and labels each stream with the build checkout's Git revision. The app, core and XCTest JSON format are unchanged.
- `tools/legacy-trace/smoke-test.sh` verified a two-step register and return-stack trace byte for byte, argument rejection, both upper bounds, early shutdown and the instruction-start PC guard. The trace tool used no firmware.
- The default serial Swift test run reported 578 cases with 57 optional checks skipped and no failures. The Mac50g executable built in an isolated scratch directory. The running application and its bundle were left untouched.
- Supply complete instructions. The public ABI cannot distinguish a truncated final instruction from its zero-filled fetch padding.

## 2026-12-30 — 0816 — Exercise SaturnCore through an opt-in Swift host

- Added a local SwiftPM path option, the CalculatorCore C ABI adapter and a downstream test target. The normal graph has no SaturnCore dependency. The DMG entry point rejects the option. Both the sandbox and the pilot use the same packed 2.15 digest check. Recorded the temporary-session exception in the emulator plan before UI activation.
- With SaturnCore 4c2077c and local HP 50g ROM 2.15, the three headless tests passed. Verified cold boot, ordered contacts, timer and ON wake, 4 ENTER 3 + through 20,046,107 CPU cycles, depth-one integer 7, tone delivery, inspection, isolation, errors and destruction. Inspected the raw recovery, HOME and result displays. No ROMs or frames were added.
- Built both package configurations in separate scratch directories. Verified the legacy symbol in both apps and CalculatorCore only in the pilot, with no SaturnCore printer or aggregate symbols. The default serial suite passed with 57 optional XCTest skips. Documentation links passed. The language check reported 13 existing findings in three unchanged agent interaction files. No AppKit pilot or distribution check is claimed here.

## 2026-12-30 — 0817 — Keep local SaturnCore builds separate

- Updated `script/build_and_run.sh` to resolve an explicit `MAC50G_SATURNCORE_PATH`, use a dedicated SwiftPM scratch path and stage `dist/SaturnPilot/Mac50g.app` with the checkout's MIT notice. The ordinary output path and guard against interrupting a running app are unchanged. Both bundles use the same application identifier.
- Checked Bash syntax, built the local bundle with the M3.9 working tree and verified the SDK, package contents, both calculator symbols and exact license bytes. The ordinary app binary's SHA-256 was unchanged. Launched the staged bundle in isolated debug mode, observed the default legacy recovery question on the 131 × 80 LCD and verified automatic exit. No release artifact was produced.

## 2026-12-30 — 0818 — Switch an HP 50g window to a temporary SaturnCore machine

- Added the M3.9 trial to AppDelegate, the document and window controllers, English and Simplified Chinese menus and the [emulator plan](emulator/EMULATOR_PLAN.md#saturncore-pilot). A verified packed Q 2.15 image starts a new machine before pausing the original document. The switch and Command-W return to that document. Quit runs its normal save decision. No trial state is saved or translated.
- Reused the native face, keyboard coordinator, input pipeline, LCD and beeper. A serial worker budgets CPU and idle cycles together. It drains tones and publishes detached frames. A detached keyboard monitor cannot take key releases from the next window face. The host hides device panels, suspends recovery writes and retires control and assistant sessions. Switching drops their undo and scratch state.
- Added SaturnPilotWindowTests with a temporary document and control socket. Elapsed time alone initially accepted a queued frame from the prior key. Waiting for a changed display or indicator, released contacts and sleep fixed the replay. Inspecting the delivered framebuffer and reading the stack independently both confirmed 7 after 4 ENTER 3 + in RPN and DEC. Offscreen and visible AppKit runs matched all 10,480 headless pixels at recovery, HOME and the result. Focus loss released a chord. The next digit appeared once.
- Verified the paused snapshot and saved file remained identical, the socket disappeared and returned, and the original machine resumed at Memory Clear and accepted F6 to reach HOME. Checked a second cold session, close, cancelled quit, incompatible input and blocked document writes. No user session, live model, physical device or iOS runtime was used.
- On arm64 macOS 27.3 and Swift 6.4.4 the ordinary suite passed 521 XCTest and 198 Swift Testing cases with 57 optional skips. The trial with both local ROMs passed 577 and 198 with five skips. Separate Calypso and isolated web handoff runs passed two of those five. The Real 48GX skin and two recorded replay fixtures were unavailable. The strengthened resume and hit-testing checks passed in separate offscreen and visible runs. Confirmed the normal executable omits the trial selector and CalculatorCore. Documentation links passed. The same 13 language findings from 0816 and two existing Swift warnings remain.

## 2026-12-30 — 0819 — Prepare the bilingual website for Cloudflare Workers

- Pin Wrangler 4.177.0, select Node.js 24 and serve only `website/dist/` as
  static assets. Keep the manual GitHub Pages workflow and GitHub Releases.
  Document the [build and deployment settings](../website/README.md) and
  ignore local Wrangler state.
- Test all three entry points at both the domain root and `/Mac50g/`. A clean
  Node.js 24 install and production build passed all eight tests and the
  Wrangler deployment dry run. The local Worker served all 18 files byte for
  byte and redirected both bare language paths and all three index URLs to
  their directory URLs. The documentation link check passed.
- Next, verify the Git-connected Worker before binding the custom domain.
  Check both languages and downloads over HTTPS before switching public links.

## 2026-12-30 — 0820 — Keep the verified Mac50g hostname in Wrangler

- Connected the production branch to Workers Builds, disabled branch previews
  and saved `website/*` as the include path. The first build on Node.js 24
  passed eight tests and published 18 files. Bound `mac50g.sunware.dev` after
  checking the default Worker URL. Declare the custom domain and retain the
  default URL in [Wrangler](../website/wrangler.jsonc) for future deployments.
- All 18 files matched the local build byte for byte over HTTPS on GitHub
  Pages and both Worker hosts. Verified the English and Chinese screenshots,
  language switches and download dialogs in a browser. The v0.3.0 release
  notes and DMG responded successfully. The updated build, eight tests,
  documentation checks and Wrangler dry run passed.
- The dashboard warned that it could not fetch GitHub account details.
  Check the push-triggered build and verify both hostnames again.

## 2026-12-30 — 0821 — Seat the moving paper behind the printer cutter

- Anchor the paper bend to the guide in PrinterPaperView. The leading edge and
  printed rows advance without pulling the sides of the roll sideways at the
  outlet. Keep the same bend during partial redraws and overlap the viewport's
  lower edge with the opaque front lip in PrinterPanelView.
- PrinterPanelTests reproduced the exposed paper and lateral drift before the
  fix. The regression feeds five lines and compares full and partial AppKit
  renders at widths of 360, 380, and 500 points. Inspected the blank and fed
  frames offscreen. The Mac50g build and serial Swift suite passed with 521
  XCTest and 199 Swift Testing cases passed and 57 optional XCTest skips.

## 2026-12-30 — 0822 — Prefer booted simulators for app launch verification

- Updated AGENTS.md and PROJECT_CONVENTIONS.md to prefer an already booted
  simulator compatible with the app target and record the launch destination.
  The native AppKit target uses the existing macOS launch path.
- Confirmed that an iPhone 18 Pro running iOS 27.3 was booted and that the
  Mac50g bundle targets macOS. `script/build_and_run.sh --verify` rebuilt the
  native bundle, launched it with an isolated HP 50g and verified an LCD dump.
  Documentation links and whitespace checks passed.

## 2026-12-31 — 0823 — Prepare Mac50g 0.4.0 download links

- Point both READMEs and the website version in website/src/copy.js to the
  release introducing the HP 50g QWERTY panel.
- Website tests and the production build passed. Packaging and publishing
  require the committed tree. Live download links remain to be verified.

## 2026-12-31 — 0824 — Show the HP 50g QWERTY panel in both languages

- Captured the English and Simplified Chinese AppKit windows with QWERTYWindowTests
  on an isolated HP 50g ROM. Both tests passed. The LCD shows "QwERTY" beside
  the RPL reference and keyboard. Both READMEs and the website gallery share
  the 2242 × 1810 PNGs. Kept the original plot as the opening screenshot.
- Updated the gallery, captions, narrow layout, FAQ and page tests. All eight
  website tests and the production build passed. Checked image selection and
  the enlarged viewer in local Chrome at 320, 375, 1024 and 1280 CSS pixels
  with no horizontal page overflow. No manual website deployment.
