import Clutter from 'gi://Clutter';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { useCards } from './cards.js';

const SLIDE_IN_MS = 350;
const SLIDE_OUT_MS = 150;

/**
 * macOS-style Notification Centre for the dock layout: clicking the clock slides
 * in a column of separate cards from the right, notifications first and the
 * calendar, events and weather below. New notifications pop up at the top right.
 *
 * It rearranges GNOME's own calendar menu, so everything in it keeps working.
 */
export class NotificationCenter {
    enable() {
        Main.messageTray.bannerAlignment = Clutter.ActorAlign.END;
        Main.messageTray.add_style_class_name('fusion-notification-banners');
        this._slideBanners();

        // Banners share the corner with these menus and give way to them
        let { dateMenu, quickSettings } = Main.panel.statusArea;
        this._cornerMenus = [dateMenu?.menu, quickSettings?.menu].filter(menu => menu);
        this._cornerMenus.forEach(menu => menu.connectObject('open-state-changed', () => {
            Main.messageTray.bannerBlocked = this._cornerMenus.some(m => m.isOpen);
        }, this));

        // GNOME keeps the room of the bell free on the other side as well
        this._clockPad = dateMenu?._indicator?.get_parent().get_first_child().get_constraints()[0];
        this._clockPad?.set_enabled(false);

        let list = dateMenu?._messageList;
        let columns = list?.get_parent();
        if (!columns)
            return;
        this._menu = dateMenu.menu;
        this._columns = columns;

        let controls = list._clearButton?.get_parent();
        this._cards = [list._placeholder, controls, dateMenu._calendar]
            .filter(card => card).map(card => [card, card.get_style()]);
        this._releaseCards = useCards(this._menu, 'fusion-notification-center', style =>
            this._cards.forEach(([card]) => card.set_style(style)));

        this._placeholder = list._placeholder;
        this._setPlaceholderCompact(true);
        columns.vertical = true;
        // The clock above already says it: leave the room to notifications
        this._date = dateMenu._date;
        this._date?.hide();
        this._openId = this._menu.connect('open-state-changed', (menu, open) => this._slide(open));
    }

    // Banners come in from the right edge and leave there, instead of from the top
    _slideBanners() {
        let tray = Main.messageTray;
        let bin = tray._bannerBin;
        let { _updateShowingNotification: show, _hideNotification: hide } = tray;
        if (!bin || !show || !hide)
            return;
        // GNOME waits for its own move to end, so that one stays, going nowhere
        tray._updateShowingNotification = () => {
            let isNew = bin.y < 0;
            show.call(tray);
            bin.get_transition('y')?.set_from(0);
            if (isNew)
                bin.translation_x = bin.get_preferred_width(-1)[1];
            bin.ease({
                translation_x: 0,
                duration: SLIDE_IN_MS,
                mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
            });
        };
        tray._hideNotification = animate => {
            hide.call(tray, animate);
            bin.get_transition('y')?.set_to(0);
            if (animate) {
                bin.ease({
                    translation_x: bin.width,
                    duration: SLIDE_OUT_MS,
                    mode: Clutter.AnimationMode.EASE_IN_QUAD,
                });
            }
        };
        this._restoreBanners = () => {
            delete tray._updateShowingNotification;
            delete tray._hideNotification;
            bin.remove_transition('translation-x');
            bin.translation_x = 0;
        };
    }

    // One line across the column instead of GNOME's large bell
    _setPlaceholderCompact(compact) {
        if (!this._placeholder)
            return;
        this._placeholder.x_expand = compact;
        this._placeholder.y_align = compact ? Clutter.ActorAlign.START : Clutter.ActorAlign.FILL;
        this._placeholder._icon?.set({ visible: !compact });
    }

    _slide(open) {
        let content = this._menu._boxPointer.bin;
        content.remove_transition('translation-x');
        if (open)
            content.translation_x = content.width;
        content.ease({
            translation_x: open ? 0 : content.width / 2,
            duration: open ? SLIDE_IN_MS : SLIDE_OUT_MS,
            mode: open ? Clutter.AnimationMode.EASE_OUT_CUBIC : Clutter.AnimationMode.EASE_IN_QUAD,
        });
    }

    disable() {
        this._cornerMenus.forEach(menu => menu.disconnectObject(this));
        this._cornerMenus = [];
        Main.messageTray.bannerBlocked = false;
        this._restoreBanners?.();
        this._restoreBanners = null;
        this._clockPad?.set_enabled(true);
        this._clockPad = null;
        // GNOME's own place for them
        Main.messageTray.bannerAlignment = Clutter.ActorAlign.CENTER;
        Main.messageTray.remove_style_class_name('fusion-notification-banners');
        if (!this._menu)
            return;

        this._menu.disconnect(this._openId);
        this._menu.close(0);
        let content = this._menu._boxPointer.bin;
        content.remove_transition('translation-x');
        content.translation_x = 0;
        this._releaseCards();
        this._setPlaceholderCompact(false);
        this._columns.vertical = false;
        this._date?.show();
        this._cards.forEach(([card, style]) => card.set_style(style));
        this._menu = this._columns = this._cards = this._placeholder = this._date = null;
    }
}
