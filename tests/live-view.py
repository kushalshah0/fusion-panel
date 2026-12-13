#!/usr/bin/env python3
# Live mirror of the off-screen test shell: shows the newest frame.
import sys
import gi
gi.require_version('Gtk', '3.0')
from gi.repository import Gtk, GLib, GdkPixbuf

path = sys.argv[1]
win = Gtk.Window(title='Fusion Panel test (live)')
win.set_default_size(1200, 750)
image = Gtk.Image()
win.add(image)
win.connect('destroy', Gtk.main_quit)


def refresh():
    try:
        w, h = win.get_size()
        image.set_from_pixbuf(GdkPixbuf.Pixbuf.new_from_file_at_scale(path, w, h, True))
    except GLib.Error:
        pass  # frame still being written
    return True


GLib.timeout_add(150, refresh)
win.show_all()
Gtk.main()
