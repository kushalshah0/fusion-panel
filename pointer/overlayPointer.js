import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { ShakeDetector } from './shakeDetector.js';

const BIG_SIZE = 128;
const GRACE_US = 400 * 1000;
// How quickly the size follows its target (per second)
const GROW_SPEED = 16;
const SHRINK_SPEED = 26;
// Drawing takes about a frame, so aim a little ahead. More than this
// overshoots when the hand turns around
const LEAD_US = 11 * 1000;
const MAX_LEAD = 60;
// Tip of the arrow, as a fraction of the image (see build-cursors.py)
const TIP = 3 / 24;

/**
 * Big pointer for Wayland, drawn by GNOME Shell. It is drawn with the rest of
 * the screen, so it is moved once per screen refresh and slightly ahead of
 * the mouse to stay under the hand. X11 uses big-pointer.py instead.
 */
export class OverlayPointer {
    constructor(image, pointerSize) {
        this._image = image;
        this._restSize = pointerSize;
        this._samples = new ShakeDetector();
        this._seat = Clutter.get_default_backend().get_default_seat();
        this._tracker = Meta.CursorTracker.get_for_display(global.display);
    }

    shake() {
        if (this._arrow)
            return;

        this._arrow = new St.Icon({
            name: 'fusionBigPointer',
            gicon: new Gio.FileIcon({ file: this._image }),
            icon_size: BIG_SIZE,
        });
        this._arrow.set_pivot_point(TIP, TIP);
        Main.uiGroup.add_child(this._arrow);
        this._size = this._restSize;
        this._speed = 0;
        this._frameTime = this._startTime = GLib.get_monotonic_time();

        // Fullscreen windows may bypass the compositor and cover the arrow
        Meta.disable_unredirect_for_display(global.display);
        // A hidden pointer must still reach the window under it
        this._seat.inhibit_unfocus();
        this._tracker.set_pointer_visible(false);
        // GNOME shows the pointer again whenever the mouse moves
        this._visibleId = this._tracker.connect('visibility-changed', () => {
            if (this._tracker.get_pointer_visible())
                this._tracker.set_pointer_visible(false);
        });

        // Runs once per screen refresh, only while the arrow is up
        this._timeline = new Clutter.Timeline({
            actor: this._arrow, duration: 1000, repeat_count: -1,
        });
        this._timeline.connect('new-frame', () => this._onFrame());
        this._timeline.start();
        this._onFrame();
    }

    _onFrame() {
        let [x, y] = global.get_pointer();
        this._samples.add(x, y);
        let now = this._samples.last[2];

        // The detector starts empty: give it time to see the shake
        let shaking = now - this._startTime < GRACE_US || this._samples.isShake();
        this._updateSize(shaking ? BIG_SIZE : this._restSize, now);
        if (!shaking && this._size - this._restSize < 2) {
            this._samples.clear();
            this._remove();
            return;
        }

        let [dx, dy] = this._lead(now);
        let scale = this._size / BIG_SIZE;
        this._arrow.set_scale(scale, scale);
        // Translation: moves without a relayout
        this._arrow.translation_x = x + dx - BIG_SIZE * TIP;
        this._arrow.translation_y = y + dy - BIG_SIZE * TIP;
    }

    // Spring without overshoot: starts and lands softly, and can turn around
    // at any moment without a jump
    _updateSize(target, now) {
        let dt = Math.min((now - this._frameTime) / 1e6, 0.05);
        this._frameTime = now;
        let k = target > this._size ? GROW_SPEED : SHRINK_SPEED;
        let offset = this._size - target;
        let push = (this._speed + k * offset) * dt;
        let decay = Math.exp(-k * dt);
        this._size = target + (offset + push) * decay;
        this._speed = (this._speed - k * push) * decay;
    }

    // How far the pointer will move until this frame is on screen
    _lead(now) {
        let current = this._samples.last;
        let before = this._samples.before(now - 12 * 1000);
        if (!before)
            return [0, 0];
        let part = LEAD_US / (now - before[2]);
        return [0, 1].map(i =>
            Math.min(Math.max((current[i] - before[i]) * part, -MAX_LEAD), MAX_LEAD));
    }

    _remove() {
        if (!this._arrow)
            return;
        this._timeline.stop();
        this._timeline = null;
        this._arrow.destroy();
        this._arrow = null;
        this._tracker.disconnect(this._visibleId);
        this._seat.uninhibit_unfocus();
        this._tracker.set_pointer_visible(true);
        Meta.enable_unredirect_for_display(global.display);
    }

    destroy() {
        this._remove();
    }
}
