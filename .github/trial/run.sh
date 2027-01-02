set -uo pipefail
sudo chmod 666 /dev/kvm; nproc; free -m | head -2; df -h / | tail -1
ROOT=$PWD; export TRIAL=$ROOT/.github/trial; W=$HOME/w; mkdir -p $W; cd $W
curl -sSfL https://github.com/superradcompany/microsandbox/releases/download/v0.8.7/microsandbox-linux-x86_64.tar.gz | tar xz
export MSB_HOME=$W/home; mkdir -p $MSB_HOME/bin $MSB_HOME/lib; mv msb $MSB_HOME/bin/; mv libkrunfw* $MSB_HOME/lib/
( cd $MSB_HOME/lib && f=$(ls libkrunfw.so.*.*.* | head -1) && ln -sf $f libkrunfw.so.5 && ln -sf $f libkrunfw.so )
$MSB_HOME/bin/msb --version
cd $ROOT; LOFT=$ROOT/crates/target/x86_64-unknown-linux-musl/release/loft; ls -la $LOFT; file $LOFT
echo "== trees on the runner, as root"; sudo -E bash $TRIAL/compare.sh $LOFT /tmp/trees 2>&1
M=$MSB_HOME/bin/msb; $M create python:3-slim --name probe -c 2 -m 1G -q; printf 'a\0b\n' | $M exec --no-tty probe -- cat | od -c; $M exec --no-tty probe -- sh -c 'exit 7'; echo "ended with $?"; $M remove -f probe
git show origin/master:packages/server/src/machines/archive.ts | sed 's#"./packing.ts"#"./oldPacking.ts"#' > packages/server/src/machines/oldArchive.ts
git show origin/master:packages/server/src/machines/packing.ts > packages/server/src/machines/oldPacking.ts
cp $TRIAL/zz-msb.test.ts packages/server/test/
LOFT_TEST_PROGRAM=$LOFT pnpm exec vp test run packages/server/test/zz-msb.test.ts --maxWorkers=1 2>&1 | sed 's/\x1b\[[0-9;]*m//g' | grep -v "^stdout\|^$"
