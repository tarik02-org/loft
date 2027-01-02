#!/usr/bin/env bash
# What a sleeping sandbox takes, with microsandbox as Loft uses it. Not for master.
set -uo pipefail
sudo chmod 666 /dev/kvm
sudo apt-get install -qq -y zstd lz4 jq >/dev/null 2>&1
nproc; free -m; df -h / /mnt; uname -r
W=$HOME/w; mkdir -p $W; cd $W
curl -sSfL https://github.com/superradcompany/microsandbox/releases/download/v0.8.7/microsandbox-linux-x86_64.tar.gz | tar xz; find . -maxdepth 3 | head
export MSB_HOME=$W/home; mkdir -p $MSB_HOME/bin $MSB_HOME/lib
mv msb $MSB_HOME/bin/; mv libkrunfw* $MSB_HOME/lib/; ls -la $MSB_HOME/*
( cd $MSB_HOME/lib && f=$(ls libkrunfw.so.*.*.* | head -1) && ln -sf $f libkrunfw.so.5 && ln -sf $f libkrunfw.so )
msb() { timeout -k 5 240 $MSB_HOME/bin/msb "$@" </dev/null; }
msb --version
now() { date +%s.%N; }
took() { local s=$(now); "$@"; local c=$?; printf '   [%.1f s, exit %s] %s\n' "$(echo "$(now) - $s" | bc)" $c "$(echo "$*" | tr '\n' ' ' | cut -c1-110)"; return $c; }
root() { local n=$1; shift; msb exec -u root --no-tty --no-stdin "$n" -- bash -lc "$*"; }
user() { local n=$1; shift; msb exec --no-tty --no-stdin "$n" -- bash -lc "$*"; }
pid() { pgrep -f "$MSB_HOME/bin/msb" | while read p; do echo "$(awk '/VmRSS/{print $2}' /proc/$p/status 2>/dev/null) $p"; done | sort -rn | head -1 | cut -d' ' -f2; }
rss() { awk '/^Rss/{r=$2} /^Anonymous/{a=$2} END{printf "rss %d MB anon %d MB", r/1024, a/1024}' /proc/$(pid $1)/smaps_rollup; }
guest() { root $1 "awk '/^(MemTotal|MemFree|Buffers|Cached|AnonPages|Slab|Shmem):/{printf \"%s %d  \", \$1, \$2/1024}' /proc/meminfo; echo"; }
cold() { sync; echo 3 | sudo tee /proc/sys/vm/drop_caches >/dev/null; }
IMAGE=ghcr.io/tarik02/containers/sandbox-generic:nightly-20270101-4485aee
save() { msb pause $1; took msb snap create --sandbox $1 -o $2 --full --plain-tar -f -q; echo "   FILE $(( $(stat -c %s $2) / 1048576 )) MB, memory $(tar tvf $2 | awk '/objects/{s+=$3} END{print int(s/1048576)}') MB"; msb remove -f $1; }
wake() { cold; took msb restore $1 --name $2 -q "${@:3}"; }
# As Loft packs a folder, with what the server reads from its disk for it.
pack() {
  local p=$(pid $1) r0 r1
  r0=$(sudo awk '/^read_bytes/{print $2}' /proc/$p/io)
  took user $1 'mkdir -p ~/.cache/loft; time timeout 220 tar -czf ~/.cache/loft/archive.tar.gz --exclude=./.cache/loft -C ~ .; echo tar $?; ls -l ~/.cache/loft/archive.tar.gz' 2>&1
  r1=$(sudo awk '/^read_bytes/{print $2}' /proc/$p/io)
  echo "   read from the server's disk meanwhile: $(( (r1 - r0) / 1048576 )) MB"; guest $1; rss $1; echo
  root $1 'ps -eo pid,user,rss,pcpu,etimes,comm --sort=-rss | head -8'
}
# What was written right before it slept.
fresh_files() { user $1 'cd ~/loft && git config user.email a@b.c && git config user.name a && for i in $(seq 1 300); do head -c 20000 /dev/urandom > new-$i.txt; done && git add -A && git commit -qm new && git rev-parse HEAD && cat new-*.txt | sha256sum > ~/sum && cat ~/sum'; }
look() { user $1 'cd ~/loft; cat ~/sum; ls new-*.txt | wc -l; cat new-*.txt | sha256sum; git rev-parse HEAD; git fsck --no-dangling 2>&1 | tail -3; git status --porcelain | wc -l'; }
ends() { took root $1 'kill -TERM -1; sleep 2; kill -KILL -1'; root $1 'ps -eo pid,user,rss,comm --sort=-rss | head -5'; }
echo "== work in it, and fill its memory"
took msb create $IMAGE --name a -c 2 -m 4G --max-memory 12G --root-disk 32G -q || exit 1
took user a 'cd ~ && git clone -q https://github.com/tarik02-org/loft && cd loft && (pnpm install --frozen-lockfile 2>&1 | tail -1)'
took user a 'cd ~/loft && (pnpm typecheck 2>&1 | tail -1)'
cat > hold.js <<'J'
// Programs that hold memory and look at some of it now and then.
const { randomFillSync } = require("crypto"), fs = require("fs");
const free = () => Number(/MemAvailable:\s+(\d+)/.exec(fs.readFileSync("/proc/meminfo", "utf8"))[1]) / 1024;
const kept = [];
while (free() > 130) kept.push(randomFillSync(Buffer.allocUnsafeSlow(8 << 20)));
setInterval(() => { let sum = 0; for (const one of kept) sum += one[(Math.random() * one.length) | 0]; }, 1000);
J
msb copy hold.js a:/tmp/hold.js 2>/dev/null || user a "echo $(base64 -w0 hold.js) | base64 -d > /tmp/hold.js"
user a 'setsid -f node /tmp/hold.js >/dev/null 2>&1 </dev/null; sleep 25'
guest a; rss a; echo
echo "== files written right before it sleeps, without a word to the disk"
fresh_files a; save a full.msb
echo "== disk only, of one that didn't sync"; wake ./full.msb b --disk-only -c 2 -m 4G; look b; pack b; msb remove -f b
echo "== all of it, as Loft does now"; wake ./full.msb c; guest c; pack c; msb remove -f c
echo "== all of it, and its programs are ended first"; wake ./full.msb d; ends d; guest d; look d; pack d
echo "== one that syncs before it sleeps, then disk only"
user d 'cd ~/loft && git rm -q "new-*.txt" && git commit -qm less'; fresh_files d
took root d 'sync; echo 3 > /proc/sys/vm/drop_caches; echo 1 > /proc/sys/vm/compact_memory'; sleep 10
save d synced.msb
wake ./synced.msb e --disk-only -c 2 -m 4G; look e; pack e; msb remove -f e
echo "== the same with its memory"; wake ./synced.msb f; ends f; pack f
df -h /
