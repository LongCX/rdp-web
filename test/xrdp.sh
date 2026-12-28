#!/bin/bash
# Clipboard, sound, microphone, pointer and resolution against a real xrdp session. Creates and deletes a local user "rdptest" and
# runs xrdp, so use it as root in a throwaway container only. Needs xrdp, xorgxrdp, xclip, python3-tk,
# Node with playwright, and gateway/ built for x86_64-unknown-linux-musl.
# `test/xrdp.sh screens` tests several monitors instead, `udp` blocked UDP, `page` typing and lost sessions, `phone` fingers.
# MUTE=1 test/xrdp.sh: with sound and microphone switched off in the bar.
set -u; S=${1:-xrdp}
cd "$(dirname "$0")/.."
[ "$(id -u)" = 0 ] || { echo "needs root" >&2; exit 1; }
id rdptest >/dev/null 2>&1 && { echo "user rdptest already exists" >&2; exit 1; }
# the first python3 that has tkinter (screens only)
PY=python3; for p in python3 python3.12 python3.13 python3.11; do $p -c "import tkinter" 2>/dev/null && PY=$p && break; done
T=/tmp/rdpweb-test; rm -rf $T; mkdir -m 755 $T; export PASS=$(head -c 12 /dev/urandom | base64 | tr -d '+/=') OUT=/home/rdptest/out.txt
useradd -m -s /bin/bash rdptest; echo "rdptest:$PASS" | chpasswd
cp test/$(case $S in screens|page|phone) echo screens;; *) echo xrdp;; esac)-session.py $T/session.py; printf '#!/bin/sh\nexec %s %s/session.py 2>%s\n' "$PY" $T /home/rdptest/err.txt > /home/rdptest/.xsession
chmod +x /home/rdptest/.xsession; chown rdptest /home/rdptest/.xsession
python3 -c "
import math,struct,wave
w=wave.open('$T/tone.wav','wb');w.setparams((1,2,48000,0,'NONE',''))
w.writeframes(b''.join(struct.pack('<h',int(9000*math.sin(2*math.pi*500*i/48000))) for i in range(480000)))"
xrdp-sesman --nodaemon >$T/sesman.log 2>&1 & A=$!
xrdp --nodaemon -p 13391 >$T/xrdp.log 2>&1 & B=$!
printf 'udp="127.0.0.1:8443"\n[[machine]]\nname="xrdp"\nhost="localhost"\nport=13391\n' > $T/gw.toml
gateway/target/x86_64-unknown-linux-musl/release/rdp-web-gateway $T/gw.toml >$T/gw.log 2>&1 & C=$!
sleep 1.5; GATEWAY=$C timeout 130 node test/$S.cjs; R=$?
cat /home/rdptest/err.txt 2>/dev/null
pkill -u rdptest; kill $A $B $C; sleep 1; pkill -9 -u rdptest; userdel -r rdptest 2>/dev/null
exit $R
