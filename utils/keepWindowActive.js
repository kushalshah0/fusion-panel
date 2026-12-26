import GObject from 'gi://GObject';
import { PopupMenu } from 'resource:///org/gnome/shell/ui/popupMenu.js';

/**
 * With a menu open the window in use stays active, as on a Mac. GNOME moves the
 * keyboard focus from it to itself whenever something in the shell gets the focus:
 * the title bar turns grey, and flickers with every step from one menu to another.
 * Menus don't need that, as they grab the keyboard anyway.
 *
 * Returns a function that undoes it.
 */
export function keepWindowActive() {
    let { open, close } = PopupMenu.prototype;
    let openMenus = new Set();
    let focusId = 0;

    let sync = () => {
        if (openMenus.size && !focusId) {
            // The first one is GNOME's own, connected when the stage was made
            focusId = GObject.signal_handler_find(global.stage,
                { signalId: 'notify', detail: 'key-focus' });
            if (focusId)
                GObject.signal_handler_block(global.stage, focusId);
        } else if (!openMenus.size && focusId) {
            GObject.signal_handler_unblock(global.stage, focusId);
            focusId = 0;
        }
    };

    PopupMenu.prototype.open = function (...args) {
        openMenus.add(this);
        sync();
        open.apply(this, args);
        // An empty menu doesn't open
        if (!this.isOpen) {
            openMenus.delete(this);
            sync();
        }
    };
    PopupMenu.prototype.close = function (...args) {
        close.apply(this, args);
        openMenus.delete(this);
        sync();
    };

    return () => {
        Object.assign(PopupMenu.prototype, { open, close });
        openMenus.clear();
        sync();
    };
}
