#!/bin/sh
# Run on the handheld from the extracted build bundle.
set -eu

[ "$(id -u)" -eq 0 ] && [ "$(uname -m)" = aarch64 ] && [ -d /opt/muos ] || {
    echo "Run this installer as root on ARM64 muOS" >&2
    exit 1
}
cd "$(dirname "$0")"
bundle=$PWD
runtime=/opt/opencloud-browser
app_dir=${1:-/mnt/mmc/MUOS/application/OpenCloud Browser}
[ ! -L "$runtime" ] || { echo "Unexpected runtime symlink" >&2; exit 1; }
command -v flock >/dev/null
command -v chvt >/dev/null
if [ ! -x "$runtime/usr/bin/firefox-esr" ]; then
    # Build on the ext4 system partition, which supports Debian's symlinks.
    stage=$(mktemp -d /opt/opencloud-browser-install.XXXXXX)
    setup_proc= setup_dev=
    cleanup_stage() {
        [ -z "$setup_dev" ] || umount "$stage/dev" || return 1
        [ -z "$setup_proc" ] || umount "$stage/proc" || return 1
        rm -rf "$stage"
    }
    trap cleanup_stage EXIT
    gzip -dc "$bundle/debian-arm64.tar.gz" | tar -xf - -C "$stage"
    cp -L /etc/resolv.conf "$stage/etc/resolv.conf"
    mount -t proc -o nosuid,nodev,noexec proc "$stage/proc"
    setup_proc=1
    mount --bind /dev "$stage/dev"
    setup_dev=1
    chroot "$stage" /usr/bin/env DEBIAN_FRONTEND=noninteractive apt-get -qq update
    chroot "$stage" /usr/bin/env DEBIAN_FRONTEND=noninteractive apt-get -y --no-install-recommends install \
        firefox-esr libavcodec59 libavformat59 fonts-liberation ca-certificates \
        xauth xserver-xorg-video-fbdev xserver-xorg-input-evdev matchbox-window-manager pipewire-pulse
    chroot "$stage" apt-get clean
    umount "$stage/dev"
    setup_dev=
    umount "$stage/proc"
    setup_proc=
    [ ! -e "$runtime" ] || { echo "$runtime already exists" >&2; exit 1; }
    mv "$stage" "$runtime"
    trap - EXIT
fi

if ! chroot "$runtime" id opencloud >/dev/null 2>&1; then
    chroot "$runtime" useradd --create-home --shell /usr/sbin/nologin opencloud
fi
chroot "$runtime" install -d -m 700 -o opencloud -g opencloud /home/opencloud/profile
install -m 755 "$bundle/opencloud-gamepad" "$runtime/opencloud-gamepad"
install -m 644 "$bundle/opencloud.conf" "$runtime/etc/X11/opencloud.conf"
install -m 644 "$bundle/firefox-user.js" "$runtime/home/opencloud/profile/user.js"
mkdir -p "$app_dir"
install -m 755 "$bundle/launch.sh" "$app_dir/mux_launch.sh"
printf 'Installed %s\n' "$app_dir"
