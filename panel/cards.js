import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const LIGHT = 'fusion-cards-light';

/**
 * Turns the background of a GNOME menu into separate cards: `className` makes the
 * menu itself see-through, and `apply` gets the style that gives a card the colour
 * menus have, again whenever the theme changes (e.g. light/dark), and the colour itself.
 * Returns a function that puts the menu back.
 */
export function useCards(menu, className, apply) {
    // Never shown: only there to ask the theme
    let sample = new St.Widget({ style_class: 'popup-menu-content', visible: false });
    Main.layoutManager.uiGroup.add_child(sample);
    let update = () => {
        let { red, green, blue } = sample.get_theme_node().get_background_color();
        let isLight = red + green + blue > 3 * 127;
        if (isLight)
            menu.actor.add_style_class_name(LIGHT);
        else
            menu.actor.remove_style_class_name(LIGHT);
        apply(`background-color: rgb(${red}, ${green}, ${blue});`,
            { rgb: `${red}, ${green}, ${blue}`, isLight });
    };
    let context = St.ThemeContext.get_for_stage(global.stage);
    let id = context.connect('changed', update);
    menu.actor.add_style_class_name(className);
    update();
    return () => {
        context.disconnect(id);
        sample.destroy();
        menu.actor.remove_style_class_name(className);
        menu.actor.remove_style_class_name(LIGHT);
    };
}
