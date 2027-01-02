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
sudo install -m 644 rdp-web.service /etc/systemd/system/
sudo systemctl enable --now rdp-web
sudo tailscale serve --bg 8080               # đưa trang ra Tailscale, có HTTPS
```

Lệnh cuối in ra một địa chỉ dạng `https://<gateway>.<tailnet>.ts.net`. Bạn mở nó bằng Chrome hoặc Edge là dùng được.

> **Đừng dùng `tailscale funnel`.** Lệnh đó đưa trang ra Internet công cộng.

Khi có bản mới, bạn cài đè `rdp-web-gateway` theo cách trên rồi chạy `sudo systemctl restart rdp-web`. Muốn biết đang dùng bản nào thì
gõ `rdp-web-gateway --version`, muốn xem nhật ký thì `journalctl -u rdp-web -f`.

### Gateway tìm máy của bạn thế nào

Khi có người mở trang, gateway dò Remote Desktop ở cổng 3389 và 3390 của:

- mọi địa chỉ trong các mạng mà nó đang nối vào, ví dụ từ 192.168.1.1 tới 192.168.1.254;
- mọi máy đang trực tuyến trong tailnet của bạn.

Máy mới bật sẽ hiện ra trong vòng một phút. Máy đã tắt còn nằm trong danh sách một ngày, ghi là "Không trả lời". Tên máy lấy từ
Tailscale, từ router, từ chính máy đó hoặc từ chứng chỉ của nó. Không nơi nào biết tên thì trang hiện địa chỉ.

Thiếu máy nào thì bạn mở mục **Thiếu máy nào?** ngay dưới danh sách. Ở đó ghi gateway đã tìm trong những mạng nào và thấy những máy nào
trong Tailscale.

Máy ở mạng khác, ví dụ Wi-Fi của một router thứ hai, chỉ được tìm thấy qua Tailscale, hoặc khi bạn khai thêm mạng đó ở
[phần dưới](#cấu-hình). Nếu tailnet của bạn có đặt luật truy cập riêng thì luật phải cho gateway tới cổng 3389 và 3390 của máy đó,
không thì gateway còn không nhìn thấy máy. Bạn thêm dòng này vào mục `grants` ở trang
[Access controls](https://console.tailscale.com/admin/acls), điền địa chỉ Tailscale của hai máy:

```json
{ "src": ["<gateway>"], "dst": ["<máy cần vào>"], "ip": ["tcp:3389-3390"] }
```

### Cấu hình

Bạn không phải cấu hình gì cả. Muốn đổi gì thì ghi vào `/etc/rdp-web.toml` rồi chạy `sudo systemctl restart rdp-web`:

| Khóa | Ý nghĩa |
|---|---|
| `networks` | Các mạng cần dò, thay cho những mạng gateway đang nối vào, ví dụ `["192.168.1.0/24", "10.0.5.0/24"]`. Để `[]` thì chỉ tìm trong Tailscale. |
| `ports` | Cổng Remote Desktop trên các máy của bạn. Mặc định là `[3389, 3390]`: cổng thường dùng và cổng của macrdp trên máy Mac. |
| `listen` | Nơi phát trang. Mặc định là `"127.0.0.1:8080"`, để `tailscale serve` thêm HTTPS. |
| `udp` | Địa chỉ của đường UDP. Mặc định: địa chỉ Tailscale của máy này, cổng 8443. |
| `hostnames` | Những tên khác mà bạn dùng để mở trang, nếu bạn đặt máy chủ web riêng ở phía trước. |

> **Trên máy chủ thuê, hãy đặt `networks = []`.** Các máy xung quanh nó không phải của bạn.

Từ bản 1.0.0 trở về trước, mỗi máy cần một khối `[[machine]]`. Giờ các khối này không còn tác dụng, bạn xóa đi được.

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

**macOS** không có sẵn Remote Desktop. [macrdp](https://github.com/clintcan/macrdp) bổ sung phần này cho máy Mac chip Apple chạy macOS 14
trở lên. Nó là mã nguồn mở, nhưng còn mới và do một người làm, nên bạn chỉ dùng trong mạng của mình và trong tailnet thôi nhé.

```sh
brew tap clintcan/tap
brew trust clintcan/tap
brew install --cask macrdp
```

Mở **macrdpController**, bấm **Start Server** rồi làm theo hướng dẫn của nó. Nó sẽ xin hai quyền: Screen Recording (ghi màn hình) và
Accessibility (trợ năng). Sau đó đổi mấy mục này trong phần cài đặt của nó rồi bấm **Apply**:

| Mục | Cài đặt | Để làm gì |
|---|---|---|
| Connection | **Allow connections from the network** | Không bật thì chỉ chính máy Mac đó nối vào được. |
| Display | **Headless virtual display** | Desktop vừa đúng cửa sổ hoặc điện thoại của bạn. |
| Display | **Make the remote display the main one while connected** | Cửa sổ, Dock và thanh menu theo sang desktop đó, xong phiên thì về chỗ cũ. |
| Media | **Adaptive bitrate** | Mạng kém thì gửi ít dữ liệu đi, thay vì để hình bị trễ. |
| Advanced | **Remap Ctrl → Cmd** | Ctrl+C, Ctrl+V và các phím tương tự dùng như trên máy khác. |

Vậy là máy Mac hiện trong danh sách. Bạn đăng nhập bằng tên ngắn của tài khoản Mac (trùng tên thư mục nhà) và mật khẩu của nó. Phím
Windows là Cmd, phím Alt là Option.

- Sau khi máy Mac khởi động lại, phải có người đăng nhập tại chính máy đó thì bạn mới nối vào được.
- Máy Mac đang ngủ thì không trả lời.
- Sai mật khẩu năm lần, macrdp sẽ từ chối bạn trong 30 giây, và lâu hơn sau mỗi lần sai tiếp theo.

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

Desktop ở máy kia tự đổi theo hình dạng điện thoại và xoay theo máy. Chương trình nào hơi chật thì bạn xoay ngang là rộng ra. Máy chủ
nào chia sẻ màn hình có cỡ cố định thì giữ nguyên cỡ đó, lúc ấy bạn chụm và kéo để xem.

Nút **"Hình nét hơn"** trong bảng công cụ dùng hết điểm ảnh của điện thoại. Đổi lại, phải nén và gửi nhiều gấp 2 đến 3 lần. Với máy
chủ không phóng chữ to lên theo, như xrdp, chữ sẽ rất nhỏ. Điện thoại có ít điểm ảnh như iPhone 11 không có nút này, vì hình trên đó đã
nét sẵn từng điểm.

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
lần mà chỉ trang mới xin được. Gateway chỉ nối tới Remote Desktop, chỉ trong các mạng của nó và trong tailnet của bạn, và chỉ nhận kết
nối từ trang của chính nó.

RDP được mã hóa từ trình duyệt tới máy kia, nên gateway không đọc được thứ nó chuyển. Tuy vậy trang web là do gateway gửi ra, nên **ai
chiếm được gateway có thể sửa trang để lấy mật khẩu**. Hãy đặt nó trên máy bạn tin tưởng.

Cũng lưu ý: thiết bị nào trong tailnet của bạn cũng mở được trang, trừ khi bạn giới hạn bằng ACL (luật phân quyền của Tailscale). Trang
hiện những máy tìm được và tên những máy mà gateway thấy trong Tailscale. Đăng nhập thì vẫn cần tài khoản.

## Khi có trục trặc

| Bạn thấy | Hãy thử |
|---|---|
| Danh sách thiếu một máy | Mở mục **Thiếu máy nào?** dưới danh sách, rồi xem [gateway tìm máy thế nào](#gateway-tìm-máy-của-bạn-thế-nào). Máy có bật, không ngủ và cho phép Remote Desktop không? |
| Chỉ thấy địa chỉ, không thấy tên máy | Đặt tên cho máy trong router, hoặc cho máy vào tailnet |
| "Không trả lời" cạnh tên máy | Máy có bật, không ngủ và đang có mạng không? |
| Alt+Tab tác động máy đang ngồi | Vào toàn màn hình, và cho trang giữ phím tắt (biểu tượng cạnh thanh địa chỉ) |
| Menu ghi `TCP` | Xem [Mạng kém](#mạng-kém) |
| xrdp không có tiếng | Cài module nêu [ở trên](#chuẩn-bị-các-máy-cần-điều-khiển) |
| Thư mục tới nơi bị mất cấu trúc | Giới hạn của lamco 1.4.6: hãy nén lại trước |
| Hình trên PC bị xé thành sọc chéo khi không toàn màn hình | Lỗi của lamco 1.4.6 với một số card đồ họa: hãy dùng toàn màn hình, hoặc kéo cửa sổ rộng ra hay hẹp lại |
| xrdp 0.9 mất chữ có dấu hoặc emoji | Giới hạn của phiên bản đó |

Gặp lỗi khác? Bạn [mở issue](https://github.com/LongCX/rdp-web/issues) và dán kèm kết quả của `journalctl -u rdp-web -n 50` nhé.
