import Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const SHELL_KEYBINDINGS = 'org.gnome.shell.keybindings';
const COUNT = 9;
const MODES = Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW;

/**
 * Super+1..9 open or focus the apps in our dock/taskbar, in its order
 * (running apps included), instead of GNOME's favourites-only version.
 * Takes over GNOME's own "switch-to-application-N" bindings, so whatever
 * keys the user assigned to them keep working.
 */
export class AppHotkeys {
    constructor(getButtons) {
        this._getButtons = getButtons;
        this._keySettings = new Gio.Settings({ schema_id: SHELL_KEYBINDINGS });
        this._active = false;
    }

    enable() {
        if (this._active)
            return;
        this._active = true;

        for (let i = 1; i <= COUNT; i++) {
            let name = `switch-to-application-${i}`;
            Main.wm.removeKeybinding(name);
            Main.wm.addKeybinding(name, this._keySettings,
                Meta.KeyBindingFlags.IGNORE_AUTOREPEAT, MODES,
                () => this._activate(i - 1));
        }
    }

    _activate(index) {
        let button = this._getButtons()[index];
        if (!button)
            return;

        if (Main.overview.visible)
            Main.overview.hide();
        button.activateFromKeyboard();
    }

    disable() {
        if (!this._active)
            return;
        this._active = false;

        // Give GNOME its own handler back
        for (let i = 1; i <= COUNT; i++) {
            let name = `switch-to-application-${i}`;
            Main.wm.removeKeybinding(name);
            Main.wm.addKeybinding(name, this._keySettings,
                Meta.KeyBindingFlags.IGNORE_AUTOREPEAT, MODES,
                Main.wm._switchToApplication.bind(Main.wm));
        }
    }
}
