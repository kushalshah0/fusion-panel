#!/usr/bin/env python3
"""Reports three-finger swipes on older touchpads (used by touchpadSwipes.js).

Touchpads that tell how many fingers there are, but not where each one is
("semi-mt"), get no gestures from libinput, neither on X11 nor on Wayland.
Three fingers mostly move together, so the one position such a touchpad does
tell is enough for a swipe.

Python because it needs ioctl and raw input events, which GJS has no way to read.

Prints one line per step: "begin", "move DX DY" and "end", in the units GNOME
expects. With --check it only tells whether there is such a touchpad: "ok",
"denied" (no permission to read it) or "none".
"""
import ctypes
import fcntl
import glob
import os
import select
import signal
import struct
import sys
import time

EVENT = struct.Struct('llHHi')
EV_SYN, EV_KEY, EV_ABS = 0, 1, 3
ABS_X, ABS_Y = 0, 1
THREE_FINGERS = 0x14e  # BTN_TOOL_TRIPLETAP
POINTER, SEMI_MT = 1 << 0, 1 << 3
# As from libinput: 2.5 cm up is all the way to the overview, half of that is enough
UNITS_PER_MM = 12
# Assumed when the touchpad doesn't tell its resolution
SIZE_MM = (70, 40)
# No finger is that fast: another finger is being reported now
JUMP_MM = 8


def find():
    for path in glob.glob('/sys/class/input/event*'):
        read = lambda name: open(f'{path}/device/{name}').read().split()
        try:
            properties = int(read('properties')[-1], 16)
            words = read('capabilities/key')
        except (OSError, IndexError):
            continue
        keys = 0
        for word in words:
            keys = keys << 64 | int(word, 16)
        if properties & POINTER and properties & SEMI_MT and keys >> THREE_FINGERS & 1:
            return f'/dev/input/{os.path.basename(path)}'
    return None


def units_per_step(fd, axis):
    # EVIOCGABS: value, minimum, maximum, fuzz, flat, resolution (steps per mm)
    info = fcntl.ioctl(fd, 0x80184540 + axis, bytes(24))
    _, low, high, _, _, resolution = struct.unpack('6i', info)
    return UNITS_PER_MM / (resolution or max(high - low, 1) / SIZE_MM[axis])


def say(line):
    os.write(1, f'{line}\n'.encode())


def follow(fd, scale):
    """Until the touchpad goes away (False) or nobody listens any more (True)"""
    poll = select.poll()
    poll.register(fd, select.POLLIN)
    poll.register(1, 0)  # only tells when the other end is gone
    position, last = [None, None], [None, None]
    swiping = wanted = False
    rest = b''
    while True:
        ready = dict(poll.poll())
        if 1 in ready:
            return True
        try:
            data = rest + os.read(fd, EVENT.size * 64)
        except OSError:
            data = b''
        if not data:
            if swiping:
                say('end')
            return False
        whole = len(data) - len(data) % EVENT.size
        rest = data[whole:]
        for _, _, kind, code, value in EVENT.iter_unpack(data[:whole]):
            if kind == EV_KEY and code == THREE_FINGERS:
                wanted = bool(value)
            elif kind == EV_ABS and code in (ABS_X, ABS_Y):
                position[code] = value
            elif kind == EV_SYN:
                if wanted != swiping:
                    swiping = wanted
                    say('begin' if swiping else 'end')
                elif swiping and None not in position + last:
                    dx, dy = ((position[a] - last[a]) * scale[a] for a in (0, 1))
                    if (dx or dy) and max(abs(dx), abs(dy)) < JUMP_MM * UNITS_PER_MM:
                        say(f'move {dx:.2f} {dy:.2f}')
                last = position[:]


def main():
    check = '--check' in sys.argv
    if not check:
        # Not longer than GNOME Shell
        ctypes.CDLL(None).prctl(1, signal.SIGTERM)
    while True:
        path = find()
        try:
            fd = path and os.open(path, os.O_RDONLY)
        except PermissionError:
            fd = None
            path = 'denied'
        except OSError:
            fd = path = None
        if check:
            say('ok' if fd else path or 'none')
            return
        if not fd:
            return
        try:
            done = follow(fd, [units_per_step(fd, axis) for axis in (ABS_X, ABS_Y)])
        except OSError:
            done = False
        os.close(fd)
        if done:
            return
        # Gone for a moment, after waking up from suspend for example
        time.sleep(2)


if __name__ == '__main__':
    main()
