# MARIA Command Center — bản demo

Hệ điều hành quản trị cho Công ty Mỹ phẩm MARIA, xây theo **Đặc tả phần mềm V2.0** (18 phân hệ · 200 chức năng CC · 66 màn hình UI + màn hình nền tảng UI-G).

> ⚠️ **Bản demo — dữ liệu giả lập.** Mọi số liệu, tên người, nhà cung cấp là synthetic; không phải số liệu thật. Không dùng làm production.

## Dùng thử
- Không cần đăng nhập. Đổi **vai trò demo** ở góc trên phải (CEO, COO, trưởng phòng, nhân viên, IT admin, người dùng tổ chức khác…) để thấy phân quyền thay đổi.
- Trang **Hướng dẫn demo** (`/guide`) liệt kê 12 kịch bản kiểm thử nhanh.
- Trang **Traceability** (`/trace`) ánh xạ 200 CC → màn hình/route; xuất CSV.
- Dữ liệu lưu trong trình duyệt (localStorage). Nút ↺ khôi phục dữ liệu mẫu.

## Phạm vi đã dựng
| Mã | Phân hệ | Route chính |
|---|---|---|
| 01 | Tổng quan điều hành | `/dashboard/ceo`, `/dashboard/coo`, `/dashboard/departments/:id`, `/dashboard/commercial`, `/dashboard/settings` |
| 02 | Chiến lược | `/strategy/map`, `/strategy/goals`, `/strategy/reviews` |
| 03 | OKRs | `/okrs/tree`, `/okrs/objectives/:id`, `/okrs/new`, `/okrs/review` |
| 04 | Công việc | `/tasks/my`, `/tasks/board`, `/tasks/:id`, `/tasks/new`, `/tasks/calendar` |
| 05 | Dự án | `/projects`, `/projects/:id`, `/projects/:id/gantt`, `/projects/:id/review` |
| 06 | Phòng ban | `/departments`, `/departments/:id`, `/departments/:id/review` |
| 07 | Kế hoạch liên phòng | `/planning`, `/planning/:id`, `/planning/requests` |
| 08 | Họp & quyết định | `/meetings`, `/meetings/:id`, `/meetings/decisions` |
| 09 | Báo cáo | `/reports`, `/reports/:id`, `/reports/templates` |
| 10 | Phê duyệt | `/approvals/inbox`, `/approvals/:id`, `/approvals/new`, `/approvals/policies` |
| 11 | Rủi ro cảnh báo | `/risks/alerts`, `/risks/register`, `/risks/alerts/:id`, `/risks/rules` |
| 12 | Sự cố & cải tiến | `/incidents`, `/incidents/:id`, `/incidents/improvements` |
| 13 | Tài chính quản trị | `/finance`, `/finance/cash`, `/finance/budgets`, `/finance/profitability` |
| 14 | Hiệu suất quản lý | `/performance`, `/performance/:id`, `/performance/reviews` |
| 15 | Quy trình tri thức | `/knowledge`, `/knowledge/:id`, `/knowledge/editor`, `/knowledge/ask` |
| 16 | Trợ lý AI | `/ai`, `/ai/briefing`, `/ai/drafts`, `/ai/scenarios` |
| 17 | Thông báo | `/notifications`, `/notifications/settings` |
| 18 | Quản trị hệ thống | `/admin/users`, `/admin/config`, `/admin/integrations`, `/admin/operations`, `/admin/ai` |

## Luật nghiệp vụ được thực thi (ví dụ)
- **State machine** cho task, project, OKR, approval, alert, incident, document, report, plan, decision… — mọi chuyển trạng thái qua service, có audit + outbox; không PATCH status trực tiếp.
- **Optimistic lock** (409 khi sai version), **Idempotency-Key** (bấm lại không tạo trùng), **lý do bắt buộc** cho trả lại/từ chối/huỷ.
- **RBAC deny-by-default** + scope phòng ban; Lab độc lập; IT admin không có quyền dữ liệu nghiệp vụ; tách tenant theo `org_id` ở tầng đọc.
- **Separation of duties**: không tự duyệt, reviewer ≠ owner, verifier ≠ owner.
- **Dữ liệu thiếu ≠ 0**; stale hiển thị cảnh báo; health score báo "chưa đủ dữ liệu" khi coverage thấp; critical alert luôn nổi bật.
- **OKR**: tăng `(actual−baseline)/(target−baseline)`, giảm theo hướng ngược; fixture 60→95 actual 85 = 71,43%.
- **Họp → việc**: biên bản nháp không giao việc; tạo đúng một lần theo action key.
- **Kế hoạch upstream đổi** → sinh yêu cầu đánh giá ảnh hưởng, không sửa downstream.
- **Cảnh báo**: dedupe theo rule/entity/window; nguồn stale → data-quality alert; rule thiếu ngưỡng tự tắt.
- **AI**: chỉ đọc nguồn có quyền, dẫn nguồn, từ chối tool nguy hiểm, bỏ qua prompt injection, chỉ tạo NHÁP.

## Phát triển
```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # tsc + vite build → dist/
npx wrangler deploy  # Cloudflare Workers static assets (wrangler.jsonc)
```

## Cấu trúc
```
src/lib/db.ts          tầng dữ liệu demo (UUID, org_id, version, audit, idempotency, lọc tenant)
src/lib/rbac.ts        phân quyền + scope
src/lib/machines.ts    state machines, định tuyến phê duyệt, snapshot báo cáo
src/lib/events.ts      outbox → notifications (dedupe, quiet hours, critical)
src/lib/seed.ts        dữ liệu giả lập 11 phòng ban, 2 tổ chức
src/pages/*            66 màn hình nghiệp vụ + UI-G
docs/spec/traceability.csv   200 CC → màn hình/route/test
docs/adr/0001-stack.md       quyết định kiến trúc bản demo
```

## Bản vận hành (backend + đăng nhập SSO)

Ngoài bản demo, dự án có backend thật: Cloudflare Worker (`worker/`) + CSDL D1 (`migrations/`) + đăng nhập SSO chuẩn OpenID Connect (Google Workspace / Microsoft 365). Máy chủ kiểm tra quyền, luồng trạng thái, phê duyệt, phân tách nhiệm vụ và version cho mọi thao tác, kèm nhật ký append-only. Giao diện tự nhận biết: có máy chủ thì yêu cầu đăng nhập, không có thì chạy chế độ demo.

- Chạy thử trên máy: `npm run dev:api`, xem chi tiết trong [docs/TRIEN_KHAI_VAN_HANH.md](docs/TRIEN_KHAI_VAN_HANH.md)
- Triển khai production: `npm run deploy`, theo các bước trong tài liệu trên
- Triển khai bản demo tĩnh: `npm run deploy:demo`

## Giới hạn & bước tiếp theo lên production
Xem `docs/adr/0001-stack.md`: chuyển service layer lên API + PostgreSQL/RLS, SSO/MFA, worker outbox, connector thật (MISA, OMS, WMS…), chọn nhà cung cấp AI, UAT theo checklist mục 13 của đặc tả.
