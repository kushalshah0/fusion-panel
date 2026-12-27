#!/usr/bin/env -S gjs -m
// The newest screenshot in a folder, small in a corner of the screen for a few seconds.
// Started by screenshotThumbnail.js: thumbnail-window.js <folder> <right> <bottom>
import cairo from 'cairo';
import Gdk from 'gi://Gdk?version=3.0';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=3.0';

const MAX_WIDTH = 190, MAX_HEIGHT = 150;
const MARGIN = 20; // to the edges of the screen, the shadow is in it
const RADIUS = 7;
const STAY_MS = 5000;
const SLIDE_MS = 320;

function newestFile(folder) {
    let children = Gio.File.new_for_path(folder).enumerate_children(
        'standard::name,time::modified,time::modified-usec', Gio.FileQueryInfoFlags.NONE, null);
    let newest = null, newestTime = 0;
    for (let info of children) {
        let time = info.get_attribute_uint64('time::modified') * 1e6 +
            info.get_attribute_uint32('time::modified-usec');
        if (info.get_name().endsWith('.png') && time > newestTime)
            [newest, newestTime] = [children.get_child(info), time];
    }
    return newest;
}

function roundedRectangle(cr, x, y, width, height, radius) {
    cr.newSubPath();
    cr.arc(x + width - radius, y + radius, radius, -Math.PI / 2, 0);
    cr.arc(x + width - radius, y + height - radius, radius, 0, Math.PI / 2);
    cr.arc(x + radius, y + height - radius, radius, Math.PI / 2, Math.PI);
    cr.arc(x + radius, y + radius, radius, Math.PI, Math.PI * 1.5);
    cr.closePath();
}

class Thumbnail {
    constructor(file, right, bottom) {
        this._file = file;
        this._window = new Gtk.Window({
            type: Gtk.WindowType.POPUP, // no title bar, no focus, not in the dock
            app_paintable: true,
        });
        let scale = this._window.get_scale_factor();
        let [, imageWidth, imageHeight] = GdkPixbuf.Pixbuf.get_file_info(file.get_path());
        let fit = Math.min(MAX_WIDTH / imageWidth, MAX_HEIGHT / imageHeight, 1);
        this._width = Math.max(Math.round(imageWidth * fit), 40);
        this._height = Math.max(Math.round(imageHeight * fit), 30);
        this._picture = GdkPixbuf.Pixbuf.new_from_file(file.get_path()).scale_simple(
            this._width * scale, this._height * scale, GdkPixbuf.InterpType.BILINEAR);
        this._scale = scale;

        this._window.set_visual(this._window.get_screen().get_rgba_visual());
        let width = this._width + 2 * MARGIN, height = this._height + 2 * MARGIN;
        this._window.set_default_size(width, height);
        this._window.move(right / scale - width, bottom / scale - height);

        this._hidden = 1; // 0 in place, 1 beyond the edge of the screen
        this._window.connect('draw', (w, cr) => this._draw(cr));
        this._window.add_events(Gdk.EventMask.BUTTON_PRESS_MASK | Gdk.EventMask.BUTTON_RELEASE_MASK |
            Gdk.EventMask.ENTER_NOTIFY_MASK | Gdk.EventMask.LEAVE_NOTIFY_MASK |
            Gdk.EventMask.SCROLL_MASK | Gdk.EventMask.SMOOTH_SCROLL_MASK);
        this._setUpInput();
        this._setUpDrag();

        this._window.show();
        // Around the picture the desktop stays clickable
        let region = new cairo.Region();
        region.unionRectangle({ x: MARGIN, y: MARGIN, width: this._width, height: this._height });
        this._window.input_shape_combine_region(region);
        this._slide(0);
        this._stay();
    }

    _setUpInput() {
        this._window.connect('enter-notify-event', () => this._stop());
        this._window.connect('leave-notify-event', () => this._stay());
        this._window.connect('button-release-event', (w, event) => {
            if (event.get_button()[1] === Gdk.BUTTON_PRIMARY)
                this._open(event.get_time());
        });
        // Two fingers sideways put it away
        this._window.connect('scroll-event', (w, event) => {
            let [, dx] = event.get_scroll_deltas();
            let [, direction] = event.get_scroll_direction();
            if (Math.abs(dx) > 0.5 || direction === Gdk.ScrollDirection.LEFT ||
                direction === Gdk.ScrollDirection.RIGHT)
                this._close();
        });
    }

    _setUpDrag() {
        this._window.drag_source_set(Gdk.ModifierType.BUTTON1_MASK, null, Gdk.DragAction.COPY);
        this._window.drag_source_add_uri_targets();
        this._window.drag_source_add_image_targets();
        this._window.connect('drag-begin', (w, context) => {
            this._stop();
            this._dragged = true;
            let icon = this._picture.scale_simple(this._width, this._height, GdkPixbuf.InterpType.BILINEAR);
            Gtk.drag_set_icon_pixbuf(context, icon, this._width / 2, this._height / 2);
            this._window.queue_draw();
        });
        this._window.connect('drag-data-get', (w, context, data) => {
            if (!data.set_uris([this._file.get_uri()]))
                data.set_pixbuf(GdkPixbuf.Pixbuf.new_from_file(this._file.get_path()));
        });
        // Not taken by anything: back to the corner
        this._window.connect('drag-failed', () => {
            this._dragged = false;
            this._window.queue_draw();
            this._stay();
            return true;
        });
        this._window.connect('drag-end', () => {
            if (this._dragged)
                Gtk.main_quit();
        });
    }

    _draw(cr) {
        cr.setOperator(cairo.Operator.SOURCE);
        cr.setSourceRGBA(0, 0, 0, 0);
        cr.paint();
        cr.setOperator(cairo.Operator.OVER);
        if (!this._dragged) {
            let x = MARGIN + this._hidden * (this._width + MARGIN), y = MARGIN;
            for (let i = 9; i > 0; i--) {
                roundedRectangle(cr, x - i, y - i + 3, this._width + 2 * i, this._height + 2 * i, RADIUS + i);
                cr.setSourceRGBA(0, 0, 0, 0.035);
                cr.fill();
            }
            roundedRectangle(cr, x, y, this._width, this._height, RADIUS);
            cr.save();
            cr.clip();
            cr.translate(x, y);
            cr.scale(1 / this._scale, 1 / this._scale);
            Gdk.cairo_set_source_pixbuf(cr, this._picture, 0, 0);
            cr.paint();
            cr.restore();
            roundedRectangle(cr, x + 0.5, y + 0.5, this._width - 1, this._height - 1, RADIUS);
            cr.setLineWidth(1);
            cr.setSourceRGBA(1, 1, 1, 0.45);
            cr.stroke();
        }
        cr.$dispose();
        return true;
    }

    _slide(to, onDone) {
        let from = this._hidden, start = GLib.get_monotonic_time();
        if (this._tick)
            this._window.remove_tick_callback(this._tick);
        this._tick = this._window.add_tick_callback(() => {
            let t = Math.min((GLib.get_monotonic_time() - start) / 1000 / SLIDE_MS, 1);
            this._hidden = from + (to - from) * (1 - (1 - t) ** 3);
            this._window.queue_draw();
            if (t < 1)
                return GLib.SOURCE_CONTINUE;
            this._tick = 0;
            onDone?.();
            return GLib.SOURCE_REMOVE;
        });
    }

    _stay() {
        this._stop();
        this._timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, STAY_MS, () => {
            this._timeoutId = 0;
            this._close();
            return GLib.SOURCE_REMOVE;
        });
    }

    _stop() {
        if (this._timeoutId)
            GLib.source_remove(this._timeoutId);
        this._timeoutId = 0;
    }

    _close() {
        this._stop();
        this._slide(1, () => Gtk.main_quit());
    }

    _open(time) {
        let context = this._window.get_display().get_app_launch_context();
        context.set_timestamp(time);
        try {
            Gio.AppInfo.launch_default_for_uri(this._file.get_uri(), context);
        } catch (e) {
            printerr(e.message);
        }
        this._close();
    }
}

Gtk.init(null);
let [folder, right, bottom] = ARGV;
let file = newestFile(folder);
if (file) {
    new Thumbnail(file, Number(right), Number(bottom));
    Gtk.main();
}
