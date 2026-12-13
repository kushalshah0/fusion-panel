import Clutter from 'gi://Clutter';
import St from 'gi://St';

export const AnimationType = {
    NONE: 'NONE',
    SLIDE: 'SLIDE',
    FADE: 'FADE',
    SCALE: 'SCALE',
};

export class Animator {
    constructor(settings) {
        this._settings = settings;
    }

    // ---- Helpers ----

    // Store the actor's resting Y once, so rapid show/hide doesn't drift
    _ensureBaseGeometry(actor) {
        if (actor._fusionPanelBaseY === undefined)
            actor._fusionPanelBaseY = actor.y;
    }

    // Always cancel in-flight transitions before starting a new one
    _stopTransitions(actor) {
        actor.remove_all_transitions();
    }

    // ---- Public API ----

    animateShow(actor, panelPosition, callback) {
        let type = this._settings.get('animation-type');
        let duration = this._settings.get('animation-duration');

        switch (type) {
            case AnimationType.SLIDE:
                this._slideIn(actor, panelPosition, duration, callback);
                break;
            case AnimationType.FADE:
                this._fadeIn(actor, duration, callback);
                break;
            case AnimationType.SCALE:
                this._scaleIn(actor, duration, callback);
                break;
            case AnimationType.NONE:
            default:
                actor.show();
                actor.opacity = 255;
                if (callback) callback();
                break;
        }
    }

    animateHide(actor, panelPosition, callback) {
        let type = this._settings.get('animation-type');
        let duration = this._settings.get('animation-duration');

        switch (type) {
            case AnimationType.SLIDE:
                this._slideOut(actor, panelPosition, duration, callback);
                break;
            case AnimationType.FADE:
                this._fadeOut(actor, duration, callback);
                break;
            case AnimationType.SCALE:
                this._scaleOut(actor, duration, callback);
                break;
            case AnimationType.NONE:
            default:
                actor.hide();
                if (callback) callback();
                break;
        }
    }

    animateBounce(actor) {
        let origY = actor.translation_y;

        actor.ease({
            translation_y: origY - 12,
            duration: 150,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            onComplete: () => {
                actor.ease({
                    translation_y: origY + 4,
                    duration: 100,
                    mode: Clutter.AnimationMode.EASE_IN_QUAD,
                    onComplete: () => {
                        actor.ease({
                            translation_y: origY - 6,
                            duration: 100,
                            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                            onComplete: () => {
                                actor.ease({
                                    translation_y: origY,
                                    duration: 80,
                                    mode: Clutter.AnimationMode.EASE_IN_OUT_QUAD,
                                });
                            },
                        });
                    },
                });
            },
        });
    }

    // One macOS-style launch hop: up, then back down. Calls onDone when landed.
    bounceOnce(actor, height, onDone) {
        actor.remove_transition('translation-y');
        actor.ease({
            translation_y: -height,
            duration: 300,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            onComplete: () => {
                actor.ease({
                    translation_y: 0,
                    duration: 300,
                    mode: Clutter.AnimationMode.EASE_IN_QUAD,
                    onComplete: () => onDone?.(),
                });
            },
        });
    }

    // Grow a new taskbar icon in from nothing
    animateItemIn(actor) {
        if (!St.Settings.get().enable_animations)
            return;

        let [, natWidth] = actor.get_preferred_width(-1);
        actor.remove_all_transitions();
        actor.clip_to_allocation = true;
        actor.width = 0;
        actor.opacity = 0;
        actor.ease({
            width: natWidth,
            opacity: 255,
            duration: 260,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            onStopped: () => {
                actor.width = -1;
                actor.clip_to_allocation = false;
            },
        });
    }

    // Shrink a removed taskbar icon away, then destroy it
    animateItemOut(actor, onDone) {
        if (!St.Settings.get().enable_animations || !actor.mapped) {
            onDone();
            return;
        }

        actor.remove_all_transitions();
        actor.reactive = false;
        actor.clip_to_allocation = true;
        actor.width = actor.width;
        actor.ease({
            width: 0,
            opacity: 0,
            duration: 220,
            mode: Clutter.AnimationMode.EASE_IN_QUAD,
            onStopped: () => onDone(),
        });
    }

    animatePulse(actor) {
        actor.ease({
            scale_x: 1.3,
            scale_y: 1.3,
            duration: 200,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            onComplete: () => {
                actor.ease({
                    scale_x: 1.0,
                    scale_y: 1.0,
                    duration: 200,
                    mode: Clutter.AnimationMode.EASE_IN_QUAD,
                });
            },
        });
    }

    animatePreviewShow(actor, fromTop = false) {
        actor.remove_all_transitions();
        actor.opacity = 0;
        actor.scale_x = 0.94;
        actor.scale_y = 0.94;
        actor.translation_y = fromTop ? -6 : 6;
        actor.show();

        actor.ease({
            opacity: 255,
            scale_x: 1.0,
            scale_y: 1.0,
            translation_y: 0,
            duration: 180,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        });
    }

    animatePreviewHide(actor, callback) {
        actor.remove_all_transitions();
        actor.ease({
            opacity: 0,
            scale_x: 0.96,
            scale_y: 0.96,
            duration: 120,
            mode: Clutter.AnimationMode.EASE_IN_QUAD,
            onStopped: () => {
                if (callback) callback();
            },
        });
    }

    // ---- Private animation methods ----

    _slideIn(actor, position, duration, callback) {
        this._ensureBaseGeometry(actor);
        this._stopTransitions(actor);

        let targetY = actor._fusionPanelBaseY;

        // Position off-screen before showing
        actor.y = position === 'BOTTOM'
            ? targetY + actor.height
            : targetY - actor.height;

        actor.show();

        actor.ease({
            y: targetY,
            duration: duration,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            onComplete: () => { if (callback) callback(); },
        });
    }

    _slideOut(actor, position, duration, callback) {
        this._ensureBaseGeometry(actor);
        this._stopTransitions(actor);

        let baseY = actor._fusionPanelBaseY;
        let targetY = position === 'BOTTOM'
            ? baseY + actor.height
            : baseY - actor.height;

        actor.ease({
            y: targetY,
            duration: duration,
            mode: Clutter.AnimationMode.EASE_IN_QUAD,
            onComplete: () => {
                actor.hide();
                // Reset Y so next slideIn starts from the right place
                actor.y = baseY;
                if (callback) callback();
            },
        });
    }

    _fadeIn(actor, duration, callback) {
        this._stopTransitions(actor);
        actor.opacity = 0;
        actor.show();

        actor.ease({
            opacity: 255,
            duration: duration,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            onComplete: () => { if (callback) callback(); },
        });
    }

    _fadeOut(actor, duration, callback) {
        this._stopTransitions(actor);

        actor.ease({
            opacity: 0,
            duration: duration,
            mode: Clutter.AnimationMode.EASE_IN_QUAD,
            onComplete: () => {
                actor.hide();
                if (callback) callback();
            },
        });
    }

    _scaleIn(actor, duration, callback) {
        this._stopTransitions(actor);
        actor.scale_x = 0.8;
        actor.scale_y = 0.8;
        actor.opacity = 0;
        actor.show();

        actor.ease({
            scale_x: 1.0,
            scale_y: 1.0,
            opacity: 255,
            duration: duration,
            mode: Clutter.AnimationMode.EASE_OUT_BACK,
            onComplete: () => { if (callback) callback(); },
        });
    }

    _scaleOut(actor, duration, callback) {
        this._stopTransitions(actor);

        actor.ease({
            scale_x: 0.8,
            scale_y: 0.8,
            opacity: 0,
            duration: duration,
            mode: Clutter.AnimationMode.EASE_IN_QUAD,
            onComplete: () => {
                actor.hide();
                if (callback) callback();
            },
        });
    }

    destroy() {
        this._settings = null;
    }
}