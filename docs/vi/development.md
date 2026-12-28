# Phát triển

[English](../development.md) · [Về README](../../README.vi.md)

## Cách hoạt động

```
Trình duyệt                                          Gateway (Linux)          Máy cần điều khiển
┌──────────────────────────────────────────┐        ┌────────────────┐       ┌────────────┐
│ trang         src/session, src/phone     │        │ phát trang     │       │            │
│ worker vẽ     src/worker                 │  UDP   │ kiểm tra quyền │  TCP  │ máy chủ RDP│
│   H.264: WebCodecs → canvas              │ ─────► │ chuyển dữ liệu │ ────► │            │
│   FreeRDP: WebAssembly, luồng riêng      │ or TCP │                │       │            │
└──────────────────────────────────────────┘        └────────────────┘       └────────────┘
        └──────────────── RDP, mã hóa suốt đường đi (TLS) ─────────────────────────┘
```

Trình duyệt không mở được kết nối TCP mà RDP cần, nên phải có gateway chuyển dữ liệu. Gateway không giải mã gì cả. Toàn bộ RDP chạy
trong trình duyệt: [FreeRDP](https://www.freerdp.com), giữ nguyên bản và biên dịch sang WebAssembly, lo phần giao thức; dự án này
thay toàn bộ phần xung quanh.

Vì sao nhanh:

- **Hình không đi qua lõi.** H.264 vào thẳng bộ giải mã của trình duyệt, và mỗi hình giải mã xong được vẽ một lần lên canvas,
  không chép qua bộ nhớ WebAssembly.
- **Không gì phải chờ trang.** Việc vẽ nằm trong một worker với canvas riêng. Giao thức chạy ở luồng của nó, mạng nằm trong bộ nhớ
  dùng chung, nên các lời gọi của FreeRDP không phải sang luồng khác rồi quay về.
- **Khung hình luôn trọn vẹn.** Các thao tác của một khung RDP được áp dụng cùng lúc, khi video của nó đã giải mã xong.
- **Trả lời máy chủ sớm.** Khung hình được xác nhận ngay khi tới, miễn là không quá một khung khác còn đang giải mã.
- **Mất gói bớt gây hại.** WebTransport dùng cách kiểm soát tắc nghẽn không coi mỗi gói mất là mạng đã đầy.

## Mã nguồn nằm ở đâu

| Thư mục | Ngôn ngữ | Nội dung |
|---|---|---|
| `src/page` | TypeScript | Chọn máy, đăng nhập |
| `src/session` | TypeScript | Một phiên: nối lại, phím và chuột, thanh công cụ, màn hình, clipboard, tệp, âm thanh |
| `src/phone` | TypeScript | Cử chỉ, phím thêm, phóng to |
| `src/worker` | TypeScript | Mạng, H.264, vẽ, định dạng clipboard, nội dung tệp |
| `src/i18n` | TypeScript | Mọi chữ hiển thị, tiếng Anh và tiếng Việt |
| `core` | C | Client mỏng trên thư viện FreeRDP |
| `gateway` | Rust | Máy chủ web, kiểm tra quyền, cầu nối WebTransport và WebSocket |
| `test`, `bench` | JavaScript, Python, C | Kiểm thử và đo đạc |

## Biên dịch

Cần Node 22, Rust, gcc, gcc-aarch64-linux-gnu, cmake, ninja, [emsdk](https://github.com/emscripten-core/emsdk) 7.0.5 và
mã nguồn [FreeRDP 3.35.0](https://pub.freerdp.com/releases/). `.github/workflows/ci.yml` có từng bước chính xác.

```sh
export WASM=$HOME/wasm                       # nơi chứa thư viện đã biên dịch
core/build-deps.sh && core/build-freerdp.sh <thư mục FreeRDP 3.35.0> && core/build-client.sh
rustup target add x86_64-unknown-linux-musl aarch64-unknown-linux-musl
./build.sh                                   # các gói nằm ở release/
```

Để sửa trang, chạy một gateway ở cổng 8080 rồi `npm run dev`.

## Kiểm thử

| Lệnh | Kiểm tra |
|---|---|
| `npm run check`, `npm test` | Kiểu, định dạng mã, kiểm thử đơn vị |
| `cargo test` trong `gateway/` | Gateway |
| `node test/render.mjs`, `node test/yuv444.mjs` | Phần vẽ, từng điểm ảnh, trong Chromium (cần Playwright) |
| `test/xrdp.sh [screens\|udp\|page\|phone]` | Cả phiên với xrdp thật |
| `test/package.sh <gói>` | Gói khởi động được và phát được trang |

`test/xrdp.sh` tạo rồi xóa một tài khoản trên máy và cần quyền root: **chỉ chạy trong container dùng xong bỏ.**

Để so sánh, thêm vào địa chỉ trang: `?noudp`, `?noh264`, `?avc444=gpu` hoặc `?avc444=cpu`, `?phone` (giao diện điện thoại trên máy
tính), và `?pace` (xin máy chủ không chờ xác nhận, xem `src/worker/pace.ts`; đừng dùng với lamco).

## Thêm ngôn ngữ

Chép `src/i18n/vi.ts`, dịch các giá trị, rồi thêm ngôn ngữ vào `src/i18n/index.ts`. TypeScript sẽ báo nếu thiếu chữ nào.

## Phát hành

Đổi `version` trong `gateway/Cargo.toml`, chạy `cargo check` trong `gateway/` để cập nhật `Cargo.lock`, rồi gộp vào `main`. CI kiểm thử,
gắn tag `v<phiên bản>` và phát hành các gói. Phiên bản không đổi thì CI chỉ kiểm thử.
