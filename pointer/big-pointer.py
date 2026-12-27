#!/usr/bin/env python3
"""Grows the real mouse pointer on X11 (used by shakeToFind.js).

usage: big-pointer.py CURSOR_FILE REST_SIZE

Every line on stdin starts one shake: the pointer grows, follows the shaking
and goes back to normal when it stops. The graphics card draws the pointer,
so unlike anything GNOME Shell could draw it never trails behind the mouse.
Python because it needs Xlib itself (to change the pointer of a running grab),
which GJS cannot call. Ends when stdin closes. Without a shake it only waits, using no CPU.
"""
import ctypes as C
import math
import os
import select
import sys
import time

FRAME = 1 / 90
BIG_SIZE = 128
# How quickly the size follows its target (per second)
GROW_SPEED, SHRINK_SPEED = 16, 24
# Still shaking: fast (pixels per second over the last STOP seconds), and
# turning back and forth rather than going somewhere
MIN_SPEED, STOP = 500, 0.1
WINDOW, MIN_RATIO, GRACE = 0.5, 2, 0.3

BUTTONS = 0x100 | 0x200 | 0x400
BUTTON_EVENTS = (1 << 2) | (1 << 3)
SYNC, ASYNC, REPLAY_POINTER, SYNC_POINTER = 0, 1, 2, 1
BUTTON_PRESS = 4

Display, XID = C.c_void_p, C.c_ulong


class XcursorImage(C.Structure):
    _fields_ = [('version', C.c_uint32), ('size', C.c_uint32)]


class XcursorImages(C.Structure):
    _fields_ = [('nimage', C.c_int), ('images', C.POINTER(C.POINTER(XcursorImage)))]


def library(name, **functions):
    lib = C.CDLL(name)
    for function, (result, *args) in functions.items():
        getattr(lib, function).restype = result
        getattr(lib, function).argtypes = args
    return lib


X = library('libX11.so.6',
            XOpenDisplay=(Display, C.c_char_p), XDefaultRootWindow=(XID, Display),
            XQueryPointer=(C.c_int, Display, XID, *[C.c_void_p] * 7),
            XGrabPointer=(C.c_int, Display, XID, C.c_int, C.c_uint, C.c_int, C.c_int, XID, XID, XID),
            XChangeActivePointerGrab=(C.c_int, Display, C.c_uint, XID, XID),
            XUngrabPointer=(C.c_int, Display, XID), XAllowEvents=(C.c_int, Display, C.c_int, XID),
            XPending=(C.c_int, Display), XNextEvent=(C.c_int, Display, C.c_void_p),
            XFlush=(C.c_int, Display), XSync=(C.c_int, Display, C.c_int))
Xcursor = library('libXcursor.so.1',
                  XcursorFilenameLoadAllImages=(C.POINTER(XcursorImages), C.c_char_p),
                  XcursorImageLoadCursor=(XID, Display, C.POINTER(XcursorImage)))

display = X.XOpenDisplay(None)
if not display:
    sys.exit('no X display')
root = X.XDefaultRootWindow(display)

rest_size = int(sys.argv[2])
images = Xcursor.XcursorFilenameLoadAllImages(os.fsencode(sys.argv[1]))
if not images:
    sys.exit(f'cannot read {sys.argv[1]}')
cursors = {}
for i in range(images.contents.nimage):
    image = images.contents.images[i]
    cursors[image.contents.size] = Xcursor.XcursorImageLoadCursor(display, image)
X.XSync(display, 0)


def pointer():
    numbers = [C.c_int() for _ in range(4)]
    windows, mask = [XID(), XID()], C.c_uint()
    X.XQueryPointer(display, root, *map(C.byref, windows), *map(C.byref, numbers), C.byref(mask))
    return numbers[0].value, numbers[1].value, mask.value


def travelled(samples):
    return sum(math.dist(a[:2], b[:2]) for a, b in zip(samples, samples[1:]))


def is_shaking(samples, now, start):
    recent = [s for s in samples if now - s[2] <= STOP]
    if travelled(recent) < MIN_SPEED * STOP and now - start > STOP:
        return False
    if now - start < GRACE:
        return True
    xs, ys = [s[0] for s in samples], [s[1] for s in samples]
    area = math.hypot(max(xs) - min(xs), max(ys) - min(ys))
    return travelled(samples) > area * MIN_RATIO


def nearest(size):
    return min(cursors, key=lambda s: abs(s - size))


def shake():
    if pointer()[2] & BUTTONS:
        return
    shown = nearest(rest_size)
    # Fails while an app or menu holds the pointer: then there is no effect
    if X.XGrabPointer(display, root, 0, BUTTON_EVENTS, SYNC, ASYNC, 0, cursors[shown], 0):
        return
    X.XAllowEvents(display, SYNC_POINTER, 0)

    samples = []
    size, speed, target = rest_size, 0, BIG_SIZE
    start = last = time.monotonic()
    event = (C.c_long * 24)()
    while target == BIG_SIZE or size - rest_size > 1.5:
        x, y, _ = pointer()
        now = time.monotonic()
        samples.append((x, y, now))
        while now - samples[0][2] > WINDOW:
            samples.pop(0)

        # A click ends the effect and goes to the window under the pointer
        while X.XPending(display):
            X.XNextEvent(display, event)
            if C.cast(event, C.POINTER(C.c_int))[0] == BUTTON_PRESS:
                X.XAllowEvents(display, REPLAY_POINTER, 0)
                X.XFlush(display)
                return

        # Spring without overshoot: starts and lands softly, and can turn
        # around at any moment without a jump
        target = BIG_SIZE if is_shaking(samples, now, start) else rest_size
        step, last = min(now - last, 0.05), now
        k = GROW_SPEED if target > size else SHRINK_SPEED
        offset = size - target
        push = (speed + k * offset) * step
        decay = math.exp(-k * step)
        size = target + (offset + push) * decay
        speed = (speed - k * push) * decay

        if nearest(size) != shown:
            shown = nearest(size)
            X.XChangeActivePointerGrab(display, BUTTON_EVENTS, cursors[shown], 0)
            X.XFlush(display)
        time.sleep(FRAME)
    X.XUngrabPointer(display, 0)
    X.XFlush(display)


while True:
    data = os.read(0, 4096)
    if not data:
        break
    shake()
    # Requests that came in during the shake belong to it
    while select.select([0], [], [], 0)[0]:
        if not os.read(0, 4096):
            sys.exit()
