# User guide

[Tiếng Việt](vi/guide.md) · [Back to the README](../README.md)

- [Install the gateway](#install-the-gateway)
- [Prepare your computers](#prepare-your-computers)
- [Use it](#use-it)
- [On a phone](#on-a-phone)
- [Poor networks](#poor-networks)
- [Security](#security)
- [When something does not work](#when-something-does-not-work)

## Install the gateway

You need one Linux machine that stays on (a mini PC, a NAS, a Raspberry Pi) and is part of your
[Tailscale](https://tailscale.com) network. It only passes data on, so a small one is enough.

Download the package for it from [Releases](https://github.com/LongCX/rdp-web/releases/latest):
`linux-amd64` for PCs, `linux-arm64` for 64-bit ARM. Then:

```sh
tar -xzf rdp-web-gateway-linux-amd64.tar.gz
sudo install -m 755 rdp-web-gateway /usr/local/bin/
sudo install -m 644 rdp-web.toml /etc/
sudo install -m 644 rdp-web.service /etc/systemd/system/
sudo nano /etc/rdp-web.toml                  # list your computers here
sudo systemctl enable --now rdp-web
sudo tailscale serve --bg 8080               # puts the page on your tailnet, with HTTPS
```

The last command prints an address like `https://<gateway>.<tailnet>.ts.net`. Open it in Chrome or Edge.

> **Do not use `tailscale funnel`.** It would put the page on the public internet.

To update, install the new `rdp-web-gateway` in the same way and run `sudo systemctl restart rdp-web`.
`rdp-web-gateway --version` prints the version; `journalctl -u rdp-web -f` shows the log.

### Configuration

| Key | Meaning |
|---|---|
| `listen` | Where the page is served. Keep it on `127.0.0.1` and let `tailscale serve` add HTTPS. |
| `udp` | Address of the UDP path. Default: this machine's Tailscale address, port 8443. |
| `[[machine]]` | One block for each computer: `name`, `host`, and `port` if it is not 3389. |

## Prepare your computers

**Windows** (Pro, Enterprise or Server; Home cannot be a Remote Desktop host): turn on Remote Desktop in
Settings. Windows sends 30 frames per second by default. For up to 60, set the DWORD `DWMFRAMEINTERVAL` to 15 in
`HKLM\SYSTEM\CurrentControlSet\Control\Terminal Server\WinStations` and restart.

**Linux with X11**: `xrdp`. It opens a desktop of its own. For sound, also install `pulseaudio-module-xrdp` or
`pipewire-module-xrdp`.

**Linux with Wayland**: [lamco-rdp-server](https://github.com/lamco-admin/lamco-rdp-server) shares the desktop that
is open. Check its license: it is not open source, and free only within limits. Its defaults favour saving power
over speed, so put this in `~/.config/lamco-rdp-server/config.toml`:

```toml
[video]
target_fps = 60

[performance.adaptive_fps]
max_fps = 60

[performance.latency]
mode = "interactive"

[egfx]
codec = "avc420"
max_frames_in_flight = 8
```

With these settings, the time from a key press to the next picture fell from 81 to 16 ms and scrolling rose from
26 to 52 fps ([how this was measured](benchmarks.md#lamco-rdp-server)).

**macOS** has no RDP server, so it cannot be controlled yet.

## Use it

**First connection.** The page shows the certificate of the computer and asks whether you trust it. It remembers the
answer and warns you if the certificate changes.

**The bar.** Rest the mouse at the middle of the top edge, or press Ctrl+Alt+Home. It has sound, microphone, number of
screens, full screen and disconnect; the "⋯" menu has the speed, sending files, Ctrl+Alt+Del and a pin.

**Shortcuts.** In full screen, Alt+Tab, the Windows key, Ctrl+W, Ctrl+T, Alt+F4 and F11 go to the other computer.
Chrome and Edge ask once for permission.

| Press | For |
|---|---|
| Ctrl+Alt+End | Ctrl+Alt+Del on the other computer |
| Ctrl+Alt+Home | The bar |
| Ctrl+Alt+Break | Full screen on and off |
| Hold Esc | Leave full screen |

**Clipboard.** Text, formatted text and pictures go both ways once you allow the browser to read the clipboard. Without
that permission, Ctrl+V still works.

**Files.** Drop files or folders on the window, then press Ctrl+V in a folder on the other computer. The other way:
copy them there and click "Save here".

**Several screens.** Tick "Use all screens" before connecting, or switch in the bar at any time. The browser asks to
allow pop-ups once, and each extra screen needs one click to fill it.

**Microphone.** Tick it before connecting or turn it on in the bar. The browser records only while a program on the
other computer listens; a yellow button at the top edge shows it and mutes it.

**Vietnamese and other input methods.** Use the input method on one side only, preferably on the other computer. Unikey on
the computer you sit at also works, except with xrdp 0.9.

**Language.** The page follows the browser. The menu at the top right changes it.

## On a phone

*New, and not yet tried on many phones.* Two buttons in the corner open the tools and the keyboard.

- **Fingers** work like on a touchpad, or directly where you touch. The tools show the gestures for each.
- **Keys** that phones lack stand above the keyboard: Ctrl, Alt, Win, Esc, Tab and the arrows. Tap Ctrl, then type S for
  Ctrl+S. Tap Win twice for the Start menu.
- **"⋯"** replaces the keyboard with common shortcuts, Home, End, Del and F1 to F12.
- On an iPhone, use Share → Add to Home Screen to lose Safari's bars.

## Poor networks

The page uses UDP (WebTransport) to the gateway where it can, which copes better with lost packets, and falls back to
TCP. The "⋯" menu shows which one is in use. If a firewall on the gateway blocks UDP:

```sh
sudo ufw allow in on tailscale0 to any port 8443 proto udp
```

`tailscale ping <gateway>` tells whether you reach it directly. If it says `DERP`, the data takes a detour through a
relay, and fixing that helps more than any setting here.

When the connection drops, the page keeps the last picture and reconnects by itself for up to five minutes. It keeps the
password in memory only. A network that goes silent is noticed after about 15 seconds; what you type until then is lost.

## Security

- The page listens on `127.0.0.1`. The UDP port listens on the Tailscale address, and every connection needs a
  ticket that only the page can get, valid once.
- The gateway connects only to the computers in its configuration, and only for its own page.
- RDP is encrypted from the browser to the computer, so the gateway cannot read what it passes on.
- The page itself comes from the gateway, though. **Whoever controls the gateway could change the page and steal
  passwords.** Run it on a machine you trust.
- Every device on your tailnet can open the page unless your ACLs say otherwise. Signing in still needs an account.

## When something does not work

| You see | Try |
|---|---|
| "No answer" next to a computer | Is it on, awake, on Tailscale, and does it allow Remote Desktop? |
| Alt+Tab acts on this computer | Go full screen, and allow the page to keep shortcuts (icon next to the address) |
| `TCP` in the menu | See [Poor networks](#poor-networks) |
| No sound from xrdp | Install the module named [above](#prepare-your-computers) |
| Folders arrive without their structure | A limit of lamco 1.4.6: zip them first |
| Accented letters or emoji missing with xrdp 0.9 | A limit of that version |

For anything else, [open an issue](https://github.com/LongCX/rdp-web/issues) with the output of
`journalctl -u rdp-web -n 50`.
