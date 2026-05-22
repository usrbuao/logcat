package main

import (
	"context"
	"fmt"
	"os"
	"strings"
	"sync"

	"logcat/k8s"
	"logcat/ssh"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

type SearchResult struct {
	LineNum int    `json:"lineNum"`
	Content string `json:"content"`
	Before  string `json:"before"`
	After   string `json:"after"`
}

type App struct {
	ctx            context.Context
	clients        *sshutil.ClientManager
	configs        *sshutil.ConfigStore
	logBuffer      []string
	bufferLock     sync.RWMutex
	realtimeActive bool
	realtimeStop   chan struct{}
	realtimeLock   sync.Mutex
}

func NewApp() *App {
	configs, err := sshutil.NewConfigStore()
	if err != nil {
		configs = &sshutil.ConfigStore{}
	}

	return &App{
		clients: sshutil.NewClientManager(),
		configs: configs,
	}
}

func (a *App) startup(ctx context.Context) {
	a.ctx = ctx
}

func (a *App) shutdown(ctx context.Context) {
	a.StopRealtime()
	a.clients.DisconnectAll()
}

// ConnectServer connects to an SSH server and saves the config.
func (a *App) ConnectServer(name, ip string, port int, user, password, keyFile string) error {
	config := sshutil.ServerConfig{
		Name:     name,
		IP:       ip,
		Port:     port,
		User:     user,
		Password: password,
		KeyFile:  keyFile,
	}

	if err := a.clients.Connect(config); err != nil {
		return err
	}

	if err := a.configs.Save(config); err != nil {
		return fmt.Errorf("failed to save server config: %w", err)
	}

	a.emitEvent("server:connected", name)
	return nil
}

// DisconnectServer disconnects from a server.
func (a *App) DisconnectServer(name string) error {
	a.clients.Disconnect(name)
	return nil
}

// GetServerList returns all saved server configurations (without passwords).
func (a *App) GetServerList() []sshutil.ServerInfo {
	return a.configs.List()
}

// DeleteServer removes a server from saved configs.
func (a *App) DeleteServer(name string) error {
	a.clients.Disconnect(name)
	return a.configs.Delete(name)
}

// LoadLog loads the last N lines of a log file from a connected server.
func (a *App) LoadLog(serverName, filePath string, lines int) ([]string, error) {
	client, err := a.clients.Get(serverName)
	if err != nil {
		return nil, err
	}

	if lines <= 0 {
		lines = 1000
	}

	logs, err := sshutil.Tail(client, filePath, lines)
	if err != nil {
		return nil, err
	}

	a.bufferLock.Lock()
	a.logBuffer = logs
	a.bufferLock.Unlock()

	return logs, nil
}

// StartRealtime starts tail -f on a remote log file.
func (a *App) StartRealtime(serverName, filePath string, lines int) error {
	a.realtimeLock.Lock()
	defer a.realtimeLock.Unlock()

	if a.realtimeActive {
		a.stopRealtimeLocked()
	}

	client, err := a.clients.Get(serverName)
	if err != nil {
		return err
	}

	if lines <= 0 {
		lines = 1000
	}

	// Load initial lines first
	logs, err := sshutil.Tail(client, filePath, lines)
	if err != nil {
		return err
	}

	a.bufferLock.Lock()
	a.logBuffer = logs
	a.bufferLock.Unlock()

	// Start streaming
	output := make(chan string, 100)
	stop := make(chan struct{})

	a.realtimeStop = stop
	a.realtimeActive = true

	if err := sshutil.TailFollow(client, filePath, lines, output, stop); err != nil {
		a.realtimeActive = false
		return err
	}

	go func() {
		for {
			select {
			case <-stop:
				return
			case line, ok := <-output:
				if !ok {
					return
				}
				a.bufferLock.Lock()
				a.logBuffer = append(a.logBuffer, line)
				if len(a.logBuffer) > 5000 {
					a.logBuffer = a.logBuffer[len(a.logBuffer)-5000:]
				}
				a.bufferLock.Unlock()
				a.emitEvent("log:newline", line)
			}
		}
	}()

	a.emitEvent("realtime:started", filePath)
	return nil
}

// StopRealtime stops the active tail -f session.
func (a *App) StopRealtime() {
	a.realtimeLock.Lock()
	defer a.realtimeLock.Unlock()
	a.stopRealtimeLocked()
}

func (a *App) stopRealtimeLocked() {
	if !a.realtimeActive {
		return
	}
	close(a.realtimeStop)
	a.realtimeActive = false
	a.emitEvent("realtime:stopped", nil)
}

// GetCurrentLogs returns the current log buffer contents.
func (a *App) GetCurrentLogs() []string {
	a.bufferLock.RLock()
	defer a.bufferLock.RUnlock()
	result := make([]string, len(a.logBuffer))
	copy(result, a.logBuffer)
	return result
}

// ClearLogs clears the log buffer.
func (a *App) ClearLogs() {
	a.bufferLock.Lock()
	a.logBuffer = nil
	a.bufferLock.Unlock()
}

// SearchLog searches the current log buffer for a keyword.
func (a *App) SearchLog(keyword string, caseSensitive bool) []SearchResult {
	a.bufferLock.RLock()
	defer a.bufferLock.RUnlock()

	if keyword == "" || len(a.logBuffer) == 0 {
		return nil
	}

	ctxBefore := 3
	ctxAfter := 3
	maxResults := 200

	var results []SearchResult
	keywordLower := strings.ToLower(keyword)

	for i, line := range a.logBuffer {
		if len(results) >= maxResults {
			break
		}

		var matched bool
		if caseSensitive {
			matched = strings.Contains(line, keyword)
		} else {
			matched = strings.Contains(strings.ToLower(line), keywordLower)
		}

		if !matched {
			continue
		}

		before := ""
		if i > 0 {
			start := i - ctxBefore
			if start < 0 {
				start = 0
			}
			before = strings.Join(a.logBuffer[start:i], "\n")
		}

		after := ""
		if i+1 < len(a.logBuffer) {
			end := i + 1 + ctxAfter
			if end > len(a.logBuffer) {
				end = len(a.logBuffer)
			}
			after = strings.Join(a.logBuffer[i+1:end], "\n")
		}

		results = append(results, SearchResult{
			LineNum: i + 1,
			Content: line,
			Before:  before,
			After:   after,
		})
	}

	return results
}

// FilterByLevel filters log buffer by log level keywords.
func (a *App) FilterByLevel(levels []string) []string {
	a.bufferLock.RLock()
	defer a.bufferLock.RUnlock()

	if len(levels) == 0 || len(a.logBuffer) == 0 {
		return nil
	}

	levelSet := make(map[string]bool, len(levels))
	for _, l := range levels {
		levelSet[strings.ToUpper(l)] = true
	}

	var result []string
	for _, line := range a.logBuffer {
		for level := range levelSet {
			if strings.Contains(line, level) {
				result = append(result, line)
				break
			}
		}
	}

	return result
}

// ExportLogs saves the current log buffer to a file via save dialog.
func (a *App) ExportLogs() error {
	a.bufferLock.RLock()
	logs := a.logBuffer
	a.bufferLock.RUnlock()

	if len(logs) == 0 {
		return fmt.Errorf("no logs to export")
	}

	filePath, err := runtime.SaveFileDialog(a.ctx, runtime.SaveDialogOptions{
		Title: "Export Logs",
		Filters: []runtime.FileFilter{
			{DisplayName: "Log Files (*.log)", Pattern: "*.log"},
			{DisplayName: "Text Files (*.txt)", Pattern: "*.txt"},
			{DisplayName: "All Files (*.*)", Pattern: "*.*"},
		},
		DefaultFilename: "export.log",
	})
	if err != nil {
		return err
	}
	if filePath == "" {
		return nil // user cancelled
	}

	content := strings.Join(logs, "\n")
	return os.WriteFile(filePath, []byte(content), 0644)
}

// ---- K8s Methods ----

func (a *App) ListNamespaces() ([]string, error) {
	return k8sutil.ListNamespaces()
}

func (a *App) ListPods(namespace, labelSelector string) ([]k8sutil.PodInfo, error) {
	return k8sutil.ListPods(namespace, labelSelector)
}

func (a *App) LoadK8sLogs(namespace, labelSelector, container string, lines int) ([]string, error) {
	if lines <= 0 {
		lines = 1000
	}
	logs, err := k8sutil.GetLogs(namespace, labelSelector, container, lines)
	if err != nil {
		return nil, err
	}
	a.bufferLock.Lock()
	a.logBuffer = logs
	a.bufferLock.Unlock()
	return logs, nil
}

func (a *App) StartK8sRealtime(namespace, labelSelector, container string, lines int) error {
	a.realtimeLock.Lock()
	defer a.realtimeLock.Unlock()

	if a.realtimeActive {
		a.stopRealtimeLocked()
	}

	if lines <= 0 {
		lines = 1000
	}

	logs, err := k8sutil.GetLogs(namespace, labelSelector, container, lines)
	if err != nil {
		return err
	}

	a.bufferLock.Lock()
	a.logBuffer = logs
	a.bufferLock.Unlock()

	output := make(chan string, 100)
	stop := make(chan struct{})
	a.realtimeStop = stop
	a.realtimeActive = true

	if err := k8sutil.StreamLogs(namespace, labelSelector, container, lines, output, stop); err != nil {
		a.realtimeActive = false
		return err
	}

	go func() {
		for {
			select {
			case <-stop:
				return
			case line, ok := <-output:
				if !ok {
					return
				}
				a.bufferLock.Lock()
				a.logBuffer = append(a.logBuffer, line)
				if len(a.logBuffer) > 5000 {
					a.logBuffer = a.logBuffer[len(a.logBuffer)-5000:]
				}
				a.bufferLock.Unlock()
				a.emitEvent("log:newline", line)
			}
		}
	}()

	a.emitEvent("realtime:started", labelSelector)
	return nil
}

func (a *App) emitEvent(name string, data interface{}) {
	if a.ctx != nil {
		runtime.EventsEmit(a.ctx, name, data)
	}
}
