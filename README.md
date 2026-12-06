# NT Tech ATS – Hệ thống Quản lý Tuyển dụng Tự động chuẩn SOA

Hệ thống **Applicant Tracking System (ATS)** được thiết kế và triển khai chạy thật 100% (không mock) trên **Docker Compose**, tuân thủ nghiêm ngặt nguyên tắc **Database-per-Service** và kiến trúc hướng dịch vụ (**SOA**).

---

## 1. Sơ đồ kiến trúc SOA & Database-per-Service

| Thành phần | Công nghệ | Cổng | Database riêng (user cô lập quyền) | Vai trò chính |
|---|---|---|---|---|
| **Frontend SPA** | React 18 + Vite + Nginx | `:3000` | — | Giao diện đầy đủ cho 3 vai trò: `CANDIDATE`, `HR`, `INTERVIEWER` + trang phản hồi Offer công khai |
| **API Gateway** | Node.js + Express Proxy | `:8080` | — | Điểm vào duy nhất, verify JWT, phân quyền, Swagger UI (`/api/docs`) |
| **Auth Service** | Node.js + bcrypt + JWT | `3001` (internal) | `auth_db` (`auth_user`) | Đăng ký/đăng nhập, Access + Refresh Token rotation (chống dùng lại token) |
| **Job Posting Service** | Node.js + node-cron | `3002` (internal) | `job_db` (`job_user`) | CRUD tin tuyển dụng (`DRAFT`/`OPEN`/`CLOSED`), lọc kỹ năng/địa điểm/lương phân trang ở DB, cron tự đóng tin quá hạn |
| **Candidate & Application Service** | Node.js + Multer + MinIO | `3003` (internal) | `candidate_db` (`candidate_user`) | Kiểm tra magic bytes `%PDF-`, upload MinIO, bắn `cv.uploaded`, trả ngay `202 Accepted`, tính `matchingScore` |
| **CV Parser Worker** | **Python 3.12 + PyMuPDF + Regex** | Worker | Stateless | Nghe `cv.uploaded`, tải PDF từ MinIO, bóc tách tiếng Việt/Anh thành JSON chuẩn, đẩy `cv.parsed` hoặc `cv.parse_failed` (DLQ) |
| **Interview Scheduling Service** | Node.js + PostgreSQL GiST | `3004` (internal) | `interview_db` (`interview_user`) | Quản lý lịch rảnh, chống trùng lịch ở mức DB (`EXCLUDE USING gist`), sinh file lịch chuẩn `.ics` |
| **Evaluation & Offer Service** | Node.js + **Puppeteer/Chromium** | `3005` (internal) | `offer_db` (`offer_user`) | Bảng điểm phỏng vấn đa tiêu chí, render **PDF Offer Letter thật**, lưu MinIO, tạo link token 1 lần (hết hạn 7 ngày) |
| **Notification Service** | Node.js + Nodemailer | `3006` (internal) | `notification_db` (`notification_user`) | Lắng nghe RabbitMQ, gửi email thật qua SMTP (Gmail App Password hoặc MailHog) và lưu `email_logs` |
| **RabbitMQ** | RabbitMQ 3.13 Management | `:5672` / UI `:15672` | — | Exchange `ats.events`, retry queue có TTL và Dead Letter Queue (`*.dlq`, `cv.parse_failed`) |
| **MinIO** | MinIO S3 Object Storage | `:9000` / Console `:9001` | — | Bucket `ats-files` lưu toàn bộ CV `.pdf` và Offer Letter `.pdf` |
| **MailHog** | MailHog SMTP + Web UI | `:1025` / UI `:8025` | — | Bắt và hiển thị toàn bộ email thật (kèm file `.ics` và PDF Offer) khi chạy local |

> **Cô lập Database thật ở mức PostgreSQL (`infra/postgres/init.sql`)**: Mỗi service kết nối bằng một PostgreSQL user riêng và đã `REVOKE CONNECT ... FROM PUBLIC`, đảm bảo tuyệt đối không service nào truy cập chéo bảng của service khác. Mọi giao tiếp liên dịch vụ chỉ đi qua **REST nội bộ** hoặc **RabbitMQ** (kèm mẫu **Transactional Outbox** chống mất sự kiện).

---

## 2. Khởi chạy bằng 1 lệnh Docker Compose

```powershell
cd D:\ats-soa-system
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
docker compose up -d --build
```

### Các địa chỉ truy cập sau khi chạy

- **Giao diện Web ATS (React)**: http://localhost:3000
- **Swagger / OpenAPI Docs**: http://localhost:8080/api/docs
- **MailHog (xem email thật + file `.ics` + PDF Offer)**: http://localhost:8025
- **RabbitMQ Management** (`ats` / `ats_pass`): http://localhost:15672
- **MinIO Console** (`minioadmin` / `minioadmin123`): http://localhost:9001
- **Postman Collection**: `postman/ATS-SOA.postman_collection.json`

### Tài khoản mẫu được seed sẵn

| Vai trò | Email | Mật khẩu |
|---|---|---|
| **HR** | `hr@ats.local` | `Hr@123456` |
| **Interviewer 1** | `interviewer@ats.local` | `Interviewer@123` |
| **Interviewer 2** | `interviewer2@ats.local` | `Interviewer@123` |
| **Candidate** | `candidate@ats.local` | `Candidate@123` |

---

## 3. Cấu hình gửi Email thật tới Gmail cá nhân

Mặc định `.env` trỏ tới `mailhog:1025` để xem ngay trên http://localhost:8025 mà không cần cấu hình gì thêm. Khi muốn gửi email thật ra hộp thư Gmail:

1. Bật xác thực 2 bước trên tài khoản Google → tạo **App Password** (16 ký tự).
2. Cập nhật trong file `.env`:
   ```env
   SMTP_HOST=smtp.gmail.com
   SMTP_PORT=465
   SMTP_SECURE=true
   SMTP_USER=youraccount@gmail.com
   SMTP_PASS=xxxx xxxx xxxx xxxx
   MAIL_FROM_ADDRESS=youraccount@gmail.com
   ```
3. Khởi động lại Notification Service:
   ```powershell
   docker compose up -d notification-service
   ```

---

## 4. Kiểm thử tự động 3 luồng End-to-End

Chạy script kiểm thử toàn trình (tự sinh CV PDF thật → nộp nhận `202 Accepted` → chờ Python Worker bóc tách & chấm `matchingScore` → đặt lịch phỏng vấn & kiểm tra chặn trùng giờ `409` + tải `.ics` → chấm điểm phỏng vấn → render PDF Offer lên MinIO → bấm link token 1 lần chuyển sang `HIRED` → đối chiếu `email_logs` & MailHog):

```powershell
node scripts/e2e-test.mjs
```
