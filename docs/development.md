# Development

[Tiếng Việt](vi/development.md) · [Back to the README](../README.md)

## How it works

```
Browser                                              Gateway (Linux)          Computer
┌──────────────────────────────────────────┐        ┌────────────────┐       ┌────────────┐
│ page          src/session, src/phone     │        │ serves the page│       │            │
│ render worker src/worker                 │  UDP   │ checks the     │  TCP  │ RDP server │
│   H.264: WebCodecs → canvas              │ ─────► │ caller, moves  │ ────► │            │
│   FreeRDP: WebAssembly, own thread       │ or TCP │ bytes          │       │            │
└──────────────────────────────────────────┘        └────────────────┘       └────────────┘
        └──────────────── RDP, encrypted all the way (TLS) ────────────────────────┘
```

A browser cannot open the TCP connections that RDP needs, so a gateway passes the bytes on. It does not decode or
decrypt anything. All of RDP runs in the browser: [FreeRDP](https://www.freerdp.com), unmodified and compiled to
WebAssembly, does the protocol, and this project replaces everything around it.

What makes it fast:

- **Pictures skip the core.** H.264 goes to the browser's own decoder, and each decoded picture is drawn once, straight
  to the canvas, without a copy through WebAssembly memory.
- **Nothing waits for the page.** Drawing happens in a worker with an offscreen canvas. The protocol runs on a thread of
  its own, with the network in shared memory, so FreeRDP's calls do not have to go to another thread and back.
- **Frames stay whole.** The operations of one RDP frame are applied together, once its video is decoded.
- **Servers are answered early.** A frame is acknowledged on arrival while at most one other is still being decoded.
- **Losses hurt less.** WebTransport with a congestion control that does not take every lost packet for a full network,
  and that begins with 64 kB on the way, so that the first picture is there two round trips earlier.
- **A failed decoder comes back.** The page asks for a new whole picture instead of waiting for one: servers that send
  none by themselves use less data.

## Where things are

| Folder | Language | Contents |
|---|---|---|
| `src/page` | TypeScript | Choosing a computer, signing in |
| `src/session` | TypeScript | A session: reconnecting, keys and mouse, bar, screens, clipboard, files, sound |
| `src/phone` | TypeScript | Gestures, extra keys, zooming |
| `src/worker` | TypeScript | Network, H.264, drawing, clipboard formats, file contents |
| `src/i18n` | TypeScript | All texts, in English and Vietnamese |
| `core` | C | Thin client on the FreeRDP libraries |
| `gateway` | Rust | Web server, finding computers, access checks, WebTransport and WebSocket bridge |
| `test`, `bench` | JavaScript, Python, C | Tests and measurements |

## Build

You need Node 22, Rust, gcc, gcc-aarch64-linux-gnu, cmake, ninja,
[emsdk](https://github.com/emscripten-core/emsdk) 7.0.5 and the source of
[FreeRDP 3.35.0](https://pub.freerdp.com/releases/). `.github/workflows/ci.yml` has the exact steps.

```sh
export WASM=$HOME/wasm                       # where the compiled libraries go
core/build-deps.sh && core/build-freerdp.sh <FreeRDP 3.35.0 folder> && core/build-client.sh
rustup target add x86_64-unknown-linux-musl aarch64-unknown-linux-musl
./build.sh                                   # packages in release/
```

To work on the page, run a gateway on port 8080 and `npm run dev`.

## Test

| Command | Checks |
|---|---|
| `npm run check`, `npm test` | Types, formatting, unit tests |
| `cargo test` in `gateway/` | The gateway |
| `node test/render.mjs`, `node test/yuv444.mjs` | Drawing, pixel by pixel, in Chromium (needs Playwright) |
| `test/xrdp.sh [screens\|udp\|page\|phone]` | Whole sessions against a real xrdp |
| `test/package.sh <package>` | That a package starts and serves the page |

`test/xrdp.sh` creates and deletes a local user and needs root: **run it in a throwaway container only.**

For comparisons, add these to the address of the page: `?noudp`, `?noh264`, `?avc444=gpu` or `?avc444=cpu`, `?phone`
(the phone's controls on a computer), and `?pace` (asks the server not to wait for acknowledgements, see
`src/worker/pace.ts`; not with lamco).

## Add a language

Copy `src/i18n/vi.ts`, translate the values, and add the language to `src/i18n/index.ts`. TypeScript reports missing texts.

## Release

Change `version` in `gateway/Cargo.toml`, run `cargo check` in `gateway/` to update `Cargo.lock`, and merge to `main`. CI
tests, tags `v<version>` and publishes the packages. Without a new version it only tests.
