import Gio from 'gi://Gio';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { WindowPreview } from 'resource:///org/gnome/shell/ui/windowPreview.js';

const LAYOUT = 'close,minimize,maximize:';
// The cross of the windows in the overview goes by the side of the buttons as well: it
// stays on the right. Returns a function that undoes this
function keepOverviewCrossRight() {
    let { _init: init } = WindowPreview.prototype;
    WindowPreview.prototype._init = function (...args) {
        init.apply(this, args);
        let align = this._closeButton?.get_constraints().find(c =>
            c instanceof Clutter.AlignConstraint && c.align_axis === Clutter.AlignAxis.X_AXIS);
        if (!align)
            return;
        align.factor = 1;
        this._closeButtonSide = St.Side.RIGHT;
    };
    return () => (WindowPreview.prototype._init = init);
}

const MARK = '/* Fusion Panel window buttons */';

/**
 * Close, minimise and zoom as on a Mac: round, coloured and on the left.
 *
 * Apps draw these themselves, so this is a style for GTK, added as one line to the
 * user's own style files, and GNOME's setting for the side. Both are put back when
 * it is turned off. Apps read the style when they start; so does the part of GNOME that
 * draws title bars for apps without their own, so the shell starts anew for it.
 */
export class WindowButtons {
    constructor(settings, extensionDir) {
        this._settings = settings;
        this._styles = extensionDir.get_child('windows');
        this._preferences = new Gio.Settings({ schema_id: 'org.gnome.desktop.wm.preferences' });
    }

    enable() {
        this._settingsIds = this._settings.connectKeys(['mac-window-buttons'], () => {
            this._sync();
            this._restartShell();
        });
        this._sync();
    }

    disable() {
        this._settings.disconnectIds(this._settingsIds);
        this._undoCross?.();
        this._undoCross = null;
        // GNOME turns extensions off while the screen is locked: nothing to put back then
        if (Main.sessionMode.currentMode !== 'unlock-dialog')
            this._restore();
    }

    _sync() {
        this._undoCross?.();
        this._undoCross = null;
        if (this._settings.get('mac-window-buttons')) {
            this._undoCross = keepOverviewCrossRight();
            this._apply();
        } else {
            this._restore();
        }
    }

    // The same as Alt+F2, r: windows stay open. Not possible on Wayland
    _restartShell() {
        if (Meta.is_wayland_compositor())
            return;
        Gio.Settings.sync();
        Meta.restart('Changing the window buttons…', global.context);
    }

    _apply() {
        // Not when already set, as after a restart: the saved layout is the user's
        if (!this._settings.get('window-buttons-saved')) {
            this._settings.set('window-buttons-saved', JSON.stringify({
                layout: this._preferences.get_user_value('button-layout')?.unpack() ?? null,
            }));
        }
        this._setStyle('gtk-3.0', 'gtk3.css');
        this._setStyle('gtk-4.0', 'gtk4.css');
        this._preferences.set_string('button-layout', LAYOUT);
    }

    _restore() {
        let saved = this._settings.get('window-buttons-saved');
        if (!saved)
            return;
        this._setStyle('gtk-3.0', null);
        this._setStyle('gtk-4.0', null);
        let { layout } = JSON.parse(saved);
        if (layout === null)
            this._preferences.reset('button-layout');
        else
            this._preferences.set_string('button-layout', layout);
        this._settings.set('window-buttons-saved', '');
    }

    // Everything else in the file stays. Imports have to come first in it
    _setStyle(folder, style) {
        let path = GLib.build_filenamev([GLib.get_user_config_dir(), folder, 'gtk.css']);
        let file = Gio.File.new_for_path(path);
        try {
            let old = file.query_exists(null)
                ? new TextDecoder().decode(file.load_contents(null)[1]) : '';
            let rest = old.split('\n').filter(line => !line.endsWith(MARK)).join('\n');
            let text = style
                ? `@import url("${this._styles.get_child(style).get_uri()}"); ${MARK}\n${rest}` : rest;
            if (text === old)
                return;
            if (text === '') {
                file.delete(null);
                return;
            }
            GLib.mkdir_with_parents(GLib.path_get_dirname(path), 0o700);
            file.replace_contents(new TextEncoder().encode(text), null, false,
                Gio.FileCreateFlags.NONE, null);
        } catch (e) {
            log(`[Fusion Panel] Could not change ${path}: ${e.message}`);
        }
    }
}
