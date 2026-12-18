#!/bin/bash
# Run from the Crosslink Translator directory. The optional Compose overlay publishes
# only the listener on one private IPv4 address. No host ports for staff change.
set -euo pipefail
umask 077
host='' prefix='' platform=linux
if [[ $(uname -s) == Darwin ]]; then
  platform=mac
  iface=$(route -n get default 2>/dev/null | awk '/interface:/{print $2; exit}') || true
  if [[ "$iface" != en* ]]; then
    iface=$(scutil --nwi | awk '/^ *en[0-9]+ : flags/{print $1;exit}') || true
  fi
  preferred=$(cat .local/listener-info/interface 2>/dev/null || true)
  if [[ "$preferred" =~ ^en[0-9]{1,3}$ ]]; then iface=$preferred; fi
  [[ "$iface" =~ ^en[0-9]{1,3}$ ]] || exit 1
  host=$(ipconfig getifaddr "$iface")
  mask=$(ifconfig "$iface" | awk -v addr="$host" '$1=="inet" && $2==addr {print $4;exit}')
  [[ "$mask" =~ ^0x[0-9a-fA-F]{8}$ ]] || exit 1
  prefix=0
  for ((i=31;i>=0;i--)); do
    if (( (mask >> i) & 1 )); then prefix=$((prefix+1)); fi
  done
else
  iface=$(ip -4 route show default | awk 'NR==1 {print $5}')
  network=$(ip -4 -o address show dev "$iface" scope global | awk 'NR==1 {print $4}')
  host=${network%/*}
  prefix=${network#*/}
fi
[[ "$host" =~ ^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.) && "$host" =~ ^[0-9.]+$ && "$prefix" =~ ^[0-9]+$ ]] || exit 1
((prefix>=8 && prefix<=30)) || exit 1
if [[ "${1:-}" == --detect ]]; then echo "$host/$prefix"; exit 0; fi
command -v openssl >/dev/null
mkdir -p .local
dest=".local/phones-$host"
if [[ ! -r "$dest/server.key" || ! -r "$dest/root.cer" ]] || ! openssl x509 -checkend 86400 -noout -in "$dest/server.crt" >/dev/null 2>&1; then
  scratch=$(mktemp -d "$PWD/.local/issue.XXXXXX")
  trap 'rm -rf "$scratch"' EXIT
  # Use an ephemeral signing key. Only the single server key and public
  # certificates survive issuance. Never add trust to a device automatically.
  cat >"$scratch/issue.cnf" <<CERT
[req]
distinguished_name=dn
prompt=no
[dn]
CN=Crosslink Translator Local $host
[root]
basicConstraints=critical,CA:true,pathlen:0
keyUsage=critical,keyCertSign,cRLSign
subjectKeyIdentifier=hash
[server]
basicConstraints=critical,CA:false
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
subjectAltName=IP:$host
subjectKeyIdentifier=hash
authorityKeyIdentifier=keyid
CERT
  openssl genrsa -out "$scratch/issuer.key" 3072 2>/dev/null
  openssl req -new -x509 -config "$scratch/issue.cnf" -extensions root -sha256 -days 400 -key "$scratch/issuer.key" -out "$scratch/root.pem"
  openssl x509 -in "$scratch/root.pem" -outform der -out "$scratch/root.cer"
  openssl genrsa -out "$scratch/server.key" 2048 2>/dev/null
  # Use distinct issuer and server subjects on both LibreSSL and OpenSSL.
  sed 's/^CN=Crosslink Translator Local /CN=Crosslink Translator Listener /' "$scratch/issue.cnf" >"$scratch/leaf.cnf"
  openssl req -new -config "$scratch/leaf.cnf" -key "$scratch/server.key" -out "$scratch/leaf.csr"
  openssl x509 -req -in "$scratch/leaf.csr" -CA "$scratch/root.pem" -CAkey "$scratch/issuer.key" -set_serial "0x$(openssl rand -hex 16)" -days 365 -sha256 -extfile "$scratch/issue.cnf" -extensions server -out "$scratch/server.crt" 2>/dev/null
  openssl verify -CAfile "$scratch/root.pem" "$scratch/server.crt" >/dev/null
  mkdir -p "$dest"
  mv "$scratch/server.key" "$scratch/server.crt" "$scratch/root.cer" "$dest/"
fi
identity=$(openssl dgst -sha256 "$dest/root.cer" | awk '{print $NF}')
cat >.local/phones.yaml <<YAML
services:
  api:
    environment:
      CROSSLINK_LAN: "$host/$prefix"
      CROSSLINK_DESKTOP: "$platform"
      CROSSLINK_NETWORK_ID: "$host/$prefix/$identity"
    volumes:
      - ./$dest:/phones:ro
    ports:
      - "$host:8443:8443"
      - "127.0.0.1:18445:8444"
YAML
printf '%s\n' "$host"
