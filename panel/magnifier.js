import Clutter from 'gi://Clutter';

const RAMP_IN_MS = 120;
const RAMP_OUT_MS = 220;

// Same rounding on both sides of the dock's centre, so the dock stays centred
const roundOut = v => Math.sign(v) * Math.round(Math.abs(v));

/**
 * macOS-style dock magnification.
 *
 * Icon scales are computed from the pointer's distance to each icon's *rest*
 * centre (positions with no magnification), so icons growing and pushing each
 * other apart doesn't feed back into the calculation. Rest centres are stored
 * relative to the dock's centre line, which stays fixed because the dock is
 * always centred on its monitor.
 *
 * Items must have a `baseIconSize` and implement setMagnification(scale, extraWidth,
 * iconShift): whole pixels to widen by, and where the icon's centre moves to.
 */
export class Magnifier {
    constructor({ reactiveActor, getItems, getCenterX, maxScale, onApply, rangeIcons = 2.6 }) {
        this._actor = reactiveActor;
        this._getItems = getItems;
        this._getCenterX = getCenterX;
        this._maxScale = maxScale;
        this._onApply = onApply;
        this._rangeIcons = rangeIcons;

        this._restOffsets = new Map(); // item -> offset of its rest centre from the dock centre
        this._restDirty = true;
        this._amount = 0;               // 0..1 ramp, so enter/leave is smooth
        this._pointerX = null;
        this._timeline = null;
        this._measureId = 0;

        this._ids = [
            this._actor.connect('motion-event', (actor, event) => {
                let [x] = event.get_coords();
                this._onMotion(x);
                return Clutter.EVENT_PROPAGATE;
            }),
            this._actor.connect('notify::hover', () => {
                if (!this._actor.hover)
                    this._rampTo(0);
            }),
        ];
    }

    get active() {
        return this._amount > 0;
    }

    set maxScale(value) {
        this._maxScale = value;
    }

    // Items were added/removed: rest geometry has to be measured again
    invalidate() {
        this._restDirty = true;
        if (this._amount === 0)
            this._queueMeasure();
    }

    _queueMeasure() {
        if (this._measureId)
            return;

        // Measure after the next layout, when allocations are current
        this._measureId = this._actor.connect_after('notify::allocation', () => {
            this._actor.disconnect(this._measureId);
            this._measureId = 0;
            this._measure();
        });
        this._actor.queue_relayout();
    }

    _measure() {
        if (this._amount > 0)
            return;

        let center = this._getCenterX();
        this._restOffsets.clear();
        for (let item of this._getItems()) {
            if (!item.get_stage())
                continue;
            let [x] = item.get_transformed_position();
            this._restOffsets.set(item, x + item.width / 2 - center);
        }
        this._restDirty = false;
    }

    _onMotion(x) {
        if (this._maxScale <= 1.001)
            return;

        if (this._restDirty && this._amount === 0)
            this._measure();

        this._pointerX = x;
        if (this._amount < 1)
            this._rampTo(1);
        else
            this._apply();
    }

    _rampTo(target) {
        this._timeline?.stop();
        this._timeline = null;

        let from = this._amount;
        if (from === target)
            return;

        let duration = target > from ? RAMP_IN_MS : RAMP_OUT_MS;
        this._timeline = new Clutter.Timeline({
            actor: this._actor,
            duration: Math.max(Math.round(duration * Math.abs(target - from)), 1),
            progress_mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        });
        this._timeline.connect('new-frame', timeline => {
            this._amount = from + (target - from) * timeline.get_progress();
            this._apply();
        });
        this._timeline.connect('completed', () => {
            this._amount = target;
            this._apply();
            this._timeline = null;
            if (target === 0) {
                this._pointerX = null;
                if (this._restDirty)
                    this._queueMeasure();
            }
        });
        this._timeline.start();
    }

    _apply() {
        this._onApply();
        let items = this._getItems();
        if (this._pointerX === null || this._amount === 0) {
            items.forEach(item => item.setMagnification(1));
            return;
        }

        let center = this._getCenterX();
        let grown = items.map(item => {
            let offset = this._restOffsets.get(item);
            let scale = 1;
            if (offset !== undefined) {
                let range = item.baseIconSize * this._rangeIcons;
                let t = Math.abs(this._pointerX - (center + offset)) / range;
                let bell = t >= 1 ? 0 : (Math.cos(Math.PI * t) + 1) / 2;
                scale = 1 + (this._maxScale - 1) * bell * this._amount;
            }
            return { item, scale, extra: (item.baseIconSize + 4) * (scale - 1) };
        });

        // Layout works in whole pixels. Rounding each icon's width on its own
        // makes the row wobble, so round the edges between icons instead and
        // let the icon itself make up the fraction
        let left = -grown.reduce((sum, g) => sum + g.extra, 0) / 2;
        for (let { item, scale, extra } of grown) {
            let right = left + extra;
            let edge = roundOut(left);
            item.setMagnification(scale, roundOut(right) - edge, (left + right) / 2 - edge);
            left = right;
        }
    }

    // Immediately drop back to rest size (e.g. when the dock hides)
    reset() {
        this._timeline?.stop();
        this._timeline = null;
        this._amount = 0;
        this._pointerX = null;
        this._getItems().forEach(item => item.setMagnification(1));
    }

    destroy() {
        this._timeline?.stop();
        this._timeline = null;

        if (this._measureId) {
            this._actor.disconnect(this._measureId);
            this._measureId = 0;
        }

        this._ids.forEach(id => {
            try { this._actor.disconnect(id); } catch (e) {}
        });
        this._ids = [];
        this._restOffsets.clear();
    }
}
