package workspace

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/url"
	"os"
	"path/filepath"

	"github.com/boboty/agent-board/internal/projectconfig"
	"github.com/boboty/agent-board/internal/sqlite"
)

// Summary intentionally contains no task content or inferred Git association.
type Summary struct {
	ProjectID    string  `json:"project_id"`
	ProjectName  *string `json:"project_name"`
	DatabasePath string  `json:"database_path"`
	TaskCount    int     `json:"task_count"`
	Error        string  `json:"error,omitempty"`
}

func directory(path string) error {
	info, err := os.Lstat(path)
	if err != nil {
		return err
	}
	if !info.IsDir() {
		return fmt.Errorf("expected a real directory: %s", path)
	}
	return nil
}

func List(ctx context.Context, root string) ([]Summary, error) {
	result := []Summary{}
	if err := directory(root); errors.Is(err, fs.ErrNotExist) {
		return result, nil
	} else if err != nil {
		return nil, err
	}
	entries, err := os.ReadDir(root)
	if err != nil {
		return nil, err
	}
	for _, entry := range entries {
		item, err := Show(ctx, root, entry.Name())
		if err != nil {
			item.Error = err.Error()
		}
		result = append(result, item)
	}
	return result, nil
}

func Show(ctx context.Context, root, id string) (Summary, error) {
	item := Summary{ProjectID: id}
	path, err := projectconfig.ProjectDatabasePath(root, id)
	if err != nil {
		return item, err
	}
	item.DatabasePath = path
	lock, err := openLedger(path, false)
	if err != nil {
		return item, err
	}
	defer lock.Close()
	err = item.read(ctx)
	return item, err
}

func openLedger(path string, exclusive bool) (*os.File, error) {
	dir := filepath.Dir(path)
	if err := directory(filepath.Dir(dir)); err != nil {
		return nil, err
	}
	if err := directory(dir); err != nil {
		return nil, err
	}
	return sqlite.Lock(path, exclusive)
}

// Never use board.Open for inventory: that would migrate the ledger. A
// checkpointed database can be read without creating SQLite sidecars.
// For a live WAL we must include committed frames, not an immutable stale view.
func (s *Summary) read(ctx context.Context) error {
	path := filepath.ToSlash(s.DatabasePath)
	if len(path) > 1 && path[1] == ':' {
		path = "/" + path
	}
	uri := url.URL{Scheme: "file", Path: path, RawQuery: "mode=ro&readonly_shm=1&_pragma=trusted_schema(OFF)"}
	wal, err := sqlite.Regular(s.DatabasePath + "-wal")
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	// readonly_shm also prevents updating WAL read marks in an active index.
	if wal == nil || wal.Size() == 0 {
		uri.RawQuery += "&immutable=1"
	} else {
		shm, err := sqlite.Regular(s.DatabasePath + "-shm")
		if err != nil {
			return fmt.Errorf("cannot safely read WAL: %w", err)
		}
		if err := checkSidecars(s.DatabasePath, wal, shm); err != nil {
			return err
		}
	}
	db, err := sql.Open("sqlite", uri.String())
	if err != nil {
		return err
	}
	defer db.Close()
	var tables int
	if err := db.QueryRowContext(ctx, "SELECT count(*) FROM sqlite_schema WHERE type='table' AND name IN ('board','tasks','task_facts','task_events','idempotency_records','schema_migrations')").Scan(&tables); err != nil {
		return err
	}
	if tables != 6 {
		return errors.New("unrecognized Board schema")
	}
	var named bool
	if err := db.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM pragma_table_info('board') WHERE name='project_name')").Scan(&named); err != nil {
		return err
	}
	name := "NULL"
	if named {
		name = "NULLIF(project_name,'')"
	}
	var stored string
	if err := db.QueryRowContext(ctx, "SELECT project_id, "+name+", (SELECT count(*) FROM tasks) FROM board WHERE singleton=1").Scan(&stored, &s.ProjectName, &s.TaskCount); err != nil {
		return err
	}
	if stored != s.ProjectID {
		return fmt.Errorf("database belongs to %s, expected %s", stored, s.ProjectID)
	}
	return nil
}

// Delete removes only an identified ledger. A non-nil project means
// clean was requested; never follow a stored path from the database.
func Delete(ctx context.Context, root, id string, project *projectconfig.Project) error {
	path, err := projectconfig.ProjectDatabasePath(root, id)
	if err != nil {
		return err
	}
	lock, err := openLedger(path, true)
	if err != nil {
		return err
	}
	defer lock.Close()
	dir := filepath.Dir(path)
	target, err := os.OpenRoot(dir)
	if err != nil {
		return err
	}
	defer target.Close()
	entries, err := os.ReadDir(dir)
	if err != nil {
		return err
	}
	var names []string
	files := map[string]os.FileInfo{}
	for _, entry := range entries {
		name := entry.Name()
		info, err := sqlite.Regular(filepath.Join(dir, name))
		if err != nil {
			return err
		}
		files[name] = info
		switch name {
		case "board.db":
		case "board.db-wal", "board.db-shm":
			names = append(names, name)
		default:
			return fmt.Errorf("unmanaged entry: %s", filepath.Join(dir, name))
		}
	}
	actual, err := target.Lstat("board.db")
	if err != nil || !os.SameFile(actual, files["board.db"]) {
		return fmt.Errorf("database changed: %s", path)
	}
	if err := checkSidecars(path, files["board.db-wal"], files["board.db-shm"]); err != nil {
		return err
	}
	item := Summary{ProjectID: id, DatabasePath: path}
	if err := item.read(ctx); err != nil {
		return err
	}
	if project != nil {
		if err := checkIdentity(project, id); err != nil {
			return err
		}
	}
	for name := range files {
		if err := sqlite.CheckUse(filepath.Join(dir, name)); err != nil {
			return err
		}
	}
	var removed []string
	for _, name := range append(names, "board.db") {
		info, err := target.Lstat(name)
		if err == nil && !os.SameFile(info, files[name]) {
			err = errors.New("file changed")
		}
		if err == nil {
			err = target.Remove(name)
		}
		if err != nil {
			return fmt.Errorf("removed %v; stopped at %s (Git identity untouched): %w", removed, name, err)
		}
		removed = append(removed, name)
	}
	// Release the delete-pending database handle before removing its parent on Windows.
	if err := lock.Close(); err != nil {
		return fmt.Errorf("database removed, directory retained: %w", err)
	}
	if err := target.Close(); err != nil {
		return fmt.Errorf("database removed, directory retained: %w", err)
	}
	if err := os.Remove(dir); err != nil {
		return fmt.Errorf("database removed, directory and any identity retained: %w", err)
	}
	if project != nil {
		err := checkIdentity(project, id)
		if err == nil {
			err = os.Remove(project.IdentityPath)
		}
		if err != nil {
			return fmt.Errorf("Board data was removed, but cannot remove project identity %s: %w", project.IdentityPath, err)
		}
	}
	return nil
}

func checkIdentity(project *projectconfig.Project, id string) error {
	if _, err := sqlite.Regular(project.IdentityPath); err != nil {
		return err
	}
	current, err := projectconfig.Discover(project.Root)
	if err != nil {
		return err
	}
	if current.IdentityPath != project.IdentityPath || current.Identity != project.Identity || current.Identity.ProjectID != id {
		return errors.New("Git identity changed")
	}
	return nil
}

// RemoveIdentity removes only an identified project's Git identity. It is for
// a ledger that is already absent: no Board data is touched, and the identity
// must still match the located project. A partially present ledger is not
// removed this way.
func RemoveIdentity(project *projectconfig.Project) error {
	id := project.Identity.ProjectID
	if err := checkIdentity(project, id); err != nil {
		return err
	}
	if _, err := os.Lstat(project.DataDir); err == nil {
		return fmt.Errorf("ledger directory still exists: %s", project.DataDir)
	} else if !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	if err := checkIdentity(project, id); err != nil {
		return err
	}
	return os.Remove(project.IdentityPath)
}

// SQLite can rebuild an invalid WAL index even on a read-only connection.
// Require a recognizable pair before letting SQLite access a live WAL.
func checkSidecars(path string, wal, shm os.FileInfo) error {
	if wal == nil && shm == nil {
		return nil
	}
	if wal == nil || shm == nil || shm.Size() == 0 || shm.Size()%32768 != 0 {
		return fmt.Errorf("unrecognized SQLite sidecars for %s", path)
	}
	var index [48]byte
	if err := readHeader(path+"-shm", index[:]); err != nil {
		return err
	}
	// The WAL index is in host byte order. iVersion and isInit identify its format.
	if binary.NativeEndian.Uint32(index[:]) != 3007000 || index[12] != 1 {
		return fmt.Errorf("invalid SQLite index %s-shm", path)
	}
	if wal.Size() == 0 {
		return nil
	}
	var header [32]byte
	if err := readHeader(path+"-wal", header[:]); err != nil {
		return err
	}
	// The WAL magic's low bit selects checksum byte order. The salts
	// associate the index with this WAL generation.
	if binary.BigEndian.Uint32(header[:])&^1 != 0x377f0682 || binary.BigEndian.Uint32(header[4:]) != 3007000 || !bytes.Equal(index[32:40], header[16:24]) {
		return fmt.Errorf("invalid or mismatched SQLite WAL %s-wal", path)
	}
	return nil
}

func readHeader(path string, dst []byte) error {
	f, err := os.Open(path)
	if err != nil {
		return err
	}
	defer f.Close()
	if _, err := io.ReadFull(f, dst); err != nil {
		return fmt.Errorf("invalid SQLite header %s: %w", path, err)
	}
	return nil
}
