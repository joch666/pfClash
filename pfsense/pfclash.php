<?php
require_once("guiconfig.inc");
require_once("/usr/local/pkg/pfclash.inc");
$user = getUserEntry($_SESSION['Username'])['item'] ?? [];
if ((!isAdminUID($_SESSION['Username']) && !userHasPrivilege($user, 'page-all'))
        || userHasPrivilege($user, 'user-config-readonly')) {
    http_response_code(403);
    exit("pfSense administrator access required / 需要 pfSense 管理权限");
}

header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: no-referrer');
if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    header('Content-Type: application/json; charset=utf-8');
    $zh = ($_POST['language'] ?? '') === 'zh-CN';
    $payload = $_POST['payload'] ?? null;
    if (!is_string($payload) || strlen($payload) > 2097152 || empty($_POST['__csrf_magic'])) {
        http_response_code(400);
        exit(json_encode(['ok' => false, 'error' => $zh ? '请求无效或超过 2 MiB' : 'Invalid request or payload exceeds 2 MiB']));
    }
    if ((json_decode($payload, true)['action'] ?? '') === 'clients') {
        exit(json_encode(['ok' => true, 'data' => pfclash_clients()], JSON_HEX_TAG | JSON_INVALID_UTF8_SUBSTITUTE));
    }
    // guiconfig.inc validates CSRF before dispatch. No shell or free-form API forwarding.
    $p = proc_open(['/usr/local/libexec/pfclash/pfclash', 'request', pfclash_interfaces(), $zh ? 'zh-CN' : 'en'],
        [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['file', '/dev/null', 'a']], $pipes);
    if (!is_resource($p)) {
        http_response_code(503);
        exit(json_encode(['ok' => false, 'error' => $zh ? '无法启动管理程序' : 'Could not start the manager']));
    }
    $sent = 0;
    while ($sent < strlen($payload)) {
        $n = fwrite($pipes[0], substr($payload, $sent));
        if (!$n) break;
        $sent += $n;
    }
    fclose($pipes[0]);
    // One JSON message per request, independent of the lifetime of the supervisor.
    $output = fgets($pipes[1]);
    fclose($pipes[1]);
    proc_close($p);
    // Keep HTML and form tags in YAML/log output away from csrf-magic's HTML rewriter.
    echo $output ? str_replace('<', '\u003c', $output) :
        json_encode(['ok' => false, 'error' => $zh ? '管理程序没有返回数据' : 'The manager returned no data']);
    exit;
}
if ($_SERVER['REQUEST_METHOD'] !== 'GET') {
    http_response_code(405);
    exit;
}
header('Content-Type: text/html; charset=utf-8');
readfile('/usr/local/share/pfSense-pkg-Clash/index.html');
