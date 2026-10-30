use sqlx::sqlite::SqliteJournalMode;
use sqlx::{Sqlite, SqlitePool, Transaction, sqlite::SqliteConnectOptions};
use std::str::FromStr;
use std::time::Duration;

/// Starts a write transaction with `BEGIN IMMEDIATE`.
///
/// Use this for transactions that read before their first write. A deferred
/// `BEGIN` holds a read snapshot until the write and fails immediately with
/// `SQLITE_BUSY_SNAPSHOT` (code 5) if another connection committed meanwhile;
/// the busy timeout does not cover that case. Acquiring the WAL write lock up
/// front makes such calls wait normally (bounded by `busy_timeout`) instead.
pub async fn begin_write(pool: &SqlitePool) -> Result<Transaction<'static, Sqlite>, sqlx::Error> {
    pool.begin_with("BEGIN IMMEDIATE").await
}

pub async fn init_db_pool(database_url: &str) -> Result<SqlitePool, sqlx::Error> {
    // Enable foreign keys at the connection level so EVERY pooled connection
    // enforces them (PRAGMA foreign_keys is per-connection; running it once
    // through the pool only affects a single checked-out connection).
    let options = SqliteConnectOptions::from_str(database_url)?
        .create_if_missing(true)
        .journal_mode(SqliteJournalMode::Wal)
        .foreign_keys(true)
        // WAL allows one writer at a time. Without a busy timeout a second
        // writer fails immediately with SQLITE_BUSY instead of waiting for the
        // current commit (10 s leaves headroom for the short interaction
        // writes; SQLITE_BUSY_SNAPSHOT is fixed separately in `record_view`).
        .busy_timeout(Duration::from_secs(10));

    let pool = SqlitePool::connect_with(options).await?;

    // Runs all .sql files from the ./migrations folder
    sqlx::migrate!("./migrations").run(&pool).await?;

    Ok(pool)
}
