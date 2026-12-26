import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const FINGERS = 3;

/**
 * Three-finger swipes on touchpads that have none of their own (see
 * touchpad-swipes.py): up for the overview and the apps, down to go back, sideways
 * for the next app or workspace. GNOME's own gestures do all of it, as if the swipe
 * came from the touchpad; on other touchpads they work by themselves and this does nothing.
 */
export class TouchpadSwipes {
    constructor(settings, extensionDir, getAppSwipes) {
        this._getAppSwipes = getAppSwipes;
        this._settings = settings;
        this._script = extensionDir.resolve_relative_path('pointer/touchpad-swipes.py').get_path();
    }

    enable() {
        this._settingsIds = this._settings.connectKeys(['touchpad-swipes'], () => this._sync());
        this._sync();
    }

    disable() {
        this._settings.disconnectIds(this._settingsIds);
        this._stop();
    }

    _sync() {
        this._stop();
        if (!this._settings.get('touchpad-swipes'))
            return;
        try {
            this._process = Gio.Subprocess.new(['python3', this._script],
                Gio.SubprocessFlags.STDOUT_PIPE);
        } catch (e) {
            console.warn(`[Fusion Panel] No three-finger swipes: ${e.message}`);
            return;
        }
        this._cancellable = new Gio.Cancellable();
        this._read(new Gio.DataInputStream({ base_stream: this._process.get_stdout_pipe() }),
            this._cancellable);
    }

    _stop() {
        this._cancellable?.cancel();
        this._cancellable = null;
        this._process?.force_exit();
        this._process = null;
    }

    _read(stream, cancellable) {
        stream.read_line_async(GLib.PRIORITY_DEFAULT, cancellable, (source, result) => {
            let line = null;
            try {
                [line] = stream.read_line_finish_utf8(result);
            } catch (e) {
                // Stopped
            }
            if (line === null)
                return;
            let [step, dx = 0, dy = 0] = line.split(' ');
            this._swipe(step, Number(dx), Number(dy));
            this._read(stream, cancellable);
        });
    }

    _swipe(step, dx, dy) {
        let { BEGIN, UPDATE, END } = Clutter.TouchpadGesturePhase;
        let phase = { begin: BEGIN, move: UPDATE, end: END }[step];
        let event = {
            type: () => Clutter.EventType.TOUCHPAD_SWIPE,
            get_gesture_phase: () => phase,
            get_touchpad_gesture_finger_count: () => FINGERS,
            get_time: () => Math.floor(GLib.get_monotonic_time() / 1000) >>> 0,
            get_coords: () => global.get_pointer(),
            get_gesture_motion_delta_unaccelerated: () => [dx, dy],
        };
        let controls = Main.overview._overview?.controls;
        // Until it was open once, GNOME takes the overview for open: the first swipe
        // would go on to the apps
        if (step === 'begin' && !Main.overview.visible && controls?._stateAdjustment)
            controls._stateAdjustment.value = 0;
        // The first one to take it has it, as with an event from the touchpad
        [Main.overview, this._getAppSwipes(), Main.wm._workspaceAnimation, controls?._workspacesDisplay, controls?._appDisplay]
            .map(owner => owner?._swipeTracker?._touchpadGesture)
            .some(gesture => gesture?._handleEvent(global.stage, event) === Clutter.EVENT_STOP);
    }
}
