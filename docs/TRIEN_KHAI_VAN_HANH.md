# Triển khai MARIA COMMAND CENTER bản vận hành (backend + đăng nhập SSO)

Tài liệu này hướng dẫn đưa phần mềm từ bản demo (dữ liệu trong trình duyệt) lên bản vận hành: dữ liệu lưu trên máy chủ Cloudflare D1, người dùng đăng nhập bằng tài khoản Google Workspace hoặc Microsoft 365 của công ty, quyền được kiểm tra tại máy chủ.

## 1. Kiến trúc

| Thành phần | Công nghệ | Vai trò |
|---|---|---|
| Giao diện | React (thư mục `src/`) | Như bản demo; tự nhận biết có máy chủ hay không |
| API | Cloudflare Worker (`worker/`) | `/api/*` dữ liệu, `/auth/*` đăng nhập |
| Cơ sở dữ liệu | Cloudflare D1 (SQLite) | Bảng `records` (JSON theo bảng logic, có `org_id`, `version`), `sessions`, `audit_trail` |
| Đăng nhập | OpenID Connect (OIDC) | Google Workspace, Microsoft Entra ID, hoặc nhà cung cấp OIDC khác |

Máy chủ đảm nhận:

- **Xác thực:** phiên lưu trên máy chủ (cookie `HttpOnly`, `Secure`, `SameSite=Lax`), mặc định hết hạn sau 12 giờ. Đăng xuất, vô hiệu hoá tài khoản hoặc "Thu hồi phiên" có hiệu lực ngay.
- **Đọc theo quyền:** mỗi người chỉ nhận dữ liệu trong phạm vi được cấp, theo cùng hàm RBAC của ứng dụng (`src/lib/rbac.ts`). Ví dụ: nhân viên không nhận số liệu tài chính, trưởng phòng khác không nhận công thức Lab, tổ chức khác không thấy nhau.
- **Ghi có kiểm soát:** mọi thay đổi đi qua `POST /api/commit`. Máy chủ kiểm tra:
  - quyền theo từng bản ghi;
  - luồng trạng thái hợp lệ theo state machine (`src/lib/machines.ts`), không cho nhảy cóc;
  - quy tắc phê duyệt: người đề nghị không tự duyệt, chỉ người duyệt của bước hiện tại;
  - phân tách nhiệm vụ (SoD): IT không tự cấp vai trò BGĐ/tài chính, không ai tự nâng quyền mình;
  - khoá lạc quan theo `version`: ghi đè bản cũ trả lỗi 409, kiểm tra nguyên tử trong transaction.
- **Chuẩn hoá do máy chủ áp đặt:** `org_id`, `created_by`, `updated_by` và thời gian luôn theo phiên đăng nhập, không tin dữ liệu trình duyệt gửi lên.
- **Nhật ký append-only:** bảng `audit_trail` ghi mọi đăng nhập, đăng xuất, commit và lần bị từ chối quyền. Bảng `audit_trail` và nhật ký nghiệp vụ `audit_logs` có trigger chặn sửa/xoá.
- **Chống CSRF:** request ghi bắt buộc có header `x-mcc: 1` và origin trùng với tên miền ứng dụng.

## 2. Chạy thử trên máy

```bash
npm install
```

```bash
npm run dev:api
```

Lệnh `dev:api` build giao diện, tạo CSDL D1 cục bộ và chạy máy chủ tại http://127.0.0.1:8787. File `.dev.vars` (không đưa lên git) bật đăng nhập dev và cho phép nạp dữ liệu demo:

```
DEV_LOGIN=true
ALLOW_DEMO_SEED=true
```

Nạp dữ liệu demo vào CSDL cục bộ (chỉ làm được khi CSDL còn rỗng):

```bash
curl -X POST -H "x-mcc: 1" http://127.0.0.1:8787/api/setup/seed-demo
```

Mở http://127.0.0.1:8787 và chọn một mã người dùng ở mục "Đăng nhập dev": `coo`, `ceo`, `sales`, `staff`, `fin`, `lab`, `it`, `orgb`. Đăng nhập dev **chỉ hoạt động trên localhost**: máy chủ từ chối nếu tên miền không phải localhost, kể cả khi lỡ bật biến `DEV_LOGIN`.

## 3. Triển khai lên Cloudflare (production)

### Bước 1 — Tài khoản Cloudflare của công ty

```bash
npx wrangler login
```

### Bước 2 — Tạo cơ sở dữ liệu D1

```bash
npx wrangler d1 create mcc-prod
```

Chép `database_id` được in ra vào `wrangler.jsonc` (thay cho `00000000-...`), rồi tạo bảng:

```bash
npm run db:migrate:remote
```

### Bước 3 — Tạo ứng dụng đăng nhập SSO

**Google Workspace**

1. Vào Google Cloud Console → APIs & Services → OAuth consent screen. Chọn **Internal** để chỉ tài khoản trong công ty đăng nhập được.
2. Vào Credentials → Create credentials → OAuth client ID → loại **Web application**.
3. Mục Authorized redirect URIs: `https://<tên-miền-của-bạn>/auth/callback`.
4. Giữ `OIDC_ISSUER` là `https://accounts.google.com`.

**Microsoft 365 / Entra ID**

1. Vào Entra admin center → App registrations → New registration. Redirect URI loại Web: `https://<tên-miền>/auth/callback`.
2. Tạo client secret trong Certificates & secrets.
3. Trong `wrangler.jsonc`, đặt `OIDC_ISSUER` = `https://login.microsoftonline.com/<tenant-id>/v2.0` và `OIDC_PROVIDER_NAME` = `Microsoft 365`.

### Bước 4 — Khai báo bí mật (không ghi vào file)

```bash
npx wrangler secret put OIDC_CLIENT_ID
```

```bash
npx wrangler secret put OIDC_CLIENT_SECRET
```

```bash
npx wrangler secret put BOOTSTRAP_ADMIN_EMAIL
```

Trong `wrangler.jsonc`, đặt `ALLOWED_EMAIL_DOMAINS` thành tên miền email công ty (ví dụ `maria.vn`) để chặn mọi email ngoài.

### Bước 5 — Triển khai

```bash
npm run deploy
```

Gắn tên miền riêng trong Cloudflare dashboard: Workers & Pages → maria-command-center-app → Settings → Domains & Routes.

### Bước 6 — Người dùng đầu tiên

1. Người có email trùng `BOOTSTRAP_ADMIN_EMAIL` đăng nhập lần đầu. Hệ thống tạo tổ chức và tài khoản **Quản trị IT/Bảo mật**. Việc này chỉ xảy ra khi CSDL còn rỗng.
2. Quản trị IT vào **Quản trị → Người dùng** để mời từng người (email, đơn vị, vai trò). Người được mời đăng nhập lần đầu bằng SSO thì tài khoản tự chuyển sang "Hoạt động".
3. Vai trò **CEO, COO, Phê duyệt tài chính**: theo nguyên tắc phân tách nhiệm vụ, IT không cấp được qua giao diện. Người giữ tài khoản Cloudflare cấp trực tiếp trên CSDL theo quyết định của BGĐ:

```bash
npx wrangler d1 execute mcc-prod --remote --command "UPDATE records SET data = json_set(data, '$.roles', json_insert(json_extract(data, '$.roles'), '$[#]', json('{\"role\":\"CEO\",\"scope_type\":\"org\",\"scope_id\":\"' || org_id || '\"}')), '$.version', version + 1), version = version + 1 WHERE tbl = 'users' AND lower(json_extract(data, '$.email')) = 'ceo@ten-mien.vn'; INSERT INTO audit_trail (org_id, actor_id, action, detail, at) SELECT org_id, NULL, 'role.grant.db', '{\"role\":\"CEO\",\"email\":\"ceo@ten-mien.vn\",\"by\":\"BGD quyet dinh so ...\"}', datetime('now') FROM records WHERE tbl = 'users' AND lower(json_extract(data, '$.email')) = 'ceo@ten-mien.vn';"
```

Đổi `CEO` thành `COO` hoặc `FIN_APPROVER` tuỳ vai trò cần cấp, và ghi số quyết định của BGĐ vào trường `by`.

4. Nhập dữ liệu nền: phòng ban, danh mục, OKR, chính sách phê duyệt. Dùng màn hình Quản trị và các phân hệ, hoặc import CSV qua **Quản trị → Tích hợp**.

### Môi trường staging (khuyến nghị)

Tạo thêm một Worker và D1 riêng (ví dụ `mcc-staging`) để kiểm thử trước khi đưa bản mới lên production. Có thể đặt `ALLOW_DEMO_SEED=true` cho staging để nạp dữ liệu demo. Lưu ý: email trong dữ liệu demo là giả, nên muốn đăng nhập SSO thì phải sửa email của các tài khoản demo thành email thật.

### Bản demo tĩnh (giữ nguyên để giới thiệu)

```bash
npm run deploy:demo
```

Bản demo không có máy chủ. Giao diện tự phát hiện điều đó và chạy với dữ liệu trong trình duyệt như trước.

## 4. Sao lưu và khôi phục

- D1 có Time Travel: khôi phục CSDL về một thời điểm trong quá khứ (`npx wrangler d1 time-travel restore mcc-prod --timestamp=...`). Thời gian lưu giữ phụ thuộc gói Cloudflare; kiểm tra trong tài liệu Cloudflare D1 trước khi chốt RPO.
- Nên chạy thêm bản xuất định kỳ ra kho riêng:

```bash
npx wrangler d1 export mcc-prod --remote --output backup.sql
```

- Diễn tập khôi phục ở môi trường staging trước go-live và ghi lại kết quả.

## 5. Giới hạn hiện tại và bước tiếp theo

| Hạng mục | Hiện trạng | Hướng nâng cấp |
|---|---|---|
| Quy mô dữ liệu | Mỗi request đọc toàn bộ bản ghi của tổ chức. Phù hợp quy mô hàng chục nghìn bản ghi | Truy vấn theo bảng và phân trang tại máy chủ khi dữ liệu lớn |
| Quy tắc nghiệp vụ | Máy chủ kiểm tra quyền, luồng trạng thái, người thực hiện, phê duyệt, SoD và version. Các ràng buộc chi tiết (ví dụ bắt buộc có bằng chứng trước khi gửi nghiệm thu) vẫn kiểm tra ở giao diện | Chuyển toàn bộ guard của state machine sang máy chủ |
| Xác minh id_token | Kiểm tra issuer, audience, hạn dùng, nonce. Token nhận trực tiếp từ token endpoint qua TLS bằng client secret, đúng mục 3.1.3.7 của OIDC Core | Bổ sung kiểm chữ ký JWKS nếu chính sách bảo mật yêu cầu |
| MFA | Do nhà cung cấp SSO áp dụng (bật bắt buộc 2 lớp trong Google Admin / Entra Conditional Access) | — |
| Thông báo email/Zalo | Chưa gửi thật | Kết nối connector khi có phê duyệt |
| AI | Mô phỏng quy tắc | Kết nối model sau khi chốt nhà cung cấp và phân loại dữ liệu |
| Tích hợp MISA/OMS/WMS | Mô phỏng + import CSV | Adapter đọc API thật, chạy theo lịch (Cron Trigger) |

## 6. Kiểm thử đã chạy (máy cục bộ, `wrangler dev --local`)

23/23 kiểm thử bảo mật API đạt:

- Chưa đăng nhập → 401; thiếu header CSRF → 403.
- Nhân viên không nhận dữ liệu tài chính và việc ngoài phạm vi. Trưởng KD không nhận công thức Lab. IT không nhận dữ liệu nghiệp vụ. Org B không thấy dữ liệu MARIA.
- Bị chặn: nhân viên sửa việc ngoài phạm vi, tự nâng quyền CEO; IT cấp vai trò tài chính hoặc tự cấp quyền; sửa nhật ký audit; Org B sửa bản ghi MARIA; người đề nghị tự duyệt.
- Ghi đè version cũ → 409. Nhảy trạng thái sai luồng → 422.
- Máy chủ ép `org_id` và `created_by` theo phiên khi tạo bản ghi.
- Vô hiệu hoá tài khoản hoặc đăng xuất → phiên cũ bị từ chối ngay.

Ngoài ra đã kiểm tra:

- 72 màn hình × 8 vai trò ở chế độ máy chủ: không lỗi giao diện.
- Luồng phê duyệt nhiều bước và luồng nghiệm thu công việc qua giao diện: dữ liệu lưu trên máy chủ và còn nguyên sau khi tải lại trang.
