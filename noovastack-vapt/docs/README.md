# NoovaStack VAPT Documentation

NoovaStack VAPT helps security teams manage authorized assessments from scoping and asset approval through findings, remediation, retesting, and reporting.

Last reviewed against the source code on **2026-12-09**.

## Start here

| Task | Guide |
| --- | --- |
| Work with projects, assets, scans, findings, and reports | [User Guide](USER_GUIDE.md) |
| Review a finding, track a mitigation or patch, and record an independent retest | [Vulnerability Lifecycle](VULNERABILITY_LIFECYCLE.md) |
| Manage users, approvals, CVE data, scanner health, and pgAdmin | [Administrator Guide](ADMIN_GUIDE.md) |
| Run, test, and extend the application | [Developer Guide](DEVELOPER_GUIDE.md) and [Architecture](../ARCHITECTURE.md) |
| Authenticate and integrate with the REST API | [API and Integration Guide](API_INTEGRATION.md) |
| Review trust boundaries, roles, project access, and assessment controls | [Security Model](SECURITY_MODEL.md) |
| Size a small, medium, or enterprise deployment and install the platform | [Installation and Capacity Planning](INSTALLATION_AND_SIZING.md) |
| Plan the first internal deployment | [Internal Production Launch Plan](INTERNAL_PRODUCTION_LAUNCH.md) and [Production Deployment Guide](PRODUCTION_DEPLOYMENT.md) |
| Promote a release, roll back, or rehearse a restore | [Release and Recovery Lifecycle](RELEASE_AND_RECOVERY_LIFECYCLE.md) |
| Monitor services and diagnose failures | [Operations Runbook](OPERATIONS_RUNBOOK.md) and [Troubleshooting](TROUBLESHOOTING.md) |

## Diagrams

- [Lab components and assessment flow](INSTALLATION_AND_SIZING.md#component-architecture)
- [Production deployment topology](PRODUCTION_DEPLOYMENT.md#recommended-hybrid-architecture)
- [Sign-in, token rotation, and sign-out](SECURITY_MODEL.md#authentication-model)
- [Finding review, mitigation, and retest](VULNERABILITY_LIFECYCLE.md#from-finding-to-outcome)
- [Report data and exports](USER_GUIDE.md#reports)
- [Release verification and recovery](RELEASE_AND_RECOVERY_LIFECYCLE.md#release-sequence)

## Current platform workflows

- **Assessment and monitoring.** Manage project scope, engagements, assets, and approvals. Use the Dashboard, Asset Graph, Domain Monitoring, and audit logs to review findings and activity.
- **Remediation and retesting.** Patch Management records maintenance windows, deployment evidence, and verification. Mitigation Management tracks owners, approvals, control effectiveness, expiry, and residual risk. Use Findings and Retests to document the outcome with an independent reviewer.
- **Administration and integrations.** Manage users, scanner health, and CVE data. Administrators can configure Telegram and SMTP notifications. AI Assistant chat uses an optional OpenAI-compatible provider with shared, Redis-backed usage limits.

## Deployment sizing

| Tier | Starting active compute | Assessment workers |
| --- | --- | --- |
| Small lab | 10 vCPU / 20 GiB RAM | 1 |
| Medium | 28 vCPU / 56 GiB RAM | 3 |
| Enterprise | 80 vCPU / 176 GiB RAM | 8 |

These planning budgets include PostgreSQL and Redis. A running small lab measured about 510 MiB across eight containers in a single sample. Use the [installation and sizing guide](INSTALLATION_AND_SIZING.md) to compare that snapshot with the tier budgets, measure peak RAM, and calculate worker and storage requirements.

## Local deployment

Run `./install.sh` from `noovastack-vapt/` on a Linux host with Docker Compose. The installer generates first-run credentials, preserves an existing `.env`, and starts the application with host ports bound to loopback. See [installation prerequisites and manual setup](INSTALLATION_AND_SIZING.md).

| Service | Local address |
| --- | --- |
| Application through NGINX | `http://localhost:8082` |
| Direct frontend | `http://localhost:3000` |
| Direct backend API | `http://localhost:8002` |
| pgAdmin | `http://127.0.0.1:5050` |

Sign in as `admin@noovastack.local` with the configured initial password. The bundled pgAdmin service also requires `INITIAL_ADMIN_PASSWORD` when Compose loads its configuration. Changing that value can rotate the seeded platform administrator password on backend startup. The [Developer Guide](DEVELOPER_GUIDE.md) and [platform README](../README.md) cover startup commands.

The API serves Swagger UI at `/api/docs`, ReDoc at `/api/redoc`, and the OpenAPI schema at `/api/openapi.json`. Each request requires an administrator bearer JWT.

## Production readiness

Use the [bundled Docker Compose stack](../docker-compose.yml) for local development and controlled lab use. It publishes PostgreSQL, Redis, and the backend on host ports, binds pgAdmin to loopback, and runs the worker with host networking.

- **Network and secrets.** Keep data services and administrative access private, terminate TLS at a trusted ingress, inject secrets from a secret manager, and isolate workers with controlled egress.
- **Access controls.** The main API uses database-backed sessions, rotates refresh tokens, and revokes sessions on logout or password change. The API documentation endpoints use a separate JWT check. Include them in staging revocation tests and apply equivalent session validation where immediate revocation is required.
- **Authentication gaps.** Complete MFA or SSO before allowing privileged internet-facing access. The API token feature supports creation and revocation. REST integrations currently authenticate with access JWTs.
- **Release and recovery.** Use versioned images and reviewed schema changes. Test restoration of PostgreSQL and evidence together. Monitor the database, Redis, and worker queues separately, since the API's `/health` response reports static component statuses.

Use the [Internal Production Launch Plan](INTERNAL_PRODUCTION_LAUNCH.md) to assign pilot responsibilities and check the go-live gates.

## Documentation rules

- Never place real credentials, tokens, customer domains, or private IP addresses in documentation.
- Use placeholders such as `https://vapt.example.com`, `$ACCESS_TOKEN`, and `$PROJECT_ID`.
- Update the relevant guide in the same change that modifies a workflow or public API.
- Treat exported reports and evidence as confidential security data.
