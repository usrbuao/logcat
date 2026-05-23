import './style.css';

import {
    ConnectServer, DisconnectServer, GetServerList, DeleteServer,
    LoadLog, StartRealtime, StopRealtime,
    ClearLogs, SearchLog, FilterByLevel, ExportLogs,
    ListNamespaces, ListPods, LoadK8sLogs, StartK8sRealtime
} from '../wailsjs/go/main/App';
import { EventsOn } from '../wailsjs/runtime/runtime';

// ---- State ----
const state = {
    mode: 'k8s',
    servers: [],
    selectedServer: null,
    connectedServers: new Set(),
    currentLogs: [],
    realtimeActive: false,
    autoScrollPaused: false,
    searchResults: null,
    searchMatchIndex: 0,
    searchMatchElements: [],
    wrapEnabled: false,
    namespaces: [],
    pods: [],
};

// ---- DOM ----
const $ = (sel) => document.querySelector(sel);

const dom = {
    tabSsh: $('#tab-ssh'), tabK8s: $('#tab-k8s'),
    toolbarSsh: $('#toolbar-ssh'), toolbarK8s: $('#toolbar-k8s'),

    // SSH
    srvName: $('#srv-name'), srvIp: $('#srv-ip'), srvPort: $('#srv-port'),
    srvUser: $('#srv-user'), srvPass: $('#srv-pass'), srvKey: $('#srv-key'),
    btnConnect: $('#btn-connect'), btnDisconnect: $('#btn-disconnect'),
    logPath: $('#log-path'), logLines: $('#log-lines'),
    btnLoad: $('#btn-load'), btnRealtime: $('#btn-realtime'),

    // K8s
    k8sNamespace: $('#k8s-namespace'), btnRefreshNs: $('#btn-refresh-ns'),
    k8sLabel: $('#k8s-label'), k8sContainer: $('#k8s-container'), k8sLines: $('#k8s-lines'),
    btnK8sLoad: $('#btn-k8s-load'), btnK8sRealtime: $('#btn-k8s-realtime'),
    btnRefreshPods: $('#btn-refresh-pods'),

    // Shared
    searchInput: $('#search-input'), searchCase: $('#search-case'),
    searchNav: $('#search-nav'), searchNavText: $('#search-nav-text'),
    btnSearchPrev: $('#btn-search-prev'), btnSearchNext: $('#btn-search-next'),
    filterError: $('#filter-error'), filterWarn: $('#filter-warn'), filterInfo: $('#filter-info'),
    btnClear: $('#btn-clear'), btnStop: $('#btn-stop'), btnExport: $('#btn-export'),

    // Sidebar
    serverList: $('#server-list'), btnRefreshServers: $('#btn-refresh-servers'),
    sidebarSsh: $('#sidebar-ssh'), sidebarK8s: $('#sidebar-k8s'),
    podList: $('#pod-list'),

    // Log
    logViewer: $('#log-viewer'), logContainer: $('#log-container'),
    statusText: $('#status-text'), statusMode: $('#status-mode'),
    statusCount: $('#status-count'), btnWrap: $('#btn-wrap'),
    toast: $('#toast'),

    followIndicator: null,
};

// ---- Mode Switching ----
function switchMode(mode) {
    state.mode = mode;
    dom.tabSsh.classList.toggle('active', mode === 'ssh');
    dom.tabK8s.classList.toggle('active', mode === 'k8s');
    dom.toolbarSsh.classList.toggle('active', mode === 'ssh');
    dom.toolbarK8s.classList.toggle('active', mode === 'k8s');
    dom.sidebarSsh.classList.toggle('hidden', mode !== 'ssh');
    dom.sidebarK8s.classList.toggle('hidden', mode !== 'k8s');

    if (mode === 'k8s') {
        loadNamespaces();
        setStatus('Kubernetes mode');
    } else {
        setStatus('SSH mode');
        refreshServerList();
    }
    resetLogView();
}

function resetLogView() {
    state.currentLogs = [];
    state.searchResults = null;
    state.searchMatchElements = [];
    state.searchMatchIndex = 0;
    state.autoScrollPaused = false;
    dom.logViewer.innerHTML = `<div class="empty-state">
        <div class="empty-icon">&#9776;</div>
        <div class="empty-title">No Logs</div>
        <div class="empty-desc">${state.mode === 'k8s'
            ? 'Select a namespace, enter a label, and click Load.'
            : 'Connect to a server and enter a log path.'}</div>
    </div>`;
    dom.statusMode.textContent = '';
    dom.statusCount.textContent = '0 lines';
    dom.searchNav.classList.add('hidden');
    hideFollowIndicator();
}

// ---- K8s: Namespaces & Pods ----
async function loadNamespaces() {
    try { state.namespaces = await ListNamespaces(); }
    catch (e) { state.namespaces = []; console.error('kubectl error:', e); }
    dom.k8sNamespace.innerHTML = '<option value="">all namespaces</option>' +
        state.namespaces.map(n => `<option value="${escHtml(n)}">${escHtml(n)}</option>`).join('');
}

async function loadPods() {
    const ns = dom.k8sNamespace.value;
    const label = dom.k8sLabel.value.trim();
    if (!label && !ns) return;

    dom.btnRefreshPods.disabled = true;
    try { state.pods = await ListPods(ns, label); }
    catch (e) { state.pods = []; console.error(e); }
    renderPodList();
    dom.btnRefreshPods.disabled = false;
}

function renderPodList() {
    if (state.pods.length === 0) {
        dom.podList.innerHTML = `<div class="empty-state">
            <div class="empty-icon">&#9635;</div>
            <div class="empty-title">No Pods Found</div>
            <div class="empty-desc">Select a namespace and enter a label selector, then click Refresh.</div>
        </div>`;
        return;
    }
    dom.podList.innerHTML = state.pods.map(p => `
        <div class="pod-item" data-pod="${escHtml(p.name)}">
            <span class="pod-status ${escHtml(p.status)}"></span>
            <div class="pod-info">
                <div class="pod-name">${escHtml(p.name)}</div>
                <div class="pod-detail">${escHtml(p.namespace)} &middot; ${escHtml(p.status)} &middot; ${escHtml(p.containers.join(', '))}</div>
            </div>
        </div>
    `).join('');

    dom.podList.querySelectorAll('.pod-item').forEach(el => {
        el.onclick = () => {
            const name = el.dataset.pod;
            dom.k8sLabel.value = 'pod/' + name;
            const pod = state.pods.find(p => p.name === name);
            if (pod) dom.k8sNamespace.value = pod.namespace;
        };
    });
}

// ---- SSH: Server Management ----
async function refreshServerList() {
    try { state.servers = await GetServerList(); } catch (e) { state.servers = []; }
    renderServerList();
}

function renderServerList() {
    if (state.servers.length === 0) {
        dom.serverList.innerHTML = `<div class="empty-state">
            <div class="empty-icon">&#9881;</div>
            <div class="empty-title">No Servers</div>
            <div class="empty-desc">Enter connection details above and click Connect to add a server.</div>
        </div>`;
        return;
    }
    dom.serverList.innerHTML = state.servers.map(s => {
        const sel = state.selectedServer === s.name ? ' selected' : '';
        const conn = state.connectedServers.has(s.name) ? ' connected' : '';
        const icon = state.connectedServers.has(s.name) ? '&#9673;' : '&#9672;';
        return `
        <div class="server-item${sel}${conn}" data-server="${escHtml(s.name)}">
            <div class="srv-icon">${icon}</div>
            <div class="srv-info">
                <div class="srv-name">${escHtml(s.name)}</div>
                <div class="srv-detail">${escHtml(s.user)}@${escHtml(s.ip)}:${s.port}</div>
            </div>
            <span class="srv-status-dot"></span>
            <div class="srv-actions">
                <button class="btn-select" data-server="${escHtml(s.name)}">Select</button>
                <button class="btn-delete" data-server="${escHtml(s.name)}">Delete</button>
            </div>
        </div>`;
    }).join('');

    dom.serverList.querySelectorAll('.btn-select').forEach(b => {
        b.onclick = (e) => { e.stopPropagation(); selectServer(b.dataset.server); };
    });
    dom.serverList.querySelectorAll('.btn-delete').forEach(b => {
        b.onclick = async (e) => {
            e.stopPropagation();
            await DeleteServer(b.dataset.server);
            if (state.selectedServer === b.dataset.server) {
                state.selectedServer = null;
                dom.logPath.value = '';
            }
            refreshServerList();
        };
    });
    dom.serverList.querySelectorAll('.server-item').forEach(el => {
        el.onclick = () => selectServer(el.dataset.server);
    });
}

function selectServer(name) {
    state.selectedServer = name;
    const srv = state.servers.find(s => s.name === name);
    if (srv) {
        dom.srvName.value = srv.name;
        dom.srvIp.value = srv.ip;
        dom.srvPort.value = srv.port;
        dom.srvUser.value = srv.user;
        dom.srvPass.value = '';
        dom.srvKey.value = srv.keyFile || '';
    }
    renderServerList();
    updateStatus();
}

// ---- Connect / Disconnect ----
async function connectServer() {
    const name = dom.srvName.value.trim(), ip = dom.srvIp.value.trim();
    const port = parseInt(dom.srvPort.value) || 22;
    const user = dom.srvUser.value.trim(), pass = dom.srvPass.value;
    const keyFile = dom.srvKey.value.trim();
    if (!name || !ip || !user) { alert('Please fill in Name, IP, and User.'); return; }

    setLoading(dom.btnConnect, true, 'Connecting...');
    try {
        await ConnectServer(name, ip, port, user, pass, keyFile);
        state.connectedServers.add(name);
        dom.srvPass.value = '';
        refreshServerList(); selectServer(name);
        setStatus(`Connected to ${name}`, true);
        showToast(`Connected to ${name}`, 'success');
    } catch (e) {
        setStatus(`Error: ${e}`, false);
        showToast(`Connection failed: ${e}`, 'error');
    } finally {
        setLoading(dom.btnConnect, false, 'Connect');
    }
}

async function disconnectServer() {
    const name = dom.srvName.value.trim();
    if (!name) return;
    try { await DisconnectServer(name); } catch (e) { /* ignore */ }
    state.connectedServers.delete(name);
    setStatus('Disconnected', false); refreshServerList();
}

// ---- Helpers ----
function getLinesInput() {
    if (state.mode === 'k8s') return parseInt(dom.k8sLines.value) || 1000;
    return parseInt(dom.logLines.value) || 1000;
}

function setLoading(btn, loading, text) {
    btn.disabled = loading;
    btn.classList.toggle('btn-loading', loading);
    if (text !== undefined) btn.textContent = text;
}

function getActiveLevels() {
    return {
        ERROR: dom.filterError.checked,
        WARN: dom.filterWarn.checked,
        INFO: dom.filterInfo.checked,
    };
}

// ---- SSH Log Loading ----
async function loadLog() {
    const server = state.selectedServer || dom.srvName.value.trim();
    const path = dom.logPath.value.trim();
    const lines = getLinesInput();
    if (!server || !path) { alert('Select a server and enter a log file path.'); return; }

    setLoading(dom.btnLoad, true, 'Loading...');
    try {
        const logs = await LoadLog(server, path, lines);
        state.currentLogs = logs || [];
        state.searchResults = null;
        state.realtimeActive = false;
        state.autoScrollPaused = false;
        dom.searchNav.classList.add('hidden');
        renderLogs(state.currentLogs, false);
        setStatus(`Loaded: ${path}`);
        dom.statusMode.textContent = '';
        dom.statusCount.textContent = `${logs.length} lines`;
    } catch (e) {
        setStatus(`Error: ${e}`);
        alert(`Load failed: ${e}`);
    } finally {
        setLoading(dom.btnLoad, false, 'Load');
    }
}

async function startRealtime() {
    const server = state.selectedServer || dom.srvName.value.trim();
    const path = dom.logPath.value.trim();
    const lines = getLinesInput();
    if (!server || !path) { alert('Select a server and enter a log file path.'); return; }

    setLoading(dom.btnRealtime, true, 'Starting...');
    try {
        await StartRealtime(server, path, lines);
        state.realtimeActive = true;
        state.searchResults = null;
        state.autoScrollPaused = false;
        dom.searchNav.classList.add('hidden');
        renderLogs(state.currentLogs, true);
        dom.btnStop.classList.remove('hidden');
        dom.btnRealtime.classList.add('hidden');
        dom.statusMode.textContent = 'REALTIME';
        setStatus(`Streaming: ${path}`);
        scrollToBottom();
    } catch (e) {
        setStatus(`Error: ${e}`);
        alert(`Realtime failed: ${e}`);
    } finally {
        setLoading(dom.btnRealtime, false, 'Realtime');
    }
}

// ---- K8s Log Loading ----
async function loadK8sLogs() {
    const ns = dom.k8sNamespace.value;
    const label = dom.k8sLabel.value.trim();
    const container = dom.k8sContainer.value.trim();
    const lines = getLinesInput();
    if (!label) { alert('Enter a label selector or pod name.'); return; }

    setLoading(dom.btnK8sLoad, true, 'Loading...');
    try {
        const logs = await LoadK8sLogs(ns, label, container, lines);
        state.currentLogs = logs || [];
        state.searchResults = null;
        state.realtimeActive = false;
        state.autoScrollPaused = false;
        dom.searchNav.classList.add('hidden');
        renderLogs(state.currentLogs, false);
        setStatus(`Loaded: ${label}${ns ? ' in ' + ns : ''}`);
        dom.statusMode.textContent = '';
        dom.statusCount.textContent = `${logs.length} lines`;
    } catch (e) {
        setStatus(`Error: ${e}`);
        alert(`Load failed: ${e}`);
    } finally {
        setLoading(dom.btnK8sLoad, false, 'Load');
    }
}

async function startK8sRealtime() {
    const ns = dom.k8sNamespace.value;
    const label = dom.k8sLabel.value.trim();
    const container = dom.k8sContainer.value.trim();
    const lines = getLinesInput();
    if (!label) { alert('Enter a label selector or pod name.'); return; }

    setLoading(dom.btnK8sRealtime, true, 'Starting...');
    try {
        await StartK8sRealtime(ns, label, container, lines);
        state.realtimeActive = true;
        state.searchResults = null;
        state.autoScrollPaused = false;
        dom.searchNav.classList.add('hidden');
        renderLogs(state.currentLogs, true);
        dom.btnStop.classList.remove('hidden');
        dom.btnK8sRealtime.classList.add('hidden');
        dom.statusMode.textContent = 'REALTIME';
        setStatus(`Streaming: ${label}${ns ? ' in ' + ns : ''}`);
        scrollToBottom();
    } catch (e) {
        setStatus(`Error: ${e}`);
        alert(`Realtime failed: ${e}`);
    } finally {
        setLoading(dom.btnK8sRealtime, false, 'Realtime');
    }
}

async function stopRealtime() {
    try { await StopRealtime(); } catch (e) { /* ignore */ }
    state.realtimeActive = false;
    state.autoScrollPaused = false;
    hideFollowIndicator();
    dom.btnStop.classList.add('hidden');
    dom.btnRealtime.classList.remove('hidden');
    dom.btnK8sRealtime.classList.remove('hidden');
    dom.statusMode.textContent = '';
    setStatus('Stopped');
}

// ---- Auto-scroll ----
function scrollToBottom() {
    dom.logViewer.scrollTop = dom.logViewer.scrollHeight;
}

function showFollowIndicator() {
    dom.followIndicator.classList.remove('hidden');
}

function hideFollowIndicator() {
    dom.followIndicator.classList.add('hidden');
}

function onLogViewerScroll() {
    if (!state.realtimeActive) return;
    const threshold = 50;
    const dist = dom.logViewer.scrollHeight - dom.logViewer.scrollTop - dom.logViewer.clientHeight;
    if (dist > threshold && !state.autoScrollPaused) {
        state.autoScrollPaused = true;
        showFollowIndicator();
    }
    if (dist <= threshold && state.autoScrollPaused) {
        state.autoScrollPaused = false;
        hideFollowIndicator();
    }
}

function resumeFollow() {
    state.autoScrollPaused = false;
    hideFollowIndicator();
    scrollToBottom();
}

// ---- Search ----
function doSearch() {
    const keyword = dom.searchInput.value.trim();
    if (!keyword) {
        state.searchResults = null;
        state.searchMatchElements = [];
        dom.searchNav.classList.add('hidden');
        renderLogs(state.currentLogs, state.realtimeActive);
        return;
    }
    SearchLog(keyword, dom.searchCase.checked).then(results => {
        state.searchResults = results || [];
        state.searchMatchIndex = 0;
        renderSearchResults();
    }).catch(e => console.error(e));
}

function navigateSearch(direction) {
    const total = state.searchMatchElements.length;
    if (total === 0) return;
    state.searchMatchElements[state.searchMatchIndex]?.classList.remove('search-current');
    state.searchMatchIndex = (state.searchMatchIndex + direction + total) % total;
    const el = state.searchMatchElements[state.searchMatchIndex];
    el.classList.add('search-current');
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    updateSearchNavText();
}

function updateSearchNavText() {
    const total = state.searchMatchElements.length;
    dom.searchNavText.textContent = total > 0 ? `${state.searchMatchIndex + 1}/${total}` : '0/0';
}

function renderSearchResults() {
    dom.searchNav.classList.remove('hidden');
    state.searchMatchElements = [];

    if (!state.searchResults || state.searchResults.length === 0) {
        dom.logViewer.innerHTML = `<div class="empty-state">
            <div class="empty-icon">&#8981;</div>
            <div class="empty-title">No Matches</div>
            <div class="empty-desc">Try a different keyword or adjust case sensitivity.</div>
        </div>`;
        dom.statusCount.textContent = '0 results';
        dom.searchNavText.textContent = '0/0';
        return;
    }

    const levels = getActiveLevels();
    let html = '', lastLineNum = -1;

    for (const r of state.searchResults) {
        if (!passLevelFilter(r.content, levels)) continue;

        if (r.before && r.LineNum - 1 > lastLineNum + 1) {
            html += '<div class="context-separator">...</div>';
        }

        if (r.before) {
            const beforeLines = r.before.split('\n');
            for (let j = 0; j < beforeLines.length; j++) {
                html += buildLogLine(r.LineNum - beforeLines.length + j, beforeLines[j], '', false);
            }
        }
        html += buildLogLine(r.LineNum - 1, r.content, keywordHighlight(r.content), true);
        if (r.after) {
            const afterLines = r.after.split('\n');
            for (let j = 0; j < afterLines.length; j++) {
                html += buildLogLine(r.LineNum + j, afterLines[j], '', false);
            }
        }
        lastLineNum = r.LineNum + (r.after ? r.after.split('\n').length : 0);
    }

    dom.logViewer.innerHTML = html;

    // Collect search-match elements
    state.searchMatchElements = Array.from(dom.logViewer.querySelectorAll('.log-line.search-match'));
    updateSearchNavText();
    dom.statusCount.textContent = `Found ${state.searchResults.length} results`;

    // Highlight first match
    if (state.searchMatchElements.length > 0) {
        state.searchMatchIndex = 0;
        state.searchMatchElements[0].classList.add('search-current');
        state.searchMatchElements[0].scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
}

// ---- Log Rendering ----
function renderLogs(lines, autoScroll) {
    if (state.searchResults && !autoScroll) { renderSearchResults(); return; }

    const levels = getActiveLevels();
    let html = '';
    for (let i = 0; i < lines.length; i++) {
        if (!passLevelFilter(lines[i], levels)) continue;
        html += buildLogLine(i, lines[i], '', false);
    }

    dom.logViewer.innerHTML = html || `<div class="empty-state">
        <div class="empty-icon">&#9776;</div>
        <div class="empty-title">No Log Content</div>
        <div class="empty-desc">All lines are filtered out or the log is empty.</div>
    </div>`;

    if (autoScroll && !state.autoScrollPaused) {
        requestAnimationFrame(() => scrollToBottom());
    }
    dom.statusCount.textContent = `${lines.length} lines`;
}

function buildLogLine(lineNum, content, highlighted, isMatch) {
    const cls = getLevelClass(content) + (isMatch ? ' search-match' : '');
    const display = highlighted || highlightTimestamp(escHtml(content));
    return `<div class="log-line${cls}"><span class="line-num">${lineNum + 1}</span><span class="line-content">${display}</span></div>`;
}

function getLevelClass(line) {
    if (line.includes('ERROR') || line.includes('FATAL') || line.includes('error') || line.includes('fatal')) return ' error';
    if (line.includes('WARN') || line.includes('WARNING') || line.includes('warn') || line.includes('warning')) return ' warn';
    if (line.includes('INFO') || line.includes('info')) return ' info';
    if (line.includes('DEBUG') || line.includes('debug')) return ' debug';
    return '';
}

function passLevelFilter(line, levels) {
    const upper = line.toUpperCase();
    if (upper.includes('ERROR') || upper.includes('FATAL')) return levels.ERROR;
    if (upper.includes('WARN') || upper.includes('WARNING')) return levels.WARN;
    if (upper.includes('INFO')) return levels.INFO;
    return true;
}

function highlightTimestamp(html) {
    const tsPattern = /^(\d{4}[-\/]\d{2}[-\/]\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)/;
    const bracketPattern = /^(\[\d{4}[-\/]\d{2}[-\/]\d{2}[T ]\d{2}:\d{2}:\d{2}[^\]]*\])/;
    const shortPattern = /^(\d{2}:\d{2}:\d{2}(?:\.\d+)?)/;

    let match = html.match(tsPattern) || html.match(bracketPattern) || html.match(shortPattern);
    if (match) {
        return `<span class="timestamp">${match[1]}</span>${html.slice(match[1].length)}`;
    }
    return html;
}

function keywordHighlight(line) {
    const keyword = dom.searchInput.value.trim();
    if (!keyword) return escHtml(line);
    const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(${escaped})`, dom.searchCase.checked ? 'g' : 'gi');
    return escHtml(line).replace(re, '<span class="highlight">$1</span>');
}

function escHtml(s) {
    const d = document.createElement('div');
    d.textContent = s;
    return d.innerHTML;
}

// ---- Word Wrap ----
function toggleWrap() {
    state.wrapEnabled = !state.wrapEnabled;
    dom.logViewer.classList.toggle('wrap-lines', state.wrapEnabled);
    dom.btnWrap.classList.toggle('active', state.wrapEnabled);
}

// ---- Toast ----
function showToast(msg, type) {
    const t = dom.toast;
    t.textContent = msg;
    t.className = type + ' show';
    clearTimeout(t._timer);
    t._timer = setTimeout(() => { t.className = type; }, 2500);
}

// ---- Status ----
function setStatus(text, connected) {
    dom.statusText.textContent = text;
    dom.statusText.classList.toggle('connected', !!connected);
}

function updateStatus() {
    const con = state.connectedServers.has(state.selectedServer);
    if (state.selectedServer) {
        setStatus(`Server: ${state.selectedServer}${con ? ' (connected)' : ''}`, con);
    } else {
        setStatus('Not connected', false);
    }
}

// ---- Wails Events ----
function setupEvents() {
    EventsOn('log:newline', (line) => {
        state.currentLogs.push(line);
        if (state.currentLogs.length > 5000) state.currentLogs = state.currentLogs.slice(-5000);

        if (!state.searchResults || !dom.searchInput.value.trim()) {
            if (passLevelFilter(line, getActiveLevels())) {
                const el = document.createElement('div');
                el.className = 'log-line' + getLevelClass(line);
                el.innerHTML = `<span class="line-num">${state.currentLogs.length}</span><span class="line-content">${highlightTimestamp(escHtml(line))}</span>`;
                dom.logViewer.appendChild(el);
                if (!state.autoScrollPaused) {
                    requestAnimationFrame(() => scrollToBottom());
                }
            }
        }
        dom.statusCount.textContent = `${state.currentLogs.length} lines`;
    });

    EventsOn('realtime:started', () => {
        dom.statusMode.textContent = 'REALTIME';
    });

    EventsOn('realtime:stopped', () => {
        dom.statusMode.textContent = '';
        hideFollowIndicator();
    });
}

// ---- Keyboard Shortcuts ----
function setupKeyboard() {
    document.addEventListener('keydown', (e) => {
        // F3 / Shift+F3: search navigation
        if (e.key === 'F3') {
            e.preventDefault();
            navigateSearch(e.shiftKey ? -1 : 1);
            return;
        }

        // Escape: stop realtime or clear search
        if (e.key === 'Escape') {
            if (state.realtimeActive) { stopRealtime(); return; }
            if (dom.searchInput.value) { dom.searchInput.value = ''; doSearch(); }
            return;
        }

        // Ctrl/Meta shortcuts
        if (e.ctrlKey || e.metaKey) {
            switch (e.key.toLowerCase()) {
                case 'f':
                    e.preventDefault();
                    dom.searchInput.focus();
                    dom.searchInput.select();
                    break;
                case 'enter':
                    e.preventDefault();
                    if (state.mode === 'k8s') loadK8sLogs();
                    else loadLog();
                    break;
                case 'r':
                    e.preventDefault();
                    if (state.mode === 'k8s') startK8sRealtime();
                    else startRealtime();
                    break;
                case 's':
                    e.preventDefault();
                    if (state.realtimeActive) stopRealtime();
                    break;
            }
        }
    });
}

// ---- Click-to-Select Line ----
function setupLogClick() {
    dom.logViewer.addEventListener('click', (e) => {
        const line = e.target.closest('.log-line');
        if (!line) return;
        const content = line.querySelector('.line-content');
        if (content) {
            const range = document.createRange();
            range.selectNodeContents(content);
            const sel = window.getSelection();
            sel.removeAllRanges();
            sel.addRange(range);
        }
    });
}

// ---- Scroll Detection for Auto-follow ----
function setupScrollDetection() {
    dom.logViewer.addEventListener('scroll', onLogViewerScroll);
}

// ---- UI Bindings ----
function setupUI() {
    dom.tabSsh.onclick = () => switchMode('ssh');
    dom.tabK8s.onclick = () => switchMode('k8s');

    dom.btnConnect.onclick = connectServer;
    dom.btnDisconnect.onclick = disconnectServer;
    dom.btnLoad.onclick = loadLog;
    dom.btnRealtime.onclick = startRealtime;
    dom.btnStop.onclick = stopRealtime;
    dom.btnRefreshServers.onclick = refreshServerList;

    dom.btnK8sLoad.onclick = loadK8sLogs;
    dom.btnK8sRealtime.onclick = startK8sRealtime;
    dom.btnRefreshNs.onclick = loadNamespaces;
    dom.btnRefreshPods.onclick = loadPods;

    dom.btnClear.onclick = async () => {
        await ClearLogs();
        state.currentLogs = [];
        state.searchResults = null;
        state.searchMatchElements = [];
        state.autoScrollPaused = false;
        dom.searchNav.classList.add('hidden');
        dom.logViewer.innerHTML = `<div class="empty-state">
            <div class="empty-icon">&#9776;</div>
            <div class="empty-title">Cleared</div>
            <div class="empty-desc">Log buffer is empty. Load or start realtime to begin.</div>
        </div>`;
        dom.statusCount.textContent = '0 lines';
    };

    dom.btnExport.onclick = async () => {
        try { await ExportLogs(); showToast('Export complete', 'success'); }
        catch (e) { if (e !== '') alert(`Export failed: ${e}`); }
    };

    dom.btnSearchPrev.onclick = () => navigateSearch(-1);
    dom.btnSearchNext.onclick = () => navigateSearch(1);
    dom.btnWrap.onclick = toggleWrap;

    dom.searchInput.oninput = doSearch;
    dom.searchCase.onchange = doSearch;

    const reapplyFilter = () => {
        if (state.searchResults) renderSearchResults();
        else renderLogs(state.currentLogs, false);
    };
    dom.filterError.onchange = reapplyFilter;
    dom.filterWarn.onchange = reapplyFilter;
    dom.filterInfo.onchange = reapplyFilter;

    dom.logPath.onkeydown = (e) => { if (e.key === 'Enter') loadLog(); };
    dom.k8sLabel.onkeydown = (e) => { if (e.key === 'Enter') loadK8sLogs(); };
    dom.searchInput.onkeydown = (e) => { if (e.key === 'Enter') doSearch(); };

    dom.btnStop.classList.add('hidden');
}

// ---- Follow Indicator ----
function createFollowIndicator() {
    const el = document.createElement('div');
    el.id = 'follow-indicator';
    el.className = 'hidden';
    el.textContent = 'Click to follow';
    el.onclick = resumeFollow;
    dom.logContainer.appendChild(el);
    dom.followIndicator = el;
}

// ---- Init ----
function init() {
    createFollowIndicator();
    setupUI();
    setupEvents();
    setupKeyboard();
    setupLogClick();
    setupScrollDetection();
    switchMode('k8s');
}

document.addEventListener('DOMContentLoaded', init);
