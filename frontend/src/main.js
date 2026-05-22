import './style.css';

import {
    ConnectServer, DisconnectServer, GetServerList, DeleteServer,
    LoadLog, StartRealtime, StopRealtime,
    ClearLogs, SearchLog, FilterByLevel, ExportLogs,
    ListNamespaces, ListPods, LoadK8sLogs, StartK8sRealtime
} from '../wailsjs/go/main/App';
import { EventsOn } from '../wailsjs/runtime/runtime';

// ---- App State ----
const state = {
    mode: 'ssh',  // 'ssh' | 'k8s'
    servers: [],
    selectedServer: null,
    connectedServers: new Set(),
    currentLogs: [],
    realtimeActive: false,
    searchResults: null,
    namespaces: [],
    pods: [],
};

// ---- DOM refs ----
const $ = (sel) => document.querySelector(sel);

const dom = {
    // Tabs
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
    filterError: $('#filter-error'), filterWarn: $('#filter-warn'), filterInfo: $('#filter-info'),
    btnClear: $('#btn-clear'), btnStop: $('#btn-stop'), btnExport: $('#btn-export'),

    // Sidebar
    serverList: $('#server-list'), btnRefreshServers: $('#btn-refresh-servers'),
    sidebarSsh: $('#sidebar-ssh'), sidebarK8s: $('#sidebar-k8s'),
    podList: $('#pod-list'),

    // Log
    logViewer: $('#log-viewer'),
    statusText: $('#status-text'), statusMode: $('#status-mode'), statusCount: $('#status-count'),
    toast: $('#toast'),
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
}

// ---- K8s: Namespaces & Pods ----
async function loadNamespaces() {
    try {
        state.namespaces = await ListNamespaces();
    } catch (e) {
        state.namespaces = [];
        console.error('kubectl error:', e);
    }
    dom.k8sNamespace.innerHTML = '<option value="">all namespaces</option>' +
        state.namespaces.map(n => `<option value="${n}">${esc(n)}</option>`).join('');
}

async function loadPods() {
    const ns = dom.k8sNamespace.value;
    const label = dom.k8sLabel.value.trim();
    if (!label && !ns) return;

    dom.btnRefreshPods.disabled = true;
    dom.btnRefreshPods.innerHTML = '&#x21bb;';
    try {
        state.pods = await ListPods(ns, label);
    } catch (e) {
        state.pods = [];
        console.error(e);
    }
    renderPodList();
    dom.btnRefreshPods.disabled = false;
}

function renderPodList() {
    if (state.pods.length === 0) {
        dom.podList.innerHTML = '<div class="empty-hint">No pods found.</div>';
        return;
    }
    dom.podList.innerHTML = state.pods.map(p => `
        <div class="pod-item" data-pod="${p.name}">
            <span class="pod-status ${p.status}"></span>
            <span class="pod-name">${esc(p.name)}</span>
            <div class="pod-detail">
                ${esc(p.namespace)} | ${p.status} | containers: ${p.containers.join(', ')}
            </div>
        </div>
    `).join('');

    dom.podList.querySelectorAll('.pod-item').forEach(el => {
        el.onclick = () => {
            const name = el.dataset.pod;
            dom.k8sLabel.value = 'pod/' + name;
            // auto-select the namespace of the pod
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
        dom.serverList.innerHTML = '<div class="empty-hint">No saved servers.<br/>Connect to add one.</div>';
        return;
    }
    dom.serverList.innerHTML = state.servers.map(s => {
        const sel = state.selectedServer === s.name ? ' selected' : '';
        const conn = state.connectedServers.has(s.name) ? ' (connected)' : '';
        const connClass = state.connectedServers.has(s.name) ? ' connected' : '';
        return `
        <div class="server-item${sel}${connClass}" data-server="${s.name}">
            <div class="srv-name">${esc(s.name)}${conn}</div>
            <div class="srv-detail">${esc(s.user)}@${esc(s.ip)}:${s.port}</div>
            <div class="srv-actions">
                <button class="btn-select" data-server="${s.name}">Select</button>
                <button class="btn-delete" data-server="${s.name}">Delete</button>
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

async function connectServer() {
    const name = dom.srvName.value.trim(), ip = dom.srvIp.value.trim();
    const port = parseInt(dom.srvPort.value) || 22;
    const user = dom.srvUser.value.trim(), pass = dom.srvPass.value;
    const keyFile = dom.srvKey.value.trim();
    if (!name || !ip || !user) { alert('Please fill in Name, IP, and User.'); return; }

    dom.btnConnect.disabled = true; dom.btnConnect.textContent = 'Connecting...';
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
        dom.btnConnect.disabled = false; dom.btnConnect.textContent = 'Connect';
    }
}

async function disconnectServer() {
    const name = dom.srvName.value.trim();
    if (!name) return;
    try { await DisconnectServer(name); } catch (e) { /* ignore */ }
    state.connectedServers.delete(name);
    setStatus('Disconnected', false); refreshServerList();
}

// ---- Log Loading (shared helpers) ----
function getLinesInput() {
    if (state.mode === 'k8s') return parseInt(dom.k8sLines.value) || 1000;
    return parseInt(dom.logLines.value) || 1000;
}

// ---- SSH Log Loading ----
async function loadLog() {
    const server = state.selectedServer || dom.srvName.value.trim();
    const path = dom.logPath.value.trim();
    const lines = getLinesInput();
    if (!server || !path) { alert('Select a server and enter a log file path.'); return; }

    dom.btnLoad.disabled = true; dom.btnLoad.textContent = 'Loading...';
    try {
        const logs = await LoadLog(server, path, lines);
        state.currentLogs = logs || []; state.searchResults = null; state.realtimeActive = false;
        renderLogs(state.currentLogs, false);
        setStatus(`Loaded: ${path}`); dom.statusMode.textContent = '';
    } catch (e) {
        setStatus(`Error: ${e}`); alert(`Load failed: ${e}`);
    } finally {
        dom.btnLoad.disabled = false; dom.btnLoad.textContent = 'Load';
    }
}

async function startRealtime() {
    const server = state.selectedServer || dom.srvName.value.trim();
    const path = dom.logPath.value.trim();
    const lines = getLinesInput();
    if (!server || !path) { alert('Select a server and enter a log file path.'); return; }

    dom.btnRealtime.disabled = true; dom.btnRealtime.textContent = 'Starting...';
    try {
        await StartRealtime(server, path, lines);
        state.realtimeActive = true; state.searchResults = null;
        renderLogs(state.currentLogs, true);
        dom.btnStop.classList.remove('hidden'); dom.btnRealtime.classList.add('hidden');
        dom.statusMode.textContent = '[REALTIME]'; setStatus(`Streaming: ${path}`);
    } catch (e) {
        setStatus(`Error: ${e}`); alert(`Realtime failed: ${e}`);
    } finally {
        dom.btnRealtime.disabled = false; dom.btnRealtime.textContent = 'Realtime';
    }
}

// ---- K8s Log Loading ----
async function loadK8sLogs() {
    const ns = dom.k8sNamespace.value;
    const label = dom.k8sLabel.value.trim();
    const container = dom.k8sContainer.value.trim();
    const lines = getLinesInput();
    if (!label) { alert('Enter a label selector or pod name.'); return; }

    dom.btnK8sLoad.disabled = true; dom.btnK8sLoad.textContent = 'Loading...';
    try {
        const logs = await LoadK8sLogs(ns, label, container, lines);
        state.currentLogs = logs || []; state.searchResults = null; state.realtimeActive = false;
        renderLogs(state.currentLogs, false);
        setStatus(`Loaded: ${label}${ns ? ' in ' + ns : ''}`); dom.statusMode.textContent = '';
    } catch (e) {
        setStatus(`Error: ${e}`); alert(`Load failed: ${e}`);
    } finally {
        dom.btnK8sLoad.disabled = false; dom.btnK8sLoad.textContent = 'Load';
    }
}

async function startK8sRealtime() {
    const ns = dom.k8sNamespace.value;
    const label = dom.k8sLabel.value.trim();
    const container = dom.k8sContainer.value.trim();
    const lines = getLinesInput();
    if (!label) { alert('Enter a label selector or pod name.'); return; }

    dom.btnK8sRealtime.disabled = true; dom.btnK8sRealtime.textContent = 'Starting...';
    try {
        await StartK8sRealtime(ns, label, container, lines);
        state.realtimeActive = true; state.searchResults = null;
        renderLogs(state.currentLogs, true);
        dom.btnStop.classList.remove('hidden'); dom.btnK8sRealtime.classList.add('hidden');
        dom.statusMode.textContent = '[REALTIME]'; setStatus(`Streaming: ${label}${ns ? ' in ' + ns : ''}`);
    } catch (e) {
        setStatus(`Error: ${e}`); alert(`Realtime failed: ${e}`);
    } finally {
        dom.btnK8sRealtime.disabled = false; dom.btnK8sRealtime.textContent = 'Realtime';
    }
}

async function stopRealtime() {
    try { await StopRealtime(); } catch (e) { /* ignore */ }
    state.realtimeActive = false;
    dom.btnStop.classList.add('hidden');
    dom.btnRealtime.classList.remove('hidden');
    dom.btnK8sRealtime.classList.remove('hidden');
    dom.statusMode.textContent = '';
    setStatus('Stopped');
}

// ---- Search ----
function doSearch() {
    const keyword = dom.searchInput.value.trim();
    if (!keyword) { state.searchResults = null; renderLogs(state.currentLogs, state.realtimeActive); return; }
    SearchLog(keyword, dom.searchCase.checked).then(results => {
        state.searchResults = results || [];
        renderSearchResults();
    }).catch(e => console.error(e));
}

function renderSearchResults() {
    if (!state.searchResults || state.searchResults.length === 0) {
        dom.logViewer.innerHTML = '<div class="empty-hint">No matches found.</div>';
        updateLineCount(); return;
    }

    const activeLevels = {
        ERROR: dom.filterError.checked, WARN: dom.filterWarn.checked, INFO: dom.filterInfo.checked,
    };

    let html = '', lastLineNum = -1;
    for (const r of state.searchResults) {
        let levelMatch = true;
        if (!activeLevels.ERROR && r.content.includes('ERROR')) levelMatch = false;
        if (!activeLevels.WARN && r.content.includes('WARN')) levelMatch = false;
        if (!activeLevels.INFO && r.content.includes('INFO')) levelMatch = false;
        if (!levelMatch) continue;

        if (r.before && r.LineNum - 1 > lastLineNum + 1) html += '<div class="context-separator">...</div>';

        if (r.before) {
            const beforeLines = r.before.split('\n');
            for (let j = 0; j < beforeLines.length; j++) {
                html += buildLogLine(r.LineNum - beforeLines.length + j, beforeLines[j], '', false);
            }
        }
        html += buildLogLine(r.LineNum, r.Content, keywordHighlight(r.Content), true);
        if (r.after) {
            const afterLines = r.after.split('\n');
            for (let j = 0; j < afterLines.length; j++) {
                html += buildLogLine(r.LineNum + 1 + j, afterLines[j], '', false);
            }
        }
        lastLineNum = r.LineNum + (r.after ? r.after.split('\n').length : 0);
    }

    dom.logViewer.innerHTML = html;
    updateLineCount();
    updateStatusLine(`Showing ${state.searchResults.length} results`);
}

function renderLogs(lines, autoScroll) {
    if (state.searchResults && !autoScroll) { renderSearchResults(); return; }

    const activeLevels = {
        ERROR: dom.filterError.checked, WARN: dom.filterWarn.checked, INFO: dom.filterInfo.checked,
    };

    let html = '';
    for (let i = 0; i < lines.length; i++) {
        if (!passLevelFilter(lines[i], activeLevels)) continue;
        html += buildLogLine(i + 1, lines[i], '', false);
    }
    dom.logViewer.innerHTML = html || '<div class="empty-hint">No log content to display.</div>';
    if (autoScroll) requestAnimationFrame(() => { dom.logViewer.scrollTop = dom.logViewer.scrollHeight; });
    updateLineCount();
}

function buildLogLine(lineNum, content, highlighted, isMatch) {
    const cls = getLevelClass(content) + (isMatch ? ' search-match' : '');
    return `<div class="log-line${cls}"><span class="line-num">${lineNum}</span><span class="line-content">${highlighted || esc(content)}</span></div>`;
}

function getLevelClass(line) {
    if (line.includes('ERROR') || line.includes('FATAL')) return ' error';
    if (line.includes('WARN')) return ' warn';
    if (line.includes('INFO')) return ' info';
    return '';
}

function passLevelFilter(line, levels) {
    if (line.includes('ERROR') || line.includes('FATAL')) return levels.ERROR;
    if (line.includes('WARN')) return levels.WARN;
    if (line.includes('INFO')) return levels.INFO;
    return true;
}

function keywordHighlight(line) {
    const keyword = dom.searchInput.value.trim();
    if (!keyword) return esc(line);
    const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(${escaped})`, dom.searchCase.checked ? 'g' : 'gi');
    return esc(line).replace(re, '<span class="highlight">$1</span>');
}

function esc(s) { const d = document.createElement('div'); d.textContent = s; return d.innerHTML; }

function showToast(msg, type) {
    const t = dom.toast;
    t.textContent = msg;
    t.className = type + ' show';
    clearTimeout(t._timer);
    t._timer = setTimeout(() => { t.className = type; }, 2500);
}

function updateLineCount() { dom.statusCount.textContent = `${state.currentLogs.length} lines`; }
function updateStatusLine(msg) { dom.statusCount.textContent = msg; }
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
            const activeLevels = {
                ERROR: dom.filterError.checked, WARN: dom.filterWarn.checked, INFO: dom.filterInfo.checked,
            };
            if (passLevelFilter(line, activeLevels)) {
                const el = document.createElement('div');
                el.className = 'log-line' + getLevelClass(line);
                el.innerHTML = `<span class="line-num">${state.currentLogs.length}</span><span class="line-content">${esc(line)}</span>`;
                dom.logViewer.appendChild(el);
                requestAnimationFrame(() => { dom.logViewer.scrollTop = dom.logViewer.scrollHeight; });
            }
        }
        updateLineCount();
    });
    EventsOn('realtime:started', () => { dom.statusMode.textContent = '[REALTIME]'; });
    EventsOn('realtime:stopped', () => { dom.statusMode.textContent = ''; });
}

// ---- Event Bindings ----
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
    dom.k8sNamespace.onchange = () => { /* user can re-list pods on demand */ };

    dom.btnClear.onclick = async () => {
        await ClearLogs();
        state.currentLogs = []; state.searchResults = null;
        dom.logViewer.innerHTML = '<div class="empty-hint">Cleared.</div>';
        updateLineCount();
    };
    dom.btnExport.onclick = async () => {
        try { await ExportLogs(); setStatus('Export complete'); }
        catch (e) { if (e !== '') alert(`Export failed: ${e}`); }
    };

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

function init() {
    setupUI();
    setupEvents();
    // Default to K8s mode
    switchMode('k8s');
}
document.addEventListener('DOMContentLoaded', init);
