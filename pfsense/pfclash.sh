#!/bin/sh
dir=/usr/local/libexec/pfclash
case "$1" in
    start|boot|restart)
        exec /usr/local/bin/php -f "$dir/manage.php" -- "$1" ;;
    stop|status)
        exec "$dir/pfclash" "$1" ;;
    *)
        echo "Usage: $0 {start|stop|restart|boot|status}" >&2
        exit 2 ;;
esac
