#!/bin/bash
# Black-box comparison: key press to changed pixel, and frames per second, on virtual displays.
#   FREERDP=<native FreeRDP build dir with the shadow server and xfreerdp> \
#   [FREERDP_WEB=<freerdp-web page dir> FREERDP_WEB_SERVE=<its serve.py>] [SIZE=1280x720] bench/run.sh <rdp-web|freerdp-web|native> [avc420|avc444|prog]
#   NET="<one-way ms> <loss %> <Mbit/s> [jitter ms]" puts such a network between client and gateway or, for native, server
#   (rdp-web and native, as root), and adds the Mbit/s received.
# Needs Xvfb, gcc, libX11/libXtst headers, Node with playwright, and gateway/ built in release mode.
set -u
cd "$(dirname "$0")"; C=$1; K=${2:-avc420}; SIZE=${SIZE:-1280x720}; export SIZE
W=${SIZE%x*}; H=${SIZE#*x}; mkdir -p out; pids=(); trap 'kill "${pids[@]}" 2>/dev/null; rm -rf prof[0-9]*' EXIT
gcc -O2 -DW=$W -DH=$H scene.c -o out/scene -lX11 -lm; gcc -O2 probe.c -o out/probe -lX11 -lXtst
bg(){ "$@" >"out/$log.log" 2>&1 & pids+=($!); }
log=x1 bg Xvfb :1 -screen 0 ${SIZE}x24 -ac; log=x2 bg Xvfb :2 -screen 0 ${SIZE}x24 -ac; sleep 1
scene(){ [ -n "${S:-}" ] && kill $S; DISPLAY=:1 out/scene $1 >/dev/null 2>&1 & S=$!; pids+=($S); }
scene idle; sleep .5
near= far= HOST=127.0.0.1
if [ -n "${NET:-}" ]; then
  gcc -O2 net.c -o out/net; for n in near far; do ip netns add rdp$n 2>/dev/null; done
  log=net bg out/net rdpnear rdpfar $NET; sleep 1; near="ip netns exec rdpnear" far="ip netns exec rdpfar" HOST=10.9.0.2; export URL=http://$HOST:8080
fi
[ $K = prog ] && F="-gfx-avc420 -gfx-avc444" G=/gfx:progressive || F=-gfx-avc444 G=/gfx:AVC420
[ $K = avc444 ] && F= G=/gfx:AVC444
export DISPLAY=:1; log=server bg $far "$FREERDP/server/shadow/cli/freerdp-shadow-cli" /port:13389 /bind-address:$([ $C = native ] && echo $HOST || echo 127.0.0.1) -sec-nla -auth /max-frame-rate:60 $F; sleep 1.5
export DISPLAY=:2
case $C in
  native) log=client bg $near "$FREERDP/client/X11/xfreerdp" /v:$HOST:13389 /u:test /p:test /cert:ignore /sec:tls /size:$SIZE -decorations /window-position:0x0 $G; P=client/X11/xfreerdp; sleep 4;;
  rdp-web) printf 'listen="%s:8080"\nudp="%s:8443"\n[[machine]]\nname="bench"\nhost="127.0.0.1"\nport=13389\n' $HOST $HOST > out/gw.toml
    GW=$(ls -t ../gateway/target/*/release/rdp-web-gateway ../gateway/target/release/rdp-web-gateway 2>/dev/null | grep -v aarch64 | head -1)
    log=gateway bg $far "$GW" out/gw.toml; sleep .5; [ $K = prog ] && export QUERY=?noh264; log=client bg $near node rdp-web.cjs; P=bench/prof;;
  freerdp-web) log=page bg python3 "$FREERDP_WEB_SERVE" 8081 "$FREERDP_WEB"; log=bridge bg node bridge.cjs 6082 127.0.0.1 13389; sleep 1
    export EXTRA=$G; log=client bg node freerdp-web.cjs; P=bench/prof;;
esac
if [ $C != native ]; then for i in $(seq 80); do grep -qE '^READY|NO SESS|Error' out/client.log && break; sleep .5; done; grep -E '^NO|Error' out/client.log; fi
cpu(){ for p in $(pgrep -f "$P"); do awk '{print $14+$15}' /proc/$p/stat 2>/dev/null; done | awk '{s+=$1}END{print s+0}'; }
down(){ [ -n "$near" ] && $near awk '/bad0/{sub(/.*:/,"");print $1}' /proc/net/dev || echo 0; }
for s in ${SCENES:-idle scroll video}; do
  scene $s; [ $s = video ] && [ $H -gt 720 ] && sleep 4; sleep 2; a=$(cpu); d=$(down); r=$(out/probe 9 1); b=$(cpu); d=$(( ($(down)-d)*8/9000 )); echo "$C $K $SIZE $s cpu%=$(( (b-a)/9 )) kbps=$d $r"
done
