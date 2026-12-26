#!/bin/sh
# Lets the user at the screen read the touchpad (not the keyboard), for
# three-finger swipes on touchpads without gestures of their own. Needs root;
# the settings of Fusion Panel run it when asked to. To undo it:
#   sudo rm /etc/udev/rules.d/70-fusion-panel-touchpad.rules && sudo reboot
set -e
cat > /etc/udev/rules.d/70-fusion-panel-touchpad.rules <<'RULE'
SUBSYSTEM=="input", KERNEL=="event*", ENV{ID_INPUT_TOUCHPAD}=="1", TAG+="uaccess"
RULE
udevadm control --reload
udevadm trigger --settle --action=change --subsystem-match=input --property-match=ID_INPUT_TOUCHPAD=1
