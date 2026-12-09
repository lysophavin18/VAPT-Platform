# Internal Production Launch Plan

## Launch decision

Start with one internal security team and one real project. Keep one NoovaStack codebase and separate staging and production deployments. Use staging to test releases with synthetic data. Use production for authorized assessments and confidential evidence.

| Environment | Who uses it | What belongs there |
| --- | --- | --- |
| Development | Engineers | Local builds, fixture data, and automated tests |
| Staging | Release operators and pilot users | Production-like setup, synthetic findings, and controlled test assets |
| Internal production | Authorized staff | Approved projects, real findings, evidence, and audit records |
| First customer deployment, when needed | One customer organization | A dedicated instance using the same approved release package and its own data, credentials, and workers |

## Initial production layout

Provide access through HTTPS via the organization's VPN or an approved identity-aware gateway. Put the frontend and API behind the ingress, with PostgreSQL and Redis reachable only by authorized services over private networking. Run the scanner worker on a dedicated private host or isolated runner with controlled access to approved targets. Agree on how the worker and API will share durable evidence before moving the worker.

The repository's current Compose stack is the development baseline. Its worker uses host networking and loopback connections to published PostgreSQL and Redis ports. The API and worker also share a local results volume. The production topology needs explicit private service endpoints and a durable evidence arrangement that both consumers can use. See the [current Compose file](../docker-compose.yml).

Use the [production topology diagram](PRODUCTION_DEPLOYMENT.md#recommended-hybrid-architecture) to assign network and service ownership, then walk through the [release and recovery flow](RELEASE_AND_RECOVERY_LIFECYCLE.md#release-sequence) with the pilot team.

## Pilot responsibilities

| Owner | Decision or deliverable |
| --- | --- |
| Platform operator | Build and deploy versioned images, configure access and monitoring, run the restore drill |
| Security lead | Approve pilot scope, assign independent reviewers, sign off on handling of findings and evidence |
| Technical owner | Plan mitigation or remediation, implement approved changes, record evidence |
| Project or business owner | Confirm business impact, own deadlines, approve residual risk if delegated |

## Go-live gates

- [ ] Staging and production have separate credentials, data stores, and evidence storage. HTTPS and internal access controls are in place.
- [ ] Direct data-service and administrative access is restricted. Worker network access and job limits have been tested against the agreed pilot scope.
- [ ] The release is pinned to recorded image digests. Required auth and authorization fixes pass staging tests, including project isolation and independent review.
- [ ] Database, evidence, and required encryption keys can be recovered together. Restore and rollback drills are recorded with observed timings.
- [ ] The pilot team can complete one authorized finding from review through remediation, independent retest, and reporting.
- [ ] Operations has named owners for alerts, backups, incident response, and launch approval.

Run the workflow rehearsal in staging before production access. Use the first authorized project in production to confirm the team can repeat it in normal operations.

## Path to first customers

Package the internal release as a repeatable, dedicated installation. Before accepting customer data, define installation ownership, upgrades, support access, backups, incident communications, retention, deletion, and data export. Treat a future shared service as a separate architecture decision that requires verified tenant isolation across application queries, evidence, audit records, queues, and workers.

Continue with the [Release and Recovery Lifecycle](RELEASE_AND_RECOVERY_LIFECYCLE.md), [Vulnerability Lifecycle](VULNERABILITY_LIFECYCLE.md), and [Production Deployment Guide](PRODUCTION_DEPLOYMENT.md).
