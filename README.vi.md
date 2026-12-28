<div align="center">

# rdp-web

**Máy tính của bạn, ngay trong một tab trình duyệt. Nhanh gần bằng phần mềm cài trên máy.**

rdp-web giúp bạn điều khiển từ xa máy Windows và Linux của chính mình. Máy bạn đang ngồi không phải cài gì, không phải mở cổng,
và gõ tới đâu hình hiện tới đó.

[![CI](https://github.com/LongCX/rdp-web/actions/workflows/ci.yml/badge.svg)](https://github.com/LongCX/rdp-web/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/LongCX/rdp-web)](https://github.com/LongCX/rdp-web/releases/latest)
[![License](https://img.shields.io/github/license/LongCX/rdp-web)](LICENSE)

[English](README.md) · **Tiếng Việt**

[![rdp-web khi dùng: đăng nhập, cuộn code, thanh công cụ, và cùng desktop đó trên điện thoại](docs/media/demo.vi.gif)](docs/media/demo.vi.mp4)

</div>

## Vì sao nên thử

Bạn đang ở quán cà phê, cần vào máy ở nhà. Mở trình duyệt, đăng nhập, và làm việc tiếp như đang ngồi trước nó: Alt+Tab, phím Windows,
Ctrl+W đều đi sang máy kia. Chép dán, gửi tệp, nghe âm thanh, nói qua micro, dùng nhiều màn hình đều được cả hai chiều.

Tốc độ thì theo sát client native, tức phần mềm điều khiển từ xa cài thẳng trên máy. Trên cùng một máy đo, cuộn code đạt 52 khung hình
mỗi giây so với 54 của FreeRDP native, còn gõ phím mất 39 ms so với 33 ms. [Xem số liệu](#tốc-độ).

Máy của bạn chỉ vào được từ trong mạng [Tailscale](https://tailscale.com) riêng của bạn (Tailscale nối các thiết bị của bạn thành một
mạng kín qua Internet). RDP, giao thức điều khiển từ xa, được mã hóa từ trình duyệt tới tận máy kia. Phần đứng giữa, gọi là gateway,
chỉ chuyển dữ liệu qua lại.

Gateway đó là một chương trình nhỏ, một tệp 14 MB. Đặt nó trên bất kỳ máy Linux nào là nó vừa phát trang web, vừa nối tới mọi máy của
bạn. Không cần cơ sở dữ liệu, không cần container, cũng không cài thêm gì lên các máy được điều khiển.

## Dùng được những gì

Hình dùng H.264 qua bộ giải mã có sẵn trong trình duyệt, tới 60 khung hình mỗi giây, đủ màu (4:4:4) nên chữ màu vẫn nét. Toàn màn hình
thì dùng được đủ phím tắt, và gõ chữ có dấu bằng bộ gõ ở máy này hay máy kia đều được.

Bạn chép dán được chữ, chữ có định dạng và ảnh, kéo thả được cả tệp lẫn thư mục. Âm thanh dùng Opus. Micro chỉ thu khi bên kia có
chương trình đang nghe. Có nhiều màn hình thì mỗi màn hình là một cửa sổ trình duyệt, thêm bớt ngay giữa phiên cũng được.

Mạng chập chờn thì kết nối UDP chịu mất gói tốt hơn, rớt mạng thì tự nối lại mà không hỏi mật khẩu. Trên điện thoại *(mới)*, bạn vuốt
như trên bàn di chuột, và có sẵn Ctrl, Alt, Win, Esc, phím F ngay trên bàn phím.

## Tốc độ

Bảng dưới đo thời gian từ lúc bấm phím tới khi hình đổi, và số khung hình thật sự hiện ra. Mọi client được đo từ bên ngoài, trên cùng
một máy chủ:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/speed.vi-dark.svg">
  <img src="docs/media/speed.vi-light.svg" alt="Cuộn code: rdp-web 52, FreeRDP native 54, freerdp-web 20 khung hình mỗi giây. Gõ phím trên màn hình tĩnh: 39, 33, 82 ms. Gõ phím khi đang cuộn: 58, 47, 163 ms.">
</picture>

Đo ở 1280 × 720, trên một máy ảo không có GPU và phải gánh luôn cả máy chủ, nên PC thật nhiều khả năng cho kết quả tốt hơn. Đổi lại,
chạy trong trình duyệt tốn CPU khoảng gấp đôi client native. Client của Microsoft thì chưa đo.

Muốn xem thêm độ phân giải, loại mạng, cách đo và giới hạn, mời bạn đọc **[docs/vi/benchmarks.md](docs/vi/benchmarks.md)**. Chương trình
đo nằm sẵn trong repo, bạn tự kiểm chứng được.

## Bắt đầu

Bạn cần một máy Linux luôn bật, [Tailscale](https://tailscale.com) trên máy đó và trên máy đang ngồi, cùng Chrome hoặc Edge.

1. Tải gói ở trang [Releases](https://github.com/LongCX/rdp-web/releases/latest) (`linux-amd64` hoặc `linux-arm64`) rồi cài:

   ```sh
   tar -xzf rdp-web-gateway-linux-amd64.tar.gz
   sudo install -m 755 rdp-web-gateway /usr/local/bin/
   sudo install -m 644 rdp-web.toml /etc/
   sudo install -m 644 rdp-web.service /etc/systemd/system/
   ```

2. Khai báo các máy của bạn trong `/etc/rdp-web.toml`:

   ```toml
   [[machine]]
   name = "Máy làm việc"
   host = "workstation"        # tên máy trong tailnet
   ```

3. Chạy, rồi đưa trang ra tailnet (mạng Tailscale của bạn):

   ```sh
   sudo systemctl enable --now rdp-web
   sudo tailscale serve --bg 8080
   ```

Mở địa chỉ mà lệnh cuối in ra là xong. Cách chuẩn bị máy Windows và Linux, phím tắt, dùng trên điện thoại và bảo mật có trong
**[Hướng dẫn sử dụng](docs/vi/guide.md)**.

## Đã thử tới đâu

Dự án còn trẻ, nên nói thật để bạn biết trước.

Đã thử trọn phiên và chạy tốt: xrdp 0.9 (X11) và lamco-rdp-server 1.4.6 (Wayland) từ Chromium. Trong WebKitGTK thì các chức năng chính
chạy tốt.

Nhiều khả năng chạy được nhưng **chưa kiểm chứng**: máy Windows thật, máy chủ RDP có sẵn của GNOME và KDE, iPhone và Android thật,
Firefox, gateway ARM.

Chưa làm được: điều khiển máy Mac (vì không có máy chủ RDP), máy in và thiết bị USB.

Nếu bạn thử được món nào chưa kiểm chứng, [kể cho mình nghe kết quả](https://github.com/LongCX/rdp-web/issues) nhé.

Còn nếu bạn muốn chơi game hay dựng phim từ xa, [Moonlight](https://moonlight-stream.org) hợp hơn vì nó truyền cả màn hình dưới dạng
video. Nếu cần gom SSH, VNC và phân quyền cho cả công ty vào một chỗ, hãy xem [Apache Guacamole](https://guacamole.apache.org).

## Tài liệu

- [Hướng dẫn sử dụng](docs/vi/guide.md)
- [Đo tốc độ](docs/vi/benchmarks.md)
- [Phát triển: cách hoạt động, biên dịch, kiểm thử](docs/vi/development.md)
- [Đóng góp](CONTRIBUTING.md) · [Bảo mật](SECURITY.md) (tiếng Anh)

## Ủng hộ dự án

rdp-web miễn phí, và tính năng nào cũng nằm trong bản mã nguồn mở. Nếu nó giúp bạn đỡ mất thời gian, bạn có thể góp sức theo hai cách.

Một là [ủng hộ tiền](https://github.com/sponsors/LongCX). Tiền sẽ dùng để mua thiết bị kiểm thử: một PC Windows có GPU, một iPhone và
một điện thoại Android, đúng những thứ dự án đang biết ít nhất.

Hai là kể xem nó chạy ra sao trên máy của bạn. Lúc này, [phản hồi](https://github.com/LongCX/rdp-web/issues) từ PC Windows và điện
thoại thật quý chẳng kém gì tiền. Một ngôi sao cho repo cũng vui rồi.

Ủng hộ là tự nguyện, không kèm cam kết hỗ trợ hay quyền quyết định tính năng.

## Cảm ơn

rdp-web dựa trên [FreeRDP](https://www.freerdp.com), phần lo toàn bộ giao thức RDP ở đây. Nó cũng chứa OpenSSL, Opus, zlib và phông chữ
Be Vietnam Pro.

Phát hành theo [Apache License 2.0](LICENSE). Windows và Remote Desktop là nhãn hiệu của Microsoft; dự án này không liên kết với Microsoft,
Tailscale hay FreeRDP.
