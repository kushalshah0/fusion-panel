import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';
import { PanelManager } from './panel/panelManager.js';
import { PointerManager } from './pointer/pointerManager.js';
import { TouchpadSwipes } from './pointer/touchpadSwipes.js';
import { WindowButtons } from './windows/windowButtons.js';
import { ScreenshotThumbnail } from './screenshots/screenshotThumbnail.js';
import { LockScreen } from './lock/lockScreen.js';
import { NetSpeed } from './panel/netSpeed.js';
import { MacTerminal } from './terminal/macTerminal.js';
import { SettingsManager } from './utils/settings.js';
import { initTheme, destroyTheme } from './utils/theme.js';
import { keepWindowActive } from './utils/keepWindowActive.js';

// Extensions that also replace the panel or dash and fight over the same space
const CONFLICTING = [
    'dash-to-panel@jderose9.github.com',
    'dash-to-dock@micxgx.gmail.com',
    'ubuntu-dock@ubuntu.com',
];

export default class FusionPanelExtension extends Extension {
    enable() {
        log('[Fusion Panel] Enabling...');

        try {
            this._settings = new SettingsManager(this.dir);
            initTheme(this._settings);
            this._warnAboutConflicts();
            this._skipOverviewAtLogin();
            this._undoKeepActive = keepWindowActive();

            this._panelManager = new PanelManager(this._settings, this);
            this._panelManager.enable();

            this._netSpeed = new NetSpeed(this._settings);
            this._netSpeed.enable();

            this._pointer = new PointerManager(this._settings, this.dir);
            this._pointer.enable();

            this._windowButtons = new WindowButtons(this._settings, this.dir);
            this._windowButtons.enable();

            this._terminal = new MacTerminal(this._settings, this.dir);
            this._terminal.enable();

            this._thumbnail = new ScreenshotThumbnail(this._settings, this.dir);
            this._thumbnail.enable();

            this._lockScreen = new LockScreen(this._settings, this.dir);
            this._lockScreen.enable();

            this._swipes = new TouchpadSwipes(this._settings, this.dir,
                () => this._panelManager.appSwipes);
            this._swipes.enable();

            log('[Fusion Panel] Enabled successfully!');
        } catch (e) {
            log(`[Fusion Panel] Error enabling: ${e.message}`);
            log(e.stack);
        }
    }

    // Log in to the desktop, like macOS, instead of the overview
    _skipOverviewAtLogin() {
        if (!Main.layoutManager._startingUp || !this._settings.get('login-to-desktop'))
            return;

        this._hadOverview = Main.sessionMode.hasOverview;
        Main.sessionMode.hasOverview = false;
        this._startupId = Main.layoutManager.connect('startup-complete',
            () => this._restoreOverview());
    }

    // Also on disable: GNOME may turn extensions off and on again during startup
    _restoreOverview() {
        if (!this._startupId)
            return;
        Main.layoutManager.disconnect(this._startupId);
        this._startupId = 0;
        Main.sessionMode.hasOverview = this._hadOverview;
    }

    _warnAboutConflicts() {
        let enabled = global.settings.get_strv('enabled-extensions');
        let active = CONFLICTING.filter(uuid => enabled.includes(uuid));
        if (active.length > 0)
            log(`[Fusion Panel] Warning: also enabled ${active.join(', ')}; they will overlap with Fusion Panel`);
    }

    disable() {
        log('[Fusion Panel] Disabling...');

        try {
            this._restoreOverview();
            this._undoKeepActive?.();
            this._undoKeepActive = null;
            this._swipes?.disable();
            this._swipes = null;
            this._terminal?.disable();
            this._terminal = null;
            this._lockScreen?.disable();
            this._lockScreen = null;
            this._thumbnail?.disable();
            this._thumbnail = null;
            this._windowButtons?.disable();
            this._windowButtons = null;
            this._pointer?.disable();
            this._pointer = null;
            this._netSpeed?.disable();
            this._netSpeed = null;
            this._panelManager?.disable();
            this._panelManager = null;
            // At the lock screen GNOME hid the clock and more just before we gave them back
            if (Main.sessionMode.isLocked)
                Main.panel._updatePanel();

            destroyTheme();

            this._settings?.destroy();
            this._settings = null;

            log('[Fusion Panel] Disabled.');
        } catch (e) {
            log(`[Fusion Panel] Error disabling: ${e.message}`);
        }
    }
}
