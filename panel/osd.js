import St from 'gi://St';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Pango from 'gi://Pango';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { trackTheme } from '../utils/theme.js';

const WIDTH = 232;
// One for every press of a key, each with a gap of 1px after it
const SEGMENTS = 16;
const SEGMENT_WIDTH = 10;
const TRACK_WIDTH = SEGMENTS * SEGMENT_WIDTH;
const HEIGHT = 50;
const GAP = 48;
const EDGE_GAP = 24;
const MOVE_MS = 200;
const SHOW_MS = 1500;
const FADE_MS = 160;
const LEVEL_MS = 100;

/**
 * The pop-up for volume, brightness and the like, as on a Mac: a clear capsule
 * with a bar of 16 segments, low in the middle of the screen.
 *
 * It is made when a key is pressed and gone with the pop-up.
 */
export class Osd {
    constructor(settings, getDock) {
        this._settings = settings;
        this._getDock = getDock;
    }

    enable() {
        this._settingsIds = this._settings.connectKeys(['small-osd'], () => this._sync());
        this._sync();
    }

    disable() {
        this._settings.disconnectIds(this._settingsIds);
        this._restore();
    }

    _sync() {
        this._restore();
        if (!this._settings.get('small-osd'))
            return;
        Main.osdWindowManager.hideAll();
        Main.osdWindowManager.show = (...args) => this._show(...args);
    }

    // Uncovers GNOME's own
    _restore() {
        delete Main.osdWindowManager.show;
        this._destroy();
    }

    _show(monitorIndex, icon, label, level, maxLevel) {
        let hasLevel = level !== null && level !== undefined;
        if (!icon || (hasLevel && this._isSliderInSight()))
            return;
        let monitor = Main.layoutManager.monitors[monitorIndex] ?? Main.layoutManager.currentMonitor;
        if (this._monitor !== monitor)
            this._destroy();
        let isNew = !this.actor;
        if (isNew)
            this._build(monitor);

        this._icon.gicon = icon;
        // The name of the speaker is not on it on a Mac either
        this._label.visible = !hasLevel && !!label;
        this._label.text = label ?? '';
        this._track.visible = hasLevel;
        if (hasLevel) {
            let share = Math.clamp(level / (maxLevel || 1), 0, 1);
            this._fill.ease({
                width: Math.round(share * TRACK_WIDTH),
                duration: isNew ? 0 : LEVEL_MS,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            });
        }
        this._place(!isNew);
        this._fade(255);

        if (this._timeoutId)
            GLib.source_remove(this._timeoutId);
        this._timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, SHOW_MS, () => {
            this._timeoutId = 0;
            this._fade(0, () => this._destroy());
            return GLib.SOURCE_REMOVE;
        });
    }

    // The Control Centre or the sound menu is open: its slider moves along
    _isSliderInSight() {
        let { _volumeOutput: sound, _brightness: display } = Main.panel.statusArea.quickSettings;
        return [sound, display].some(indicator => indicator?.quickSettingsItems[0]?.mapped);
    }

    _build(monitor) {
        this._monitor = monitor;
        this._icon = new St.Icon({ style_class: 'fusion-osd-icon', y_align: Clutter.ActorAlign.CENTER });
        this._label = new St.Label({ style_class: 'fusion-osd-label' });
        this._label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        this._track = new St.Widget({ y_align: Clutter.ActorAlign.CENTER });
        this._track.add_child(this._segments('fusion-osd-track'));
        // The same in white on top, seen as far as the level goes
        this._fill = new Clutter.Actor({ width: 0, clip_to_allocation: true });
        this._fill.add_child(this._segments('fusion-osd-fill'));
        this._track.add_child(this._fill);
        let lines = new St.BoxLayout({
            style_class: 'fusion-osd-lines',
            vertical: true,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        lines.add_child(this._label);
        lines.add_child(this._track);
        this.actor = new St.BoxLayout({
            style_class: 'fusion-osd',
            width: WIDTH,
            height: HEIGHT,
            x: monitor.x + Math.round((monitor.width - WIDTH) / 2),
            opacity: 0,
        });
        this.actor.add_child(this._icon);
        this.actor.add_child(lines);
        trackTheme(this.actor);
        Main.uiGroup.add_child(this.actor);
        this._stopFollowing = this._getDock(monitor.index)?.onRevealed(() => this._place(true));
        // Fullscreen apps would be drawn over it otherwise
        Meta.disable_unredirect_for_display(global.display);
    }

    _segments(styleClass) {
        let row = new Clutter.Actor();
        for (let i = 0; i < SEGMENTS; i++) {
            let end = i === 0 ? 'first' : i === SEGMENTS - 1 ? 'last' : '';
            row.add_child(new St.Widget({
                style_class: `${styleClass} ${end}`,
                x: i * SEGMENT_WIDTH,
                width: SEGMENT_WIDTH - 1,
            }));
        }
        return row;
    }

    // Low on the screen; above the dock while that shows, clear of its growing icons
    // and their names
    _place(animate) {
        let { index, y, height } = this._monitor;
        let dock = this._getDock(index);
        let area = Main.layoutManager.getWorkAreaForMonitor(index);
        let bottom = dock?.isHidden ? y + height - EDGE_GAP
            : Math.min(area.y + area.height, y + height - (dock?.height ?? 0)) - GAP;
        this.actor.ease({
            y: bottom - HEIGHT,
            duration: animate ? MOVE_MS : 0,
            mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
        });
    }

    _fade(opacity, onComplete) {
        this.actor.ease({
            opacity,
            duration: FADE_MS,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            onComplete,
        });
    }

    _destroy() {
        if (this._timeoutId)
            GLib.source_remove(this._timeoutId);
        this._timeoutId = 0;
        if (!this.actor)
            return;
        Meta.enable_unredirect_for_display(global.display);
        this._stopFollowing?.();
        this._stopFollowing = null;
        this.actor.remove_all_transitions();
        this.actor.destroy();
        this.actor = this._monitor = null;
    }
}
