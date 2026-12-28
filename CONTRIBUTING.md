# Contributing

Bug reports are the most useful contribution right now, above all from **real Windows PCs, real GPUs and real phones**.
Please include the versions of the browser, the gateway (`rdp-web-gateway --version`) and the remote system, and the
numbers in the "⋯" menu if it is about speed.

For code:

1. [docs/development.md](docs/development.md) explains the structure, how to build and how to test.
2. For anything larger than a fix, open an issue first.
3. Run `npm run check`, `npm test` and, in `gateway/`, `cargo fmt`, `cargo clippy` and `cargo test`.
4. A change that should make something faster needs numbers from `bench/run.sh`, before and after.
5. Code and comments are in English. New texts of the page go into `src/i18n/en.ts` and `vi.ts`.

Contributions are licensed under the [Apache License 2.0](LICENSE).
