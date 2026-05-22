//go:build windows

package sshutil

import (
	"syscall"
	"unsafe"
)

var (
	modkernel32                            = syscall.NewLazyDLL("kernel32.dll")
	procCreateFileW                        = modkernel32.NewProc("CreateFileW")
	procSetFileCompletionNotificationModes = modkernel32.NewProc("SetFileCompletionNotificationModes")
)

const (
	genericRead                     = 0x80000000
	genericWrite                    = 0x40000000
	openExisting                    = 3
	fileFlagOverlapped              = 0x40000000
	fileSkipCompletionPortOnSuccess = 0x1
)

type winPipe struct {
	h syscall.Handle
}

func tryWindowsAgent() readWriteCloser {
	path := `\\.\pipe\openssh-ssh-agent`
	name, err := syscall.UTF16PtrFromString(path)
	if err != nil {
		return nil
	}

	h, _, _ := procCreateFileW.Call(
		uintptr(unsafe.Pointer(name)),
		uintptr(genericRead|genericWrite),
		0,
		0,
		uintptr(openExisting),
		uintptr(fileFlagOverlapped|fileSkipCompletionPortOnSuccess),
		0,
	)
	if h == uintptr(syscall.InvalidHandle) {
		return nil
	}

	// Enable async I/O notification modes
	procSetFileCompletionNotificationModes.Call(h, fileSkipCompletionPortOnSuccess)

	return &winPipe{h: syscall.Handle(h)}
}

func (p *winPipe) Read(b []byte) (int, error) {
	return syscall.Read(p.h, b)
}

func (p *winPipe) Write(b []byte) (int, error) {
	return syscall.Write(p.h, b)
}

func (p *winPipe) Close() error {
	return syscall.CloseHandle(p.h)
}
