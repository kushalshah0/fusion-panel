import Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import * as PointerWatcher from 'resource:///org/gnome/shell/ui/pointerWatcher.js';
import { OverlayPointer } from './overlayPointer.js';
import { ShakeDetector } from './shakeDetector.js';

const POLL_MS = 16;

// X11: a helper enlarges the real pointer, which never trails the mouse
class HardwarePointer {
    constructor(cursors, color, pointerSize) {
        let script = cursors.get_parent().resolve_relative_path('pointer/big-pointer.py').get_path();
        this._process = Gio.Subprocess.new(
            ['python3', script, cursors.get_child(`shake-${color}`).get_path(), `${pointerSize}`],
            Gio.SubprocessFlags.STDIN_PIPE);
    }

    shake() {
        try {
            this._process.get_stdin_pipe().write_all('\n', null);
        } catch (e) {
            // The helper is gone: no effect, nothing else depends on it
        }
    }

    // Letting go of the pointer is automatic when the helper ends
    destroy() {
        this._process.force_exit();
    }
}

/** Shaking the mouse grows the pointer until the shaking stops, like macOS. */
export class ShakeToFind {
    constructor(cursors, color, pointerSize) {
        this._pointer = Meta.is_wayland_compositor()
            ? new OverlayPointer(cursors.get_child(`arrow-${color}.png`), pointerSize)
            : new HardwarePointer(cursors, color, pointerSize);

        let detector = new ShakeDetector();
        this._watch = PointerWatcher.getPointerWatcher().addWatch(POLL_MS, (x, y) => {
            detector.add(x, y);
            if (detector.isShake()) {
                detector.clear();
                this._pointer.shake();
            }
        });
    }

    destroy() {
        this._watch.remove();
        this._pointer.destroy();
    }
}
