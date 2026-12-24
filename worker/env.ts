// Kiểu tối thiểu cho Cloudflare D1 / assets (tránh phụ thuộc thêm gói types).
export interface D1Result<T = Record<string, any>> { results: T[]; success: boolean; meta?: any }
export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement
  first<T = Record<string, any>>(): Promise<T | null>
  all<T = Record<string, any>>(): Promise<D1Result<T>>
  run(): Promise<D1Result>
}
export interface D1Database {
  prepare(sql: string): D1PreparedStatement
  batch(stmts: D1PreparedStatement[]): Promise<D1Result[]>
}

export interface Env {
  DB: D1Database
  ASSETS: { fetch(req: Request): Promise<Response> }
  /** Ví dụ https://accounts.google.com hoặc https://login.microsoftonline.com/<tenant-id>/v2.0 */
  OIDC_ISSUER?: string
  OIDC_CLIENT_ID?: string
  OIDC_CLIENT_SECRET?: string
  /** Tên hiển thị trên nút đăng nhập, ví dụ "Google Workspace" */
  OIDC_PROVIDER_NAME?: string
  /** Danh sách tên miền email được phép, phân tách bằng dấu phẩy, ví dụ "maria.vn" */
  ALLOWED_EMAIL_DOMAINS?: string
  /** Email quản trị đầu tiên — chỉ dùng khi CSDL chưa có tài khoản nào */
  BOOTSTRAP_ADMIN_EMAIL?: string
  BOOTSTRAP_ORG_NAME?: string
  /** "true" chỉ ở máy dev (localhost): cho phép đăng nhập nhanh theo mã người dùng */
  DEV_LOGIN?: string
  /** "true" để cho phép nạp dữ liệu demo vào CSDL rỗng (staging) */
  ALLOW_DEMO_SEED?: string
  SESSION_TTL_HOURS?: string
}
