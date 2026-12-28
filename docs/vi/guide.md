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

Bạn cần một máy Linux luôn bật (mini PC, NAS, Raspberry Pi) đã vào mạng [Tailscale](https://tailscale.com) của mình.
Nó chỉ chuyển dữ liệu nên máy yếu cũng đủ.

Tải gói phù hợp ở trang [Releases](https://github.com/LongCX/rdp-web/releases/latest): `linux-amd64` cho PC,
`linux-arm64` cho máy ARM 64-bit. Sau đó:

```sh
tar -xzf rdp-web-gateway-linux-amd64.tar.gz
sudo install -m 755 rdp-web-gateway /usr/local/bin/
sudo install -m 644 rdp-web.toml /etc/
sudo install -m 644 rdp-web.service /etc/systemd/system/
sudo nano /etc/rdp-web.toml                  # khai báo các máy của bạn
sudo systemctl enable --now rdp-web
sudo tailscale serve --bg 8080               # đưa trang ra Tailscale, có HTTPS
```

Lệnh cuối in ra địa chỉ dạng `https://<gateway>.<tailnet>.ts.net`. Mở nó bằng Chrome hoặc Edge.

> **Đừng dùng `tailscale funnel`.** Lệnh đó đưa trang ra Internet công cộng.

Để cập nhật, cài `rdp-web-gateway` mới theo cách trên rồi chạy `sudo systemctl restart rdp-web`.
`rdp-web-gateway --version` in ra phiên bản; `journalctl -u rdp-web -f` hiện nhật ký.

### Cấu hình

| Khóa | Ý nghĩa |
|---|---|
| `listen` | Nơi phát trang. Nên giữ ở `127.0.0.1` và để `tailscale serve` thêm HTTPS. |
| `udp` | Địa chỉ của đường UDP. Mặc định: địa chỉ Tailscale của máy này, cổng 8443. |
| `[[machine]]` | Mỗi máy một khối: `name`, `host`, và `port` nếu khác 3389. |

## Chuẩn bị các máy cần điều khiển

**Windows** (bản Pro, Enterprise hoặc Server; bản Home không cho điều khiển từ xa): bật Remote Desktop trong Settings.
Windows mặc định gửi 30 khung hình mỗi giây. Muốn tới 60, đặt giá trị DWORD `DWMFRAMEINTERVAL` = 15 trong
`HKLM\SYSTEM\CurrentControlSet\Control\Terminal Server\WinStations` rồi khởi động lại.

**Linux dùng X11**: `xrdp`. Nó mở một desktop riêng. Muốn có tiếng, cài thêm `pulseaudio-module-xrdp` hoặc
`pipewire-module-xrdp`.

**Linux dùng Wayland**: [lamco-rdp-server](https://github.com/lamco-admin/lamco-rdp-server) chia sẻ desktop đang mở.
Hãy xem giấy phép của nó: đây không phải mã nguồn mở và chỉ miễn phí trong một số giới hạn. Mặc định của nó thiên về tiết
kiệm hơn là nhanh, nên hãy đặt trong `~/.config/lamco-rdp-server/config.toml`:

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

**macOS** không có sẵn máy chủ RDP nên chưa điều khiển được.

## Sử dụng

**Lần đầu kết nối.** Trang hiện chứng chỉ của máy và hỏi bạn có tin không. Nó ghi nhớ câu trả lời và cảnh báo nếu chứng chỉ
thay đổi.

**Thanh công cụ.** Để chuột ở giữa mép trên một lát, hoặc bấm Ctrl+Alt+Home. Trên thanh có tiếng, micro, số màn hình, toàn màn
hình và ngắt kết nối; menu "⋯" có thông số tốc độ, gửi tệp, Ctrl+Alt+Del và ghim thanh.

**Phím tắt.** Ở toàn màn hình, Alt+Tab, phím Windows, Ctrl+W, Ctrl+T, Alt+F4 và F11 đều tới máy kia. Chrome và Edge hỏi quyền
một lần.

| Bấm | Để |
|---|---|
| Ctrl+Alt+End | Gửi Ctrl+Alt+Del sang máy kia |
| Ctrl+Alt+Home | Hiện thanh công cụ |
| Ctrl+Alt+Break | Bật, tắt toàn màn hình |
| Giữ Esc | Thoát toàn màn hình |

**Clipboard.** Chữ, chữ có định dạng và ảnh chép được hai chiều sau khi bạn cho trình duyệt đọc clipboard. Không cho phép thì
Ctrl+V vẫn dùng được.

**Tệp.** Thả tệp hoặc thư mục vào cửa sổ, rồi bấm Ctrl+V ở một thư mục trên máy kia. Chiều ngược lại: sao chép ở máy kia rồi
bấm "Lưu về máy này".

**Nhiều màn hình.** Tick "Dùng tất cả màn hình" trước khi kết nối, hoặc đổi trên thanh công cụ bất cứ lúc nào. Trình duyệt hỏi
cho phép cửa sổ bật lên một lần, và mỗi màn hình phụ cần bấm một lần để phủ kín.

**Micro.** Tick trước khi kết nối hoặc bật trên thanh công cụ. Trình duyệt chỉ thu khi có chương trình ở máy kia đang nghe; lúc
đó mép trên có nút vàng để báo và để tắt micro.

**Gõ tiếng Việt.** Chỉ bật bộ gõ ở một bên, tốt nhất là ở máy kia. Unikey ở máy đang ngồi cũng dùng được, trừ khi máy kia
chạy xrdp 0.9.

**Ngôn ngữ.** Trang theo ngôn ngữ trình duyệt. Menu ở góc trên bên phải để đổi.

## Trên điện thoại

*Mới có, chưa thử trên nhiều máy.* Hai nút ở góc mở công cụ và bàn phím.

- **Ngón tay** dùng như bàn di chuột, hoặc chạm trực tiếp. Bảng công cụ có hướng dẫn cho từng kiểu.
- **Các phím điện thoại không có** nằm ngay trên bàn phím: Ctrl, Alt, Win, Esc, Tab và mũi tên. Chạm Ctrl rồi gõ S là Ctrl+S.
  Chạm Win hai lần để mở menu Start.
- **"⋯"** đổi bàn phím thành các phím tắt hay dùng, Home, End, Del và F1 đến F12.
- Trên iPhone, dùng Chia sẻ → Thêm vào MH chính để ẩn các thanh của Safari.

## Mạng kém

Trang dùng UDP (WebTransport) tới gateway khi có thể, vì UDP chịu mất gói tốt hơn, và quay về TCP nếu không được. Menu "⋯" cho
biết đang dùng loại nào. Nếu tường lửa trên gateway chặn UDP:

```sh
sudo ufw allow in on tailscale0 to any port 8443 proto udp
```

`tailscale ping <gateway>` cho biết hai máy có nối thẳng không. Nếu thấy `DERP` thì dữ liệu đang đi vòng qua máy trung gian;
sửa được chỗ đó lợi hơn mọi tùy chỉnh ở đây.

Khi rớt mạng, trang giữ hình cuối cùng và tự nối lại trong tối đa năm phút. Mật khẩu chỉ nằm trong bộ nhớ. Nếu mạng im bặt, trang
nhận ra sau khoảng 15 giây; những gì bạn gõ trong lúc đó sẽ mất.

## Bảo mật

- Trang chỉ nghe trên `127.0.0.1`. Cổng UDP nghe trên địa chỉ Tailscale, và mỗi kết nối cần một vé dùng một lần mà chỉ
  trang mới xin được.
- Gateway chỉ nối tới các máy có trong cấu hình, và chỉ nhận kết nối từ trang của chính nó.
- RDP được mã hóa từ trình duyệt tới máy kia, nên gateway không đọc được dữ liệu nó chuyển.
- Tuy vậy, trang web do gateway gửi ra. **Ai chiếm được gateway có thể sửa trang để lấy mật khẩu.** Hãy đặt nó trên máy bạn
  tin tưởng.
- Mọi thiết bị trong tailnet đều mở được trang, trừ khi bạn giới hạn bằng ACL. Đăng nhập vẫn cần tài khoản.

## Khi có trục trặc

| Bạn thấy | Hãy thử |
|---|---|
| "Không trả lời" cạnh tên máy | Máy có bật, không ngủ, đang vào Tailscale và cho phép Remote Desktop không? |
| Alt+Tab tác động máy đang ngồi | Vào toàn màn hình, và cho trang giữ phím tắt (biểu tượng cạnh thanh địa chỉ) |
| Menu ghi `TCP` | Xem [Mạng kém](#mạng-kém) |
| xrdp không có tiếng | Cài module nêu [ở trên](#chuẩn-bị-các-máy-cần-điều-khiển) |
| Thư mục tới nơi bị mất cấu trúc | Giới hạn của lamco 1.4.6: hãy nén lại trước |
| xrdp 0.9 mất chữ có dấu hoặc emoji | Giới hạn của phiên bản đó |

Với lỗi khác, hãy [mở issue](https://github.com/LongCX/rdp-web/issues) kèm kết quả của `journalctl -u rdp-web -n 50`.
