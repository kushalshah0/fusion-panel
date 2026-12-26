import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';

const WINDOW_US = 700 * 1000;
// A shake covers a long way inside a small area
const MIN_AREA = 80;
const MIN_RATIO = 4;
// and it is fast right now (pixels per second)
const RECENT_US = 100 * 1000;
const MIN_SPEED = 500;

const BUTTONS = Clutter.ModifierType.BUTTON1_MASK |
    Clutter.ModifierType.BUTTON2_MASK | Clutter.ModifierType.BUTTON3_MASK;

const travelled = samples => samples.reduce((sum, s, i) =>
    (i ? sum + Math.hypot(s[0] - samples[i - 1][0], s[1] - samples[i - 1][1]) : 0), 0);

/** Recognises a shake in recent pointer positions, [x, y, time] each. */
export class ShakeDetector {
    constructor() {
        this.clear();
    }

    clear() {
        this._samples = [];
    }

    add(x, y) {
        let now = GLib.get_monotonic_time();
        this._samples.push([x, y, now]);
        this._samples = this._samples.filter(s => now - s[2] < WINDOW_US);
    }

    get last() {
        return this._samples.at(-1);
    }

    before(time) {
        return this._samples.findLast(s => s[2] <= time);
    }

    isShake() {
        let xs = this._samples.map(s => s[0]), ys = this._samples.map(s => s[1]);
        let area = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
        if (area < MIN_AREA || travelled(this._samples) <= area * MIN_RATIO)
            return false;

        let recent = this.last[2] - RECENT_US;
        if (travelled(this._samples.filter(s => s[2] > recent)) < MIN_SPEED * RECENT_US / 1e6)
            return false;
        // Not while dragging or selecting
        return !(global.get_pointer()[2] & BUTTONS);
    }
}
