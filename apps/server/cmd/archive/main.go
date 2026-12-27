// Command archive produces the Windows ZIP and executable Linux tarball.
// It takes explicitly selected ordinary files and never walks the data folder.
package main

import (
	"archive/tar"
	"archive/zip"
	"compress/gzip"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

func archive() error {
	if len(os.Args) < 4 {
		return errors.New("archive: root, output and files required")
	}
	folder, output := os.Args[1], os.Args[2]
	if filepath.Base(folder) != folder {
		return errors.New("expected a folder name")
	}
	dst, err := os.Create(output)
	if err != nil {
		return err
	}
	defer dst.Close()
	var z *zip.Writer
	var g *gzip.Writer
	var t *tar.Writer
	if strings.HasSuffix(output, ".zip") {
		z = zip.NewWriter(dst)
	} else {
		g = gzip.NewWriter(dst)
		t = tar.NewWriter(g)
	}
	for _, name := range os.Args[3:] {
		if name != filepath.Base(name) {
			return errors.New("expected a filename")
		}
		src := filepath.Join(filepath.Dir(output), folder, name)
		info, e := os.Lstat(src)
		if e != nil {
			return e
		}
		if !info.Mode().IsRegular() {
			return fmt.Errorf("%s is not a regular file", src)
		}
		b, e := os.ReadFile(src)
		if e != nil {
			return e
		}
		key := folder + "/" + name
		if z != nil {
			w, e := z.CreateHeader(&zip.FileHeader{Name: key, Method: zip.Deflate, Modified: info.ModTime().UTC()})
			if e != nil {
				return e
			}
			if _, e = w.Write(b); e != nil {
				return e
			}
		} else {
			mode := int64(0644)
			if name == "learning-hub" {
				mode = 0755
			}
			if e = t.WriteHeader(&tar.Header{Name: key, Mode: mode, Size: int64(len(b))}); e != nil {
				return e
			}
			if _, e = t.Write(b); e != nil {
				return e
			}
		}
	}
	if z != nil {
		return z.Close()
	}
	if err = t.Close(); err != nil {
		return err
	}
	return g.Close()
}
func main() {
	if e := archive(); e != nil {
		fmt.Fprintln(os.Stderr, e)
		os.Exit(1)
	}
}
