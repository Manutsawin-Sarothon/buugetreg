# buugetreg 2.1.1

หน้าแรกเป็นระบบ Login เข้า **BUU REG จริงผ่าน adapter v1.1** รองรับเว็บบน Vercel แล้ว ไม่จำกัดไว้เฉพาะ localhost อีกต่อไป ยังไม่ใช่ SSO อย่างเป็นทางการของมหาวิทยาลัย

## การใช้งาน

เปิด https://buugetreg.vercel.app/ กรอกบัญชี/รหัสผ่านเดียวกับ REG จากนั้นระบบจะดึงตารางเทอมปัจจุบันที่ตรวจสอบหัวข้อ HTML แล้วให้ทันที มี Week/List/Today, รายวิชา, เปลี่ยนเทอม, Light/Dark, ภาษาไทย/อังกฤษ และ JSON/.ics export เหมือนเดิม Import JSON ยังเป็นตัวเลือกสำรอง

รหัสผ่านใช้เฉพาะคำขอ Login ไม่ลงฐานข้อมูล, URL, log หรือ LocalStorage ช่อง password ถูกล้างหลัง submit และ mutation variables ถูกล้างเมื่อคำขอจบ REG Cookie jar ถูกเข้ารหัสฝั่ง server และแยกตาม Session ของแต่ละผู้ใช้

## Architecture บน Vercel

- Frontend: React + TypeScript + Vite, TanStack Query, Tailwind, Radix/shadcn-style UI, Motion, Lucide
- `api/buu/[action].js`: Node.js Function เรียก HTTP handler เดียวกับ local backend
- `src/asp-reg-client.mjs`: ฟอร์ม Login / checki / x1 / REG Cookie / HTML parser เดิมจาก v1.1 ไม่ได้แทนด้วย API ปลอม
- `src/blob-session-store.mjs`: private Vercel Blob, AES-256-GCM, random IV และ AAD ผูกกับ session path, origin reads แบบ `useCache:false`, ETag compare-and-swap และ fencing lease ป้องกันคำขอข้าม instances
- Region: Singapore (`sin1`) ทั้ง Functions และ private session store
- Browser เก็บเฉพาะ random session ID ใน Secure/HttpOnly/SameSite=Strict Cookie; CSRF token อยู่ใน memory
- Session อายุคงที่ 15 นาที, Logout ทำ durable revocation และลบ REG Cookie jar ทันที แม้มีคำขอค้างอยู่ก็ไม่สามารถบันทึกคืนหลัง Logout ได้
- Distributed rate limiting: 5 Login attempts/IP/15 นาที และ 120 API requests/IP/นาที; ตัวนับเก็บเฉพาะ HMAC ของ IP
- Daily maintenance ลบ encrypted records เกิน 24 ชั่วโมงจาก private storage; session หมดสิทธิ์เข้าถึงทันทีที่ครบ 15 นาที แม้ยังไม่ถึงรอบ physical cleanup

Blob เป็น private object storage ที่รองรับ conditional writes จึงใช้กับ session ของโครงการขนาดเล็กได้ ออกแบบให้ fail closed เมื่อ storage ใช้ไม่ได้ การใช้งานมากขึ้นควรประเมินต้นทุน/latency ของ Blob operations และย้ายไป Redis ที่รองรับ TTL/atomic locking โดยคง store interface เดิม

## Environment บน Vercel

ตั้งค่าใน Vercel เท่านั้น อย่าใส่ใน Source หรือใช้ชื่อขึ้นต้น `VITE_`:

| Variable | ค่า |
|---|---|
| PUBLIC_ORIGIN | https://buugetreg.vercel.app |
| ENABLE_REG_LOGIN | 1 |
| BLOB_READ_WRITE_TOKEN | Inject จาก private Vercel Blob store |
| SESSION_ENCRYPTION_KEY | 32 random bytes, Base64 encoded |
| CRON_SECRET | Random maintenance secret |

ค่า `PUBLIC_ORIGIN` ต้องตรงกับโดเมนที่ใช้ Login; Host และ Origin ยังถูกตรวจตรงตัว การเปิดผ่าน deployment URL/alias อื่นจะไม่รับ Login จนตั้ง origin ให้ตรง ใช้ canonical URL ด้านบน

## วิธีรันบน Windows

ติดตั้ง Node.js 24 LTS แตก ZIP แล้วเปิด PowerShell ในโฟลเดอร์ที่มี package.json

```powershell
npm ci
Copy-Item .env.example .env
npm run build
npm start
```

เปิด **http://localhost:8787** บนเครื่องตัวเอง ใช้ in-memory session store สำหรับ local development โดยไม่ต้องใช้ production secrets

```powershell
npm test
npm run build
```

`npm run dev` ใช้พัฒนา UI ด้วย Vite เท่านั้น; ทดสอบ Login บนเครื่องผ่าน `npm run dev:local` ซึ่ง Build แล้วรัน Node backend ที่พอร์ต 8787 หรือใช้ Vercel dev หลังเชื่อม environment ของตนเอง

## โครงสร้างที่เกี่ยวข้อง

```text
api/buu/[action].js              Production Function
api/maintenance/sessions.js      Protected cleanup / read-only REG connectivity check
frontend/components/LoginForm.tsx Real credential form shared by homepage/dialog
frontend/App.tsx                 Login-first UI + existing timetable product
frontend/api.ts                  Same-origin API; no localhost-only frontend gate
src/server.mjs                  Shared HTTP API handler + optional local HTTP server
src/blob-session-store.mjs       Encrypted distributed session/rate-limit store
src/session-store.mjs            Original local test/dev session interface
src/asp-reg-client.mjs           Original v1.1 REG login/data integration
src/timetable-*.mjs              Existing parsing, normalized data and term checks
shared/                         JSON validation, calendar export and layout
tests/                          Original tests + cloud/session/security/frontend tests
```

## เลือกเทอม

คงการตามลิงก์ที่ REG สร้างจริง ไม่รับ studentid/studentname/firstday จาก Frontend ตรวจปีและภาคเรียนจาก HTML จริงก่อนคืนข้อมูล `TERM_RESPONSE_MISMATCH` และ `TERM_UNVERIFIED` ไม่ถูกแปลงเป็นตารางว่างหรือข้อมูลสำเร็จ `firstday` คงค่าจากลิงก์จริง ตารางอาจเป็นคาบของสัปดาห์ที่ REG ตอบกลับ ต้องเทียบกับ REG เมื่อใช้งานจริง

## ข้อมูลตัวอย่าง

ปุ่มลองดูตารางตัวอย่างใช้ synthetic fixture 9 วิชา / 13 คาบ มีป้าย TEST DATA เสมอ ไม่ใช่การทดสอบ Login จริง

## Import/Export

รองรับ normalized JSON schemaVersion 1.0 ของ v1.1 ขนาดไม่เกิน 2 MB; ตัดฟิลด์นอก whitelist, ตรวจวัน/เวลา/เทอม ถ้าไฟล์เก่าไม่มีเทอม ให้ผู้ใช้ใส่ label เองโดยไม่อ้างว่าได้รับการยืนยันจาก REG

Export .ics ต้องระบุวันเปิด/ปิดการเรียนจริง แปลงเวลา Asia/Bangkok เป็น UTC และสร้าง weekly recurrence; ไม่มีการเดาวันเปิดเทอม วันหยุด หรือสัปดาห์สอบ

## สถานะการตรวจสอบ

Tests ครอบคลุม original v1.1 login/x1/parser, public API, cloud store ข้าม instances, revocation ขณะคำขอค้าง, distributed rate limit, encryption tamper protection, CSRF/Host, frontend form และการสลับเทอม รายละเอียดใน docs/VERIFICATION.md

การผ่าน tests ไม่เท่ากับการ Login ด้วยบัญชีนิสิตจริง ตรวจสอบผล live ที่ docs/DEPLOYMENT.md; ไม่ใส่บัญชีหรือรหัสผ่านจริงลงใน Tests

## 2.1.1: แก้ดึงตารางหลัง Login บน Vercel

ตัดเฉพาะ routing query `action` ที่มีหนึ่งค่าและตรงกับ path ของ Vercel dynamic route ก่อนตรวจ API parameters ทำให้ timetable-normalized/timetable-terms/timetable-term ไม่ถูกปฏิเสธด้วย INVALID_INPUT โดยยังตรวจ identity parameters และ query ซ้ำเหมือนเดิม หน้าดึงข้อมูลล้มเหลวจะไม่รายงานว่าไม่มีคาบเรียนอีกต่อไป
