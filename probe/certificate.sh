# The certificate lives for a day, and only in this run.
set -eux
openssl version
mkdir c certified; cd c
openssl req -x509 -newkey rsa:3072 -sha256 -days 1 -nodes -keyout key.pem -out certificate.pem \
  -subj "/CN=Loft" -addext "basicConstraints=critical,CA:false" \
  -addext "keyUsage=critical,digitalSignature" -addext "extendedKeyUsage=critical,codeSigning"
openssl rand -base64 32 | tr -d '\n' > password
openssl pkcs12 -export -inkey key.pem -in certificate.pem -name Loft -out loft.p12 -passout file:password
cd ..
set +x
export LOFT_MAC_CERTIFICATE="$(base64 c/loft.p12)" LOFT_MAC_CERTIFICATE_PASSWORD="$(cat c/password)"
set -x
cp release/loft-desktop-macos-arm64.zip certified/adhoc.zip
cat release/*.json
time node packages/ci/src/main.ts sign-desktop
cat release/*.json; sha256sum release/*.zip
cp release/loft-desktop-macos-arm64.zip certified/one.zip
mkdir u; (cd u; unzip -q ../release/loft-desktop-macos-arm64.zip; sed -i 's/pr\.9001\.one/pr.9001.two/g' Loft.app/Contents/Info.plist; rm ../release/*.zip; zip -qry ../release/loft-desktop-macos-arm64.zip Loft.app)
node packages/ci/src/main.ts sign-desktop
cp release/loft-desktop-macos-arm64.zip certified/two.zip
cp c/loft.p12 c/password certified/
