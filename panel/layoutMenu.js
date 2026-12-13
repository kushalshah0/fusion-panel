import Clutter from 'gi://Clutter';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import { FusionMenu } from './contextMenu.js';

/**
 * Right-click menu for the empty parts of the panel, dock and top bar:
 * switch between the desktop panel and the dock, or open the settings.
 */
class LayoutMenu extends FusionMenu {
    constructor(sourceActor, side, settings, openPrefs) {
        super(sourceActor, side);
        this._settings = settings;
        this._openPrefs = openPrefs;
    }

    _buildMenu() {
        let dock = this._settings.get('layout-mode') === 'DOCK';
        this.menu.addAction(dock ? 'Switch to Desktop Panel' : 'Switch to Dock',
            () => this._settings.set('layout-mode', dock ? 'PANEL' : 'DOCK'));

        let autoHide = new PopupMenu.PopupSwitchMenuItem('Auto-Hide', this._settings.get('auto-hide'));
        autoHide.connect('toggled', (item, state) => this._settings.set('auto-hide', state));
        this.menu.addMenuItem(autoHide);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this.menu.addAction('Fusion Panel Settings', () => this._openPrefs?.());
    }
}

/**
 * Opens the layout menu on right-click of `actor` itself; buttons inside it
 * keep their own right-click (they stop the event before it gets here).
 * Returns a cleanup function.
 */
export function attachLayoutMenu(actor, { side, settings, openPrefs }) {
    let menu = null;
    // The menu points at the click, not at the middle of a full-width bar
    let anchor = new St.Widget({ width: 1, height: 1, opacity: 0 });
    Main.uiGroup.add_child(anchor);

    // Only when the press reached us too: status menus open on press and
    // let the release through, and they keep that right-click for themselves
    let pressedHere = false;
    let pressId = actor.connect('button-press-event', (a, event) => {
        pressedHere = event.get_button() === Clutter.BUTTON_SECONDARY;
        return Clutter.EVENT_PROPAGATE;
    });

    let id = actor.connect('button-release-event', (a, event) => {
        let ours = pressedHere;
        pressedHere = false;
        if (event.get_button() !== Clutter.BUTTON_SECONDARY || !ours)
            return Clutter.EVENT_PROPAGATE;

        let [x] = event.get_coords();
        let [, ay] = actor.get_transformed_position();
        let [, ah] = actor.get_transformed_size();
        anchor.set_position(Math.round(x), Math.round(side === 'TOP' ? ay + ah - 1 : ay));

        menu ??= new LayoutMenu(anchor, side, settings, openPrefs);
        menu.popup();
        return Clutter.EVENT_STOP;
    });

    return () => {
        try {
            actor.disconnect(id);
            actor.disconnect(pressId);
        } catch (e) {}
        menu?.destroy();
        menu = null;
        anchor.destroy();
    };
}
