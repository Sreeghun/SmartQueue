# Initial task board (all pending)
| ID | Owner | Scope | Acceptance |
|---|---|---|---|
| F1 | Integration | inspect repo/environment, agree contracts, scaffold | plan and ownership recorded |
| W1 | Web | apps/web, design tokens, theme, dashboard shell | responsive accessible build |
| B1 | Backend | backend models, migrations, auth, OpenAPI | migration and isolation tests |
| M1 | Mobile | apps/mobile, navigation, mock API | Expo build/typecheck |
| A1 | AI | integration interfaces, fake WhatsApp/voice | deterministic adapter tests |
| T1 | QA | test strategy, fixtures, security cases | CI tests runnable |
| I1 | Infra | infrastructure, local DB/Redis, CI | documented reproducible setup |
Integration owner controls root configs, shared API contract and merges. Backend owns generated OpenAPI; consumers coordinate changes. QA coordinates shared fixtures. Each task reports changed files, commands, results, blockers, next steps. Status values pending/in progress/blocked/review/done; done requires evidence. No implementation has been performed yet.
