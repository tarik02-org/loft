#!/usr/bin/env bash
# What a sleeping sandbox takes, with microsandbox as Loft uses it. Not for master.
set -uo pipefail
sudo chmod 666 /dev/kvm
sudo apt-get install -qq -y zstd jq >/dev/null 2>&1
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
size() { echo "   FILE $1: $(( $(stat -c %s $1) / 1048576 )) MB, zstd -1 $(( $(zstd -1 -T0 -c $1 | wc -c) / 1048576 )) MB; of it memory and state $(tar tvf $1 | awk '/objects/{s+=$3} END{print int(s/1048576)}') MB, disk $(tar tvf $1 | awk '/layer|ext4|upper/{s+=$3} END{print int(s/1048576)}') MB"; }
let_go() { root $1 'sync; echo 3 > /proc/sys/vm/drop_caches; echo 1 > /proc/sys/vm/compact_memory'; }
save() { took msb snap create --sandbox $1 -o $2 --full --plain-tar -f -q && size $2; }

echo "== create"
took msb create ghcr.io/tarik02/containers/sandbox-generic:nightly-20270101-4485aee --name a -c 2 -m 4G --max-memory 12G --root-disk 32G -q || exit 1
pgrep -af msb | cut -c1-200
root a 'id; cat /sys/module/page_reporting/parameters/page_reporting_order; id agent; ls /opt/tools/bin | head -40'
guest a; rss a; echo
save a fresh.msb; tar tvf fresh.msb | head -20; rm fresh.msb

echo "== work in it, as an agent does"
took user a 'id; cd ~ && git clone -q https://github.com/tarik02-org/loft && cd loft && (pnpm install --frozen-lockfile 2>&1 | tail -3)'
took user a 'cd ~/loft && (pnpm typecheck 2>&1 | tail -3)'
took user a 'cd ~/loft && (pnpm exec vp test run packages/utils 2>&1 | tail -5)'
user a 'cd ~/loft && setsid -f node -e "const keep=[];for(let i=0;i<300;i++)keep.push(Buffer.alloc(1048576,i%251+1));require(\"http\").createServer((_, r) => r.end(String(keep.length))).listen(4999)" >/dev/null 2>&1 </dev/null; sleep 2'
guest a; rss a; echo
probe() { # what somebody notices who comes back
  took user $1 'curl -s localhost:4999'
  took user $1 'cd ~/loft && git status --porcelain | wc -l'
  took user $1 'cd ~/loft && git status --porcelain | wc -l'
  took user $1 'cd ~/loft && (pnpm typecheck 2>&1 | tail -1)'
}
echo "== before any sleep"; probe a

echo "== 1. as it is now"
guest a; rss a; echo
msb pause a; save a ./now.msb; msb resume a

echo "== 2. it lets go of its caches"
took let_go a
for i in $(seq 1 25); do echo "  $((i*2)) s: $(rss a)"; sleep 2; done
guest a
msb pause a; save a ./light.msb

echo "== wake 1"; msb remove -f a || msb rm -f a
sync; echo 3 | sudo tee /proc/sys/vm/drop_caches >/dev/null
took msb restore ./now.msb --name b -q; rss b; echo; probe b; msb remove -f b
echo "== wake 2"
sync; echo 3 | sudo tee /proc/sys/vm/drop_caches >/dev/null
took msb restore ./light.msb --name c -q; rss c; echo; probe c
rm now.msb
echo "== sleeps again after that wake"
guest c; took let_go c; for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do echo "  $((i*2)) s: $(rss c)"; sleep 2; done
msb pause c; save c again.msb; msb remove -f c
echo "== disk only, out of the same file"
took msb restore ./light.msb --name d --disk-only -c 2 -m 4G -q; probe d
took msb stop d; took msb snap create --sandbox d -o disk.msb --plain-tar -f -q; size disk.msb
echo "== with zstd"
msb start d; probe d; took msb snap create --sandbox d -o z.msb --full -f -q; ls -l z.msb
echo "== zeros over what is free, in place of waiting"
cat > zero.sh <<'E2'
n=$(awk '/MemFree/{print int($2/1024)-150}' /proc/meminfo)
head -c ${n}M /dev/zero | tail -c ${n}M >/dev/null
E2
guest d; rss d; echo; took let_go d; took root d "$(cat zero.sh)"; rss d; echo
msb pause d; save d zero.msb
df -h /
