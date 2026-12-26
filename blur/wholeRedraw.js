import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';

// New in GNOME 46; on 45 only the changes known beforehand are covered
const Mtk = await import('gi://Mtk').then(m => m.default, () => null);

// Longer than the hover effects inside a bar and the popups next to it
const FOLLOW_MS = 300;
// Changes closer together than this are an animation
const ANIMATION_GAP_US = 100000;

const all = new Set();

// Something over or on a bar starts to move or fade
export function followChange(ms) {
    all.forEach(w => w.follow(ms));
}

const PartialRedrawDetector = GObject.registerClass(
class PartialRedrawDetector extends Clutter.Effect {
    vfunc_paint(node, paintContext, flags) {
        if (this._isPartial(paintContext))
            this.onPartial?.();
        super.vfunc_paint(node, paintContext, flags);
    }

    _isPartial(paintContext) {
        // No region while the whole screen or a screenshot is drawn
        let region = paintContext.get_redraw_clip();
        if (!Mtk || !region || region.is_empty())
            return false;

        let [x, y] = this.actor.get_transformed_position();
        let [width, height] = this.actor.get_transformed_size();
        if (![x, y, width, height].every(Number.isFinite))
            return false;

        let x1 = Math.max(Math.ceil(x), 0), y1 = Math.max(Math.ceil(y), 0);
        let x2 = Math.min(Math.floor(x + width), global.stage.width);
        let y2 = Math.min(Math.floor(y + height), global.stage.height);
        if (x2 <= x1 || y2 <= y1)
            return false;

        let glass = new Mtk.Rectangle({ x: x1, y: y1, width: x2 - x1, height: y2 - y1 });
        return region.contains_rectangle(glass) !== Mtk.RegionOverlap.IN;
    }
});

/**
 * Has an actor with a background blur redrawn as a whole or not at all.
 *
 * Such a blur reads the pixels already on the screen. GNOME redraws only what
 * changed, so when that is one icon, the blur there mixes with old pixels of the
 * bar around it, and a faint box shows in the glass.
 *
 * Changes known beforehand (windows behind, magnification, popups) go along from
 * their first frame. Anything else is noticed while painting and put right from the next one.
 */
export class WholeRedraw {
    constructor(actor) {
        this._actor = actor;
        this._timeline = null;
        all.add(this);

        this._detector = new PartialRedrawDetector();
        this._lastPartial = 0;
        this._detector.onPartial = () => this._onPartial();
        actor.add_effect_with_name('fusion-whole-redraw', this._detector);

        global.window_group.get_children().forEach(a => this._watch(a));
        global.window_group.connectObject('child-added', (g, a) => this._watch(a), this);
    }

    _watch(windowActor) {
        if (!windowActor.meta_window)
            return;
        let changed = () => {
            if (this._actor.mapped && this._isBehind(windowActor))
                this._actor.queue_redraw();
        };
        windowActor.connectObject('damaged', changed, 'notify::allocation', changed, this);
    }

    _isBehind(windowActor) {
        let [x, y] = this._actor.get_transformed_position();
        // It may just have moved away from here, so allow for some distance
        let box = windowActor.get_allocation_box(), near = 64;
        return box.x1 - near < x + this._actor.width && box.x2 + near > x &&
            box.y1 - near < y + this._actor.height && box.y2 + near > y;
    }

    // Once is enough for a single change, such as the clock
    _onPartial() {
        let now = GLib.get_monotonic_time();
        if (now - this._lastPartial < ANIMATION_GAP_US)
            this.follow();
        else
            this._actor.queue_redraw();
        this._lastPartial = now;
    }

    // Redraws now and in every frame for a while
    follow(ms = FOLLOW_MS) {
        if (!this._actor.mapped)
            return;
        this._actor.queue_redraw();

        let left = this._timeline ? this._timeline.duration - this._timeline.get_elapsed_time() : 0;
        if (left >= ms)
            return;
        this._timeline?.stop();
        this._timeline = new Clutter.Timeline({ actor: this._actor, duration: ms });
        this._timeline.connect('new-frame', () => this._actor.queue_redraw());
        this._timeline.connect('completed', () => (this._timeline = null));
        this._timeline.start();
    }

    destroy() {
        all.delete(this);
        this._timeline?.stop();
        this._timeline = null;
        this._detector.onPartial = null;
        global.window_group.disconnectObject(this);
        global.window_group.get_children().forEach(a => a.disconnectObject(this));
    }
}
