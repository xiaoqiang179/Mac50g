# mac50g-agent

The [interactive loop](src/interaction/run.ts) lets the model choose an
action, observe the result, ask for clarification or answer. The local host
authorizes input and verifies real device receipts. The HP 50g ROM performs
the calculation. Supported providers include DeepSeek, OpenAI and Claude.

## Build and test

Run these commands from the repository root.

```bash
cd tools
pnpm install
pnpm build      # Build shared, mac50g-mcp, mac50g-agent and the mac50g-web frontend
pnpm test
```

The [AI Assistant](../../ai-assistant/README.md) chat interface uses
[ai-elements-vue](https://www.ai-elements-vue.com), Vue 3, Vite, and Tailwind.
`pnpm build` writes the frontend to `ai-assistant/web/dist/` for the agent's web server.

## Start the assistant

Mac50g starts the local web server automatically when you open the built-in assistant.
To debug the frontend in a browser, start in the repository root.

```bash
cd tools
pnpm build
node packages/mac50g-agent/dist/src/index.js --web
```

Open the `MAC50G_AGENT_URL` printed in the terminal. It defaults to `http://127.0.0.1:8080`.
Only calculator tasks are available. Reading or controlling the calculator requires the
[Mac50g control service](../mac50g-mcp/README.md) and an HP 50g session.

The native app and standalone launcher both use the
[interactive execution path](../../../docs/AI_AGENT_ARCHITECTURE.md#interactive-implementation).
The earlier sequence planner is retained for isolated comparison fixtures.
The HTTP client cannot choose an executor or supply a checkpoint.

1. Select the provider, endpoint, protocol and model. Type an ID if necessary.
   Refresh the catalog to obtain reported capabilities. Only a user-initiated
   probe may test an unknown configuration through inference.
2. Submit a goal. The model can use `read_calculator`, `operate_calculator`,
   `read_task_history`, `search_manual`, `update_progress` and `ask_user`.
   A native private calculator adds exploration and return tools.
3. Review task scope and any separate effects. Each new batch must match a
   fresh device observation. User control and budget renewal take place
   outside pending writes. For takeover and undo see the
   [assistant guide](../../ai-assistant/README.md#using-the-assistant).
4. Inspect actual receipts. A private attempt cannot deliver results, print on
   real paper or restore an old foreground snapshot.

Run the isolated recovery and automatic-approval scenarios from the repository
root with the local 2.15 ROM. They use an offline provider, a temporary host and
independent RPL, LCD, contact and paper checks. Avoid concurrent SwiftPM tests
in the same build directory.

```bash
pnpm --dir tools eval:prepare
node --test --test-concurrency=1 tools/evals/sequence/interaction-*.smoke.mjs
```

Set `MAC50G_WEB_DIST` to override the default frontend directory.
Use `--max-iterations` and `--timeout-ms` to select starting task allowances.
The defaults are 64 model calls and 180 seconds. The user can renew the
allowance within host safety bounds. The native document archive is stored
under `~/Library/Application Support/com.sunyongqiang.Mac50g/ai-assistant/history/`.
The standalone page retains its chat in memory.

## Conversation logs

The web server writes one JSONL file per turn. The default directory is
`~/Library/Application Support/com.sunyongqiang.Mac50g/ai-assistant/conversations/`.
Set `MAC50G_AGENT_LOG_DIR` to override it. Filenames sort by UTC timestamp. Each record has
an `at` field and a `type` field.

- Locate the turn with `run_start`. Compare `model_response`, `sequence_stage`, and
  `confirmation_result` to review the proposal and decision. The `reason` values `user`
  and `automatic` indicate manual and automatic approval, respectively.
- Inspect `mcp_call`, `device_step`, and `tool_result` for actual device operations.
- In `run_end`, check `result.answerDelivered` for a normal model answer and
  `result.status` for the device or stop status. Older traces may include
  itemized assessments instead of the delivery flag.

Choose **View → Agent Debugger** in Mac50g to inspect current and past runs. The debugger
is read-only and never replays keys. Logs filter out credentials, lock tokens, and private
reasoning text. They may still contain user input and calculator data. Use the redacted
export when sharing records.

To find the newest filename in the default directory, run the following command.

```bash
ls -t ~/Library/Application\ Support/com.sunyongqiang.Mac50g/ai-assistant/conversations/ | head -1
```

## HP 50g manual retrieval

The model can call `search_manual` before selecting a calculator, while
operating it or after an error. The opening request carries no automatically
retrieved passages. Each result includes the relevant original text and
available figures from the local
[original manual database](../../ai-assistant/README.md#how-the-assistant-retrieves-original-passages).
The tool log records the selected pages. Search prefers local embeddings and
falls back to keywords within the same database. If the database is missing, the assistant
records the reason and continues with the calculation. Use the
[standalone CLI](../../ai-assistant/README.md#search-the-summary-and-page-databases-from-the-command-line)
to query the chapter summaries and optional page database separately.
