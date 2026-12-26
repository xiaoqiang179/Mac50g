# Mac50g development log archive

Use entry numbers to trace earlier decisions and evidence. The original entries are in
Chinese. See the [project plan](../PROJECT_PLAN.md) for current work and append new entries
to the [development log](../DEVELOPMENT_LOG.md).

| Entries | Dates in 2026 | Coverage |
| --- | --- | --- |
| [0001–0129](DEVELOPMENT_LOG_0001-0129.md) | Jul 18–30 | Early CPU experiments, the full Emu48 port, display, keyboard, storage, and printer |
| [0130–0212](DEVELOPMENT_LOG_0130-0212.md) | Aug 15 – Nov 8 | 50g serial printing, v3 snapshots, RTC, shortcuts, display recognition, MCP, and the RPL stack |
| [0213–0418](DEVELOPMENT_LOG_0213-0418.md) | Dec 10–21 | Assistant authorization and evaluation, manual retrieval, workspace, localization, model scope, and 48GX support |
| [0419–0431](DEVELOPMENT_LOG_0419-0431.md) | Dec 21–22 | Assistant design decisions, calculator documents, knowledge chunking review, and documentation split |
| [0432–0601](DEVELOPMENT_LOG_0432-0601.md) | Dec 22–26 | Assistant architecture, packaging, manual evidence, sequence execution, debugging, and approval modes |

Entries 0298–0305 cover the Vercel AI SDK, Zod, and tool separation. Entries from 0306
cover authorization, verification, planning, tutoring, and trials. The original log includes
two entries numbered 0172, one for SYSTEM font extraction and one for deterministic glyph
matching. Both retain their original number and order. Consult the corresponding Git
revision for paths and commands used before archival.

Earlier screenshots show the [default interface](images/default_skin.jpg),
[three-pane workspace](images/mac50g-ai-assistant.jpg), and
[Calypso skin](images/calypso2k-de-50g-skin.jpg).

## Earlier drafts

See the [evaluation baselines](../../tools/evals/BASELINES.md) for assistant trials and
knowledge-base experiments. Earlier plans, demos, and raw experiment records referenced
in the logs are available at revision `b126f32`. From the repository root, list the files
and inspect a specific revision by name.

```sh
git ls-tree --name-only b126f32:docs/archive/
git show b126f32:docs/archive/AI_AGENT_ROADMAP.md
```
