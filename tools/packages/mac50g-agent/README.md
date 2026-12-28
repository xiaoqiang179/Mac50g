# mac50g-agent

The model proposes an HP 50g sequence. Mac50g checks the entire proposal locally before
approval. After manual or automatic approval, the assistant drives the emulated HP 50g ROM
through `mac50g-mcp` and reads back the stack, display, and paper roll after each step.
Supported providers include DeepSeek, OpenAI, and Claude.

The [model instructions](../../../docs/AI_AGENT_ARCHITECTURE.md#model-instructions-and-reply-language)
are in English. The interface language sets the default for answers and clarification
questions. Users can request a different reply language in their message.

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

The server uses the sequence executor exclusively. If you previously set
`MAC50G_AGENT_EXECUTOR=legacy`, run `unset MAC50G_AGENT_EXECUTOR` before startup.
The old key tool's `--settle-ms` option has been removed. The executor waits for the device to become idle and checks
consecutive readings for stability.

1. In Settings, select a provider, enter the API key, and optionally set the base URL.
   Refresh the model list and choose a model that supports reasoning and tool calls.
   Every request enables reasoning. Sending LCD screenshots also requires image input.
2. Enter a task. The model can ask for missing parameters, inspect the calculator with
   `read_calculator`, or propose steps with `execute_sequence`. In **Ask each time** mode
   (the default), check the operations, result levels, objects to print, and copy counts,
   then click **Run once**. Select **Auto-run** beside the message field to approve
   sequences automatically for this chat, including any necessary power-on, random
   generation, printing, and follow-up steps. Reloading or opening a new page restores the
   default. You can stop a run in either mode. Clearing the stack always requires separate
   confirmation.
3. Expand **Calculator sequence** to see the full stack after each step, the final display,
   and the new paper output. The model can answer directly in natural language before
   or after a tool call. Mac50g displays the local measurements separately.
   A verified operation does not establish that the answer covers the whole request.
   Check the model's interpretation against the evidence. If an
   operation is missing, the model can propose one additional sequence, subject to its own
   approval under the mode selected when you sent the request. If only an explanation is
   missing, it uses the existing receipts.
4. In the same chat, use `/recap` to review the last operation or `/resume` to request
   continuation. Resuming requires a checkpoint on the server and approved steps. Earlier
   chat messages and logs cannot grant new permissions.

Set `MAC50G_WEB_DIST` to override the default frontend directory, `ai-assistant/web/dist`.

The launcher accepts only web server options. Run it with `--help` to list them.
Configure the model and submit requests in the chat interface. A task defaults to a maximum
of 64 model calls and 180 seconds. Use `--max-iterations N` to lower the call limit or
`--timeout-ms N` to set the timeout in milliseconds for the whole task.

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
