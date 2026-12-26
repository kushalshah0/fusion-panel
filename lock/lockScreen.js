import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { UnlockDialog } from 'resource:///org/gnome/shell/ui/unlockDialog.js';
import { UserWidget } from 'resource:///org/gnome/shell/ui/userWidget.js';

const CLOCK_TOP = 0.08; // of the height of the screen
const TIME_SIZE = 0.15;
const USER_TOP = 0.68;
const GAP = 24;

/**
 * GNOME's lock screen laid out as on a Mac: the wallpaper as it is, the date and a large
 * clock at the top, and the user low in the middle, where the password field appears.
 *
 * It only moves and styles the parts. Asking for and checking the password stays GNOME's.
 *
 * GNOME makes the lock screen anew each time, just before it turns extensions off for as
 * long as the screen is locked. So the one touched here stays as it is until it is
 * unlocked, without the extension running.
 */
export class LockScreen {
    constructor(settings, extensionDir) {
        this._settings = settings;
        this._stylesheet = extensionDir.resolve_relative_path('lock/lock.css');
    }

    enable() {
        let original = this._original = UnlockDialog.prototype._init;
        let settings = this._settings, stylesheet = this._stylesheet;
        UnlockDialog.prototype._init = function (...args) {
            original.apply(this, args);
            if (!settings.get('mac-lock-screen'))
                return;
            try {
                dress(this, stylesheet);
            } catch (e) {
                logError(e, '[Fusion Panel] The lock screen keeps GNOME\'s look');
            }
        };
    }

    disable() {
        UnlockDialog.prototype._init = this._original;
    }
}

const theme = () => St.ThemeContext.get_for_stage(global.stage).get_theme();

function dress(dialog, stylesheet) {
    // Everything that can fail comes first, so it is all or nothing
    let {
        _stack: stack, _clock: clock, _promptBox: prompt, _user: user,
        _notificationsBox: notifications, _menuButtons: buttons, _backgroundGroup: backgrounds,
        _otherUserButton: otherUser, _adjustment: adjustment,
    } = dialog;
    let { _time: time, _date: date, _hint: hint } = clock;
    if (![stack, prompt, notifications, buttons, backgrounds, otherUser, adjustment, time, date, hint]
        .every(part => part))
        throw new Error('This version of GNOME has another lock screen');
    let main = stack.get_parent();
    let resting = new St.BoxLayout({ vertical: true, style_class: 'fusion-lock-user' });
    resting.add_child(new UserWidget(user, Clutter.Orientation.VERTICAL));
    let layout = new LockLayout(clock, resting, stack, notifications, buttons);
    theme().load_stylesheet(stylesheet);
    dialog.connect('destroy', () => theme().unload_stylesheet(stylesheet));

    dialog.add_style_class_name('fusion-lock');
    let timeSize = Math.round(Main.layoutManager.primaryMonitor.height * TIME_SIZE);
    time.set_style(`font-size: ${timeSize}px;`);
    // Large digits come with a lot of room above them
    time.translation_y = -Math.round(timeSize * 0.13);
    clock.set_child_below_sibling(date, time);
    // As on a Mac, the large clock goes without
    let withoutAmPm = () => {
        let text = time.text.replace(/\s*[AP]M$/i, '');
        if (text !== time.text)
            time.text = text;
    };
    time.connect('notify::text', withoutAmPm);
    withoutAmPm();

    clock.remove_child(hint);
    resting.add_child(hint);
    stack.remove_child(clock);
    main.insert_child_below(clock, stack);
    main.insert_child_below(resting, stack);
    main.layout_manager = layout;
    main.add_style_class_name('fusion-lock-shade');

    // The wallpaper has nothing to hide, and without blur there is less to draw
    dialog._updateBackgroundEffects = () => {
        for (let background of backgrounds)
            background.remove_effect_by_name('blur');
    };
    dialog._updateBackgroundEffects();

    // From 0, the clock and the user, to 1, with the password field. The clock stays
    dialog._setTransitionProgress = progress => {
        prompt.visible = progress > 0;
        prompt.set({ opacity: 255 * progress, scale_x: 1, scale_y: 1, translation_y: 0 });
        resting.opacity = 255 * (1 - progress);
        clock.set({ visible: true, opacity: 255, scale_x: 1, scale_y: 1, translation_y: 0 });
        otherUser.set({ reactive: progress > 0, can_focus: progress > 0 });
        buttons.set({ opacity: 255 * progress, scale_x: 1, scale_y: 1 });
    };
    dialog._setTransitionProgress(adjustment.value);
}

const LockLayout = GObject.registerClass(
class FusionLockLayout extends Clutter.LayoutManager {
    _init(clock, resting, stack, notifications, buttons) {
        super._init();
        Object.assign(this, {
            _clock: clock, _resting: resting, _stack: stack,
            _notifications: notifications, _buttons: buttons,
        });
    }

    vfunc_get_preferred_width() {
        return [0, 0];
    }

    vfunc_get_preferred_height() {
        return [0, 0];
    }

    vfunc_allocate(container, box) {
        let [width, height] = box.get_size();
        let place = (actor, y, maxHeight = height) => {
            let [, , actorWidth, actorHeight] = actor.get_preferred_size();
            let area = new Clutter.ActorBox();
            area.set_origin(Math.floor((width - actorWidth) / 2), Math.floor(y));
            area.set_size(actorWidth, Math.max(Math.min(actorHeight, maxHeight), 0));
            actor.allocate(area);
            return area.y2;
        };

        let clockEnd = place(this._clock, height * CLOCK_TOP);
        // Higher up only if a long message would not fit
        let userTop = Math.min(height * USER_TOP, height - this._stack.get_preferred_size()[3]);
        place(this._resting, userTop);
        place(this._stack, userTop);
        place(this._notifications, clockEnd + GAP, userTop - clockEnd - 2 * GAP);

        if (this._buttons.visible) {
            let [, , buttonsWidth, buttonsHeight] = this._buttons.get_preferred_size();
            let area = new Clutter.ActorBox();
            let isRtl = this._buttons.get_text_direction() === Clutter.TextDirection.RTL;
            area.set_origin(isRtl ? 0 : width - buttonsWidth, height - buttonsHeight);
            area.set_size(buttonsWidth, buttonsHeight);
            this._buttons.allocate(area);
        }
    }
});
