"""Runs inside the xrdp session of `test/xrdp.sh screens`: a different colour every 40 pixels, and reports."""
import json, os, subprocess, time, tkinter

root = tkinter.Tk(); root.overrideredirect(True)
w, h = root.winfo_screenwidth(), root.winfo_screenheight()
root.geometry(f'{w}x{h}+0+0')
c = tkinter.Canvas(root, width=w, height=h, highlightthickness=0); c.pack()
for y in range(0, h, 40):
    for x in range(0, w, 40): c.create_rectangle(x, y, x + 40, y + 40, width=0, fill=f'#{x // 40 * 5 % 256:02x}{y // 40 * 9 % 256:02x}80')
clicks = []
def report():
    monitors = subprocess.run(['xrandr', '--listmonitors'], capture_output=True, text=True).stdout
    now = subprocess.run(['xrandr', '--current'], capture_output=True, text=True).stdout.split('current ')[1].split(',')[0]
    tmp = os.path.expanduser('~/out.tmp')
    with open(tmp, 'w') as f: json.dump(dict(size=[w, h], now=now, monitors=monitors, pointer=root.winfo_pointerxy(), clicks=clicks), f)
    os.replace(tmp, os.path.expanduser('~/out.txt')); root.after(100, report)
c.bind('<ButtonPress>', lambda e: clicks.append(['down', e.x, e.y, e.num])); c.bind('<ButtonRelease>', lambda e: clicks.append(['up', e.x, e.y, e.num]))
c.bind('<Key>', lambda e: clicks.append(['key', e.keysym])); c.focus_force()
report(); root.mainloop()
