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

Trình duyệt không tự mở được kiểu kết nối (TCP) mà RDP cần, nên phải có gateway đứng giữa chuyển dữ liệu. Gateway không giải mã gì cả.
Toàn bộ RDP chạy ngay trong trình duyệt: [FreeRDP](https://www.freerdp.com) được giữ nguyên bản, biên dịch sang WebAssembly (mã chạy
nhanh trong trình duyệt) để lo phần giao thức, còn mọi thứ xung quanh là do dự án này viết lại.

Nhờ đâu mà nhanh?

Hình không đi vòng qua phần lõi. H.264 vào thẳng bộ giải mã của trình duyệt, hình nào giải mã xong thì vẽ một lần lên canvas (vùng vẽ
của trang web), không phải chép qua bộ nhớ WebAssembly.

Trang web không làm ai phải chờ. Việc vẽ nằm trong một worker (luồng chạy nền) có canvas riêng. Giao thức chạy ở luồng của nó, dữ liệu
mạng nằm trong bộ nhớ dùng chung, nên FreeRDP gọi gì cũng không phải chạy sang luồng khác rồi quay về.

Khung hình lúc nào cũng trọn vẹn: các thao tác của một khung RDP được áp dụng cùng lúc, sau khi phần video của nó đã giải mã xong.

Máy chủ được trả lời sớm: khung hình được xác nhận ngay khi tới, miễn là chỉ còn nhiều nhất một khung khác đang giải mã.

Mất gói cũng đỡ hại hơn, vì WebTransport kiểm soát tắc nghẽn theo cách không coi cứ mất một gói là mạng đã đầy. Nó cũng được gửi 64 kB
ngay từ đầu, nên hình đầu tiên tới sớm hơn hai lượt đi về.

Bộ giải mã có hỏng giữa chừng thì trang tự xin máy chủ một hình trọn vẹn mới chứ không ngồi đợi. Nhờ vậy máy chủ khỏi phải gửi lại cả
hình theo định kỳ, đỡ tốn dữ liệu.

## Mã nguồn nằm ở đâu

| Thư mục | Ngôn ngữ | Nội dung |
|---|---|---|
| `src/page` | TypeScript | Chọn máy, đăng nhập |
| `src/session` | TypeScript | Một phiên: nối lại, phím và chuột, thanh công cụ, màn hình, clipboard, tệp, âm thanh |
| `src/phone` | TypeScript | Cử chỉ, phím thêm, phóng to |
| `src/worker` | TypeScript | Mạng, H.264, vẽ, định dạng clipboard, nội dung tệp |
| `src/i18n` | TypeScript | Mọi chữ hiển thị, tiếng Anh và tiếng Việt |
| `core` | C | Client mỏng trên thư viện FreeRDP |
| `gateway` | Rust | Máy chủ web, tìm máy, kiểm tra quyền, cầu nối WebTransport và WebSocket |
| `test`, `bench` | JavaScript, Python, C | Kiểm thử và đo đạc |

## Biên dịch

Bạn cần Node 22, Rust, gcc, gcc-aarch64-linux-gnu, cmake, ninja, [emsdk](https://github.com/emscripten-core/emsdk) 7.0.5 và mã nguồn
[FreeRDP 3.35.0](https://pub.freerdp.com/releases/). Từng bước chính xác có trong `.github/workflows/ci.yml`.

```sh
export WASM=$HOME/wasm                       # nơi chứa thư viện đã biên dịch
core/build-deps.sh && core/build-freerdp.sh <thư mục FreeRDP 3.35.0> && core/build-client.sh
rustup target add x86_64-unknown-linux-musl aarch64-unknown-linux-musl
./build.sh                                   # các gói nằm ở release/
```

Khi muốn sửa giao diện trang, bạn chạy một gateway ở cổng 8080 rồi gõ `npm run dev`.

## Kiểm thử

| Lệnh | Kiểm tra |
|---|---|
| `npm run check`, `npm test` | Kiểu, định dạng mã, kiểm thử đơn vị |
| `cargo test` trong `gateway/` | Gateway |
| `node test/render.mjs`, `node test/yuv444.mjs` | Phần vẽ, từng điểm ảnh, trong Chromium (cần Playwright) |
| `test/xrdp.sh [screens\|udp\|page\|phone]` | Cả phiên với xrdp thật |
| `test/package.sh <gói>` | Gói khởi động được và phát được trang |

Lưu ý: `test/xrdp.sh` tạo rồi xóa một tài khoản trên máy và cần quyền root, nên **chỉ chạy nó trong container dùng xong bỏ**.

Khi muốn so sánh, bạn thêm vào địa chỉ trang một trong các tham số `?noudp`, `?noh264`, `?avc444=gpu`, `?avc444=cpu`, `?phone` (mở giao
diện điện thoại trên máy tính) hoặc `?pace` (xin máy chủ không chờ xác nhận, xem `src/worker/pace.ts`; đừng dùng với lamco).

## Thêm ngôn ngữ

Bạn muốn thêm tiếng của mình? Chép `src/i18n/vi.ts`, dịch các giá trị, rồi khai báo ngôn ngữ trong `src/i18n/index.ts`. Thiếu chữ nào
TypeScript sẽ nhắc.

## Phát hành

Đổi `version` trong `gateway/Cargo.toml`, chạy `cargo check` trong `gateway/` để `Cargo.lock` cập nhật theo, rồi gộp vào `main`. Phần
còn lại CI lo: kiểm thử, gắn tag `v<phiên bản>` và phát hành các gói. Nếu phiên bản không đổi thì CI chỉ kiểm thử.
