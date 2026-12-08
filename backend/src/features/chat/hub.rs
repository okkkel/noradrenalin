//! In-memory fan-out hub for chat frames, keyed by user id.
//!
//! Every connected socket of a user subscribes to that user's broadcast
//! channel; services push [`ServerFrame`]s to every user that should see them
//! (conversation members for messages, the sender for receipts). A single-node
//! hub is sufficient for the SQLite stack — no external broker is introduced.

use std::collections::HashMap;
use std::sync::Mutex;

use tokio::sync::broadcast;
use uuid::Uuid;

use super::types::ServerFrame;

/// Broadcast channel capacity per user; slow sockets lag and skip frames rather
/// than applying back-pressure to the whole server.
const CHANNEL_CAPACITY: usize = 128;

pub struct ChatHub {
    // Empty channels (no connected sockets) are evicted on each subscribe so
    // long-lived processes do not accumulate senders for users that went away.
    users: Mutex<HashMap<Uuid, broadcast::Sender<ServerFrame>>>,
}

impl ChatHub {
    pub fn new() -> Self {
        Self {
            users: Mutex::new(HashMap::new()),
        }
    }

    /// Subscribes to the frame stream of one user, creating the channel on first use.
    pub fn subscribe(&self, user_id: Uuid) -> broadcast::Receiver<ServerFrame> {
        // A poisoned lock only means a previous holder panicked mid-operation;
        // the map itself is still usable, so recover instead of panicking the
        // web request/socket task as well.
        let mut users = self
            .users
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        // Drop channels whose last receiver has disconnected before creating
        // (or reusing) the entry for this subscriber.
        users.retain(|_, sender| sender.receiver_count() > 0);
        users
            .entry(user_id)
            .or_insert_with(|| broadcast::channel(CHANNEL_CAPACITY).0)
            .subscribe()
    }

    /// Pushes a frame to every socket of `user_id`.
    ///
    /// Returns the number of receivers the frame was delivered to. `0` simply
    /// means "user currently offline" and is handled by the callers (chat
    /// history stays complete in the database).
    pub fn send_to_user(&self, user_id: Uuid, frame: ServerFrame) -> usize {
        // Recover from a poisoned lock instead of propagating the panic.
        let users = self
            .users
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        match users.get(&user_id) {
            Some(sender) => sender.send(frame).unwrap_or(0),
            None => 0,
        }
    }
}

impl Default for ChatHub {
    fn default() -> Self {
        Self::new()
    }
}
