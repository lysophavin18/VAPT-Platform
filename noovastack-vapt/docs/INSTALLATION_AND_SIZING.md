# NoovaStack VAPT Installation and Capacity Planning

## Component architecture

The diagram shows the bundled Compose deployment. Solid arrows show requests, jobs, and database access. Dashed arrows show the shared results mount and optional AI connections.

```mermaid
flowchart TB
    Browser["User or reviewer"]
    Targets["Approved assessment assets"]
    AI["Optional external AI provider"]

    subgraph App["Application services"]
        Ingress["NGINX ingress"]
        UI["Next.js web interface"]
        API["FastAPI backend"]
        Admin["pgAdmin"]
    end

    subgraph Jobs["Background services"]
        Beat["Celery Beat scheduler"]
        Worker["Celery worker"]
    end

    subgraph Data["Data services"]
        DB[("PostgreSQL records")]
        Redis[("Redis queue and task state")]
        Results[("Shared results volume")]
    end

    Browser --> Ingress
    Ingress -->|Pages| UI
    Ingress -->|API requests| API
    API -->|Read and write records| DB
    Admin -->|Database administration| DB
    API -->|Submit jobs| Redis
    Beat -->|Publish scheduled jobs| Redis
    Redis -->|Deliver queued jobs| Worker
    Worker -->|Read scope and write results| DB
    Worker -->|Authorized workload| Targets
    API -.->|Shared mount| Results
    Worker -.->|Shared mount| Results
    API -.->|Optional chat requests| AI
    Worker -.->|Optional model requests| AI
```

In **Small**, these services share one Linux host and a single worker handles the subscribed queues. In **Medium**, application replicas, workers, and data services run separately so each can be sized independently. In **Enterprise**, application replicas and isolated worker pools run across failure domains, with highly available data services and one active scheduler. The split deployments need their own infrastructure configuration and a durable results storage plan. [Compose configuration](../docker-compose.yml) · [Production Deployment Guide](PRODUCTION_DEPLOYMENT.md)

## Assessment workflow

This example follows a manually requested assessment. The web interface uses the API for project access, approvals, progress, and report retrieval. The worker records events and findings as work progresses.

```mermaid
flowchart TD
    Draft["Requester creates a draft in an authorized project"]
    Check{"API confirms scope and readiness?"}
    Correct["Requester resolves blocking issues"]
    Review{"Authorized reviewer approves?"}
    Closed["Record decision and keep work unqueued"]
    Dispatch["API rechecks readiness and queues approved work"]
    WorkerCheck{"Worker confirms scope and current approval?"}
    Blocked["Record the block and end the job"]
    Work["Worker processes the authorized assessment"]
    Persist["PostgreSQL records progress, findings, and evidence"]
    Results["User reviews results in the web interface"]
    Report["User requests a report or export"]

    Draft --> Check
    Check -->|Blocked| Correct
    Correct --> Draft
    Check -->|Ready for review| Review
    Review -->|Rejected or expired| Closed
    Review -->|Approved| Dispatch
    Dispatch -->|Redis queue| WorkerCheck
    WorkerCheck -->|Blocked| Blocked
    WorkerCheck -->|Ready| Work
    Work --> Persist
    Persist --> Results
    Results --> Report
```

Assessment and background jobs compete for worker capacity in the small lab. In split deployments, measure queue wait and peak resource use separately for assessment, reporting, and monitoring workloads. Report exports use the API and stored assessment records. The existing background report request returns status metadata. [Vulnerability Lifecycle](VULNERABILITY_LIFECYCLE.md) · [API and Integration Guide](API_INTEGRATION.md)

## Choose a deployment size

These are planning estimates for three example workloads. Validate them in staging with your scan mix, peak dashboard traffic, report exports, and retention requirements. Count a scheduled or manual assessment each time it runs.

| Planning input | Small | Medium | Enterprise |
| --- | --- | --- | --- |
| Deployment | One Linux host for a lab or pilot rehearsal | Private application services, separate workers, private data services | Multi-zone application services, isolated worker pools, HA data services |
| Assessments per day | 10 | 60 | 200 |
| Starts in the busiest hour | 6 | 16 | 40 |
| Mean worker time per assessment in that hour | 6 min | 7.5 min | 8 min |
| Scan workers, one slot each | 1 | 3 | 8 |
| Starting active compute budget | 10 vCPU / 20 GiB RAM | 28 vCPU / 56 GiB RAM | 80 vCPU / 176 GiB RAM |
| Retained evidence and exports | 40 GiB | 960 GiB | 9,600 GiB |

The compute budget includes PostgreSQL and Redis and reserves at least 25% of allocated CPU and RAM for bursts and system overhead. Budget separately for standby nodes, backups, external monitoring, build infrastructure, optional pgAdmin on split deployments, and the AI model server. Size spare capacity to carry the required load after losing a node or availability zone.

### What the RAM figures mean

| Tier | RAM budget | What it covers |
| --- | --- | --- |
| Small | 20 GiB on one host | The full Compose lab, one shared worker, and headroom for host overhead and workload spikes |
| Medium | 56 GiB across active services | Application replicas, three assessment workers, a background worker, PostgreSQL, and Redis, with headroom |
| Enterprise | 176 GiB across active services | Application replicas, eight assessment workers, two background workers, and active data services, with headroom. Size failover capacity separately. |

On **2026-12-08**, Docker reported about **510 MiB** across all eight containers on a running small lab with **9.7 GiB of host RAM**. This was a point-in-time observation. The host budget covers concurrency and bursts, including memory used by scanner subprocesses, report generation, and database work. If you build images on the same host, measure that peak separately. Medium and enterprise figures are sizing estimates. Peak workload measurements are still needed for all three tiers.

| Small lab containers | Observed RAM |
| --- | --- |
| Celery worker | 154 MiB |
| FastAPI backend | 126 MiB |
| PostgreSQL | 114 MiB |
| Frontend, scheduler, pgAdmin, NGINX, and Redis combined | 116 MiB |

From `noovastack-vapt/`, use the following commands to compare container and host memory. Repeat during an image build, a representative assessment, and a large report export. For split deployments, check the peak on each application and worker host and use the managed database and Redis metrics for their memory usage.

```bash
docker compose ps -q | xargs -r docker stats --no-stream
free -h
```

In Docker's `MEM USAGE / LIMIT` column, the first value is measured container usage. The second value is the memory limit visible to the container. In `free -h`, use `available` to gauge how much RAM the host can make available to new workloads.

### Component resources

Each cell shows **vCPU / GiB RAM per instance**. Replica counts apply to the example topology. The totals represent active resources across components, including managed database and Redis capacity.

| Component | Small | Medium | Enterprise |
| --- | --- | --- | --- |
| NGINX ingress and Next.js frontend | 1 × (1 / 1) combined | 2 × (1 / 2) combined | 2 × (2 / 4) combined |
| FastAPI backend | 1 × (1 / 2) | 2 × (2 / 4) | 3 × (2 / 4) |
| Celery Beat scheduler | 1 × (0.5 / 1) | 1 × (0.5 / 1) | 1 active × (1 / 2) |
| Assessment workers | 1 × (2 / 4), shared queues | 3 × (2 / 4) | 8 × (4 / 8) |
| Background workers for reporting, CVE sync, and monitoring | Shared above | 1 × (1 / 2) | 2 × (2 / 4) |
| PostgreSQL primary | 1 × (2 / 4) | 1 × (4 / 12) | 1 × (8 / 32) |
| Redis primary | 1 × (0.5 / 1) | 1 × (1 / 2) | 1 × (2 / 4) |
| **Active component subtotal** | **7 / 13** | **18.5 / 41** | **57 / 130** |

The bundled worker uses the Celery `solo` pool with concurrency set to one. It processes one Celery task at a time across its subscribed queues, even when the host has unused CPU. Longer assessments, large reports, domain monitors, and CVE imports can increase queue wait. On split deployments, size each worker pool from its own arrival rate and task duration. Verify queue routing before separating workers. [Compose configuration](../docker-compose.yml) · [Celery configuration](../backend/workers/celery_app.py)

### CPU, RAM, and storage by component

Use this table alongside the tier allocations above. The primary resource is the first metric to check when the component slows down or grows.

| Component | CPU demand | RAM demand | Storage demand | Check first |
| --- | --- | --- | --- | --- |
| NGINX and Next.js | Requests, page rendering, and TLS if terminated here | Active connections and frontend runtime | Container images and access logs | CPU and request latency at peak traffic |
| FastAPI backend | API requests, data serialization, and synchronous exports | Concurrent requests, large query results, and report rendering | Container image, logs, and temporary exports | Peak RAM and API latency during large exports |
| Celery Beat | Periodic schedule checks and task dispatch | Scheduler process and task schedule state | Image, logs, and local schedule state | Dispatch delay and duplicate dispatch |
| Assessment workers | Concurrent tasks and tool subprocesses | Peak memory of active tasks and their subprocesses | Tool image, caches, and temporary files | CPU and peak RAM per task, queue wait, and free scratch space |
| Background workers | Report generation, CVE imports, and monitoring | Concurrent reports and data imports | Temporary exports, logs, and caches | Peak RAM and queue wait during report and feed bursts |
| PostgreSQL | Dashboard queries, imports, and index maintenance | Shared buffers, concurrent queries, and their working memory | Tables, indexes, transaction logs, and backups | SSD latency and growth, then query latency and RAM |
| Redis | Queue operations, persistence, and expiration | Queued jobs, cached values, and task results | Append-only persistence and rewrite headroom in Compose | RAM, queue depth, evictions, and persistence size |
| Retained evidence and reports | Application processing during export | Application buffering during export | Retained files and their backup copies | GiB added per day, retention, and retrieval latency |
| Docker build host | Tool compilation and frontend builds | Peak usage during parallel builds | Image layers and build cache | Free disk and build-time CPU and RAM |
| Optional AI provider | Inference runs on the provider host | Model weights and inference cache use provider RAM or GPU VRAM | Model files and runtime cache live on the provider host | Provider RAM or VRAM at the intended context and concurrency |

In the measured small lab, Docker reported about **2.4 GB per backend and assessment-worker image**, with shared layers. Image and build-cache sizes consume disk space. They are independent of the container RAM figures above. Use `docker system df -v` to check shared and unique image sizes, volumes, and build cache. Use container RAM and CPU samples from representative work to size runtime resources.

### Calculate workers and storage

**Worker slots** = round up (peak assessments started per hour × mean worker minutes per assessment ÷ 60 ÷ target utilization).

For the medium example, 16 starts/hour × 7.5 min ÷ 60 ÷ 0.70 = 2.86, so start with **3 assessment slots**. Use 70% as an initial planning target. Measure wall-clock worker time from task start to finish under representative load. If several jobs start together, replay that schedule in staging and check queue wait against your service target. Reserve capacity for retries and the background jobs that share a pool.

**Evidence capacity** = daily assessments × average retained GiB per assessment × retention days ÷ usable fraction. The examples target 75% storage utilization.

| Storage input | Small | Medium | Enterprise |
| --- | --- | --- | --- |
| Evidence and exports retained per assessment | 0.10 GiB | 0.20 GiB | 0.40 GiB |
| Retention | 30 days | 60 days | 90 days |
| Capacity at 75% utilization | 10 × 0.10 × 30 ÷ 0.75 = **40 GiB** | 60 × 0.20 × 60 ÷ 0.75 = **960 GiB** | 200 × 0.40 × 90 ÷ 0.75 = **9,600 GiB** |
| Initial PostgreSQL SSD allocation | 40 GiB | 100 GiB | 300 GiB |
| Worker scratch space per host | 20 GiB | 40 GiB | 80 GiB |

Reserve **200 GiB of SSD on the small host** as an initial budget for evidence, PostgreSQL, Redis persistence, worker scratch space, Docker images, and build cache. On medium and enterprise installations, provision evidence, database, and worker volumes separately. Measure database growth independently, including findings, evidence stored in database rows, CVE data, indexes, and WAL. Count each retained copy where it actually resides, including versioned objects and backups. Implement and test a retention policy before relying on the target retention periods.

**Optional AI.** The application connects to a separately provisioned OpenAI-compatible provider through `AI_BASE_URL`, `AI_API_KEY`, and `AI_MODEL`. Compose starts no model server. For self-hosted inference, size model memory using the actual model and quantization, context length, concurrent requests, and inference-cache usage. Include the provider separately in compute and storage estimates.

## Install the small lab deployment

### 1. Prepare the host

- Use a Linux host with Docker Engine, the Docker Compose plugin, Git, OpenSSL, and curl. Run the installer with access to the local Docker daemon. The worker uses host networking to reach PostgreSQL and Redis through host ports. [Docker Compose installation](https://docs.docker.com/compose/install/) · [Docker host networking](https://docs.docker.com/engine/network/drivers/host/)
- Place the host on a trusted lab network and confirm ports `3000`, `5050`, `5434`, `6381`, `8002`, and `8082` are free. The installer binds these ports to `127.0.0.1`. For manual Compose deployments, set `NOOVASTACK_BIND_ADDRESS=127.0.0.1` in `.env` to enable the same binding.
- Allow the build host to reach the base image registries and package sources used by the Dockerfiles. Plan outbound runtime access for enabled integrations, such as CVE feeds and the optional AI provider. Limit worker target access to approved lab networks.

### 2. Run the installer

From the repository root, run the [installer](../install.sh).

```bash
cd noovastack-vapt
./install.sh
```

The installer generates unique database, Redis, signing, and administrator secrets in a new permission-restricted `.env`. It uses an existing `.env` as supplied and leaves named volumes in place. It validates the Compose configuration, builds and starts the services, and checks the sign-in page and API endpoint. Rerun the installer to apply updated images or configuration on the lab host.

On first setup the generated `.env` stores the loopback bind address. For a pre-existing `.env`, add `NOOVASTACK_BIND_ADDRESS=127.0.0.1` if you also plan to run `docker compose up` directly. Use `docker compose ps` to check status, `docker compose logs --tail=80 backend celery-worker celery-beat` to diagnose startup, and `docker compose down` to stop services while retaining volumes.

### Manual Compose setup

Use these steps if you prefer to manage environment settings and startup yourself. Start in `noovastack-vapt/`.

```bash
test -f .env || (umask 077 && cp .env.example .env)
```

Set these values in `.env` before starting services.

| Setting | Required value |
| --- | --- |
| `POSTGRES_PASSWORD`, `REDIS_PASSWORD` | Separate generated secrets. Hex strings work directly in the connection URLs constructed by Compose. |
| `SECRET_KEY` | A separate random signing secret. Generate it with `openssl rand -hex 32`. |
| `INITIAL_ADMIN_PASSWORD` | A unique password of at least 12 characters. The supplied Compose file also uses it for initial pgAdmin setup. |
| `NOOVASTACK_BIND_ADDRESS` | Use `127.0.0.1` for local access. |
| `CORS_ORIGINS` | Exact browser origin when using a separate origin to call the API. The preferred NGINX URL serves the app and API on the same origin. |

```bash
docker compose config --quiet
docker compose up -d --build
docker compose ps
docker compose logs --tail=80 backend celery-worker celery-beat
```

### 3. Verify the installation

1. Open `http://localhost:8082` and sign in as `admin@noovastack.local` with the configured password.
2. Check the API at `http://localhost:8002/health` and review PostgreSQL, Redis, worker, and scheduler health separately. The API endpoint returns static component statuses. Use the [Operations Runbook](OPERATIONS_RUNBOOK.md) for infrastructure checks.
3. In an authorized test project, exercise the worker with a scheduled lab job and confirm that results and evidence can be retrieved and a sample report can be exported.
4. If enabled, verify the AI provider and notifications with synthetic data. Check the [Administrator Guide](ADMIN_GUIDE.md) for integration and operational settings.

## Install the medium or enterprise deployment

The repository ships a lab Compose file. Medium and enterprise deployments require production manifests and infrastructure for the chosen environment.

1. **Provision infrastructure.** Allocate a private network, TLS ingress, PostgreSQL, Redis, and encrypted persistent storage. For enterprise, add availability-zone redundancy, backup capacity, and isolated worker pools. Keep pgAdmin optional and on a private administrative access path.
2. **Configure the application.** Build versioned frontend and backend images and supply private PostgreSQL and Redis connection URLs, shared application secrets, and exact HTTPS origins. Route `/api/` to FastAPI and browser routes to the frontend. Preserve streaming for AI Assistant chat if enabled.
3. **Prepare schema and evidence.** Review and apply the schema changes for the release before promoting application replicas. The API creates tables and runs compatibility SQL at startup, so validate first boot and upgrades in staging and coordinate initialization before scaling. The bundled API and worker share `/app/results`. Provide compatible durable storage for components that share artifacts. Validate an object-storage integration separately before relying on it.
4. **Start services.** Bring up the API and frontend, then start workers with private service endpoints and verified queue subscriptions. Start one active Celery Beat scheduler. Exercise dispatch, worker restart, and scheduler failover behavior in staging.
5. **Verify and release.** Run the sign-in, project access, worker, evidence, and report checks. Replay peak load, check queue wait and memory use, and complete a backup and restore drill. Use the [Production Deployment Guide](PRODUCTION_DEPLOYMENT.md) and the [Release and Recovery Lifecycle](RELEASE_AND_RECOVERY_LIFECYCLE.md) for the production gates.
