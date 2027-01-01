<?php
function pfclash_filter_rules($type) {
    return $type === 'nat' ? "rdr-anchor \"pfclash\"\n" : '';
}

function pfclash_sync() {
    if (!defined('PFCLASH_INSTALLING')) {
        mwexec_bg('/usr/local/etc/rc.d/pfclash.sh boot');
    }
}

// Pass logical assignments and their OS device names to Rust independently of form data.
function pfclash_interfaces() {
    $configured = function_exists('config_get_path') ? config_get_path('interfaces', []) : ['lan' => []];
    $map = [];
    $wan = get_real_interface('wan');
    $lan = get_real_interface('lan');
    foreach ($configured as $key => $cfg) {
        if (!preg_match('/^(wan|lan|opt[0-9]+)$/D', $key) || !config_path_enabled("interfaces/$key")) continue;
        $device = get_real_interface($key);
        if (!$device || str_starts_with($device, 'lo') ||
            !preg_match('/^[A-Za-z][A-Za-z0-9_.-]{0,14}$/D', $device)) continue;
        if ($key === 'wan' || $device === $wan) {
            if ($key === 'wan' && $device !== $lan) $map[] = "out:wan=$device";
            continue;
        }
        // An OPT assignment can be a VPN exit without a gateway defined in pfSense.
        if ($key !== 'lan' && $device !== $lan) $map[] = "out:$key=$device";
        if (!empty($cfg['gateway']) || !empty($cfg['gatewayv6'])) continue;
        if (isset($cfg['ipaddr']) && !filter_var($cfg['ipaddr'], FILTER_VALIDATE_IP, FILTER_FLAG_IPV4)) continue;
        $map[] = "$key=$device";
    }
    return implode(';', $map);
}

function pfclash_clients() {
    if (file_exists('/etc/inc/services_dhcp.inc')) require_once('/etc/inc/services_dhcp.inc');
    $clients = [];
    if (function_exists('system_get_dhcpleases')) {
        $leases = system_get_dhcpleases();
        foreach (($leases['lease'] ?? []) as $lease) {
            $ip = $lease['ip'] ?? '';
            if (!filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4)) continue;
            if (!in_array($lease['act'] ?? '', [gettext('active'), gettext('static')], true)) continue;
            $clients[$ip] = ['ip' => $ip, 'mac' => $lease['mac'] ?? '', 'name' => $lease['hostname'] ?? '',
                'interface' => $lease['if'] ?? '', 'static' => $lease['act'] === gettext('static')];
        }
    }
    if (function_exists('config_get_path')) {
        foreach (config_get_path('dhcpd', []) as $key => $cfg) {
            foreach (($cfg['staticmap'] ?? []) as $entry) {
                $ip = $entry['ipaddr'] ?? '';
                if (!filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4)) continue;
                $clients[$ip] = ['ip' => $ip, 'mac' => $entry['mac'] ?? '', 'name' => $entry['hostname'] ?? '',
                    'interface' => $key, 'static' => true];
            }
        }
    }
    return array_values($clients);
}
