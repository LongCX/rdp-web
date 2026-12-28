# Hướng dẫn sử dụng

[English](../guide.md) · [Về README](../../README.vi.md)

- [Cài gateway](#cài-gateway)
- [Chuẩn bị các máy cần điều khiển](#chuẩn-bị-các-máy-cần-điều-khiển)
- [Sử dụng](#sử-dụng)
- [Trên điện thoại](#trên-điện-thoại)
- [Mạng kém](#mạng-kém)
- [Bảo mật](#bảo-mật)
- [Khi có trục trặc](#khi-có-trục-trặc)

## Cài gateway

Gateway là chương trình đứng giữa trình duyệt và các máy của bạn. Nó chỉ chuyển dữ liệu nên máy yếu cũng gánh được: mini PC, NAS hay
Raspberry Pi đều ổn, miễn là chạy Linux, luôn bật và đã vào mạng [Tailscale](https://tailscale.com) của bạn.

Tải gói hợp với máy ở trang [Releases](https://github.com/LongCX/rdp-web/releases/latest): `linux-amd64` cho PC thường, `linux-arm64`
cho máy ARM 64-bit. Rồi chạy:

```sh
tar -xzf rdp-web-gateway-linux-amd64.tar.gz
sudo install -m 755 rdp-web-gateway /usr/local/bin/
sudo install -m 644 rdp-web.toml /etc/
sudo install -m 644 rdp-web.service /etc/systemd/system/
sudo nano /etc/rdp-web.toml                  # khai báo các máy của bạn
sudo systemctl enable --now rdp-web
sudo tailscale serve --bg 8080               # đưa trang ra Tailscale, có HTTPS
```

Lệnh cuối in ra một địa chỉ dạng `https://<gateway>.<tailnet>.ts.net`. Bạn mở nó bằng Chrome hoặc Edge là dùng được.

> **Đừng dùng `tailscale funnel`.** Lệnh đó đưa trang ra Internet công cộng.

Khi có bản mới, bạn cài đè `rdp-web-gateway` theo cách trên rồi chạy `sudo systemctl restart rdp-web`. Muốn biết đang dùng bản nào thì
gõ `rdp-web-gateway --version`, muốn xem nhật ký thì `journalctl -u rdp-web -f`.

### Cấu hình

| Khóa | Ý nghĩa |
|---|---|
| `listen` | Nơi phát trang. Nên giữ ở `127.0.0.1` và để `tailscale serve` thêm HTTPS. |
| `udp` | Địa chỉ của đường UDP. Mặc định: địa chỉ Tailscale của máy này, cổng 8443. |
| `[[machine]]` | Mỗi máy một khối: `name`, `host`, và `port` nếu khác 3389. |

## Chuẩn bị các máy cần điều khiển

**Windows:** cần bản Pro, Enterprise hoặc Server, vì bản Home không cho điều khiển từ xa. Bạn bật Remote Desktop trong Settings. Mặc định
Windows chỉ gửi 30 khung hình mỗi giây. Muốn lên tới 60, đặt giá trị DWORD `DWMFRAMEINTERVAL` = 15 trong
`HKLM\SYSTEM\CurrentControlSet\Control\Terminal Server\WinStations` rồi khởi động lại.

**Linux dùng X11:** cài `xrdp`. Nó mở cho bạn một desktop riêng. Muốn có tiếng thì cài thêm `pulseaudio-module-xrdp` hoặc
`pipewire-module-xrdp`.

**Linux dùng Wayland:** [lamco-rdp-server](https://github.com/lamco-admin/lamco-rdp-server) chia sẻ đúng desktop bạn đang mở. Bạn nhớ đọc
giấy phép của nó: đây không phải mã nguồn mở, và chỉ miễn phí trong một số giới hạn. Mặc định nó ưu tiên tiết kiệm hơn là nhanh, nên
hãy thêm vào `~/.config/lamco-rdp-server/config.toml`:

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

Với cấu hình này, thời gian từ lúc gõ phím tới hình mới giảm từ 81 xuống 16 ms, và cuộn tăng từ 26 lên 52 fps
([cách đo](benchmarks.md#lamco-rdp-server)).

**macOS** không có sẵn máy chủ RDP nên hiện chưa điều khiển được.

## Sử dụng

**Lần đầu kết nối,** trang đưa bạn xem chứng chỉ của máy (như tấm thẻ căn cước của nó) và hỏi bạn có tin không. Câu trả lời được ghi
nhớ, và nếu sau này chứng chỉ đổi thì trang sẽ cảnh báo.

**Thanh công cụ** hiện ra khi bạn để chuột ở giữa mép trên một lát, hoặc bấm Ctrl+Alt+Home. Ở đó có tiếng, micro, số màn hình, toàn màn
hình và ngắt kết nối. Trong menu "⋯" có thông số tốc độ, gửi tệp, Ctrl+Alt+Del và ghim thanh.

**Phím tắt:** khi toàn màn hình, Alt+Tab, phím Windows, Ctrl+W, Ctrl+T, Alt+F4 và F11 đều đi sang máy kia. Chrome và Edge sẽ xin phép bạn
một lần.

| Bấm | Để |
|---|---|
| Ctrl+Alt+End | Gửi Ctrl+Alt+Del sang máy kia |
| Ctrl+Alt+Home | Hiện thanh công cụ |
| Ctrl+Alt+Break | Bật, tắt toàn màn hình |
| Giữ Esc | Thoát toàn màn hình |

**Chép dán:** chữ, chữ có định dạng và ảnh chép được cả hai chiều, sau khi bạn cho trình duyệt đọc clipboard. Nếu không cho, Ctrl+V vẫn
dùng được.

**Gửi tệp:** thả tệp hoặc thư mục vào cửa sổ, rồi sang một thư mục trên máy kia bấm Ctrl+V. Muốn lấy về thì sao chép ở máy kia, rồi bấm
"Lưu về máy này".

**Nhiều màn hình:** đánh dấu "Dùng tất cả màn hình" trước khi kết nối, hoặc đổi trên thanh công cụ lúc nào cũng được. Trình duyệt xin phép
mở cửa sổ bật lên một lần, và mỗi màn hình phụ cần bạn bấm một cái để phủ kín.

**Micro:** đánh dấu trước khi kết nối hoặc bật trên thanh công cụ. Trình duyệt chỉ thu khi bên kia có chương trình đang nghe. Lúc đó mép
trên có một nút vàng để bạn biết và tắt micro.

**Gõ tiếng Việt:** bạn chỉ bật bộ gõ ở một bên thôi, tốt nhất là ở máy kia. Unikey ở máy đang ngồi cũng dùng được, trừ khi máy kia chạy
xrdp 0.9.

**Ngôn ngữ:** trang hiện theo ngôn ngữ của trình duyệt. Muốn đổi thì dùng menu ở góc trên bên phải.

## Trên điện thoại

*Phần này mới làm, chưa thử trên nhiều máy.* Hai nút ở góc màn hình mở bảng công cụ và bàn phím.

Ngón tay của bạn làm việc như trên bàn di chuột, hoặc chạm thẳng vào chỗ cần bấm. Bảng công cụ có hướng dẫn cho từng kiểu.

Những phím điện thoại không có thì nằm ngay trên bàn phím: Ctrl, Alt, Win, Esc, Tab và mũi tên. Chạm Ctrl rồi gõ S là thành Ctrl+S, chạm
Win hai lần là mở menu Start. Nút **"⋯"** đổi bàn phím sang các phím tắt hay dùng, Home, End, Del và F1 đến F12.

Trên iPhone, bạn chọn Chia sẻ → Thêm vào MH chính để giấu các thanh của Safari đi.

## Mạng kém

Khi được, trang nối tới gateway bằng UDP (qua WebTransport) vì UDP chịu mất gói tốt hơn. Không được thì nó tự quay về TCP. Menu "⋯" cho
bạn biết đang dùng loại nào. Nếu tường lửa trên gateway đang chặn UDP, mở bằng lệnh:

```sh
sudo ufw allow in on tailscale0 to any port 8443 proto udp
```

Bạn chạy `tailscale ping <gateway>` để xem hai máy có nối thẳng với nhau không. Thấy chữ `DERP` nghĩa là dữ liệu đang đi vòng qua máy
trung gian. Sửa được chỗ này thì lợi hơn mọi tùy chỉnh khác trong tài liệu.

Lỡ rớt mạng, trang giữ lại hình cuối và tự nối lại trong tối đa năm phút. Mật khẩu chỉ nằm trong bộ nhớ. Nếu mạng im bặt, trang nhận ra
sau khoảng 15 giây, và những gì bạn gõ trong lúc đó sẽ mất.

## Bảo mật

Trang chỉ nghe trên `127.0.0.1`, tức từ chính máy gateway. Cổng UDP nghe trên địa chỉ Tailscale, và mỗi kết nối cần một "vé" dùng một
lần mà chỉ trang mới xin được. Gateway chỉ nối tới những máy có trong cấu hình, và chỉ nhận kết nối từ trang của chính nó.

RDP được mã hóa từ trình duyệt tới máy kia, nên gateway không đọc được thứ nó chuyển. Tuy vậy trang web là do gateway gửi ra, nên **ai
chiếm được gateway có thể sửa trang để lấy mật khẩu**. Hãy đặt nó trên máy bạn tin tưởng.

Cũng lưu ý: thiết bị nào trong tailnet của bạn cũng mở được trang, trừ khi bạn giới hạn bằng ACL (luật phân quyền của Tailscale). Đăng
nhập thì vẫn cần tài khoản.

## Khi có trục trặc

| Bạn thấy | Hãy thử |
|---|---|
| "Không trả lời" cạnh tên máy | Máy có bật, không ngủ, đang vào Tailscale và cho phép Remote Desktop không? |
| Alt+Tab tác động máy đang ngồi | Vào toàn màn hình, và cho trang giữ phím tắt (biểu tượng cạnh thanh địa chỉ) |
| Menu ghi `TCP` | Xem [Mạng kém](#mạng-kém) |
| xrdp không có tiếng | Cài module nêu [ở trên](#chuẩn-bị-các-máy-cần-điều-khiển) |
| Thư mục tới nơi bị mất cấu trúc | Giới hạn của lamco 1.4.6: hãy nén lại trước |
| xrdp 0.9 mất chữ có dấu hoặc emoji | Giới hạn của phiên bản đó |

Gặp lỗi khác? Bạn [mở issue](https://github.com/LongCX/rdp-web/issues) và dán kèm kết quả của `journalctl -u rdp-web -n 50` nhé.
