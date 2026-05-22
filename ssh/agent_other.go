//go:build !windows

package sshutil

func tryWindowsAgent() readWriteCloser {
	return nil
}
