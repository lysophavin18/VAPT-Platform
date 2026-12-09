# Release and Recovery Lifecycle

A release is the set of versioned images and compatible configuration that moves from development to staging to internal production. A change such as a dashboard redesign follows this same process.

## Release sequence

1. **Build.** Run relevant tests and build images from the approved revision. Record the commit, release identifier, image digests, configuration changes, and required database migrations.
2. **Stage.** Deploy the candidate using staging credentials and synthetic data. Check sign-in, project isolation, the changed feature, worker dispatch and completion on an approved test asset, evidence retrieval, and reporting.
3. **Prepare.** Record the current production images and migration state. Confirm backups, the tested recovery point, change owner, monitoring, and stop criteria. Decide how active jobs will finish or be safely paused if the release affects workers or schema.
4. **Promote.** Deploy the same tested image digests with production configuration. Apply reviewed migrations in the planned order. Releases that change storage or schema need a compatibility and recovery plan before rollout.
5. **Verify.** Check ingress and API health, sign-in, project access, queues, worker and scheduler health, report and evidence retrieval, and the changed behavior. Record the result and close the change only after the agreed observation window.

```mermaid
flowchart LR
    Build["Build and record image digests"]
    Stage["Deploy and test in staging"]
    Gate{"Staging tests and restore drill pass?"}
    Fix["Fix the candidate"]
    Prepare["Confirm backup and rollout plan"]
    Promote["Promote the tested images"]
    Check{"Production checks pass?"}
    Observe["Observe and close the release"]
    Recover["Stop rollout and follow recovery plan"]

    Build --> Stage --> Gate
    Gate -->|No| Fix --> Build
    Gate -->|Yes| Prepare --> Promote --> Check
    Check -->|Yes| Observe
    Check -->|No| Recover
```

## Rollback and recovery

| Situation | Operator response |
| --- | --- |
| Application regression with a compatible schema | Stop the rollout, redeploy the previous image digests, and recheck service health and workflow smoke tests. |
| Database migration or data regression | Pause affected writes and jobs. Preserve the failed state and logs for investigation. Follow the approved recovery plan, which may call for a forward fix or a coordinated restore. |
| Worker or queue failure | Pause new jobs if necessary. Reconcile running and queued jobs before resuming so an assessment is not dispatched twice. |
| Evidence missing or unreadable | Check storage availability and key access. Verify that restored database references match the recovered evidence before reopening access. |

## Backup and restore drill

- Capture PostgreSQL and all evidence or result storage referenced by the application at a compatible recovery point. Inventory configuration and necessary encryption keys, with secrets backed up separately under restricted access.
- Restore to an isolated environment with outbound jobs and notifications disabled. Validate sign-in with an authorized test account, project access, representative findings and audit records, and authorized evidence downloads.
- Record backup age at recovery, elapsed restore time, missing items, and corrective actions. Have the service owner agree on acceptable data loss and downtime before launch.

| Release record | Capture |
| --- | --- |
| Identity | Version, commit, image digests, operator, date |
| Readiness | Test results, migration plan, backup reference, rollback decision |
| Outcome | Smoke checks, incidents, rollback or recovery results, sign-off |

See the [Production Deployment Guide](PRODUCTION_DEPLOYMENT.md) for infrastructure preparation and the [Operations Runbook](OPERATIONS_RUNBOOK.md) for operator commands.
