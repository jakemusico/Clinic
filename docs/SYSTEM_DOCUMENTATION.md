# Smart Campus Clinic System — System Documentation

**FSUU Morelos Campus — College of Nursing & School of Dentistry**

Version 1.0 — generated from the actual codebase (`backend/` Laravel API, `frontend/` React SPA).

---

## Table of Contents

1. [System Overview & Architecture](#1-system-overview--architecture)
2. [User Roles & Access Control](#2-user-roles--access-control)
3. [Core System Modules & Features](#3-core-system-modules--features)
4. [Database Schema (Data Dictionary)](#4-database-schema-data-dictionary)
5. [REST API Endpoints Reference](#5-rest-api-endpoints-reference)
6. [Frontend Structure & UI/UX Features](#6-frontend-structure--uiux-features)
7. [Deployment & Environment Setup Guide](#7-deployment--environment-setup-guide)

---

## 1. System Overview & Architecture

### 1.1 Purpose

The Smart Campus Clinic System is a web-based clinic management platform for the FSUU (Farrow Memorial Colleges) Morelos Campus. It serves two distinct user populations through a single application:

- **Clinic personnel** (nurse, dentist, administrator) who manage appointments, consultations, dental charts, inventory, reports, announcements, and live chat support.
- **Campus community members** (students and faculty/staff) who book appointments, view their own medical and dental records, receive notifications, and use a rule-based Help Assistant.

### 1.2 Technology Stack

| Layer | Technology |
|---|---|
| Frontend | React 18 + Vite, React Router, Axios, `react-hot-toast` |
| Backend | Laravel 12 (PHP 8.2), REST API under `/api` |
| Database | MySQL 8 / MariaDB |
| Auth | Laravel Sanctum personal access tokens (720-minute expiry), Google OAuth via Laravel Socialite, session-free SPA flow |
| Email | SMTP (Brevo-compatible) for password-reset mail |
| Deployment | Backend: Docker (`php:8.2-apache`) on Render; Frontend: Vercel (static build + rewrite proxy) |

### 1.3 High-Level Architecture

```
┌─────────────────┐      HTTPS/JSON       ┌──────────────────────┐
│  React SPA      │ ───────────────────► │  Laravel REST API    │
│  (Vercel)       │  Bearer token (Sanctum)│  (Render / Docker)  │
│  Vite build     │                       │  PHP 8.2 + Apache    │
└─────────────────┘                       └─────────┬────────────┘
        ▲                                            │ Eloquent / Query Builder
        │ static assets                               ▼
        │                                    ┌──────────────┐
        └────────────────────────────────────│   MySQL 8    │
                                             └──────────────┘
External services:
  • Google OAuth 2.0  (login restricted to @urios.edu.ph accounts)
  • SMTP / Brevo      (branded password-reset emails)
```

### 1.4 Data Flow

1. The React client stores the Sanctum token returned by `POST /api/auth/login` (or the Google OAuth `complete` exchange) and attaches it as `Authorization: Bearer <token>` on every API call via the shared Axios instance (`frontend/src/api/axios.js`).
2. Requests pass through middleware groups defined in `backend/routes/api.php`: `auth:sanctum` → `active` (account must be active) → `password.changed` (admin-issued temporary passwords must be changed first), then route-level `role:` middleware.
3. Controllers use Eloquent models with eager loading and constrained `select()` column lists; hot dashboard endpoints additionally use `Cache::remember` for stock/stat snapshots.
4. Mutations write audit entries via `AuditLogger`, invalidate the frontend `referenceCache`, and trigger in-app `notifications` rows that the client polls (`GET /api/notifications/poll?since=`, badge counters via `GET /api/counters`).
5. Outbound email (password reset) is sent synchronously through Laravel Mail/SMTP; appointment reminders are driven by scheduled console commands (`php artisan schedule:run` every minute in production).

### 1.5 Request Lifecycle Notes

- **Token expiry:** Sanctum tokens expire after `SANCTUM_EXPIRATION_MINUTES` (default **720 minutes / 12 hours**).
- **Throttling:** dedicated rate limiters exist for `login`, `register`, `oauth`, `booking`, `chatbot`, `chat-send`, `announce`, and `forgot-password`/`reset-password`.
- **CORS:** `config/cors.php` allows the configured `FRONTEND_URL` plus explicit private-LAN origins for on-campus development.

---

## 2. User Roles & Access Control

### 2.1 Role Model

Roles are database-driven (`roles` table) and referenced by `users.role_id`. The canonical slugs are resolved in `App\Support\Roles`, which normalizes legacy aliases (`nurse` → `clinic_staff`, `faculty` → `faculty_staff`).

| Slug (`users.role`) | Display Name | Description (seeded) |
|---|---|---|
| `admin` | Admin | System Administrator with full management access |
| `clinic_staff` | Nurse | Clinic Nurse and Health Personnel |
| `dentist` | Dentist | Clinic Dental Health Professional |
| `student` | Student | Enrolled Student Patient |
| `faculty_staff` | Faculty / Staff | University Faculty or Non-Teaching Staff Patient |

Seeded role IDs: Admin=1, Nurse=2, Dentist=3, Student=4, Faculty/Staff=5.

### 2.2 Authorization Rules

`App\Support\Roles` is the single source of truth:

- **Medical vs. dental scoping:** the nurse may only create/view *medical* consultations and records; the dentist only *dental* ones; the admin may do both. This is enforced inside `ClinicRecordController` / `DentalConsultationController` and in dispensing/report queries.
- **Patient roles** (`student`, `faculty_staff`) may only access their own records, appointments, and notifications.
- Route-level enforcement uses the `role:` middleware (`EnsureRole`), an allow-list check that refuses unknown/missing roles.

### 2.3 Authentication Flows

**Standard login** — `POST /api/auth/login` (throttled). Validates credentials, issues a Sanctum token, returns the user payload. Registration (`POST /api/auth/register`) is throttled and creates a `student`/`faculty_staff` account with `has_password = true` and `terms_accepted_at` recorded.

**First-login password policy** — `users.must_change_password` forces newly created/admin-issued accounts through `/change-password` before any other API route works (`password.changed` middleware); only `auth/change-password` and `auth/logout` remain reachable.

**Google OAuth** — `GET /api/auth/google/redirect` → Google → `GET /api/auth/google/callback` → `POST /api/auth/google/complete`. Restricted to `@urios.edu.ph` accounts. New Google users are created with `has_password = false`, receive an in-app security notification ("Set Your Account Password"), and see a dashboard banner prompting them to set a local password. The first local password may be set without a current password; subsequent changes require the current password (`users.has_password` flag).

**Password reset** — `POST /api/auth/forgot-password` returns a generic response (no email enumeration), creates a hashed token in `password_reset_tokens` valid for 60 minutes, and emails a branded reset link. `POST /api/auth/reset-password` validates the token, applies the shared password policy (`min 8, mixed case, numbers, symbols`), sets `has_password = true`, clears `must_change_password`, marks the security notification read, deletes the token, and revokes all Sanctum tokens.

### 2.4 Route Guards (Frontend)

`App.jsx` wraps protected routes in an auth guard that checks the stored token/user; `DashboardLayout`/`DashboardShell` renders role-specific navigation. Unauthenticated users are redirected to `/login`. Role mismatches are additionally enforced server-side by `role:` middleware — the frontend guard is UX only.

---

## 3. Core System Modules & Features

### 3.1 Dashboard & Analytics

Each role has a dedicated aggregated endpoint in `DashboardController` (`/api/dashboard/{admin|nurse|dentist|student}`) returning everything the dashboard needs in **one request**:

- **Admin:** today's appointments, consultations today, registered students, inventory alerts, unanswered chat conversations.
- **Nurse/clinic staff:** my appointments today, waiting patients, consultations completed, low-stock items.
- **Dentist:** dental appointment queue, today's dental consultations.
- **Student/Faculty:** upcoming appointments, recent visits, announcements.

Shared widgets (`frontend/src/components/dashboard/`) render stat cards, visit-trend charts, frequent-symptom charts, queue tables, recent-visit/consultation tables, announcement and alert lists — all with skeleton loading states and `LoadError` retry cards.

### 3.2 People Directory & User Management

- **People Directory** (`/clinic/people`, `UserController@peopleList`/`personProfile`): searchable directory of students, faculty, and staff with profile views (demographics, medical access flags, records summary).
- **User Management** (admin only, `/admin/users`): CRUD on user accounts — create staff/student accounts, edit roles/sections, toggle `is_active`, reset `must_change_password`.
- **Sections & grade levels** (`SectionController`): admin-managed sections/strands used in registration and people filters; public `grade-levels`/`sections`/`roles` endpoints feed the registration form.

### 3.3 Medical Consultations & Medical Records

- **Consultations** (`/clinic/consultations`, `ClinicRecordController`): nurse-scoped creation of visit records capturing chief complaint, complaint category (FK to `complaint_categories`), symptoms, assessment, diagnosis, prescription, treatment, vitals, service name, and visit date. Supports filtering by patient/date/status.
- **Patient Records** (`/clinic/records`, `PatientRecordsPage`): longitudinal medical record per patient; patients see their own via `MyRecordsPage`.
- **Complaint categories**: admin-managed typed categories (FK-enforced on consultations, with a backfill migration for legacy rows).

### 3.4 Dental Module

- **Dental appointments** (`DentalAppointmentsPage`) share the appointment engine with `appointment_type` distinguishing dental bookings; the dentist dashboard and schedule filter accordingly.
- **Dental consultations** (`DentalConsultationController`): odontogram-linked records — reason for visit, vitals, complaint category, affected teeth, findings, diagnosis, treatment, recommendations, staff notes.
- **Dental chart** (`DentalChartController`, `dental_charts` + `dental_chart_teeth`): per-patient odontogram; `POST /api/dental/chart/{patientId}/tooth` updates a single tooth's condition/notes.

### 3.5 Appointment Scheduling & Slots

- **Scheduling model:** `clinic_staff_schedules` defines each staff member's weekly working hours (`day_of_week`, `start_time`, `end_time`, `is_available`); `clinic_staff_unavailability` blackouts specific dates. Overlapping schedule rows are prevented by validation and a cleanup migration.
- **Slot engine:** `ClinicStaffScheduleController@slots`/`availableDates` computes bookable slots per staff/date; `POST /api/appointments` is throttled (`booking`) and validates against unavailability and existing bookings.
- **Lifecycle:** statuses (scheduled → confirmed/in-progress/completed/cancelled), reschedule endpoint, `is_read` flags for staff, `reminder_24h_sent_at`/`reminder_1h_sent_at`/`reminder_30m_sent_at` columns support scheduled reminder notifications.

### 3.6 Clinic Inventory Management

Three-table stock model:

- `inventory_items` — item master (name, category, unit, reorder level, equipment status, location).
- `inventory_batches` — stock-in lots (batch number, supplier, quantity in/used, expiry).
- `inventory_transactions` — every stock movement (`type`: in/out/dispense, quantity, reason, linked consultation/patient for dispensing, `transaction_date`).

Features: dashboard with stock snapshots (server-cached), low-stock/reorder alerts, dispensable-item lookup for consultation forms, stock-in/out pages, full transaction ledger, item toggle (active), batch receiving. Dispensing deducts batch quantities and writes a transaction row atomically.

### 3.7 Reports & Data Export

`ReportController` (clinic_staff, dentist, admin): appointment summary, consultation summary, inventory summary, frequent-symptoms analysis, and chat statistics. `POST /reports/log-export` records export events. The Reports page renders summary tables/charts and supports printable/export views.

### 3.8 Notifications & Messaging

- **In-app notifications** (`notifications` table): typed, targeted (`target_type`/`target_id`, `action_url` deep links), read/unread states, mark-all-read, delete, broadcast `announce` endpoint (throttled), and a lightweight `poll?since=` endpoint used by the 10-second badge poller (paused on hidden tabs).
- **Live chat** (`conversations` + `messages`): student↔nurse and student↔dentist conversations with `client_id` deduplication, edit (`edited_at`), soft-delete (`deleted_at`), read receipts, typing/heartbeat presence (`last_active_at`), offline/auto-resolve settings, and per-role unread counters. Admin gets conversation statistics.
- **Counters** (`GET /api/counters`): single request returning notification, appointment-request, and chat badge counts for the header.

### 3.9 Help Assistant / Chatbot

`ChatbotController` implements a **rule-based** assistant (no external AI):

- `GET /chatbot/menu` and `/chatbot/category/{category}` serve browsable FAQ categories; `POST /chatbot/message` (throttled) performs keyword scoring against `chatbot_faqs.keywords`, logs the query to `chatbot_question_logs`, and returns the best answer plus its `category`.
- **First-aid module:** `SymptomFirstAidSeeder` seeds seven symptom FAQs (headache, toothache, fever/chills, foot/ankle sprain, stomach ache, sore throat/cough, minor cuts) under a `first-aid` category with `show_on_help = true`. When a first-aid answer is returned and live chat is enabled, the widget renders "+ Chat with Nurse" / "Chat with Dentist" escalation buttons.
- **Editable fallback:** `ChatbotController@fallbackResponse` reads `system_settings.chatbot_fallback_message`; admins edit it on `/chatbot/support?tab=settings`. Clinic contact placeholders (`{clinic_hotline}`, `{clinic_email}`, `{clinic_days}`, `{clinic_hours}`) are always appended dynamically; empty setting → built-in default.
- **Admin management:** FAQ CRUD/toggle/help-visibility and category CRUD under `/chatbot/support` (staff roles); usage statistics admin-only.

### 3.10 System Settings & Clinic Info

`system_settings` is a key-value store (`SystemSetting::getValue`) powering: clinic info (name, hotline, email, days, hours — used in chatbot fallback and public pages), terms & privacy text for registration (`GET /api/settings/{key}` is public for those keys), chatbot fallback message, chat availability windows, auto-resolve days, and offline message. Admin writes go through `PUT /api/admin/settings/{key}` (validated, audit-logged, cache-invalidated).

### 3.11 Supporting Features

- **Announcements** (`announcements` table + admin CRUD): targeted broadcasts rendered on dashboards and the notifications feed.
- **Calendar events** (`calendar_events`): admin-managed events with audience targeting and date ranges, shown in `AdminCalendarPage` and dashboard widgets.
- **Audit logs** (`audit_logs`): every admin mutation recorded with user, action, model, old/new values, IP, user agent; viewable at `/admin/audit-logs`.
- **Profile photos**: `POST/DELETE /api/profile/photo` stores avatars on the filesystem (`convert_user_avatars_to_files` migration).

---

## 4. Database Schema (Data Dictionary)

All tables below were verified against the live schema (`SHOW COLUMNS` / `Schema::getColumnListing`). Types are the MySQL declared types; "—" in Constraints means no explicit FK/PK beyond noted.

### 4.1 Identity & Access

**`users`** — central account table (patients and staff share it; `patients` holds clinical demographics).

| Column | Type | Constraints | Purpose |
|---|---|---|---|
| id | bigint unsigned | PK, AI | User ID |
| title | varchar | nullable | Honorific (Mr./Ms./Dr.) |
| name | varchar | | Full display name |
| first_name / middle_name / last_name / suffix | varchar | nullable | Name parts |
| date_of_birth | date | nullable | Birth date |
| sex | varchar | nullable | Sex at birth |
| email | varchar | unique | Login identifier |
| google_id | varchar | nullable, indexed | Google OAuth subject |
| avatar | varchar | nullable | Profile photo path |
| email_verified_at | timestamp | nullable | Verification stamp |
| password | varchar | | Bcrypt hash |
| has_password | boolean | default true | False for Google-only accounts until local password set |
| role_id | bigint unsigned | FK → roles.id | Role assignment |
| student_id | varchar | nullable | Student number / ID |
| department | varchar | nullable | Academic department |
| license_no / specialization | varchar | nullable | Dentist credentials |
| grade_level / section / school_year | varchar | nullable | Academic placement |
| contact_no / address / age | varchar/int | nullable | Contact details |
| is_active | boolean | default true | Account enabled flag |
| must_change_password | boolean | default false | Forces password change before API access |
| has_medical_access | boolean | default false | Grants clinical record visibility |
| remember_token | varchar | nullable | "Remember me" token |
| last_active_at | timestamp | nullable | Presence/chat heartbeat |
| terms_accepted_at | timestamp | nullable | Registration terms consent |
| created_at / updated_at | timestamp | | Audit timestamps |

**`roles`** — id (PK), name, slug (unique-ish; admin/clinic_staff/dentist/student/faculty_staff), description, timestamps.

**`patients`** — clinical profile, FK `user_id → users.id` (one-to-one).

| Column | Type | Purpose |
|---|---|---|
| user_id | bigint unsigned | FK → users.id |
| blood_type, allergies, current_medications, medical_conditions, medical_history, other_health_notes | text/varchar | Clinical history |
| date_of_birth, gender, age | date/varchar/int | Demographics (synced with users) |
| emergency_contact, emergency_name, emergency_relationship, emergency_contact_no, emergency_alt_contact | varchar | Emergency contacts |
| guardian_name, guardian_relationship, guardian_contact, guardian_email | varchar | Guardian info (minors) |

**`sections`** — id, grade_level, name, strand, timestamps (admin-managed class sections).

**`system_settings`** — id, `key` (unique), `value` (text), timestamps. Key-value store for clinic info, terms, chatbot settings, chat config.

**`personal_access_tokens`** — Sanctum tokens (tokenable_type/id, name, token hash, abilities, last_used_at, expires_at).

### 4.2 Scheduling

**`clinic_staff_schedules`** — id, user_id (FK staff), day_of_week (0–6), start_time, end_time, is_available, notes. Overlap-free working hours.

**`clinic_staff_unavailability`** — id, user_id, unavailable_date, reason. Date blackouts.

**`appointments`** — id, patient_id (FK users/patients), service_id (FK clinic_services), staff_id (FK users), appointment_type (medical/dental), scheduled_at, status, reminder_24h_sent_at / reminder_1h_sent_at / reminder_30m_sent_at (nullable timestamps), is_read, notes, cancellation_reason, timestamps. Composite indexes on (status, scheduled_at), (patient_id, scheduled_at).

**`calendar_events`** — id, title, type, start_date, end_date, start_time, end_time, all_day, description, audience, created_by, timestamps.

### 4.3 Clinical

**`clinic_records`** — medical consultations/records.

| Column group | Columns |
|---|---|
| Links | patient_id, appointment_id, service_name, created_by |
| Complaint | chief_complaint, complaint_category, complaint_category_id (FK complaint_categories), symptoms |
| Assessment | assessment, diagnosis, prescription, treatment, remarks, notes |
| Visit | visit_date, vitals |

**`dental_consultations`** — patient_id, appointment_id, service_name, created_by, consultation_date, status, reason_for_visit, vitals, complaint_category(+_id), affected_teeth, dental_findings, diagnosis, treatment_performed, recommendations, notes, staff_notes.

**`dental_charts`** — id, patient_id (unique per patient), timestamps.
**`dental_chart_teeth`** — id, dental_chart_id (FK), tooth_number, condition, notes, recorded_by. Odontogram rows.

**`complaint_categories`** — id, name, type (medical/dental), is_active, sort_order. FK target for consultation complaint fields.

**`clinic_services`** — id, name, care_type (medical/dental), description, duration_minutes, fee, is_active. Bookable service catalog.

### 4.4 Inventory

**`inventory_items`** — id, name, category, unit, reorder_level, is_active, equipment_status, location, description.
**`inventory_batches`** — id, item_id (FK), batch_no, supplier, quantity_in, quantity_used, expiry_date, received_date, received_by, notes.
**`inventory_transactions`** — id, item_id, batch_id, type (in/out/dispense/adjust), quantity, reason, consultation_type, consultation_id, patient_user_id, recorded_by, transaction_date, notes.

### 4.5 Communication & Engagement

**`notifications`** — id, user_id (recipient FK), title, message, type, target_type, target_id, is_read, action_url, timestamps. Indexes on (user_id, is_read, created_at).

**`announcements`** — id, title, message, audience, created_by, timestamps.

**`conversations`** — id, student_id (FK), staff_role (clinic_staff/dentist), status (open/resolved), last_message_at.
**`messages`** — id, conversation_id (FK), sender_id, client_id (client dedup), body, edited_at, read_at, deleted_at (soft delete), timestamps.

**`chatbot_categories`** — id, name, sort_order, is_active.
**`chatbot_faqs`** — id, question, answer, category (legacy string), category_id (FK chatbot_categories), keywords (comma list for scoring), sort_order, is_active, show_on_help.
**`chatbot_question_logs`** — id, faq_id, question, category, user_id. Usage analytics for unmatched/ matched queries.

### 4.6 Audit & Framework

**`audit_logs`** — id, user_id, action, model_type, model_id, old_values (json), new_values (json), ip_address, user_agent, timestamps.

Framework tables also present: `cache`, `cache_locks`, `jobs`, `job_batches`, `failed_jobs`, `sessions` (if used), `password_reset_tokens`.

---

## 5. REST API Endpoints Reference

Base URL: `/api`. Middleware abbreviations: **Pub** = public; **Auth** = `auth:sanctum` + `active` + `password.changed`; **Staff** = `role:clinic_staff,dentist,admin`; **Admin** = `role:admin`; **DocStaff** = `role:clinic_staff,dentist`.

### 5.1 Authentication (public)

| Method | Endpoint | Middleware | Description |
|---|---|---|---|
| POST | `/auth/register` | throttle:register | Register student/faculty account |
| POST | `/auth/login` | throttle:login | Email+password login → Sanctum token |
| GET | `/auth/google/redirect` | throttle:oauth | Start Google OAuth |
| GET | `/auth/google/callback` | throttle:oauth | Google callback |
| POST | `/auth/google/complete` | throttle:oauth | Complete OAuth → token (+ pending-signup flow) |
| POST | `/auth/forgot-password` | throttle:5,1 | Request reset email (generic response) |
| POST | `/auth/reset-password` | throttle:10,1 | Consume reset token, set new password |

### 5.2 Session & Profile (Auth)

| Method | Endpoint | Description |
|---|---|---|
| POST | `/auth/logout` | Revoke current token |
| GET | `/auth/me` | Current user payload |
| PUT | `/auth/profile` / PATCH | Update own profile |
| POST | `/auth/change-password` | Change/set password (policy-enforced) |
| GET/PUT/PATCH | `/profile` | Profile read/update |
| POST/DELETE | `/profile/photo` | Upload/remove avatar |

### 5.3 Public Reference Data

| Method | Endpoint | Description |
|---|---|---|
| GET | `/settings/{key}` | Public setting read (terms/privacy/clinic info) |
| GET | `/grade-levels`, `/sections`, `/roles` | Registration dropdown data |

### 5.4 Clinic Services & Schedules

| Method | Endpoint | Middleware | Description |
|---|---|---|---|
| GET | `/clinic/services`, `/clinic/services/{id}` | Auth | List/show services |
| POST/PUT/DELETE/PATCH | `/clinic/services[/{id}[/toggle]]` | Staff | Manage service catalog |
| GET/POST | `/clinic/schedules`, `/clinic/schedules/unavailability` | Staff | Working hours & blackouts |
| PUT/DELETE | `/clinic/schedules/{id}`, `.../unavailability/{id}` | Staff | Update/remove |
| GET | `/clinic/schedules/slots` | Staff | Computed bookable slots |
| GET | `/appointments/available-dates`, `/appointments/slots` | Auth | Patient-facing slot lookup |

### 5.5 People, Records & Clinical

| Method | Endpoint | Middleware | Description |
|---|---|---|---|
| GET | `/search-patients` | Staff | Patient typeahead |
| GET/POST | `/clinic/records`, GET/PUT `/clinic/records/{id}` | Auth (in-controller gating) | Medical records CRUD |
| GET | `/clinic/patients` | Auth | Patient list for record pickers |
| GET | `/clinic/people`, `/clinic/people/{user}` | Auth | Directory list/profile |
| GET/POST/PUT | `/dental/consultations[/{id}]` | Auth | Dental consult CRUD |
| GET/POST | `/dental/chart/{patientId}`, `.../tooth` | Auth | Odontogram read/update |
| GET | `/complaint-categories` | Auth | Complaint category list |

### 5.6 Appointments

| Method | Endpoint | Description |
|---|---|---|
| GET | `/appointments` | Paginated list (role-scoped, filterable) |
| POST | `/appointments` | Book appointment (throttle:booking) |
| PUT | `/appointments/{id}/reschedule` | Move booking |
| PATCH | `/appointments/{id}/status` | Update status |
| PATCH | `/appointments/{id}/read` | Mark staff-read |
| GET | `/appointments/unread-count`, POST `/appointments/mark-read` | Staff badges |
| GET | `/clinic/staff-list` | Staff picker for booking |

### 5.7 Notifications, Announcements & Chat

| Method | Endpoint | Description |
|---|---|---|
| GET | `/notifications`, `/notifications/poll?since=` | List / lightweight delta poll |
| PATCH | `/notifications/{id}/read`, `/unread` | Read-state toggles |
| DELETE | `/notifications/{id}`; POST `/notifications/read-all` | Delete / mark all |
| POST | `/notifications/announce` | Broadcast (throttle:announce) |
| GET/POST/PUT/DELETE | `/announcements[/{id}]` | Announcement CRUD |
| GET | `/counters` | Header badge counts |
| GET | `/chat/status/{staff_role}`, POST `/chat/heartbeat` | Presence |
| GET/POST | `/chat/student/conversation`, `/unread-count`, `/read-all` | Student-side chat |
| GET | `/chat/conversations`, `/conversations/{id}` | Staff inbox |
| POST | `/chat/conversations/{id}/messages` | Send (throttle:chat-send) |
| PATCH | `/chat/conversations/{id}/status`, `/messages/{id}` | Resolve convo / edit msg |
| DELETE | `/chat/messages/{id}` | Unsend (soft delete) |
| GET | `/chat/unread-count`, `/chat/admin/stats` | Counters / admin stats |

### 5.8 Chatbot & Reports

| Method | Endpoint | Middleware | Description |
|---|---|---|---|
| GET | `/chatbot/menu`, `/chatbot/category/{c}`, `/chatbot/faqs[/{id}]` | Auth | FAQ browsing |
| POST | `/chatbot/message` | Auth, throttle:chatbot | Keyword-match answer |
| GET | `/chatbot/categories` | Auth | Category list |
| POST/PUT/DELETE/PATCH | `/chatbot/faqs*`, `/chatbot/categories*` | Staff | FAQ/category management |
| GET | `/chatbot/admin/statistics` | Admin | Usage stats |
| GET | `/reports/appointments|consultations|inventory|frequent-symptoms|chat` | Staff | Summary reports |
| POST | `/reports/log-export` | Staff | Audit export event |

### 5.9 Inventory (Staff)

| Method | Endpoint | Description |
|---|---|---|
| GET | `/inventory/dashboard`, `/alert-summary`, `/dispensable`, `/consultation-items`, `/item-options` | Lookups & snapshots |
| GET/POST/PUT/PATCH | `/inventory/items[/{id}[/toggle]]` | Item CRUD |
| GET/POST | `/inventory/batches` | Batch stock-in |
| GET | `/inventory/transactions` | Ledger |
| POST | `/inventory/stock-out` | Dispense/adjust stock |

### 5.10 Admin, Dashboards & Calendar

| Method | Endpoint | Middleware | Description |
|---|---|---|---|
| GET/POST/PUT/PATCH | `/admin/users*`, `/admin/roles` | Admin | User management |
| GET | `/admin/audit-logs` | Admin | Audit trail |
| GET | `/admin/notifications/{id}/target` | Admin | Deep-link resolution |
| PUT | `/admin/settings/{key}` | Admin | Update system setting |
| POST/PUT/DELETE | `/admin/sections*` | Admin | Section management |
| POST/PUT/PATCH | `/admin/complaint-categories*` (+`/reorder`) | Admin | Category management |
| GET | `/dashboard/admin` | Admin | Admin dashboard payload |
| GET | `/dashboard/nurse` | Staff+Admin | Nurse dashboard |
| GET | `/dashboard/dentist` | Dentist+Admin | Dentist dashboard |
| GET | `/dashboard/student` | Student/Faculty | Patient dashboard |
| GET/POST/PUT/DELETE | `/calendar-events*` | Auth | Calendar CRUD |

---

## 6. Frontend Structure & UI/UX Features

### 6.1 Application Shell

- **Router** (`App.jsx`): public routes (`/login`, `/register`, `/forgot-password`, `/reset-password`, `/auth/google` callback) and protected role-scoped routes.
- **`DashboardLayout` / `DashboardShell`**: responsive sidebar + topbar; role-based nav; global `PatientSearchBar` (clinic staff/dentist/admin) with an opaque, high-z-index results dropdown; `SetPasswordBanner` for Google-created accounts; school-year label normalized to `SY YYYY-YYYY`.
- **Auth context** (`context/AuthContext.jsx`): token persistence, profile hydration, `has_password`/`must_change_password` awareness, logout.

### 6.2 Pages

| Area | Pages |
|---|---|
| Auth | `Login`, `Register`, `ForgotPasswordPage`, `ResetPasswordPage`, `ChangePasswordPage` (forced), `GoogleAuthCallback`, `ProfilePage`, `StaffProfile`, `SettingsPage` |
| Dashboards | `AdminDashboard`, `ClinicStaffDashboard`, `DentistDashboard`, `FacultyDashboard`, `StudentDashboard` |
| Clinic | `PeoplePage`, `PersonProfilePage`, `PatientRecordsPage`, `ConsultationsPage`, `AppointmentsManagementPage`, `SchedulePage`, `ServicesPage`, `ReportsPage`, `ChatbotFaqsPage`, `ChatbotSupportPage`, `StaffMessagesPage` |
| Dental | `DentalAppointmentsPage`, `DentalConsultationsPage`, `DentalPatientRecordsPage`, `DentalChartPage` |
| Patient | `AppointmentsPage`, `MyRecordsPage`, `HelpContactPage` |
| Admin | `UsersPage`, `SectionsPage`, `ComplaintCategoriesPage`, `ClinicInfoPage`, `TermsEditorPage`, `AdminAnnouncementsPage`, `AdminCalendarPage`, `AuditLogsPage`, `InventoryDashboardPage`, `InventoryItemsPage`, `InventoryTransactionsPage`, `StockInPage`, `StockOutPage` |
| Shared | `NotificationsPage`, `ChangePasswordPage` |

### 6.3 Reusable Components

- **`components/ui/Skeleton.jsx`**: `Skeleton`, `TableSkeleton` (avatar/badge-aware rows matching `.data-table` padding), `CardSkeleton`, `CardGridSkeleton`, `ChartSkeleton`, `ListSkeleton` — CSS-only pulse via `.sk-pulse` in `index.css`.
- **`components/dashboard/`**: `StatCard`, `ChartCard`, `QueueTable`, `RecentVisitsTable`, `RecentConsultationsTable`, `DispensedMedicinesTable`, `ActivityList`, `AlertList`, `AnnouncementList`, charts (`VisitTrendsChart`, `FrequentSymptomsChart`, `FrequentSymptomsBarChart`), `InventoryAlertBanner`, `PeriodFilter`, `EmptyState`, `Fallbacks` (`CardFallback`, `ChartsFallback`, `PageFallback`, `LoadError`).
- **`components/`**: `DashboardLayout`, `DashboardShell`, `ChatbotWidget` (FAQ + first-aid escalation buttons + live-chat handoff), `PatientSearchBar`, `SetPasswordBanner`, `PasswordStrength` (shared policy checklist), `InventoryTableShell` + `InventoryEmptyState`, `Pagination`, `Dropdown`, `EventDetailsModal`, `ErrorBoundary`.
- **`mobile.css`**: dedicated responsive stylesheet for small viewports.

### 6.4 API & State Handling

- `api/axios.js`: single Axios instance with `VITE_API_BASE_URL` (default `http://127.0.0.1:8000/api`), Bearer-token injection, 401 → logout handling.
- `api/referenceCache.js`: in-memory TTL cache with in-flight deduplication — reference data 5 min, settings 1 min, pick-lists 1 min, stock 30 s, dashboards 60 s, appointment/notification lists 30 s; mutations call `invalidate()`.
- `hooks/useCounters.js` + `utils/polling.js`: badge polling at 10 s, fully paused when `document.hidden`.
- `hooks/useLatestRequest.js`: cancellation guard so stale fetches never overwrite newer state; every list page pairs it with `finally { setLoading(false) }` so spinners/skeletons can't stick.
- Toast feedback via `react-hot-toast`; skeleton loaders replaced all initial-load spinners while button-level spinners ("Saving…", "Logging in…") remain inline.

---

## 7. Deployment & Environment Setup Guide

### 7.1 Prerequisites

- PHP 8.2+, Composer, Node.js 18+, npm, MySQL 8+/MariaDB (local) — or Docker.

### 7.2 Local Development

**Backend**

```bash
cd backend
composer install
cp .env.example .env
php artisan key:generate
# create database `clinic_db`, set DB_USERNAME/DB_PASSWORD in .env
php artisan migrate --seed
php artisan serve            # http://127.0.0.1:8000
```

Key `.env` values: `APP_URL=http://localhost:8000`, `FRONTEND_URL=http://localhost:5173`, `SANCTUM_STATEFUL_DOMAINS`, `SANCTUM_EXPIRATION_MINUTES=720`, SMTP/Brevo mail credentials, `DB_PERSISTENT=true` (persistent PDO already default in `config/database.php`).

**Frontend**

```bash
cd frontend
npm install
# .env: VITE_API_BASE_URL=http://127.0.0.1:8000/api
npm run dev                  # http://localhost:5173
```

**Scheduler** (appointment reminders): `php artisan schedule:run` every minute — locally via cron/Task Scheduler, in production via the container/host cron.

### 7.3 Production Deployment

**Backend (Render + Docker)** — `backend/DockerFile`:

- Base `php:8.2-apache` with `pdo_mysql`, `mbstring`, `gd`, `zip`, etc.; `mod_rewrite` enabled; DocumentRoot → `/public`.
- `composer install --no-dev --optimize-autoloader`.
- **Container start command** runs, in order: `storage:link` → `php artisan migrate --force` → `php artisan db:seed --class=SymptomFirstAidSeeder --force` (idempotent `updateOrCreate` seeder — safe on every deploy) → `config:cache` → `route:cache` → Apache.
- Render service should point at `backend/DockerFile`; set all production env vars in the Render dashboard (never commit `.env`).

**Frontend (Vercel)** — `frontend/vercel.json`:

```json
{ "rewrites": [
  { "source": "/api/(.*)", "destination": "https://<backend>.onrender.com/api/$1" },
  { "source": "/(.*)", "destination": "/index.html" }
]}
```

SPA fallback to `index.html`; `/api/*` proxied to the Render backend (update the destination host if the service URL changes). Build command: `npm run build`; output `dist/`.

**Post-deploy checklist**

1. Run `php artisan db:seed --class=SymptomFirstAidSeeder` on any environment seeded before the first-aid FAQ feature (the Docker CMD already does this).
2. Verify `FRONTEND_URL`, `APP_URL`, CORS allowed origins, and mail SMTP credentials on Render.
3. Confirm `schedule:run` cron is active for reminder notifications.

### 7.4 Environment Variables (summary)

| Variable | Scope | Purpose |
|---|---|---|
| `APP_URL`, `FRONTEND_URL` | backend | URL generation, CORS, email links, OAuth redirect |
| `DB_*` (+`DB_PERSISTENT`) | backend | MySQL connection |
| `SANCTUM_EXPIRATION_MINUTES` | backend | Token lifetime (720) |
| `SANCTUM_STATEFUL_DOMAINS`, `SESSION_DOMAIN` | backend | SPA cookie/stateful domains |
| `CORS_ALLOWED_ORIGINS` | backend | Explicit extra origins (LAN dev) |
| `MAIL_*` | backend | SMTP/Brevo credentials for reset emails |
| `GOOGLE_CLIENT_ID/SECRET/REDIRECT` | backend | Google OAuth |
| `VITE_API_BASE_URL` | frontend | API base (empty = same-origin `/api` proxy in prod) |

---

*End of document.*
