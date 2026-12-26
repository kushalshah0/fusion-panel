import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { setGtkStyle } from '../utils/gtkStyle.js';

/** GNOME Files in the look of the Finder: only a style, which Files reads when it starts. */
export class MacFiles {
    constructor(settings, extensionDir) {
        this._settings = settings;
        this._style = extensionDir.resolve_relative_path('files/files.css');
    }

    enable() {
        this._settingsIds = this._settings.connectKeys(['mac-files'], () => this._sync());
        this._sync();
    }

    disable() {
        this._settings.disconnectIds(this._settingsIds);
        // GNOME turns extensions off while the screen is locked: nothing to put back then
        if (Main.sessionMode.currentMode !== 'unlock-dialog')
            setGtkStyle('gtk-4.0', 'files', null);
    }

    _sync() {
        setGtkStyle('gtk-4.0', 'files', this._settings.get('mac-files') ? this._style : null);
    }
}
