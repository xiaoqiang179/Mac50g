# Mac50g AI Assistant

Open the assistant in Mac50g or in a browser. The chat interface uses
[ai-elements-vue](https://www.ai-elements-vue.com), Vue 3, Vite, Tailwind CSS 4, and shadcn-vue.
See the [agent README](../packages/mac50g-agent/README.md) for server setup and the
[MCP bridge](../packages/mac50g-mcp/README.md) for access to the HP 50g session.

- `native/` contains the native window and the bridges for credentials and settings.
  The corresponding Swift tests live in `native-tests/`.
- `web/` contains the Vue sources, styles, build configuration, and frontend tests.
- [Browse the HP 50g chapters](skills/hp50g-user-guide.md#chapter-sources) in English or Chinese.
  Only the top-level Chinese files feed the SQLite summary database. The app does not
  load these Markdown files at runtime.

<a id="功能"></a>

## Using the assistant

Only HP 50g calculator tasks are available. Both Mac50g and the local web interface use
[sequence review](../../docs/AI_AGENT_ARCHITECTURE.md). If a question is pending in the
same chat, the model first determines whether the new message clarifies the original task.
For regular calculations, the model proposes steps with `execute_sequence`.

Choose a mode beside the message field.

- **Ask each time** is the default. Check the proposed operations, result levels,
  protection of existing stack entries, random generation, and print order. Click
  **Run once** to send the keys.
- **Auto-run** automatically approves sequences that pass the local checks for this chat,
  including power-on, random generation, printing, and follow-up operations. You can stop
  a running task and switch back to **Ask each time** before sending the next request.
  Reloading or opening a new page restores the default.
- **Sandbox only** appears in the app when the private service is available.
  Select an image-capable model. The first request starts a clean HP 50g.
  Later requests in this chat can use the same private calculator and checkpoints.
  The model can search the manuals, try keys, edit UserRPL and inspect the LCD,
  stack and virtual paper. This mode has no access to the foreground calculator
  or its printer. Sandbox observations and relevant manual passages are sent
  to the selected model service. Local foreground copies stay outside this path.

On a fresh request the model can also choose private exploration in the first
two modes. The result identifies the device. A sandbox run cannot switch to the
foreground. In **View → Agent Debugger** (⌘⇧D) select the run and the **Sandbox**
tab. Follow new screens or select a past step to inspect a failed attempt.
See the [exploration loop](../../docs/AI_AGENT_ARCHITECTURE.md#exploration-loop)
for tool limits and evidence rules.

After a verified sandbox run you can leave the result in the chat. Where available,
the two buttons start separate local actions. Choose one within ten minutes and
before sending another request.

- **Review and apply to calculator** shows the operations, stack changes and
  prints for your current calculator. Check the proposal and choose **Apply once
  to calculator**. Even with Auto-run on, this needs your approval. Keep the
  calculator unchanged during review. A change cancels the proposal. Check the
  actual stack and paper if delivery is interrupted.
- **Save and open a separate document** saves the private calculator to a new
  `.mac50g` file without the virtual tape. Choose a new name, then save the
  original if prompted. The new calculator opens in the same window. You can
  reopen the original from the File menu. Cancelling the switch after the new
  file was saved leaves that file on disk and the original open.

Some experiments, including arbitrary key combinations and programs whose
effects cannot be checked locally, are available only as a separate document.
The assistant never replays the exploration history on your calculator.

To clear the foreground stack, leave Sandbox only, send one of these commands on its own and confirm separately.
The accepted forms are `清空栈`, `清栈`, `清空堆栈`, `请清空栈`, `clear stack`, and `clear the stack`.
Use `/recap` to display the latest keystroke record for this chat. For ordinary questions,
the model decides whether to review past operations, read the current device, or take
new action.

Foreground sequence execution requires the main RPN stack in exact mode with a decimal base and an empty
command line. If the calculator is off, an eligible new proposal lists one `ON`. Only
after approval does the assistant wake the calculator and check the main stack and
paper roll. A passive display read leaves the calculator off. The model can misunderstand
a request. Use **Ask each time** to verify whether to power on or how many copies to
print before execution.

### Updating and choosing a model

After an update, finish or stop any active task, quit the development app with ⌘Q,
and reopen it. Collapsing the panel reuses the existing service. Browser users need to
restart the web server. Restarting neither restores pending questions held in memory nor
replays keys. If you previously set `MAC50G_AGENT_EXECUTOR=legacy`, run
`unset MAC50G_AGENT_EXECUTOR` before startup. The old executor has been removed, and
leaving the setting in place prevents startup. Older
JSONL records remain available in **View → Agent Debugger**.

Choose **Done** or refresh after editing the API key or base URL. The picker lists
[models allowed for the active protocol](../packages/mac50g-agent/src/providers/models.ts).
Expand **Other models** to see incompatible or unverified IDs. The app distinguishes
an empty catalog from a catalog with no compatible model. Changing providers restores
that provider's model and URL for the current session. The last active configuration
survives restart. Native credentials stay in Keychain.

The official OpenAI and DeepSeek endpoints use Responses. Other OpenAI and DeepSeek
base URLs use Chat Completions. Claude uses Messages. Every request enables reasoning.
If the saved model is no longer available, refresh and choose a replacement. The app
only picks the first supported model when there is no selection. Sending LCD screenshots is a separate
setting and requires image input support. See [reasoning and images](../../docs/AI_AGENT_ARCHITECTURE.md#reasoning-and-image-support)
for default models and the scope of multimodal message validation.

### Reviewing a run

- Describe a calculation in chat. The assistant sends keystrokes to the actual HP 50g ROM
  running in the emulator.
- Before acting, the assistant searches the original manual text and standalone figures.
  It inspects the current calculator state as needed.
- Expand **Calculator sequence** for the stack read back after each step, the final
  display, and evidence of printing.
- Assistant replies support Markdown headings, lists, code blocks, and tables.
  Rendering raw HTML from the model is disabled.
- **Calculator execution verified** means Mac50g verified the operations and readbacks
  locally. The model separately reports whether the request was completed, partially
  completed, or remains uncertain. Expand **Review by requirement** for each requirement,
  conclusion, and [evidence ID](../../docs/AI_AGENT_ARCHITECTURE.md#checking-the-original-request-and-the-answer).
  The debugger shows both assessments in the run overview and final result. Older records
  leave an absent model assessment blank.
- You can override the provider, model, API key, and base URL in the interface.
- Each turn logs model requests, tool calls, review decisions, and device receipts in
  local JSONL files. The default directory is
  `~/Library/Application Support/com.sunyongqiang.Mac50g/ai-assistant/conversations/`.
  Override it with `MAC50G_AGENT_LOG_DIR`. Logs filter out credentials and private reasoning
  text but may contain the user's original words, images, and calculator data.

## Build

```bash
cd tools
pnpm install
pnpm build   # Rebuild the web frontend, agent, MCP bridge, and shared modules together
```

From `tools/`, run `node packages/mac50g-agent/dist/src/index.js --web` to serve the built
frontend with `mac50g-agent`. The `/api/run` endpoint streams progress over server-sent
events (SSE).

## Web source layout

```text
web/src/
  App.vue                  # Main chat component
  components/
    ai-elements/           # ai-elements-vue (conversation/message/prompt-input/tool/loader/suggestion)
    ui/                    # shadcn-vue (button/collapsible/input-group/input/textarea)
    ToolCallCard.vue       # Tool call card
    MarkdownContent.vue    # Assistant replies in Markdown
  lib/utils.ts             # cn() helper
  stream.ts                # SSE client
  markdown.ts              # Markdown renderer (markdown-it, raw HTML disabled)
  tool-summary.ts          # Tool result summaries
  types.ts                 # Event and state types shared by the frontend and backend
```

The component sources came from the official `ai-elements-vue` and shadcn-vue registries.
They live in this repository and can be customized here.

<a id="手册知识库"></a>

## Manual databases

<a id="助手的原文检索"></a>

### How the assistant retrieves original passages

The assistant offers `search_manual` without attaching any material to the
first model request. The model may use it at any point in a calculation or
skip it. A bilingual index ranks the query. The first successful lookup returns
up to five original English passages with IDs, PDF filenames, physical pages
and standalone figures. Later queries return up to two matches. A block ID
can also identify a neighboring passage or a physical page region. The limits
below apply across lookups and checkpoint restores in a turn.

The assistant uses the book ID to label citations in English and adds a `Manual figure`
caption to each attached figure. It preserves the original passages and keeps localized
book names and bilingual search descriptions in the local debugger. Updating the labels
requires no database rebuild. The [rollout evaluator](../evals/rollout/trial.mjs) hashes
the exact text and images sent to the model, including those labels. Start a new evaluation
batch after a label change and keep the previous revision to reproduce frozen material.

The limits are 48 KiB of text including citations and captions, 2 MiB of raw PNG data,
and 24 images. Blocks or images that exceed the remaining budget are skipped in full.
The assistant does not attach inline symbols or original page crops automatically.
The tool card lists the material included and any reasons for degraded retrieval.
See [original texts and bilingual search](../../docs/AI_AGENT_ARCHITECTURE.md#original-manuals-and-bilingual-retrieval).

- The app ships the query code and the chapter summary database. Supply the original
  SQLite database, media, embedding model, and Python environment locally. The default
  user directory is `~/Library/Application Support/com.sunyongqiang.Mac50g/ai-assistant/`.
  The [loader](../packages/mac50g-agent/src/handbook.ts) checks `MAC50G_ORIGINAL_DB` first,
  then `handbooks-original/HP50g-original.sqlite` in the user directory, then
  `knowledge-base/local/handbooks-original/HP50g-original.sqlite` in the development tree.
  Media defaults to `media/` beside the database. Override it with `MAC50G_ORIGINAL_MEDIA`.
- Original text retrieval requires built-in SQLite and row iteration. Development builds
  also require Node.js with direct TypeScript loading. Tested versions include 22.18,
  24.21, and 26.13. Packaging precompiles query dependencies. If the database is missing
  or incompatible, or the runtime lacks support, the assistant records the reason and
  continues with the request. A search with no matches does not pull results from another
  edition. Query the summary and page databases [separately from the command line](#search-the-summary-and-page-databases-from-the-command-line).
- Vector search uses `~/Models/Qwen3-VL-Embedding-2B-8bit`. The loader looks for
  `.query-venv/bin/python` in the user directory and then under `knowledge-base/local/`.
  Set `MAC50G_EMBED_MODEL` and `MAC50G_EMBED_PYTHON` to override the model directory and
  interpreter. The model loads offline. If Python, MLX, or weights are missing, search
  falls back to keywords in the same original database. See the
  [local search page](#inspect-bilingual-text-and-image-matches-locally) for setup and inspection.

### Read the English chapters offline

The [chapter index](skills/hp50g-user-guide.md#chapter-sources) pairs the 27 guide
chapters and two project notes with their Chinese sources. For a quick lookup, run
the chapter reader from the repository root with Node.js. It needs no package install,
model, PDF or database. Use a phrase in either language or a calculator command.

```bash
node tools/ai-assistant/knowledge-base/chapters.mjs --search="random matrix"
node tools/ai-assistant/knowledge-base/chapters.mjs --chapter=11 --search="随机矩阵"
node tools/ai-assistant/knowledge-base/chapters.mjs --search=RANM
```

The reader matches phrases literally, ignoring case and repeated whitespace. It
returns English sections in chapter order with line ranges and paths to both editions.
For example, the first two queries find the section on generating and storing matrices.
Use [summary search](#search-the-summary-and-page-databases-from-the-command-line)
for ranked matches or [original passages](#how-the-assistant-retrieves-original-passages)
for the material the assistant actually retrieves.

After editing either edition, run `node --test tools/ai-assistant/knowledge-base/chapters.test.mjs`
with Node.js 22.13 or later. The test opens the bundled index read-only and compares
the source digests and all indexed sections with their Markdown counterparts.

### Bundled summaries and optional page database

Git tracks `knowledge-base/hp50g.sqlite`. The source archive and DMG ship the same copy.
The [29 Chinese chapters](skills/hp50g-user-guide.md#chapter-sources) supply the text.
The database stores
sections, source line numbers, chapter SHA-256 values, the Ollama model digest, and
1,024-dimensional little-endian Float32 vectors.

After updating an indexed Chinese chapter, start Ollama locally and rebuild the database with Node.js
22.13 or later. A successful build replaces the old file atomically. Commit the updated
database and chapter sources together.

`search.mjs` searches the summary database by default. When the local page database is
available, the search returns the top three matches from each database. Set
`MAC50G_PDF_KNOWLEDGE_DB` to specify the page database path.

Both searches run in Node.js without Python. They prefer built-in SQLite. Older Node.js
versions use the bundled `sql.js` to read an in-memory copy. Read-only indexes are cached
by file version and reloaded when the file changes. If Ollama is available and the model
digest matches, the two databases share one query vector and combine vector and keyword
results. Keyword search remains available offline or with an incompatible model.

```bash
ollama pull qwen3-embedding:0.6b
node tools/ai-assistant/knowledge-base/build.mjs
```

For a manual import, use the Q8_0 weights from [Qwen's official GGUF files](https://huggingface.co/Qwen/Qwen3-Embedding-0.6B-GGUF)
and import them into local Ollama as `qwen3-embedding:0.6b`. The SHA-256 of the weights
used for the existing assets is
`06507c7b42688469c4e7298b0a1e16deff06caf291cf0a5b278c308249c3e439`.

### Build a detailed database from the original PDFs

`knowledge-base/build-pdf.py` uses Python 3.11+ and Poppler to extract the text layer of
each PDF page. The vision step sends rendered pages and small images that help resolve
display labels to [DeepSeek Flash](https://api-docs.deepseek.com/guides/vision/). It
chunks the text and visual interpretations separately. Local Ollama embeds both with
`qwen3-embedding:0.6b`. SQLite records the PDF SHA-256, physical page number, printed page
number where available, vision model, and usage per page.

The default output is `tools/ai-assistant/knowledge-base/local/manuals.sqlite`. The file
stays in the project for local search and review. Git ignores the source manuals and
full-text derivatives under the [reference asset policy](../../reference/README.md).
You can append different PDFs to one database. A matching SHA-256 identifies the same
document, so rerunning a command resumes unfinished pages. Use a new database for a new
model digest or chunking version to keep embedding spaces separate.

```bash
# Extract the source text without Ollama or an API key.
python3 tools/ai-assistant/knowledge-base/build-pdf.py reference/hp50g-users-guide-en.pdf --phase extract

# Embed the text of the entire manual locally.
python3 tools/ai-assistant/knowledge-base/build-pdf.py reference/hp50g-users-guide-en.pdf --phase text

# Append the full text and command index of the advanced reference.
python3 tools/ai-assistant/knowledge-base/build-pdf.py reference/hp50g-advanced-users-reference-en.pdf --phase text

# Check representative pages with the DeepSeek key saved in the Mac50g Keychain entry.
python3 tools/ai-assistant/knowledge-base/build-pdf.py reference/hp50g-users-guide-en.pdf --phase vision --pages 30,70,450 --keychain

# Resume vision processing for the whole manual.
python3 tools/ai-assistant/knowledge-base/build-pdf.py reference/hp50g-users-guide-en.pdf --phase vision --keychain
```

You can also supply the key through `DEEPSEEK_API_KEY`. The `--pages` option uses 1-based
physical PDF pages and accepts ranges such as `30,70,450-455`. Set `--jobs` to control
concurrent vision requests (default 3) and `--db` to select the SQLite path. The builder
stores each vision response in SQLite before embedding it, so it can reuse the saved
response if embedding fails.

Extraction automatically indexes the command descriptions in Chapter 3 of the
Advanced User's Reference and the menu paths in Appendix I. Entries spanning multiple
pages are grouped by heading and retain their inputs, outputs, system flags, menu paths,
and printed page numbers. Queries for explicit command names such as `RANM`, `RANK`,
and `→LIST` prioritize complete entries. Text without embeddings remains searchable by
keyword.

Reimporting the original Q8_0 weights into Ollama can change the manifest digest. The
builder treats only the two digests verified to produce byte-for-byte identical output
as interchangeable. It strictly checks all other model digests.

<a id="hp-50g-本地-2b-向量库"></a>

### Local HP 50g 2B vector database

`knowledge-base/local/HP50g.sqlite` contains Qwen3-VL-Embedding-2B-8bit embeddings of the
two manuals. The `text_embeddings` table contains 2,141 passages and their vectors.
The `image_embeddings` table stores 1,574 full-page image vectors without the images.
Both use 2,048-dimensional little-endian Float32 vectors. Trace them to manuals and pages
through `documents` and `pages`. The `metadata` table records the model and encoding
parameters. This database is for local retrieval evaluation only. Git ignores it, and
the app ships without it. Chat uses the [original manual database](#how-the-assistant-retrieves-original-passages).

<a id="复现-hp-50g-手册分块试验"></a>

### Reproduce the HP 50g manual segmentation experiment

Run the [segmentation evaluation](../evals/manual_blocks.py) from the repository root.
The experiment used Python 3.12, PyMuPDF 2.3, both English PDFs above, and the local
`manuals.sqlite`. The script checks both PDF SHA-256 values. Its page ranges apply only
to those editions. By default it parses locally and replays existing results. Output in
`knowledge-base/local/segmentation-v1/` includes `summary.md`, `units.csv`, `review.csv`,
and JSON with source page positions. The script leaves the vector database and the
assistant's retrieval settings unchanged.

To check the segment boundaries and English reports with synthetic excerpts, use
the first command alone. It needs only the Python standard library. The second
command reads the local PDFs and requires PyMuPDF and the source database.

```sh
python3 -B -m unittest discover -s tools/evals -p test_manual_blocks.py
python3 tools/evals/manual_blocks.py
```

Add `--live` only for an intentional paid run. Supply `DEEPSEEK_API_KEY` or use the
Git-ignored `deepseek-apikey.txt` at the repository root. The first pass sends ambiguous
numbered text and image placeholders to DeepSeek Flash, which returns line numbers and
types. Run `--live --review` to revisit sections that triggered structural warnings.
Both passes reuse cached responses by request digest. Use `--limit N` to cap new requests.

Runs sharing an output directory reserve up to CNY 2 at the
[peak rate used in the experiment](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/).
Check the rates before rerunning. A reserved request with unknown server usage is never
retried automatically. Retain the original text for sections at risk of split sentences,
orphaned figures, or mixed modes. Passing the structural checks alone cannot establish
that a procedure is semantically complete.

<a id="在本机查看双语手册的图文命中"></a>

### Inspect bilingual text and image matches locally

Without `--db`, the search page and query CLI open
`knowledge-base/local/handbooks-fresh/HP50g-fresh.sqlite`. The assistant selects its
original database independently. Keep the databases, original PDFs, model, and Python
environment local. Start the tools with Node.js supporting native TypeScript and built-in
SQLite. Node.js 26.13.1 was verified.

If you already have the original database, run the following commands from the repository
root. That edition stores Chinese and English search indexes separately from the source
English text. Original page images preserve tables, key legends, and mathematical
formulas. The PDF text layer can be copied. Consult the page image for special glyphs
and two-dimensional layout. The CLI prints English titles and previews by default and
Chinese ones for queries containing Han characters. Use `--full` for both languages,
complete text and image paths. With `--json`, `original` holds the source passage, while
`bodyZh` and `bodyEn` hold search descriptions. IDs are local to each database edition.
The second query below searches for “unit conversion” in Chinese.

```sh
kb=tools/ai-assistant/knowledge-base
db="$kb/local/handbooks-original/HP50g-original.sqlite"
node "$kb/query.mjs" "random matrix" --db "$db" --mode text
node "$kb/query.mjs" "单位换算" --db "$db" --mode text --full
node "$kb/serve.mjs" --db "$db"
```

Omit `--db` to use the older bilingual summary database.

```sh
node tools/ai-assistant/knowledge-base/serve.mjs
```

Open the [local search page](http://127.0.0.1:5077/?mode=text) for keyword search without
a model. The service listens on loopback only. Change the port with `--port` and select the
database at launch with `--db`. Stop it with Ctrl+C.

The page opens in English. **Interface** changes the controls, status, and error messages.
**Content** selects English, Chinese, or both for titles, descriptions, and page captions.
Both settings update the current results without resubmitting the query or changing the
original text and images. Click an image to enlarge it, use the left and right arrows to
browse, and press Esc to close. Source-page links open the English PDFs under `reference/`.

Copy the page URL to share a search on the same database. For example,
[an English interface with bilingual results](http://127.0.0.1:5077/?lang=en&body=both&q=random+matrix&mode=text&top=5)
shows five matches. Set `lang=en` or `lang=zh` for the interface and `body=en`, `body=zh`,
or `body=both` for the content. Omit `body` to follow the initial interface language.
Enter a query, command, or block ID in `q`. If omitted, the page starts with “random matrix”
or “随机矩阵” in the chosen interface language. The default `mode` is `hybrid`, with
`text` and `vector` also available. Set `top` from 1 to 50 (default 10).

- **Keyword search** matches commands, IDs, bilingual titles, body text, and captions.
  The Images tab lists figures attached to matching blocks.
- **Vector search** uses local Qwen3-VL-Embedding-2B-8bit. For each language, take the
  higher of the passage similarity and a blend of 40% passage and 60% title similarity.
  Keep the higher-scoring language for each block. Menu paths have passage vectors only.
- **Hybrid search** retains exact command and ID matches. Other entries score the sum of
  `1 / (10 + rank)` from each search. If the model is unavailable, the tool reports the
  fallback and uses keywords. In vector and hybrid modes, the Images tab ranks figures
  by their own embeddings. Crops of command entries are linked only to their blocks and
  remain visible below the text. Nearest-neighbor rank alone cannot establish that a
  command fits a task.

Keyword search needs no Python. Vector search requires Metal support and a local copy
of the model in `~/Models/Qwen3-VL-Embedding-2B-8bit`. Set `MAC50G_EMBED_MODEL` to a
different directory containing the same model and `MAC50G_EMBED_PYTHON` to select the
interpreter. Run these commands from the repository root. The two queries look up
“random matrix” in Chinese and the `PR1` command.

```sh
kb=tools/ai-assistant/knowledge-base
uv venv --python 3.12 "$kb/local/.query-venv"
uv pip install --python "$kb/local/.query-venv/bin/python" mlx-embeddings==0.1.0 mlx-lm==0.32.2 mlx==0.33.0 numpy==2.5.5 mlx-vlm==0.8.6 transformers==5.27.1
node "$kb/query.mjs" "随机矩阵" --top 5 --json
node "$kb/query.mjs" "PR1" --mode text --full
node --test "$kb/query.test.mjs" "$kb/viewer.test.mjs"
```

<a id="从命令行检索应用手册库"></a>

### Search the summary and page databases from the command line

After installing tool dependencies, build the agent from the repository root and use
`search.mjs` to query the chapter summary and optional page databases separately from the
assistant. Results are JSON. Use `--db` to search only the specified file and `--operation`
to give procedural steps more weight in the ranking. The first query asks in Chinese
for the rank of a random 5×5 matrix.

```bash
pnpm --dir tools --filter @mac50g/agent... build
node tools/ai-assistant/knowledge-base/search.mjs --search='计算 5x5 随机矩阵的 rank' --operation
node tools/ai-assistant/knowledge-base/search.mjs --search='RPN' --db tools/ai-assistant/knowledge-base/hp50g.sqlite
```
