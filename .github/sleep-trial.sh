#!/usr/bin/env bash
# A sleeping sandbox as a plain file and as a compressed one, with microsandbox as Loft uses it. Not for master.
set -uo pipefail
sudo apt-get update -qq >/dev/null 2>&1; sudo apt-get install -qq -y zstd lz4 zfsutils-linux btrfs-progs btrfs-compsize time >/dev/null 2>&1
ls -l /dev/kvm; sudo udevadm settle; sudo chmod 666 /dev/kvm; ls -l /dev/kvm
nproc; free -m; df -hT / /mnt; uname -r
W=$HOME/w; mkdir -p $W; cd $W
curl -sSfL https://github.com/superradcompany/microsandbox/releases/download/v0.8.7/microsandbox-linux-x86_64.tar.gz | tar xz
export MSB_HOME=$W/home; mkdir -p $MSB_HOME/bin $MSB_HOME/lib
mv msb $MSB_HOME/bin/; mv libkrunfw* $MSB_HOME/lib/
( cd $MSB_HOME/lib && f=$(ls libkrunfw.so.*.*.* | head -1) && ln -sf $f libkrunfw.so.5 && ln -sf $f libkrunfw.so )
MSB=$MSB_HOME/bin/msb
msb() { timeout -k 5 300 $MSB "$@" </dev/null; }
now() { date +%s.%N; }
took() { local s=$(now); "$@"; local c=$?; printf '   [%.1f s, exit %s] %s\n' "$(echo "$(now) - $s" | bc)" $c "$(echo "$*" | tr '\n' ' ' | cut -c1-120)"; return $c; }
# With the time of the processor, which is what is left of it on a fast disk.
timed() { local what=$1; shift; timeout -k 5 300 /usr/bin/time -o t.txt -f "%e s, processor %U + %S s, exit %x" "$@" </dev/null; echo "   $what: $(tail -1 t.txt)"; }
root() { local n=$1; shift; msb exec -u root --no-tty --no-stdin "$n" -- bash -lc "$*"; }
user() { local n=$1; shift; msb exec --no-tty --no-stdin "$n" -- bash -lc "$*"; }
cold() { sync; echo 3 | sudo tee /proc/sys/vm/drop_caches >/dev/null; }
mb() { echo $(( $1 / 1048576 )); }
let_go() { root $1 'sync; echo 3 > /proc/sys/vm/drop_caches; echo 1 > /proc/sys/vm/compact_memory'; sleep 10; }
file() { sync; echo "   FILE $(mb $(stat -c %s $1)) MB, $(mb $(( $(stat -c %b $1) * 512 ))) MB of the disk"; }
flag() { [ $1 = plain ] && echo --plain-tar; }
IMAGE=ghcr.io/tarik02/containers/sandbox-generic:nightly-20270102-5ad5a89
probe() {
  took user $1 'curl -s localhost:4999'
  took user $1 'cd ~/loft && git status --porcelain | wc -l'
  took user $1 'cd ~/loft && (pnpm typecheck 2>&1 | tail -1)'
}
# base file, kind, folder of the file
round() {
  local f=$3/sleeping.msb
  echo "-- $2 in $3"
  msb restore $1 --name r -q; let_go r; sync
  msb pause r; timed "to sleep" $MSB snap create --sandbox r -o $f --full $(flag $2) -f -q; msb remove -f r
  file $f; cold
  timed "to wake" $MSB restore $f --name w -q
  echo "   awake it takes $(mb $(( $(du -s --block-size=1 $MSB_HOME/sandboxes/w | cut -f1) ))) MB"
  [ "${4:-}" = probe ] && probe w
  msb remove -f w
  [ "${5:-}" = keep ] || rm -f $f
}

echo "== work in it, as an agent does"
took msb create $IMAGE --name one -c 2 -m 4G --max-memory 12G --root-disk 32G -q || { msb logs --source system one | tail -40; ls -l /dev/kvm; exit 1; }
took user one 'cd ~ && git clone -q https://github.com/tarik02-org/loft && cd loft && (pnpm install --frozen-lockfile 2>&1 | tail -1)'
took user one 'cd ~/loft && (pnpm typecheck 2>&1 | tail -1)'
took user one 'cd ~/loft && (pnpm exec vp test run packages/utils 2>&1 | tail -3)'
user one 'cd ~/loft && setsid -f node -e "const keep=[];for(let i=0;i<300;i++)keep.push(Buffer.alloc(1048576,i%251+1));require(\"http\").createServer((_, r) => r.end(String(keep.length))).listen(4999)" >/dev/null 2>&1 </dev/null; sleep 2'
let_go one; msb pause one; took msb snap create --sandbox one -o base.msb --full --plain-tar -f -q; msb remove -f one; file base.msb
B=$W/base.msb
echo "== the disk of the runner (ext4)"
round $B plain $W probe; round $B zstd $W probe; round $B plain $W; round $B zstd $W x keep
echo "== to count what is in a compressed one"
cold; took bash -c "zstd -dc $W/sleeping.msb | wc -c"; took bash -c "zstd -dc $W/sleeping.msb | wc -c"
echo "== a program of the version before asks for nothing else: the same msb wakes both, and looks at what is in the file"
head -c 4 sleeping.msb | xxd
rm -f sleeping.msb

echo "== disks that compress by themselves"
truncate -s 20G pool.img && sudo zpool create -O compression=lz4 -O mountpoint=/zfs loft $W/pool.img && sudo chown $USER /zfs && stat -f -c 'zfs: type %t' /zfs && zfs get -H compression loft
for k in plain zstd; do round $B $k /zfs x keep; sudo zpool sync loft; file /zfs/sleeping.msb; rm -f /zfs/sleeping.msb; done
head -c 8M /dev/zero | tr '\0' 'a' > /zfs/a; for i in 0 1 2 5; do sleep $i; stat -c "blocks %b after $i s more" /zfs/a; done
sudo zpool destroy loft; rm -f pool.img
truncate -s 20G b.img && mkfs.btrfs -q b.img && sudo mkdir /btrfs && sudo mount -o loop,compress=zstd:1 b.img /btrfs && sudo chown $USER /btrfs && stat -f -c 'btrfs: type %t' /btrfs && grep btrfs /proc/self/mountinfo
for k in plain zstd; do round $B $k /btrfs x keep; sync; sudo compsize /btrfs/sleeping.msb | head -4; rm -f /btrfs/sleeping.msb; done
sudo umount /btrfs; rm -f b.img

echo "== all in memory, as on a very fast disk"
mkdir fast && sudo mount -t tmpfs -o size=12G tmpfs fast && sudo chown $USER fast
mkdir -p fast/sandboxes && mv home/sandboxes sandboxes.old && ln -s $W/fast/sandboxes home/sandboxes
for k in plain zstd; do
  msb restore $B --name r -q; let_go r; msb pause r
  timed "$k to sleep" $MSB snap create --sandbox r -o $W/fast/s.msb --full $(flag $k) -f -q; msb remove -f r; free -m | sed -n 2p; df -m fast | tail -1
  timed "$k to wake" $MSB restore $W/fast/s.msb --name w -q; df -m fast | tail -1; msb remove -f w; rm -f fast/s.msb
done
df -h /
