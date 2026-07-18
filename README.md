# HP48Emu

HP48Emu is a native macOS AppKit emulator project for the HP 48/49/50
calculator family. The implementation is being developed in stages, starting
with the HP 50g-compatible Emu48+ execution model.

The application is intentionally AppKit-only. SwiftUI is not part of the UI
architecture.

## Development

- Project plan: [`docs/PROJECT_PLAN.md`](docs/PROJECT_PLAN.md)
- Mandatory modification log: [`docs/DEVELOPMENT_LOG.md`](docs/DEVELOPMENT_LOG.md)
- Build and launch: `./script/build_and_run.sh`
- Run tests: `swift test`

The Emu48 source and ROM files under `emu48/` are reference inputs. They are
not built directly by the initial macOS targets.
