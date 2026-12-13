#!/usr/bin/env bash
# Local synthetic drill only. No caller-selected hosts, ports, database URLs or archives.
set -euo pipefail
shopt -s inherit_errexit
umask 077

usage() {
    printf '%s\n' 'Usage: rehearse-portable-tenant-recovery.sh --preflight-only|--run-disposable /absolute/trusted-pg-bin /absolute/venv/bin/python [/absolute/trusted-server-bin] [--expected-version 17.MINOR]' >&2
    exit 2
}
[[ $# -ge 3 ]] || usage
mode=$1
pg_bin=$2
python=$3
shift 3
server_bin=$pg_bin
if [[ "${1-}" == /* ]]; then
    server_bin=$1
    shift
fi
exact_version=''
if (( $# != 0 )); then
    [[ $# -eq 2 && "$1" == --expected-version && "$2" =~ ^17\.[0-9]+$ ]] || usage
    exact_version=$2
fi
[[ "$mode" == --preflight-only || "$mode" == --run-disposable ]] || usage
[[ "$pg_bin" = /* && -d "$pg_bin" && "$server_bin" = /* && -d "$server_bin" && "$python" = /* && -f "$python" && -x "$python" ]] || usage
[[ "${SMARTQUEUE_ENV:-test}" == test ]] || { printf '%s\n' 'Refusing a non-test runtime.' >&2; exit 2; }
for name in DATABASE_URL TEST_DATABASE_URL WINTERFELL_PORTABLE_NEIGHBOR_URL; do
    [[ -z "${!name-}" ]] || { printf '%s\n' 'Refusing inherited database settings.' >&2; exit 2; }
done
while IFS= read -r name; do
    [[ "$name" != PG* ]] || { printf '%s\n' 'Refusing inherited PostgreSQL settings.' >&2; exit 2; }
done < <(compgen -e)

repo="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)"
base_env=(/usr/bin/env -i PATH=/usr/bin:/bin LC_ALL=C PYTHONDONTWRITEBYTECODE=1)
server_env=("${base_env[@]}")
# The trusted server package may keep its own runtime libraries beside bin.
if [[ -d "$server_bin/../lib" ]]; then
    server_env+=(LD_LIBRARY_PATH="$(cd -- "$server_bin/../lib" && pwd -P)")
fi
client_options=(--pg-bin "$pg_bin" --expected-major 17)
if [[ -n "$exact_version" ]]; then client_options+=(--expected-version "$exact_version"); fi
"${base_env[@]}" "$python" "$repo/scripts/check-logical-recovery-tools.py" "${client_options[@]}"
for binary in postgres initdb pg_ctl; do
    binary_path="$server_bin/$binary"
    [[ -f "$binary_path" && -x "$binary_path" ]] ||
        { printf '%s\n' "$binary: missing executable; no database was opened." >&2; exit 1; }
    if version="$("${server_env[@]}" /usr/bin/timeout -k 1 5 "$binary_path" --version </dev/null 2>/dev/null)"; then
        :
    else
        status=$?
        if [[ "$status" == 124 || "$status" == 137 ]]; then
            printf '%s\n' "$binary: version check timed out; no database was opened." >&2
        else
            printf '%s\n' "$binary: version check failed; no database was opened." >&2
        fi
        exit 1
    fi
    expected="^${binary} \(PostgreSQL\) (17\.[0-9]+)( \([^[:cntrl:]]+\))?$"
    [[ "$version" =~ $expected ]] ||
        { printf '%s\n' "$binary: expected PostgreSQL 17; no database was opened." >&2; exit 1; }
    observed="${BASH_REMATCH[1]}"
    if [[ -n "$exact_version" && "$observed" != "$exact_version" ]]; then
        printf '%s: expected version %s, got %s; no database was opened.\n'             "$binary" "$exact_version" "$observed" >&2
        exit 1
    fi
done
if [[ -n "$exact_version" ]]; then
    printf 'Exact PostgreSQL client and server versions: %s.\n' "$exact_version"
fi
if [[ "$mode" == --preflight-only ]]; then
    printf '%s\n' 'PostgreSQL 17 server-tool checks passed. No database was opened.'
    exit 0
fi
[[ "$(id -u)" -ne 0 ]] || { printf '%s\n' 'Run the disposable drill as a non-root user.' >&2; exit 2; }
fixture="$repo/backend/scripts/phase1_portable_fixture.py"
[[ -f "$fixture" && -d "$repo/backend" ]] ||
    { printf '%s\n' 'Synthetic fixture runner is missing; no database was opened.' >&2; exit 1; }

work="$(mktemp -d /tmp/wf-portable.XXXXXXXX)"
base_env+=(HOME="$work" TMPDIR="$work" PGPASSFILE=/dev/null)
server_env+=(HOME="$work" TMPDIR="$work" PGPASSFILE=/dev/null)
stage='initialization'
clusters=()
cleanup() {
    local result=$? name directory failed=0
    trap - EXIT
    trap '' INT TERM
    set +e
    if [[ "$work" =~ ^/tmp/wf-portable\.[[:alnum:]]{8}$ && -d "$work" && -O "$work" && ! -L "$work" ]]; then
        for name in "${clusters[@]}"; do
            directory="$work/$name/data"
            if [[ -d "$directory" && -O "$directory" && ! -L "$directory" && -f "$directory/postmaster.pid" ]]; then
                "${server_env[@]}" "$server_bin/pg_ctl" -D "$directory" -w -t 12 -m fast stop > /dev/null 2>&1 ||
                    "${server_env[@]}" "$server_bin/pg_ctl" -D "$directory" -w -t 12 -m immediate stop > /dev/null 2>&1 ||
                    failed=1
            fi
        done
        if (( failed == 0 )); then
            rm -rf -- "$work" || failed=1
        else
            # Never delete a cluster directory while its server may be alive.
            # Remove the archive, synthetic session snapshot and startup passwords.
            rm -f -- "$work/tenant.dump" "$work/source-schema.dump" "$work/archive.toc" "$work/fixture.json" "$work"/*/password
        fi
    else
        failed=1
    fi
    if (( result != 0 )); then
        printf 'Disposable rehearsal stopped at: %s. No recovery success claimed.\n' "$stage" >&2
    fi
    if (( failed != 0 )); then
        printf '%s\n' 'Disposable cluster cleanup did not finish. No recovery success claimed.' >&2
        (( result != 0 )) || result=1
    fi
    if (( result == 0 )); then
        printf '%s\n' 'Portable synthetic tenant recovery passed: one scoped custom archive restored; original stopped before verification; independent neighbor booking continued. Temporary files removed.'
        printf 'Archive SHA-256: %s; archive bytes: %s; migration head: %s; public schema: matched against independent schema-only replay; destination runtime: restricted.\n' \
            "$archive_hash" "$archive_bytes" "$migration_head"
    fi
    exit "$result"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

stage='ephemeral endpoints'
ports="$("${base_env[@]}" "$python" - <<'PY'
from contextlib import ExitStack
from socket import AF_INET, SOCK_STREAM, socket

with ExitStack() as stack:
    sockets = [stack.enter_context(socket(AF_INET, SOCK_STREAM)) for _ in range(3)]
    for handle in sockets:
        handle.bind(("127.0.0.1", 0))
    print(*(handle.getsockname()[1] for handle in sockets))
PY
)"
read -r source_port neighbor_port restored_port extra <<< "$ports"
[[ -z "$extra" && "$source_port" != "$neighbor_port" && "$source_port" != "$restored_port" && "$neighbor_port" != "$restored_port" ]]
for port in "$source_port" "$neighbor_port" "$restored_port"; do
    [[ "$port" =~ ^[1-9][0-9]{3,4}$ ]] && (( port >= 32768 && port <= 65535 ))
done

fresh_secret() {
    "${base_env[@]}" "$python" -c 'import secrets; print(secrets.token_hex(24))'
}
source_password="$(fresh_secret)"
neighbor_password="$(fresh_secret)"
restored_password="$(fresh_secret)"
source_runtime="$(fresh_secret)"
neighbor_runtime="$(fresh_secret)"
restored_runtime="$(fresh_secret)"
fixture_secret="$(fresh_secret)"
for secret in "$source_password" "$neighbor_password" "$restored_password" "$source_runtime" "$neighbor_runtime" "$restored_runtime" "$fixture_secret"; do
    [[ "$secret" =~ ^[0-9a-f]{48}$ ]]
done
[[ "$(printf '%s\n' "$source_password" "$neighbor_password" "$restored_password" "$source_runtime" "$neighbor_runtime" "$restored_runtime" "$fixture_secret" | sort -u | wc -l)" -eq 7 ]]

create_cluster() {
    local name=$1 port=$2 secret=$3 folder="$work/$1"
    mkdir -m 700 -- "$folder"
    printf '%s\n' "$secret" > "$folder/password"
    "${server_env[@]}" "$server_bin/initdb" -D "$folder/data" --username=wf_recovery_admin \
        --auth-local=scram-sha-256 --auth-host=scram-sha-256 --pwfile="$folder/password" \
        --no-locale --encoding=UTF8 </dev/null > "$folder/init.log" 2>&1
    rm -- "$folder/password"
    clusters+=("$name")
    "${server_env[@]}" "$server_bin/pg_ctl" -D "$folder/data" -l "$folder/pg.log" -w -t 15 \
        -o "-h 127.0.0.1 -p $port -k ''" start \
        </dev/null > "$folder/start.log" 2>&1
    # The sandbox does not allow binding Unix-domain sockets. Before any
    # client can mutate the cluster, pin authenticated TCP to our fresh data directory.
    local pid_file="$folder/data/postmaster.pid"
    local -a pid_fields
    [[ -f "$pid_file" && ! -L "$pid_file" && -O "$pid_file" ]]
    mapfile -t pid_fields < "$pid_file"
    [[ "${pid_fields[0]-}" =~ ^[1-9][0-9]*$ && "${pid_fields[1]-}" == "$folder/data" \
        && "${pid_fields[3]-}" == "$port" && -z "${pid_fields[4]-}" && "${pid_fields[5]-}" == 127.0.0.1 ]]
}

query() {
    local port=$1 password=$2 database=$3 statement=$4
    "${base_env[@]}" PGPASSWORD="$password" PGCONNECT_TIMEOUT=4 "$pg_bin/psql" \
        -X -w -qAt -v ON_ERROR_STOP=1 --host=127.0.0.1 --port="$port" --username=wf_recovery_admin \
        --dbname="$database" --command="$statement" </dev/null 2>> "$work/client.log"
}

verify_endpoint() {
    local name=$1 port=$2 secret=$3 database=$4 tcp_identity data_dir="$work/$1/data"
    local probe="SELECT current_setting('data_directory') || '|' || system_identifier::text FROM pg_control_system()"
    tcp_identity="$(query "$port" "$secret" "$database" "$probe")" || return 1
    [[ "$tcp_identity" =~ ^"$data_dir"\|[0-9]+$ ]] || return 1
    [[ "$(query "$port" "$secret" "$database" "SELECT host(inet_server_addr()) || '|' || current_database() || '|' || current_user || '|' || (current_setting('server_version_num')::int / 10000)::text")" == "127.0.0.1|$database|wf_recovery_admin|17" ]] || return 1
    printf '%s\n' "${tcp_identity#*|}"
}

configure_runtime() {
    local name=$1 port=$2 admin=$3 database=$4 password=$5
    # Database objects belong to the bootstrap role. Restore never grants the
    # runtime app ownership or privileged capabilities, and no source ACLs are reused.
    "${base_env[@]}" PGPASSWORD="$admin" PGCONNECT_TIMEOUT=4 "$pg_bin/psql" \
        -X -w -qAt -v ON_ERROR_STOP=1 --host=127.0.0.1 --port="$port" --username=wf_recovery_admin \
        --dbname="$database" --file=- > /dev/null 2>> "$work/client.log" <<SQL
CREATE ROLE wf_recovery LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '$password';
REVOKE ALL ON DATABASE postgres, template0, template1, $database FROM PUBLIC;
GRANT CONNECT ON DATABASE $database TO wf_recovery;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO wf_recovery;
SELECT format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO wf_recovery', tablename)
FROM pg_tables WHERE schemaname = 'public'
  AND tablename NOT IN ('alembic_version', 'wf_portable_source_marker')
\gexec
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO wf_recovery;
SQL
    if [[ "$name" == source ]]; then
        query "$port" "$admin" "$database" 'REVOKE ALL ON DATABASE wf_platform FROM PUBLIC' > /dev/null
        [[ "$(query "$port" "$admin" "$database" "SELECT NOT has_database_privilege('wf_recovery', 'wf_platform', 'CONNECT')")" == t ]]
    fi
    local policy="SELECT NOT rolsuper AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolreplication AND NOT rolbypassrls AND NOT has_database_privilege('wf_recovery', current_database(), 'CREATE') AND NOT has_database_privilege('wf_recovery', current_database(), 'TEMP') AND NOT has_database_privilege('wf_recovery', 'postgres', 'CONNECT') AND NOT has_database_privilege('wf_recovery', 'template1', 'CONNECT') AND NOT has_schema_privilege('wf_recovery', 'public', 'CREATE') AND NOT pg_has_role('wf_recovery', 'wf_recovery_admin', 'MEMBER') AND NOT has_table_privilege('wf_recovery', 'public.alembic_version', 'UPDATE') AND (SELECT bool_and(has_table_privilege('wf_recovery', 'public.schedule_bookings', privilege)) FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) AS permissions(privilege)) AND NOT has_table_privilege('wf_recovery', 'public.schedule_bookings', 'TRUNCATE') FROM pg_roles WHERE rolname = 'wf_recovery'"
    [[ "$(query "$port" "$admin" "$database" "$policy")" == t ]]
    local identity
    identity="$("${base_env[@]}" PGPASSWORD="$password" PGCONNECT_TIMEOUT=4 "$pg_bin/psql" \
        -X -w -qAt -v ON_ERROR_STOP=1 --host=127.0.0.1 --port="$port" --username=wf_recovery \
        --dbname="$database" --command="SELECT current_user || '|' || current_database()" \
        </dev/null 2>> "$work/client.log")"
    [[ "$identity" == "wf_recovery|$database" ]]
}

stage='fresh source cluster'
create_cluster source "$source_port" "$source_password"
source_id="$(verify_endpoint source "$source_port" "$source_password" postgres)"
query "$source_port" "$source_password" postgres 'CREATE DATABASE wf_source TEMPLATE template0' > /dev/null
query "$source_port" "$source_password" postgres 'CREATE DATABASE wf_platform TEMPLATE template0' > /dev/null
[[ "$(verify_endpoint source "$source_port" "$source_password" wf_source)" == "$source_id" ]]

stage='fresh independent neighbor'
create_cluster neighbor "$neighbor_port" "$neighbor_password"
neighbor_id="$(verify_endpoint neighbor "$neighbor_port" "$neighbor_password" postgres)"
query "$neighbor_port" "$neighbor_password" postgres 'CREATE DATABASE wf_neighbor TEMPLATE template0' > /dev/null
[[ "$(verify_endpoint neighbor "$neighbor_port" "$neighbor_password" wf_neighbor)" == "$neighbor_id" ]]
[[ "$source_id" != "$neighbor_id" ]]

stage='blank restore destination'
create_cluster restored "$restored_port" "$restored_password"
restored_id="$(verify_endpoint restored "$restored_port" "$restored_password" postgres)"
query "$restored_port" "$restored_password" postgres 'CREATE DATABASE wf_restored TEMPLATE template0' > /dev/null
[[ "$(verify_endpoint restored "$restored_port" "$restored_password" wf_restored)" == "$restored_id" ]]
[[ "$restored_id" != "$source_id" && "$restored_id" != "$neighbor_id" ]]
[[ "$(query "$restored_port" "$restored_password" wf_restored "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'")" == 0 ]]

stage='isolated application migrations and synthetic fixture'
source_url="postgresql+psycopg://wf_recovery:$source_runtime@127.0.0.1:$source_port/wf_source"
neighbor_url="postgresql+psycopg://wf_recovery:$neighbor_runtime@127.0.0.1:$neighbor_port/wf_neighbor"
restored_url="postgresql+psycopg://wf_recovery:$restored_runtime@127.0.0.1:$restored_port/wf_restored"
for database_url in \
    "postgresql+psycopg://wf_recovery_admin:$source_password@127.0.0.1:$source_port/wf_source" \
    "postgresql+psycopg://wf_recovery_admin:$neighbor_password@127.0.0.1:$neighbor_port/wf_neighbor"; do
    (cd -- "$repo/backend" && "${base_env[@]}" DATABASE_URL="$database_url" SMARTQUEUE_ENV=test \
        SMARTQUEUE_SECRET="$fixture_secret" "$python" -m alembic upgrade head) </dev/null >> "$work/migrate.log" 2>&1
done
configure_runtime source "$source_port" "$source_password" wf_source "$source_runtime"
configure_runtime neighbor "$neighbor_port" "$neighbor_password" wf_neighbor "$neighbor_runtime"
(cd -- "$repo/backend" && "${base_env[@]}" DATABASE_URL="$source_url" WINTERFELL_PORTABLE_NEIGHBOR_URL="$neighbor_url" \
    SMARTQUEUE_ENV=test SMARTQUEUE_SECRET="$fixture_secret" WINTERFELL_PORTABLE_FIXTURE=1 \
    "$python" "$fixture" seed "$work/fixture.json") </dev/null > "$work/seed.log" 2>&1
[[ -f "$work/fixture.json" && ! -L "$work/fixture.json" && -O "$work/fixture.json" ]]
[[ "$(stat -c '%a' "$work/fixture.json")" == 600 ]]

stage='scoped synthetic archive'
# These harmless marker tables make the database boundary observable even when
# tenant migrations also define empty platform-related tables.
query "$source_port" "$source_password" wf_source \
    'CREATE TABLE wf_portable_source_marker (n int); INSERT INTO wf_portable_source_marker VALUES (1)' > /dev/null
query "$source_port" "$source_password" wf_platform \
    'CREATE TABLE wf_portable_platform_marker (n int); INSERT INTO wf_portable_platform_marker VALUES (2); CREATE TABLE platform_monthly_invoices (n int); INSERT INTO platform_monthly_invoices VALUES (2)' > /dev/null
query "$neighbor_port" "$neighbor_password" wf_neighbor \
    'CREATE TABLE wf_portable_neighbor_marker (n int); INSERT INTO wf_portable_neighbor_marker VALUES (3)' > /dev/null
migration_head="$(query "$source_port" "$source_password" wf_source 'SELECT version_num FROM public.alembic_version ORDER BY version_num')"
[[ "$migration_head" =~ ^[A-Za-z0-9_]{1,64}$ ]]
schema_dump() {
    local port=$1 password=$2 database=$3 destination=$4
    # Remove only pg_dump's randomized plain-text session fence markers; keep all DDL.
    "${base_env[@]}" PGPASSWORD="$password" PGCONNECT_TIMEOUT=4 "$pg_bin/pg_dump" \
        -w --host=127.0.0.1 --port="$port" --username=wf_recovery_admin --dbname="$database" \
        --schema-only --schema=public --no-owner --no-acl </dev/null 2>> "$work/schema.log" |
        sed -E '/^\\(un)?restrict[[:space:]]/d' > "$destination"
    [[ -s "$destination" ]]
}
# PostgreSQL may re-deparse a CHECK after parsing its dump SQL (e.g.
# array casts and associative AND grouping). Export schema independently.
# Compare complete definitions after both disposable targets parse once.
source_schema_archive="$work/source-schema.dump"
"${base_env[@]}" PGPASSWORD="$source_password" PGCONNECT_TIMEOUT=4 "$pg_bin/pg_dump" \
    -w --host=127.0.0.1 --port="$source_port" --username=wf_recovery_admin --dbname=wf_source \
    --format=custom --schema-only --no-owner --no-acl --file="$source_schema_archive" \
    </dev/null > "$work/schema-export.log" 2>&1
[[ -s "$source_schema_archive" && "$(stat -c '%a' "$source_schema_archive")" == 600 ]]
archive="$work/tenant.dump"
"${base_env[@]}" PGPASSWORD="$source_password" PGCONNECT_TIMEOUT=4 "$pg_bin/pg_dump" \
    -w --host=127.0.0.1 --port="$source_port" --username=wf_recovery_admin --dbname=wf_source \
    --format=custom --no-owner --no-acl --file="$archive" </dev/null > "$work/dump.log" 2>&1
[[ -s "$archive" && "$(stat -c '%a' "$archive")" == 600 ]]
archive_bytes="$(stat -c '%s' "$archive")"
read -r archive_hash _ <<< "$(sha256sum -- "$archive")"
[[ "$archive_hash" =~ ^[0-9a-f]{64}$ && "$archive_bytes" =~ ^[1-9][0-9]*$ ]]
"${base_env[@]}" "$pg_bin/pg_restore" --list "$archive" > "$work/archive.toc" 2> "$work/toc.log"
"${base_env[@]}" "$python" "$repo/scripts/check-portable-fixture-inventory.py" "$work/archive.toc"

stage='restore into blank cluster'
"${base_env[@]}" PGPASSWORD="$restored_password" PGCONNECT_TIMEOUT=4 "$pg_bin/pg_restore" \
    -w --host=127.0.0.1 --port="$restored_port" --username=wf_recovery_admin --dbname=wf_restored \
    --no-owner --no-acl --exit-on-error --single-transaction "$archive" </dev/null > "$work/restore.log" 2>&1

stage='stop original before restored app reads'
"${server_env[@]}" "$server_bin/pg_ctl" -D "$work/source/data" -w -t 15 -m fast stop </dev/null > "$work/source/stop.log" 2>&1
[[ ! -e "$work/source/data/postmaster.pid" ]]
[[ "$(verify_endpoint restored "$restored_port" "$restored_password" wf_restored)" == "$restored_id" ]]
[[ "$(verify_endpoint neighbor "$neighbor_port" "$neighbor_password" wf_neighbor)" == "$neighbor_id" ]]
[[ "$(query "$restored_port" "$restored_password" wf_restored "SELECT n FROM wf_portable_source_marker WHERE n = 1")" == 1 ]]
[[ "$(query "$restored_port" "$restored_password" wf_restored "SELECT to_regclass('public.wf_portable_platform_marker') IS NULL AND to_regclass('public.wf_portable_neighbor_marker') IS NULL AND to_regclass('public.platform_monthly_invoices') IS NULL AND NOT EXISTS (SELECT 1 FROM pg_database WHERE datname IN ('wf_neighbor', 'wf_platform'))")" == t ]]
[[ "$(query "$neighbor_port" "$neighbor_password" wf_neighbor "SELECT n FROM wf_portable_neighbor_marker WHERE n = 3")" == 3 ]]

stage='compare restored migration and public schema'
[[ "$(query "$restored_port" "$restored_password" wf_restored 'SELECT version_num FROM public.alembic_version ORDER BY version_num')" == "$migration_head" ]]
query "$restored_port" "$restored_password" wf_restored 'CREATE DATABASE wf_schema_reference TEMPLATE template0' > /dev/null
"${base_env[@]}" PGPASSWORD="$restored_password" PGCONNECT_TIMEOUT=4 "$pg_bin/pg_restore" \
    -w --host=127.0.0.1 --port="$restored_port" --username=wf_recovery_admin --dbname=wf_schema_reference \
    --no-owner --no-acl --exit-on-error --single-transaction "$source_schema_archive" \
    </dev/null > "$work/schema-replay.log" 2>&1
[[ "$(query "$restored_port" "$restored_password" wf_schema_reference 'SELECT count(*) FROM public.alembic_version')" == 0 ]]
schema_dump "$restored_port" "$restored_password" wf_schema_reference "$work/reference-schema.sql"
schema_dump "$restored_port" "$restored_password" wf_restored "$work/restored-schema.sql"
cmp -s -- "$work/reference-schema.sql" "$work/restored-schema.sql"
query "$restored_port" "$restored_password" wf_restored 'DROP DATABASE wf_schema_reference' > /dev/null

stage='restore least-privilege application access'
configure_runtime restored "$restored_port" "$restored_password" wf_restored "$restored_runtime"

stage='verify restored receipts and new independent neighbor booking'
(cd -- "$repo/backend" && "${base_env[@]}" DATABASE_URL="$restored_url" WINTERFELL_PORTABLE_NEIGHBOR_URL="$neighbor_url" \
    SMARTQUEUE_ENV=test SMARTQUEUE_SECRET="$fixture_secret" WINTERFELL_PORTABLE_FIXTURE=1 \
    "$python" "$fixture" verify "$work/fixture.json") </dev/null > "$work/verify.log" 2>&1
