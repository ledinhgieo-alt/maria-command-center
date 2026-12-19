# ADR 0001 — Stack cho bản demo MARIA Command Center

- Trạng thái: Đề xuất (demo) — cần xác nhận khi kickoff
- Ngày: 19/12/2026

## Bối cảnh
Đặc tả V2.0 đề xuất Next.js + PostgreSQL + worker outbox. Yêu cầu hiện tại là một **bản demo chạy thử không cần đăng nhập**, triển khai trên Cloudflare.

## Quyết định
- SPA **React 19 + TypeScript (strict) + Vite 6 + Tailwind 3 + Recharts + lucide-react**, router `react-router-dom` 6.
- Tầng dữ liệu demo (`src/lib/db.ts`) mô phỏng contract của PostgreSQL: UUID, `org_id`, `version` (optimistic lock → 409), audit append-only có redaction, transactional outbox + consumer dedupe, idempotency key, lọc tenant ở tầng đọc (tương đương RLS).
- Service layer (`src/lib/machines.ts`, `src/lib/rbac.ts`) giữ toàn bộ state machine và kiểm quyền deny-by-default — UI không PATCH status trực tiếp.
- Triển khai tĩnh trên **Cloudflare Workers Static Assets** (`wrangler.jsonc`, SPA fallback).
- AI: **chế độ mô phỏng quy tắc** — chưa chọn nhà cung cấp model (cần ADR + phân loại dữ liệu).

## Hệ quả
- Dữ liệu lưu `localStorage` của từng trình duyệt; không chia sẻ giữa người dùng; nút ↺ khôi phục seed.
- Không có bảo mật thực ở client — RBAC trong demo chỉ để minh hoạ luật. Production phải chuyển service layer lên API server + Postgres RLS + SSO/MFA.
- Lộ trình production: tách `packages/domain` từ `src/lib`, thêm API `/api/v1` (Zod/OpenAPI), migrations SQL, worker outbox (SKIP LOCKED), Playwright E2E.
