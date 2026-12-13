import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as AppFavorites from 'resource:///org/gnome/shell/ui/appFavorites.js';
import { themeClass } from '../utils/theme.js';

// Open menus, so auto-hide can keep the panel visible while one is up
const _openMenus = new Set();

export function isAnyMenuOpen() {
    return _openMenus.size > 0;
}

// Themed popup menu anchored to a dock or bar item; subclasses fill it in
// _buildMenu() each time it opens
export class FusionMenu {
    constructor(sourceActor, side = 'BOTTOM') {
        this._source = sourceActor;

        // Arrow points at the icon: menu opens away from the screen edge
        let arrowSide = side === 'TOP' ? St.Side.TOP : St.Side.BOTTOM;
        this.menu = new PopupMenu.PopupMenu(sourceActor, 0.5, arrowSide);
        this.menu.actor.add_style_class_name('fusion-context-menu');
        this.menu.actor.hide();
        Main.uiGroup.add_child(this.menu.actor);

        this._manager = new PopupMenu.PopupMenuManager(sourceActor);
        this._manager.addMenu(this.menu);

        this._openStateId = this.menu.connect('open-state-changed', (menu, open) => {
            if (open) {
                _openMenus.add(this);
                sourceActor.add_style_pseudo_class('active');
            } else {
                _openMenus.delete(this);
                sourceActor.remove_style_pseudo_class('active');
            }
        });
    }

    popup() {
        this.menu.removeAll();
        this._buildMenu();

        ['fusion-theme-dark', 'fusion-theme-light', 'fusion-theme-graphite']
            .forEach(c => this.menu.actor.remove_style_class_name(c));
        this.menu.actor.add_style_class_name(themeClass());

        this.menu.open();
    }

    _buildMenu() {}

    close() {
        this.menu?.close();
    }

    destroy() {
        if (!this.menu)
            return;

        _openMenus.delete(this);
        this.menu.disconnect(this._openStateId);
        this._manager.removeMenu(this.menu);
        this.menu.destroy();
        this.menu = null;
        this._manager = null;
    }
}

export class AppContextMenu extends FusionMenu {
    constructor(sourceActor, app, settings, side = 'BOTTOM') {
        super(sourceActor, side);
        this._app = app;
        this._settings = settings;
    }

    _buildMenu() {
        let app = this._app;
        let appInfo = app.get_app_info();
        let favorites = AppFavorites.getAppFavorites();
        let isFavorite = favorites.isFavorite(app.get_id());
        let windows = app.get_windows().filter(w => !w.skip_taskbar);
        let isRunning = windows.length > 0;

        // ---- Open windows ----
        if (windows.length > 1) {
            let section = new PopupMenu.PopupMenuSection();
            windows.forEach(win => {
                let item = new PopupMenu.PopupMenuItem(win.get_title() || app.get_name());
                item.add_style_class_name('fusion-context-window');
                if (win.has_focus())
                    item.setOrnament(PopupMenu.Ornament.DOT);
                item.connect('activate', () => Main.activateWindow(win));
                section.addMenuItem(item);
            });
            this.menu.addMenuItem(section);
            this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        }

        // ---- New Window ----
        this.menu.addAction('New Window', () => app.open_new_window(-1));

        // ---- App Actions (desktop file actions) ----
        // Skip the app's own "new window" action, we already offer one
        let actions = (appInfo?.list_actions() ?? []).filter(action =>
            action !== 'new-window' &&
            appInfo.get_action_name(action)?.toLowerCase() !== 'new window');
        if (actions.length > 0) {
            this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
            actions.forEach(action => {
                this.menu.addAction(appInfo.get_action_name(action), () => {
                    app.launch_action(action, global.get_current_time(), -1);
                });
            });
        }

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        // ---- Keep in Dock ----
        if (isFavorite) {
            this.menu.addAction('Remove from Dock', () => favorites.removeFavorite(app.get_id()));
        } else {
            this.menu.addAction('Keep in Dock', () => favorites.addFavorite(app.get_id()));
        }

        // ---- Window Management ----
        if (isRunning) {
            if (windows.length > 1) {
                this.menu.addAction(`Show All Windows (${windows.length})`, () => {
                    windows.forEach(win => Main.activateWindow(win));
                });
            }

            this.menu.addAction('Hide', () => windows.forEach(win => win.minimize()));

            let nWorkspaces = global.workspace_manager.get_n_workspaces();
            if (nWorkspaces > 1) {
                let moveMenu = new PopupMenu.PopupSubMenuMenuItem('Move to Workspace');
                for (let i = 0; i < nWorkspaces; i++) {
                    let wsIndex = i;
                    moveMenu.menu.addAction(`Workspace ${i + 1}`, () => {
                        windows.forEach(win => win.change_workspace_by_index(wsIndex, false));
                    });
                }
                this.menu.addMenuItem(moveMenu);
            }

            this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

            let quitItem = this.menu.addAction('Quit', () => app.request_quit());
            quitItem.add_style_class_name('fusion-context-quit');
        }
    }
}
