import St from 'gi://St';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { themeClass } from '../utils/theme.js';
import { followChange } from '../blur/wholeRedraw.js';

const SHOW_DELAY_MS = 350;
// Same distance as GNOME's menus
const GAP = 6;

// A small glass label shown above (or below) an actor after a short hover
export class Tooltip {
    constructor(sourceActor, getText, side = 'BOTTOM') {
        this._source = sourceActor;
        this._getText = getText;
        this._side = side;
        this._label = null;
        this._timer = 0;
    }

    set side(side) {
        this._side = side;
    }

    show(delay = SHOW_DELAY_MS) {
        this._cancel();
        this._timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
            this._timer = 0;
            if (this._source.hover)
                this._open();
            return GLib.SOURCE_REMOVE;
        });
    }

    _open() {
        this._destroyLabel();

        this._label = new St.Label({
            style_class: `fusion-tooltip ${themeClass()}`,
            text: this._getText(),
            opacity: 0,
        });
        Main.uiGroup.add_child(this._label);
        this.reposition();

        followChange();
        this._label.translation_y = this._side === 'TOP' ? -4 : 4;
        this._label.ease({
            opacity: 255,
            translation_y: 0,
            duration: 140,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        });
    }

    // Also called while the dock magnifies, so the label follows the icon
    reposition(extraHeight = 0) {
        if (!this._label)
            return;

        let [x, y] = this._source.get_transformed_position();
        let [w, h] = this._source.get_transformed_size();
        let [, natWidth] = this._label.get_preferred_width(-1);
        let [, natHeight] = this._label.get_preferred_height(-1);

        let monitor = Main.layoutManager.findMonitorForActor(this._source) ??
            Main.layoutManager.primaryMonitor;

        let labelX = x + (w - natWidth) / 2;
        let labelY = this._side === 'TOP'
            ? y + h + GAP
            : y - natHeight - GAP - extraHeight;

        labelX = Math.max(monitor.x + 4, Math.min(labelX, monitor.x + monitor.width - natWidth - 4));
        this._label.set_position(Math.round(labelX), Math.round(labelY));
    }

    get visible() {
        return !!this._label;
    }

    hide() {
        this._cancel();
        if (!this._label)
            return;

        let label = this._label;
        this._label = null;
        followChange();
        label.ease({
            opacity: 0,
            duration: 100,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            onStopped: () => label.destroy(),
        });
    }

    _cancel() {
        if (this._timer) {
            GLib.source_remove(this._timer);
            this._timer = 0;
        }
    }

    _destroyLabel() {
        this._label?.destroy();
        this._label = null;
    }

    destroy() {
        this._cancel();
        this._destroyLabel();
        this._source = null;
    }
}
