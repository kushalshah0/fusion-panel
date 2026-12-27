import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import { ShakeToFind } from './shakeToFind.js';

// Our own themes, linked into ~/.icons while in use: X11 apps don't look
// for cursors in ~/.local/share/icons
const OWN_THEMES = ['Fusion-White', 'Fusion-Black'];

// Sizes they are drawn in (see build-cursors.py); X picks the nearest
const OWN_SIZES = [24, 32, 48, 64, 96];

/**
 * Applies the chosen cursor theme and size through GNOME's own settings, and
 * puts the previous ones back when turned off.
 */
export class PointerManager {
    constructor(settings, extensionDir) {
        this._settings = settings;
        this._cursors = extensionDir.get_child('cursors');
        this._interface = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
    }

    enable() {
        this._settingsIds = this._settings.connectKeys(
            ['pointer-enabled', 'pointer-theme', 'pointer-size', 'pointer-shake'],
            () => this._sync());
        this._sync();
    }

    disable() {
        this._settings.disconnectIds(this._settingsIds);
        this._settingsIds = null;
        this._stopShake();
        this._restore();
    }

    _sync() {
        this._stopShake();
        if (!this._settings.get('pointer-enabled')) {
            this._restore();
            return;
        }

        this._apply();
        if (this._settings.get('pointer-shake')) {
            let color = this._settings.get('pointer-theme') === 'Fusion-Black' ? 'black' : 'white';
            this._shake = new ShakeToFind(this._cursors, color, this._shownSize());
        }
    }

    // The size the pointer really has on screen
    _shownSize() {
        let size = this._settings.get('pointer-size');
        if (!OWN_THEMES.includes(this._settings.get('pointer-theme')))
            return size;
        return OWN_SIZES.reduce((a, b) => (Math.abs(b - size) < Math.abs(a - size) ? b : a));
    }

    _stopShake() {
        this._shake?.destroy();
        this._shake = null;
    }

    _apply() {
        // Not when already set: after a crash or logout the system still has
        // our pointer, and the saved one is the user's
        if (!this._settings.get('pointer-saved')) {
            this._settings.set('pointer-saved', JSON.stringify({
                theme: this._interface.get_user_value('cursor-theme')?.unpack() ?? null,
                size: this._interface.get_user_value('cursor-size')?.unpack() ?? null,
            }));
        }

        let theme = this._settings.get('pointer-theme');
        if (OWN_THEMES.includes(theme) && !this._link(theme))
            return;
        this._interface.set_string('cursor-theme', theme);
        this._interface.set_int('cursor-size', this._settings.get('pointer-size'));
    }

    _restore() {
        // Nothing of ours in use here. The link may be another session's: a test shell
        // with the pointer off must not take it from the desktop
        let saved = this._settings.get('pointer-saved');
        if (!saved)
            return;
        let { theme, size } = JSON.parse(saved);
        if (theme === null)
            this._interface.reset('cursor-theme');
        else
            this._interface.set_string('cursor-theme', theme);
        if (size === null)
            this._interface.reset('cursor-size');
        else
            this._interface.set_int('cursor-size', size);
        this._settings.set('pointer-saved', '');

        for (let name of OWN_THEMES) {
            if (this._isOurLink(name))
                this._linkFile(name).delete(null);
        }
    }

    _linkFile(name) {
        return Gio.File.new_for_path(GLib.build_filenamev([GLib.get_home_dir(), '.icons', name]));
    }

    _isOurLink(name) {
        try {
            let info = this._linkFile(name).query_info('standard::symlink-target',
                Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
            return info.get_symlink_target() === this._cursors.get_child(name).get_path();
        } catch (e) {
            return false;
        }
    }

    // Never replaces something else with the same name
    _link(name) {
        if (this._isOurLink(name))
            return true;
        try {
            let link = this._linkFile(name);
            GLib.mkdir_with_parents(link.get_parent().get_path(), 0o755);
            link.make_symbolic_link(this._cursors.get_child(name).get_path(), null);
            return true;
        } catch (e) {
            console.warn(`[Fusion Panel] Could not install the ${name} pointer: ${e.message}`);
            return false;
        }
    }
}
