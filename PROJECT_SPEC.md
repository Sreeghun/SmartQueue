# Product requirements
SmartQueue AI is a configurable multi-business SaaS for clinics, diagnostic centres, salons, banks, government offices and service centres. Pilot clinics/diagnostics only if a partner is available; no healthcare-specific assumptions in core. Customers can book tokens or appointments through mobile app, WhatsApp, AI phone, receptionist or kiosk; all use one queue engine. No mandatory app installation. Track position, current serving, wait range, notifications, cancellation and rescheduling. Roles: platform super admin, owner, manager, receptionist, counter staff, customer. Platform admin separate from tenant dashboard. Tenant roles scoped by membership; customer sees only own bookings; public display exposes token/counter only. Owner manages settings and billing; manager manages operations; receptionist creates bookings and handles queue; counter staff operate assigned counters. Explicit permission matrix must be tested.
## Core behavior
Configure services, hours, timezone, holidays, counters, staff, capacity and grace periods. Walk-ins and appointments share capacity policy. Staff may pause queues, call next, mark serving, complete, skip, rejoin or cancel. Priority changes require staff permission and audit reason; AI never triages. FIFO among eligible waiting tokens with authorized, audited priority overrides is approved. Appointment allocation policy requires review before implementation. Wait estimates are ranges derived from service history, active counters and current workload; insufficient data shows unavailable or clearly labelled fallback. Confirmed booking persists even if notification fails. Manual operation independent of AI. No duplicate token numbers within queue session. Rejoin policy configurable. Provide human help in every channel.
## SaaS
Onboarding, tenant verification, subscription tiers, usage tracking, billing, support, audit logs and platform analytics. No real charges until provider and plans approved. Data export/deletion and retention policies need review before production. Initial India focus; English, Telugu, Hindi; timezone configurable (default Asia/Kolkata).

## M1 implementation checkpoint

The staff and customer shells, PostgreSQL auth and tenant APIs, and provider-independent development mocks are present. Live queue actions, booking, customer authentication delivery and channel integrations are future product work. See [TASKS.md](TASKS.md) for evidence and [ROADMAP.md](ROADMAP.md) for acceptance gates.

## Expanded scheduling development checkpoint

All expanded requirements approved by the owner are tracked in [expanded product scope](docs/expanded-product-scope.md); acceptance remains open.
