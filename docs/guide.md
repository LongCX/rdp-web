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
sudo install -m 644 rdp-web.service /etc/systemd/system/
sudo systemctl enable --now rdp-web
sudo tailscale serve --bg 8080               # puts the page on your tailnet, with HTTPS
```

The last command prints an address like `https://<gateway>.<tailnet>.ts.net`. Open it in Chrome or Edge.

> **Do not use `tailscale funnel`.** It would put the page on the public internet.

To update, install the new `rdp-web-gateway` in the same way and run `sudo systemctl restart rdp-web`.
`rdp-web-gateway --version` prints the version; `journalctl -u rdp-web -f` shows the log.

### How it finds your computers

While somebody has the page open, the gateway looks for Remote Desktop, at ports 3389 and 3390, of

- every address in the networks that it is connected to, such as 192.168.1.1 to 192.168.1.254, and
- every computer of your tailnet that is online.

A computer that you switch on shows up within a minute. One that is switched off stays in the list for a day, as "No
answer". The name comes from Tailscale, from your router, from the computer itself or from its certificate; if none of them
knows one, you see the address.

If one is missing, open **Is a computer missing?** below the list. It tells which networks the gateway has searched, and
which computers it sees on Tailscale.

A computer in another network, such as the Wi-Fi of a second router, is only found over Tailscale or if you name that
network [below](#configuration). If your tailnet has access rules of its own, they have to let the gateway reach ports
3389 and 3390, because otherwise it does not even see the computer. This goes into `grants` on the page
[Access controls](https://console.tailscale.com/admin/acls), with the Tailscale addresses of both:

```json
{ "src": ["<gateway>"], "dst": ["<computer>"], "ip": ["tcp:3389-3390"] }
```

### Configuration

Nothing has to be configured. To change something, write it into `/etc/rdp-web.toml` and run
`sudo systemctl restart rdp-web`:

| Key | Meaning |
|---|---|
| `networks` | Where to look instead of the gateway's own networks, for example `["192.168.1.0/24", "10.0.5.0/24"]`. `[]` leaves only Tailscale. |
| `ports` | Where Remote Desktop listens on your computers. Default: `[3389, 3390]`, the usual port and that of macrdp on a Mac. |
| `listen` | Where the page is served. Default: `"127.0.0.1:8080"`, so that `tailscale serve` can add HTTPS. |
| `udp` | Address of the UDP path. Default: this machine's Tailscale address, port 8443. |
| `hostnames` | Other names that you open the page under, if you put a web server of your own in front of it. |

> **On a rented server, set `networks = []`.** The computers around it are not yours.

Versions up to 1.0.0 needed a `[[machine]]` block for each computer. These no longer do anything, and you can delete them.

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

**macOS** has no Remote Desktop of its own. [macrdp](https://github.com/clintcan/macrdp) adds it to Macs with Apple
silicon and macOS 14 or later. It is open source, but young and the work of one person, so use it only in your own
network and on your tailnet.

```sh
brew tap clintcan/tap
brew trust clintcan/tap
brew install --cask macrdp
```

Open **macrdpController**, click **Start Server** and follow its guide, which asks for two permissions: Screen Recording
and Accessibility. Then change this in its settings, and click **Apply**:

| Section | Setting | What for |
|---|---|---|
| Connection | **Allow connections from the network** | Without it, only the Mac itself can connect. |
| Display | **Headless virtual display** | The desktop gets the size of your window or phone. |
| Display | **Make the remote display the main one while connected** | Your windows, the Dock and the menu bar come along, and go back afterwards. |
| Media | **Adaptive bitrate** | Less data when the network is poor, instead of a picture that lags behind. |
| Advanced | **Remap Ctrl → Cmd** | Ctrl+C, Ctrl+V and the like work as elsewhere. |

The Mac is then in the list. Sign in with the short name of your Mac account, which is that of your home folder, and its
password. The Windows key is Cmd, and Alt is Option.

- After the Mac was restarted, somebody has to sign in at the Mac itself before you can connect.
- A Mac that sleeps does not answer.
- After five wrong passwords macrdp refuses you for 30 seconds, and for longer with each further one.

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

- **The desktop** takes the shape of your phone and turns with it; sideways, programs have more room. A server that shares a
  screen of a fixed size keeps that size: then pinch and drag.
- **"Sharper picture"** in the tools uses every pixel of the phone. It is 2 to 3 times as much to compress and to send, and
  text gets tiny on servers that do not enlarge it to match, such as xrdp. Phones with fewer pixels, such as the iPhone 11,
  have no such button: their picture is that sharp already.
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
- The gateway connects only to Remote Desktop, only in its own networks and on your tailnet, and only for its own page.
- RDP is encrypted from the browser to the computer, so the gateway cannot read what it passes on.
- The page itself comes from the gateway, though. **Whoever controls the gateway could change the page and steal
  passwords.** Run it on a machine you trust.
- Every device on your tailnet can open the page unless your ACLs say otherwise. It shows the computers that were found
  and the names of those that the gateway sees on Tailscale. Signing in still needs an account.

## When something does not work

| You see | Try |
|---|---|
| A computer is not in the list | Open **Is a computer missing?** below the list, and see [how computers are found](#how-it-finds-your-computers). Is it on and awake, and does it allow Remote Desktop? |
| Only the address of a computer is shown | Give it a name in your router, or put it on your tailnet |
| "No answer" next to a computer | Is it on, awake and connected to the network? |
| Alt+Tab acts on this computer | Go full screen, and allow the page to keep shortcuts (icon next to the address) |
| `TCP` in the menu | See [Poor networks](#poor-networks) |
| No sound from xrdp | Install the module named [above](#prepare-your-computers) |
| Folders arrive without their structure | A limit of lamco 1.4.6: zip them first |
| The picture is torn into slanted lines, in a window on a computer | A fault of lamco 1.4.6 on some graphics cards: use full screen, or make the window wider or narrower |
| Accented letters or emoji missing with xrdp 0.9 | A limit of that version |

For anything else, [open an issue](https://github.com/LongCX/rdp-web/issues) with the output of
`journalctl -u rdp-web -n 50`.
