/* The database lives in this worker: SQLite compiled to WebAssembly (sql.js). Queries run off the main
   thread, so the page can stop one that takes too long by ending the worker. */
/* global initSqlJs */
importScripts('../vendor/sqljs/sql-wasm.js');

let db = null;

self.onmessage = async (event) => {
  const msg = event.data;
  try {
    if (msg.type === 'open') {
      const SQL = await initSqlJs({ locateFile: file => '../vendor/sqljs/' + file });
      db = new SQL.Database(new Uint8Array(msg.buffer));
      db.run('PRAGMA query_only = ON');                     // writes fail inside SQLite itself
      self.postMessage({ type: 'ready', id: msg.id });
    } else if (msg.type === 'run') {
      const started = performance.now();
      const stmt = db.prepare(msg.sql);
      const columns = stmt.getColumnNames();
      const rows = [];
      let truncated = false;
      while (stmt.step()) {
        if (rows.length >= msg.maxRows) { truncated = true; break; }
        rows.push(stmt.get());
      }
      stmt.free();
      self.postMessage({ type: 'result', id: msg.id, columns, rows, truncated, ms: performance.now() - started });
    }
  } catch (err) {
    self.postMessage({ type: 'error', id: msg.id, message: String((err && err.message) || err) });
  }
};
