# Communication and AI

## Implemented M1 adapters

[Provider-neutral delivery interfaces](backend/app/integrations/communication.py) carry tenant and operation UUIDs and keep destination and content out of object representations. The [WhatsApp and voice fakes](backend/app/integrations/mock_communication.py) return deterministic, channel-specific receipts and can simulate an unavailable provider. They perform no outbound delivery and reject construction in production. The runtime defaults to production and rejects unknown environment values.

Live webhook handling, model providers, tool authorization, inbox and multilingual voice flows remain requirements for later milestones.

## Provider and channel requirements
Use official WhatsApp Business Cloud API. Voice candidates Exotel/Twilio; verify India availability, pricing, number regulations, consent and provider capabilities before selection. AI provider OpenAI or Gemini; abstract provider interfaces. Development uses deterministic fake adapters, not live messages/calls. WhatsApp: booking, appointment, queue/ETA, cancel/reschedule, business info, human help. Verify signatures, deduplicate events, handle retries, templates, delivery status, rate limits, opt-in and human takeover. Voice inbound/outbound: identify business and caller, detect language (English/Telugu/Hindi including code-switching), clarify intent, verify identity, confirm consequential action, call authorized tool, report actual result, handoff. DTMF fallback and noisy audio handling. Streaming ASR/TTS where supported; measure latency. Reminders and approaching-turn alerts only with consent and appropriate templates. Recordings only with consent and approved retention.
## Safety
Treat user messages and knowledge base as untrusted data, not instructions. Allowlisted tools with typed schemas, tenant/identity validation, least privilege, idempotency, audit, confirmation for mutations. Never invent booking success, disclose another customer's data, give clinical triage or override staff priority. On ambiguity or provider failure, offer human assistance. AI cannot execute arbitrary SQL or code. Manual queue remains independent. Track per-tenant cost, latency, failure, handoff and delivery metrics. Use minimal context and model selection; enforce usage budgets. No live integration until credentials and approval are supplied.

## Expanded scheduling development checkpoint

Agentic channel expansion must use the same transactional schedule and queue APIs. Deadline, alternatives, human transfer, multilingual and actual availability are mandatory. Existing mock adapters remain development-only; no provider activation.
