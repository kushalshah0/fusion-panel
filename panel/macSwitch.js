import St from 'gi://St';
import Clutter from 'gi://Clutter';

const TRAVEL = 16;
const SLIDE_MS = 180;

/** An on/off switch as on a Mac: the knob slides over. It only shows a state. */
export class MacSwitch {
    constructor() {
        this._knob = new St.Widget({
            style_class: 'fusion-switch-knob',
            x_expand: true,
            x_align: Clutter.ActorAlign.START,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this.actor = new St.Widget({
            style_class: 'fusion-switch',
            layout_manager: new Clutter.BinLayout(),
            x_align: Clutter.ActorAlign.END,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this.actor.add_child(this._knob);
    }

    set(on) {
        if (on === this._on)
            return;
        this._on = on;
        if (on)
            this.actor.add_style_pseudo_class('checked');
        else
            this.actor.remove_style_pseudo_class('checked');
        this._knob.ease({
            translation_x: on ? TRAVEL : 0,
            duration: this.actor.mapped ? SLIDE_MS : 0,
            mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
        });
    }
}
