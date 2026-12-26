import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as SystemActions from 'resource:///org/gnome/shell/misc/systemActions.js';
import { FusionMenu } from './contextMenu.js';

/** The menu of the logo, in the order of the Apple menu */
export class LogoMenu extends FusionMenu {
    _buildMenu() {
        let system = SystemActions.getDefault();
        // What this computer and user may do can change at any time
        system.forceUpdate();

        this._addApp('About This Computer', 'gnome-about-panel.desktop');
        this._addSeparator();
        this._addApp('System Settings…', 'org.gnome.Settings.desktop');
        this._addSeparator();
        if (system.canSuspend)
            this.menu.addAction('Sleep', () => system.activateSuspend());
        if (system.canRestart)
            this.menu.addAction('Restart…', () => system.activateRestart());
        if (system.canPowerOff)
            this.menu.addAction('Shut Down…', () => system.activatePowerOff());
        this._addSeparator();
        if (system.canLockScreen)
            this.menu.addAction('Lock Screen', () => system.activateLockScreen());
        if (system.canLogout)
            this.menu.addAction('Log Out…', () => system.activateLogout());
    }

    // GNOME hides separators with nothing around them
    _addSeparator() {
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
    }

    _addApp(name, id) {
        let app = Shell.AppSystem.get_default().lookup_app(id);
        if (app)
            this.menu.addAction(name, () => {
                Main.overview.hide();
                app.activate();
            });
    }
}
