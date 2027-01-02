#!/usr/bin/env bash
# What a sleeping sandbox takes, with microsandbox as Loft uses it. Not for master.
set -uo pipefail
sudo chmod 666 /dev/kvm
sudo apt-get install -qq -y zstd lz4 jq >/dev/null 2>&1
nproc; free -m; df -h / /mnt; uname -r
W=$HOME/w; mkdir -p $W; cd $W
curl -sSfL https://github.com/superradcompany/microsandbox/releases/download/v0.8.7/microsandbox-linux-x86_64.tar.gz | tar xz; find . -maxdepth 3 | head
export MSB_HOME=$W/home; mkdir -p $MSB_HOME/bin $MSB_HOME/lib
(cd $GITHUB_WORKSPACE/crates && cargo build --locked -q -p loft-microsandbox --example sleep-trial) || exit 1
T=$GITHUB_WORKSPACE/crates/target/debug/examples/sleep-trial
export MSB_BACKEND=local
trial() { timeout -k 5 300 $T "$@" </dev/null; }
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
A=$MSB_HOME/asleep/loft-one.msb
size() { echo "   FILE $(( $(stat -c %s $1) / 1048576 )) MB, memory $(tar tvf $1 | awk '/objects/{s+=$3} END{print int(s/1048576)}') MB, zstd -1 $(( $(zstd -1 -T0 -c $1 | wc -c) / 1048576 )) MB, lz4 $(( $(lz4 -1 -c $1 | wc -c) / 1048576 )) MB"; }
IMAGE=ghcr.io/tarik02/containers/sandbox-generic:nightly-20270101-4485aee
probe() {
  took user $1 'curl -s localhost:4999'
  took user $1 'cd ~/loft && git status --porcelain | wc -l'
  took user $1 'cd ~/loft && git status --porcelain | wc -l'
  took user $1 'cd ~/loft && (pnpm typecheck 2>&1 | tail -1)'
}
echo "== hardly used: two alike"
trial create small $IMAGE || exit 1; user small 'echo hi'; trial old small; size $MSB_HOME/asleep/loft-small.msb
trial wake small; rm -f $MSB_HOME/asleep/loft-small.msb; msb remove -f loft-small
trial create fresh $IMAGE; user fresh 'echo hi'; trial new fresh; size $MSB_HOME/asleep/loft-fresh.msb
trial wake fresh; msb remove -f loft-fresh
echo "== work in it, as an agent does"
trial create one $IMAGE || exit 1
took user loft-one 'cd ~ && git clone -q https://github.com/tarik02-org/loft && cd loft && (pnpm install --frozen-lockfile 2>&1 | tail -1)'
took user loft-one 'cd ~/loft && (pnpm typecheck 2>&1 | tail -1)'
took user loft-one 'cd ~/loft && (pnpm exec vp test run packages/utils 2>&1 | tail -3)'
user loft-one 'cd ~/loft && setsid -f node -e "const keep=[];for(let i=0;i<300;i++)keep.push(Buffer.alloc(1048576,i%251+1));require(\"http\").createServer((_, r) => r.end(String(keep.length))).listen(4999)" >/dev/null 2>&1 </dev/null; sleep 2'
guest loft-one
echo "== as it is now"
trial old one; mv $A now.msb; size now.msb
echo "== the same one, woken, put to sleep with this change"
cold; ln now.msb $A; trial wake one; rss loft-one; echo; probe loft-one
msb remove -f loft-one; cold; ln now.msb $A; trial wake one
trial new one; size $A
echo "== woken from that"
cp $A light.msb; cold; trial wake one; rss loft-one; echo; probe loft-one
echo "== and asleep once more"
trial new one; size $A
echo "== the same one again, woken, without this change"
rm -f $A light.msb; ln now.msb $A; trial wake one; trial old one; size $A
df -h /
# again
