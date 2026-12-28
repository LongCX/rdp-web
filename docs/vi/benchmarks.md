# Đo tốc độ

[English](../benchmarks.md) · [Về README](../../README.vi.md)

Mọi con số lấy từ một công cụ trong repo này, `bench/run.sh`. Nó coi mỗi client như hộp kín: bấm một phím, nhìn một điểm ảnh trên màn
hình của client 1000 lần mỗi giây, và ghi lại lúc điểm đó đổi màu. Số khung hình cũng đếm như vậy, từ những hình thật sự hiện ra.

**Tóm tắt:** trên máy đo này, rdp-web cuộn mượt ngang client FreeRDP native. Gõ phím chậm hơn khoảng 6 đến 20 ms, và tốn CPU khoảng
gấp đôi.

## Cùng một máy, không có độ trễ mạng

Trung vị độ trễ phím và số khung hình mỗi giây. 1280 × 720: giá trị giữa của 3 lượt; 1920 × 1080: trung bình 2 lượt.

| 1280 × 720 | rdp-web | FreeRDP native | freerdp-web |
|---|---:|---:|---:|
| Gõ phím, màn hình tĩnh | 39 ms | 33 ms | 82 ms |
| Gõ phím khi đang cuộn | 58 ms | 47 ms | 163 ms |
| Cuộn code | 52 fps | 54 fps | 20 fps |
| Video toàn màn hình | 21 fps | 23 fps | 7 fps |
| CPU khi cuộn (100% = một nhân) | 65% | 31% | 142% |

| 1920 × 1080 | rdp-web | FreeRDP native | freerdp-web |
|---|---:|---:|---:|
| Gõ phím, màn hình tĩnh | 76 ms | 70 ms | 136 ms |
| Gõ phím khi đang cuộn | 101 ms | 80 ms | 676 ms |
| Cuộn code | 30 fps | 31 fps | 10 fps |
| Video toàn màn hình | 16 fps | 16 fps | 14 fps |

## Qua mạng

Một chương trình đặt giữa client và gateway thêm độ trễ, mất gói và giới hạn tốc độ. Mỗi ô: rdp-web / native, mỗi bên một lượt, nên
chênh lệch dưới khoảng 10% không có ý nghĩa.

| Giống như | Trễ mỗi chiều | Mất gói | Giới hạn | Gõ phím, màn hình tĩnh | Cuộn | Video |
|---|---:|---:|---:|---:|---:|---:|
| Wi-Fi tốt | 2 ms | 0 | 200 Mbps | 43 / 43 ms | 48 / 56 fps | 21 / 23 fps |
| Cáp quang, khác nhà | 10 ms | 0 | 100 Mbps | 69 / 55 ms | 34 / 31 fps | 22 / 21 fps |
| Wi-Fi yếu | 5 ms | 1% | 30 Mbps | 67 / 64 ms | 33 / 29 fps | 15 / 15 fps |
| 5G | 15 ms | 0 | 100 Mbps | 81 / 71 ms | 28 / 27 fps | 22 / 20 fps |
| 4G tốt | 25 ms | 0 | 30 Mbps | 108 / 94 ms | 23 / 23 fps | 17 / 16 fps |
| 4G yếu | 45 ms | 1% | 5 Mbps | 175 / 224 ms | 15 / 14 fps | 2 / 2 fps |
| Đi vòng qua máy trung gian xa | 90 ms | 0 | 10 Mbps | 256 / 244 ms | 15 / 15 fps | 4 / 5 fps |

Gõ và cuộn tốn ít băng thông: khoảng 0,25 Mbps khi gõ trên màn hình tĩnh và 1,2 đến 1,9 Mbps khi cuộn. Đoạn video này cố tình khó nén nên
dùng hết mức có được, tới 42 Mbps.

## lamco-rdp-server

Cấu hình mặc định của nó làm mất nhiều hơn phần bất kỳ client nào bù lại được. Bản 1.4.6 trên Sway, 1280 × 720, mỗi cấu hình hai lượt, dùng
bộ đếm của chính rdp-web (từ lúc gõ phím tới khung hình kế tiếp):

| Cấu hình | Từ gõ phím tới hình mới | Cuộn |
|---|---:|---:|
| Mặc định (30 fps, `balanced`) | 81, 84 ms | 26, 26 fps |
| 60 fps, `balanced` | 219, 216 ms | 52, 51 fps |
| **60 fps, `interactive`** | **16, 17 ms** | **52, 52 fps** |

## Cách đo

- **Máy:** máy ảo trên cloud, 4 nhân Intel Xeon 2,1 GHz, **không có GPU**. Máy chủ, client và trình duyệt cùng chạy trên đó, nên con số
  tuyệt đối xấu hơn PC thật. Hãy so các cột với nhau, đừng so với màn hình của bạn.
- **Máy chủ:** shadow server của FreeRDP 3.35.0, H.264 (AVC420), tối đa 60 fps, giống nhau cho mọi client.
- **rdp-web:** repo này ở bản 1.0.0, trong Chromium 159, qua gateway của nó.
- **FreeRDP native:** `xfreerdp` 3.35.0. **Chưa** đo client của Microsoft.
- **freerdp-web:** [congzhangzh/freerdp-web](https://github.com/congzhangzh/freerdp-web) ở `8d280d7` (25/12/2026), một client web khác dựa trên
  FreeRDP, trong cùng Chromium, qua một cầu nối WebSocket đơn giản. Nó có những tính năng rdp-web không có, và có thể nhanh hơn nhiều khi
  có GPU.
- **Cảnh thử:** desktop tĩnh, một trang code cuộn liên tục, và hình nhiễu chuyển động toàn màn hình ("video").
- **Ngày đo:** 28/12/2026.

Những gì con số này chưa cho thấy: máy Windows thật, GPU thật, điện thoại thật, và cảm giác khi làm việc nhiều giờ.

## Tự đo

Đầu tệp `bench/run.sh` có ghi những thứ cần cài. Ví dụ:

```sh
FREERDP=<bản build FreeRDP có shadow server và xfreerdp> bench/run.sh rdp-web
FREERDP=... bench/run.sh native
FREERDP=... NET="25 0 30 5" bench/run.sh rdp-web        # 25 ms mỗi chiều, không mất gói, 30 Mbit/s, dao động 5 ms
```

Rất mong nhận kết quả từ các máy khác qua [issue](https://github.com/LongCX/rdp-web/issues).
