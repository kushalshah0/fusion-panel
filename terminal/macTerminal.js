import Gio from 'gi://Gio';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { setGtkStyle } from '../utils/gtkStyle.js';

const PROFILE = '884cac20-1daf-4bdd-a51b-53a5ad1081d4';
const PROFILES_PATH = '/org/gnome/terminal/legacy/profiles:/';

// The "Clear Dark" profile of Apple's Terminal. Its font isn't free; DejaVu Sans Mono
// is the sister of Menlo, the font Terminal had before
const LOOK = {
    'visible-name': 'Mac',
    'use-theme-colors': false,
    'use-theme-transparency': false,
    'background-color': '#212734',
    'foreground-color': '#e6e6e6',
    'bold-color-same-as-fg': true,
    'cursor-colors-set': true,
    'cursor-background-color': '#9d9d9d',
    'cursor-foreground-color': '#212734',
    'highlight-colors-set': true,
    'highlight-background-color': '#334e5e',
    'highlight-foreground-color': '#e6e6e6',
    'palette': [
        '#35424c', '#b45648', '#6caa71', '#c4ac62', '#6d96b4', '#bd7bcd', '#7ccbcd', '#dee5eb',
        '#465c6d', '#df6c5a', '#79be7e', '#e5c872', '#67b5ed', '#d389e5', '#84dde0', '#e5eff5',
    ],
    'use-system-font': false,
    'font': 'DejaVu Sans Mono 11',
    'cursor-shape': 'block',
    'cursor-blink-mode': 'off',
    'scrollbar-policy': 'never',
};

/**
 * GNOME Terminal in the look of Apple's: a profile of its own beside the user's, and a
 * style for the title bar. The user's profiles are not touched; turned off, the one
 * that was the default is again.
 */
export class MacTerminal {
    constructor(settings, extensionDir) {
        this._settings = settings;
        this._style = extensionDir.resolve_relative_path('terminal/terminal.css');
        let schemas = Gio.SettingsSchemaSource.get_default();
        if (schemas.lookup('org.gnome.Terminal.ProfilesList', true)) {
            this._profiles = new Gio.Settings({
                schema_id: 'org.gnome.Terminal.ProfilesList', path: PROFILES_PATH,
            });
        }
    }

    enable() {
        this._settingsIds = this._settings.connectKeys(['mac-terminal'], () => this._sync());
        this._sync();
    }

    disable() {
        this._settings.disconnectIds(this._settingsIds);
        // GNOME turns extensions off while the screen is locked: nothing to put back then
        if (Main.sessionMode.currentMode !== 'unlock-dialog')
            this._remove();
    }

    _sync() {
        if (this._settings.get('mac-terminal'))
            this._add();
        else
            this._remove();
    }

    _add() {
        if (!this._profiles)
            return;
        setGtkStyle('gtk-3.0', 'terminal', this._style);

        // Once there it is the user's to change
        let list = this._profiles.get_strv('list');
        if (list.includes(PROFILE))
            return;
        let look = this._look();
        for (let [key, value] of Object.entries(LOOK)) {
            if (Array.isArray(value))
                look.set_strv(key, value);
            else if (typeof value === 'boolean')
                look.set_boolean(key, value);
            else
                look.set_string(key, value);
        }
        this._settings.set('terminal-saved', this._profiles.get_string('default'));
        this._profiles.set_strv('list', [...list, PROFILE]);
        this._profiles.set_string('default', PROFILE);
    }

    _remove() {
        if (!this._profiles)
            return;
        setGtkStyle('gtk-3.0', 'terminal', null);
        let list = this._profiles.get_strv('list');
        if (!list.includes(PROFILE))
            return;
        let others = list.filter(id => id !== PROFILE);
        let saved = this._settings.get('terminal-saved');
        // Unless the user chose another one meanwhile
        if (this._profiles.get_string('default') === PROFILE)
            this._profiles.set_string('default', others.includes(saved) ? saved : others[0] ?? '');
        this._profiles.set_strv('list', others);
        let look = this._look();
        look.settings_schema.list_keys().forEach(key => look.reset(key));
        this._settings.set('terminal-saved', '');
    }

    _look() {
        return new Gio.Settings({
            schema_id: 'org.gnome.Terminal.Legacy.Profile', path: `${PROFILES_PATH}:${PROFILE}/`,
        });
    }
}
