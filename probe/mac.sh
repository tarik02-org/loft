set -u
sw_vers; csrutil status; spctl --status; id
W=$RUNNER_TEMP/w; mkdir -p $W; cd $W
R=https://github.com/tarik02-org/loft/releases/download
echo "== real nightlies"
for v in n5a67df3 nb705b3d; do
  curl -sSfL -o $v.zip $R/v0.1.0-nightly.20270102.${v#n}/loft-desktop-macos-arm64.zip
  mkdir $v; time ditto -xk $v.zip $v
  codesign -d -r- ./$v/Loft.app 2>&1 | tail -2
  codesign --verify --deep --strict ./$v/Loft.app && echo verified
done
OLD=$(codesign -d -r- ./n5a67df3/Loft.app 2>/dev/null | sed 's/.*designated => //')
echo "what Squirrel asks, old requirement on new app:"; codesign --verify -R="$OLD" ./nb705b3d/Loft.app; echo "exit $?"
/usr/libexec/PlistBuddy -c Print ./nb705b3d/Loft.app/Contents/Info.plist | grep -i "usage\|quarantine\|Minimum" 
xattr -l ./nb705b3d/Loft.app; spctl -a -vv ./nb705b3d/Loft.app
echo "== start old from /Applications, then a new one in its place"
cp -Rc ./n5a67df3/Loft.app /Applications/Loft.app
start() { open -n /Applications/Loft.app & local o=$!; sleep 14; kill -0 $o 2>/dev/null && echo "open still waits" && kill $o; ps -axo pid,command | grep "[M]acOS/Loft" | head -3; }
start; screencapture -x old.png
security find-generic-password -s "Loft Safe Storage" 2>&1 | head -3
ls "$HOME/Library/Application Support/Loft"
pkill -x Loft; sleep 2
mv /Applications/Loft.app /Applications/Loft.previous.app; cp -Rc ./nb705b3d/Loft.app /Applications/Loft.app
start; screencapture -x new.png
security find-generic-password -s "Loft Safe Storage" 2>&1 | head -3
pkill -x Loft; sleep 2
echo "== the same with a quarantine mark"
xattr -rw com.apple.quarantine "0083;$(printf %x $(date +%s));Safari;$(uuidgen)" /Applications/Loft.app
start; screencapture -x quarantine.png; pkill -x Loft
killall CoreServicesUIAgent 2>/dev/null
log show --last 1m --predicate 'process == "syspolicyd"' --style compact 2>/dev/null | grep -i loft | tail -8
xattr -dr com.apple.quarantine /Applications/Loft.app
echo "== translocation from Downloads"
mkdir -p ~/Downloads; ditto ./nb705b3d/Loft.app ~/Downloads/Loft.app
xattr -rw com.apple.quarantine "00c3;$(printf %x $(date +%s));Safari;" ~/Downloads/Loft.app
open -n ~/Downloads/Loft.app & sleep 14; kill $! 2>/dev/null; ps -axo command | grep "[M]acOS/Loft" | head -2; pkill -x Loft
echo "== probe apps"
cd $W; npm init -y >/dev/null; npm i electron@45.8.2 2>&1 | tail -1; node node_modules/electron/install.js; ls node_modules/electron/dist
curl -sSfL https://github.com/indygreg/apple-platform-rs/releases/download/apple-codesign%2F0.29.0/apple-codesign-0.29.0-aarch64-apple-darwin.tar.gz | tar xz; RC=$(find . -name rcodesign -type f | head -1)
$RC generate-self-signed-certificate --person-name "Loft probe" --p12-file own.p12 --p12-password x --country-name UA 2>&1 | tail -3
make() { # name version sign
  local a=./$1/Probe.app; mkdir -p $1; cp -Rc node_modules/electron/dist/Electron.app $a
  mkdir $a/Contents/Resources/app; cp $GITHUB_WORKSPACE/probe/main.js $a/Contents/Resources/app/
  echo "{\"name\":\"probe\",\"productName\":\"Probe\",\"version\":\"$2\",\"main\":\"main.js\"}" > $a/Contents/Resources/app/package.json
  plutil -replace CFBundleIdentifier -string loft.probe$4 $a/Contents/Info.plist
  plutil -replace CFBundleName -string Probe$4 $a/Contents/Info.plist
  plutil -replace CFBundleShortVersionString -string $2 $a/Contents/Info.plist
  if [ $3 = adhoc ]; then $RC sign $a >/dev/null 2>&1; else $RC sign --p12-file own.p12 --p12-password x $a 2>&1 | tail -2; fi
  codesign -d -r- $a 2>&1 | tail -1; codesign --verify --deep $a; echo "verify $?"
}
make a1 1.0.0 adhoc A; make a2 2.0.0 adhoc A; make c1 1.0.0 cert C; make c2 2.0.0 cert C
DB="$HOME/Library/Application Support/com.apple.TCC/TCC.db"
sqlite3 "$DB" .schema | grep -A25 "TABLE access" | head -30
run() { # dir id keychain
  rm -rf /Applications/Probe$2.app; ditto ./$1/Probe.app /Applications/Probe$2.app
  : > out.txt
  env -i HOME=$HOME PATH=$PATH true
  open -n --env PROBE_OUT=$W/out.txt --env PROBE_BLOB=$W/blob$2 --env PROBE_DATA=$W/data$2 ${3:+--env PROBE_KEYCHAIN=1} /Applications/Probe$2.app &
  for i in $(seq 25); do sleep 1; pgrep -f "Probe$2.app/Contents/MacOS" >/dev/null || [ $i -lt 3 ] || break; done
  echo "-- $1 after ${i}s"; cat out.txt
  if pgrep -f "Probe$2.app/Contents/MacOS" >/dev/null; then echo "STILL RUNNING"; screencapture -x $1$3.png; osascript -e 'tell application "System Events" to get name of every process whose background only is false' ; pkill -f Probe$2.app; killall SecurityAgent 2>/dev/null; sleep 1; fi
}
grant() { codesign -d -r- ./$1/Probe.app 2>/dev/null | sed 's/.*designated => //' | csreq -r - -b req.bin
  sqlite3 "$DB" "INSERT OR REPLACE INTO access VALUES('kTCCServiceMicrophone','loft.probe$2',0,2,3,1,X'$(xxd -p req.bin | tr -d '\n')',NULL,NULL,'UNUSED',NULL,0,$(date +%s),NULL,NULL,'UNUSED',0);" && echo granted to $1; killall tccd; sleep 1; }
run a1 A; grant a1 A; run a1 A; run a2 A
run c1 C; grant c1 C; run c1 C; run c2 C
echo "== keychain"
run a1 A k; security dump-keychain -a 2>/dev/null | grep -A60 "Safe Storage" | grep -i "description\|requirement\|svce\|application" | head -20
run a2 A k; run c1 C k; run c2 C k
mkdir shots; for f in *.png; do sips -Z 900 -s format jpeg $f --out shots/${f%.png}.jpg >/dev/null; done
for f in shots/*; do echo "PICTURE $f"; base64 -i $f | fold -w 2000; echo ENDPICTURE; done
