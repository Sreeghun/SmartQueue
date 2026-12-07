# Architecture

## Implemented foundation

The monorepo contains Next.js staff and Expo customer shells, shared design tokens and OpenAPI-generated types, and a FastAPI application backed by SQLAlchemy, Alembic and PostgreSQL. The current backend is grouped into application routes, schemas, models, environment policy and communication interfaces. The shell data is synthetic. Local PostgreSQL and Redis service definitions and a CI workflow are configured. See [TASKS.md](TASKS.md) for verified gates.

## Target architecture
Monorepo: apps/web (Next.js, TypeScript, Tailwind, shadcn/ui, Lucide, Recharts, Framer Motion); apps/mobile (Expo React Native, TypeScript, NativeWind); apps/display (responsive web); backend/app/{api,core,models,schemas,services,queue_engine,ai_agents,integrations,workers}; backend/migrations, backend/tests; packages/{design-tokens,shared-types}; infrastructure; docs. FastAPI modular monolith, SQLAlchemy, Alembic, PostgreSQL, Redis for cache/transient coordination/jobs, WebSockets for live events. OpenAPI generates shared client types. Select compatible stable versions after environment inspection; lock versions. No premature microservices.
## Flow
Channels -> authenticated API -> authorization -> queue service -> PostgreSQL transaction -> transactional outbox -> workers -> WebSocket/notifications. Redis is never authoritative. On reconnect fetch snapshot then resume events; event IDs/version prevent stale updates. Use durable outbox with retry/backoff/dead-letter handling. Health/readiness endpoints, structured redacted logs, metrics, backups and restore drills. Use Docker Compose for local Postgres/Redis if available; otherwise document native alternatives. CI lint/typecheck/test/build/migration checks. Separate dev/staging/prod. Secrets via environment variables and secret manager; provide .env.example placeholders only. HTTPS, rate limits, secure sessions, least privilege, webhook signature validation. India-compatible payments and push provider to be selected. Do not provision paid services without approval.

## Expanded scheduling development checkpoint

Professional scheduling increment adds tenant-serialized mutations, protected interval reservations and a shared web/mobile client. See [scope and boundaries](docs/expanded-product-scope.md). No Redis or AI dependency in manual scheduling.
