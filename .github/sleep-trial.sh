#!/usr/bin/env bash
# The program of this branch and the one of master put the same sandbox to sleep and wake it, in turns. Not for master.
set -uo pipefail
sudo apt-get update -qq >/dev/null 2>&1; sudo apt-get install -qq -y zfsutils-linux btrfs-progs xfsprogs >/dev/null 2>&1
sudo udevadm settle; sudo chmod 666 /dev/kvm
R=$GITHUB_WORKSPACE; W=$HOME/w; mkdir -p $W; cd $W
git -C $R worktree add -q $W/master f1c566cc
mkdir -p master/crates/microsandbox/examples; cp $R/crates/microsandbox/examples/sleep-trial.rs master/crates/microsandbox/examples/
sed -i 's://NEW ::' $R/crates/microsandbox/examples/sleep-trial.rs
export CARGO_TARGET_DIR=$W/target
(cd $R/crates && cargo build --locked -q -p loft-microsandbox --example sleep-trial) || exit 1; cp target/debug/examples/sleep-trial new
(cd master/crates && cargo build --locked -q -p loft-microsandbox --example sleep-trial) || exit 1; cp target/debug/examples/sleep-trial old
(cd $R/crates && cargo clippy --locked -q -p loft-microsandbox --all-targets -- --deny warnings; cargo test --locked -p loft-microsandbox --no-fail-fast 2>&1 | grep -E "^test .*(FAILED|packed|compress|drive|asleep|sleep|room)|test result|panicked" )

echo "== which drives compress"
t() { sudo chown $USER $2; echo -n "   $1"; ./new compresses $2; }
m() { truncate -s 2G $1.img; sudo mkdir -p /t/$1; }
t ext4 $W; t tmpfs /dev/shm 2>/dev/null
m xfs; mkfs.xfs -q xfs.img; sudo mount -o loop xfs.img /t/xfs; t xfs /t/xfs
m b1; mkfs.btrfs -q b1.img; sudo mount -o loop b1.img /t/b1; t btrfs /t/b1
sudo mkdir /t/b1/sub; sudo chown $USER /t/b1/sub; t "btrfs, folder" /t/b1/sub; btrfs property set /t/b1/sub compression zstd; t "btrfs, folder with the property" /t/b1/sub
m b2; mkfs.btrfs -q b2.img; sudo mount -o loop,compress=zstd:1 b2.img /t/b2; t "btrfs mounted with compress" /t/b2
m z; sudo zpool create -O mountpoint=/t/z z $W/z.img; t zfs /t/z

curl -sSfL https://github.com/superradcompany/microsandbox/releases/download/v0.8.7/microsandbox-linux-x86_64.tar.gz | tar xz
export MSB_HOME=$W/home MSB_BACKEND=local; mkdir -p $MSB_HOME/bin $MSB_HOME/lib
mv msb $MSB_HOME/bin/; mv libkrunfw* $MSB_HOME/lib/
( cd $MSB_HOME/lib && f=$(ls libkrunfw.so.*.*.* | head -1) && ln -sf $f libkrunfw.so.5 && ln -sf $f libkrunfw.so )
T() { local p=$1; shift; echo "-- $p: $*"; timeout -k 5 300 ./$p "$@" </dev/null; }
user() { timeout -k 5 240 $MSB_HOME/bin/msb exec --no-tty --no-stdin loft-one -- bash -lc "$*" </dev/null; }
A=$MSB_HOME/asleep/loft-one.msb
file() { echo "   FILE $(stat -c %s $A) bytes, begins with $(head -c 4 $A | xxd -p), sizes: $(cat $MSB_HOME/sizes/loft-one)"; }
look() { echo "   in it: $(user 'curl -s localhost:4999; cat ~/new ; (cd ~/loft && git fsck --no-dangling 2>&1 | tail -1; git status --porcelain | wc -l)' | tr '\n' ' ')"; }
T new create one ghcr.io/tarik02/containers/sandbox-generic:nightly-20270102-5ad5a89 || exit 1
user 'cd ~ && git clone -q --depth 50 https://github.com/tarik02-org/loft; setsid -f node -e "const k=Buffer.alloc(3e8,7);require(\"http\").createServer((_, r) => r.end(String(k.length))).listen(4999)" >/dev/null 2>&1 </dev/null; sleep 2; echo first > ~/new'
T new sleep one; file; T new look one
echo "   counted with zstd: $(zstd -dc $A | wc -c)"
T old wake one; look; user 'echo second > ~/new'
T old sleep one; file; T old look one
T new look one; file
T new wake one; look; user 'echo third > ~/new'
T new sleep one; file; T new wake one; look
