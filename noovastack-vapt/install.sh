#!/usr/bin/env bash
set -euo pipefail

fail() {
    printf 'Installation failed. %s\n' "$*" >&2
    exit 1
}

if [[ ${1:-} == --help || ${1:-} == -h ]]; then
    printf 'Usage: %s\nInstall the NoovaStack VAPT lab on a local Linux Docker host.\n' "$0"
    exit 0
fi
[[ $# -eq 0 ]] || fail "Run $0 --help for usage."

cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
[[ $(uname -s) == Linux ]] || fail "Run the installer on Linux."
for tool in docker openssl curl; do
    command -v "$tool" >/dev/null || fail "Install $tool before running this script."
done
docker compose version >/dev/null || fail "Install the Docker Compose plugin."

if [[ -n ${DOCKER_CONTEXT:-} || -z ${DOCKER_HOST:-} ]]; then
    docker_endpoint=$(docker context inspect --format '{{.Endpoints.docker.Host}}') ||
        fail "Check the active Docker context."
else
    docker_endpoint=$DOCKER_HOST
fi
[[ $docker_endpoint == unix://* ]] || fail "Select a local Docker context using a Unix socket."
docker info >/dev/null || fail "Start Docker and verify your account can access it."

create_env() (
    umask 077
    temp_env=$(mktemp .env.install.XXXXXX)
    trap 'rm -f -- "$temp_env"' EXIT

    while IFS= read -r line || [[ -n $line ]]; do
        case $line in
            POSTGRES_PASSWORD=|REDIS_PASSWORD=|SECRET_KEY=|INITIAL_ADMIN_PASSWORD=)
                secret=$(openssl rand -hex 32)
                printf '%s=%s\n' "${line%%=*}" "$secret"
                ;;
            AI_API_KEY=*)
                printf 'AI_API_KEY=\n'
                ;;
            *)
                printf '%s\n' "$line"
                ;;
        esac
    done < .env.example > "$temp_env"
    printf '\nNOOVASTACK_BIND_ADDRESS=127.0.0.1\n' >> "$temp_env"

    ln -T -- "$temp_env" .env || fail "Could not create .env. Check whether it already exists."
    printf 'Created .env with generated credentials.\n'
)

if [[ -f .env ]]; then
    printf 'Using the existing .env.\n'
else
    create_env
fi

# Compose normally gives exported values precedence over credentials in .env.
unset POSTGRES_PASSWORD REDIS_PASSWORD SECRET_KEY INITIAL_ADMIN_PASSWORD
export NOOVASTACK_BIND_ADDRESS=127.0.0.1
compose=(docker compose --env-file .env -f docker-compose.yml)
"${compose[@]}" config --quiet || fail "Review the required settings in .env."

printf 'Building and starting NoovaStack VAPT on localhost.\n'
"${compose[@]}" up --build --wait --wait-timeout 120 ||
    fail "Run docker compose ps and docker compose logs to diagnose startup."
"${compose[@]}" ps

for url in http://127.0.0.1:8002/health http://127.0.0.1:8082/login; do
    curl --disable --noproxy '*' --fail --silent --show-error --output /dev/null \
        --max-time 5 --retry 20 --retry-delay 2 --retry-max-time 45 --retry-connrefused "$url" ||
        fail "The startup check failed for $url. Review docker compose logs."
done

printf '\nOpen http://localhost:8082 and sign in as admin@noovastack.local.\n'
printf 'For the seeded administrator password, see INITIAL_ADMIN_PASSWORD in .env.\n'
