import St from 'gi://St';
import Clutter from 'gi://Clutter';
import Shell from 'gi://Shell';
import GObject from 'gi://GObject';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Background from 'resource:///org/gnome/shell/ui/background.js';
import { RoundedCornersEffect } from './roundedCorners.js';
import { WholeRedraw } from './wholeRedraw.js';
import { currentTheme, onThemeChanged, themeTint } from '../utils/theme.js';

// The static glass holds a monitor-sized wallpaper clone. Its size must not leak
// into the preferred size of content-sized parents (the dock), or the dock would
// grow to the whole screen and every clone move would trigger another relayout.
const NoSizeLayout = GObject.registerClass(
class NoSizeLayout extends Clutter.FixedLayout {
    vfunc_get_preferred_width() {
        return [0, 0];
    }

    vfunc_get_preferred_height() {
        return [0, 0];
    }
});

const BLUR_KEYS = ['blur-enabled', 'blur-mode', 'blur-sigma', 'blur-brightness'];

// GNOME 46 renamed the blur "sigma" property to "radius"
let _radiusProp = null;
function blurRadiusProp() {
    if (_radiusProp === null) {
        try {
            new Shell.BlurEffect({ radius: 1 });
            _radiusProp = 'radius';
        } catch (e) {
            _radiusProp = 'sigma';
        }
    }
    return _radiusProp;
}

export function createBlurEffect(mode, radius, brightness) {
    return new Shell.BlurEffect({
        mode,
        brightness,
        [blurRadiusProp()]: radius,
    });
}

/**
 * A frosted-glass surface.
 *
 *   actor (BinLayout)
 *   ├── glass    live background blur, or a blurred wallpaper clone masked to rounded corners
 *   ├── surface  tint, hairline border and shadow (styled by CSS)
 *   └── content  whatever the owner puts in it
 *
 * LIVE mode blurs everything behind the actor (windows included) on the GPU.
 * STATIC mode only blurs the wallpaper, but is cheaper and keeps exact rounded corners.
 */
export class GlassSurface {
    constructor(settings, { monitorIndex, styleClass = '', radius = 0, softness = 1 }) {
        this._settings = settings;
        this._monitorIndex = monitorIndex;
        this._radius = radius;
        this._softness = softness; // times the blur of the bars
        this._surfaceStyle = '';
        this._glass = null;
        this._trackedActor = null;
        this._trackIds = [];

        this.actor = new St.Widget({
            style_class: `fusion-glass ${styleClass}`.trim(),
            layout_manager: new Clutter.BinLayout(),
        });

        // Brightness is applied by this rounded layer rather than by the blur, so the
        // square corners of live blur (which can't be clipped round) stay invisible
        this._dim = new St.Widget({
            style_class: 'fusion-glass-dim',
            x_expand: true,
            y_expand: true,
        });
        this.actor.add_child(this._dim);

        // Faded in to make the glass more solid (see setSolid)
        this._solid = new St.Widget({ x_expand: true, y_expand: true, opacity: 0 });
        this.actor.add_child(this._solid);

        this._surface = new St.Widget({
            style_class: 'fusion-surface',
            x_expand: true,
            y_expand: true,
        });
        this.actor.add_child(this._surface);

        this._allocationId = this.actor.connect('notify::allocation', () => this._syncClone());
        this._settingsIds = [
            ...this._settings.connectKeys(BLUR_KEYS, () => {
                this._buildGlass();
                this._applySurfaceStyle();
            }),
            ...this._settings.connectKeys(['glass-opacity'], () => this._applySurfaceStyle()),
        ];
        this._stopThemeTracking = onThemeChanged(() => this._applySurfaceStyle());

        this._buildGlass();
        this._applySurfaceStyle();
    }

    setContent(child) {
        this.actor.add_child(child);
    }

    setRadius(radius) {
        this._radius = radius;
        this._mask?.setRadius(radius);
        this._applySurfaceStyle();
    }

    setSurfaceStyle(css) {
        this._surfaceStyle = css;
        this._applySurfaceStyle();
    }

    // Something on the glass is changing (only live blur minds)
    followChange() {
        this._wholeRedraw?.follow();
    }

    // Live blur doesn't fade along with the opacity of what it is on
    setLiveBlur(on) {
        if (this.mode === 'LIVE')
            this._glass?.get_effect('fusion-blur')?.set_enabled(on);
    }

    // Hovering, clicking and dragging on an actor change something on the glass. It hears
    // of the pointer going from one child to the next only by its motion
    followInput(actor) {
        let last = null;
        actor.connectObject('captured-event', (a, event) => {
            let isMotion = event.type() === Clutter.EventType.MOTION;
            let target = isMotion ? global.stage.get_event_actor(event) : null;
            if (!isMotion || target !== last || event.get_state() & Clutter.ModifierType.BUTTON1_MASK)
                this.followChange();
            last = target;
            return Clutter.EVENT_PROPAGATE;
        }, this);
        this._inputActor = actor;
    }

    // More solid glass while a window is next to the bar
    setSolid(solid) {
        this._solid.ease({
            opacity: solid ? 255 : 0,
            duration: 300,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        });
    }

    // The static clone has to follow the on-screen position of the top-level chrome actor
    trackActor(actor) {
        this._untrack();
        this._trackedActor = actor;
        this._trackIds = ['notify::allocation', 'notify::x', 'notify::y', 'notify::translation-y']
            .map(sig => actor.connect(sig, () => this._syncClone()));
        this._syncClone();
    }

    get mode() {
        if (!this._settings.get('blur-enabled'))
            return 'NONE';
        return this._settings.get('blur-mode') === 'STATIC' ? 'STATIC' : 'LIVE';
    }

    // Tint = theme colour at the user's glass opacity (an explicit colour wins).
    // Without blur the tint gets more opaque so text stays readable.
    _tintStyle() {
        if (this._surfaceStyle)
            return this._surfaceStyle;

        let theme = currentTheme();
        let [r, g, b] = themeTint(theme);
        let alpha = this._settings.get('glass-opacity');
        if (theme === 'light')
            alpha = Math.min(alpha + 0.2, 1);
        if (this.mode === 'NONE')
            alpha = Math.max(alpha, 0.85);

        return `background-color: rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)});`;
    }

    _applySurfaceStyle() {
        this._surface.set_style(`border-radius: ${this._radius}px; ${this._tintStyle()}`);
        this._solid.set_style(`border-radius: ${this._radius}px; ` +
            `background-color: rgba(${themeTint(currentTheme()).join(', ')}, 0.65);`);

        let dim = this.mode === 'NONE' ? 0 : 1 - this._settings.get('blur-brightness');
        this._dim.visible = dim > 0.005;
        this._dim.set_style(
            `border-radius: ${this._radius}px; background-color: rgba(0, 0, 0, ${dim.toFixed(3)});`);
    }

    _buildGlass() {
        this._destroyGlass();

        let mode = this.mode;
        if (mode === 'NONE')
            return;

        let sigma = this._settings.get('blur-sigma') * this._softness;
        let brightness = 1.0; // see the dim layer

        if (mode === 'LIVE') {
            this._glass = new St.Widget({ x_expand: true, y_expand: true });
            // A strong blur shows at the corners it can't round: keep it off them
            if (this._softness > 1)
                this._glass.set_style(`margin: ${Math.round(this._radius * 0.2)}px;`);
            this._glass.add_effect_with_name('fusion-blur',
                createBlurEffect(Shell.BlurMode.BACKGROUND, sigma, brightness));
            this._wholeRedraw = new WholeRedraw(this._glass);
        } else {
            this._glass = new Clutter.Actor({
                x_expand: true,
                y_expand: true,
                clip_to_allocation: true,
                layout_manager: new NoSizeLayout(),
            });
            this._mask = new RoundedCornersEffect(this._radius);
            this._glass.add_effect_with_name('fusion-corners', this._mask);

            // Monitor-sized holder: the blur is computed once and cached, we only move it
            this._holder = new Clutter.Actor();
            this._holder.add_effect_with_name('fusion-blur',
                createBlurEffect(Shell.BlurMode.ACTOR, sigma, brightness));
            this._glass.add_child(this._holder);

            this._attachBackground();
        }

        this.actor.insert_child_at_index(this._glass, 0);
        this._glass.connect('notify::allocation', () => this._syncClone());
        this._syncClone();
    }

    // Our own background manager: it follows wallpaper changes and isn't torn
    // down when GNOME recreates the desktop backgrounds (startup, monitors-changed)
    _attachBackground() {
        this._bgManager = new Background.BackgroundManager({
            container: this._holder,
            monitorIndex: this._monitorIndex,
            controlPosition: false,
            vignette: false,
        });
    }

    _syncClone() {
        if (!this._holder || !this._glass || !this._trackedActor)
            return;

        let monitor = Main.layoutManager.monitors[this._monitorIndex];
        if (!monitor)
            return;

        // Position of the glass on screen = tracked actor position + allocation offsets.
        // (get_transformed_position() is stale or 0,0 before the glass is allocated.)
        let x = 0, y = 0;
        let actor = this._glass;
        while (actor && actor !== this._trackedActor) {
            let box = actor.get_allocation_box();
            x += box.x1 + actor.translation_x;
            y += box.y1 + actor.translation_y;
            actor = actor.get_parent();
        }
        if (actor !== this._trackedActor)
            return;

        // Allocation, not x/y: the dock is placed by a constraint
        let box = actor.get_allocation_box();
        x += box.x1 + actor.translation_x;
        y += box.y1 + actor.translation_y;

        if (this._holder.width !== monitor.width || this._holder.height !== monitor.height)
            this._holder.set_size(monitor.width, monitor.height);
        // Translation, not position: this runs from allocation signals, where a
        // relayout request would be dropped and leave the blur misaligned
        this._holder.translation_x = Math.round(monitor.x - x);
        this._holder.translation_y = Math.round(monitor.y - y);
    }

    _destroyGlass() {
        this._wholeRedraw?.destroy();
        this._wholeRedraw = null;
        this._bgManager?.destroy();
        this._bgManager = null;

        this._glass?.destroy();
        this._glass = null;
        this._holder = null;
        this._mask = null;
    }

    _untrack() {
        if (this._trackedActor) {
            this._trackIds.forEach(id => {
                try { this._trackedActor.disconnect(id); } catch (e) {}
            });
        }
        this._trackIds = [];
        this._trackedActor = null;
    }

    destroy() {
        this._inputActor?.disconnectObject(this);
        this._inputActor = null;
        this._settings.disconnectIds(this._settingsIds);
        this._settingsIds = null;
        this._stopThemeTracking?.();
        this._stopThemeTracking = null;
        this._untrack();
        this._destroyGlass();

        if (this.actor) {
            this.actor.disconnect(this._allocationId);
            this.actor.destroy();
            this.actor = null;
        }
    }
}
