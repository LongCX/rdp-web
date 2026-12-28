# Benchmarks

[Tiếng Việt](vi/benchmarks.md) · [Back to the README](../README.md)

All numbers come from one tool in this repository, `bench/run.sh`. It treats every client as a black box: it presses a key,
watches one pixel on the client's display 1000 times a second, and notes when it changes. Frames per second are counted the
same way, from pictures that really appeared.

**In short:** on this test machine rdp-web scrolls as smoothly as the native FreeRDP client. A key press takes about 6 to
21 ms longer, and it uses about twice the CPU.

## Same machine, no network delay

Median of the key latency, and frames per second. 1280 × 720: middle of 3 runs; 1920 × 1080: mean of 2 runs.

| 1280 × 720 | rdp-web | FreeRDP, native | freerdp-web |
|---|---:|---:|---:|
| Key press, still screen | 39 ms | 33 ms | 82 ms |
| Key press while scrolling | 58 ms | 47 ms | 163 ms |
| Scrolling code | 52 fps | 54 fps | 20 fps |
| Full-screen video | 21 fps | 23 fps | 7 fps |
| CPU while scrolling (100% = one core) | 65% | 31% | 142% |

| 1920 × 1080 | rdp-web | FreeRDP, native | freerdp-web |
|---|---:|---:|---:|
| Key press, still screen | 76 ms | 70 ms | 136 ms |
| Key press while scrolling | 101 ms | 80 ms | 676 ms |
| Scrolling code | 30 fps | 31 fps | 10 fps |
| Full-screen video | 16 fps | 16 fps | 14 fps |

## Over a network

A program between client and gateway adds delay, loss and a limit on speed. Each cell: rdp-web / native, one run each, so
differences below about 10% mean nothing.

| Like | Each way | Lost | Limit | Key press, still screen | Scrolling | Video |
|---|---:|---:|---:|---:|---:|---:|
| Good Wi-Fi | 2 ms | 0 | 200 Mbps | 43 / 43 ms | 48 / 56 fps | 21 / 23 fps |
| Fibre, another place | 10 ms | 0 | 100 Mbps | 69 / 55 ms | 34 / 31 fps | 22 / 21 fps |
| Weak Wi-Fi | 5 ms | 1% | 30 Mbps | 67 / 64 ms | 33 / 29 fps | 15 / 15 fps |
| 5G | 15 ms | 0 | 100 Mbps | 81 / 71 ms | 28 / 27 fps | 22 / 20 fps |
| Good 4G | 25 ms | 0 | 30 Mbps | 108 / 94 ms | 23 / 23 fps | 17 / 16 fps |
| Weak 4G | 45 ms | 1% | 5 Mbps | 175 / 224 ms | 15 / 14 fps | 2 / 2 fps |
| Through a far relay | 90 ms | 0 | 10 Mbps | 256 / 244 ms | 15 / 15 fps | 4 / 5 fps |

Writing and scrolling need little: about 0.25 Mbps while typing on a still screen and 1.2 to 1.9 Mbps while scrolling. This
video, made to be hard to compress, took all it could get, up to 42 Mbps.

## lamco-rdp-server

Its defaults cost more than any client can win back. Version 1.4.6 on Sway, 1280 × 720, two runs each, with rdp-web's own counters
(from the key press to the next frame painted):

| Settings | Key press to next frame | Scrolling |
|---|---:|---:|
| Defaults (30 fps, `balanced`) | 81, 84 ms | 26, 26 fps |
| 60 fps, `balanced` | 219, 216 ms | 52, 51 fps |
| **60 fps, `interactive`** | **16, 17 ms** | **52, 52 fps** |

## How it was measured

- **Machine:** a cloud virtual machine with 4 cores of an Intel Xeon at 2.1 GHz and **no GPU**. Server, client and browser
  shared it, so absolute numbers are worse than on a real PC. Compare the columns, not the numbers with your own screen.
- **Server:** FreeRDP 3.35.0's shadow server, H.264 (AVC420), at most 60 fps, the same for every client.
- **rdp-web:** this repository at version 1.0.0, in Chromium 159, through its gateway.
- **FreeRDP, native:** `xfreerdp` 3.35.0. Microsoft's own client was **not** measured.
- **freerdp-web:** [congzhangzh/freerdp-web](https://github.com/congzhangzh/freerdp-web) at `8d280d7` (25 December 2026), another browser
  client built on FreeRDP, in the same Chromium through a plain WebSocket bridge. It has features that rdp-web lacks, and
  it may do much better with a GPU.
- **Scenes:** a still desktop, a page of code that scrolls every frame, and full-screen moving noise ("video").
- **Date:** 28 December 2026.

What these numbers do not show: real Windows hosts, real GPUs, real phones, and how it feels over hours of work.

## Measure it yourself

`bench/run.sh` explains its requirements at the top. For example:

```sh
FREERDP=<FreeRDP build with shadow server and xfreerdp> bench/run.sh rdp-web
FREERDP=... bench/run.sh native
FREERDP=... NET="25 0 30 5" bench/run.sh rdp-web        # 25 ms each way, no loss, 30 Mbit/s, 5 ms jitter
```

Results from other machines are very welcome in an [issue](https://github.com/LongCX/rdp-web/issues).
