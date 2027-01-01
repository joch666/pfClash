<?php
function pfclash_filter_rules($type) {
    return $type === 'nat' ? "rdr-anchor \"pfclash\"\n" : '';
}

function pfclash_sync() {
    if (!defined('PFCLASH_INSTALLING')) {
        mwexec_bg('/usr/local/etc/rc.d/pfclash.sh boot');
    }
}

function pfclash_lan() {
    // Only pfSense's logical LAN may be intercepted. Never take this from POST data.
    if (!config_path_enabled('interfaces/lan')) {
        return '';
    }
    $if = get_real_interface('lan');
    if (!$if || $if === get_real_interface('wan') || str_starts_with($if, 'lo')) {
        return '';
    }
    return $if;
}
