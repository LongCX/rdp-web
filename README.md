<div align="center">

# rdp-web

**Your computers, in a browser tab. Nearly as fast as a native client.**

Open source Remote Desktop for your own Windows and Linux machines: nothing to install where you sit,
no ports to open, and no picture that lags behind your typing.

[![CI](https://github.com/LongCX/rdp-web/actions/workflows/ci.yml/badge.svg)](https://github.com/LongCX/rdp-web/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/LongCX/rdp-web)](https://github.com/LongCX/rdp-web/releases/latest)
[![License](https://img.shields.io/github/license/LongCX/rdp-web)](LICENSE)

**English** · [Tiếng Việt](README.vi.md)

[![rdp-web in use: signing in, scrolling code, the bar, and the same desktop on a phone](docs/media/demo.en.gif)](docs/media/demo.en.mp4)

</div>

## Why rdp-web

- **It keeps up with native.** On the same test machine, code scrolls at 52 frames per second in rdp-web and 54 in the native FreeRDP client, and a key
  press takes 39 ms instead of 33. [See the numbers](#speed).
- **It feels like the computer in front of you.** Alt+Tab, the Windows key and Ctrl+W reach the other computer. Clipboard,
  files, sound, microphone and several screens work in both directions.
- **It stays private.** Your computers are reachable only inside your own [Tailscale](https://tailscale.com) network. RDP is
  encrypted from the browser to the computer; the gateway only passes bytes on.
- **It is one small program.** A single 14 MB program on any Linux machine serves the page and connects all your computers. No
  database, no containers, no agents on your computers.

## What it does well

| | |
|---|---|
| **Smooth, sharp picture** | H.264 through the browser's own decoder, up to 60 fps, full colour (4:4:4) for crisp coloured text |
| **Typing and input methods** | Every shortcut in full screen; accented letters from input methods here or there |
| **Clipboard and files** | Text, formatted text and pictures by copy and paste; files and folders by drag and drop |
| **Sound and microphone** | Opus sound, and a microphone that records only while something listens |
| **Several screens** | One browser window on each of your screens; add or remove them during the session |
| **Bad networks** | UDP that shrugs off lost packets, and automatic reconnecting without asking for the password |
| **Phones** *(new)* | Touchpad gestures, and Ctrl, Alt, Win, Esc and F-keys above the keyboard |

## Speed

The time from a key press to the changed pixel, and the frames that really appear, measured from outside on the same server:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/speed.en-dark.svg">
  <img src="docs/media/speed.en-light.svg" alt="Scrolling code: rdp-web 52, native FreeRDP 54, freerdp-web 20 frames per second. Key press on a still screen: 39, 33, 82 ms. Key press while scrolling: 58, 47, 163 ms.">
</picture>

1280 × 720, on a virtual machine without a GPU that also ran the server, so a real PC should do better. The price of the browser:
about twice the CPU of the native client. Microsoft's client has not been measured.

More sizes and networks, the method and its limits: **[docs/benchmarks.md](docs/benchmarks.md)**. The measuring program is
in the repository, so you can check.

## Get started

You need a Linux machine that stays on, [Tailscale](https://tailscale.com) on it and on the computer you sit at, and
Chrome or Edge.

1. Download the package from [Releases](https://github.com/LongCX/rdp-web/releases/latest) (`linux-amd64` or
   `linux-arm64`) and install it:

   ```sh
   tar -xzf rdp-web-gateway-linux-amd64.tar.gz
   sudo install -m 755 rdp-web-gateway /usr/local/bin/
   sudo install -m 644 rdp-web.toml /etc/
   sudo install -m 644 rdp-web.service /etc/systemd/system/
   ```

2. List your computers in `/etc/rdp-web.toml`:

   ```toml
   [[machine]]
   name = "Workstation"
   host = "workstation"        # its name on your tailnet
   ```

3. Start it, and put the page on your tailnet:

   ```sh
   sudo systemctl enable --now rdp-web
   sudo tailscale serve --bg 8080
   ```

Open the address it prints. The **[user guide](docs/guide.md)** covers preparing Windows and Linux computers, shortcuts,
phones and security.

## What to expect

This is a young project. Here is what has been tried so far:

| | |
|---|---|
| Works, tested in full sessions | xrdp 0.9 (X11), lamco-rdp-server 1.4.6 (Wayland) from Chromium; the main functions in WebKitGTK |
| Should work, **not verified yet** | Real Windows hosts, GNOME's and KDE's own RDP servers, real iPhones and Android phones, Firefox, ARM gateways |
| Not possible yet | Controlling a Mac (no RDP server), printers and USB devices |

If you try one of the unverified ones, [please tell how it went](https://github.com/LongCX/rdp-web/issues).

**Choose something else** if you play games or edit video remotely ([Moonlight](https://moonlight-stream.org) streams the whole
screen as video), or if you need SSH, VNC and access for a whole company in one place
([Apache Guacamole](https://guacamole.apache.org)).

## Documentation

- [User guide](docs/guide.md)
- [Benchmarks](docs/benchmarks.md)
- [Development: how it works, building, testing](docs/development.md)
- [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

## Support the project

rdp-web is free, and every feature stays in the open version. If it saves you time, you can help in two ways:

- **[Sponsor it](https://github.com/sponsors/LongCX).** The money goes into hardware to test on: a Windows PC with a GPU, an iPhone
  and an Android phone, the devices this project knows least about.
- **Tell how it runs on your devices.** [Reports](https://github.com/LongCX/rdp-web/issues) from real Windows PCs and phones are
  worth as much as money right now, and so is a star.

Sponsoring is a gift. It buys neither support nor a say in what comes next.

## Thanks

rdp-web stands on [FreeRDP](https://www.freerdp.com), which does all of the RDP protocol here. It also contains OpenSSL, Opus, zlib
and the typeface Be Vietnam Pro.

Licensed under the [Apache License 2.0](LICENSE). Windows and Remote Desktop are trademarks of Microsoft; this project is not
affiliated with Microsoft, Tailscale or FreeRDP.
