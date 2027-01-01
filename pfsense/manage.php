<?php
require_once("config.inc");
require_once("functions.inc");
require_once("pkg-utils.inc");
require_once("/usr/local/pkg/pfclash.inc");
$pkg_interface = 'console';
ob_start();
$action = $argv[1] ?? '';
if ($action === 'register') {
    define('PFCLASH_INSTALLING', true);
    if (!install_package_xml('Clash')) {
        exit(1);
    }
} elseif ($action === 'unregister') {
    if (get_package_id('Clash') !== -1) {
        delete_package_xml('Clash');
    }
} elseif (in_array($action, ['start', 'restart', 'boot'], true)) {
    $lan = pfclash_interfaces();
    $args = ['/usr/local/libexec/pfclash/pfclash', $action, $lan];
    $proc = proc_open($args, [0 => ['file', '/dev/null', 'r'], 1 => STDOUT, 2 => STDERR], $pipes);
    exit(is_resource($proc) ? proc_close($proc) : 1);
} else {
    exit(2);
}
