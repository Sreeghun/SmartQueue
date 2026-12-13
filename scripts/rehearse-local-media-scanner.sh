#!/usr/bin/env bash
# Harmless synthetic local scanner smoke. No application runtime, database or uploads.
set -euo pipefail
shopt -s inherit_errexit
umask 077

usage() {
    printf '%s\n' 'Usage: rehearse-local-media-scanner.sh --preflight-only|--run-disposable /absolute/trusted-clamd /absolute/python [/absolute/trusted-lib-dir] [--expected-version 1.MINOR.PATCH]' >&2
    exit 2
}

[[ $# -ge 3 && $# -le 6 ]] || usage
mode=$1
clamd=$2
python=$3
shift 3
library_dir=''
if [[ "${1-}" == /* ]]; then
    library_dir=$1
    shift
fi
expected_version=''
if (( $# != 0 )); then
    [[ $# -eq 2 && "$1" == --expected-version && "$2" =~ ^1\.[0-9]+\.[0-9]+$ ]] || usage
    expected_version=$2
fi
[[ "$mode" == --preflight-only || "$mode" == --run-disposable ]] || usage
[[ "$clamd" = /* && -f "$clamd" && -x "$clamd" && "$python" = /* && -f "$python" && -x "$python" ]] || usage
[[ -z "$library_dir" || ( "$library_dir" = /* && -d "$library_dir" ) ]] || usage
[[ "${SMARTQUEUE_ENV:-test}" == test ]] || { printf '%s\n' 'Refusing a non-test runtime.' >&2; exit 2; }
for name in DATABASE_URL TEST_DATABASE_URL SMARTQUEUE_MEDIA_CLAMD_PORT WINTERFELL_LOCAL_SCANNER_PORT WINTERFELL_LOCAL_SCANNER_FIXTURE; do
    [[ -z "${!name-}" ]] || { printf '%s\n' 'Refusing inherited database or scanner settings.' >&2; exit 2; }
done

repo="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)"
fixture="$repo/backend/scripts/phase1_local_media_fixture.py"
base_env=(/usr/bin/env -i PATH=/usr/bin:/bin LC_ALL=C PYTHONDONTWRITEBYTECODE=1)
daemon_env=("${base_env[@]}")
if [[ -n "$library_dir" ]]; then
    daemon_env+=(LD_LIBRARY_PATH="$(cd -- "$library_dir" && pwd -P)")
fi

actual="$("${daemon_env[@]}" /usr/bin/timeout -k 2 5 "$clamd" --version --config-file=/dev/null </dev/null 2>/dev/null)" ||
    { printf '%s\n' 'ClamAV version check failed; no scanner started.' >&2; exit 1; }
version_pattern='^ClamAV (1\.[0-9]+\.[0-9]+)(/[^[:cntrl:]]+)?$'
[[ "$actual" =~ $version_pattern ]] ||
    { printf '%s\n' 'Unrecognized ClamAV 1.x version; no scanner started.' >&2; exit 1; }
version="${BASH_REMATCH[1]}"
if [[ -n "$expected_version" && "$version" != "$expected_version" ]]; then
    printf 'Expected ClamAV %s, got %s; no scanner started.\n' "$expected_version" "$version" >&2
    exit 1
fi
if [[ "$mode" == --preflight-only ]]; then
    printf 'ClamAV %s preflight passed. No scanner started.\n' "$version"
    exit 0
fi
[[ "$(id -u)" != 0 && -f "$fixture" ]] ||
    { printf '%s\n' 'Use a non-root user and the checked-in synthetic fixture runner. No scanner started.' >&2; exit 2; }

work="$(mktemp -d /tmp/wf-scan.XXXXXXXX)"
base_env+=(HOME="$work" TMPDIR="$work")
daemon_env+=(HOME="$work" TMPDIR="$work")
stage='prepare'
daemon_pid=

daemon_running() {
    local job
    [[ -n "$daemon_pid" ]] || return 1
    while IFS= read -r job; do
        [[ "$job" != "$daemon_pid" ]] || return 0
    done < <(jobs -pr)
    return 1
}

stop_daemon() {
    local attempt
    [[ -n "$daemon_pid" ]] || return 0
    if daemon_running; then
        kill -TERM "$daemon_pid" 2>/dev/null || :
        for attempt in {1..30}; do
            daemon_running || break
            sleep 0.1
        done
    fi
    if daemon_running; then
        kill -KILL "$daemon_pid" 2>/dev/null || :
        for attempt in {1..10}; do
            daemon_running || break
            sleep 0.1
        done
    fi
    daemon_running && return 1
    wait "$daemon_pid" 2>/dev/null || :
    daemon_pid=
    return 0
}

cleanup() {
    local result=$? incomplete=0
    trap - EXIT
    trap '' INT TERM
    set +e
    stop_daemon || incomplete=1
    if [[ "$work" =~ ^/tmp/wf-scan\.[[:alnum:]]{8}$ && -O "$work" && -d "$work" && ! -L "$work" ]]; then
        (( incomplete != 0 )) || rm -rf -- "$work" || incomplete=1
    else
        incomplete=1
    fi
    if (( incomplete != 0 )); then
        printf '%s\n' 'Local scanner cleanup did not finish. No success claimed.' >&2
        (( result != 0 )) || result=1
    fi
    if (( result != 0 )); then
        printf 'Local synthetic scanner smoke stopped at: %s.\n' "$stage" >&2
    else
        printf 'ClamAV %s synthetic adapter and private processing smoke passed: clean, harmless marker, stream limit and scanner outage. No signature freshness or production scanner verified. Temporary files removed.\n' "$version"
    fi
    exit "$result"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

mkdir -m 700 -- "$work/db" "$work/scanner-tmp"
fixture_env=("${base_env[@]}" SMARTQUEUE_ENV=test WINTERFELL_LOCAL_SCANNER_FIXTURE=1)
"${fixture_env[@]}" /usr/bin/timeout -k 2 10 "$python" "$fixture" prepare "$work" \
    </dev/null > "$work/prepare.log" 2>&1
signature="$work/db/synthetic-marker.hsb"
for sample in "$work/clean.png" "$work/marked.png" "$signature"; do
    [[ -f "$sample" && ! -L "$sample" && -O "$sample" && "$(stat -c %a "$sample")" == 600 ]]
done
[[ "$(stat -c %s "$signature")" -le 256 ]]
[[ "$(stat -c %s "$work/clean.png")" -le 8192 && "$(stat -c %s "$work/marked.png")" -le 8192 ]]
shopt -s dotglob nullglob
entries=("$work/db/"*)
[[ "${#entries[@]}" -eq 1 && "${entries[0]}" == "$signature" ]]
shopt -u dotglob nullglob
read -r marked_hash _ <<< "$(sha256sum -- "$work/marked.png")"
read -r clean_hash _ <<< "$(sha256sum -- "$work/clean.png")"
marked_bytes="$(stat -c %s "$work/marked.png")"
pattern="^${marked_hash}:${marked_bytes}:[A-Za-z0-9_.-]{1,80}$"
[[ "$clean_hash" != "$marked_hash" && "$(cat -- "$signature")" =~ $pattern ]]

stage='select private loopback endpoint'
port="$("${base_env[@]}" "$python" - <<'PY'
from socket import AF_INET, SOCK_STREAM, socket
with socket(AF_INET, SOCK_STREAM) as endpoint:
    endpoint.bind(("127.0.0.1", 0))
    print(endpoint.getsockname()[1])
PY
)"
[[ "$port" =~ ^[1-9][0-9]{3,4}$ ]] && (( port >= 32768 && port <= 65535 ))
cat > "$work/clamd.conf" <<CONF
Foreground yes
TCPSocket $port
TCPAddr 127.0.0.1
DatabaseDirectory $work/db
TemporaryDirectory $work/scanner-tmp
PidFile $work/clamd.pid
StreamMaxLength 64K
ReadTimeout 3
CommandReadTimeout 3
MaxThreads 2
MaxQueue 4
CONF

stage='start and verify owned scanner listener'
"${daemon_env[@]}" "$clamd" --config-file="$work/clamd.conf" \
    </dev/null > "$work/daemon.log" 2>&1 &
daemon_pid=$!
"${base_env[@]}" /usr/bin/timeout -k 2 12 "$python" - "$work" "$daemon_pid" "$port" <<'PY'
from pathlib import Path
import os
import socket
import sys
import time

work = Path(sys.argv[1])
pid, port = int(sys.argv[2]), int(sys.argv[3])
proc = Path(f"/proc/{pid}")
expected = f"0100007F:{port:04X}"
deadline = time.monotonic() + 10

def owns_listener():
    if proc.stat().st_uid != os.getuid():
        return False
    pid_file = work / "clamd.pid"
    if pid_file.is_symlink() or pid_file.stat().st_uid != os.getuid() or pid_file.read_text().strip() != str(pid):
        return False
    inodes = set()
    for fd in (proc / "fd").iterdir():
        try:
            target = os.readlink(fd)
        except FileNotFoundError:
            continue
        if target.startswith("socket:[") and target.endswith("]"):
            inodes.add(target[8:-1])
    listeners = []
    for protocol in ("tcp", "tcp6"):
        table = proc / "net" / protocol
        if protocol == "tcp6" and not table.is_file():
            continue
        for line in table.read_text().splitlines()[1:]:
            row = line.split()
            if len(row) > 9 and row[3] == "0A" and row[9] in inodes:
                listeners.append((protocol, row[1]))
    return listeners == [("tcp", expected)]

while time.monotonic() < deadline:
    try:
        if owns_listener():
            with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as peer:
                peer.settimeout(0.75)
                peer.connect(("127.0.0.1", port))
                peer.sendall(b"zPING\x00")
                with peer.makefile("rb") as response:
                    if response.read(5) == b"PONG\x00":
                        raise SystemExit(0)
    except OSError:
        pass
    time.sleep(0.1)
raise SystemExit("A verified child-owned loopback scanner was not ready.")
PY

stage='real scanner and private fixture checks'
daemon_running
"${fixture_env[@]}" WINTERFELL_LOCAL_SCANNER_PORT="$port" /usr/bin/timeout -k 2 16 \
    "$python" "$fixture" scan "$work" </dev/null > "$work/scan.log" 2>&1

daemon_running
stage='stop local daemon'
stop_daemon
stage='fail closed on stopped scanner'
# Keep the exact recently stopped port reserved without accepting connections.
# If something else owns it by now, binding fails instead of contacting it.
"${fixture_env[@]}" WINTERFELL_LOCAL_SCANNER_PORT="$port" /usr/bin/timeout -k 2 10 \
    "$python" - "$fixture" "$work" <<'PY'
from socket import AF_INET, SOCK_STREAM, SOL_SOCKET, SO_REUSEADDR, socket
import os
import subprocess
import sys

port = int(os.environ["WINTERFELL_LOCAL_SCANNER_PORT"])
with socket(AF_INET, SOCK_STREAM) as stopped:
    stopped.setsockopt(SOL_SOCKET, SO_REUSEADDR, 1)  # Permit this stopped listener's TIME_WAIT.
    stopped.bind(("127.0.0.1", port))
    with open(os.path.join(sys.argv[2], "outage.log"), "xb") as log:
        child = subprocess.run(
            [sys.executable, sys.argv[1], "outage", sys.argv[2]],
            stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT,
            timeout=7, check=False,
        )
    raise SystemExit(child.returncode)
PY
