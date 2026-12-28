<div align="center">

# rdp-web

**Máy tính của bạn, trong một tab trình duyệt. Nhanh gần bằng client native.**

Remote Desktop mã nguồn mở cho các máy Windows và Linux của chính bạn: không phải cài gì ở máy đang ngồi, không mở cổng,
và hình không chạy theo sau tay gõ.

[![CI](https://github.com/LongCX/rdp-web/actions/workflows/ci.yml/badge.svg)](https://github.com/LongCX/rdp-web/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/LongCX/rdp-web)](https://github.com/LongCX/rdp-web/releases/latest)
[![License](https://img.shields.io/github/license/LongCX/rdp-web)](LICENSE)

[English](README.md) · **Tiếng Việt**

[![rdp-web khi dùng: đăng nhập, cuộn code, thanh công cụ, và cùng desktop đó trên điện thoại](docs/media/demo.vi.gif)](docs/media/demo.vi.mp4)

</div>

## Vì sao dùng rdp-web

- **Theo kịp client native.** Trên cùng một máy đo, code cuộn 52 khung hình mỗi giây với rdp-web và 54 với client FreeRDP native;
  gõ phím mất 39 ms so với 33. [Xem số liệu](#tốc-độ).
- **Như đang ngồi trước máy đó.** Alt+Tab, phím Windows và Ctrl+W đều tới máy kia. Clipboard, tệp, âm thanh, micro và nhiều màn hình
  dùng được hai chiều.
- **Riêng tư.** Các máy của bạn chỉ vào được từ trong mạng [Tailscale](https://tailscale.com) của bạn. RDP được mã hóa từ trình duyệt
  tới máy kia; gateway chỉ chuyển dữ liệu.
- **Chỉ một chương trình nhỏ.** Một tệp 14 MB trên bất kỳ máy Linux nào vừa phát trang vừa nối tới mọi máy của bạn. Không cơ sở dữ liệu,
  không container, không cài gì thêm lên các máy đó.

## Làm tốt những gì

| | |
|---|---|
| **Hình mượt và nét** | H.264 qua bộ giải mã của trình duyệt, tới 60 fps, màu đầy đủ (4:4:4) cho chữ màu sắc nét |
| **Gõ phím và bộ gõ** | Đủ phím tắt khi toàn màn hình; chữ có dấu từ bộ gõ ở máy này hoặc máy kia |
| **Clipboard và tệp** | Chép dán chữ, chữ có định dạng và ảnh; kéo thả tệp và thư mục |
| **Âm thanh và micro** | Âm thanh Opus, và micro chỉ thu khi có chương trình đang nghe |
| **Nhiều màn hình** | Mỗi màn hình một cửa sổ trình duyệt; thêm bớt ngay trong phiên |
| **Mạng kém** | UDP chịu được mất gói, và tự nối lại không hỏi mật khẩu |
| **Điện thoại** *(mới)* | Cử chỉ như bàn di chuột, và Ctrl, Alt, Win, Esc, phím F ngay trên bàn phím |

## Tốc độ

Thời gian từ lúc bấm phím tới khi điểm ảnh đổi, và số khung hình thật sự hiện ra, đo từ bên ngoài trên cùng một máy chủ:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/speed.vi-dark.svg">
  <img src="docs/media/speed.vi-light.svg" alt="Cuộn code: rdp-web 52, FreeRDP native 54, freerdp-web 20 khung hình mỗi giây. Gõ phím trên màn hình tĩnh: 39, 33, 82 ms. Gõ phím khi đang cuộn: 58, 47, 163 ms.">
</picture>

1280 × 720, trên máy ảo không có GPU và phải chạy luôn cả máy chủ, nên PC thật nhiều khả năng tốt hơn. Cái giá của trình duyệt: tốn CPU
khoảng gấp đôi client native. Chưa đo client của Microsoft.

Các độ phân giải và loại mạng khác, cách đo và giới hạn: **[docs/vi/benchmarks.md](docs/vi/benchmarks.md)**. Chương trình đo nằm trong
repo để bạn tự kiểm chứng.

## Bắt đầu

Bạn cần một máy Linux luôn bật, [Tailscale](https://tailscale.com) trên máy đó và trên máy đang ngồi, và Chrome hoặc Edge.

1. Tải gói ở trang [Releases](https://github.com/LongCX/rdp-web/releases/latest) (`linux-amd64` hoặc `linux-arm64`) rồi cài:

   ```sh
   tar -xzf rdp-web-gateway-linux-amd64.tar.gz
   sudo install -m 755 rdp-web-gateway /usr/local/bin/
   sudo install -m 644 rdp-web.toml /etc/
   sudo install -m 644 rdp-web.service /etc/systemd/system/
   ```

2. Khai báo các máy trong `/etc/rdp-web.toml`:

   ```toml
   [[machine]]
   name = "Máy làm việc"
   host = "workstation"        # tên máy trong tailnet
   ```

3. Chạy, và đưa trang ra tailnet:

   ```sh
   sudo systemctl enable --now rdp-web
   sudo tailscale serve --bg 8080
   ```

Mở địa chỉ mà lệnh cuối in ra. **[Hướng dẫn sử dụng](docs/vi/guide.md)** có cách chuẩn bị máy Windows và Linux, phím tắt, điện thoại và
bảo mật.

## Đã thử tới đâu

Đây là dự án còn trẻ. Tới nay:

| | |
|---|---|
| Chạy tốt, đã thử cả phiên | xrdp 0.9 (X11), lamco-rdp-server 1.4.6 (Wayland) từ Chromium; các chức năng chính trong WebKitGTK |
| Nhiều khả năng chạy, **chưa kiểm chứng** | Máy Windows thật, máy chủ RDP có sẵn của GNOME và KDE, iPhone và Android thật, Firefox, gateway ARM |
| Chưa làm được | Điều khiển máy Mac (không có máy chủ RDP), máy in và thiết bị USB |

Nếu bạn thử một mục chưa kiểm chứng, [hãy cho biết kết quả](https://github.com/LongCX/rdp-web/issues).

**Nên chọn thứ khác** nếu bạn chơi game hay dựng phim từ xa ([Moonlight](https://moonlight-stream.org) truyền cả màn hình dưới dạng video),
hoặc cần gom SSH, VNC và phân quyền cho cả công ty vào một chỗ ([Apache Guacamole](https://guacamole.apache.org)).

## Tài liệu

- [Hướng dẫn sử dụng](docs/vi/guide.md)
- [Đo tốc độ](docs/vi/benchmarks.md)
- [Phát triển: cách hoạt động, biên dịch, kiểm thử](docs/vi/development.md)
- [Đóng góp](CONTRIBUTING.md) · [Bảo mật](SECURITY.md) (tiếng Anh)

## Ủng hộ dự án

rdp-web miễn phí, và mọi tính năng đều nằm trong bản mã nguồn mở. Nếu nó giúp bạn đỡ tốn thời gian, bạn có thể góp sức bằng hai cách:

- **[Ủng hộ tiền](https://github.com/sponsors/LongCX).** Tiền dùng để mua thiết bị kiểm thử: một PC Windows có GPU, một iPhone và một
  điện thoại Android, những thứ dự án này còn biết ít nhất.
- **Kể lại nó chạy ra sao trên máy của bạn.** Lúc này, [phản hồi](https://github.com/LongCX/rdp-web/issues) từ PC Windows và điện
  thoại thật quý không kém tiền. Một ngôi sao cho repo cũng vậy.

Đây là khoản ủng hộ tự nguyện, không kèm cam kết hỗ trợ hay quyền quyết định tính năng.

## Cảm ơn

rdp-web dựa trên [FreeRDP](https://www.freerdp.com), phần lo toàn bộ giao thức RDP ở đây. Nó cũng chứa OpenSSL, Opus, zlib và phông chữ
Be Vietnam Pro.

Phát hành theo [Apache License 2.0](LICENSE). Windows và Remote Desktop là nhãn hiệu của Microsoft; dự án này không liên kết với Microsoft,
Tailscale hay FreeRDP.
