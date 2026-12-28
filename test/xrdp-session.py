"""Runs inside the xrdp session of test/xrdp.sh: exchanges clipboards and plays a tone."""
import json, math, os, socket, struct, subprocess, time

OUT = os.path.expanduser('~/out.txt')
def say(**kw):
    with open(OUT, 'a') as f: f.write(json.dumps(kw) + '\n')
def xclip(*a, data=None):
    try:
        return subprocess.run(['xclip', '-selection', 'clipboard', *a], input=data, timeout=5,
                              stdout=subprocess.PIPE if data is None else subprocess.DEVNULL, stderr=subprocess.DEVNULL).stdout
    except subprocess.TimeoutExpired: return b''
def wait(name):
    while not os.path.exists(f'/tmp/rdpweb-test/{name}'): time.sleep(.05)

say(ready=True)
wait('text-in'); say(text=xclip('-o', '-t', 'UTF8_STRING').decode())
wait('image-in'); bmp = xclip('-o', '-t', 'image/bmp')
say(image=[bmp[:2].decode('latin1'), *(struct.unpack('<ii', bmp[18:26]) if len(bmp) > 26 else ()), list(bmp[-3:])])
wait('text-out'); xclip('-i', '-t', 'UTF8_STRING', data='từ Linux → web\ndòng 2'.encode())
wait('image-out')
w, h = 3, 2  # 32 bit, all (R,G,B) = (10, 200, 30)
px = bytes([30, 200, 10, 255]) * (w * h)
xclip('-i', '-t', 'image/bmp', data=b'BM' + struct.pack('<IIIIiiHHIIiiII', 54 + len(px), 0, 54, 40, w, h, 1, 32, 0, len(px), 0, 0, 0, 0) + px)
wait('tone')
s = socket.socket(socket.AF_UNIX)
path = os.environ.get('XRDP_SOCKET_PATH', '/run/xrdp/sockdir')
s.connect(f"{path}/{os.environ.get('XRDP_PULSE_SINK_SOCKET', 'xrdp_chansrv_audio_out_socket_' + os.environ['DISPLAY'][1:].split('.')[0])}")
rate, n, t0 = 44100, 882, time.time()  # 20 ms at a time
say(tone=t0 * 1000)
for k in range(400):
    pcm = b''.join(struct.pack('<hh', v, v) for v in (int(12000 * math.sin(2 * math.pi * 440 * (k * n + i) / rate)) for i in range(n)))
    s.sendall(struct.pack('<ii', 0, len(pcm) + 8) + pcm)
    time.sleep(max(0, t0 + (k + 1) * n / rate - time.time()))
say(toneEnd=True)
wait('microphone')
s = socket.socket(socket.AF_UNIX)
s.connect(f"{path}/{os.environ.get('XRDP_PULSE_SOURCE_SOCKET', 'xrdp_chansrv_audio_in_socket_' + os.environ['DISPLAY'][1:].split('.')[0])}")
command = lambda cmd, n=0: s.sendall(struct.pack('<iiBH', 0, 11, cmd, n))
command(1)  # start
heard, t0 = b'', time.time()
while time.time() - t0 < 5:
    command(3, 7056)  # up to 40 ms of 44.1 kHz stereo
    size, = struct.unpack('<H', s.recv(2, socket.MSG_WAITALL))
    if size: heard += s.recv(size, socket.MSG_WAITALL)
    time.sleep(.03)
command(2)  # stop
left = [v for v, _ in struct.iter_unpack('<hh', heard[:len(heard) // 4 * 4])]
last = left[-88200:]  # two seconds, once the browser's voice processing has settled
say(microphone=[len(left) / rate, sum(a < 0 <= b for a, b in zip(last, last[1:])) / 2, max(last, default=0)])
time.sleep(600)
