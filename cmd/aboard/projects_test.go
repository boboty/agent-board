package main

import (
	"database/sql"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/boboty/agent-board/internal/workspace"
)

func TestProjectInventoryAndDeleteOutsideGit(t *testing.T) {
	p := newProject(t)
	s := decode[workspace.Status](t, p.mustRun(p.repo, "check"))
	p.mustRun(p.repo, "task", "create", "--title", "synthetic")
	root := filepath.Dir(s.DataDir)
	before := mustRead(t, s.DatabasePath)
	items := decode[[]workspace.Summary](t, p.mustRun(p.home, "project", "list"))
	item := decode[workspace.Summary](t, p.mustRun(p.home, "project", "show", s.ProjectID))
	if len(items) != 1 || items[0].ProjectID != s.ProjectID || item.ProjectID != s.ProjectID || item.ProjectName == nil || *item.ProjectName != s.ProjectName || item.DatabasePath != s.DatabasePath || item.TaskCount != 1 {
		t.Fatalf("inventory %+v, %+v", items, item)
	}
	if out := p.mustRun(p.home, "project", "delete", s.ProjectID); !strings.Contains(out, "nothing was removed") {
		t.Fatal(out)
	}
	if r := p.run(p.home, "project", "delete", s.ProjectID[:8], "--yes"); r.code == 0 {
		t.Fatal(r)
	}
	if before != mustRead(t, s.DatabasePath) {
		t.Fatal("inventory changed database")
	}
	p.mustRun(p.home, "project", "delete", s.ProjectID, "--yes")
	if entries, err := os.ReadDir(root); err != nil || len(entries) != 0 {
		t.Fatalf("leftovers %v: %v", entries, err)
	}
	mustRead(t, s.IdentityPath)
	for _, args := range [][]string{{"board"}, {"mcp"}, {"web"}} {
		if result := p.run(p.repo, args...); result.code == 0 || !strings.Contains(result.stderr, "database") {
			t.Fatalf("missing database: %+v", result)
		}
		if _, err := os.Stat(s.DataDir); !os.IsNotExist(err) {
			t.Fatalf("recreated directory: %v", err)
		}
	}
}

func TestProjectSafety(t *testing.T) {
	p := newProject(t)
	s := decode[workspace.Status](t, p.mustRun(p.repo, "check"))
	refuse := func() {
		t.Helper()
		for _, args := range [][]string{{"clean", "--yes"}, {"project", "delete", "--yes", s.ProjectID}} {
			if r := p.run(p.repo, args...); r.code == 0 {
				t.Fatalf("unexpected success: %+v", r)
			}
			mustRead(t, s.DatabasePath)
			mustRead(t, s.IdentityPath)
		}
	}
	for _, name := range []string{"runs", "board.db-wal", "board.db-shm"} {
		path := filepath.Join(s.DataDir, name)
		if err := os.WriteFile(path, []byte("private"), 0600); err != nil {
			t.Fatal(err)
		}
		refuse()
		if mustRead(t, path) != "private" {
			t.Fatal("unrelated data changed")
		}
		if err := os.Remove(path); err != nil {
			t.Fatal(err)
		}
	}
	link := filepath.Join(s.DataDir, "board.db-shm")
	if err := os.Symlink(s.IdentityPath, link); err != nil {
		t.Fatal(err)
	}
	refuse()
	if err := os.Remove(link); err != nil {
		t.Fatal(err)
	}
	session := p.connectMCP(p.repo)
	if result := callTool(t, session, "create_task", map[string]any{"title": "live WAL"}); result.IsError {
		t.Fatal(result)
	}
	shmBefore := mustRead(t, s.DatabasePath+"-shm")
	if item := decode[workspace.Summary](t, p.mustRun(p.home, "project", "show", s.ProjectID)); item.TaskCount != 1 {
		t.Fatalf("stale WAL: %+v", item)
	}
	if shmBefore != mustRead(t, s.DatabasePath+"-shm") {
		t.Error("changed shm")
	}
	refuse()
	if err := session.Close(); err != nil {
		t.Fatal(err)
	}
	// A separate SQLite client does not know about the aboard lock.
	db, err := sql.Open("sqlite", s.DatabasePath)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err := db.Exec("BEGIN IMMEDIATE"); err != nil {
		t.Fatal(err)
	}
	refuse()
	if _, err := db.Exec("ROLLBACK"); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	p.mustRun(p.repo, "clean", "--yes")
}

func TestProjectLegacyReadOnlyAndMismatch(t *testing.T) {
	p := newProject(t)
	s := decode[workspace.Status](t, p.mustRun(p.repo, "check"))
	exec := func(query string) {
		db, err := sql.Open("sqlite", s.DatabasePath)
		if err != nil {
			t.Fatal(err)
		}
		defer db.Close()
		if _, err := db.Exec(query); err != nil {
			t.Fatal(err)
		}
	}
	exec("ALTER TABLE board DROP COLUMN project_name; DELETE FROM schema_migrations WHERE version=4")
	before := mustRead(t, s.DatabasePath)
	if item := decode[workspace.Summary](t, p.mustRun(p.home, "project", "show", s.ProjectID)); item.ProjectName != nil {
		t.Fatal(item)
	}
	p.mustRun(p.home, "project", "list")
	if after := mustRead(t, s.DatabasePath); before != after {
		t.Fatal("legacy ledger changed")
	}
	if files, err := os.ReadDir(s.DataDir); err != nil || len(files) != 1 {
		t.Fatal(files, err)
	}
	p.mustRun(p.repo, "board")
	exec("UPDATE board SET project_id='01234567890123456789012345'")
	if r := p.run(p.home, "project", "delete", s.ProjectID, "--yes"); r.code == 0 {
		t.Fatal(r)
	}
	if r := p.run(p.repo, "clean", "--yes"); r.code == 0 {
		t.Fatal(r)
	}
	if items := decode[[]workspace.Summary](t, p.mustRun(p.home, "project", "list")); len(items) != 1 || items[0].Error == "" {
		t.Fatal(items)
	}
	mustRead(t, s.DatabasePath)
	mustRead(t, s.IdentityPath)
}
