import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const ICON = 'screenshot-recorded-symbolic';

/**
 * Shows a screenshot small in the corner for a few seconds, as on a Mac, in place of
 * GNOME's notification: click to open it, drag it into any app.
 *
 * The shell itself can't drag things into apps, a window can. So the picture is a small
 * GTK window of its own (thumbnail-window.js), which runs only while it shows.
 */
export class ScreenshotThumbnail {
    constructor(settings, extensionDir) {
        this._settings = settings;
        this._script = extensionDir.resolve_relative_path('screenshots/thumbnail-window.js').get_path();
        this._lockdown = new Gio.Settings({ schema_id: 'org.gnome.desktop.lockdown' });
    }

    enable() {
        // The one thing that all ways to take a screenshot have in common
        this._sourceId = Main.messageTray.connect('source-added', (tray, source) => {
            let icon = source.icon?.names?.[0] ?? source.iconName; // the latter: GNOME 45
            if (icon !== ICON || !this._settings.get('screenshot-thumbnail') ||
                this._lockdown.get_boolean('disable-save-to-disk'))
                return;
            let show = () => {
                source.destroy();
                this._show();
            };
            source.addNotification = show;
            source.showNotification = show; // GNOME 45
        });
    }

    _show() {
        this._process?.force_exit();
        let monitor = Main.layoutManager.currentMonitor;
        let area = Main.layoutManager.getWorkAreaForMonitor(monitor.index);
        let folder = GLib.build_filenamev([
            GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_PICTURES) ?? GLib.get_home_dir(),
            GLib.dgettext('gnome-shell', 'Screenshots'),
        ]);
        try {
            let launcher = new Gio.SubprocessLauncher({ flags: Gio.SubprocessFlags.NONE });
            // On Wayland a window can't choose its place, except through Xwayland
            launcher.setenv('GDK_BACKEND', 'x11', true);
            this._process = launcher.spawnv(['gjs', '-m', this._script, folder,
                `${area.x + area.width}`, `${area.y + area.height}`]);
        } catch (e) {
            console.warn(`[Fusion Panel] No screenshot thumbnail: ${e.message}`);
        }
    }

    disable() {
        Main.messageTray.disconnect(this._sourceId);
        this._process?.force_exit();
        this._process = null;
    }
}
