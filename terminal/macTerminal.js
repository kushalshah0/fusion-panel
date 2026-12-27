import Gio from 'gi://Gio';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { setGtkStyle } from '../utils/gtkStyle.js';

const PROFILE = '884cac20-1daf-4bdd-a51b-53a5ad1081d4';
const PROFILES_PATH = '/org/gnome/terminal/legacy/profiles:/';

// The "Clear Dark" and "Clear Light" profiles of Apple's Terminal
const COLOURS = {
    dark: {
        'background-color': '#212734',
        'foreground-color': '#e6e6e6',
        'cursor-background-color': '#9d9d9d',
        'cursor-foreground-color': '#212734',
        'highlight-background-color': '#334e5e',
        'highlight-foreground-color': '#e6e6e6',
        'palette': [
            '#35424c', '#b45648', '#6caa71', '#c4ac62', '#6d96b4', '#bd7bcd', '#7ccbcd', '#dee5eb',
            '#465c6d', '#df6c5a', '#79be7e', '#e5c872', '#67b5ed', '#d389e5', '#84dde0', '#e5eff5',
        ],
    },
    light: {
        'background-color': '#ffffff',
        'foreground-color': '#3a4851',
        'cursor-background-color': '#919191',
        'cursor-foreground-color': '#ffffff',
        'highlight-background-color': '#e5ecf1',
        'highlight-foreground-color': '#3a4851',
        'palette': [
            '#2d3840', '#b45648', '#6caa71', '#c4ac62', '#5685a8', '#ad64be', '#69c6c9', '#c1c8cc',
            '#506573', '#df6c5a', '#79be7e', '#e5c872', '#49a2e1', '#d389e5', '#77e1e5', '#d8e1e7',
        ],
    },
};

// Apple's font isn't free; DejaVu Sans Mono is the sister of Menlo, the font Terminal
// had before
const LOOK = {
    'visible-name': 'Fusion',
    'use-theme-colors': false,
    'use-theme-transparency': false,
    'bold-color-same-as-fg': true,
    'cursor-colors-set': true,
    'highlight-colors-set': true,
    'use-system-font': false,
    'font': 'DejaVu Sans Mono 11',
    'cursor-shape': 'block',
    'cursor-blink-mode': 'off',
    'scrollbar-policy': 'never',
};

/**
 * GNOME Terminal in the look of Apple's: a profile of its own beside the user's, and a
 * style for the title bar, light or dark with the system. The user's profiles are not touched; turned off, the one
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
            this._app = new Gio.Settings({ schema_id: 'org.gnome.Terminal.Legacy.Settings' });
        }
    }

    enable() {
        this._settingsIds = this._settings.connectKeys(['mac-terminal'], () => this._sync());
        this._interface = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
        this._interfaceId = this._interface.connect('changed::color-scheme', () => this._sync());
        this._sync();
    }

    disable() {
        this._interface.disconnect(this._interfaceId);
        this._interface = null;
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

        // The terminal can hold its title bar dark (or light) whatever the system is
        if (!this._settings.get('terminal-variant-saved')) {
            this._settings.set('terminal-variant-saved',
                this._app.get_user_value('theme-variant')?.unpack() ?? 'unset');
            this._app.set_string('theme-variant', 'system');
        }

        let dark = this._interface.get_string('color-scheme') === 'prefer-dark';
        let colours = COLOURS[dark ? 'dark' : 'light'];
        let look = this._look();
        let list = this._profiles.get_strv('list');
        if (list.includes(PROFILE)) {
            // It is the user's to change: only our own other colours make way
            let other = COLOURS[dark ? 'light' : 'dark'];
            if (look.get_string('background-color') === other['background-color'])
                this._write(look, colours);
            return;
        }
        this._write(look, { ...LOOK, ...colours });
        this._settings.set('terminal-saved', this._profiles.get_string('default'));
        this._profiles.set_strv('list', [...list, PROFILE]);
        this._profiles.set_string('default', PROFILE);
    }

    _remove() {
        if (!this._profiles)
            return;
        setGtkStyle('gtk-3.0', 'terminal', null);
        let variant = this._settings.get('terminal-variant-saved');
        if (variant) {
            if (variant === 'unset')
                this._app.reset('theme-variant');
            else
                this._app.set_string('theme-variant', variant);
            this._settings.set('terminal-variant-saved', '');
        }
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

    _write(look, values) {
        for (let [key, value] of Object.entries(values)) {
            if (Array.isArray(value))
                look.set_strv(key, value);
            else if (typeof value === 'boolean')
                look.set_boolean(key, value);
            else
                look.set_string(key, value);
        }
    }

    _look() {
        return new Gio.Settings({
            schema_id: 'org.gnome.Terminal.Legacy.Profile', path: `${PROFILES_PATH}:${PROFILE}/`,
        });
    }
}
